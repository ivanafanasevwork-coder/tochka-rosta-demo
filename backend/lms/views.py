"""REST API платформы. Описание всех адресов — docs/API.md."""
import mimetypes
from datetime import timedelta

from django.conf import settings
from pathlib import Path
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.password_validation import validate_password
from django.contrib.sessions.models import Session
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Max, Q
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from .staff_access import EmployeeFields, StaffRoleFields, require_manager
from . import access
from .models import (Assignment, Attachment, AuditLog, CabinetTourVisit, Course, Enrollment,
                     Lesson, LessonProgress, Module, Quiz, Review, StaffRole, StudyGroup, Submission,
                     SubmissionVersion, User)
from notify import hooks as notify_hooks

R = User.Role


# ---------- общее ----------

def audit(request, action, obj=None, **details):
    AuditLog.objects.create(
        actor=request.user if request.user.is_authenticated else None,
        action=action,
        object_type=obj.__class__.__name__ if obj is not None else '',
        object_id=str(getattr(obj, 'pk', '') or ''),
        details=details,
        ip=request.META.get('REMOTE_ADDR'),
    )


def require_roles(request, *roles):
    if request.user.role not in roles:
        raise PermissionDenied('Недостаточно прав')


def iso(dt):
    return dt.isoformat() if dt else None


def user_json(u):
    return {'id': u.id, 'username': u.username, 'full_name': u.full_name, 'short_name': u.short_name,
            'first_name': u.first_name, 'last_name': u.last_name, 'role': u.role,
            'avatar': Path(u.avatar.name).stem if u.avatar else '',
            'role_label': u.get_role_display(), 'is_active': u.is_active, 'email': u.email,
            'phone': u.phone, 'last_login': iso(u.last_login),
            **({'crm_access': u.effective_crm_access, 'job_title': u.job_title, 'staff_role_id': u.staff_role_id,
                'staff_role_name': u.staff_role.name if u.staff_role_id else ''} if u.role == R.EMPLOYEE else {})}


def person(u):
    return {'id': u.id, 'name': u.full_name} if u else None


def attachment_json(a):
    return {'id': a.id, 'name': a.original_name, 'size': a.size, 'url': f'/api/files/{a.id}'}


def submission_json(sub, with_history=False):
    a = sub.assignment
    data = {
        'id': sub.id, 'status': sub.status, 'status_label': sub.get_status_display(),
        'score': sub.score, 'max_score': a.max_score,
        'assignment': {'id': a.id, 'title': a.title, 'description': a.description},
        'lesson': {'id': a.lesson_id, 'title': a.lesson.title},
        'course': {'id': a.lesson.module.course_id, 'title': a.lesson.module.course.title},
        'student': person(sub.student),
        'teacher': person(sub.enrollment.effective_teacher),
        'updated_at': iso(sub.updated_at),
        'draft_text': sub.draft_text,
    }
    if with_history:
        data['versions'] = [{
            'number': v.number, 'text': v.text, 'created_at': iso(v.created_at),
            'attachments': [attachment_json(x) for x in v.attachments.all()],
            'reviews': [{'decision': r.decision, 'decision_label': r.get_decision_display(),
                         'score': r.score, 'comment': r.comment, 'reviewer': person(r.reviewer),
                         'created_at': iso(r.created_at)} for r in v.reviews.all()],
        } for v in sub.versions.prefetch_related('attachments', 'reviews__reviewer')]
    return data


def course_tree(course, student=None):
    states = {s['lesson'].id: s for s in access.lesson_states(student, course)} if student else {}
    modules = []
    for m in course.modules.prefetch_related('lessons__assignments'):
        lessons = []
        for l in m.lessons.all():
            if l.is_archived:
                continue
            item = {'id': l.id, 'title': l.title, 'order': l.order, 'has_video': bool(l.video_url),
                    'opens_at': iso(l.opens_at),
                    'assignments': [{'id': a.id, 'title': a.title} for a in l.assignments.all() if not a.is_archived]}
            if student:
                st = states.get(l.id)
                item['open'] = bool(st and st['open'])
                item['gate'] = st['gate'] if st else None
                item['done'] = bool(st and st['done'])
            lessons.append(item)
        modules.append({'id': m.id, 'title': m.title, 'order': m.order, 'lessons': lessons})
    return {'id': course.id, 'title': course.title, 'direction': course.direction,
            'description': course.description, 'price': float(course.price), 'access_mode': course.access_mode,
            'access_mode_label': course.get_access_mode_display(), 'status': course.status,
            'status_label': course.get_status_display(), 'version': course.version,
            'published_at': iso(course.published_at), 'modules': modules}


def student_progress(student, course):
    states = access.lesson_states(student, course)
    total = len(states)
    done = sum(1 for s in states if s['done'])
    return {'lessons_total': total, 'lessons_done': done,
            'percent': round(done * 100 / total) if total else 0}


