"""Демонстрационные данные для локального показа.

    python manage.py seed_demo

На сервере (DJANGO_DEBUG=0) команда не запускается: демо-аккаунты с известным
паролем не должны попасть в рабочую базу.
"""
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from lms.models import (Assignment, Course, Enrollment, Lesson, Module,
                        StudyGroup, User)

DEMO_PASSWORD = 'tochka-demo-2026'
# Короткое тестовое видео (CC0) с сайта MDN — только чтобы показать работу плеера
DEMO_VIDEO = 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4'


class Command(BaseCommand):
    help = 'Заполнить базу демонстрационными данными (только локально)'

    def handle(self, *args, **opts):
        if not settings.DEBUG:
            raise CommandError('Демо-данные создаются только при DJANGO_DEBUG=1')
        if User.objects.filter(username='admin').exists():
            self.stdout.write('Демо-данные уже есть.')
            return

        def mk(username, role, first, last, middle=''):
            u = User(username=username, role=role, first_name=first, last_name=last, middle_name=middle,
                     is_staff=role == User.Role.SUPERADMIN, is_superuser=role == User.Role.SUPERADMIN)
            u.set_password(DEMO_PASSWORD)
            u.save()
            return u

        mk('owner', User.Role.SUPERADMIN, 'Ольга', 'Смирнова')
        admin = mk('admin', User.Role.ADMIN, 'Марина', 'Козлова')
        viktor = mk('viktor', User.Role.TEACHER, 'Виктор', 'Соколов', 'Николаевич')
        dmitry = mk('dmitry', User.Role.TEACHER, 'Дмитрий', 'Орлов', 'Игоревич')
        ivan = mk('ivan', User.Role.STUDENT, 'Иван', 'Петров')
        anna = mk('anna', User.Role.STUDENT, 'Анна', 'Петрова')
        oleg = mk('oleg', User.Role.STUDENT, 'Олег', 'Морозов')

        group = StudyGroup.objects.create(name='СВ-1', teacher=viktor)

        course = Course.objects.create(
            direction='Сварочное производство', title='Сварщик ручной дуговой сварки',
            description='Программа профессионального обучения: охрана труда, электротехника, РДС, контроль швов.',
            access_mode=Course.Access.SEQUENTIAL, created_by=admin)
        m1 = Module.objects.create(course=course, title='Безопасность и основы', order=1)
        m2 = Module.objects.create(course=course, title='Ручная дуговая сварка', order=2)

        l1 = Lesson.objects.create(module=m1, order=1, title='Охрана труда при сварочных работах',
                                   video_url=DEMO_VIDEO,
                                   body='Опасные факторы при сварке: излучение дуги, брызги металла, '
                                        'сварочный аэрозоль, поражение током.\n\nПосмотрите видео до конца '
                                        'и выполните задание ниже.')
        Lesson.objects.create(module=m1, order=2, title='Основы электротехники для сварщика',
                              body='Сила тока, напряжение, полярность. Источники питания дуги: '
                                   'трансформатор, выпрямитель, инвертор.')
        l3 = Lesson.objects.create(module=m2, order=1, title='Виды сварных швов',
                                   body='Швы по положению в пространстве: нижний, вертикальный, '
                                        'горизонтальный, потолочный.')
        l4 = Lesson.objects.create(module=m2, order=2, title='Выбор электродов',
                                   body='Марки электродов, диаметр и сила тока, прокалка перед работой.')

        Assignment.objects.create(lesson=l1, title='Средства индивидуальной защиты',
                                  description='Перечислите СИЗ сварщика и объясните, от чего защищает каждое. '
                                              'Можно приложить фото своей экипировки.', due_days=7)
        Assignment.objects.create(lesson=l3, title='Положения швов',
                                  description='Опишите четыре положения шва и объясните, почему потолочный сложнее.',
                                  due_days=21)
        Assignment.objects.create(lesson=l4, title='Подбор электрода',
                                  description='Подберите марку и диаметр электрода для стали 3 мм. Обоснуйте.',
                                  due_days=28)

        course.status = Course.Status.PUBLISHED
        course.version = 1
        course.published_at = timezone.now()
        course.save()

        Course.objects.create(direction='Сварочное производство', title='Полуавтоматическая сварка MIG/MAG',
                              description='Черновик курса', price=28000, created_by=admin)
        course.price = Decimal('32000')
        course.save(update_fields=['price'])

        until = timezone.now() + timedelta(days=90)
        for st in (ivan, anna):
            Enrollment.objects.create(student=st, course=course, group=group, access_until=until,
                                      course_version=1, created_by=admin)
        # Олег учится у другого преподавателя: Виктор не должен видеть его работы
        Enrollment.objects.create(student=oleg, course=course, teacher=dmitry, access_until=until,
                                  course_version=1, created_by=admin)

        seed_crm(admin, course, ivan, anna, oleg)

        self.stdout.write(self.style.SUCCESS(
            f'Готово. Пароль всех демо-аккаунтов: {DEMO_PASSWORD}\n'
            'owner — суперадмин, admin — администратор, viktor и dmitry — преподаватели,\n'
            'ivan, anna, oleg — ученики.'))


