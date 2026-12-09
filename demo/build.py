"""Собирает статическую демо-версию для GitHub Pages в папку demo/site.

    python3 demo/build.py

Берёт настоящий интерфейс из frontend/ без изменений логики, а запросы к API
перехватывает demo-api.js (имитация сервера в браузере на демо-данных).
"""
import hashlib
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONT = ROOT / 'frontend'
DEMO = ROOT / 'demo'
OUT = DEMO / 'site'

PAGES = {'index.html': '', 'student.html': 'student/', 'teacher.html': 'teacher/',
         'messenger.html': 'messenger/', 'profile.html': 'profile/', 'manage.html': 'manage/', 'parent.html': 'parent/'}

ACCOUNTS = [('admin', 'администратор'), ('viktor', 'преподаватель'), ('oleg', 'ученик (преподаватель Дмитрий)'),
            ('ivan', 'ученик (преподаватель Виктор)'),
            ('anna', 'ученица с просроченным платежом'), ('owner', 'владелец'), ('family.demo.child', 'ученица курса «Основы рисунка»'), ('parent', 'родитель ученицы')]


def login_hint():
    rows = ''.join(f'<button type="button" data-login="{u}"><b>{u}</b> — {r}</button>' for u, r in ACCOUNTS)
    return f'''
    <details class="demo-accounts">
      <summary>Демо-аккаунты</summary>
      <p>Общий пароль <code>tochka-demo-2026</code>. Нажмите, чтобы подставить:</p>
      {rows}
    </details>
    <script>
      document.querySelectorAll('[data-login]').forEach(b => b.onclick = () => {{
        document.getElementById('login').value = b.dataset.login;
        document.getElementById('password').value = 'tochka-demo-2026';
      }});
    </script>'''


def build():
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / 'static').mkdir(parents=True)

    for f in (FRONT / 'assets').iterdir():
        if f.is_file():
            shutil.copy2(f, OUT / 'static' / f.name)
    shutil.copy2(DEMO / 'demo-api.js', OUT / 'static' / 'demo-api.js')
    shutil.copy2(DEMO / 'demo.css', OUT / 'static' / 'demo.css')

    # Адреса кабинетов считаются от адреса сайта: на GitHub Pages он не в корне домена
    api = (OUT / 'static' / 'api.js').read_text(encoding='utf-8')
    api = re.sub(r"'/(manage|teacher|student|parent)/'", r"BASE + '\1/'", api)
    api = api.replace("fetch('/api/' + path", "fetch(BASE + 'api/' + path")
    api = api.replace("location.href = '/'", 'location.href = BASE').replace("|| '/'", '|| BASE')
    assert "'/" not in api.split('HOME')[1].split('\n')[0], 'не все адреса заменены'
    (OUT / 'static' / 'api.js').write_text(api, encoding='utf-8')

    # Pages caches assets independently of HTML. A changed palette must use a new URL.
    asset_versions = {
        name: hashlib.sha256((OUT / 'static' / name).read_bytes()).hexdigest()[:12]
        for name in ('style.css', 'manage.css', 'crm-classic.css', 'space-switch.js', 'studio-chat.css', 'course-studio.js', 'staff-chat.js', 'chat-tools.js', 'staff-hub.js', 'staff-page.js', 'staff-hub.css', 'messenger.css', 'glass.css', 'client.css', 'client.js', 'appearance.css', 'appearance.js', 'workspace.js', 'employees.js', 'demo.css', 'theme.js', 'guide.js', 'tour.js', 'cabinet-tour.js', 'crm-tour.js', 'manage.js', 'student.js', 'teacher.js', 'quizzes.js', 'crm.js', 'demo-api.js', 'parent.js', 'api.js')
    }

    for src, folder in PAGES.items():
        prefix = '../' if folder else ''
        html = (FRONT / src).read_text(encoding='utf-8')
        html = html.replace('"/static/', f'"{prefix}static/')
        html = html.replace(f'<script src="{prefix}static/api.js"></script>',
                            f'<script src="{prefix}static/demo-api.js"></script>\n  '
                            f'<script src="{prefix}static/api.js"></script>')
        html = html.replace('</head>', f'  <link rel="stylesheet" href="{prefix}static/demo.css">\n</head>')
        html = html.replace('<title>', '<title>Демо · ')
        if src == 'index.html':
            html = html.replace('<div class="error" id="error"></div>',
                                '<div class="error" id="error"></div>' + login_hint())
        for name, version in asset_versions.items():
            asset = f'{prefix}static/{name}'
            html = html.replace(f'"{asset}"', f'"{asset}?v={version}"')
        assert 'demo-api.js' in html, src
        out = OUT / folder / 'index.html'
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding='utf-8')

    (OUT / '.nojekyll').write_text('', encoding='utf-8')
    shutil.copy2(DEMO / 'README.md', OUT / 'README.md')
    print('Готово:', OUT)


if __name__ == '__main__':
    build()
