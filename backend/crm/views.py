"""API CRM. Доступ: суперадминистратор и администратор. Преподаватель клиентскую базу
и финансы не видит (п. 5 ТЗ). Ученик видит только свои договоры и платежи (п. 6 ТЗ).
Описание адресов — docs/API.md, раздел «CRM»."""
import re
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_DOWN

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_date
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from lms.access import check_course_assignment
from lms.quizzes import parent_results
from lms.models import Course, Enrollment, StudyGroup, User
from lms.views import build_student_overview, audit, field, iso, person, require_manager, require_roles, student_progress

from .course_plans import LEGACY_METHODS, METHODS
from .models import ZERO, Client, ClientEvent, Contract, Organization, Payment, PromoCode, ScheduleItem
from notify import hooks as notify_hooks

R = User.Role
CENT = Decimal('0.01')


# ---------- деньги и даты ----------

def money(v):
    return float(v or 0)


def rub(v):
    return f'{money(v):,.2f}'.replace(',', ' ').replace('.00', '') + ' ₽'


def parse_money(d, name, required=True, allow_zero=False):
    raw = d.get(name)
    if raw in (None, ''):
        if required:
            raise ValidationError({name: 'Обязательное поле'})
        return None
    try:
        val = Decimal(str(raw).replace(' ', '').replace(',', '.')).quantize(CENT)
    except InvalidOperation:
        raise ValidationError({name: 'Введите сумму числом'})
    if val < 0 or (val == 0 and not allow_zero):
        raise ValidationError({name: 'Сумма должна быть больше нуля'})
    return val


def parse_day(d, name, default=None):
    raw = d.get(name)
    if not raw:
        return default
    try:
        val = parse_date(str(raw)[:10])
    except ValueError:
        val = None
    if not val:
        raise ValidationError({name: 'Дата в формате ГГГГ-ММ-ДД'})
    return val