def seed_crm(admin, course, ivan, anna, oleg):
    """Клиенты на разных этапах: заявка, консультация, отказ, обучение с долгом и без."""
    from datetime import timedelta
    from crm.models import Client, ClientEvent, Contract, Organization, Payment, PromoCode, ScheduleItem

    today = timezone.localdate()
    day = lambda n: today + timedelta(days=n)
    org = Organization.objects.create(name='ООО «СеверСтройМонтаж»', inn='7802345678', kpp='780201001',
                                      contact_name='Сергей Волков, начальник участка', phone='+7 812 555-20-10',
                                      email='hr@ssm.example')
    start10 = PromoCode.objects.create(code='СТАРТ10', percent=10, valid_until=today.replace(month=12, day=31))
    PromoCode.objects.create(code='ДРУГ3000', amount=3000)

    def client(user, last, first, phone, source, status, **kw):
        return Client.objects.create(user=user, last_name=last, first_name=first, phone=phone, source=source,
                                     status=status, manager=admin, consent_pd_at=timezone.now(), **kw)

    def contract(cl, crs, parts, first_due, promo=None, org=None):
        price = crs.price
        discount = promo.discount_for(price) if promo else 0
        c = Contract.objects.create(client=cl, course=crs, price=price, discount=discount, total=price - discount,
                                    promo=promo, organization=org, signed_at=first_due, created_by=admin,
                                    payer=Contract.Payer.ORGANIZATION if org else Contract.Payer.CLIENT,
                                    enrollment=cl.user.enrollments.filter(course=crs).first() if cl.user else None)
        c.number = f'ТР-{first_due.year}-{c.id:05d}'
        c.save(update_fields=['number'])
        part = c.total / parts
        for i in range(parts):
            ScheduleItem.objects.create(contract=c, due_date=first_due + timedelta(days=30 * i), amount=part)
        return c

    def note(cl, text, kind=ClientEvent.Kind.SYSTEM):
        ClientEvent.objects.create(client=cl, kind=kind, text=text, author=admin)

    c1 = client(ivan, 'Петров', 'Иван', '+7 921 100-11-22', Client.Source.SITE, Client.Status.STUDYING,
                email='ivan@example.com', education=Client.Education.SPO, workplace='ИП Петров, монтажник')
    k = contract(c1, course, 1, day(-20))
    Payment.objects.create(contract=k, amount=k.total, method=Payment.Method.ONLINE, paid_at=day(-20),
                           external_id='demo-online-0001', created_by=admin)
    note(c1, 'Заявка с сайта, оплатил онлайн, зачислен в группу СВ-1')

    c2 = client(anna, 'Петрова', 'Анна', '+7 921 200-33-44', Client.Source.REFERRAL, Client.Status.STUDYING,
                education=Client.Education.HIGHER)
    k = contract(c2, course, 3, day(-40), promo=start10)
    Payment.objects.create(contract=k, amount=k.total / 3, method=Payment.Method.CARD, paid_at=day(-40),
                           created_by=admin)
    note(c2, 'Рассрочка на 3 платежа по промокоду СТАРТ10. Второй платёж просрочен — напомнить.',
         ClientEvent.Kind.NOTE)

    c3 = client(oleg, 'Морозов', 'Олег', '+7 911 300-55-66', Client.Source.EMPLOYER, Client.Status.STUDYING,
                organization=org, workplace='ООО «СеверСтройМонтаж», сварщик 3 разряда')
    k = contract(c3, course, 2, day(-15), org=org)
    Payment.objects.create(contract=k, amount=k.total / 2, method=Payment.Method.INVOICE, paid_at=day(-14),
                           comment='Платёжное поручение № 418', created_by=admin)
    note(c3, 'Обучение оплачивает работодатель двумя частями по счёту')

    c4 = client(None, 'Сидоров', 'Алексей', '+7 999 400-77-88', Client.Source.SITE, Client.Status.NEW)
    note(c4, 'Заявка с сайта: интересует полуавтоматическая сварка MIG/MAG, удобно вечером')
    c5 = client(None, 'Кузнецова', 'Елена', '+7 999 500-12-34', Client.Source.PHONE, Client.Status.IN_WORK,
                email='elena.k@example.com')
    note(c5, 'Консультация по программе РДС. Попросила договор на почту, перезвонить в пятницу',
         ClientEvent.Kind.CALL)
    c6 = client(None, 'Никитин', 'Павел', '+7 999 600-98-76', Client.Source.OTHER, Client.Status.LOST)
    note(c6, 'Отказ: выбрал обучение ближе к дому', ClientEvent.Kind.CALL)
