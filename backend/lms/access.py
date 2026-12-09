"""Проверка прав. Все запросы к данным учеников идут через эти функции.

Правило: объект, к которому нет доступа, возвращается как 404, чтобы по номеру
в адресе нельзя было даже узнать, существует ли чужая работа или файл.
"""
from django.db.models import Q
from django.http import Http404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from .models import (Course, Enrollment, Lesson, LessonProgress,
                     Quiz, QuizAttempt, Submission, User)


# ---------- кто чей ----------

def teacher_enrollments(teacher):
    """Зачисления, где пользователь — преподаватель (лично или через группу)."""
    return Enrollment.objects.filter(
        Q(teacher=teacher) | Q(teacher__isnull=True, group__teacher=teacher))


def visible_enrollments(user):
    if user.is_manager:
        return Enrollment.objects.all()
    if user.role == User.Role.TEACHER:
        return teacher_enrollments(user)
    return Enrollment.objects.filter(student=user)


def visible_submissions(user):
    return Submission.objects.filter(enrollment__in=visible_enrollments(user))


def get_submission_or_404(user, pk):
    sub = visible_submissions(user).filter(pk=pk).select_related(
        'assignment__lesson__module__course', 'student', 'enrollment').first()
    if not sub:
        raise Http404
    return sub


def can_review(user, submission):
    if user.is_manager:
        return True
    return user.role == User.Role.TEACHER and submission.enrollment.effective_teacher == user


# ---------- доступ к урокам ----------

def course_lessons(course):
    """Уроки курса в порядке прохождения (без архивных)."""
    return list(Lesson.objects.filter(module__course=course, is_archived=False)
                .select_related('module').order_by('module__order', 'module_id', 'order', 'id'))


def lesson_completed(student, lesson):
    """Урок пройден: если есть задания — все приняты; иначе отмечен просмотренным."""
    assignments = [a for a in lesson.assignments.all() if not a.is_archived]
    if assignments:
        accepted = Submission.objects.filter(student=student, assignment__in=assignments,
                                             status=Submission.Status.ACCEPTED).count()
        return accepted == len(assignments)
    return LessonProgress.objects.filter(student=student, lesson=lesson, completed_at__isnull=False).exists()


def first_unpassed_module(student, course):
    enrollment = Enrollment.objects.filter(student=student, course=course).select_related('group').first()
    if not enrollment:
        return None
    teacher_id = enrollment.teacher_id or (enrollment.group.teacher_id if enrollment.group_id else None)
    passed = QuizAttempt.objects.filter(student=student, passed=True).values('quiz_id')
    return Quiz.objects.filter(course=course, author_id=teacher_id, module__isnull=False).exclude(
        pk__in=passed).order_by('module__order', 'module_id').values_list('module__order', 'module_id', 'title').first()


def lesson_states(student, course, now=None):
    """Для каждого урока курса: открыт ли он ученику и пройден ли."""
    now = now or timezone.now()
    gate = first_unpassed_module(student, course)
    result, prev_done = [], True
    for lesson in course_lessons(course):
        done = lesson_completed(student, lesson)
        if course.access_mode == Course.Access.SEQUENTIAL:
            is_open = prev_done
        elif course.access_mode == Course.Access.SCHEDULE:
            is_open = lesson.opens_at is None or lesson.opens_at <= now
        else:
            is_open = True
        blocked = gate and (lesson.module.order, lesson.module_id) > gate[:2]
        result.append({'lesson': lesson, 'open': is_open and not blocked, 'done': done,
                       'gate': gate[2] if blocked else None})
        prev_done = done
    return result


def student_enrollment(student, course):
    enr = Enrollment.objects.filter(student=student, course=course).first()
    if not enr or not enr.is_open() or course.status != Course.Status.PUBLISHED:
        return None
    return enr


def lesson_access(user, lesson_id):
    """Возвращает (урок, зачисление ученика или None). Иначе 404."""
    lesson = Lesson.objects.filter(pk=lesson_id, is_archived=False).select_related('module__course').first()
    if not lesson:
        raise Http404
    course = lesson.module.course
    if user.is_manager:
        return lesson, None
    if user.role == User.Role.TEACHER:
        if teacher_enrollments(user).filter(course=course).exists():
            return lesson, None
        raise Http404
    if user.role == User.Role.STUDENT:
        enr = student_enrollment(user, course)
        if enr:
            state = next((s for s in lesson_states(user, course) if s['lesson'].id == lesson.id), None)
            if state and state['open']:
                return lesson, enr
            if state:
                raise PermissionDenied('Урок ещё закрыт: он откроется после предыдущих уроков или по расписанию.')
    raise Http404


def course_assignments(course):
    plan = getattr(course, 'plan', None)
    if not plan:
        return {'group_ids': [], 'teacher_ids': []}
    groups = list(plan.groups.all())
    teachers = {u.pk for u in plan.teachers.all()}
    teachers.update(g.group.teacher_id for g in groups if g.group.teacher_id)
    return {'group_ids': [g.group_id for g in groups], 'teacher_ids': sorted(teachers)}


def check_course_assignment(course, teacher, group):
    from rest_framework.exceptions import ValidationError
    choices = course_assignments(course)
    if group and choices['group_ids'] and group.pk not in choices['group_ids']:
        raise ValidationError('Эта группа не назначена на курс.')
    if teacher and choices['teacher_ids'] and teacher.pk not in choices['teacher_ids']:
        raise ValidationError('Этот преподаватель не назначен на курс.')