def parse_price(data):
    from decimal import Decimal, InvalidOperation
    try:
        val = Decimal(str(data.get('price') or 0).replace(' ', '').replace(',', '.')).quantize(Decimal('0.01'))
    except InvalidOperation:
        raise ValidationError({'price': 'Введите стоимость числом'})
    if val < 0:
        raise ValidationError({'price': 'Стоимость не может быть отрицательной'})
    return val


def field(data, name, required=True, default=''):
    val = data.get(name, default)
    if isinstance(val, str):
        val = val.strip()
    if required and val in ('', None):
        raise ValidationError({name: 'Обязательное поле'})
    return val


# ---------- вход ----------

@api_view(['GET'])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def csrf(request):
    return Response({'ok': True})


class LoginThrottle(SimpleRateThrottle):
    """Ограничение попыток входа на один логин (п. 21 ТЗ). Считается по логину, а не по IP:
    весь класс учебного центра может выходить в интернет с одного адреса."""
    scope = 'login'

    def get_cache_key(self, request, view):
        username = str(request.data.get('username', '')).strip().lower()
        return self.cache_format % {'scope': self.scope, 'ident': username or self.get_ident(request)}


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
def login_view(request):
    user = authenticate(request, username=str(request.data.get('username', '')).strip().lower(),
                        password=request.data.get('password', ''))
    if not user:
        return Response({'detail': 'Неверный логин или пароль'}, status=400)
    login(request, user)
    return Response(user_json(user))



@api_view(['POST'])
def logout_view(request):
    logout(request)
    return Response({'ok': True})


@api_view(['GET'])
@permission_classes([AllowAny])
def me(request):
    if not request.user.is_authenticated:
        return Response({'detail': 'Не выполнен вход'}, status=401)
    user = request.user
    return Response(dict(user_json(user), tour_seen=user.tour_visits.filter(cabinet=user.cabinet).exists()))


@api_view(['POST'])
def first_cabinet_visit(request):
    user = request.user
    if request.data.get('user') != user.pk or request.data.get('cabinet') != user.cabinet:
        raise PermissionDenied('Учётная запись или кабинет изменились. Обновите страницу.')
    _, created = CabinetTourVisit.objects.get_or_create(user=user, cabinet=user.cabinet)
    return Response({'first': created})


def revoke_sessions(user):
    """Завершить все активные сессии пользователя (п. 21 ТЗ)."""
    n = 0
    for s in Session.objects.filter(expire_date__gt=timezone.now()):
        if str(s.get_decoded().get('_auth_user_id')) == str(user.pk):
            s.delete()
            n += 1
    return n


# ---------- администратор: пользователи, группы ----------

@api_view(['GET'])
def workspace_options(request):
    section = request.query_params.get('section')
    if section not in ('groups', 'enroll', 'clients'):
        raise ValidationError({'section': 'Неизвестный справочник'})
    require_manager(request, section, write=section != 'clients')
    roles = {R.TEACHER}
    if section == 'enroll':
        roles.add(R.STUDENT)
    if section == 'clients':
        roles.update([R.ADMIN, R.SUPERADMIN])
        if request.user.is_manager:
            roles.add(R.PARENT)
    people = User.objects.filter(role__in=roles, is_active=True)
    if section == 'clients':
        people = people | User.objects.filter(
            Q(staff_role__isnull=True, crm_access__has_key='clients') | Q(staff_role__crm_access__has_key='clients'),
            role=R.EMPLOYEE, is_active=True)
    users = [{'id': u.id, 'role': u.role, 'full_name': u.full_name, 'username': u.username, 'is_active': True}
             for u in people.order_by('last_name', 'first_name', 'id')]
    return Response({'users': users,
                     'courses': [{'id': c.pk, 'title': c.title, 'status': c.status, 'price': c.price,
                                 **access.course_assignments(c), 'methods': (c.plan.methods if c.price else ['full']) if hasattr(c, 'plan') else ['full', 'internal'],
                                 'installments': c.plan.installments if hasattr(c, 'plan') else 3}
                                for c in Course.objects.select_related('plan').prefetch_related('plan__groups__group', 'plan__teachers')] if section != 'groups' else [],
                     'groups': list(StudyGroup.objects.filter(archived=False).values('id', 'name')) if section != 'groups' else []})


def save_staff_role(request, role=None):
    fields = StaffRoleFields(role, data=request.data, partial=role is not None)
    fields.is_valid(raise_exception=True)
    try:
        with transaction.atomic():
            saved = fields.save()
            audit(request, 'staff_role.update' if role else 'staff_role.create', saved,
                  name=saved.name, crm_access=saved.crm_access)
    except IntegrityError:
        raise ValidationError({'name': 'Роль с таким названием уже есть.'})
    return Response(fields.data, status=200 if role else 201)


