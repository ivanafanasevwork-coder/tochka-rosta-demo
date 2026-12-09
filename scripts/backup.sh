#!/bin/sh
# Ежедневная резервная копия: база и файлы учеников, зашифровано AES-256.
# Запуск из корня репозитория на сервере, например из cron:
#   0 3 * * * cd /srv/tochka && ./scripts/backup.sh
# Копию нужно дополнительно отправлять во внешнее хранилище (другой сервер или S3).
set -eu
. ./.env
STAMP=$(date +%Y-%m-%d_%H%M)
WORK=$(mktemp -d)
mkdir -p backups

docker compose exec -T db pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$WORK/db.dump"
docker compose exec -T web tar -C /app -czf - media > "$WORK/media.tgz"
tar -C "$WORK" -cf - db.dump media.tgz \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "backups/tochka_$STAMP.tar.enc"

rm -f -- "$WORK/db.dump" "$WORK/media.tgz"
rmdir -- "$WORK"
# Оставляем 14 последних копий
ls -1t backups/tochka_*.tar.enc | tail -n +15 | while read -r old; do rm -f -- "$old"; done
echo "OK backups/tochka_$STAMP.tar.enc"
