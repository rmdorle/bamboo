#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# restore-db.sh — restore the Bamboo database from a gzipped pg_dump file
#
# Usage:
#   ./scripts/restore-db.sh backups/bamboo_20260101_020000.sql.gz
#
# WARNING: This overwrites ALL data in the current database.
#          Always run backup-db.sh first if you have data you want to keep.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

BACKUP_FILE="${1:-}"

if [ -z "$BACKUP_FILE" ]; then
  echo "Usage: $0 <path-to-backup.sql.gz>"
  echo ""
  echo "Available backups:"
  ls -lh "$REPO_ROOT/backups/"*.sql.gz 2>/dev/null || echo "  (none found in $REPO_ROOT/backups/)"
  exit 1
fi

if [ ! -f "$BACKUP_FILE" ]; then
  echo "Error: backup file not found: $BACKUP_FILE"
  exit 1
fi

# Load .env if it exists
if [ -f "$REPO_ROOT/.env" ]; then
  # shellcheck disable=SC1091
  set -a; source "$REPO_ROOT/.env"; set +a
fi

POSTGRES_USER="${POSTGRES_USER:-bamboo}"
POSTGRES_DB="${POSTGRES_DB:-bamboo}"

echo ""
echo "  ⚠️  WARNING: This will OVERWRITE all data in database '$POSTGRES_DB'."
echo "  Backup file: $BACKUP_FILE"
echo ""
read -rp "  Type YES to continue: " CONFIRM

if [ "$CONFIRM" != "YES" ]; then
  echo "Aborted."
  exit 0
fi

echo "[$(date -Iseconds)] Restoring from $BACKUP_FILE ..."

gunzip -c "$BACKUP_FILE" \
  | docker compose -f "$REPO_ROOT/docker-compose.yml" exec -T db \
      psql -U "$POSTGRES_USER" "$POSTGRES_DB"

echo "[$(date -Iseconds)] Restore complete."
echo ""
echo "Run migrations to ensure schema is up to date:"
echo "  docker compose exec api npx prisma migrate deploy"
