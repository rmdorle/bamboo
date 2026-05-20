#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# backup-db.sh — dump the Bamboo PostgreSQL database to a gzipped file
#
# Usage:
#   ./scripts/backup-db.sh
#
# Cron example (daily at 02:00, keeping logs):
#   0 2 * * * /opt/bamboo/scripts/backup-db.sh >> /var/log/bamboo-backup.log 2>&1
#
# S3 / DigitalOcean Spaces upload:
#   Uncomment the block at the bottom and set BACKUP_BUCKET to your bucket name.
#   Requires: aws CLI configured, or `s3cmd` for DO Spaces.
#
# Retention: old backups are NOT automatically deleted. Add a cron to purge:
#   find /opt/bamboo/backups -name "*.sql.gz" -mtime +30 -delete
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_DIR="$REPO_ROOT/backups"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
BACKUP_FILE="$BACKUP_DIR/bamboo_${TIMESTAMP}.sql.gz"

# Load .env if it exists (for POSTGRES_USER, POSTGRES_DB)
if [ -f "$REPO_ROOT/.env" ]; then
  # shellcheck disable=SC1091
  set -a; source "$REPO_ROOT/.env"; set +a
fi

POSTGRES_USER="${POSTGRES_USER:-bamboo}"
POSTGRES_DB="${POSTGRES_DB:-bamboo}"

echo "[$(date -Iseconds)] Starting backup → $BACKUP_FILE"

mkdir -p "$BACKUP_DIR"

docker compose -f "$REPO_ROOT/docker-compose.yml" exec -T db \
  pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" \
  | gzip > "$BACKUP_FILE"

SIZE="$(du -sh "$BACKUP_FILE" | cut -f1)"
echo "[$(date -Iseconds)] Backup complete. Size: $SIZE → $BACKUP_FILE"

# ── S3 / DigitalOcean Spaces upload (uncomment to enable) ────────────────────
# BACKUP_BUCKET="${BACKUP_BUCKET:-your-bucket-name}"
# BACKUP_PREFIX="postgres"
#
# AWS / Spaces via aws CLI:
# aws s3 cp "$BACKUP_FILE" "s3://${BACKUP_BUCKET}/${BACKUP_PREFIX}/$(basename "$BACKUP_FILE")"
#
# DigitalOcean Spaces via s3cmd:
# s3cmd put "$BACKUP_FILE" "s3://${BACKUP_BUCKET}/${BACKUP_PREFIX}/$(basename "$BACKUP_FILE")"
#
# echo "[$(date -Iseconds)] Uploaded to s3://${BACKUP_BUCKET}/${BACKUP_PREFIX}/"
# ─────────────────────────────────────────────────────────────────────────────
