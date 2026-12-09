"""Настраиваемые права сотрудников CRM. Остальные роли сохраняют свои кабинеты."""
from django.contrib.auth.validators import UnicodeUsernameValidator
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError


from .models import StaffRole


SECTIONS = ('clients', 'finance', 'courses', 'groups', 'enroll', 'audit', 'control', 'notify')


def clean_grants(value):
    if not isinstance(value, dict) or not value:
        raise ValidationError('Выберите хотя бы один раздел.')
    for section, level in value.items():
        if section not in SECTIONS or level not in ('read', 'edit') or (section == 'audit' and level != 'read'):
            raise ValidationError('Неизвестный раздел или уровень доступа.')
    return value


class EmployeeFields(serializers.Serializer):
    username = serializers.CharField(max_length=150, validators=[UnicodeUsernameValidator()])
    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150, allow_blank=True, required=False)
    password = serializers.CharField(max_length=128, trim_whitespace=False, write_only=True)
    job_title = serializers.CharField(max_length=120, allow_blank=True, required=False)
    staff_role_id = serializers.PrimaryKeyRelatedField(source='staff_role', queryset=StaffRole.objects.all(), required=False, allow_null=True)
    crm_access = serializers.JSONField(required=False)
    is_active = serializers.BooleanField(default=True)
    email = serializers.EmailField(allow_blank=True, required=False)
    phone = serializers.CharField(max_length=30, allow_blank=True, required=False)

    def validate(self, data):
        current = self.instance
        role = data.get('staff_role', current.staff_role if current and current.staff_role_id else None)
        if role and 'crm_access' in data:
            raise ValidationError({'crm_access': 'Права назначенной роли изменяются в разделе «Роли доступа».'})
        if not role and 'crm_access' not in data and (not current or current.staff_role_id):
            raise ValidationError({'crm_access': 'Выберите роль или задайте индивидуальные права.'})
        return data

    def validate_crm_access(self, value):
        return clean_grants(value)


class StaffRoleFields(serializers.ModelSerializer):
    class Meta:
        model = StaffRole
        fields = ('id', 'name', 'crm_access')

    def validate_crm_access(self, value):
        return clean_grants(value)


def require_manager(request, section=None, *, write=None):
    user = request.user
    if user.is_manager:
        return
    if user.role == user.Role.EMPLOYEE and section in SECTIONS:
        level = user.effective_crm_access.get(section)
        if write is None:
            write = request.method not in ('GET', 'HEAD', 'OPTIONS')
        if level == 'edit' or (level == 'read' and not write):
            return
    raise PermissionDenied('Недостаточно прав')
