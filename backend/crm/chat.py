"""Переписка в центре. Сотрудники пишут друг другу; ученик и родитель — только своим преподавателям и администрации
(п. 5–7 ТЗ). Карточки клиентов открываются по текущим правам читателя в CRM."""
import re

from django.db import transaction
from django.db.models import Count, F, Max, Q
from django.db.models.functions import Greatest
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from django.conf import settings
from lms.models import User
from .chat_media import AUDIO, attachment_json, avatar_version, remove_file, save_attachment, validate_chat_files
from .models import ChatMember, ChatReaction, Client, StaffChat, StaffMessage
from notify import hooks as notify_hooks

STAFF = ('employee', 'teacher', 'admin', 'superadmin')
CLIENTS = ('student', 'parent')
REACTIONS = ('👍', '❤️', '🔥', '🎉', '✅', '👀')


def attachment_label(message):
    """Подпись в списке чатов для сообщения без текста: голосовое, фото, видео или просто вложение."""
    kinds = {t.split('/')[0] for t in message.attachments.values_list('content_type', flat=True)}
    return {frozenset({'audio'}): 'Голосовое сообщение', frozenset({'image'}): 'Фото',
            frozenset({'video'}): 'Видео'}.get(frozenset(kinds), 'Вложение')


def require_staff(request):
    """Мессенджер открыт сотрудникам, ученикам и родителям; с кем можно говорить, решает contacts()."""
    if request.user.role not in STAFF + CLIENTS:
        raise PermissionDenied('Чат доступен сотрудникам, ученикам и родителям.')


def is_client(user):
    return user.role in CLIENTS


def require_staff_only(request, message='Доступно только сотрудникам центра.'):
    if is_client(request.user):
        raise PermissionDenied(message)


def contacts(user):
    """С кем пользователь может начать переписку. Ученик и родитель не видят других учеников и семей."""
    from lms.access import teacher_enrollments
    from lms.models import Enrollment
    active = User.objects.filter(is_active=True)
    admins = Q(role__in=('admin', 'superadmin'))
    if user.role == 'student':
        teachers = [e.effective_teacher.pk for e in Enrollment.objects.filter(student=user).select_related('teacher', 'group__teacher')
                    if e.effective_teacher]
        return active.filter(admins | Q(pk__in=teachers)).exclude(pk=user.pk)
    if user.role == 'parent':
        kids = [c.user_id for c in user.crm_children.all() if c.user_id]
        teachers = [e.effective_teacher.pk for e in Enrollment.objects.filter(student__in=kids).select_related('teacher', 'group__teacher')
                    if e.effective_teacher]
        return active.filter(admins | Q(pk__in=teachers)).exclude(pk=user.pk)
    people = Q(role__in=STAFF)
    if user.is_manager:
        people |= Q(role__in=CLIENTS)
    elif user.role == 'teacher':
        students = list(teacher_enrollments(user).values_list('student_id', flat=True))
        people |= Q(pk__in=students) | Q(role='parent', crm_children__user__in=students)
    return active.filter(people).distinct()


def client_access(user):
    return user.is_manager or (user.role == 'employee' and user.effective_crm_access.get('clients') in ('edit', 'read'))


def member(request, chat_id):
    require_staff(request)
    return get_object_or_404(ChatMember, chat_id=chat_id, user=request.user)


def positive(value):
    return serializers.IntegerField(min_value=1).run_validation(value)


def staff_info(u):
    return {'id': u.pk, 'name': u.full_name, 'username': u.username, 'avatar': avatar_version(u), 'role': u.job_title or u.get_role_display(),
            'active': u.is_active, 'client': u.role in CLIENTS}


@api_view(['GET'])
def directory(request):
    require_staff(request)
    return Response({'people': [staff_info(u) for u in contacts(request.user).order_by('last_name', 'first_name', 'pk')],
                     'me': request.user.pk, 'client': is_client(request.user),
                     'can_share': client_access(request.user), 'max_files': settings.UPLOAD_MAX_FILES,
                     'max_mb': settings.UPLOAD_MAX_FILE_MB, 'extensions': sorted(set(settings.UPLOAD_ALLOWED_EXT) | set(AUDIO))})


@api_view(['GET'])
def notifications(request):
    require_staff(request)
    me = request.user
    unread = StaffMessage.objects.filter(chat__chatmember__user=me, id__gt=F('chat__chatmember__last_read'),
                                         deleted=False).exclude(sender=me)
    groups = unread.values('chat_id', 'chat__title').annotate(
        unread=Count('pk', distinct=True), mentions_count=Count('pk', filter=Q(mentions=me), distinct=True),
        latest=Max('pk')).order_by('-latest')
    rows = list(groups)
    latest = StaffMessage.objects.select_related('sender').in_bulk([r['latest'] for r in rows])
    items = []
    for r in rows:
        msg = latest.get(r['latest'])
        if msg:
            items.append({'room': r['chat_id'], 'title': r['chat__title'] or msg.sender.full_name,
                          'sender': msg.sender.short_name, 'latest': msg.pk, 'unread': r['unread'],
                          'mentions': r['mentions_count'], 'at': msg.created_at})
    return Response({'items': items, 'unread': sum(i['unread'] for i in items),
                     'mentions': sum(i['mentions'] for i in items)})


