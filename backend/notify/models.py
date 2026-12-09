from django.conf import settings
from django.db import models
from django.utils import timezone


class ControlSettings(models.Model):
    """Пороги контроля обучения (п. 12) и кому отправлять напоминания. Одна запись на платформу."""
    not_started_days = models.PositiveSmallIntegerField('не приступил к обучению, дней после зачисления', default=3)
    inactive_days = models.PositiveSmallIntegerField('не заходил, дней', default=7)
    behind_percent = models.PositiveSmallIntegerField('отставание от графика, процентных пунктов', default=20)
    unreviewed_days = models.PositiveSmallIntegerField('работа без проверки, дней', default=3)
    ending_days = models.PositiveSmallIntegerField('до окончания доступа, дней', default=7)
    payment_days = models.PositiveSmallIntegerField('напомнить о платеже за, дней', default=3)
    repeat_days = models.PositiveSmallIntegerField('повторять напоминание не чаще, чем раз в N дней', default=3)
    remind_students = models.BooleanField('напоминать ученикам', default=True)
    remind_parents = models.BooleanField('напоминать родителям', default=True)
    remind_teachers = models.BooleanField('сводка преподавателям', default=True)
    updated_at = models.DateTimeField(auto_now=True)

    @classmethod
    def load(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


class Template(models.Model):
    """Настраиваемый шаблон уведомления о событии (п. 17)."""
    event = models.CharField(max_length=40, unique=True)
    title = models.CharField(max_length=200)
    body = models.TextField()
    channels = models.JSONField(default=list)
    enabled = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)


class Notification(models.Model):
    """Уведомление пользователю. Видно в кабинете; копии уходят на почту и SMS по шаблону."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='notifications')
    event = models.CharField(max_length=40)
    title = models.CharField(max_length=200)
    text = models.TextField(blank=True)
    link = models.CharField(max_length=200, blank=True)
    dedup_key = models.CharField(max_length=120, blank=True)
    in_cabinet = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at', '-id']
        constraints = [models.UniqueConstraint(fields=['user', 'dedup_key'], condition=~models.Q(dedup_key=''),
                                               name='uniq_notification_dedup')]


class Delivery(models.Model):
    """Журнал отправки по каналам (п. 17)."""
    class Status(models.TextChoices):
        SENT = 'sent', 'Отправлено'
        FAILED = 'failed', 'Ошибка'
        SKIPPED = 'skipped', 'Не отправлено'

    notification = models.ForeignKey(Notification, on_delete=models.CASCADE, related_name='deliveries')
    channel = models.CharField(max_length=10)
    address = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices)
    error = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ['-created_at', '-id']