def add_months(d, n):
    y, m = divmod(d.month - 1 + n, 12)
    y, m = d.year + y, m + 1
    days = [31, 29 if y % 4 == 0 and (y % 100 or y % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    return date(y, m, min(d.day, days[m - 1]))


# ---------- расчёты по договору ----------

def contract_money(c, today=None):
    """Оплачено, остаток, просроченный долг и ближайший платёж по графику."""
    today = today or timezone.localdate()
    pays = list(c.payments.all())
    paid_in = sum((p.amount for p in pays if p.kind == Payment.Kind.PAYMENT), ZERO)
    refunded = sum((p.amount for p in pays if p.kind == Payment.Kind.REFUND), ZERO)
    paid = paid_in - refunded
    schedule, cum, next_payment, overdue_since = [], ZERO, None, None
    for s in c.schedule.all():
        cum += s.amount
        covered = paid >= cum
        schedule.append({'due_date': s.due_date.isoformat(), 'amount': money(s.amount), 'paid': covered,
                         'overdue': not covered and s.due_date < today})
        if not covered:
            if next_payment is None:
                next_payment = {'due_date': s.due_date.isoformat(), 'amount': money(min(s.amount, cum - paid))}
            if s.due_date < today and overdue_since is None:
                overdue_since = s.due_date
    due_now = sum((s.amount for s in c.schedule.all() if s.due_date < today), ZERO)
    closed = c.status in (Contract.Status.TERMINATED, Contract.Status.DRAFT)
    debt = ZERO if closed else max(ZERO, min(due_now, c.total) - paid)
    if paid >= c.total:
        pay_status, label = 'paid', 'Оплачен'
    elif paid > 0:
        pay_status, label = 'partial', 'Оплачен частично'
    else:
        pay_status, label = 'unpaid', 'Не оплачен'
    return {'paid': money(paid), 'refunded': money(refunded), 'remaining': money(max(ZERO, c.total - paid)),
            'debt': money(debt), 'overdue_since': overdue_since.isoformat() if debt and overdue_since else None,
            'next_payment': None if closed else next_payment, 'payment_status': pay_status,
            'payment_status_label': label, 'schedule': schedule}


def contract_json(c, with_payments=True):
    data = {'id': c.id, 'number': c.number, 'signed_at': c.signed_at.isoformat(),
            'client': {'id': c.client_id, 'name': c.client.full_name},
            'course': {'id': c.course_id, 'title': c.course.title},
            'payer': c.payer, 'payer_label': c.get_payer_display(),
            'organization': {'id': c.organization_id, 'name': c.organization.name} if c.organization_id else None,
            'price': money(c.price), 'discount': money(c.discount), 'promo': c.promo.code if c.promo_id else None,
            'total': money(c.total), 'status': c.status, 'status_label': c.get_status_display(),
            'enrollment_id': c.enrollment_id, 'comment': c.comment}
    data.update(contract_money(c))
    data['financing'] = c.financing or ('internal' if len(data['schedule']) > 1 else 'full')
    if with_payments:
        data['payments'] = [payment_json(p, with_contract=False) for p in c.payments.all()]
    return data


def payment_json(p, with_contract=True):
    data = {'id': p.id, 'kind': p.kind, 'kind_label': p.get_kind_display(), 'amount': money(p.amount),
            'method': p.method, 'method_label': p.get_method_display(), 'paid_at': p.paid_at.isoformat(),
            'external_id': p.external_id, 'comment': p.comment, 'created_by': person(p.created_by)}
    if with_contract:
        c = p.contract
        data['contract'] = {'id': c.id, 'number': c.number, 'course': c.course.title}
        data['client'] = {'id': c.client_id, 'name': c.client.full_name}
        data['payer'] = c.organization.name if c.organization_id else c.client.full_name
    return data


def contracts_qs():
    return Contract.objects.select_related('client', 'course', 'organization', 'promo').prefetch_related(
        'schedule', 'payments__created_by')


def client_totals(contracts):
    items = [contract_money(c) for c in contracts]
    return {'contracts': len(contracts), 'total': money(sum((c.total for c in contracts
                                                              if c.status != Contract.Status.TERMINATED), ZERO)),
            'paid': round(sum(i['paid'] for i in items), 2), 'debt': round(sum(i['debt'] for i in items), 2)}


def client_age_group(cl):
    if not cl.birth_date:
        return cl.age_group_hint
    cutoff = add_months(timezone.localdate(), -18 * 12)
    return Client.AgeGroup.CHILD if cl.birth_date > cutoff else Client.AgeGroup.ADULT


def client_short(cl):
    contracts = list(cl.contracts.all())
    return {'id': cl.id, 'age_group': client_age_group(cl), 'full_name': cl.full_name, 'phone': cl.phone, 'email': cl.email,
            'status': cl.status, 'status_label': cl.get_status_display(),
            'source': cl.source, 'source_label': cl.get_source_display(),
            'organization': {'id': cl.organization_id, 'name': cl.organization.name} if cl.organization_id else None,
            'manager': person(cl.manager), 'has_account': bool(cl.user_id),
            'courses': [c.course.title for c in contracts], 'created_at': iso(cl.created_at),
            **client_totals(contracts)}


def client_full(cl):
    data = client_short(cl)
    data['guardians'] = [{'id': u.pk, 'name': u.full_name, 'username': u.username}
                         for u in cl.guardians.order_by('username')]
    data.update({'last_name': cl.last_name, 'first_name': cl.first_name, 'middle_name': cl.middle_name,
                 'birth_date': cl.birth_date.isoformat() if cl.birth_date else None, 'snils': cl.snils,
                 'education': cl.education, 'education_label': cl.get_education_display(),
                 'workplace': cl.workplace, 'consent_pd_at': iso(cl.consent_pd_at), 'consent_ads': cl.consent_ads,
                 'notes': cl.notes, 'notes_pinned': cl.notes_pinned, 'updated_at': iso(cl.updated_at),
                 'account': ({'id': cl.user.id, 'username': cl.user.username, 'is_active': cl.user.is_active,
                              'last_login': iso(cl.user.last_login)} if cl.user_id else None),
                 'contracts': [contract_json(c) for c in contracts_qs().filter(client=cl)],
                 'events': [{'id': e.id, 'kind': e.kind, 'kind_label': e.get_kind_display(), 'text': e.text,
                             'pinned': e.pinned, 'author': person(e.author), 'created_at': iso(e.created_at)}
                            for e in cl.events.select_related('author').order_by('-pinned', '-created_at', '-pk')[:100]]})
    learning = []
    if cl.user_id:
        for e in Enrollment.objects.filter(student=cl.user).select_related('course', 'teacher', 'group__teacher'):
            learning.append({'enrollment_id': e.id, 'course': e.course.title, 'status_label': e.get_status_display(),
                             'teacher': person(e.effective_teacher), 'access_until': iso(e.access_until),
                             'progress': student_progress(cl.user, e.course)})
    data['learning'] = learning
    return data


def event(client, text, author=None, kind=ClientEvent.Kind.SYSTEM):
    ClientEvent.objects.create(client=client, kind=kind, text=text, author=author)


def advance_status(client, new_status):
    """Статус клиента сам двигается вперёд при договоре и зачислении, но не назад."""
    order = [Client.Status.NEW, Client.Status.IN_WORK, Client.Status.CONTRACT, Client.Status.STUDYING]
    if client.status in order[:order.index(new_status)]:
        client.status = new_status
        client.save(update_fields=['status', 'updated_at'])


# ---------- клиенты ----------

CLIENT_TEXT = ('last_name', 'first_name', 'middle_name', 'phone', 'email', 'workplace', 'notes')


def apply_client_fields(cl, d, request):
    for f in CLIENT_TEXT:
        if f in d:
            setattr(cl, f, str(d[f] or '').strip())
    if 'notes_pinned' in d:
        if type(d['notes_pinned']) is not bool:
            raise ValidationError('Некорректный признак закрепления.')
        cl.notes_pinned = d['notes_pinned']
    if not cl.notes:
        cl.notes_pinned = False
    if 'snils' in d:
        digits = re.sub(r'\D', '', str(d['snils'] or ''))
        if digits and len(digits) != 11:
            raise ValidationError({'snils': 'СНИЛС — 11 цифр'})
        cl.snils = f'{digits[:3]}-{digits[3:6]}-{digits[6:9]} {digits[9:]}' if digits else ''
    if 'age_group' in d and d['age_group'] not in Client.AgeGroup.values:
        raise ValidationError({'age_group': 'Выберите группу клиентов'})
    if 'birth_date' in d or 'age_group' in d:
        cl.age_group_hint = d.get('age_group', client_age_group(cl))
    if 'birth_date' in d:
        cl.birth_date = parse_day(d, 'birth_date')
        if cl.birth_date and cl.birth_date > timezone.localdate():
            raise ValidationError({'birth_date': 'Дата рождения не может быть в будущем'})
    for f, choices in (('status', Client.Status), ('source', Client.Source), ('education', Client.Education)):
        if f in d:
            if d[f] not in choices.values:
                raise ValidationError({f: 'Неизвестное значение'})
            setattr(cl, f, d[f])
    if 'organization' in d:
        cl.organization = get_object_or_404(Organization, pk=d['organization']) if d['organization'] else None
    if 'manager' in d:
        cl.manager = (get_object_or_404(User, pk=d['manager'], role__in=[R.ADMIN, R.SUPERADMIN, R.EMPLOYEE])
                      if d['manager'] else None)
    if 'consent_ads' in d:
        cl.consent_ads = bool(d['consent_ads'])
    if d.get('consent_pd') and not cl.consent_pd_at:
        cl.consent_pd_at = timezone.now()
    if not cl.last_name or not cl.first_name:
        raise ValidationError({'last_name': 'Укажите фамилию и имя'})
    if not cl.phone and not cl.email:
        raise ValidationError({'phone': 'Нужен телефон или e-mail, иначе с клиентом не связаться'})


@api_view(['GET', 'POST'])
def clients(request):
    require_manager(request, 'clients')
    if request.method == 'POST':
        cl = Client(manager=request.user)
        apply_client_fields(cl, request.data, request)
        cl.save()
        event(cl, f'Клиент добавлен: {cl.get_source_display().lower()}', request.user)
        audit(request, 'client.create', cl)
        return Response(client_full(cl), status=201)

    qs = Client.objects.select_related('organization', 'manager').prefetch_related(
        'contracts__course', 'contracts__schedule', 'contracts__payments')
    p = request.query_params
    group = p.get('age_group')
    if group:
        if group not in Client.AgeGroup.values:
            raise ValidationError({'age_group': 'Выберите группу клиентов'})
        cutoff = add_months(timezone.localdate(), -18 * 12)
        dated = Q(birth_date__gt=cutoff) if group == Client.AgeGroup.CHILD else Q(birth_date__lte=cutoff)
        qs = qs.filter(dated | Q(birth_date__isnull=True, age_group_hint=group))
    if p.get('q'):
        q = p['q'].strip()
        qs = qs.filter(Q(last_name__icontains=q) | Q(first_name__icontains=q) | Q(phone__icontains=q)
                       | Q(email__icontains=q) | Q(organization__name__icontains=q)
                       | Q(contracts__organization__name__icontains=q)).distinct()
    if p.get('status'):
        qs = qs.filter(status=p['status'])
    if p.get('manager'):
        qs = qs.filter(manager_id=p['manager'])
    rows = [client_short(cl) for cl in qs]
    if p.get('debt'):
        rows = [r for r in rows if r['debt'] > 0]
    return Response(rows)


@api_view(['GET', 'PATCH'])
def client_detail(request, pk):
    require_manager(request, 'clients')
    cl = get_object_or_404(Client.objects.select_related('organization', 'manager', 'user'), pk=pk)
    if request.method == 'PATCH':
        old_status = cl.status
        apply_client_fields(cl, request.data, request)
        cl.save()
        if cl.user_id:
            # ФИО и контакты в учётной записи ученика совпадают с карточкой
            u = cl.user
            u.last_name, u.first_name, u.middle_name = cl.last_name, cl.first_name, cl.middle_name
            u.phone, u.email = cl.phone, cl.email
            u.save(update_fields=['last_name', 'first_name', 'middle_name', 'phone', 'email'])
        if old_status != cl.status:
            event(cl, f'Статус: {Client.Status(old_status).label} → {cl.get_status_display()}', request.user)
        audit(request, 'client.update', cl, fields=sorted(k for k in request.data if k != 'consent_pd'))
    return Response(client_full(cl))


@api_view(['POST'])
def client_account(request, pk):
    """Создать ученику логин. Пароль сообщается клиенту, в CRM он не хранится."""
    require_manager(request)
    from django.contrib.auth.password_validation import validate_password
    from django.core.exceptions import ValidationError as DjangoValidationError
    cl = get_object_or_404(Client, pk=pk)
    if cl.user_id:
        raise ValidationError({'detail': 'У клиента уже есть учётная запись'})
    username = field(request.data, 'username').lower()
    password = field(request.data, 'password')
    u = User(username=username, role=R.STUDENT, first_name=cl.first_name, last_name=cl.last_name,
             middle_name=cl.middle_name, phone=cl.phone, email=cl.email, birth_date=cl.birth_date)
    try:
        validate_password(password, u)
    except DjangoValidationError as e:
        raise ValidationError({'password': list(e.messages)})
    u.set_password(password)
    try:
        with transaction.atomic():
            u.save()
    except IntegrityError:
        raise ValidationError({'username': 'Такой логин уже есть'})
    cl.user = u
    cl.save(update_fields=['user', 'updated_at'])
    event(cl, f'Создана учётная запись ученика: {u.username}', request.user)
    audit(request, 'client.account', cl, user=u.id)
    notify_hooks.registered(u)
    return Response(client_full(cl), status=201)


@api_view(['POST'])
def client_events(request, pk):
    require_manager(request, 'clients')
    cl = get_object_or_404(Client, pk=pk)
    kind = request.data.get('kind') or ClientEvent.Kind.NOTE
    if kind not in ClientEvent.Kind.values or kind == ClientEvent.Kind.SYSTEM:
        raise ValidationError({'kind': 'Неизвестный тип'})
    event(cl, field(request.data, 'text'), request.user, kind)
    return Response(client_full(cl), status=201)


@api_view(['PATCH'])
def pin_event(request, pk):
    require_manager(request, 'clients')
    note = get_object_or_404(ClientEvent, pk=pk)
    pinned = request.data.get('pinned')
    if note.kind == 'system' or type(pinned) is not bool:
        raise ValidationError('Закрепить можно комментарий сотрудника.')
    note.pinned = pinned
    note.save(update_fields=['pinned'])
    return Response({'pinned': pinned})


# ---------- организации и промокоды ----------

def organization_json(o):
    return {'id': o.id, 'name': o.name, 'inn': o.inn, 'kpp': o.kpp, 'contact_name': o.contact_name,
            'phone': o.phone, 'email': o.email, 'employees': o.employees.count(), 'contracts': o.contracts.count()}


@api_view(['GET', 'POST'])
def organizations(request):
    require_manager(request, 'clients')
    if request.method == 'GET':
        return Response([organization_json(o) for o in Organization.objects.all()])
    d = request.data
    inn = re.sub(r'\D', '', str(d.get('inn') or ''))
    if inn and len(inn) not in (10, 12):
        raise ValidationError({'inn': 'ИНН — 10 цифр у организации или 12 у ИП'})
    o = Organization.objects.create(name=field(d, 'name'), inn=inn, kpp=re.sub(r'\D', '', str(d.get('kpp') or ''))[:9],
                                    contact_name=field(d, 'contact_name', required=False),
                                    phone=field(d, 'phone', required=False), email=field(d, 'email', required=False))
    audit(request, 'organization.create', o)
    return Response(organization_json(o), status=201)


def promo_json(p):
    return {'id': p.id, 'code': p.code, 'percent': p.percent, 'amount': money(p.amount) if p.amount else None,
            'valid_until': p.valid_until.isoformat() if p.valid_until else None, 'max_uses': p.max_uses,
            'uses': p.contracts.count(), 'is_active': p.is_active}


@api_view(['GET', 'POST'])
def promocodes(request):
    require_manager(request, 'finance')
    if request.method == 'GET':
        return Response([promo_json(p) for p in PromoCode.objects.order_by('-is_active', 'code')])
    d = request.data
    code = field(d, 'code').upper().replace(' ', '')
    percent = int(d['percent']) if d.get('percent') else None
    amount = parse_money(d, 'amount', required=False)
    if (percent is None) == (amount is None):
        raise ValidationError({'percent': 'Укажите скидку в процентах или в рублях (что-то одно)'})
    if percent is not None and not 1 <= percent <= 100:
        raise ValidationError({'percent': 'Скидка от 1 до 100 %'})
    try:
        p = PromoCode.objects.create(code=code, percent=percent, amount=amount, valid_until=parse_day(d, 'valid_until'),
                                     max_uses=int(d['max_uses']) if d.get('max_uses') else None)
    except IntegrityError:
        raise ValidationError({'code': 'Такой промокод уже есть'})
    audit(request, 'promo.create', p, code=code)
    return Response(promo_json(p), status=201)


@api_view(['PATCH'])
def promocode_detail(request, pk):
    require_manager(request, 'finance')
    p = get_object_or_404(PromoCode, pk=pk)
    if 'is_active' in request.data:
        p.is_active = bool(request.data['is_active'])
        p.save()
    audit(request, 'promo.update', p, is_active=p.is_active)
    return Response(promo_json(p))


def find_promo(code, today):
    p = PromoCode.objects.filter(code=code.strip().upper()).first()
    if not p or not p.is_active:
        raise ValidationError({'promo': 'Промокод не найден или отключён'})
    if p.valid_until and p.valid_until < today:
        raise ValidationError({'promo': 'Срок действия промокода истёк'})
    if p.max_uses is not None and p.contracts.count() >= p.max_uses:
        raise ValidationError({'promo': 'Промокод уже использован максимальное число раз'})
    return p


# ---------- договоры ----------

@api_view(['POST'])
def contracts(request):
    """Новый договор. Цена берётся из курса; скидка — промокод или ручная;
    график: полная оплата одной суммой или рассрочка на N ежемесячных платежей."""
    require_manager(request, 'clients')
    d = request.data
    cl = get_object_or_404(Client, pk=d.get('client'))
    course = get_object_or_404(Course, pk=d.get('course'))
    signed = parse_day(d, 'signed_at', timezone.localdate())
    payer = d.get('payer') or Contract.Payer.CLIENT
    if payer not in Contract.Payer.values:
        raise ValidationError({'payer': 'Неизвестный плательщик'})
    org = None
    if payer == Contract.Payer.ORGANIZATION:
        if not d.get('organization'):
            raise ValidationError({'organization': 'Выберите организацию-плательщика'})
        org = get_object_or_404(Organization, pk=d['organization'])
    price = course.price
    if not price and not hasattr(course, 'plan'):
        raise ValidationError({'course': 'У курса не указана стоимость. Укажите её в конструкторе курса.'})
    promo = find_promo(d['promo'], signed) if d.get('promo') else None
    discount = promo.discount_for(price) if promo else (parse_money(d, 'discount', required=False, allow_zero=True) or ZERO)
    if discount > price:
        raise ValidationError({'discount': 'Скидка больше цены курса'})
    total = price - discount
    try:
        parts = int(str(d.get('installments') or 1))
    except (TypeError, ValueError):
        raise ValidationError('Введите количество платежей.')
    financing = d.get('financing') or ('internal' if parts > 1 else 'full')
    methods = (course.plan.methods if price else ['full']) if hasattr(course, 'plan') else LEGACY_METHODS
    if financing not in methods:
        raise ValidationError('Этот способ оплаты недоступен для курса.')
    if financing == 'internal':
        if parts < 2:
            raise ValidationError('Для внутренней рассрочки нужно минимум два платежа.')
    elif parts != 1:
        raise ValidationError('По этому способу центр ожидает одно поступление.')
    if not 1 <= parts <= 12:
        raise ValidationError({'installments': 'Рассрочка от 1 до 12 платежей'})
    first_due = parse_day(d, 'first_due', signed)
    with transaction.atomic():
        c = Contract.objects.create(client=cl, course=course, payer=payer, organization=org, signed_at=signed, financing=financing,
                                    price=price, discount=discount, promo=promo, total=total,
                                    comment=field(d, 'comment', required=False), created_by=request.user)
        c.number = f'ТР-{signed.year}-{c.id:05d}'
        c.save(update_fields=['number'])
        part = (total / parts).quantize(CENT, rounding=ROUND_DOWN)
        for i in range(parts):
            amount = total - part * (parts - 1) if i == parts - 1 else part
            ScheduleItem.objects.create(contract=c, due_date=add_months(first_due, i), amount=amount)
    advance_status(cl, Client.Status.CONTRACT)
    plan = METHODS[financing] if parts == 1 else f'рассрочка на {parts} платежа' if parts < 5 else f'рассрочка на {parts} платежей'
    event(cl, f'Договор {c.number}: «{course.title}», {rub(total)}, {plan}', request.user)
    audit(request, 'contract.create', c, client=cl.id, course=course.id, total=str(total))
    return Response(contract_json(contracts_qs().get(pk=c.pk)), status=201)


@api_view(['PATCH'])
def contract_detail(request, pk):
    require_manager(request, 'clients')
    c = get_object_or_404(Contract, pk=pk)
    d = request.data
    if 'status' in d:
        if d['status'] not in Contract.Status.values:
            raise ValidationError({'status': 'Неизвестный статус'})
        if d['status'] != c.status:
            event(c.client, f'Договор {c.number}: {c.get_status_display().lower()} → '
                            f'{Contract.Status(d["status"]).label.lower()}', request.user)
        c.status = d['status']
    if 'comment' in d:
        c.comment = str(d['comment']).strip()
    c.save()
    audit(request, 'contract.update', c, status=c.status)
    return Response(contract_json(contracts_qs().get(pk=c.pk)))


@api_view(['POST'])
def contract_payments(request, pk):
    """Платёж или возврат. Повторный запрос с тем же external_id возвращает уже
    записанный платёж и ничего не добавляет: так платёжный сервис может слать
    уведомление сколько угодно раз."""
    require_manager(request, 'clients', write=False)
    require_manager(request, 'finance')
    d = request.data
    ext = str(d.get('external_id') or '').strip() or None
    with transaction.atomic():
        c = Contract.objects.select_for_update().get(pk=get_object_or_404(Contract, pk=pk).pk)
        if ext:
            dup = Payment.objects.filter(external_id=ext).first()
            if dup:
                if dup.contract_id != c.id:
                    raise ValidationError({'external_id': 'Операция с этим номером уже записана по другому договору'})
                return Response({'duplicate': True, 'payment': payment_json(dup),
                                 'contract': contract_json(contracts_qs().get(pk=c.pk))})
        kind = d.get('kind') or Payment.Kind.PAYMENT
        method = d.get('method') or Payment.Method.CARD
        if kind not in Payment.Kind.values:
            raise ValidationError({'kind': 'Неизвестный вид'})
        if method not in Payment.Method.values:
            raise ValidationError({'method': 'Неизвестный способ оплаты'})
        if c.status == Contract.Status.DRAFT:
            raise ValidationError({'detail': 'Договор ещё черновик: сначала переведите его в «Действует»'})
        amount = parse_money(d, 'amount')
        m = contract_money(c)
        paid = Decimal(str(m['paid']))
        if kind == Payment.Kind.PAYMENT and amount > c.total - paid:
            raise ValidationError({'amount': f'Больше остатка по договору ({money(c.total - paid):.2f} ₽)'})
        if kind == Payment.Kind.REFUND and amount > paid:
            raise ValidationError({'amount': f'Вернуть можно не больше оплаченного ({money(paid):.2f} ₽)'})
        if kind == Payment.Kind.REFUND and not str(d.get('comment') or '').strip():
            raise ValidationError({'comment': 'Укажите причину возврата'})
        p = Payment.objects.create(contract=c, kind=kind, amount=amount, method=method,
                                   paid_at=parse_day(d, 'paid_at', timezone.localdate()), external_id=ext,
                                   comment=field(d, 'comment', required=False), created_by=request.user)
    verb = 'Оплата' if kind == Payment.Kind.PAYMENT else 'Возврат'
    event(c.client, f'{verb} {rub(amount)} по договору {c.number}, {p.get_method_display().lower()}', request.user)
    audit(request, f'payment.{kind}', p, contract=c.id, amount=str(amount))
    if kind == Payment.Kind.PAYMENT:
        notify_hooks.paid(p, rub(amount))
    return Response({'duplicate': False, 'payment': payment_json(p),
                     'contract': contract_json(contracts_qs().get(pk=c.pk))}, status=201)


@api_view(['POST'])
def contract_enroll(request, pk):
    """Зачислить по договору. Без оплаты — только с подтверждением сотрудника (force),
    как требует п. 14 ТЗ для программ с ручной проверкой."""
    require_manager(request, 'clients', write=False)
    require_manager(request, 'enroll')
    c = get_object_or_404(contracts_qs(), pk=pk)
    cl = c.client
    if c.enrollment_id:
        raise ValidationError({'detail': 'По этому договору ученик уже зачислен'})
    if c.status != Contract.Status.ACTIVE:
        raise ValidationError({'detail': 'Зачислить можно только по действующему договору'})
    if not cl.user_id:
        raise ValidationError({'detail': 'Сначала создайте клиенту учётную запись ученика'})
    if c.total > 0 and contract_money(c)['paid'] <= 0 and not request.data.get('force'):
        raise ValidationError({'detail': 'По договору нет оплаты. Зачисление без оплаты нужно подтвердить.',
                               'need_confirm': True})
    d = request.data
    teacher = get_object_or_404(User, pk=d['teacher'], role=R.TEACHER) if d.get('teacher') else None
    group = get_object_or_404(StudyGroup, pk=d['group']) if d.get('group') else None
    check_course_assignment(c.course, teacher, group)
    days = int(d.get('days') or 0)
    try:
        with transaction.atomic():
            e = Enrollment.objects.create(student=cl.user, course=c.course, teacher=teacher, group=group,
                                          created_by=request.user, course_version=c.course.version,
                                          access_until=timezone.now() + timedelta(days=days) if days else None)
            c.enrollment = e
            c.save(update_fields=['enrollment'])
    except IntegrityError:
        raise ValidationError({'detail': 'Ученик уже зачислен на этот курс'})
    advance_status(cl, Client.Status.STUDYING)
    event(cl, f'Зачислен на «{c.course.title}»' + (' без оплаты, по решению сотрудника' if c.total > 0 and contract_money(c)['paid'] <= 0 else ''),
          request.user)
    audit(request, 'contract.enroll', c, enrollment=e.id, forced=bool(d.get('force')))
    notify_hooks.course_opened(e)
    return Response(contract_json(contracts_qs().get(pk=c.pk)), status=201)


# ---------- финансы: журнал, сводка, выгрузка ----------

def payments_filtered(p):
    qs = Payment.objects.select_related('contract__client', 'contract__course', 'contract__organization', 'created_by')
    if p.get('from'):
        qs = qs.filter(paid_at__gte=parse_day(p, 'from'))
    if p.get('to'):
        qs = qs.filter(paid_at__lte=parse_day(p, 'to'))
    if p.get('kind'):
        qs = qs.filter(kind=p['kind'])
    if p.get('method'):
        qs = qs.filter(method=p['method'])
    return qs


@api_view(['GET'])
def payments(request):
    require_manager(request, 'finance')
    rows = [payment_json(p) for p in payments_filtered(request.query_params)[:500]]
    income = sum(r['amount'] for r in rows if r['kind'] == 'payment')
    refunds = sum(r['amount'] for r in rows if r['kind'] == 'refund')
    return Response({'rows': rows, 'income': round(income, 2), 'refunds': round(refunds, 2),
                     'net': round(income - refunds, 2)})


@api_view(['GET'])
def summary(request):
    """Сводка для вкладки «Оплаты»: деньги за месяц, долги, ожидаемые платежи, продажи по курсам."""
    require_manager(request, 'finance')
    today = timezone.localdate()
    month_start = today.replace(day=1)
    month = Payment.objects.filter(paid_at__gte=month_start, paid_at__lte=today)
    income = sum((p.amount for p in month if p.kind == Payment.Kind.PAYMENT), ZERO)
    refunds = sum((p.amount for p in month if p.kind == Payment.Kind.REFUND), ZERO)
    debtors, expected, by_course = [], 0.0, {}
    for c in contracts_qs():
        m = contract_money(c, today)
        if c.status != Contract.Status.TERMINATED:
            row = by_course.setdefault(c.course_id, {'course': c.course.title, 'contracts': 0, 'total': 0.0,
                                                     'paid': 0.0, 'debt': 0.0})
            row['contracts'] += 1
            row['total'] += money(c.total)
            row['paid'] += m['paid']
            row['debt'] += m['debt']
        if m['debt'] > 0:
            debtors.append({'client': {'id': c.client_id, 'name': c.client.full_name, 'phone': c.client.phone},
                            'contract': {'id': c.id, 'number': c.number, 'course': c.course.title},
                            'payer': c.organization.name if c.organization_id else 'сам клиент',
                            'debt': m['debt'], 'overdue_since': m['overdue_since']})
        for s in m['schedule']:
            if not s['paid'] and today <= date.fromisoformat(s['due_date']) <= today + timedelta(days=30) \
                    and c.status == Contract.Status.ACTIVE:
                expected += s['amount']
    debtors.sort(key=lambda x: x['overdue_since'] or '')
    status_counts = {s: Client.objects.filter(status=s).count() for s in Client.Status.values}
    return Response({'month': {'from': month_start.isoformat(), 'income': money(income), 'refunds': money(refunds),
                               'net': money(income - refunds)},
                     'debt_total': round(sum(x['debt'] for x in debtors), 2), 'debtors': debtors,
                     'expected_30d': round(expected, 2),
                     'by_course': sorted(by_course.values(), key=lambda x: -x['total']),
                     'clients_by_status': [{'status': s, 'label': Client.Status(s).label, 'count': n}
                                           for s, n in status_counts.items()]})


@api_view(['GET'])
def export(request):
    """Данные для выгрузки в CSV. Клиентскую базу выгружает только суперадминистратор (п. 3 ТЗ),
    журнал платежей — администрация. Каждая выгрузка пишется в журнал действий."""
    require_manager(request, 'finance' if request.query_params.get('kind') == 'payments' else None)
    kind = request.query_params.get('kind')
    if kind == 'clients':
        if request.user.role != R.SUPERADMIN:
            raise PermissionDenied('Клиентскую базу выгружает только суперадминистратор')
        cols = ['ФИО', 'Телефон', 'E-mail', 'Статус', 'Источник', 'Организация', 'Договоров', 'К оплате', 'Оплачено',
                'Долг', 'Создан']
        rows = [[r['full_name'], r['phone'], r['email'], r['status_label'], r['source_label'],
                 r['organization']['name'] if r['organization'] else '', r['contracts'], r['total'], r['paid'], r['debt'],
                 (r['created_at'] or '')[:10]]
                for r in (client_short(cl) for cl in Client.objects.select_related('organization', 'manager')
                          .prefetch_related('contracts__course', 'contracts__schedule', 'contracts__payments'))]
    elif kind == 'payments':
        cols = ['Дата', 'Вид', 'Сумма', 'Способ', 'Клиент', 'Плательщик', 'Договор', 'Курс', 'Номер операции',
                'Комментарий']
        rows = [[r['paid_at'], r['kind_label'], r['amount'], r['method_label'], r['client']['name'], r['payer'],
                 r['contract']['number'], r['contract']['course'], r['external_id'] or '', r['comment']]
                for r in (payment_json(p) for p in payments_filtered(request.query_params))]
    else:
        raise ValidationError({'kind': 'clients или payments'})
    audit(request, f'export.{kind}', None, rows=len(rows))
    return Response({'filename': f'{kind}-{timezone.localdate().isoformat()}.csv', 'columns': cols, 'rows': rows})


# ---------- ученик: раздел «Оплата» ----------

def family_terms(data, financing):
    if financing in ('credit', 'split'):
        data.update(debt=0, overdue_since=None, next_payment=None, schedule=[], financing=financing)
        if data['remaining'] > 0:
            data['payment_status_label'] = 'Ожидается перевод партнёра'
    return data


@api_view(['GET'])
def student_payments(request):
    require_roles(request, R.STUDENT)
    cl = Client.objects.filter(user=request.user).first()
    if not cl:
        return Response({'contracts': []})
    out = []
    for c in contracts_qs().filter(client=cl).exclude(status=Contract.Status.DRAFT):
        data = family_terms(contract_json(c), c.financing)
        # Ученику не нужны служебные поля сотрудников
        data.pop('comment', None)
        for p in data['payments']:
            p.pop('created_by', None)
            p.pop('external_id', None)
        out.append(data)
    return Response({'contracts': out})


@api_view(['POST'])
@transaction.atomic
def client_guardians(request, pk):
    require_manager(request)
    child = get_object_or_404(Client.objects.select_for_update(), pk=pk)
    action = request.data.get('action')
    parent = get_object_or_404(User, pk=request.data.get('parent'), role=R.PARENT)
    if action == 'link':
        if client_age_group(child) != Client.AgeGroup.CHILD or not parent.is_active:
            raise ValidationError({'detail': 'Выберите карточку ребёнка и активного родителя'})
        child.guardians.add(parent)
    elif action == 'unlink':
        child.guardians.remove(parent)
    else:
        raise ValidationError({'action': 'Неизвестное действие'})
    audit(request, 'guardian.' + action, child, parent=parent.pk)
    return Response({'ok': True})


@never_cache
@api_view(['GET'])
def parent_children(request):
    require_roles(request, R.PARENT)
    children = request.user.crm_children.order_by('last_name', 'first_name', 'pk')
    return Response([{'id': child.pk, 'name': child.full_name} for child in children
                     if client_age_group(child) == Client.AgeGroup.CHILD])


@never_cache
@api_view(['GET'])
def parent_child(request, pk):
    require_roles(request, R.PARENT)
    child = get_object_or_404(request.user.crm_children.select_related('user'), pk=pk)
    if client_age_group(child) != Client.AgeGroup.CHILD:
        raise Http404
    overview = (build_student_overview(child.user, upcoming_limit=None) if child.user_id else
                {'courses': [], 'upcoming': [], 'submissions': []})
    courses = [{'title': e['course']['title'], 'progress': e['progress']} for e in overview['courses']]
    assignments = [{'title': a['assignment']['title'], 'description': a['assignment']['description'],
                    'course': a['course'], 'due': a['due'],
                    'status': a['status_label'], 'score': None} for a in overview['upcoming']]
    pending = {a['assignment']['id'] for a in overview['upcoming']}
    for s in overview['submissions']:
        if s['assignment']['id'] not in pending:
            assignments.append({'title': s['assignment']['title'], 'description': s['assignment']['description'],
                                'course': s['course']['title'], 'due': None, 'status': s['status_label'], 'score': s['score']})
    contracts = []
    for c in contracts_qs().filter(client=child).exclude(status=Contract.Status.DRAFT):
        amounts = family_terms(contract_money(c), c.financing)
        contracts.append({'financing': c.financing, 'number': c.number, 'course': c.course.title, 'total': money(c.total),
                          'paid': amounts['paid'], 'debt': amounts['debt'], 'remaining': amounts['remaining'],
                          'schedule': amounts['schedule'], 'payments': [
                              {'date': p.paid_at.isoformat(), 'amount': money(p.amount), 'kind': p.get_kind_display()}
                              for p in c.payments.all()]})
    return Response({'courses': courses, 'assignments': assignments, 'contracts': contracts,
                     'quiz_results': parent_results(child.user_id)})
