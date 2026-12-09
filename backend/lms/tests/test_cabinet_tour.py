from django.test import TestCase
from rest_framework.test import APIClient

from lms.models import CabinetTourVisit, User


class FirstCabinetVisitTests(TestCase):
    def test_first_visit_is_shared_by_sessions_and_scoped_to_user_and_cabinet(self):
        user = User.objects.create(username='learner', role='student')
        other = User.objects.create(username='second', role='student')
        url = '/api/auth/cabinet-visit'
        first, second = APIClient(), APIClient()
        first.force_authenticate(user)
        second.force_authenticate(user)
        self.assertFalse(first.get('/api/auth/me').data['tour_seen'])
        payload = {'user': user.pk, 'cabinet': 'student'}
        self.assertTrue(first.post(url, payload, format='json').data['first'])
        self.assertTrue(second.get('/api/auth/me').data['tour_seen'])
        self.assertFalse(second.post(url, payload, format='json').data['first'])
        self.assertEqual(first.post(url, dict(payload, user=other.pk), format='json').status_code, 403)
        second.force_authenticate(other)
        self.assertFalse(second.get('/api/auth/me').data['tour_seen'])
        user.role = 'teacher'
        user.save()
        self.assertFalse(first.get('/api/auth/me').data['tour_seen'])
        self.assertEqual(first.post(url, payload, format='json').status_code, 403)
        self.assertTrue(first.post(url, dict(payload, cabinet='teacher'), format='json').data['first'])
        self.assertEqual(CabinetTourVisit.objects.count(), 2)
