"""CRM учебного центра: клиенты, организации-плательщики, договоры, график платежей,
платежи и возвраты, промокоды, история работы с клиентом (пп. 3, 4, 14, 15, 18 ТЗ).

Клиент существует раньше учётной записи: заявка с сайта или звонок — это уже клиент,
а логин ученика появляется, когда он готов учиться. Поэтому Client.user может быть пустым.

Модуль не заменяет бухгалтерию (п. 15 ТЗ). Данные банковских карт здесь не хранятся:
у платежа есть только сумма, способ и номер операции платёжного сервиса.
"""
from datetime import date
from decimal import Decimal

from django.conf import settings
from django.db import models
from django.db.models import Q

User = settings.AUTH_USER_MODEL
ZERO = Decimal('0.00')


class Organization(models.Model):
    """Организация, которая платит за обучение сотрудника."""
    name = models.CharField('название', max_length=255)
    inn = models.CharField('ИНН', max_length=12, blank=True)
    kpp = models.CharField('КПП', max_length=9, blank=True)
    contact_name = models.CharField('контактное лицо', max_length=255, blank=True)
    phone = models.CharField('телефон', max_length=30, blank=True)
    email = models.EmailField('e-mail', blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class Client(models.Model):
    class AgeGroup(models.TextChoices):
        ADULT = 'adult', 'Взрослые'
        CHILD = 'child', 'Дети'

    guardians = models.ManyToManyField(User, related_name='crm_children', blank=True,
                                       limit_choices_to={'role': 'parent'}, verbose_name='родители')
    age_group_hint = models.CharField('группа при неизвестной дате рождения', max_length=5,
                                      choices=AgeGroup.choices, default=AgeGroup.ADULT)

    class Status(models.TextChoices):
        NEW = 'new', 'Новая заявка'
        IN_WORK = 'in_work', 'Консультация'
        CONTRACT = 'contract', 'Договор заключён'
        STUDYING = 'studying', 'Обучается'
        FINISHED = 'finished', 'Завершил обучение'
        LOST = 'lost', 'Отказ'

    class Source(models.TextChoices):
        SITE = 'site', 'Сайт kursy-spb.com'
        PHONE = 'phone', 'Звонок'
        REFERRAL = 'referral', 'Рекомендация'
        EMPLOYER = 'employer', 'От работодателя'
        OTHER = 'other', 'Другое'

    class Education(models.TextChoices):
        # Нужен для приёма на программы ДПО и для сведений в ФИС ФРДО (п. 16 ТЗ)
        NONE = '', 'Не указано'
        SCHOOL = 'school', 'Среднее общее'
        SPO = 'spo', 'Среднее профессиональное'
        HIGHER = 'higher', 'Высшее'
        STUDENT = 'student', 'Получает СПО или высшее'

    last_name = models.CharField('фамилия', max_length=150)
    first_name = models.CharField('имя', max_length=150)
    middle_name = models.CharField('отчество', max_length=150, blank=True)
    phone = models.CharField('телефон', max_length=30, blank=True)
    email = models.EmailField('e-mail', blank=True)
    birth_date = models.DateField('дата рождения', null=True, blank=True)
    snils = models.CharField('СНИЛС', max_length=14, blank=True,
                             help_text='Нужен только для программ с передачей сведений в ФИС ФРДО')
    education = models.CharField('образование', max_length=20, choices=Education.choices, blank=True)
    workplace = models.CharField('место работы, должность', max_length=255, blank=True)
    organization = models.ForeignKey(Organization, null=True, blank=True, on_delete=models.SET_NULL,
                                     related_name='employees', verbose_name='организация-работодатель')
    status = models.CharField('статус', max_length=20, choices=Status.choices, default=Status.NEW, db_index=True)
    source = models.CharField('откуда пришёл', max_length=20, choices=Source.choices, default=Source.OTHER)
    manager = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='crm_clients',
                                verbose_name='ответственный')
    user = models.OneToOneField(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='client',
                                verbose_name='учётная запись ученика')
    consent_pd_at = models.DateTimeField('согласие на обработку ПДн получено', null=True, blank=True)
    consent_ads = models.BooleanField('согласен на рассылки', default=False)
    notes = models.TextField('комментарий', blank=True)
    notes_pinned = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    @property
    def full_name(self):
        return ' '.join(p for p in (self.last_name, self.first_name, self.middle_name) if p)

    def __str__(self):
        return self.full_name


