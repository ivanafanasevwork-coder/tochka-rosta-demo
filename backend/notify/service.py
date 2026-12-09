"""Отправка уведомлений по событиям (п. 17 ТЗ): в кабинет, на почту и по SMS через подключаемый сервис.

Текст берётся из настраиваемого шаблона. Подстановки — только {слово}: так в шаблоне нельзя
обратиться к внутренним данным программы. Почта и SMS уходят после фиксации транзакции,
каждая попытка записывается в журнал отправки.
"""
import json
import logging
import re
import urllib.request

from django.conf import settings
from django.core.mail import send_mail
from django.db import IntegrityError, transaction

from .models import Delivery, Notification, Template

log = logging.getLogger('notify')

CHANNELS = {'site': 'В кабинете', 'email': 'Почта', 'sms': 'SMS'}

# событие: (название, кому, заголовок, текст, каналы по умолчанию, включено по умолчанию)
EVENTS = {
    'registration': ('Регистрация', 'Новому пользователю',
                     'Добро пожаловать в «Точку Роста»',
                     'Здравствуйте, {name}! Для вас создан личный кабинет. Логин: {username}. Вход: {site}', ['site', 'email'], True),
    'course_open': ('Открытие курса', 'Ученику и родителям',
                    'Открыт курс «{course}»',
                    '{name}, вам открыт доступ к курсу «{course}»{until}. Преподаватель: {teacher}. Начните с первого урока в кабинете.',
                    ['site', 'email'], True),
    'new_assignment': ('Новое задание', 'Ученикам курса',
                       'Новое задание: {assignment}',
                       'В курсе «{course}» появилось задание «{assignment}» к уроку «{lesson}».', ['site'], True),
    'review': ('Проверка работы', 'Ученику и родителям',
               'Работа «{assignment}» проверена',
               'Преподаватель проверил работу «{assignment}»: {decision}.{score}{comment}', ['site', 'email'], True),
    'payment': ('Оплата', 'Ученику и родителям',
                'Оплата получена',
                'Учебный центр получил оплату {amount} по договору № {contract} («{course}»). Спасибо!', ['site', 'email'], True),
    'payment_due': ('Очередной платёж', 'Ученику и родителям',
                    'Скоро платёж по договору № {contract}',
                    'Напоминаем: до {date} нужно оплатить {amount} по договору № {contract} («{course}»).', ['site', 'email', 'sms'], True),
    'lagging': ('Отставание', 'Ученику и родителям',
                'Нужно вернуться к обучению',
                '{name}, по курсу «{course}»: {details}. Откройте кабинет и продолжите обучение — преподаватель поможет, если что-то непонятно.',
                ['site', 'email'], True),
    'ending': ('Окончание обучения', 'Ученику',
               'Доступ к курсу «{course}» скоро закончится',
               'Доступ к курсу «{course}» открыт до {date}. Пройдено {percent}%. Успейте завершить обучение.', ['site', 'email'], True),
    'teacher_digest': ('Сводка преподавателю', 'Преподавателю',
                       'Ученики, которым нужно внимание',
                       '{details}', ['email'], True),  # в кабинете — вкладка «Требуют внимания»
    'message': ('Новое сообщение', 'Получателю сообщения',
                'Новое сообщение от {sender}',
                '{sender}: {text}', ['email'], False),
}


def defaults(event):
    label, _who, title, body, channels, enabled = EVENTS[event]
    return {'title': title, 'body': body, 'channels': channels, 'enabled': enabled}


def template(event):
    tpl = Template.objects.filter(event=event).first()
    return tpl or Template(event=event, **defaults(event))


def render(text, context):
    return re.sub(r'\{(\w+)\}', lambda m: str(context.get(m.group(1), '')), text)


def cabinet_link(user):
    return {'student': '/student/', 'parent': '/parent/', 'teacher': '/teacher/'}.get(user.role, '/manage/')


def notify(user, event, context=None, link='', dedup_key=''):
    """Создаёт уведомление и ставит в очередь почту и SMS. Повтор с тем же ключом не создаёт дубль."""
    if not user or not user.is_active:
        return None
    tpl = template(event)
    if not tpl.enabled:
        return None
    ctx = {'name': user.first_name or user.full_name, 'username': user.username,
           'site': getattr(settings, 'SITE_URL', ''), **(context or {})}
    channels = [c for c in tpl.channels if c in CHANNELS]
    try:
        with transaction.atomic():
            note = Notification.objects.create(user=user, event=event, title=render(tpl.title, ctx)[:200],
                                               text=render(tpl.body, ctx), link=link or cabinet_link(user),
                                               dedup_key=dedup_key[:120], in_cabinet='site' in channels)
    except IntegrityError:
        return None  # уже отправляли
    if 'site' in channels:
        Delivery.objects.create(notification=note, channel='site', status=Delivery.Status.SENT)
    outside = [c for c in channels if c != 'site']
    if outside:
        transaction.on_commit(lambda: deliver(note, outside), robust=True)
    return note


def deliver(note, channels):
    user = note.user
    for channel in channels:
        address = user.email if channel == 'email' else user.phone
        row = Delivery(notification=note, channel=channel, address=address or '')
        if not address:
            row.status, row.error = Delivery.Status.SKIPPED, 'Не указан ' + ('адрес почты' if channel == 'email' else 'телефон')
        else:
            try:
                if channel == 'email':
                    text = note.text + ('\n\n' + settings.SITE_URL.rstrip('/') + note.link if getattr(settings, 'SITE_URL', '') else '')
                    send_mail(note.title, text, None, [address], fail_silently=False)
                    row.status = Delivery.Status.SENT
                else:
                    row.status, row.error = send_sms(address, note.title + '. ' + note.text)
            except Exception as exc:  # почтовый сервер или SMS-шлюз недоступен — ошибка в журнал
                log.warning('Не отправлено %s → %s: %s', channel, address, exc)
                row.status, row.error = Delivery.Status.FAILED, str(exc)[:300]
        row.save()


def send_sms(phone, text):
    """SMS через подключаемый сервис: SMS_BACKEND = '' (не подключён), 'console' или 'webhook'."""
    backend = getattr(settings, 'SMS_BACKEND', '')
    if not backend:
        return Delivery.Status.SKIPPED, 'SMS-сервис не подключён'
    if backend == 'console':
        log.info('SMS %s: %s', phone, text)
        return Delivery.Status.SENT, ''
    if backend == 'webhook':
        req = urllib.request.Request(settings.SMS_WEBHOOK_URL, method='POST',
                                     data=json.dumps({'phone': phone, 'text': text[:700]}).encode(),
                                     headers={'Content-Type': 'application/json',
                                              'Authorization': 'Bearer ' + getattr(settings, 'SMS_WEBHOOK_TOKEN', '')})
        with urllib.request.urlopen(req, timeout=10) as resp:
            if resp.status >= 300:
                raise RuntimeError(f'Шлюз ответил {resp.status}')
        return Delivery.Status.SENT, ''
    return Delivery.Status.FAILED, f'Неизвестный SMS_BACKEND: {backend}'


def family(student):
    """Ученик и его родители (если ученик — ребёнок с привязанными представителями)."""
    people = [student]
    client = getattr(student, 'client', None)
    if client is not None:
        people += list(client.guardians.filter(is_active=True))
    return people
