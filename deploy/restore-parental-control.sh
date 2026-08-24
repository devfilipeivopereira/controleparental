#!/bin/sh
set -eu

if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
  echo "Uso: $0 /caminho/parental_control-AAAAMMDD-HHMMSS.dump" >&2
  exit 2
fi
DB_CONTAINER="$(docker ps --filter name=supabase_supabase_db --format '{{.ID}}' | head -n 1)"
test -n "$DB_CONTAINER"
echo "A restauração substitui o schema parental_control. Confirme executando com RESTORE_CONFIRM=sim." >&2
test "${RESTORE_CONFIRM:-}" = "sim"
docker exec -i "$DB_CONTAINER" pg_restore -U postgres -d postgres \
  --clean --if-exists --no-owner --no-acl < "$1"