class PromoCode(models.Model):
    code = models.CharField('промокод', max_length=40, unique=True)
    percent = models.PositiveSmallIntegerField('скидка, %', null=True, blank=True)
    amount = models.DecimalField('скидка, ₽', max_digits=12, decimal_places=2, null=True, blank=True)
    valid_until = models.DateField('действует до', null=True, blank=True)
    max_uses = models.PositiveIntegerField('сколько раз можно применить', null=True, blank=True)
    is_active = models.BooleanField('активен', default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.CheckConstraint(
            condition=(Q(percent__isnull=False, amount__isnull=True) | Q(percent__isnull=True, amount__isnull=False)),
            name='promo_percent_xor_amount')]

    def discount_for(self, price):
        price = Decimal(str(price))
        if self.percent:
            return (price * self.percent / 100).quantize(Decimal('0.01'))
        return min(price, self.amount or ZERO)


class Contract(models.Model):
    class Status(models.TextChoices):
        DRAFT = 'draft', 'Черновик'
        ACTIVE = 'active', 'Действует'
        DONE = 'done', 'Исполнен'
        TERMINATED = 'terminated', 'Расторгнут'

    class Payer(models.TextChoices):
        CLIENT = 'client', 'Сам клиент'
        ORGANIZATION = 'organization', 'Организация'

    financing = models.CharField(max_length=12, blank=True)
    number = models.CharField('номер', max_length=30, unique=True, blank=True)
    client = models.ForeignKey(Client, on_delete=models.PROTECT, related_name='contracts')
    course = models.ForeignKey('lms.Course', on_delete=models.PROTECT, related_name='contracts')
    payer = models.CharField('плательщик', max_length=20, choices=Payer.choices, default=Payer.CLIENT)
    organization = models.ForeignKey(Organization, null=True, blank=True, on_delete=models.PROTECT,
                                     related_name='contracts')
    signed_at = models.DateField('дата договора', default=date.today)
    # Цена фиксируется в договоре: изменение стоимости курса не меняет уже заключённые договоры
    price = models.DecimalField('цена курса', max_digits=12, decimal_places=2)
    discount = models.DecimalField('скидка', max_digits=12, decimal_places=2, default=ZERO)
    promo = models.ForeignKey(PromoCode, null=True, blank=True, on_delete=models.PROTECT, related_name='contracts')
    total = models.DecimalField('к оплате', max_digits=12, decimal_places=2)
    status = models.CharField('статус', max_length=20, choices=Status.choices, default=Status.ACTIVE)
    enrollment = models.OneToOneField('lms.Enrollment', null=True, blank=True, on_delete=models.SET_NULL,
                                      related_name='contract')
    comment = models.TextField('комментарий', blank=True)
    created_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-signed_at', '-id']


class ScheduleItem(models.Model):
    """Строка графика платежей. При полной оплате строка одна."""
    contract = models.ForeignKey(Contract, on_delete=models.CASCADE, related_name='schedule')
    due_date = models.DateField('срок оплаты')
    amount = models.DecimalField('сумма', max_digits=12, decimal_places=2)

    class Meta:
        ordering = ['due_date', 'id']


class Payment(models.Model):
    class Kind(models.TextChoices):
        PAYMENT = 'payment', 'Оплата'
        REFUND = 'refund', 'Возврат'

    class Method(models.TextChoices):
        ONLINE = 'online', 'Онлайн-оплата'
        CARD = 'card', 'Картой в центре'
        INVOICE = 'invoice', 'По счёту (безналичный)'
        CASH = 'cash', 'Наличными'

    contract = models.ForeignKey(Contract, on_delete=models.PROTECT, related_name='payments')
    kind = models.CharField('вид', max_length=10, choices=Kind.choices, default=Kind.PAYMENT)
    amount = models.DecimalField('сумма', max_digits=12, decimal_places=2)
    method = models.CharField('способ', max_length=20, choices=Method.choices, default=Method.CARD)
    paid_at = models.DateField('дата', default=date.today)
    # Номер операции платёжного сервиса. Повторное уведомление с тем же номером
    # не создаёт второй платёж (п. 14 ТЗ)
    external_id = models.CharField('номер операции', max_length=100, null=True, blank=True, unique=True)
    comment = models.CharField('комментарий', max_length=255, blank=True)
    created_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-paid_at', '-id']
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name='payment_amount_positive')]


