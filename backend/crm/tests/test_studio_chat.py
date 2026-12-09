from decimal import Decimal
from uuid import uuid4

from rest_framework.test import APITestCase

from crm.models import Client, ClientEvent, CoursePlan, Organization, ScheduleItem, StaffChat
from lms.models import Course, StudyGroup, User


class StudioChatTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create(username='owner', role='superadmin')
        cls.teacher = User.objects.create(username='teacher.1', role='teacher')
        cls.reader = User.objects.create(username='reader', role='employee', crm_access={'clients': 'read', 'courses': 'read'})
        cls.student = User.objects.create(username='student', role='student')
        cls.contact = Client.objects.create(first_name='Иван', last_name='Тестов', phone='123', notes='Перезвонить')
        cls.payload = dict(title='Керамика', direction='Искусство', description='Посуда', price='17500.01',
                           access_mode='all', audience='child', delivery='mixed', hours=36, weeks=8,
                           starts='2027-01-01', ends='2027-03-01', timetable='Сб 12:00 МСК', teachers=[cls.teacher.pk],
                           methods=['credit','internal','split'], installments=3,
                           groups=[dict(group=None, name='К-1', teacher=cls.teacher.pk, timetable='Сб 12:00')],
                           practices=[dict(title='Обжиг', company=None, name='Мастерская', confirmed=True, hours=6, details='Цех')])

    def call(self, user, method, path, data=None, status=200):
        self.client.force_authenticate(user)
        res = getattr(self.client, method)('/api/'+path, data or {}, format='json')
        self.assertEqual(res.status_code, status, getattr(res, 'data', res.content))
        return res.data

    def test_plan_contract_and_rollback(self):
        self.call(self.reader,'post','crm/course-plans',self.payload,403)
        self.call(self.owner,'post','crm/course-plans',{**self.payload,'practices':[{'title':'X','company':None}]},400)
        self.assertFalse(StudyGroup.objects.filter(name='К-1').exists())
        course = self.call(self.owner,'post','crm/course-plans',self.payload,201)
        pk = course['id']
        self.assertTrue(course['practices'][0]['confirmed'])
        self.assertEqual(CoursePlan.objects.get(course_id=pk).teachers.get(), self.teacher)
        self.assertEqual(Organization.objects.get().pk,course['practices'][0]['company'])
        self.assertEqual(self.call(self.reader,'get',f'crm/course-plans/{pk}')['groups'],course['groups'])
        self.call(self.reader,'put',f'crm/course-plans/{pk}',course,403)
        for method,count in [('credit',1),('split',1),('internal',3)]:
            body={'course':pk,'client':self.contact.pk,'financing':method,'installments':count}
            k=self.call(self.owner,'post','crm/contracts',body,201)
            self.assertEqual(k['financing'],method)
            self.assertEqual(len(k['schedule']),count)
            self.assertEqual(round(sum(s['amount'] for s in k['schedule']),2),17500.01)
        self.call(self.owner,'post','crm/contracts',{'client':self.contact.pk,'course':pk,'financing':'full'},400)
        self.call(self.owner,'put',f'crm/course-plans/{pk}',{**course,'price':'20000'})
        self.assertEqual(ScheduleItem.objects.count(),5)
        self.assertTrue(all(c.total == Decimal('17500.01') for c in self.contact.contracts.all()))
        other=StudyGroup.objects.create(name='Другая')
        self.call(self.owner,'post','admin/enrollments',{'student':self.student.pk,'course':pk,'group':other.pk},400)
        legacy=Course.objects.create(title='Существующий курс')
        self.assertEqual(self.call(self.owner,'get',f'crm/course-plans/{legacy.pk}')['methods'],['full','internal'])

    def test_family_and_partner_schedules(self):
        self.contact.user = self.student
        self.contact.save(update_fields=['user'])
        course = self.call(self.owner, 'post', 'crm/course-plans', self.payload, 201)
        self.call(self.owner, 'post', 'crm/contracts', {'course': course['id'], 'client': self.contact.pk,
                  'financing': 'credit', 'first_due': '2020-01-01'}, 201)
        family = self.call(self.student, 'get', 'student/payments')['contracts'][0]
        self.assertEqual((family['debt'], family['schedule'], family['next_payment']), (0, [], None))
        self.call(self.owner, 'put', f"crm/course-plans/{course['id']}", {**course, 'price': '0'})
        free = self.call(self.owner, 'post', 'crm/contracts', {'course': course['id'], 'client': self.contact.pk}, 201)
        self.assertEqual((free['total'], free['payment_status'], free['debt']), (0, 'paid', 0))
        self.call(self.owner, 'post', f"crm/contracts/{free['id']}/enroll", {}, 201)

    def test_pins(self):
        event=ClientEvent.objects.create(client=self.contact,kind='note',text='Договориться',author=self.owner)
        self.call(self.reader,'patch',f'crm/events/{event.pk}/pin',{'pinned':True},403)
        self.call(self.owner,'patch',f'crm/events/{event.pk}/pin',{'pinned':True})
        self.call(self.owner,'patch',f'crm/clients/{self.contact.pk}',{'notes_pinned':True})
        detail=self.call(self.reader,'get',f'crm/clients/{self.contact.pk}')
        self.assertTrue(detail['events'][0]['pinned'] and detail['notes_pinned'])
        self.call(self.owner,'patch',f'crm/events/{event.pk}/pin',{'pinned':False})

    def test_chat_permissions_delivery_and_retries(self):
        # ученик без зачисления видит только администрацию, сотрудников-коллег — нет
        self.assertEqual({x['id'] for x in self.call(self.student,'get','chat/directory')['people']},{self.owner.pk})
        direct={'group':False,'members':[self.teacher.pk]}
        room=self.call(self.owner,'post','chat/rooms',direct,201)['id']
        self.assertEqual(self.call(self.teacher,'post','chat/rooms',{'members':[self.owner.pk]},201)['id'],room)
        self.assertEqual(StaffChat.objects.count(),1)
        self.call(self.reader,'post','chat/rooms',{'members':[self.student.pk]},400)
        group=self.call(self.owner,'post','chat/rooms',{'group':True,'title':'Практика','members':[self.teacher.pk]},201)['id']
        path=f'chat/rooms/{group}/messages'
        self.call(self.reader,'get',path,status=404)
        self.call(self.owner,'post',f'chat/rooms/{group}/members',{'members':[self.reader.pk]})
        body=dict(text='Привет, +teacher.1 и @reader',client=self.contact.pk,nonce=str(uuid4()))
        msg=self.call(self.owner,'post',path,body,201)
        self.assertEqual(self.call(self.owner,'post',path,body)['id'],msg['id'])
        self.assertEqual(self.call(self.teacher,'get',path)['messages'][0]['client'],{'restricted':True})
        self.assertEqual(self.call(self.reader,'get',path)['messages'][0]['client']['id'],self.contact.pk)
        state=next(r for r in self.call(self.teacher,'get','chat/rooms') if r['id']==group)
        self.assertEqual(state['preview']['text'],body['text'])
        self.assertFalse(state['preview']['mine'])
        self.assertTrue(state['mentioned'])
        self.assertEqual(state['unread'],1)
        op=f'chat/messages/{msg["id"]}'
        self.call(self.teacher,'patch',op,{'emoji':'👍','active':True})
        self.call(self.teacher,'patch',op,{'emoji':'👍','active':True})
        self.assertEqual(self.call(self.teacher,'get',path)['messages'][0]['reactions'][0]['count'],1)
        self.call(self.teacher,'post',f'chat/rooms/{group}/read',{'upto':msg['id']})
        self.call(self.teacher,'delete',op,status=403)
        self.call(self.owner,'delete',op)
        deleted=self.call(self.reader,'get',path)['messages'][0]
        self.assertTrue(deleted['deleted'])
        self.assertFalse(deleted['text'] or deleted['client'] or deleted['reactions'])
        state=next(r for r in self.call(self.teacher,'get','chat/rooms') if r['id']==group)
        self.assertEqual(state['preview']['text'],'Сообщение удалено')
