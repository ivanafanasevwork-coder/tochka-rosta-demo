from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from . import models as m


@admin.register(m.User)
class PlatformUserAdmin(UserAdmin):
    list_display = ('username', 'last_name', 'first_name', 'role', 'is_active', 'last_login')
    list_filter = ('role', 'is_active')
    fieldsets = UserAdmin.fieldsets + (('Платформа', {'fields': ('role', 'middle_name', 'phone', 'birth_date', 'can_view_finance')}),)


@admin.register(m.AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ('created_at', 'actor', 'action', 'object_type', 'object_id')
    list_filter = ('action',)

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


for model in (m.StudyGroup, m.Course, m.Module, m.Lesson, m.Assignment,
              m.Enrollment, m.LessonProgress, m.Submission, m.SubmissionVersion, m.Review):
    admin.site.register(model)
