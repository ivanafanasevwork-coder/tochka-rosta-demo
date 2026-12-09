# Развёртывание на сервере

> ⚠️ Инструкция написана, но на реальном сервере ещё не проверялась. Это часть этапа 6.

## 1. Сервер
- Linux (Ubuntu 24.04), 4 ядра, 8 ГБ памяти, 100 ГБ диска или больше (зависит от объёма файлов учеников).
- Сервер в РФ: Timeweb Cloud, Selectel, Yandex Cloud и т.п.
- Нужны Docker и Docker Compose.
- Домен, например `learn.kursy-spb.com`, направить на IP сервера.

## 2. Запуск
```bash
git clone <репозиторий> /srv/tochka && cd /srv/tochka
cp .env.example .env
nano .env        # DJANGO_SECRET_KEY, домен, пароль БД, BACKUP_PASSPHRASE
docker compose up -d --build
docker compose exec web python manage.py createsuperuser   # аккаунт владельца (суперадминистратор)
```

## 3. HTTPS
Приложение слушает только `127.0.0.1:8000`. Снаружи его закрывает Caddy, который сам получает сертификат:
```
learn.kursy-spb.com {
    reverse_proxy 127.0.0.1:8000
    request_body { max_size 2GB }
}
```

## 4. Резервные копии
```bash
crontab -e
0 3 * * * cd /srv/tochka && ./scripts/backup.sh >> backups/backup.log 2>&1
```
Копии нужно отправлять во внешнее хранилище, иначе при потере сервера они пропадут вместе с ним. `BACKUP_PASSPHRASE` хранится у владельца отдельно от сервера.

Восстановление: `./scripts/restore.sh backups/tochka_ДАТА.tar.enc`.

## 4а. Напоминания отстающим и о платежах (пп. 12, 17)
Раз в день сервер проверяет учеников и рассылает напоминания по условиям из раздела CRM «Контроль обучения»:
```bash
0 9 * * * cd /srv/tochka && docker compose exec -T web python manage.py run_reminders >> backups/reminders.log 2>&1
```
Повторный запуск в тот же период не дублирует сообщения. Почта настраивается переменными `EMAIL_*`, SMS — `SMS_BACKEND=webhook` и `SMS_WEBHOOK_URL` (подходит любой сервис, принимающий JSON `{phone, text}`). Всё отправленное видно в CRM → «Уведомления» → «Журнал отправки».

## 5. Обновление
```bash
git pull && docker compose up -d --build
```
Миграции базы применяются автоматически при старте.
