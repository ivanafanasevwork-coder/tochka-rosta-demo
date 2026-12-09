"""Ежедневные напоминания: отстающим, о конце доступа, о платеже и сводка преподавателям.

Запуск: `manage.py run_reminders` раз в день (cron или таймер systemd) либо кнопкой в разделе
«Контроль обучения». Повторный запуск в тот же период ничего не дублирует: у каждого
напоминания есть ключ, а период повтора задаёт администратор (repeat_days).
"""
from datetime import date, timedelta

from django.utils import timezone

from lms.models import Enrollment, User

from .control import KINDS, risks
from .models import ControlSettings
from .service import family, notify

STUDENT_KINDS = ('not_started', 'inactive', 'behind', 'failed_quiz', 'overdue', 'attestation')
money = lambda v: f'{v:,.2f}'.replace(',', ' ').replace('.00', '') + ' ₽'


def run(now=None):
    now = now or timezone.now()
    cfg = ControlSettings.load()
    period = now.date().toordinal() // max(1, cfg.repeat_days)
    sent = {'lagging': 0, 'ending': 0, 'teacher_digest': 0, 'payment_due': 0}
    rows = risks(Enrollment.objects.all(), now, cfg)
    by_teacher = {}
    for row in rows:
        e = Enrollment.objects.select_related('student').get(pk=row['enrollment'])
        kinds = {p['kind']: p['details'] for p in row['problems']}
        recipients = []
        if cfg.remind_students:
            recipients.append(e.student)
        if cfg.remind_parents:
            recipients += family(e.student)[1:]
        student_part = [f'{KINDS[k].lower()} ({d})' for k, d in kinds.items() if k in STUDENT_KINDS]
        for person in recipients:
            if student_part and notify(person, 'lagging', {'course': row['course']['title'], 'details': '; '.join(student_part)},
                                       dedup_key=f'lagging:{e.pk}:{period}'):
                sent['lagging'] += 1
            if 'ending' in kinds and notify(person, 'ending', {
                    'course': row['course']['title'], 'percent': row['progress'],
                    'date': timezone.localtime(e.access_until).strftime('%d.%m.%Y')}, dedup_key=f'ending:{e.pk}'):
                sent['ending'] += 1
        if row['teacher']:
            by_teacher.setdefault(row['teacher']['id'], []).append(row)
    if cfg.remind_teachers:
        for teacher in User.objects.filter(pk__in=by_teacher, is_active=True):
            lines = [f'• {r["student"]["name"]}, «{r["course"]["title"]}»: ' +
                     '; '.join(p['label'].lower() for p in r['problems']) for r in by_teacher[teacher.pk]]
            if notify(teacher, 'teacher_digest', {'details': f'Учеников, которым нужно внимание: {len(lines)}\n' + '\n'.join(lines)},
                      link='/teacher/#risks', dedup_key=f'digest:{teacher.pk}:{period}'):
                sent['teacher_digest'] += 1
    sent['payment_due'] = payment_reminders(now, cfg)
    return sent


def payment_reminders(now, cfg):
    from crm.models import Contract
    from crm.views import contract_money, contracts_qs
    today = timezone.localtime(now).date()
    count = 0
    for c in contracts_qs().filter(status=Contract.Status.ACTIVE).exclude(financing__in=('credit', 'split')):
        nxt = contract_money(c, today)['next_payment']
        if not nxt:
            continue
        due = date.fromisoformat(nxt['due_date'])
        if not (today <= due <= today + timedelta(days=cfg.payment_days)):
            continue
        people = (family(c.client.user) if c.client.user_id else []) or list(c.client.guardians.filter(is_active=True))
        for person in dict.fromkeys(people):
            if notify(person, 'payment_due', {'contract': c.number, 'course': c.course.title, 'date': due.strftime('%d.%m.%Y'),
                                              'amount': money(nxt['amount'])}, dedup_key=f'payment_due:{c.pk}:{due}'):
                count += 1
    return count
