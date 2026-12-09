"""Переписка ученика и родителя с преподавателем и администрацией (пп. 5–7 ТЗ)."""
from uuid import uuid4

from rest_framework.test import APITestCase

from crm.models import Client
from lms.models import Course, Enrollment, User


class ClientChatTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create(username='adm', role='admin')
        cls.teacher = User.objects.create(username='t1', role='teacher')
        cls.other_teacher = User.objects.create(username='t2', role='teacher')
        cls.student = User.objects.create(username='s1', role='student')
        cls.stranger = User.objects.create(username='s2', role='student')
        cls.parent = User.objects.create(username='p1', role='parent')
        course = Course.objects.create(title='Курс', status='published')
        Enrollment.objects.create(student=cls.student, course=course, teacher=cls.teacher)
        Enrollment.objects.create(student=cls.stranger, course=course, teacher=cls.other_teacher)
        kid = Client.objects.create(first_name='Сын', last_name='Тестов', user=cls.student)
        kid.guardians.add(cls.parent)

    def as_(self, user):
        self.client.force_authenticate(user)

    def ids(self, user):
        self.as_(user)
        res = self.client.get('/api/chat/directory')
        self.assertEqual(res.status_code, 200)
        return {p['id'] for p in res.data['people']}

    def test_contacts_are_limited(self):
        self.assertEqual(self.ids(self.student), {self.admin.pk, self.teacher.pk})
        self.assertEqual(self.ids(self.parent), {self.admin.pk, self.teacher.pk})
        teacher_sees = self.ids(self.teacher)
        self.assertIn(self.student.pk, teacher_sees)
        self.assertIn(self.parent.pk, teacher_sees)
        self.assertNotIn(self.stranger.pk, teacher_sees)
        self.assertNotIn(self.student.pk, self.ids(self.other_teacher))
        self.assertIn(self.stranger.pk, self.ids(self.admin))

    def test_student_writes_to_teacher_only(self):
        self.as_(self.student)
        self.assertEqual(self.client.post('/api/chat/rooms', {'members': [self.stranger.pk]}, format='json').status_code, 400)
        self.assertEqual(self.client.post('/api/chat/rooms', {'members': [self.other_teacher.pk]}, format='json').status_code, 400)
        self.assertEqual(self.client.post('/api/chat/rooms', {'members': [self.teacher.pk, self.admin.pk], 'group': True,
                                                               'title': 'Г'}, format='json').status_code, 403)
        room = self.client.post('/api/chat/rooms', {'members': [self.teacher.pk]}, format='json').data['id']
        thread = f'/api/chat/rooms/{room}/messages'
        self.assertEqual(self.client.post(thread, {'nonce': str(uuid4()), 'text': 'Здравствуйте!'}, format='json').status_code, 201)
        self.assertEqual(self.client.post(thread, {'nonce': str(uuid4()), 'text': 'Задача', 'task_assignee': self.teacher.pk},
                                          format='json').status_code, 403)
        self.as_(self.teacher)
        self.assertEqual(self.client.get('/api/chat/notifications').data['unread'], 1)
        self.assertEqual(self.client.post(thread, {'nonce': str(uuid4()), 'text': 'Добрый день'}, format='json').status_code, 201)
        self.as_(self.stranger)
        self.assertEqual(self.client.get(thread).status_code, 404)