@api_view(['GET', 'POST'])
def staff_roles(request):
    require_manager(request)
    if request.method == 'GET':
        return Response(StaffRoleFields(StaffRole.objects.order_by('name_key'), many=True).data)
    return save_staff_role(request)


@api_view(['PATCH'])
@transaction.atomic
def staff_role_detail(request, pk):
    require_manager(request)
    role = get_object_or_404(StaffRole.objects.select_for_update(), pk=pk)
    return save_staff_role(request, role)


@api_view(['GET', 'POST'])
def admin_users(request):
    require_manager(request)
    if request.method == 'GET':
        qs = User.objects.select_related('staff_role').order_by('role', 'last_name', 'username')
        if request.query_params.get('role'):
            qs = qs.filter(role=request.query_params['role'])
        return Response([user_json(u) for u in qs])

    d = request.data
    role = field(d, 'role')
    if role not in R.values:
        raise ValidationError({'role': 'Неизвестная роль'})
    # Суперадминистратора и администраторов создаёт только суперадминистратор
    if role in (R.SUPERADMIN, R.ADMIN) and request.user.role != R.SUPERADMIN:
        raise PermissionDenied('Администраторов создаёт только суперадминистратор')
    if role == R.EMPLOYEE:
        fields = EmployeeFields(data=d)
        fields.is_valid(raise_exception=True)
        d = fields.validated_data
    username = field(d, 'username').lower()
    password = field(d, 'password')
    user = User(username=username, role=role, first_name=field(d, 'first_name'),
                last_name=field(d, 'last_name', required=False), email=field(d, 'email', required=False),
                phone=field(d, 'phone', required=False))
    if role == R.EMPLOYEE:
        user.is_active = d['is_active']
        password = d['password']
        user.staff_role = d.get('staff_role')
        user.crm_access = d.get('crm_access', {})
        user.job_title = d.get('job_title', '')
    try:
        validate_password(password, user)
    except DjangoValidationError as e:
        raise ValidationError({'password': list(e.messages)})
    user.set_password(password)
    try:
        user.save()
    except IntegrityError:
        raise ValidationError({'username': 'Такой логин уже есть'})
    notify_hooks.registered(user)
    audit(request, 'user.create', user, role=role, **({'crm_access': user.effective_crm_access, 'staff_role_id': user.staff_role_id} if role == R.EMPLOYEE else {}))
    return Response(user_json(user), status=201)


@api_view(['PATCH'])
@transaction.atomic
def admin_user_detail(request, pk):
    require_manager(request)
    user = get_object_or_404(User.objects.select_for_update(), pk=pk)
    if user.role in (R.SUPERADMIN, R.ADMIN) and request.user.role != R.SUPERADMIN:
        raise PermissionDenied('Менять администраторов может только суперадминистратор')
    d = request.data
    changes = {}
    if user.role == R.EMPLOYEE:
        fields = EmployeeFields(user, data=d, partial=True)
        fields.is_valid(raise_exception=True)
        d = fields.validated_data
        if 'job_title' in d:
            user.job_title = changes['job_title'] = d['job_title']
        if 'staff_role' in d:
            user.staff_role = d['staff_role']
            changes['staff_role_id'] = user.staff_role_id
            if user.staff_role_id:
                user.crm_access = {}
        if 'crm_access' in d:
            user.crm_access = d['crm_access']
            changes['crm_access'] = user.crm_access
        if 'username' in d:
            user.username = field(d, 'username').lower()
            changes['username'] = user.username
    if 'is_active' in d:
        user.is_active = bool(d['is_active'])
        changes['is_active'] = user.is_active
        if not user.is_active:
            revoke_sessions(user)
    if d.get('password'):
        try:
            validate_password(d['password'], user)
        except DjangoValidationError as e:
            raise ValidationError({'password': list(e.messages)})
        user.set_password(d['password'])
        changes['password'] = 'changed'
        revoke_sessions(user)
    for f in ('first_name', 'last_name', 'email', 'phone'):
        if f in d:
            setattr(user, f, str(d[f]).strip())
            changes[f] = getattr(user, f)
    try:
        user.save()
    except IntegrityError:
        raise ValidationError({'username': 'Такой логин уже есть'})
    audit(request, 'user.update', user, **changes)
    return Response(user_json(user))


@api_view(['POST'])
def admin_user_revoke(request, pk):
    require_manager(request)
    user = get_object_or_404(User, pk=pk)
    n = revoke_sessions(user)
    audit(request, 'user.revoke_sessions', user, sessions=n)
    return Response({'revoked': n})


