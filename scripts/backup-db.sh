#!/usr/bin/env bash
# Logical PostgreSQL backup for AM-Enterprise DMS.
#
# Usage:
#   DATABASE_URL="postgresql://..." ./scripts/backup-db.sh
#
# Optional environment variables:
#   BACKUP_DIR            Directory where .sql.gz files are written (default: ./backups)
#   BACKUP_RETENTION_DAYS Number of days to keep older backups (default: 14)
#   DATABASE_URL_UNPOOLED Preferred direct Postgres URL if set (recommended on Neon)

set -euo pipefail

DB_URL="${DATABASE_URL_UNPOOLED:-${DATABASE_URL:-}}"

if [[ -z "${DB_URL}" ]]; then
  echo "ERROR: DATABASE_URL (or DATABASE_URL_UNPOOLED) must be set." >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "ERROR: pg_dump is not installed or not in PATH." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +"%Y%m%dT%H%M%SZ")"
OUT_FILE="${BACKUP_DIR}/dms-${TIMESTAMP}.sql.gz"
TMP_FILE="${OUT_FILE}.tmp"

mkdir -p "${BACKUP_DIR}"
umask 077

echo "Starting logical backup -> ${OUT_FILE}"

pg_dump \
  --no-owner \
  --no-privileges \
  --format=plain \
  "${DB_URL}" | gzip -9 > "${TMP_FILE}"

mv "${TMP_FILE}" "${OUT_FILE}"

SIZE="$(du -h "${OUT_FILE}" | cut -f1)"
echo "Backup complete: ${OUT_FILE} (${SIZE})"

if [[ "${RETENTION_DAYS}" =~ ^[0-9]+$ ]] && [[ "${RETENTION_DAYS}" -gt 0 ]]; then
  REMOVED="$(find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'dms-*.sql.gz' -mtime +"${RETENTION_DAYS}" -print -delete | wc -l | tr -d ' ')"
  echo "Retention (${RETENTION_DAYS}d): removed ${REMOVED} expired backup(s)."
fi
