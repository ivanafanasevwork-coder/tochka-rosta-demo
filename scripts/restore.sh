#!/bin/sh
# Восстановление из копии:
#   ./scripts/restore.sh backups/tochka_2026-12-03_0300.tar.enc
# ВНИМАНИЕ: текущая база и файлы будут заменены данными из копии.
set -eu
. ./.env
FILE="$1"
WORK=$(mktemp -d)

openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$FILE" | tar -C "$WORK" -xf -
docker compose exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists < "$WORK/db.dump"
docker compose exec -T web sh -c 'find /app/media -mindepth 1 -delete && tar -C /app -xzf -' < "$WORK/media.tgz"

rm -f -- "$WORK/db.dump" "$WORK/media.tgz"
rmdir -- "$WORK"
echo "Восстановлено из $FILE"