def participants(data, me):
    ids = set(serializers.ListField(child=serializers.IntegerField(min_value=1),
                                     allow_empty=False, max_length=200).run_validation(data))
    ids.discard(me.pk)
    if not ids or contacts(me).filter(pk__in=ids).count() != len(ids):
        raise ValidationError('Выберите собеседников из своего списка контактов.')
    return ids


@api_view(['GET', 'POST'])
def rooms(request):
    require_staff(request)
    me = request.user
    if request.method == 'GET':
        memberships = ChatMember.objects.filter(user=me).select_related('chat').prefetch_related('chat__members')
        memberships = memberships.annotate(latest=Max('chat__messages__id'), unread=Count('chat__messages', filter=(
            Q(chat__messages__id__gt=F('last_read')) & ~Q(chat__messages__sender=me) & Q(chat__messages__deleted=False))))
        mentioned_rooms = set(StaffMessage.objects.filter(mentions=me, deleted=False, chat__chatmember__user=me,
                               id__gt=F('chat__chatmember__last_read')).exclude(sender=me).values_list('chat_id', flat=True))
        memberships = list(memberships)
        previews = StaffMessage.objects.select_related('sender').in_bulk([m.latest for m in memberships if m.latest])
        result = []
        for m in memberships:
            people = list(m.chat.members.all())
            name = m.chat.title if not m.chat.direct_key else next((u.full_name for u in people if u.pk != me.pk), 'Личный чат')
            last = previews.get(m.latest)
            preview = None
            if last:
                label = 'Сообщение удалено' if last.deleted else last.text[:160] or ('Карточка клиента' if last.client_id else attachment_label(last))
                preview = {'text': label, 'at': last.created_at, 'author': last.sender.short_name, 'mine': last.sender_id == me.pk}
            result.append({'preview': preview, 'id': m.chat_id, 'title': name, 'group': not bool(m.chat.direct_key),
                           'members': [staff_info(u) for u in people], 'unread': m.unread, 'mentioned': m.chat_id in mentioned_rooms, 'latest': m.latest or 0})
        return Response(sorted(result, key=lambda item: (item['latest'], item['id']), reverse=True))
    ids = participants(request.data.get('members'), me)
    group = serializers.BooleanField().run_validation(request.data.get('group', False))
    if group and is_client(me):
        raise PermissionDenied('Ученик и родитель пишут в личные чаты.')
    if not group and len(ids) != 1:
        raise ValidationError('Для личного чата выберите одного собеседника.')
    with transaction.atomic():
        if group:
            title = serializers.CharField(max_length=120).run_validation(request.data.get('title'))
            chat = StaffChat.objects.create(title=title, created_by=me)
        else:
            key = '-'.join(str(i) for i in sorted(ids | {me.pk}))
            chat, _ = StaffChat.objects.get_or_create(direct_key=key, defaults={'created_by': me})
        chat.members.add(me.pk, *ids)
    return Response({'id': chat.pk}, status=201)


@api_view(['POST'])
def add_members(request, pk):
    require_staff_only(request)
    m = member(request, pk)
    if m.chat.direct_key:
        raise ValidationError('Добавлять участников можно в групповые чаты.')
    ids = participants(request.data.get('members'), request.user)
    m.chat.members.add(*ids)
    return Response({'ok': True})


def message_json(msg, user, can_open):
    counts = {}
    for r in msg.reactions.all():
        entry = counts.setdefault(r.emoji, {'emoji': r.emoji, 'count': 0, 'mine': False})
        entry['count'] += 1
        if r.user_id == user.pk:
            entry['mine'] = True
    client = None
    if msg.client_id and not msg.deleted:
        client = {'id': msg.client_id, 'name': msg.client.full_name} if can_open else {'restricted': True}
    return {'id': msg.pk, 'sender': msg.sender_id, 'name': msg.sender.full_name, 'mine': msg.sender_id == user.pk,
            'text': '' if msg.deleted else msg.text, 'client': client, 'deleted': msg.deleted,
            'formatted': msg.formatted,
            'task': {'assignee': msg.task_assignee_id, 'due': msg.task_due, 'done': msg.task_done} if msg.task_assignee_id and not msg.deleted else None,
            'files': [attachment_json(a) for a in msg.attachments.all()] if not msg.deleted else [],
            'at': msg.created_at, 'reactions': list(counts.values()) if not msg.deleted else []}