@api_view(['GET', 'POST'])
def admin_groups(request):
    require_manager(request, 'groups')
    if request.method == 'GET':
        return Response([{'id': g.id, 'name': g.name, 'teacher': person(g.teacher), 'archived': g.archived,
                          'students': g.enrollments.count()}
                         for g in StudyGroup.objects.select_related('teacher').order_by('archived', 'name')])
    teacher = None
    if request.data.get('teacher'):
        teacher = get_object_or_404(User, pk=request.data['teacher'], role=R.TEACHER)
    try:
        g = StudyGroup.objects.create(name=field(request.data, 'name'), teacher=teacher)
    except IntegrityError:
        raise ValidationError({'name': 'Группа с таким названием уже есть'})
    audit(request, 'group.create', g)
    return Response({'id': g.id, 'name': g.name}, status=201)


@api_view(['GET'])
def admin_audit(request):
    require_manager(request, 'audit')
    return Response([{'at': iso(a.created_at), 'actor': person(a.actor), 'action': a.action,
                      'object': f'{a.object_type} #{a.object_id}' if a.object_type else '', 'details': a.details}
                     for a in AuditLog.objects.select_related('actor')[:200]])


# ---------- администратор: конструктор курсов ----------

@api_view(['GET', 'POST'])
def admin_courses(request):
    require_manager(request, 'courses')
    if request.method == 'GET':
        return Response([{'id': c.id, 'title': c.title, 'direction': c.direction, 'status': c.status,
                          'status_label': c.get_status_display(), 'version': c.version, 'price': float(c.price),
                          'access_mode_label': c.get_access_mode_display(),
                          'lessons': Lesson.objects.filter(module__course=c, is_archived=False).count(),
                          'students': c.enrollments.count()}
                         for c in Course.objects.order_by('-created_at')])
    mode = request.data.get('access_mode', Course.Access.ALL)
    if mode not in Course.Access.values:
        raise ValidationError({'access_mode': 'Неизвестный режим'})
    c = Course.objects.create(title=field(request.data, 'title'),
                              direction=field(request.data, 'direction', required=False),
                              description=field(request.data, 'description', required=False),
                              price=parse_price(request.data), access_mode=mode, created_by=request.user)
    audit(request, 'course.create', c)
    return Response(course_tree(c), status=201)


@api_view(['GET', 'PATCH'])
def admin_course_detail(request, pk):
    require_manager(request, 'courses')
    c = get_object_or_404(Course, pk=pk)
    if request.method == 'PATCH':
        for f in ('title', 'direction', 'description'):
            if f in request.data:
                setattr(c, f, str(request.data[f]).strip())
        if 'price' in request.data:
            c.price = parse_price(request.data)
        if 'access_mode' in request.data:
            if request.data['access_mode'] not in Course.Access.values:
                raise ValidationError({'access_mode': 'Неизвестный режим'})
            c.access_mode = request.data['access_mode']
        c.save()
        audit(request, 'course.update', c, **({'price': str(c.price)} if 'price' in request.data else {}))
    return Response(course_tree(c))


@api_view(['POST'])
def admin_course_publish(request, pk):
    require_manager(request, 'courses')
    with transaction.atomic():
        c = Course.objects.select_for_update().get(pk=pk)
        if not Lesson.objects.filter(module__course=c, is_archived=False).exists():
            raise ValidationError({'detail': 'Нельзя опубликовать курс без уроков'})
        c.status = Course.Status.PUBLISHED
        c.version += 1
        c.published_at = timezone.now()
        c.save()
    audit(request, 'course.publish', c, version=c.version)
    return Response(course_tree(c))


@api_view(['POST'])
def admin_modules(request, course_id):
    require_manager(request, 'courses')
    c = get_object_or_404(Course, pk=course_id)
    order = (c.modules.aggregate(m=Max('order'))['m'] or 0) + 1
    m = Module.objects.create(course=c, title=field(request.data, 'title'), order=order)
    audit(request, 'module.create', m, course=c.id)
    return Response({'id': m.id, 'title': m.title, 'order': m.order}, status=201)


def _lesson_fields(lesson, d):
    for f in ('title', 'body', 'video_url'):
        if f in d:
            setattr(lesson, f, str(d[f]).strip())
    if 'video_duration' in d:
        lesson.video_duration = int(d['video_duration'] or 0)
    if 'opens_at' in d:
        lesson.opens_at = parse_datetime(d['opens_at']) if d['opens_at'] else None
    if 'order' in d:
        lesson.order = int(d['order'])


@api_view(['POST'])
def admin_lessons(request, module_id):
    require_manager(request, 'courses')
    m = get_object_or_404(Module, pk=module_id)
    field(request.data, 'title')
    lesson = Lesson(module=m, order=(m.lessons.aggregate(x=Max('order'))['x'] or 0) + 1)
    _lesson_fields(lesson, request.data)
    lesson.full_clean(exclude=['module'])
    lesson.save()
    audit(request, 'lesson.create', lesson, course=m.course_id)
    return Response({'id': lesson.id, 'title': lesson.title}, status=201)


