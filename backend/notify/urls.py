from django.urls import path

from . import views

urlpatterns = [
    path('control/settings', views.control_settings),
    path('control/risks', views.control_risks),
    path('control/run', views.control_run),
    path('notify/templates', views.templates),
    path('notify/templates/<str:event>', views.template_detail),
    path('notify/log', views.delivery_log),
    path('notifications', views.my_notifications),
]