@api_view(['GET', 'POST'])
def messages(request, pk):
    m = member(request, pk)
    qs = StaffMessage.objects.filter(chat_id=pk).select_related('sender', 'client').prefetch_related('reactions', 'attachments')
    allowed = client_access(request.user)
    if request.method == 'GET':
        before = request.query_params.get('before')
        if before:
            qs = qs.filter(id__lt=positive(before))
        rows = list(qs.order_by('-id')[:51])
        return Response({'messages': [message_json(x, request.user, allowed) for x in reversed(rows[:50])],
                         'older': len(rows) > 50})
    text = serializers.CharField(allow_blank=True, max_length=8000).run_validation(request.data.get('text', ''))
    nonce = serializers.UUIDField().run_validation(request.data.get('nonce'))
    client = None
    if request.data.get('client'):
        if not allowed:
            raise PermissionDenied('Нет доступа к карточкам клиентов.')
        client = get_object_or_404(Client, pk=positive(request.data['client']))
    assignee = None
    due = None
    formatted = serializers.BooleanField().run_validation(request.data.get('formatted', False))
    if request.data.get('task_assignee') is not None:
        require_staff_only(request, 'Задачи ставят сотрудники центра.')
        assignee = get_object_or_404(m.chat.members, pk=positive(request.data['task_assignee']), is_active=True, role__in=STAFF)
        if not text:
            raise ValidationError('Введите название задачи.')
        if request.data.get('task_due'):
            due = serializers.DateField().run_validation(request.data['task_due'])
    files = request.FILES.getlist('files')
    validate_chat_files(files)
    if not text and not client and not files:
        raise ValidationError('Введите сообщение, приложите файл или карточку клиента.')
    if m.chat.direct_key and not m.chat.members.exclude(pk=request.user.pk).filter(is_active=True).exists():
        raise ValidationError('Учётная запись собеседника отключена.')
    written = []
    try:
        with transaction.atomic():
            msg, created = StaffMessage.objects.get_or_create(chat_id=pk, sender=request.user, nonce=nonce,
                                                             defaults={'client': client, 'text': text, 'task_assignee': assignee, 'task_due': due, 'formatted': formatted})
            if created:
                mention_text = text
                if formatted:
                    mention_text = re.sub(r'(\*\*|__|~~|`)([\s\S]+?)\1',
                                          lambda part: ' ' if part[1] == '`' else ' ' + part[2] + ' ', text)
                names = {s.casefold() for s in re.findall(r'(?:^|\s)[@+]([\w.@+\-]+)', mention_text)}
                names |= {s.rstrip('.') for s in names}
                msg.mentions.set(u for u in m.chat.members.all() if u.username.casefold() in names)
                if assignee:
                    msg.mentions.add(assignee)
                for upload in files:
                    save_attachment(msg, upload, written)
                notify_hooks.message_sent(msg)
    except Exception:
        for field in written:
            remove_file(field)
        raise
    return Response(message_json(msg, request.user, allowed), status=201 if created else 200)


@api_view(['POST'])
def mark_read(request, pk):
    m = member(request, pk)
    upto = positive(request.data.get('upto'))
    if not StaffMessage.objects.filter(chat_id=pk, pk=upto).exists():
        raise ValidationError('Сообщения нет в этом чате.')
    ChatMember.objects.filter(pk=m.pk).update(last_read=Greatest('last_read', upto))
    return Response({'ok': True})


@api_view(['DELETE', 'PATCH'])
@transaction.atomic
def message_action(request, pk):
    require_staff(request)
    msg = get_object_or_404(StaffMessage.objects.select_for_update(), pk=pk, chat__members=request.user)
    if request.method == 'DELETE':
        if msg.sender_id != request.user.pk:
            raise PermissionDenied('Можно удалить только собственное сообщение.')
        msg.deleted, msg.text, msg.client = True, '', None
        msg.save(update_fields=['deleted', 'text', 'client'])
        msg.reactions.all().delete()
        msg.mentions.clear()
        stored = [a.file for a in msg.attachments.all()]
        msg.attachments.all().delete()
        for field in stored:
            transaction.on_commit(lambda f=field: remove_file(f), robust=True)
    else:
        if msg.deleted:
            raise ValidationError('Сообщение удалено.')
        if 'task_done' in request.data:
            if not msg.task_assignee_id or request.user.pk not in (msg.sender_id, msg.task_assignee_id):
                raise PermissionDenied('Статус меняет автор или исполнитель.')
            msg.task_done = serializers.BooleanField().run_validation(request.data['task_done'])
            msg.save(update_fields=['task_done'])
            return Response({'ok': True})
        emoji = serializers.ChoiceField(choices=REACTIONS).run_validation(request.data.get('emoji'))
        active = serializers.BooleanField().run_validation(request.data.get('active'))
        reactions = ChatReaction.objects.filter(message=msg, user=request.user, emoji=emoji)
        if active:
            ChatReaction.objects.get_or_create(message=msg, user=request.user, emoji=emoji)
        else:
            reactions.delete()
    return Response({'ok': True})