@api_view(['PATCH', 'DELETE'])
def admin_lesson_detail(request, pk):
    require_manager(request, 'courses')
    lesson = get_object_or_404(Lesson, pk=pk)
    if request.method == 'DELETE':
        # Урок с результатами учеников не удаляем, а убираем в архив
        has_results = (LessonProgress.objects.filter(lesson=lesson).exists()
                       or Submission.objects.filter(assignment__lesson=lesson).exists())
        if has_results:
            lesson.is_archived = True
            lesson.save()
        else:
            lesson.delete()
        audit(request, 'lesson.archive' if has_results else 'lesson.delete', lesson)
        return Response({'archived': has_results})
    _lesson_fields(lesson, request.data)
    lesson.save()
    audit(request, 'lesson.update', lesson)
    return Response({'id': lesson.id, 'title': lesson.title})


@api_view(['POST'])
def admin_assignments(request, lesson_id):
    require_manager(request, 'courses')
    lesson = get_object_or_404(Lesson, pk=lesson_id)
    a = Assignment.objects.create(lesson=lesson, title=field(request.data, 'title'),
                                  description=field(request.data, 'description', required=False),
                                  max_score=int(request.data.get('max_score') or 5),
                                  due_days=int(request.data['due_days']) if request.data.get('due_days') else None)
    audit(request, 'assignment.create', a, lesson=lesson.id)
    notify_hooks.assignment_added(a)
    return Response({'id': a.id, 'title': a.title}, status=201)


# ---------- администратор: зачисления ----------

