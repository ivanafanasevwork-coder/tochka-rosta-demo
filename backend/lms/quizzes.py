from datetime import timedelta

from django.db.models import Count, Max, Prefetch, Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from . import assessment as exam
from .access import first_unpassed_module, lesson_states, student_enrollment, teacher_enrollments
from .models import BankQuestion, Course, Enrollment, Module, Quiz, QuizAttempt, User
from .views import require_roles


def integer(value, low, high, message):
    if type(value) is not int or not low <= value <= high:
        raise ValidationError({'detail': message})
    return value


def clean_text(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        raise ValidationError({'detail': f'Введите текст длиной от 1 до {limit} символов.'})
    return value.strip()


def quiz_fields(data):
    raw = data.get('questions')
    if not isinstance(raw, list) or not 1 <= len(raw) <= 50:
        raise ValidationError({'detail': 'Добавьте от 1 до 50 вопросов.'})
    if 'settings' in data:
        return dict(title=clean_text(data.get('title'), 200), questions=[exam.question(q) for q in raw],
                    settings=exam.settings(data['settings'], len(raw)),
                    pass_percent=integer(data.get('pass_percent'), 1, 100, 'Проходной балл — от 1 до 100%.'),
                    max_attempts=integer(data.get('max_attempts'), 1, 100, 'Число попыток — от 1 до 100.'))
    questions = []
    for item in raw:
        choices = item.get('choices') if isinstance(item, dict) else None
        if not isinstance(choices, list) or not 2 <= len(choices) <= 8:
            raise ValidationError({'detail': 'Укажите от 2 до 8 вариантов ответа.'})
        questions.append({'text': clean_text(item.get('text'), 1000),
                          'choices': [clean_text(c, 500) for c in choices],
                          'correct': integer(item.get('correct'), 0, len(choices)-1, 'Отметьте правильный ответ.')})
    return dict(title=clean_text(data.get('title'), 200), questions=questions,
                pass_percent=integer(data.get('pass_percent'), 1, 100, 'Проходной балл — от 1 до 100%.'),
                max_attempts=integer(data.get('max_attempts'), 1, 100, 'Число попыток — от 1 до 100.'))


def quiz_info(quiz):
    return {'id': quiz.pk, 'title': quiz.title, 'course': quiz.course.title, 'pass_percent': quiz.pass_percent,
            'max_attempts': quiz.max_attempts, 'question_count': quiz.settings.get('draw', len(quiz.questions)),
            'settings': quiz.settings, 'module': quiz.module.title if quiz.module_id else None}


def result(attempt, quiz):
    if attempt.paper:
        return exam.summary(attempt)
    return {'number': attempt.number, 'correct_count': attempt.correct_count, 'total': len(quiz.questions),
            'passed': attempt.passed, 'submitted_at': attempt.submitted_at.isoformat()}


def parent_results(student_id):
    return [dict(result(a, a.quiz), title=a.quiz.title, course=a.quiz.course.title)
            for a in QuizAttempt.objects.filter(student_id=student_id).exclude(Q(state='active') & (Q(deadline__isnull=True) | Q(deadline__gt=timezone.now()))).select_related('quiz__course').order_by('-id')]


@api_view(['POST'])
def save_bank_question(request):
    require_roles(request, User.Role.TEACHER)
    q = exam.question(request.data)
    saved, created = BankQuestion.objects.get_or_create(author=request.user, question=q)
    return Response({'source': 'Мой банк', 'question': saved.question}, status=201 if created else 200)


@api_view(['GET', 'POST'])
def teacher_quizzes(request):
    teacher = request.user
    require_roles(request, User.Role.TEACHER)
    courses = Course.objects.filter(pk__in=teacher_enrollments(teacher).values('course_id'), status=Course.Status.PUBLISHED)
    if request.method == 'GET':
        quizzes = Quiz.objects.filter(author=teacher).select_related('course').order_by('-pk')
        return Response({'courses': list(courses.order_by('title').values('id', 'title')),
                         'modules': list(Module.objects.filter(course__in=courses).values('id', 'title', 'course_id')),
                         'bank': [{'source': 'Мой банк', 'question': b.question}
                                  for b in BankQuestion.objects.filter(author=teacher).order_by('id')] +
                                 [{'source': q.title, 'question': item if q.settings else {
                             **item, 'kind': 'single', 'points': 1, 'correct': item['choices'][item['correct']]}}
                             for q in quizzes for item in q.questions],
                         'quizzes': [quiz_info(q) for q in quizzes]})
    course_id = integer(request.data.get('course'), 1, 2**63-1, 'Выберите курс.')
    course = get_object_or_404(courses, pk=course_id)
    module_id = request.data.get('module')
    module = get_object_or_404(Module, course=course, pk=integer(module_id, 1, 2**63-1, 'Выберите модуль.')) if module_id is not None else None
    if module and 'settings' not in request.data:
        exam.fail('Для модульного теста нужны настройки.')
    quiz = Quiz.objects.create(course=course, module=module, author=teacher, **quiz_fields(request.data))
    return Response(quiz_info(quiz), status=201)


@api_view(['GET'])
def teacher_quiz_results(request, pk):
    teacher = request.user
    require_roles(request, User.Role.TEACHER)
    quiz = get_object_or_404(Quiz.objects.select_related('course'), pk=pk, author=teacher)
    roster = teacher_enrollments(teacher).filter(course_id=quiz.course_id).select_related('student').order_by(
        'student__last_name', 'student__first_name', 'student__username')
    if quiz.settings:
        by_student = {}
        for a in quiz.attempts.filter(student_id__in=roster.values('student_id')).order_by('number'):
            by_student.setdefault(a.student_id, []).append(exam.summary(a))
        rows = []
        for e in roster:
            history = by_student.get(e.student_id, [])
            if not history and not (e.is_open() and quiz.course.status == Course.Status.PUBLISHED):
                continue
            best = max((a for a in history if a['state'] == 'graded'),
                       key=lambda a: a['earned'] / a['possible'], default=None)
            rows.append(dict(enrollment=e.pk, name=e.student.full_name, used=len(history),
                             best=best['earned'] if best else None, possible=best['possible'] if best else None,
                             passed=any(a['passed'] for a in history), state=history[-1]['state'] if history else None))
        return Response({'quiz': quiz_info(quiz), 'students': rows})
    totals = quiz.attempts.filter(student_id__in=roster.values('student_id')).values('student_id').annotate(
        used=Count('id'), best=Max('correct_count'), passes=Count('id', filter=Q(passed=True)))
    by_student = {item['student_id']: item for item in totals}
    rows = []
    now = timezone.now()
    for enrollment in roster:
        stats = by_student.get(enrollment.student_id)
        available = quiz.course.status == Course.Status.PUBLISHED and enrollment.is_open(now)
        if stats or available:
            rows.append({'enrollment': enrollment.pk, 'name': enrollment.student.full_name, 'best': stats['best'] if stats else None,
                         'used': stats['used'] if stats else 0, 'passed': bool(stats and stats['passes'])})
    return Response({'quiz': quiz_info(quiz), 'students': rows})


@api_view(['GET'])
def teacher_quiz_history(request, pk):
    teacher = request.user
    require_roles(request, User.Role.TEACHER)
    quiz = get_object_or_404(Quiz, pk=pk, author=teacher)
    enrollment_id = request.query_params.get('enrollment', '')
    if not enrollment_id.isascii() or not enrollment_id.isdigit() or len(enrollment_id) > 18:
        raise Http404
    enrollment = get_object_or_404(teacher_enrollments(teacher), pk=int(enrollment_id), course_id=quiz.course_id)
    attempts = quiz.attempts.filter(student_id=enrollment.student_id).order_by('-number')
    if quiz.settings:
        return Response({'attempts': [exam.detail(a) for a in attempts]})
    return Response({'questions': quiz.questions,
                     'attempts': [dict(result(a, quiz), answers=a.answers) for a in attempts]})


@api_view(['GET'])
def student_quizzes(request):
    student = request.user
    require_roles(request, User.Role.STUDENT)
    enrollments = Enrollment.objects.filter(student=student, course__status=Course.Status.PUBLISHED).select_related('group')
    teachers = {e.course_id: e.teacher_id or (e.group.teacher_id if e.group_id else None)
                for e in enrollments if e.is_open()}
    attempts = QuizAttempt.objects.filter(student=student).order_by('number')
    quizzes = Quiz.objects.filter(course_id__in=teachers).select_related('course').prefetch_related(
        Prefetch('attempts', queryset=attempts, to_attr='own_attempts')).order_by('-pk')
    rows = []
    for q in quizzes:
        if q.author_id != teachers[q.course_id]:
            continue
        row = quiz_info(q)
        if q.settings:
            row['locked'] = lock_reason(student, q)
            history = [exam.summary(a) for a in q.own_attempts]
            finished = any(a.passed for a in q.own_attempts) or (
                len(history) >= q.max_attempts and history[-1]['state'] in ('graded', 'expired'))
            for a, info in zip(q.own_attempts, history):
                if info['state'] == 'graded' and (q.settings['feedback'] == 'after_attempt' or
                                                  (finished and q.settings['feedback'] == 'after_finish')):
                    info['feedback'] = exam.detail(a)
            row['attempts'] = history
        else:
            row.update(questions=[{'text': v['text'], 'choices': v['choices']} for v in q.questions],
                       attempts=[result(a, q) for a in q.own_attempts])
        rows.append(row)
    return Response(rows)


def lock_reason(student, quiz):
    if not quiz.module_id:
        return ''
    gate = first_unpassed_module(student, quiz.course)
    if gate and (quiz.module.order, quiz.module_id) > gate[:2]:
        return 'Сначала сдайте тест «' + gate[2] + '».'
    if any(not st['done'] for st in lesson_states(student, quiz.course) if st['lesson'].module_id == quiz.module_id):
        return 'Сначала завершите уроки модуля «' + quiz.module.title + '».'
    return ''


def assigned_quiz(request, pk):
    require_roles(request, User.Role.STUDENT)
    quiz = get_object_or_404(Quiz.objects.select_related('course', 'author', 'module'), pk=pk)
    enrollment = student_enrollment(request.user, quiz.course)
    if not enrollment or enrollment.effective_teacher != quiz.author:
        raise Http404
    return quiz


@api_view(['POST'])
def start_attempt(request, pk):
    quiz = assigned_quiz(request, pk)
    if not quiz.settings:
        exam.fail('У этого теста нет отдельного старта.')
    reason = lock_reason(request.user, quiz)
    if reason:
        exam.fail(reason)
    number = integer(request.data.get('number'), 1, quiz.max_attempts, 'Лимит попыток исчерпан.')
    attempts = quiz.attempts.filter(student=request.user)
    latest = attempts.order_by('-number').first()
    if latest and number == latest.number and exam.state(latest) == 'active':
        return Response(exam.public_paper(latest))
    if number != (latest.number + 1 if latest else 1) or (latest and (latest.passed or exam.state(latest) in ('active', 'pending'))):
        exam.fail('Попытка недоступна. Обновите список тестов.')
    minutes = quiz.settings['minutes']
    a, _ = QuizAttempt.objects.get_or_create(quiz=quiz, student=request.user, number=number,
        defaults=dict(state='active', paper=exam.draw(quiz), answers=[], correct_count=0, passed=False,
                      deadline=timezone.now() + timedelta(minutes=minutes) if minutes else None))
    if exam.state(a) != 'active':
        exam.fail('Попытка уже завершена.')
    return Response(exam.public_paper(a))


def final_scores(a, marks):
    possible = sum(q['points'] for q in a.paper)
    pending = None in marks
    return dict(marks=marks, state='pending' if pending else 'graded',
                correct_count=sum(m == q['points'] for q, m in zip(a.paper, marks)),
                passed=not pending and sum(marks) * 100 >= possible * a.quiz.pass_percent)


@api_view(['POST'])
def review_attempt(request, pk):
    require_roles(request, User.Role.TEACHER)
    a = get_object_or_404(QuizAttempt.objects.select_related('quiz'), pk=pk, quiz__author=request.user)
    if not teacher_enrollments(request.user).filter(student=a.student, course=a.quiz.course).exists():
        raise Http404
    scores = request.data.get('scores')
    if not a.paper or not isinstance(scores, list) or len(scores) != sum(q['kind'] == 'text' for q in a.paper):
        exam.fail('Укажите балл для каждого открытого ответа.')
    grades = iter(scores)
    marks = [exam.bounded(next(grades), 0, q['points'], 'Оценка') if q['kind'] == 'text' else m
             for q, m in zip(a.paper, a.marks)]
    if a.state != 'pending' or not QuizAttempt.objects.filter(pk=pk, state='pending').update(**final_scores(a, marks)):
        exam.fail('Попытка уже проверена или ещё не отправлена.')
    a.refresh_from_db()
    return Response(exam.summary(a))


@api_view(['POST'])
def submit_attempt(request, pk):
    student = request.user
    require_roles(request, User.Role.STUDENT)
    quiz = get_object_or_404(Quiz.objects.select_related('course'), pk=pk)
    enrollment = student_enrollment(student, quiz.course)
    if not enrollment or enrollment.effective_teacher != quiz.author:
        raise Http404
    if quiz.settings:
        number = integer(request.data.get('number'), 1, quiz.max_attempts, 'Неверный номер попытки.')
        a = get_object_or_404(QuizAttempt, quiz=quiz, student=student, number=number)
        raw = request.data.get('answers')
        if not isinstance(raw, list) or len(raw) != len(a.paper):
            exam.fail('Ответьте на все вопросы.')
        values = [exam.answer(q, v) for q, v in zip(a.paper, raw)]
        if a.state in ('graded', 'pending') and a.answers == values:
            return Response(exam.summary(a))
        if exam.state(a) != 'active':
            exam.fail('Попытка завершена или время истекло.')
        marks = [exam.grade(q, v) for q, v in zip(a.paper, values)]
        now = timezone.now()
        updated = QuizAttempt.objects.filter(pk=a.pk, state='active').filter(
            Q(deadline__isnull=True) | Q(deadline__gt=now)).update(
                answers=values, submitted_at=now, **final_scores(a, marks))
        a.refresh_from_db()
        if not updated and (a.answers != values or a.state not in ('graded', 'pending')):
            exam.fail('Попытка завершена или время истекло.')
        return Response(exam.summary(a))
    answers = request.data.get('answers')
    if not isinstance(answers, list) or len(answers) != len(quiz.questions):
        raise ValidationError({'detail': 'Ответьте на все вопросы.'})
    for answer, item in zip(answers, quiz.questions):
        integer(answer, 0, len(item['choices']) - 1, 'Выберите один из предложенных ответов.')
    number = integer(request.data.get('number'), 1, quiz.max_attempts, 'Лимит попыток исчерпан или номер неверен.')
    attempts = quiz.attempts.filter(student=student)

    def replay(previous):
        if previous.answers == answers:
            return Response(result(previous, quiz))
        return Response({'detail': 'Эта попытка уже отправлена. Обновите список тестов.'}, status=409)

    latest = attempts.order_by('-number').first()
    if latest and number <= latest.number:
        return replay(attempts.get(number=number))
    if (latest and latest.passed) or number != (latest.number + 1 if latest else 1):
        raise ValidationError({'detail': 'Тест уже сдан или номер попытки устарел.'})
    score = sum(a == q['correct'] for a, q in zip(answers, quiz.questions))
    attempt, created = QuizAttempt.objects.get_or_create(
        quiz=quiz, student=student, number=number,
        defaults={'answers': answers, 'correct_count': score,
                  'passed': score * 100 >= quiz.pass_percent * len(answers)})
    if not created:
        return replay(attempt)
    return Response(result(attempt, quiz), status=201)
