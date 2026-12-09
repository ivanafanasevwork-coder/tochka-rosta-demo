from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response

from lms.staff_access import require_manager
from lms.views import audit

from .control import KINDS, visible_risks
from .models import ControlSettings, Delivery, Notification, Template
from .reminders import run
from .service import CHANNELS, EVENTS, template

SETTING_FIELDS = ('not_started_days', 'inactive_days', 'behind_percent', 'unreviewed_days', 'ending_days',
                  'payment_days', 'repeat_days', 'remind_students', 'remind_parents', 'remind_teachers')


class SettingsFields(serializers.ModelSerializer):
    class Meta:
        model = ControlSettings
        fields = SETTING_FIELDS
        extra_kwargs = {f: {'min_value': 1, 'max_value': 365} for f in SETTING_FIELDS if not f.startswith('remind')}


@api_view(['GET', 'PUT'])
def control_settings(request):
    require_manager(request, 'control')
    cfg = ControlSettings.load()
    if request.method == 'PUT':
        data = SettingsFields(cfg, data=request.data, partial=True)
        data.is_valid(raise_exception=True)
        data.save()
        audit(request, 'control.settings', cfg, **data.validated_data)
    return Response(SettingsFields(cfg).data)


@api_view(['GET'])
def control_risks(request):
    if request.user.role != 'teacher':
        require_manager(request, 'control')
    rows = visible_risks(request.user)
    kind = request.query_params.get('kind')
    if kind:
        rows = [r for r in rows if any(p['kind'] == kind for p in r['problems'])]
    counts = {k: 0 for k in KINDS}
    for r in visible_risks(request.user) if kind else rows:
        for p in r['problems']:
            counts[p['kind']] += 1
    return Response({'rows': rows, 'kinds': KINDS, 'counts': counts, 'checked_at': timezone.now().isoformat()})


@api_view(['POST'])
def control_run(request):
    require_manager(request, 'control', write=True)
    with transaction.atomic():
        sent = run()
    audit(request, 'control.run', None, **sent)
    return Response(sent)


def template_json(event):
    t = template(event)
    label, who, *_ = EVENTS[event]
    return {'event': event, 'label': label, 'recipients': who, 'title': t.title, 'body': t.body,
            'channels': t.channels, 'enabled': t.enabled, 'custom': bool(t.pk)}


@api_view(['GET'])
def templates(request):
    require_manager(request, 'notify')
    return Response({'templates': [template_json(e) for e in EVENTS], 'channels': CHANNELS,
                     'placeholders': ['name', 'username', 'course', 'teacher', 'lesson', 'assignment', 'decision', 'score',
                                      'comment', 'amount', 'contract', 'date', 'percent', 'details', 'site']})


class TemplateFields(serializers.Serializer):
    title = serializers.CharField(max_length=200)
    body = serializers.CharField(max_length=4000)
    channels = serializers.ListField(child=serializers.ChoiceField(choices=list(CHANNELS)), max_length=3)
    enabled = serializers.BooleanField()


@api_view(['PUT', 'DELETE'])
def template_detail(request, event):
    require_manager(request, 'notify', write=True)
    if event not in EVENTS:
        raise NotFound()
    if request.method == 'DELETE':  # вернуть текст по умолчанию
        Template.objects.filter(event=event).delete()
        audit(request, 'notify.template.reset', None, event=event)
        return Response(template_json(event))
    data = TemplateFields(data=request.data)
    data.is_valid(raise_exception=True)
    Template.objects.update_or_create(event=event, defaults=data.validated_data)
    audit(request, 'notify.template.update', None, event=event, enabled=data.validated_data['enabled'])
    return Response(template_json(event))


@api_view(['GET'])
def delivery_log(request):
    require_manager(request, 'notify')
    rows = Delivery.objects.select_related('notification__user')
    for key in ('status', 'channel'):
        if request.query_params.get(key):
            rows = rows.filter(**{key: request.query_params[key]})
    if request.query_params.get('event'):
        rows = rows.filter(notification__event=request.query_params['event'])
    return Response([{'id': d.id, 'at': d.created_at.isoformat(), 'channel': d.channel, 'channel_label': CHANNELS.get(d.channel, d.channel),
                      'status': d.status, 'status_label': d.get_status_display(), 'error': d.error, 'address': d.address,
                      'event': d.notification.event, 'event_label': EVENTS.get(d.notification.event, ('',))[0],
                      'title': d.notification.title,
                      'user': {'id': d.notification.user_id, 'name': d.notification.user.full_name}} for d in rows[:300]])


def note_json(n):
    return {'id': n.id, 'event': n.event, 'title': n.title, 'text': n.text, 'link': n.link,
            'at': n.created_at.isoformat(), 'read': bool(n.read_at)}


@api_view(['GET', 'POST'])
def my_notifications(request):
    """Уведомления в кабинете текущего пользователя. POST отмечает прочитанными (ids или все)."""
    mine = Notification.objects.filter(user=request.user, in_cabinet=True)
    if request.method == 'POST':
        ids = request.data.get('ids')
        target = mine.filter(read_at__isnull=True)
        if ids is not None:
            ids = serializers.ListField(child=serializers.IntegerField(min_value=1), max_length=200).run_validation(ids)
            target = target.filter(pk__in=ids)
        target.update(read_at=timezone.now())
    return Response({'items': [note_json(n) for n in mine[:50]], 'unread': mine.filter(read_at__isnull=True).count()})
