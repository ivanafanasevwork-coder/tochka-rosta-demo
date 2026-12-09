"""Автоматический поиск учеников, которым нужно внимание (п. 12 ТЗ).

Считается при каждом запросе по текущим данным, поэтому список всегда актуален.
Пороги задаёт администратор в ControlSettings.
"""
from datetime import timedelta

from django.db.models import Max, Q
from django.utils import timezone

from lms import access
from lms.models import (Assignment, Course, Enrollment, LessonProgress, Quiz, QuizAttempt, Submission,
                        SubmissionVersion, User)
from lms.views import student_progress

from .models import ControlSettings

KINDS = {
    'not_started': 'Не приступил к обучению',
    'inactive': 'Давно не заходил',
    'behind': 'Отстаёт от графика',
    'failed_quiz': 'Не сдал тест',
    'overdue': 'Просрочил задание',
    'unreviewed': 'Работа ждёт проверки',
    'ending': 'Скоро конец доступа',
    'attestation': 'Не завершил аттестацию',
}


def days_ago(dt, now):
    return (now - dt).days if dt else None


def risks(enrollments, now=None, cfg=None):
    """Список проблем по каждому зачислению. Возвращает только зачисления, где что-то найдено."""
    now = now or timezone.now()
    cfg = cfg or ControlSettings.load()
    rows = []
    enrollments = enrollments.filter(status=Enrollment.Status.ACTIVE, course__status=Course.Status.PUBLISHED,
                                     access_from__lte=now).select_related('student', 'course', 'teacher', 'group__teacher')
    for e in enrollments:
        if e.access_until and e.access_until <= now:
            continue
        s, c = e.student, e.course
        found = []
        progress = student_progress(s, c)
        touched = LessonProgress.objects.filter(student=s, lesson__module__course=c).exists() or \
            Submission.objects.filter(student=s, assignment__lesson__module__course=c).exclude(
                status=Submission.Status.NOT_STARTED).exists()
        enrolled_days = days_ago(e.access_from, now)
        if not touched and enrolled_days >= cfg.not_started_days:
            found.append(('not_started', f'зачислен {enrolled_days} дн. назад, ни одного урока'))
        seen = s.last_login
        quiet = days_ago(seen, now) if seen else enrolled_days
        if quiet is not None and quiet >= cfg.inactive_days:
            found.append(('inactive', f'не заходил {quiet} дн.' if seen else f'ни разу не входил за {quiet} дн.'))
        if e.access_until and progress['lessons_total']:
            span = (e.access_until - e.access_from).total_seconds()
            expected = round(min(1, max(0, (now - e.access_from).total_seconds() / span)) * 100) if span > 0 else 100
            if progress['percent'] + cfg.behind_percent < expected:
                found.append(('behind', f'пройдено {progress["percent"]}% при ожидаемых {expected}%'))
        # тесты: последняя проверенная попытка не сдана и сданной нет
        quizzes = Quiz.objects.filter(course=c, author=e.effective_teacher) if e.effective_teacher else Quiz.objects.none()
        failed, final_open = [], []
        for q in quizzes:
            tries = QuizAttempt.objects.filter(quiz=q, student=s, state='graded')
            if tries.filter(passed=True).exists():
                continue
            if tries.exists():
                left = max(0, q.max_attempts - tries.count()) if q.max_attempts else None
                failed.append(f'«{q.title}»' + (f', осталось попыток: {left}' if left is not None else ''))
            if q.module_id is None:
                final_open.append(q.title)
        if failed:
            found.append(('failed_quiz', '; '.join(failed)))
        overdue = []
        for a in Assignment.objects.filter(lesson__module__course=c, is_archived=False, lesson__is_archived=False,
                                           due_days__isnull=False):
            due = e.access_from + timedelta(days=a.due_days)
            if due >= now:
                continue
            sub = Submission.objects.filter(assignment=a, student=s).first()
            if not sub or sub.status in Submission.CAN_SUBMIT:
                overdue.append(f'«{a.title}» (срок {timezone.localtime(due):%d.%m})')
        if overdue:
            found.append(('overdue', ', '.join(overdue)))
        waiting = Submission.objects.filter(enrollment=e, status__in=(Submission.Status.SUBMITTED, Submission.Status.REVIEWING)) \
            .annotate(sent=Max('versions__created_at')).filter(sent__lte=now - timedelta(days=cfg.unreviewed_days))
        if waiting:
            found.append(('unreviewed', ', '.join(f'«{w.assignment.title}» — {days_ago(w.sent, now)} дн.' for w in waiting)))
        if e.access_until and e.access_until - now <= timedelta(days=cfg.ending_days) and progress['percent'] < 100:
            found.append(('ending', f'доступ до {timezone.localtime(e.access_until):%d.%m.%Y}, пройдено {progress["percent"]}%'))
        if final_open and progress['lessons_total'] and progress['percent'] >= 100:
            found.append(('attestation', 'уроки пройдены, итоговый тест не сдан: ' + ', '.join(f'«{t}»' for t in final_open)))
        if found:
            teacher = e.effective_teacher
            rows.append({'enrollment': e.id, 'student': {'id': s.id, 'name': s.full_name, 'username': s.username,
                                                         'last_login': seen.isoformat() if seen else None},
                         'course': {'id': c.id, 'title': c.title},
                         'teacher': {'id': teacher.id, 'name': teacher.full_name} if teacher else None,
                         'group': e.group.name if e.group_id else '',
                         'progress': progress['percent'],
                         'access_until': e.access_until.isoformat() if e.access_until else None,
                         'problems': [{'kind': k, 'label': KINDS[k], 'details': d} for k, d in found]})
    order = list(KINDS)
    rows.sort(key=lambda r: (-len(r['problems']), min(order.index(p['kind']) for p in r['problems']), r['student']['name']))
    return rows


def visible_risks(user, now=None):
    """Администрация видит всех, преподаватель — только закреплённых за ним учеников."""
    if user.role == User.Role.TEACHER:
        return risks(access.teacher_enrollments(user), now)
    return risks(Enrollment.objects.all(), now)
