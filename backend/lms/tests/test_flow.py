"""Сквозной сценарий из ТЗ и проверки, что чужие данные недоступны.

Запуск: python manage.py test lms
"""
import shutil
import tempfile

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from lms.models import AuditLog, Submission, User

PWD = 'Strong-pass-2026'
TMP_MEDIA = tempfile.mkdtemp()


def make_user(username, role, **kw):
    u = User(username=username, role=role, first_name=username.title(), **kw)
    u.set_password(PWD)
    u.save()
    return u


@override_settings(MEDIA_ROOT=TMP_MEDIA)
class PlatformTests(TestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(TMP_MEDIA, ignore_errors=True)

    def setUp(self):
        cache.clear()
        self.admin = make_user('admin', User.Role.ADMIN)
        self.teacher = make_user('teacher', User.Role.TEACHER)
        self.other_teacher = make_user('teacher2', User.Role.TEACHER)

    def client_for(self, username):
        c = APIClient()
        r = c.post('/api/auth/login', {'username': username, 'password': PWD}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        return c

    def build_course(self, admin, access_mode='all'):
        """Администратор собирает и публикует курс: модуль, урок, задание."""
        r = admin.post('/api/admin/courses', {'title': 'Сварщик РДС', 'direction': 'Сварка',
                                              'access_mode': access_mode}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        course_id = r.data['id']
        # Пустой курс опубликовать нельзя
        self.assertEqual(admin.post(f'/api/admin/courses/{course_id}/publish').status_code, 400)
        module_id = admin.post(f'/api/admin/courses/{course_id}/modules', {'title': 'Основы'}, format='json').data['id']
        l1 = admin.post(f'/api/admin/modules/{module_id}/lessons',
                        {'title': 'Охрана труда', 'body': 'Текст', 'video_url': 'https://example.com/v.mp4',
                         'video_duration': 600}, format='json').data['id']
        l2 = admin.post(f'/api/admin/modules/{module_id}/lessons', {'title': 'Швы', 'body': 'Текст'},
                        format='json').data['id']
        a1 = admin.post(f'/api/admin/lessons/{l1}/assignments', {'title': 'СИЗ', 'description': 'Перечислите СИЗ'},
                        format='json').data['id']
        r = admin.post(f'/api/admin/courses/{course_id}/publish')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['version'], 1)
        return course_id, l1, l2, a1

    def create_student(self, admin, username):
        r = admin.post('/api/admin/users', {'username': username, 'password': PWD, 'role': 'student',
                                            'first_name': username.title()}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        return r.data['id']

    # ---------- главный сценарий ----------

    def test_end_to_end_scenario(self):
        admin = self.client_for('admin')
        course_id, l1, l2, a1 = self.build_course(admin)
        ivan_id = self.create_student(admin, 'ivan')
        r = admin.post('/api/admin/enrollments', {'student': ivan_id, 'course': course_id,
                                                  'teacher': self.teacher.id, 'days': 90}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        # Повторное зачисление не создаёт дубль
        self.assertEqual(admin.post('/api/admin/enrollments', {'student': ivan_id, 'course': course_id},
                                    format='json').status_code, 400)

        # Ученик входит, видит курс и «Продолжить обучение»
        ivan = self.client_for('ivan')
        dash = ivan.get('/api/student/dashboard').data
        self.assertEqual(len(dash['courses']), 1)
        self.assertEqual(dash['courses'][0]['continue_lesson']['id'], l1)
        self.assertEqual(dash['courses'][0]['teacher']['id'], self.teacher.id)

        # Открывает урок и отправляет работу с файлом
        lesson = ivan.get(f'/api/lessons/{l1}').data
        self.assertTrue(lesson['assignments'][0]['can_submit'])
        photo = SimpleUploadedFile('siz.jpg', b'\xff\xd8\xff\xe0fakejpeg', content_type='image/jpeg')
        r = ivan.post(f'/api/assignments/{a1}/submit', {'text': 'Маска, краги', 'files': [photo]}, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)
        sub_id = r.data['id']
        file_url = r.data['versions'][0]['attachments'][0]['url']
        self.assertEqual(r.data['status'], 'submitted')
        # Повторно отправить, пока работа не проверена, нельзя
        self.assertEqual(ivan.post(f'/api/assignments/{a1}/submit', {'text': 'ещё'}).status_code, 400)

        # Преподаватель видит работу в очереди, берёт в проверку и возвращает на доработку
        teacher = self.client_for('teacher')
        queue = teacher.get('/api/teacher/queue').data
        self.assertEqual([s['id'] for s in queue], [sub_id])
        self.assertEqual(teacher.get(file_url).status_code, 200)
        self.assertEqual(teacher.post(f'/api/submissions/{sub_id}/take').data['status'], 'reviewing')
        self.assertEqual(teacher.post(f'/api/submissions/{sub_id}/review', {'decision': 'needs_work'},
                                      format='json').status_code, 400)  # без комментария нельзя
        r = teacher.post(f'/api/submissions/{sub_id}/review',
                         {'decision': 'needs_work', 'comment': 'Добавьте спецобувь'}, format='json')
        self.assertEqual(r.data['status'], 'needs_work')

        # Ученик видит комментарий и отправляет вторую версию
        dash = ivan.get('/api/student/dashboard').data
        self.assertEqual(dash['comments'][0]['comment'], 'Добавьте спецобувь')
        r = ivan.post(f'/api/assignments/{a1}/submit', {'text': 'Маска, краги, спецобувь'}, format='multipart')
        self.assertEqual(r.status_code, 201)

        # Преподаватель принимает с оценкой
        r = teacher.post(f'/api/submissions/{sub_id}/review',
                         {'decision': 'accepted', 'score': 5, 'comment': 'Отлично'}, format='json')
        self.assertEqual(r.data['status'], 'accepted')

        # Ученик видит результат и всю историю версий
        sub = ivan.get(f'/api/submissions/{sub_id}').data
        self.assertEqual(sub['status'], 'accepted')
        self.assertEqual(sub['score'], 5)
        self.assertEqual(len(sub['versions']), 2)
        self.assertEqual(sub['versions'][0]['reviews'][0]['decision'], 'needs_work')
        self.assertEqual(sub['versions'][1]['reviews'][0]['comment'], 'Отлично')
        self.assertFalse(sub['can_review'])

        # Действия сотрудников записаны в журнал
        actions = set(AuditLog.objects.values_list('action', flat=True))
        self.assertTrue({'course.publish', 'enrollment.create', 'submission.review'} <= actions)

    # ---------- чужие данные ----------

    def test_other_users_cannot_see_submission(self):
        admin = self.client_for('admin')
        course_id, l1, l2, a1 = self.build_course(admin)
        ivan_id = self.create_student(admin, 'ivan')
        petr_id = self.create_student(admin, 'petr')
        admin.post('/api/admin/enrollments', {'student': ivan_id, 'course': course_id, 'teacher': self.teacher.id},
                   format='json')
        admin.post('/api/admin/enrollments', {'student': petr_id, 'course': course_id, 'teacher': self.other_teacher.id},
                   format='json')
        ivan = self.client_for('ivan')
        f = SimpleUploadedFile('a.pdf', b'%PDF-1.4 test', content_type='application/pdf')
        r = ivan.post(f'/api/assignments/{a1}/submit', {'text': 'ответ', 'files': [f]}, format='multipart')
        sub_id, file_url = r.data['id'], r.data['versions'][0]['attachments'][0]['url']

        # Другой ученик того же курса: ни работы, ни файла, ни в своей сводке
        petr = self.client_for('petr')
        self.assertEqual(petr.get(f'/api/submissions/{sub_id}').status_code, 404)
        self.assertEqual(petr.get(file_url).status_code, 404)
        self.assertEqual(petr.get('/api/student/dashboard').data['submissions'], [])

        # Чужой преподаватель: не видит, не может проверить
        t2 = self.client_for('teacher2')
        self.assertEqual(t2.get(f'/api/submissions/{sub_id}').status_code, 404)
        self.assertEqual(t2.get(file_url).status_code, 404)
        self.assertEqual(t2.post(f'/api/submissions/{sub_id}/review', {'decision': 'accepted'}, format='json').status_code, 404)
        self.assertEqual(t2.get('/api/teacher/queue').data, [])

        # Ученик не может проверять и не попадает в админку
        self.assertEqual(ivan.post(f'/api/submissions/{sub_id}/review', {'decision': 'accepted'},
                                   format='json').status_code, 403)
        self.assertEqual(ivan.get('/api/admin/users').status_code, 403)

        # Без входа — ничего
        self.assertIn(APIClient().get(f'/api/submissions/{sub_id}').status_code, (401, 403))
        self.assertIn(APIClient().get(file_url).status_code, (401, 403))

    # ---------- прогресс видео и порядок уроков ----------

    def test_video_progress_counts_real_watching(self):
        admin = self.client_for('admin')
        course_id, l1, l2, a1 = self.build_course(admin)
        sid = self.create_student(admin, 'ivan')
        admin.post('/api/admin/enrollments', {'student': sid, 'course': course_id}, format='json')
        ivan = self.client_for('ivan')

        # Посмотрел 0–50 с, затем перемотал в конец: позиция 600, просмотрено только 50 с
        ivan.post(f'/api/lessons/{l1}/progress', {'position': 50, 'segments': [[0, 50]]}, format='json')
        r = ivan.post(f'/api/lessons/{l1}/progress', {'position': 600, 'segments': []}, format='json')
        self.assertEqual(r.data['position'], 600)
        self.assertEqual(r.data['watched_seconds'], 50)
        self.assertFalse(r.data['completed'])
        # Слишком длинный «отрезок» за одну отправку не принимается
        r = ivan.post(f'/api/lessons/{l1}/progress', {'segments': [[50, 600]]}, format='json')
        self.assertEqual(r.data['watched_seconds'], 50)
        # Перекрывающиеся отрезки не считаются дважды
        ivan.post(f'/api/lessons/{l1}/progress', {'segments': [[40, 100]]}, format='json')

        # С другого устройства (новая сессия) продолжает с того же места
        other_device = self.client_for('ivan')
        p = other_device.get(f'/api/lessons/{l1}').data['progress']
        self.assertEqual(p['position'], 600)
        self.assertEqual(p['watched_seconds'], 100)

    def test_sequential_mode_locks_next_lesson(self):
        admin = self.client_for('admin')
        course_id, l1, l2, a1 = self.build_course(admin, access_mode='sequential')
        sid = self.create_student(admin, 'ivan')
        admin.post('/api/admin/enrollments', {'student': sid, 'course': course_id, 'teacher': self.teacher.id},
                   format='json')
        ivan = self.client_for('ivan')
        self.assertEqual(ivan.get(f'/api/lessons/{l2}').status_code, 403)
        tree = ivan.get(f'/api/student/courses/{course_id}').data
        self.assertEqual([l['open'] for l in tree['modules'][0]['lessons']], [True, False])

        # Урок 1 пройден, когда задание принято
        sub_id = ivan.post(f'/api/assignments/{a1}/submit', {'text': 'ответ'}).data['id']
        self.client_for('teacher').post(f'/api/submissions/{sub_id}/review', {'decision': 'accepted', 'score': 4},
                                        format='json')
        self.assertEqual(ivan.get(f'/api/lessons/{l2}').status_code, 200)
        self.assertEqual(ivan.get(f'/api/student/courses/{course_id}').data['progress']['lessons_done'], 1)

    def test_unpublished_or_expired_course_is_hidden(self):
        admin = self.client_for('admin')
        r = admin.post('/api/admin/courses', {'title': 'Черновик'}, format='json')
        draft_id = r.data['id']
        m = admin.post(f'/api/admin/courses/{draft_id}/modules', {'title': 'М'}, format='json').data['id']
        lesson_id = admin.post(f'/api/admin/modules/{m}/lessons', {'title': 'У'}, format='json').data['id']
        sid = self.create_student(admin, 'ivan')
        enr = admin.post('/api/admin/enrollments', {'student': sid, 'course': draft_id}, format='json').data['id']
        ivan = self.client_for('ivan')
        self.assertEqual(ivan.get('/api/student/dashboard').data['courses'], [])
        self.assertEqual(ivan.get(f'/api/lessons/{lesson_id}').status_code, 404)

        admin.post(f'/api/admin/courses/{draft_id}/publish')
        self.assertEqual(ivan.get(f'/api/lessons/{lesson_id}').status_code, 200)
        # Приостановка доступа закрывает уроки
        admin.patch(f'/api/admin/enrollments/{enr}', {'status': 'suspended'}, format='json')
        self.assertEqual(ivan.get(f'/api/lessons/{lesson_id}').status_code, 404)

    def test_lesson_with_results_is_archived_not_deleted(self):
        admin = self.client_for('admin')
        course_id, l1, l2, a1 = self.build_course(admin)
        sid = self.create_student(admin, 'ivan')
        admin.post('/api/admin/enrollments', {'student': sid, 'course': course_id}, format='json')
        sent = self.client_for('ivan').post(f'/api/assignments/{a1}/submit', {'text': 'ответ'})
        self.assertEqual(sent.status_code, 201, sent.content)
        r = admin.delete(f'/api/admin/lessons/{l1}')
        self.assertTrue(r.data['archived'])
        self.assertEqual(Submission.objects.count(), 1)
        # Новая публикация повышает версию и не трогает работы
        self.assertEqual(admin.post(f'/api/admin/courses/{course_id}/publish').data['version'], 2)
        self.assertEqual(Submission.objects.count(), 1)

    def test_blocked_user_and_bad_upload(self):
        admin = self.client_for('admin')
        course_id, l1, l2, a1 = self.build_course(admin)
        sid = self.create_student(admin, 'ivan')
        admin.post('/api/admin/enrollments', {'student': sid, 'course': course_id}, format='json')
        ivan = self.client_for('ivan')
        bad = SimpleUploadedFile('virus.exe', b'MZ', content_type='application/octet-stream')
        r = ivan.post(f'/api/assignments/{a1}/submit', {'text': 'x', 'files': [bad]}, format='multipart')
        self.assertEqual(r.status_code, 400)

        # Блокировка завершает текущую сессию и не даёт войти снова
        admin.patch(f'/api/admin/users/{sid}', {'is_active': False}, format='json')
        self.assertIn(ivan.get('/api/student/dashboard').status_code, (401, 403))
        r = APIClient().post('/api/auth/login', {'username': 'ivan', 'password': PWD}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_only_superadmin_creates_admins(self):
        admin = self.client_for('admin')
        r = admin.post('/api/admin/users', {'username': 'boss', 'password': PWD, 'role': 'admin',
                                            'first_name': 'B'}, format='json')
        self.assertEqual(r.status_code, 403)
        r = admin.post('/api/admin/users', {'username': 'weak', 'password': '12345', 'role': 'student',
                                            'first_name': 'W'}, format='json')
        self.assertEqual(r.status_code, 400)
        # Администратор может создать родителя без административных прав
        r = admin.post('/api/admin/users', {'username': 'mama', 'password': PWD, 'role': 'parent',
                                            'first_name': 'M'}, format='json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data['role'], 'parent')

    def test_login_attempts_are_limited(self):
        c = APIClient()
        codes = [c.post('/api/auth/login', {'username': 'admin', 'password': 'wrong'}, format='json').status_code
                 for _ in range(11)]
        self.assertEqual(codes[:10], [400] * 10)
        self.assertEqual(codes[10], 429)
        # Другой логин с того же адреса не заблокирован
        self.assertEqual(c.post('/api/auth/login', {'username': 'teacher', 'password': PWD},
                                format='json').status_code, 200)
