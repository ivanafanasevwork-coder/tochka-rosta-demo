"""Уведомления о событиях платформы. Вызываются из обработчиков API после успешного действия."""
from django.utils import timezone

from .service import family, notify


def registered(user):
    notify(user, 'registration', dedup_key='registration')


def course_opened(e):
    teacher = e.effective_teacher
    ctx = {'course': e.course.title, 'teacher': teacher.full_name if teacher else 'будет назначен',
           'until': ' до ' + timezone.localtime(e.access_until).strftime('%d.%m.%Y') if e.access_until else ''}
    for person in family(e.student):
        notify(person, 'course_open', ctx, dedup_key=f'course_open:{e.pk}')


def assignment_added(a):
    from lms.models import Course, Enrollment
    course = a.lesson.module.course
    if course.status != Course.Status.PUBLISHED:
        return
    for e in Enrollment.objects.filter(course=course, status=Enrollment.Status.ACTIVE).select_related('student'):
        notify(e.student, 'new_assignment', {'course': course.title, 'assignment': a.title, 'lesson': a.lesson.title},
               dedup_key=f'assignment:{a.pk}')


def reviewed(sub, review):
    a = sub.assignment
    ctx = {'assignment': a.title, 'course': a.lesson.module.course.title, 'decision': review.get_decision_display().lower(),
           'score': f' Оценка: {review.score} из {a.max_score}.' if review.score is not None else '',
           'comment': f' Комментарий: {review.comment}' if review.comment else ''}
    for person in family(sub.student):
        notify(person, 'review', ctx, dedup_key=f'review:{review.pk}')


def paid(payment, amount_label):
    c = payment.contract
    people = family(c.client.user) if c.client.user_id else list(c.client.guardians.filter(is_active=True))
    for person in dict.fromkeys(people):
        notify(person, 'payment', {'amount': amount_label, 'contract': c.number, 'course': c.course.title},
               dedup_key=f'payment:{payment.pk}')


def message_sent(msg):
    text = msg.text[:300] if msg.text else 'вложение'
    for person in msg.chat.members.exclude(pk=msg.sender_id):
        notify(person, 'message', {'sender': msg.sender.full_name, 'text': text},
               link='/messenger/#room-' + str(msg.chat_id) if person.role not in ('student', 'parent') else '',
               dedup_key=f'message:{msg.pk}')
