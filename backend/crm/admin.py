from django.contrib import admin

from . import models as m


class ScheduleInline(admin.TabularInline):
    model = m.ScheduleItem
    extra = 0


@admin.register(m.Contract)
class ContractAdmin(admin.ModelAdmin):
    list_display = ('number', 'client', 'course', 'total', 'status', 'signed_at')
    list_filter = ('status',)
    inlines = [ScheduleInline]


@admin.register(m.Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ('paid_at', 'kind', 'amount', 'method', 'contract', 'external_id')
    list_filter = ('kind', 'method')

    # Платежи не правятся задним числом: ошибку исправляют возвратом
    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(m.Client)
class ClientAdmin(admin.ModelAdmin):
    list_display = ('last_name', 'first_name', 'phone', 'status', 'source', 'created_at')
    list_filter = ('status', 'source')
    search_fields = ('last_name', 'first_name', 'phone', 'email')


for model in (m.Organization, m.PromoCode, m.ClientEvent):
    admin.site.register(model)
