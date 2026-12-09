from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from lms.models import Course, StudyGroup, User
from lms.staff_access import require_manager
from lms.views import audit
from .models import CourseGroup, CoursePlan, CoursePractice, Organization


METHODS = {'full': 'Полная оплата', 'credit': 'Банковский кредит', 'split': 'Сплит', 'internal': 'Внутренняя рассрочка'}
LEGACY_METHODS = ['full', 'internal']


class GroupFields(serializers.Serializer):
    group = serializers.PrimaryKeyRelatedField(queryset=StudyGroup.objects.all(), allow_null=True)
    name = serializers.CharField(max_length=100, allow_blank=True, default='')
    teacher = serializers.PrimaryKeyRelatedField(queryset=User.objects.filter(role='teacher', is_active=True), allow_null=True, default=None)
    timetable = serializers.CharField(max_length=240, allow_blank=True, default='')


class PracticeFields(serializers.Serializer):
    title = serializers.CharField(max_length=200)
    company = serializers.PrimaryKeyRelatedField(queryset=Organization.objects.all(), allow_null=True)
    name = serializers.CharField(max_length=255, allow_blank=True, default='')
    confirmed = serializers.BooleanField(default=False)
    hours = serializers.IntegerField(min_value=0, max_value=100000, default=0)
    details = serializers.CharField(max_length=500, allow_blank=True, default='')


class PlanFields(serializers.Serializer):
    title = serializers.CharField(max_length=200)
    direction = serializers.CharField(max_length=150, allow_blank=True, default='')
    description = serializers.CharField(max_length=10000, allow_blank=True, default='')
    price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0)
    access_mode = serializers.ChoiceField(choices=Course.Access.values)
    audience = serializers.ChoiceField(choices=['all', 'adult', 'child'])
    delivery = serializers.ChoiceField(choices=['online', 'onsite', 'mixed'])
    hours = serializers.IntegerField(min_value=0, max_value=100000)
    weeks = serializers.IntegerField(min_value=0, max_value=1000)
    starts = serializers.DateField(allow_null=True)
    ends = serializers.DateField(allow_null=True)
    timetable = serializers.CharField(max_length=240, allow_blank=True)
    teachers = serializers.PrimaryKeyRelatedField(many=True, queryset=User.objects.filter(role='teacher'))
    methods = serializers.ListField(child=serializers.ChoiceField(choices=list(METHODS)), allow_empty=False)
    installments = serializers.IntegerField(min_value=2, max_value=12)
    groups = GroupFields(many=True)
    practices = PracticeFields(many=True)

    def validate(self, data):
        if data['starts'] and data['ends'] and data['ends'] < data['starts']:
            raise ValidationError('Окончание курса должно быть не раньше начала.')
        data['methods'] = list(dict.fromkeys(data['methods']))
        return data


@api_view(['GET'])
def plan_options(request):
    require_manager(request, 'courses')
    return Response({
        'teachers': [{'id': u.pk, 'name': u.full_name, 'active': u.is_active}
                     for u in User.objects.filter(role='teacher').order_by('last_name', 'first_name')],
        'groups': list(StudyGroup.objects.order_by('name').values('id', 'name', 'teacher', 'archived')),
        'companies': list(Organization.objects.order_by('name').values('id', 'name')),
    })


def plan_json(c):
    p = getattr(c, 'plan', None)
    return {'id': c.pk, 'title': c.title, 'direction': c.direction, 'description': c.description,
            'price': str(c.price), 'access_mode': c.access_mode,
            'audience': p.audience if p else 'all', 'delivery': p.delivery if p else 'online',
            'hours': p.hours if p else 0, 'weeks': p.weeks if p else 0, 'starts': p.starts if p else None,
            'ends': p.ends if p else None, 'timetable': p.timetable if p else '',
            'methods': p.methods if p else LEGACY_METHODS, 'installments': p.installments if p else 3,
            'teachers': list(p.teachers.values_list('pk', flat=True)) if p else [],
            'groups': list(p.groups.order_by('pk').values('group', 'timetable')) if p else [],
            'practices': list(p.practices.order_by('pk').values('title', 'company', 'confirmed', 'hours', 'details')) if p else []}


def save_plan(request, c):
    fields = PlanFields(data=request.data)
    fields.is_valid(raise_exception=True)
    d = fields.validated_data.copy()
    for key in ('title', 'direction', 'description', 'price', 'access_mode'):
        setattr(c, key, d.pop(key))
    c.save()
    groups, practices, teachers = d.pop('groups'), d.pop('practices'), d.pop('teachers')
    p, _ = CoursePlan.objects.update_or_create(course=c, defaults=d)
    previous_teachers = set(p.teachers.values_list('pk', flat=True))
    if any(not t.is_active and t.pk not in previous_teachers for t in teachers):
        raise ValidationError('Выберите действующего преподавателя.')
    p.teachers.set(teachers)
    previous_groups = set(p.groups.values_list('group_id', flat=True))
    p.groups.all().delete()
    selected = set()
    for row in groups:
        g = row['group']
        if not g:
            require_manager(request, 'groups', write=True)
            if not row['name'] or StudyGroup.objects.filter(name__iexact=row['name']).exists():
                raise ValidationError('Укажите новое название группы или выберите существующую.')
            g = StudyGroup.objects.create(name=row['name'], teacher=row['teacher'])
        if g.pk in selected or (g.archived and g.pk not in previous_groups):
            raise ValidationError('Группа повторяется или находится в архиве.')
        selected.add(g.pk)
        CourseGroup.objects.create(plan=p, group=g, timetable=row['timetable'])
    p.practices.all().delete()
    for row in practices:
        company, name = row.pop('company'), row.pop('name')
        if not company:
            require_manager(request, 'clients', write=True)
            if not name:
                raise ValidationError('Укажите компанию для практики.')
            company = Organization.objects.filter(name__iexact=name).order_by('pk').first() or Organization.objects.create(name=name)
        CoursePractice.objects.create(plan=p, company=company, **row)
    audit(request, 'course.plan', c)
    return Response(plan_json(Course.objects.get(pk=c.pk)))


@api_view(['POST'])
@transaction.atomic
def create_plan(request):
    require_manager(request, 'courses')
    response = save_plan(request, Course(created_by=request.user))
    response.status_code = 201
    return response


@api_view(['GET', 'PUT'])
@transaction.atomic
def course_plan(request, pk):
    require_manager(request, 'courses')
    courses = Course.objects.select_for_update() if request.method == 'PUT' else Course.objects
    c = get_object_or_404(courses, pk=pk)
    return Response(plan_json(c)) if request.method == 'GET' else save_plan(request, c)
