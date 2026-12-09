from io import BytesIO
from tempfile import TemporaryDirectory
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APITestCase

from crm.models import ChatAttachment
from lms.models import User


class StaffMediaTests(APITestCase):
    def setUp(self):
        storage = TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        settings = override_settings(MEDIA_ROOT=storage.name)
        settings.enable()
        self.addCleanup(settings.disable)
        self.alex = User.objects.create(username='alex', role='admin')
        self.ira = User.objects.create(username='ira', role='teacher')
        self.lee = User.objects.create(username='lee', role='employee')
        self.student = User.objects.create(username='stud', role='student')
        self.auth(self.alex)
        self.room = self.client.post('/api/chat/rooms', {'members': [self.ira.pk]}, format='json').data['id']
        self.thread = f'/api/chat/rooms/{self.room}/messages'

    def auth(self, user):
        self.client.force_authenticate(user)

    def photo(self):
        buf = BytesIO()
        Image.new('RGB', (90, 60), 'green').save(buf, 'PNG')
        return SimpleUploadedFile('изображение.png', buf.getvalue(), content_type='image/png')

    def test_files_membership_retry_range_delete(self):
        nonce = str(uuid4())
        def payload():
            return {'nonce': nonce, 'files': [self.photo(), SimpleUploadedFile('класс.webm', b'abcdefghijk'),
                                              SimpleUploadedFile('план.pdf', b'%PDF-plan')]}
        response = self.client.post(self.thread, payload(), format='multipart')
        self.assertEqual(response.status_code, 201, response.data)
        msg = response.data
        self.assertEqual([f['kind'] for f in msg['files']], ['image','video','document'])
        self.assertEqual(self.client.post(self.thread, payload(), format='multipart').data['id'], msg['id'])
        self.assertEqual(ChatAttachment.objects.count(), 3)
        self.auth(self.ira)
        self.assertEqual(self.client.get(self.thread).data['messages'][0]['files'], msg['files'])
        url = '/api/chat/files/' + str(msg['files'][1]['id'])
        part = self.client.get(url, HTTP_RANGE='bytes=2-5')
        self.assertEqual(part.status_code, 206)
        self.assertEqual(part['Content-Range'], 'bytes 2-5/11')
        self.assertEqual(b''.join(part.streaming_content), b'cdef')
        self.assertEqual(self.client.get(url, HTTP_RANGE='bytes=15-17').status_code, 416)
        self.assertEqual(self.client.head(url)['Content-Length'], '11')
        doc = self.client.get('/api/chat/files/' + str(msg['files'][2]['id']))
        self.assertTrue(doc['Content-Disposition'].startswith('attachment'))
        self.assertEqual(b''.join(doc.streaming_content), b'%PDF-plan')
        self.auth(self.lee)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.auth(self.student)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.auth(self.alex)
        self.assertEqual(self.client.post(self.thread, {'nonce': str(uuid4()), 'files': [self.photo(), SimpleUploadedFile('x.html', b'x')]}).status_code, 400)
        self.assertEqual(ChatAttachment.objects.count(), 3)
        stored = ChatAttachment.objects.first().file
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.delete('/api/chat/messages/'+str(msg['id'])).status_code, 200)
        self.assertFalse(stored.storage.exists(stored.name))
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_unread_and_mentions_for_each_room(self):
        other = self.client.post('/api/chat/rooms', {'members':[self.ira.pk,self.lee.pk],'group':True,'title':'Группа'}, format='json').data['id']
        def send(room, text):
            return self.client.post(f'/api/chat/rooms/{room}/messages', {'nonce':str(uuid4()),'text':text}, format='json').data['id']
        send(self.room, 'Доброе утро')
        last = send(self.room, '+ira Вопрос')
        group_msg = send(other, '@ira Ещё вопрос')
        deleted = send(other, '@ira Дубликат')
        self.client.delete('/api/chat/messages/'+str(deleted))
        notifications = '/api/chat/notifications'
        self.assertEqual(self.client.get(notifications).data['unread'],0)
        self.auth(self.ira)
        data = self.client.get(notifications).data
        self.assertEqual((data['unread'],data['mentions']),(3,2))
        self.assertEqual([(x['room'],x['latest'],x['unread']) for x in data['items']],[(other,group_msg,1),(self.room,last,2)])
        self.client.post(f'/api/chat/rooms/{self.room}/read',{'upto': last},format='json')
        data = self.client.get(notifications).data
        self.assertEqual((data['unread'],data['mentions'],data['items'][0]['room']),(1,1,other))
        self.auth(self.lee)
        self.assertEqual(self.client.get(notifications).data['mentions'],0)

    def test_profile_photo_replacement_and_staff_access(self):
        url = '/api/chat/profile'
        avatar = f'/api/chat/avatars/{self.alex.pk}'
        self.assertEqual(self.client.post(url, {'photo':SimpleUploadedFile('bad.png', b'invalid')}).status_code,400)
        first = self.client.post(url, {'photo':self.photo()}, format='multipart')
        self.assertEqual(first.status_code,200, first.data)
        self.alex.refresh_from_db()
        old = self.alex.avatar
        with self.captureOnCommitCallbacks(execute=True):
            updated = self.client.post(url, {'photo':self.photo()}, format='multipart').data
        self.assertNotEqual(first.data['avatar'], updated['avatar'])
        self.assertFalse(old.storage.exists(old.name))
        self.auth(self.ira)
        self.assertEqual(self.client.get(url).data['avatar'],'')
        response = self.client.get(avatar)
        photo = Image.open(BytesIO(b''.join(response.streaming_content)))
        self.assertEqual((photo.format,photo.size),('JPEG',(384,384)))
        self.auth(self.student)
        self.assertEqual(self.client.get(avatar).status_code,200)  # администратор — контакт ученика
        self.assertEqual(self.client.get(f'/api/chat/avatars/{self.lee.pk}').status_code,404)
        self.assertEqual(self.client.get(url).status_code,200)  # свой профиль ученику доступен
        self.auth(self.alex)
        self.assertEqual(self.client.delete(url).status_code,200)
        self.assertEqual(self.client.get(avatar).status_code,404)

    def test_voice_attachment_and_format(self):
        upload = SimpleUploadedFile('voice.weba', b'audio content', content_type='audio/webm')
        response = self.client.post(self.thread, {
            'nonce': str(uuid4()), 'files': [upload], 'text': '**@ira** план', 'formatted': 'true',
        }, format='multipart')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertTrue(response.data['formatted'])
        item = response.data['files'][0]
        self.assertEqual(item['kind'], 'audio')
        url = '/api/chat/files/' + str(item['id'])
        self.auth(self.ira)
        self.assertEqual(self.client.get('/api/chat/notifications').data['mentions'], 1)
        part = self.client.get(url, HTTP_RANGE='bytes=0-4')
        self.assertEqual(part['Content-Type'], 'audio/webm')
        self.assertEqual(b''.join(part.streaming_content), b'audio')
        self.auth(self.lee)
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_task_status_participants_and_retry(self):
        rid = self.client.post('/api/chat/rooms', {
            'members': [self.ira.pk, self.lee.pk], 'group': True, 'title': 'Группа',
        }, format='json').data['id']
        thread = f'/api/chat/rooms/{rid}/messages'
        payload = {'nonce': str(uuid4()), 'text': 'Подготовить урок', 'task_assignee': self.ira.pk,
                   'task_due': '2027-01-12'}
        self.assertEqual(self.client.post(self.thread, dict(payload, task_assignee=self.lee.pk), format='json').status_code, 404)
        msg = self.client.post(thread, payload, format='json')
        self.assertEqual(msg.status_code, 201, msg.data)
        self.assertFalse(msg.data['formatted'])
        self.assertEqual(self.client.post(thread, payload, format='json').data['id'], msg.data['id'])
        url = '/api/chat/messages/' + str(msg.data['id'])
        self.auth(self.lee)
        self.assertEqual(self.client.patch(url, {'task_done': True}, format='json').status_code, 403)
        self.auth(self.ira)
        self.assertEqual(self.client.get('/api/chat/notifications').data['mentions'], 1)
        self.assertEqual(self.client.patch(url, {'task_done': True}, format='json').status_code, 200)
        self.auth(self.alex)
        card = self.client.get(thread).json()['messages'][0]['task']
        self.assertEqual(card, {'assignee': self.ira.pk, 'done': True, 'due': '2027-01-12'})
        self.assertEqual(self.client.patch(url, {'task_done': False}, format='json').status_code, 200)
        self.assertEqual(self.client.delete(url).status_code, 200)
        self.assertIsNone(self.client.get(thread).data['messages'][0]['task'])