class ClientEvent(models.Model):
    """История работы с клиентом: звонки и заметки сотрудников и системные события."""
    class Kind(models.TextChoices):
        NOTE = 'note', 'Заметка'
        CALL = 'call', 'Звонок'
        MEETING = 'meeting', 'Встреча'
        MESSAGE = 'message', 'Письмо или сообщение'
        SYSTEM = 'system', 'Событие'

    client = models.ForeignKey(Client, on_delete=models.CASCADE, related_name='events')
    pinned = models.BooleanField(default=False)
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.NOTE)
    text = models.TextField()
    author = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at', '-id']


class CoursePlan(models.Model):
    course = models.OneToOneField('lms.Course', on_delete=models.CASCADE, related_name='plan')
    audience = models.CharField(max_length=10, default='all')
    delivery = models.CharField(max_length=12, default='online')
    hours = models.PositiveIntegerField(default=0)
    weeks = models.PositiveIntegerField(default=0)
    starts = models.DateField(null=True, blank=True)
    ends = models.DateField(null=True, blank=True)
    timetable = models.CharField(max_length=240, blank=True)
    teachers = models.ManyToManyField(User, blank=True, related_name='+')
    methods = models.JSONField()
    installments = models.PositiveSmallIntegerField(default=3)


class CourseGroup(models.Model):
    plan = models.ForeignKey(CoursePlan, on_delete=models.CASCADE, related_name='groups')
    group = models.ForeignKey('lms.StudyGroup', on_delete=models.PROTECT)
    timetable = models.CharField(max_length=240, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['plan', 'group'], name='unique_course_plan_group')]


class CoursePractice(models.Model):
    plan = models.ForeignKey(CoursePlan, on_delete=models.CASCADE, related_name='practices')
    title = models.CharField(max_length=200)
    company = models.ForeignKey(Organization, on_delete=models.PROTECT)
    confirmed = models.BooleanField(default=False)
    hours = models.PositiveIntegerField(default=0)
    details = models.CharField(max_length=500, blank=True)


class StaffChat(models.Model):
    title = models.CharField(max_length=120, blank=True)
    direct_key = models.CharField(max_length=64, null=True, unique=True)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    members = models.ManyToManyField(User, through='ChatMember', related_name='work_chats')


class ChatMember(models.Model):
    chat = models.ForeignKey(StaffChat, on_delete=models.CASCADE)
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    last_read = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['chat', 'user'], name='unique_work_chat_member')]


class StaffMessage(models.Model):
    chat = models.ForeignKey(StaffChat, on_delete=models.CASCADE, related_name='messages')
    sender = models.ForeignKey(User, on_delete=models.PROTECT)
    text = models.TextField(blank=True)
    client = models.ForeignKey(Client, null=True, on_delete=models.SET_NULL)
    mentions = models.ManyToManyField(User, blank=True, related_name='+')
    task_assignee = models.ForeignKey(User, null=True, blank=True, on_delete=models.PROTECT, related_name='+')
    task_due = models.DateField(null=True, blank=True)
    task_done = models.BooleanField(default=False)
    formatted = models.BooleanField(default=False)
    nonce = models.UUIDField()
    deleted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['chat', 'sender', 'nonce'], name='unique_work_message_nonce')]


class ChatReaction(models.Model):
    message = models.ForeignKey(StaffMessage, on_delete=models.CASCADE, related_name='reactions')
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    emoji = models.CharField(max_length=16)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['message', 'user', 'emoji'], name='unique_chat_reaction')]


class ChatAttachment(models.Model):
    message = models.ForeignKey(StaffMessage, related_name='attachments', on_delete=models.CASCADE)
    file = models.FileField(upload_to='staff-chat/%Y/%m')
    name = models.CharField(max_length=255)
    size = models.PositiveBigIntegerField()
    content_type = models.CharField(max_length=100)
