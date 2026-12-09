"""Контроль обучения (п. 12) и уведомления (п. 17)."""
from datetime import timedelta

from django.core import mail
from django.utils import timezone
from rest_framework.test import APITestCase

from lms.models import Assignment, Course, Enrollment, Lesson, Module, Submission, SubmissionVersion, User
from notify.models import ControlSettings, Delivery, Notification
from notify.reminders import run


class ControlTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create(username='adm', role='admin', email='adm@example.org')
        cls.teacher = User.objects.create(username='t1', role='teacher', first_name='Виктор', email='t1@example.org')
        cls.other = User.objects.create(username='t2', role='teacher')
        cls.student = User.objects.create(username='s1', role='student', first_name='Иван', email='ivan@example.org', phone='+79990000000')
        cls.reader = User.objects.create(username='emp', role='employee', crm_access={'clients': 'read'})
        cls.course = Course.objects.create(title='Сварка', status='published')
        m = Module.objects.create(course=cls.course, title='М1')
        cls.lesson = Lesson.objects.create(module=m, title='Урок 1')
        cls.task = Assignment.objects.create(lesson=cls.lesson, title='СИЗ', due_days=1)

    def setUp(self):
        now = timezone.now()
        self.enr = Enrollment.objects.create(student=self.student, course=self.course, teacher=self.teacher,
                                             access_from=now - timedelta(days=8), access_until=now + timedelta(days=2))

    def as_(self, user):
        self.client.force_authenticate(user)

    def kinds(self, user):
        self.as_(user)
        res = self.client.get('/api/control/risks')
        self.assertEqual(res.status_code, 200, res.data)
        return {p['kind'] for r in res.data['rows'] for p in r['problems']}, res.data['rows']

    def test_detects_problems_and_respects_scope(self):
        kinds, rows = self.kinds(self.admin)
        self.assertEqual(kinds, {'not_started', 'inactive', 'behind', 'overdue', 'ending'})
        self.assertEqual(rows[0]['student']['name'], self.student.full_name)
        self.assertEqual(self.kinds(self.teacher)[0], kinds)  # свой ученик
        self.assertEqual(self.kinds(self.other)[1], [])       # чужой преподаватель не видит
        self.as_(self.student)
        self.assertEqual(self.client.get('/api/control/risks').status_code, 403)
        self.as_(self.reader)
        self.assertEqual(self.client.get('/api/control/risks').status_code, 403)

    def test_unreviewed_work_and_thresholds(self):
        sub = Submission.objects.create(assignment=self.task, student=self.student, enrollment=self.enr, status='submitted')
        SubmissionVersion.objects.create(submission=sub, number=1, text='ответ', created_at=timezone.now() - timedelta(days=5))
        kinds, _ = self.kinds(self.admin)
        self.assertIn('unreviewed', kinds)
        self.assertNotIn('overdue', kinds)  # работа отправлена — не просрочка
        self.assertNotIn('not_started', kinds)
        self.as_(self.admin)
        self.assertEqual(self.client.put('/api/control/settings', {'unreviewed_days': 7, 'ending_days': 1}, format='json').status_code, 200)
        self.assertEqual(self.client.put('/api/control/settings', {'inactive_days': 0}, format='json').status_code, 400)
        kinds, _ = self.kinds(self.admin)
        self.assertNotIn('unreviewed', kinds)
        self.assertNotIn('ending', kinds)

    def test_daily_run_sends_once_and_logs_channels(self):
        with self.captureOnCommitCallbacks(execute=True):
            sent = run()
        self.assertEqual((sent['lagging'], sent['ending'], sent['teacher_digest']), (1, 1, 1))
        lagging = Notification.objects.get(user=self.student, event='lagging')
        self.assertIn('Сварка', lagging.text)
        self.assertIn('не приступил', lagging.text)
        digest = Notification.objects.get(user=self.teacher, event='teacher_digest')
        self.assertIn(self.student.full_name, digest.text)
        self.assertEqual({m.to[0] for m in mail.outbox}, {'ivan@example.org', 't1@example.org'})
        self.assertTrue(Delivery.objects.filter(channel='email', status='sent', address='ivan@example.org').exists())
        with self.captureOnCommitCallbacks(execute=True):
            again = run()
        self.assertEqual(sum(again.values()), 0)  # тот же период — без повторов
        ControlSettings.objects.update(remind_students=False, remind_teachers=False)
        Notification.objects.all().delete()
        self.assertEqual(sum(run().values()), 0)

    def test_events_templates_and_my_notifications(self):
        self.as_(self.admin)
        other = User.objects.create(username='s2', role='student', first_name='Анна')
        with self.captureOnCommitCallbacks(execute=True):
            res = self.client.post('/api/admin/enrollments', {'student': other.pk, 'course': self.course.pk,
                                                               'teacher': self.teacher.pk, 'days': 30}, format='json')
        self.assertEqual(res.status_code, 201, res.data)
        note = Notification.objects.get(user=other, event='course_open')
        self.assertIn('«Сварка»', note.title)
        self.assertTrue(Delivery.objects.filter(notification=note, channel='email', status='skipped').exists())  # нет почты
        # шаблон: свои слова, отключение и защита подстановок
        res = self.client.put('/api/notify/templates/new_assignment', {
            'title': 'Задание {assignment}', 'body': '{name.__class__} {name}: {lesson}', 'channels': ['site', 'sms'], 'enabled': True},
            format='json')
        self.assertEqual(res.status_code, 200, res.data)
        with self.settings(SMS_BACKEND='console'), self.captureOnCommitCallbacks(execute=True):
            self.client.post(f'/api/admin/lessons/{self.lesson.pk}/assignments', {'title': 'Шов'}, format='json')
        note = Notification.objects.get(user=self.student, event='new_assignment')
        self.assertEqual(note.text, '{name.__class__} Иван: Урок 1')
        self.assertTrue(Delivery.objects.filter(notification=note, channel='sms', status='sent').exists())
        self.client.put('/api/notify/templates/new_assignment', {'title': 'x', 'body': 'x', 'channels': ['site'], 'enabled': False}, format='json')
        self.client.post(f'/api/admin/lessons/{self.lesson.pk}/assignments', {'title': 'Ещё'}, format='json')
        self.assertEqual(Notification.objects.filter(event='new_assignment').count(), 2)  # Иван и Анна, третьего нет
        self.assertEqual(self.client.delete('/api/notify/templates/new_assignment').data['enabled'], True)
        log = self.client.get('/api/notify/log?channel=sms').data
        self.assertEqual({r['status'] for r in log}, {'sent', 'skipped'})  # у Анны нет телефона
        # ученик читает свои уведомления, чужих не видит
        self.as_(self.student)
        mine = self.client.get('/api/notifications').data
        self.assertEqual(mine['unread'], 1)
        self.assertEqual(self.client.post('/api/notifications', {}, format='json').data['unread'], 0)
        self.assertEqual(self.client.get('/api/notify/log').status_code, 403)
        self.as_(other)
        self.assertEqual([n['event'] for n in self.client.get('/api/notifications').data['items']], ['new_assignment', 'course_open'])
