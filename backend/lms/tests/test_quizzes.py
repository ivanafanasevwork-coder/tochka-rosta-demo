from django.test import TestCase
from rest_framework.test import APIClient

from crm.models import Client
from lms.models import Course, Enrollment, QuizAttempt, User


class QuizTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create(username='teacher', role='teacher')
        cls.other = User.objects.create(username='other', role='teacher')
        cls.student = User.objects.create(username='student', role='student')
        cls.parent = User.objects.create(username='parent', role='parent')
        cls.course = Course.objects.create(title='Рисунок', status='published')
        cls.enrollment = Enrollment.objects.create(student=cls.student, teacher=cls.teacher, course=cls.course)
        cls.child = Client.objects.create(first_name='Софья', user=cls.student, age_group_hint='child')
        cls.child.guardians.add(cls.parent)

    def as_user(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def publish(self, **fields):
        data = dict(course=self.course.id, title='Свет и тень', max_attempts=2, pass_percent=50,
                    questions=[{'text': 'Вопрос', 'choices': ['А', 'Б'], 'correct': i} for i in (0, 1)])
        return self.as_user(self.teacher).post('/api/teacher/quizzes', dict(data, **fields), format='json')

    def test_grade_retries_and_parent_visibility(self):
        quiz = self.publish()
        self.assertEqual(quiz.status_code, 201)
        client = self.as_user(self.student)
        url = f"/api/student/quizzes/{quiz.data['id']}/attempts"
        def submit(number, answers):
            return client.post(url, {'number': number, 'answers': answers}, format='json')
        item = client.get('/api/student/quizzes').data[0]
        self.assertNotIn('correct', item['questions'][0])
        self.assertEqual(submit(1, [0]).status_code, 400)
        self.assertEqual(submit(1, [False, 1]).status_code, 400)
        self.assertEqual(submit(2, [1, 0]).status_code, 400)
        self.assertFalse(submit(1, [1, 0]).data['passed'])
        self.assertEqual(submit(1, [1, 0]).status_code, 200)
        self.assertEqual(submit(1, [0, 1]).status_code, 409)
        self.assertTrue(submit(2, [1, 1]).data['passed'])
        self.assertEqual(submit(3, [0, 1]).status_code, 400)
        self.assertEqual(QuizAttempt.objects.count(), 2)
        detail = f'/api/parent/children/{self.child.pk}'
        parent = self.as_user(self.parent)
        results = parent.get(detail).data['quiz_results']
        self.assertEqual([(r['number'], r['correct_count'], r['passed']) for r in results], [(2, 1, True), (1, 0, False)])
        self.assertNotIn('answers', results[0])
        self.child.guardians.clear()
        self.assertEqual(parent.get(detail).status_code, 404)

    def test_limits_and_assignment(self):
        self.assertEqual(self.publish(questions=[]).status_code, 400)
        self.assertEqual(self.publish(pass_percent=101).status_code, 400)
        self.assertEqual(self.publish(max_attempts=0).status_code, 400)
        quiz = self.publish(max_attempts=1, pass_percent=51).data
        client = self.as_user(self.student)
        url = f"/api/student/quizzes/{quiz['id']}/attempts"
        self.assertEqual(client.post('/api/teacher/quizzes', {}, format='json').status_code, 403)
        self.assertFalse(client.post(url, {'answers': [0, 0], 'number': 1}, format='json').data['passed'])
        self.assertEqual(client.post(url, {'answers': [0, 1], 'number': 2}, format='json').status_code, 400)
        self.enrollment.teacher = self.other
        self.enrollment.save()
        self.assertEqual(client.get('/api/student/quizzes').data, [])
        self.assertEqual(client.post(url, {}, format='json').status_code, 404)
        self.assertEqual(self.publish().status_code, 404)

    def test_teacher_journal_scores_roster_and_permissions(self):
        from lms.models import StudyGroup

        quiz = self.publish(pass_percent=100).data
        url = f"/api/teacher/quizzes/{quiz['id']}/results"
        teacher = self.as_user(self.teacher)
        student = self.as_user(self.student)
        submit = f"/api/student/quizzes/{quiz['id']}/attempts"
        group = StudyGroup.objects.create(name='А', teacher=self.teacher)
        for name, assigned in [('group-student', None), ('other-student', self.other)]:
            pupil = User.objects.create(username=name, role='student')
            Enrollment.objects.create(student=pupil, course=self.course, group=group, teacher=assigned)

        def rows():
            response = teacher.get(url)
            self.assertEqual(response.status_code, 200)
            return {row['name']: row for row in response.data['students']}

        initial = rows()
        self.assertEqual(set(initial), {'student', 'group-student'})
        self.assertEqual(initial['student'], dict(enrollment=self.enrollment.pk, name='student', used=0, best=None, passed=False))
        self.assertEqual(self.as_user(self.other).get(url).status_code, 404)
        for user in (self.parent, self.student):
            self.assertEqual(self.as_user(user).get(url).status_code, 403)

        for n, answers in [(1, [0, 0]), (2, [1, 0])]:
            self.assertEqual(student.post(submit, {'number': n, 'answers': answers}, format='json').status_code, 201)
        self.assertEqual(rows()['student'], dict(enrollment=self.enrollment.pk, name='student', used=2, best=1, passed=False))
        group_user = User.objects.get(username='group-student')
        self.as_user(group_user).post(submit, {'number': 1, 'answers': [0, 1]}, format='json')
        self.assertEqual(rows()['group-student'], dict(enrollment=group_user.enrollments.get().pk, name='group-student', used=1, best=2, passed=True))
        second = self.publish().data
        fresh = teacher.get(f"/api/teacher/quizzes/{second['id']}/results").data['students']
        self.assertTrue(all(row['used'] == 0 for row in fresh))
        self.enrollment.status = Enrollment.Status.FINISHED
        self.enrollment.save()
        self.assertEqual(rows()['student']['best'], 1)
        self.enrollment.teacher = self.other
        self.enrollment.save()
        self.assertNotIn('student', rows())

    def test_teacher_can_review_each_attempt_of_own_student(self):
        quiz_id = self.publish(pass_percent=100).data['id']
        teacher = self.as_user(self.teacher)
        student = self.as_user(self.student)
        endpoint = f'/api/teacher/quizzes/{quiz_id}/history'
        history = f'{endpoint}?enrollment={self.enrollment.pk}'
        self.assertEqual(teacher.get(history).data['attempts'], [])
        for n, answers in [(1, [0, 0]), (2, [0, 1])]:
            submitted = student.post(f'/api/student/quizzes/{quiz_id}/attempts',
                                     {'number': n, 'answers': answers}, format='json')
            self.assertEqual(submitted.status_code, 201)
        self.enrollment.status = Enrollment.Status.FINISHED
        self.enrollment.save()
        data = teacher.get(history).data
        self.assertEqual(data['questions'][1], {'text': 'Вопрос', 'choices': ['А', 'Б'], 'correct': 1})
        self.assertEqual([(a['number'], a['answers'], a['correct_count'], a['passed']) for a in data['attempts']],
                         [(2, [0, 1], 2, True), (1, [0, 0], 1, False)])
        self.assertEqual(self.as_user(self.other).get(history).status_code, 404)
        for user in (self.parent, self.student):
            self.assertEqual(self.as_user(user).get(history).status_code, 403)
        for value in ('', 'abc', '-1'):
            self.assertEqual(teacher.get(endpoint, {'enrollment': value}).status_code, 404)
        other_course = Course.objects.create(title='Другой курс', status='published')
        other_enrollment = Enrollment.objects.create(course=other_course, teacher=self.teacher, student=self.student)
        self.assertEqual(teacher.get(endpoint, {'enrollment': other_enrollment.pk}).status_code, 404)
        self.enrollment.teacher = self.other
        self.enrollment.save()
        self.assertEqual(teacher.get(history).status_code, 404)
