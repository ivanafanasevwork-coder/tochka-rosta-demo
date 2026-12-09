import re

from django.conf import settings
from django.contrib import admin
from django.http import HttpResponse
from django.urls import include, path
from django.views.decorators.http import require_GET


def versioned(match):
    """Добавляет к /static/файлу метку изменения, чтобы браузер не показывал старую версию из кэша."""
    file = settings.FRONTEND_DIR / 'assets' / match.group(1)
    stamp = int(file.stat().st_mtime) if file.exists() else 0
    return f'"/static/{match.group(1)}?v={stamp}"' if stamp else match.group(0)


def page(name):
    """Страница интерфейса отдаётся как обычный файл, без шаблонизатора."""
    @require_GET
    def view(request):
        html = (settings.FRONTEND_DIR / name).read_text(encoding='utf-8')
        html = re.sub(r'"/static/([\w.-]+\.(?:js|css))"', versioned, html)
        resp = HttpResponse(html, content_type='text/html; charset=utf-8')
        resp['Cache-Control'] = 'no-cache'
        return resp
    return view


urlpatterns = [
    path('', page('index.html')),
    path('parent/', page('parent.html')),
    path('student/', page('student.html')),
    path('teacher/', page('teacher.html')),
    path('messenger/', page('messenger.html')),
    path('profile/', page('profile.html')),
    path('manage/', page('manage.html')),
    path('api/', include('lms.urls')),
    path('api/', include('crm.urls')),
    path('api/', include('notify.urls')),
    # Технический интерфейс Django — только для суперпользователя
    path('backoffice/', admin.site.urls),
]
