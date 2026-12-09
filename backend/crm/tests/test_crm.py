"""CRM: права, сценарий «заявка → договор → оплата → зачисление», расчёт долга,
защита от повторного уведомления об оплате.

Запуск: python manage.py test crm
"""
from datetime import timedelta

from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from crm.models import Client, Contract, Payment, ScheduleItem
from lms.models import Assignment, AuditLog, Course, Enrollment, Lesson, Module, User

PWD = 'Strong-pass-2026'


def make_user(username, role):
    u = User(username=username, role=role, first_name=username.title())
    u.set_password(PWD)
    u.save()
    return u


class CrmTests(TestCase):
    def setUp(self):
        cache.clear()
        self.owner = make_user('owner', User.Role.SUPERADMIN)
        self.admin_user = make_user('admin', User.Role.ADMIN)
        self.teacher = make_user('teacher', User.Role.TEACHER)
        self.course = Course.objects.create(title='Сварщик РДС', status=Course.Status.PUBLISHED, version=1)
        m = Module.objects.create(course=self.course, title='Основы')
        Lesson.objects.create(module=m, title='Урок 1')

    def login(self, username):
        c = APIClient()
        r = c.post('/api/auth/login', {'username': username, 'password': PWD}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        return c

    def test_teacher_and_student_have_no_access(self):
        make_user('stud', User.Role.STUDENT)
        for name in ('teacher', 'stud'):
            c = self.login(name)
            for url in ('/api/crm/clients', '/api/crm/summary', '/api/crm/payments',
                        '/api/crm/export?kind=payments', '/api/crm/organizations', '/api/crm/promocodes'):
                self.assertEqual(c.get(url).status_code, 403, (name, url))
        # Цену курса меняет только администрация
        self.assertEqual(self.login('teacher').patch(f'/api/admin/courses/{self.course.id}', {'price': 1},
                                                     format='json').status_code, 403)

    def test_age_groups_and_existing_clients(self):
        from crm.views import add_months

        admin = self.login('admin')
        url = '/api/crm/clients'
        old = Client.objects.create(last_name='До обновления', first_name='Клиент', phone='100')
        details = {'last_name': 'Пример', 'first_name': 'А', 'phone': '101', 'age_group': 'child'}
        response = admin.post(url, details, format='json')
        self.assertEqual(response.status_code, 201)
        cid = response.data['id']

        def ids(group):
            return {c['id'] for c in admin.get(url, {'age_group': group}).data}

        self.assertEqual(ids('adult'), {old.pk})
        self.assertEqual(ids('child'), {cid})
        cutoff = add_months(timezone.localdate(), -216)
        for birthday, expected in ((cutoff + timedelta(days=1), 'child'), (cutoff, 'adult')):
            r = admin.patch(f'{url}/{cid}', {'birth_date': birthday.isoformat()}, format='json')
            self.assertEqual(r.data['age_group'], expected)
            self.assertIn(cid, ids(expected))
        self.assertEqual(ids('child'), set())
        self.assertEqual(len(admin.get(url).data), 2)

    def test_parent_reads_only_linked_children_and_loses_access_on_unlink(self):
        parent = make_user('parent', User.Role.PARENT)
        pupil = make_user('pupil', User.Role.STUDENT)
        child = Client.objects.create(first_name='Софья', last_name='Орлова', user=pupil, age_group_hint='child')
        other = Client.objects.create(first_name='Другой', last_name='Ученик', age_group_hint='child')
        Enrollment.objects.create(student=pupil, course=self.course)
        Assignment.objects.create(lesson=Lesson.objects.first(), title='Практика')
        contract = Contract.objects.create(client=child, course=self.course, total=6000, price=6000, number='TEST')
        ScheduleItem.objects.create(contract=contract, amount=6000, due_date=timezone.localdate() - timedelta(days=1))
        Payment.objects.create(contract=contract, amount=2000, comment='Только для CRM')
        session = self.login('parent')
        url = '/api/parent/children'
        detail = f'{url}/{child.id}'
        link = f'/api/crm/clients/{child.id}/guardians'
        payload = {'parent': parent.id, 'action': 'link'}
        self.assertEqual(session.get(url).data, [])
        self.assertEqual(session.post(link, payload, format='json').status_code, 403)
        admin = self.login('admin')
        self.assertEqual(admin.post(link, payload, format='json').status_code, 200)
        self.assertEqual(session.get(url).data, [{'id': child.id, 'name': child.full_name}])
        data = session.get(detail).data
        self.assertEqual(data['courses'][0]['progress']['lessons_total'], 1)
        self.assertEqual(data['assignments'][0]['title'], 'Практика')
        self.assertEqual(data['contracts'][0]['debt'], 4000)
        self.assertEqual(data['contracts'][0]['payments'][0]['amount'], 2000)
        self.assertNotIn('comment', data['contracts'][0]['payments'][0])
        self.assertEqual(session.get(f'{url}/{other.id}').status_code, 404)
        self.assertEqual(session.get('/api/crm/clients').status_code, 403)
        self.assertEqual(self.login('pupil').get(detail).status_code, 403)
        other.guardians.add(parent)
        self.assertEqual(len(session.get(url).data), 2)
        self.assertEqual(session.get(f'{url}/{other.id}').data['courses'], [])
        other.age_group_hint = 'adult'
        other.save()
        self.assertEqual(session.get(f'{url}/{other.id}').status_code, 404)
        self.assertEqual(admin.post(link, dict(payload, action='unlink'), format='json').status_code, 200)
        self.assertEqual(session.get(detail).status_code, 404)

    def test_client_to_enrollment_flow(self):
        admin = self.login('admin')
        # Цена курса задаётся в конструкторе; без цены договор не создать
        r = admin.post('/api/crm/clients', {'last_name': 'Морозов', 'first_name': 'Олег', 'phone': '+7 900 000-00-00',
                                            'source': 'site', 'consent_pd': True}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        cid = r.data['id']
        self.assertEqual(r.data['status'], 'new')
        self.assertIsNotNone(r.data['consent_pd_at'])
        self.assertEqual(admin.post('/api/crm/contracts', {'client': cid, 'course': self.course.id},
                                    format='json').status_code, 400)
        self.assertEqual(admin.patch(f'/api/admin/courses/{self.course.id}', {'price': '30000'},
                                     format='json').data['price'], 30000.0)

        # Без телефона и почты клиента не сохранить
        self.assertEqual(admin.post('/api/crm/clients', {'last_name': 'А', 'first_name': 'Б'},
                                    format='json').status_code, 400)
        future = (timezone.localdate() + timedelta(days=1)).isoformat()
        self.assertEqual(admin.patch(f'/api/crm/clients/{cid}', {'birth_date': future}, format='json').status_code, 400)

        org = admin.post('/api/crm/organizations', {'name': 'ООО «Металлист»', 'inn': '7801234567'},
                         format='json').data
        self.assertEqual(admin.post('/api/crm/organizations', {'name': 'X', 'inn': '123'},
                                    format='json').status_code, 400)
        promo = admin.post('/api/crm/promocodes', {'code': 'весна10', 'percent': 10, 'max_uses': 1}, format='json')
        self.assertEqual(promo.data['code'], 'ВЕСНА10')

        # Договор: оплачивает организация, промокод −10 %, рассрочка 3 платежа, первый срок прошёл
        first_due = (timezone.localdate() - timedelta(days=5)).isoformat()
        r = admin.post('/api/crm/contracts', {'client': cid, 'course': self.course.id, 'payer': 'organization',
                                              'organization': org['id'], 'promo': 'весна10', 'installments': 3,
                                              'first_due': first_due}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        k = r.data
        self.assertEqual((k['price'], k['discount'], k['total']), (30000.0, 3000.0, 27000.0))
        self.assertEqual([s['amount'] for s in k['schedule']], [9000.0, 9000.0, 9000.0])
        self.assertEqual(k['debt'], 9000.0)  # первый платёж просрочен
        self.assertTrue(k['number'].startswith('ТР-'))
        self.assertEqual(Client.objects.get(pk=cid).status, 'contract')
        # Промокод на одно применение второй раз не сработает
        self.assertEqual(admin.post('/api/crm/contracts', {'client': cid, 'course': self.course.id,
                                                           'promo': 'ВЕСНА10'}, format='json').status_code, 400)

        # Оплата с номером операции; повтор того же уведомления не создаёт второй платёж
        url = f'/api/crm/contracts/{k["id"]}/payments'
        body = {'amount': '9000', 'method': 'invoice', 'external_id': 'bank-42'}
        r1 = admin.post(url, body, format='json')
        self.assertEqual(r1.status_code, 201, r1.content)
        self.assertEqual(r1.data['contract']['debt'], 0.0)
        self.assertEqual(r1.data['contract']['payment_status'], 'partial')
        r2 = admin.post(url, body, format='json')
        self.assertTrue(r2.data['duplicate'])
        self.assertEqual(Payment.objects.count(), 1)

        # Нельзя заплатить больше остатка и вернуть больше оплаченного; возврат — с причиной
        self.assertEqual(admin.post(url, {'amount': '18001'}, format='json').status_code, 400)
        self.assertEqual(admin.post(url, {'amount': '9001', 'kind': 'refund', 'comment': 'x'},
                                    format='json').status_code, 400)
        self.assertEqual(admin.post(url, {'amount': '1000', 'kind': 'refund'}, format='json').status_code, 400)
        r = admin.post(url, {'amount': '1000', 'kind': 'refund', 'comment': 'Перерасчёт', 'method': 'invoice'},
                       format='json')
        self.assertEqual(r.data['contract']['paid'], 8000.0)
        self.assertEqual(r.data['contract']['debt'], 1000.0)

        # Зачисление: сначала нужна учётная запись
        enroll = f'/api/crm/contracts/{k["id"]}/enroll'
        self.assertEqual(admin.post(enroll, {}, format='json').status_code, 400)
        r = admin.post(f'/api/crm/clients/{cid}/account', {'username': 'oleg', 'password': PWD}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        r = admin.post(enroll, {'teacher': self.teacher.id, 'days': 90}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertTrue(Enrollment.objects.filter(student__username='oleg', course=self.course,
                                                  teacher=self.teacher).exists())
        self.assertEqual(Client.objects.get(pk=cid).status, 'studying')

        # Карточка: история событий и обучение
        card = admin.get(f'/api/crm/clients/{cid}').data
        texts = ' | '.join(e['text'] for e in card['events'])
        for word in ('Договор', 'Оплата', 'Возврат', 'учётная запись', 'Зачислен'):
            self.assertIn(word, texts)
        self.assertEqual(card['learning'][0]['course'], 'Сварщик РДС')
        self.assertEqual(admin.get('/api/crm/clients?debt=1').data[0]['id'], cid)
        self.assertEqual(admin.get('/api/crm/clients?q=Металлист').data[0]['id'], cid)

        # Сводка и журнал
        s = admin.get('/api/crm/summary').data
        self.assertEqual(s['debt_total'], 1000.0)
        self.assertEqual(s['by_course'][0]['paid'], 8000.0)
        j = admin.get('/api/crm/payments').data
        self.assertEqual((j['income'], j['refunds'], j['net']), (9000.0, 1000.0, 8000.0))

        # Ученик видит только свои договоры, без служебных полей
        mine = self.login('oleg').get('/api/student/payments').data['contracts']
        self.assertEqual(len(mine), 1)
        self.assertNotIn('external_id', mine[0]['payments'][0])
        make_user('other', User.Role.STUDENT)
        self.assertEqual(self.login('other').get('/api/student/payments').data['contracts'], [])

    def test_unpaid_enrollment_needs_confirmation(self):
        admin = self.login('admin')
        self.course.price = 10000
        self.course.save()
        cid = admin.post('/api/crm/clients', {'last_name': 'Иванов', 'first_name': 'Пётр', 'email': 'p@example.com'},
                         format='json').data['id']
        admin.post(f'/api/crm/clients/{cid}/account', {'username': 'petr', 'password': PWD}, format='json')
        kid = admin.post('/api/crm/contracts', {'client': cid, 'course': self.course.id}, format='json').data['id']
        r = admin.post(f'/api/crm/contracts/{kid}/enroll', {}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertTrue(r.data['need_confirm'])
        self.assertEqual(admin.post(f'/api/crm/contracts/{kid}/enroll', {'force': True}, format='json').status_code, 201)
        self.assertTrue(AuditLog.objects.filter(action='contract.enroll', details__forced=True).exists())

    def test_client_export_only_for_owner(self):
        self.assertEqual(self.login('admin').get('/api/crm/export?kind=clients').status_code, 403)
        r = self.login('owner').get('/api/crm/export?kind=clients')
        self.assertEqual(r.status_code, 200)
        self.assertIn('ФИО', r.data['columns'])
        self.assertTrue(AuditLog.objects.filter(action='export.clients').exists())
