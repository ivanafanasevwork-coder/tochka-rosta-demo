from django.test import TestCase
from rest_framework.test import APIClient

from lms.models import User


class EmployeeAccessTests(TestCase):
    def setUp(self):
        self.manager = APIClient()
        self.manager.force_authenticate(User.objects.create(username='manager', role='admin'))
        self.account = {'username': 'operator', 'password': 'Lake-field39-coral', 'first_name': 'Оператор',
                        'role': 'employee', 'crm_access': {'clients': 'read', 'groups': 'edit'}}
        response = self.manager.post('/api/admin/users', self.account, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.url = '/api/admin/users/' + str(response.data['id'])
        self.assertNotIn('password', response.data)
        self.client = APIClient()
        self.assertTrue(self.client.login(username='operator', password=self.account['password']))

    def test_employee_paths_and_updated_grants(self):
        me = self.client.get('/api/auth/me').data
        self.assertEqual(me['crm_access'], self.account['crm_access'])
        self.assertTrue(self.client.post('/api/auth/cabinet-visit', {'user': me['id'], 'cabinet': 'manage'}, format='json').data['first'])
        self.assertEqual(self.client.get('/api/crm/clients').status_code, 200)
        self.assertEqual(self.client.get('/api/admin/options?section=clients').status_code, 200)
        self.assertEqual(self.client.post('/api/admin/groups', {'name': 'Группа'}, format='json').status_code, 201)
        for path in ['admin/users', 'admin/audit', 'admin/courses', 'teacher/queue', 'crm/summary', 'crm/payments',
                     'crm/export?kind=payments', 'admin/options?section=enroll']:
            self.assertEqual(self.client.get('/api/' + path).status_code, 403, path)
        for path in ['crm/clients', 'crm/clients/999/guardians', 'crm/contracts', 'crm/contracts/999/payments', 'admin/users']:
            self.assertEqual(self.client.post('/api/' + path, {}, format='json').status_code, 403, path)
        self.assertEqual(self.manager.patch(self.url, {'crm_access': {'finance': 'read'}}, format='json').status_code, 200)
        self.assertEqual(self.client.get('/api/crm/clients').status_code, 403)
        self.assertEqual(self.client.get('/api/crm/summary').status_code, 200)
        self.assertEqual(self.client.post('/api/crm/promocodes', {}, format='json').status_code, 403)

    def test_credentials_validation_and_block(self):
        for grants in [{}, {'staff': 'edit'}, {'clients': 'all'}, {'audit': 'edit'}]:
            self.assertEqual(self.manager.patch(self.url, {'crm_access': grants}, format='json').status_code, 400)
        self.assertEqual(self.manager.patch(self.url, {'username':'manager', 'is_active':False}, format='json').status_code, 400)
        self.assertEqual(self.client.get('/api/auth/me').status_code, 200)
        self.assertEqual(self.manager.patch(self.url, {'username':'operator2', 'password':'Stone-field98-lake'}, format='json').status_code, 200)
        self.assertEqual(self.client.get('/api/auth/me').status_code, 401)
        self.assertFalse(self.client.login(username='operator2', password=self.account['password']))
        self.assertTrue(self.client.login(username='operator2', password='Stone-field98-lake'))
        self.manager.patch(self.url, {'is_active':False}, format='json')
        self.assertEqual(self.client.get('/api/auth/me').status_code, 401)
        self.assertFalse(self.client.login(username='operator2', password='Stone-field98-lake'))

    def test_custom_roles_and_job_titles(self):
        url = '/api/admin/staff-roles'
        initial = {'name': 'Старший  методист', 'crm_access': {'courses': 'read'}}
        created = self.manager.post(url, initial, format='json')
        self.assertEqual(created.status_code, 201, created.data)
        role = created.data['id']
        detail = f'{url}/{role}'
        self.assertEqual(self.manager.post(url, dict(initial, name=' старший методист '), format='json').status_code, 400)
        self.assertEqual(self.manager.post(url, dict(initial, crm_access={'staff': 'edit'}), format='json').status_code, 400)
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.patch(detail, initial, format='json').status_code, 403)

        assigned = self.manager.patch(self.url, {'staff_role_id':role, 'job_title':'Куратор программы'}, format='json')
        self.assertEqual(assigned.status_code, 200, assigned.data)
        self.assertEqual(assigned.data['staff_role_name'], 'Старший методист')
        second_account = dict(self.account, username='colleague', staff_role_id=role)
        del second_account['crm_access']
        second = self.manager.post('/api/admin/users', second_account, format='json')
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(self.client.get('/api/crm/clients').status_code, 403)
        self.assertEqual(self.client.get('/api/admin/courses').status_code, 200)
        self.assertEqual(self.client.post('/api/admin/courses', {}, format='json').status_code, 403)

        updated = self.manager.patch(detail, {'name':'Координатор', 'crm_access':{'clients':'read'}}, format='json')
        self.assertEqual(updated.status_code, 200, updated.data)
        me = self.client.get('/api/auth/me').data
        self.assertEqual((me['job_title'], me['staff_role_name']), ('Куратор программы', 'Координатор'))
        self.assertEqual(self.client.get('/api/admin/courses').status_code, 403)
        self.assertEqual(self.client.get('/api/crm/clients').status_code, 200)
        listed = self.manager.get('/api/admin/users?role=employee').data
        self.assertTrue(all(usr['crm_access'] == {'clients':'read'} for usr in listed))
        options = self.client.get('/api/admin/options?section=clients').data['users']
        self.assertIn(me['id'], [u['id'] for u in options])

        self.assertEqual(self.manager.patch(self.url, {'staff_role_id':99999}, format='json').status_code, 400)
        self.assertEqual(self.manager.patch(self.url, {'crm_access':{'enroll':'edit'}}, format='json').status_code, 400)
        self.assertEqual(self.manager.patch(self.url, {'staff_role_id':None}, format='json').status_code, 400)
        personal = self.manager.patch(self.url, {'staff_role_id':None, 'crm_access':{'groups':'read'}}, format='json')
        self.assertEqual(personal.status_code, 200, personal.data)
        self.manager.patch(detail, {'crm_access':{'finance':'edit'}}, format='json')
        self.assertEqual(self.client.get('/api/auth/me').data['crm_access'], {'groups':'read'})
        self.assertEqual(self.client.get('/api/crm/summary').status_code, 403)
