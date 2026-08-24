#!/bin/sh
set -eu

BACKUP_DIR=/opt/backups/parental-control
DB_CONTAINER="$(docker ps --filter name=supabase_supabase_db --format '{{.ID}}' | head -n 1)"
if [ -z "$DB_CONTAINER" ]; then
  echo "Container PostgreSQL do Supabase não encontrado" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
TEMP_FILE="$BACKUP_DIR/parental_control-$STAMP.dump.tmp"
FINAL_FILE="$BACKUP_DIR/parental_control-$STAMP.dump"
docker exec "$DB_CONTAINER" pg_dump -U postgres -d postgres \
  --schema=parental_control --format=custom --no-owner --no-acl > "$TEMP_FILE"
mv "$TEMP_FILE" "$FINAL_FILE"
find "$BACKUP_DIR" -type f -name 'parental_control-*.dump' -mtime +7 -delete
echo "$FINAL_FILE"