def enrollment_json(e):
    days_left = None
    if e.access_until:
        left = e.access_until - timezone.now()
        days_left = max(0, -(-left // timedelta(days=1)))  # округление вверх: 90 дней, а не 89
    return {'id': e.id, 'student': person(e.student), 'course': {'id': e.course_id, 'title': e.course.title},
            'group': {'id': e.group_id, 'name': e.group.name} if e.group_id else None,
            'teacher': person(e.effective_teacher), 'status': e.status, 'status_label': e.get_status_display(),
            'access_from': iso(e.access_from), 'access_until': iso(e.access_until), 'days_left': days_left,
            'course_version': e.course_version}


@api_view(['GET', 'POST'])
def admin_enrollments(request):
    require_manager(request, 'enroll')
    if request.method == 'GET':
        qs = Enrollment.objects.select_related('student', 'course', 'group__teacher', 'teacher').order_by('-created_at')
        return Response([enrollment_json(e) for e in qs])
    d = request.data
    student = get_object_or_404(User, pk=d.get('student'), role=R.STUDENT)
    course = get_object_or_404(Course, pk=d.get('course'))
    teacher = get_object_or_404(User, pk=d['teacher'], role=R.TEACHER) if d.get('teacher') else None
    group = get_object_or_404(StudyGroup, pk=d['group']) if d.get('group') else None
    access.check_course_assignment(course, teacher, group)
    days = int(d.get('days') or 0)
    try:
        with transaction.atomic():
            e = Enrollment.objects.create(
                student=student, course=course, teacher=teacher, group=group, created_by=request.user,
                course_version=course.version,
                access_until=timezone.now() + timedelta(days=days) if days else None)
    except IntegrityError:
        raise ValidationError({'detail': 'Ученик уже зачислен на этот курс'})
    audit(request, 'enrollment.create', e, student=student.id, course=course.id)
    notify_hooks.course_opened(e)
    return Response(enrollment_json(e), status=201)


@api_view(['PATCH'])
def admin_enrollment_detail(request, pk):
    """Продлить доступ (extend_days), приостановить/возобновить (status), сменить преподавателя."""
    require_manager(request, 'enroll')
    e = get_object_or_404(Enrollment, pk=pk)
    d, changes = request.data, {}
    if d.get('extend_days'):
        base = max(e.access_until or timezone.now(), timezone.now())
        e.access_until = base + timedelta(days=int(d['extend_days']))
        changes['access_until'] = iso(e.access_until)
    if d.get('status'):
        if d['status'] not in Enrollment.Status.values:
            raise ValidationError({'status': 'Неизвестный статус'})
        e.status = d['status']
        changes['status'] = e.status
    if 'teacher' in d:
        e.teacher = get_object_or_404(User, pk=d['teacher'], role=R.TEACHER) if d['teacher'] else None
        changes['teacher'] = e.teacher_id
    e.save()
    audit(request, 'enrollment.update', e, **changes)
    return Response(enrollment_json(e))


# ---------- ученик ----------

@api_view(['GET'])
def student_dashboard(request):
    require_roles(request, R.STUDENT)
    return Response(build_student_overview(request.user))


def build_student_overview(student, upcoming_limit=10):
    courses = []
    for e in Enrollment.objects.filter(student=student).select_related('course', 'group__teacher', 'teacher'):
        c = e.course
        if c.status != Course.Status.PUBLISHED:
            continue
        item = enrollment_json(e)
        item['is_open'] = e.is_open()
        item['course']['direction'] = c.direction
        item['progress'] = student_progress(student, c)
        # «Продолжить обучение»: первый открытый и не пройденный урок
        nxt = next((s['lesson'] for s in access.lesson_states(student, c) if s['open'] and not s['done']), None)
        item['continue_lesson'] = {'id': nxt.id, 'title': nxt.title, 'has_video': bool(nxt.video_url),
                                   'minutes': round(nxt.video_duration / 60) if nxt.video_duration else None} if nxt else None
        modules = list(c.modules.values_list('pk', flat=True))
        item['modules_total'] = len(modules)
        item['module_number'] = (modules.index(nxt.module_id) + 1 if nxt and nxt.module_id in modules
                                 else len(modules) if modules else 0)
        courses.append(item)

    subs = Submission.objects.filter(student=student).select_related(
        'assignment__lesson__module__course', 'enrollment__teacher', 'enrollment__group__teacher', 'student')
    by_assignment = {s.assignment_id: s for s in subs}
    upcoming = []
    for e in Enrollment.objects.filter(student=student, course__status=Course.Status.PUBLISHED):
        for a in Assignment.objects.filter(lesson__module__course=e.course, is_archived=False,
                                           lesson__is_archived=False).select_related('lesson'):
            s = by_assignment.get(a.id)
            if s and s.status in (Submission.Status.ACCEPTED, Submission.Status.REJECTED,
                                  Submission.Status.SUBMITTED, Submission.Status.REVIEWING):
                continue
            due = e.access_from + timedelta(days=a.due_days) if a.due_days else None
            upcoming.append({'assignment': {'id': a.id, 'title': a.title, 'description': a.description}, 'lesson': {'id': a.lesson_id, 'title': a.lesson.title},
                             'course': e.course.title, 'due': iso(due),
                             'overdue': bool(due and due < timezone.now()),
                             'status': s.status if s else Submission.Status.NOT_STARTED,
                             'status_label': s.get_status_display() if s else 'Не начато'})
    upcoming.sort(key=lambda x: (x['due'] is None, x['due'] or ''))

    comments = []
    for r in Review.objects.filter(version__submission__student=student).select_related(
            'reviewer', 'version__submission__assignment').order_by('-created_at')[:5]:
        comments.append({'assignment': r.version.submission.assignment.title, 'decision_label': r.get_decision_display(),
                         'score': r.score, 'comment': r.comment, 'reviewer': person(r.reviewer),
                         'created_at': iso(r.created_at), 'submission_id': r.version.submission_id})
    graded = [x.score * 100 / x.assignment.max_score for x in subs if x.score is not None and x.assignment.max_score]
    return {'student': person(student), 'courses': courses, 'upcoming': upcoming[:upcoming_limit], 'comments': comments,
            'average_score': round(sum(graded) / len(graded)) if graded else None,
            'submissions': [submission_json(s) for s in subs]}


@api_view(['GET'])
def student_course(request, pk):
    require_roles(request, R.STUDENT)
    course = get_object_or_404(Course, pk=pk)
    enrollment = access.student_enrollment(request.user, course)
    if not enrollment:
        raise Http404
    data = course_tree(course, student=request.user)
    quizzes = Quiz.objects.filter(course=course, author=enrollment.effective_teacher, module__isnull=False)
    by_module = {}
    for module_id, quiz_id, title in quizzes.values_list('module_id', 'pk', 'title').order_by('pk'):
        by_module.setdefault(module_id, []).append({'id': quiz_id, 'title': title})
    for module in data['modules']:
        module['quizzes'] = by_module.get(module['id'], [])
    data['progress'] = student_progress(request.user, course)
    return Response(data)


@api_view(['GET'])
def lesson_detail(request, pk):
    lesson, enr = access.lesson_access(request.user, pk)
    data = {'id': lesson.id, 'title': lesson.title, 'body': lesson.body, 'video_url': lesson.video_url,
            'video_duration': lesson.video_duration,
            'course': {'id': lesson.module.course_id, 'title': lesson.module.course.title},
            'module': lesson.module.title, 'assignments': []}
    subs = {}
    if enr:
        p = LessonProgress.objects.filter(student=request.user, lesson=lesson).first()
        if not p:
            p = LessonProgress.objects.create(student=request.user, lesson=lesson)
        data['progress'] = {'position': p.position, 'watched_seconds': p.watched_seconds,
                            'watched_ranges': p.watched_ranges, 'completed': bool(p.completed_at)}
        subs = {s.assignment_id: s for s in Submission.objects.filter(student=request.user, assignment__lesson=lesson)
                .select_related('assignment__lesson__module__course', 'enrollment__teacher', 'enrollment__group__teacher', 'student')}
    for a in lesson.assignments.filter(is_archived=False):
        item = {'id': a.id, 'title': a.title, 'description': a.description, 'max_score': a.max_score}
        if enr:
            s = subs.get(a.id)
            item['submission'] = submission_json(s, with_history=True) if s else None
            item['can_submit'] = (s is None) or (s.status in Submission.CAN_SUBMIT)
        data['assignments'].append(item)
    return Response(data)


@api_view(['POST'])
def lesson_progress(request, pk):
    """События плеера: position — где остановился, segments — реально просмотренные отрезки."""
    require_roles(request, R.STUDENT)
    lesson, enr = access.lesson_access(request.user, pk)
    duration = float(request.data.get('duration') or lesson.video_duration or 0)
    with transaction.atomic():
        p, _ = LessonProgress.objects.select_for_update().get_or_create(student=request.user, lesson=lesson)
        if 'position' in request.data:
            pos = max(0.0, float(request.data['position'] or 0))
            p.position = min(pos, duration) if duration else pos
        p.add_segments(request.data.get('segments'), duration)
        # Урок с видео считается просмотренным, когда реально просмотрено 90%
        if duration and not p.completed_at and p.watched_seconds >= 0.9 * duration:
            p.completed_at = timezone.now()
        if lesson.video_duration == 0 and duration:
            Lesson.objects.filter(pk=lesson.pk).update(video_duration=int(duration))
        p.save()
    return Response({'position': p.position, 'watched_seconds': p.watched_seconds, 'completed': bool(p.completed_at)})


@api_view(['POST'])
def lesson_complete(request, pk):
    """Отметить урок без видео изученным."""
    require_roles(request, R.STUDENT)
    lesson, enr = access.lesson_access(request.user, pk)
    if lesson.video_url:
        raise ValidationError({'detail': 'Урок с видео засчитывается после просмотра'})
    p, _ = LessonProgress.objects.get_or_create(student=request.user, lesson=lesson)
    if not p.completed_at:
        p.completed_at = timezone.now()
        p.save()
    return Response({'completed': True})


def _assignment_for_student(request, pk):
    require_roles(request, R.STUDENT)
    a = get_object_or_404(Assignment.objects.select_related('lesson'), pk=pk, is_archived=False)
    lesson, enr = access.lesson_access(request.user, a.lesson_id)
    return a, enr


@api_view(['POST'])
def assignment_draft(request, pk):
    a, enr = _assignment_for_student(request, pk)
    sub, _ = Submission.objects.get_or_create(assignment=a, student=request.user, defaults={'enrollment': enr})
    if sub.status not in Submission.CAN_SUBMIT:
        raise ValidationError({'detail': 'Работа уже отправлена'})
    sub.draft_text = str(request.data.get('text', ''))
    if sub.status == Submission.Status.NOT_STARTED:
        sub.status = Submission.Status.IN_PROGRESS
    sub.save()
    return Response(submission_json(sub))


def validate_uploads(files, extra_extensions=()):
    if len(files) > settings.UPLOAD_MAX_FILES:
        raise ValidationError({'files': f'Не больше {settings.UPLOAD_MAX_FILES} файлов'})
    for f in files:
        ext = f.name.rsplit('.', 1)[-1].lower() if '.' in f.name else ''
        if ext not in settings.UPLOAD_ALLOWED_EXT and ext not in extra_extensions:
            raise ValidationError({'files': f'Тип файла «{f.name}» не поддерживается'})
        if f.size > settings.UPLOAD_MAX_FILE_MB * 1024 * 1024:
            raise ValidationError({'files': f'Файл «{f.name}» больше {settings.UPLOAD_MAX_FILE_MB} МБ'})


@api_view(['POST'])
def assignment_submit(request, pk):
    """Отправить новую версию работы: текст и/или файлы (multipart, поле files)."""
    a, enr = _assignment_for_student(request, pk)
    text = str(request.data.get('text', '')).strip()
    files = request.FILES.getlist('files')
    if not text and not files:
        raise ValidationError({'detail': 'Добавьте текст ответа или файл'})
    validate_uploads(files)
    with transaction.atomic():
        sub, _ = Submission.objects.select_for_update().get_or_create(
            assignment=a, student=request.user, defaults={'enrollment': enr})
        if sub.status not in Submission.CAN_SUBMIT:
            raise ValidationError({'detail': 'Работа уже на проверке или проверена'})
        number = (sub.versions.aggregate(n=Max('number'))['n'] or 0) + 1
        v = SubmissionVersion.objects.create(submission=sub, number=number, text=text)
        for f in files:
            Attachment.objects.create(version=v, file=f, original_name=f.name[:255], size=f.size,
                                      content_type=(f.content_type or '')[:100])
        sub.status = Submission.Status.SUBMITTED
        sub.draft_text = ''
        sub.save()
    return Response(submission_json(sub, with_history=True), status=201)


# ---------- работы: просмотр, проверка, файлы ----------

@api_view(['GET'])
def submission_detail(request, pk):
    sub = access.get_submission_or_404(request.user, pk)
    data = submission_json(sub, with_history=True)
    data['can_review'] = access.can_review(request.user, sub)
    return Response(data)


@api_view(['POST'])
def submission_take(request, pk):
    """Преподаватель взял работу в проверку: статус «На проверке»."""
    sub = access.get_submission_or_404(request.user, pk)
    if not access.can_review(request.user, sub):
        raise PermissionDenied('Проверять может только преподаватель ученика')
    if sub.status == Submission.Status.SUBMITTED:
        sub.status = Submission.Status.REVIEWING
        sub.save()
    return Response(submission_json(sub))


@api_view(['POST'])
def submission_review(request, pk):
    sub = access.get_submission_or_404(request.user, pk)
    if not access.can_review(request.user, sub):
        raise PermissionDenied('Проверять может только преподаватель ученика')
    decision = request.data.get('decision')
    if decision not in Review.Decision.values:
        raise ValidationError({'decision': 'Выберите решение'})
    score = request.data.get('score')
    score = int(score) if score not in (None, '') else None
    if score is not None and not (0 <= score <= sub.assignment.max_score):
        raise ValidationError({'score': f'Оценка от 0 до {sub.assignment.max_score}'})
    comment = str(request.data.get('comment', '')).strip()
    if decision == Review.Decision.NEEDS_WORK and not comment:
        raise ValidationError({'comment': 'Напишите, что доработать'})
    with transaction.atomic():
        sub = Submission.objects.select_for_update().get(pk=sub.pk)
        if sub.status not in (Submission.Status.SUBMITTED, Submission.Status.REVIEWING):
            raise ValidationError({'detail': 'Нет новой версии для проверки'})
        version = sub.versions.order_by('-number').first()
        review = Review.objects.create(version=version, reviewer=request.user, decision=decision, score=score, comment=comment)
        sub.status = decision
        sub.score = score if decision == Review.Decision.ACCEPTED else sub.score
        sub.save()
    audit(request, 'submission.review', sub, decision=decision, score=score, version=version.number)
    notify_hooks.reviewed(sub, review)
    sub = access.get_submission_or_404(request.user, pk)
    return Response(submission_json(sub, with_history=True))


@api_view(['GET'])
def file_download(request, pk):
    att = Attachment.objects.filter(pk=pk).select_related('version__submission').first()
    if not att or not access.visible_submissions(request.user).filter(pk=att.version.submission_id).exists():
        raise Http404
    ctype = att.content_type or mimetypes.guess_type(att.original_name)[0] or 'application/octet-stream'
    resp = FileResponse(att.file.open('rb'), content_type=ctype, as_attachment=False, filename=att.original_name)
    resp['Cache-Control'] = 'private, no-store'
    resp['X-Content-Type-Options'] = 'nosniff'
    resp['Content-Security-Policy'] = "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'"
    return resp


# ---------- преподаватель ----------

@api_view(['GET'])
def teacher_queue(request):
    require_roles(request, R.TEACHER, R.ADMIN, R.SUPERADMIN)
    qs = access.visible_submissions(request.user).select_related(
        'assignment__lesson__module__course', 'student', 'enrollment__teacher', 'enrollment__group__teacher')
    st = request.query_params.get('status')
    if st == 'pending' or not st:
        qs = qs.filter(status__in=[Submission.Status.SUBMITTED, Submission.Status.REVIEWING])
    elif st != 'all':
        qs = qs.filter(status=st)
    return Response([submission_json(s) for s in qs.order_by('updated_at')])


@api_view(['GET'])
def teacher_students(request):
    """Закреплённые ученики: последний вход, прогресс, просрочки (п. 5 ТЗ)."""
    require_roles(request, R.TEACHER, R.ADMIN, R.SUPERADMIN)
    rows = []
    for e in access.visible_enrollments(request.user).select_related('student', 'course', 'group__teacher', 'teacher'):
        prog = student_progress(e.student, e.course)
        watched = sum(LessonProgress.objects.filter(student=e.student, lesson__module__course=e.course)
                      .values_list('watched_seconds', flat=True))
        overdue = 0
        for a in Assignment.objects.filter(lesson__module__course=e.course, is_archived=False, due_days__isnull=False):
            s = Submission.objects.filter(assignment=a, student=e.student).first()
            if (e.access_from + timedelta(days=a.due_days) < timezone.now()
                    and (not s or s.status in Submission.CAN_SUBMIT)):
                overdue += 1
        rows.append({'enrollment_id': e.id, 'student': person(e.student), 'course': e.course.title,
                     'group': e.group.name if e.group_id else None,
                     'last_login': iso(e.student.last_login), 'progress': prog,
                     'watched_minutes': round(watched / 60), 'overdue': overdue, 'status_label': e.get_status_display()})
    return Response(rows)
