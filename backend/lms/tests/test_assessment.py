from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from crm.models import Client
from lms.models import Course, Enrollment, Lesson, LessonProgress, Module, QuizAttempt, User

QUESTIONS = [
    dict(kind='single', choices=['А', 'Б'], correct='А'),
    dict(kind='multiple', choices=['А', 'Б', 'В'], correct=['В', 'А']),
    dict(kind='boolean', correct='Верно'),
    dict(kind='match', prompts=['Первый', 'Второй'], choices=['А', 'Б'], correct=['Б', 'А']),
    dict(kind='order', choices=['А', 'Б', 'В'], correct=['Б', 'В', 'А']),
    dict(kind='number', correct='12.50'),
    dict(kind='image', image='https://example.org/figure.png', choices=['Круг', 'Куб'], correct='Круг'),
    dict(kind='text'),
]


class AssessmentTests(TestCase):
    def setUp(self):
        self.teacher = User.objects.create(username='teacher', role='teacher')
        self.pupil = User.objects.create(username='pupil', role='student')
        self.parent = User.objects.create(username='parent', role='parent')
        self.child = Client.objects.create(first_name='Софья', user=self.pupil, age_group_hint='child')
        self.child.guardians.add(self.parent)
        self.course = Course.objects.create(title='Курс', status='published')
        self.enrollment = Enrollment.objects.create(course=self.course, teacher=self.teacher, student=self.pupil)
        self.mod = Module.objects.create(course=self.course, title='Введение', order=1)
        second = Module.objects.create(course=self.course, title='Практика', order=2)
        self.intro = Lesson.objects.create(module=self.mod, title='Первый')
        self.next = Lesson.objects.create(module=second, title='Второй')
        self.t = self.session(self.teacher)
        self.s = self.session(self.pupil)

    def session(self, user):
        session = APIClient()
        session.force_authenticate(user)
        return session

    def publish(self, questions=QUESTIONS, module=None, **settings):
        items = [dict(q, text=q['kind'], points=3) for q in questions]
        payload = dict(course=self.course.pk, module=module, title='Проверка', questions=items,
                       pass_percent=80, max_attempts=2, settings=dict(dict(draw=len(items), minutes=0,
                       feedback='after_finish', shuffle_answers=True, shuffle_questions=True), **settings))
        response = self.t.post('/api/teacher/quizzes', payload, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.quiz = response.data['id']
        self.url = f'/api/student/quizzes/{self.quiz}'

    def start(self, number=1):
        return self.s.post(self.url+'/start', {'number': number}, format='json')

    def submit(self, answers, number=1):
        return self.s.post(self.url+'/attempts', {'number': number, 'answers': answers}, format='json')

    def test_types_review_gate_feedback(self):
        self.publish(module=self.mod.pk)
        lesson_url = f'/api/lessons/{self.next.pk}'
        self.assertEqual(self.s.get(lesson_url).status_code, 403)
        self.assertEqual(self.start().status_code, 400)
        LessonProgress.objects.create(student=self.pupil, lesson=self.intro, completed_at=timezone.now())
        started = self.start()
        self.assertEqual(started.status_code, 200, started.data)
        self.assertEqual(started.data, self.start().data)
        self.assertTrue(all('correct' not in q for q in started.data['questions']))
        key = {q['kind']: q.get('correct') for q in QUESTIONS}
        key.update(number='12,5', text='Свободный ответ')
        submitted = self.submit([key[q['kind']] for q in started.data['questions']])
        self.assertEqual(submitted.data['state'], 'pending')
        self.assertEqual(submitted.data['earned'], 21)
        self.assertNotIn('feedback', self.s.get('/api/student/quizzes').data[0]['attempts'][0])
        self.assertEqual(self.start(2).status_code, 400)
        self.assertEqual(self.s.get(lesson_url).status_code, 403)
        review = f"/api/teacher/attempts/{submitted.data['id']}/review"
        self.assertEqual(self.s.post(review, {'scores':[3]}, format='json').status_code, 403)
        other = self.session(User.objects.create(username='other', role='teacher'))
        self.assertEqual(other.post(review, {'scores':[3]}, format='json').status_code, 404)
        self.assertEqual(self.t.post(review, {'scores':[4]}, format='json').status_code, 400)
        result = self.t.post(review, {'scores':[2]}, format='json').data
        self.assertEqual((result['state'], result['earned'], result['possible'], result['passed']), ('graded', 23, 24, True))
        self.assertEqual(self.t.post(review, {'scores':[0]}, format='json').status_code, 400)
        self.assertEqual(self.s.get(lesson_url).status_code, 200)
        self.assertIn('feedback', self.s.get('/api/student/quizzes').data[0]['attempts'][0])
        family = self.session(self.parent).get(f'/api/parent/children/{self.child.pk}').data['quiz_results'][0]
        self.assertEqual(family['earned'], 23)
        self.assertNotIn('paper', family)
        self.assertEqual(self.start(2).status_code, 400)

    def test_bank_sampling_expiry_and_no_key(self):
        q = dict(QUESTIONS[0], text='Из банка', points=8)
        saved = self.t.post('/api/teacher/question-bank', q, format='json')
        self.assertEqual(saved.status_code, 201)
        self.assertEqual(self.s.post('/api/teacher/question-bank', q, format='json').status_code, 403)
        self.assertIn(saved.data, self.t.get('/api/teacher/quizzes').data['bank'])
        self.publish(QUESTIONS[:3], draw=2, minutes=1, feedback='never')
        first = self.start().data
        self.assertEqual(len(first['questions']), 2)
        self.assertIsNotNone(first['deadline'])
        QuizAttempt.objects.update(deadline=timezone.now()-timedelta(seconds=1))
        keys = {q['kind']:q['correct'] for q in QUESTIONS[:3]}
        self.assertEqual(self.submit([keys[q['kind']] for q in first['questions']]).status_code, 400)
        self.assertEqual(self.s.get('/api/student/quizzes').data[0]['attempts'][0]['state'], 'expired')
        second = self.start(2).data
        answers = [keys[q['kind']] for q in second['questions']]
        self.assertTrue(self.submit(answers,2).data['passed'])
        self.assertTrue(self.submit(answers,2).data['passed'])
        self.assertEqual(self.start(3).status_code, 400)
        self.assertNotIn('feedback', self.s.get('/api/student/quizzes').data[0]['attempts'][1])

    def test_feedback_after_each_or_after_finish(self):
        for policy, visible in [('after_attempt', True), ('after_finish', False)]:
            self.publish([QUESTIONS[0]], feedback=policy)
            self.start()
            self.assertFalse(self.submit(['Б']).data['passed'])
            rows = self.s.get('/api/student/quizzes').data
            row = next(q for q in rows if q['id']==self.quiz)
            self.assertEqual('feedback' in row['attempts'][0], visible)
            self.start(2)
            self.submit(['Б'],2)
            row = next(q for q in self.s.get('/api/student/quizzes').data if q['id']==self.quiz)
            self.assertIn('feedback', row['attempts'][0])
