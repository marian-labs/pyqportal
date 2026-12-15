#!/usr/bin/env bash
set -euo pipefail


SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(dirname "$SCRIPT_DIR")"
ENV_FILE="${APP_DIR}/.env"
BACKUP_DIR="${BACKUP_DIR:-${APP_DIR}/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
DB_CONTAINER="${DB_CONTAINER:-pyq_postgres_db}"
WEB_CONTAINER="${WEB_CONTAINER:-pyq_hostinger_app}"

if [ -f "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    source "$ENV_FILE"
    set +a
fi

: "${POSTGRES_USER:?POSTGRES_USER must be set in .env}"
: "${POSTGRES_DB:?POSTGRES_DB must be set in .env}"

mkdir -p "$BACKUP_DIR"

# Prevent concurrent/duplicate runs
LOCK_FILE="${BACKUP_DIR}/.backup.lock"
exec 200>"$LOCK_FILE"
if ! flock -n 200; then
    echo "[$(date -u +%FT%TZ)] Another backup is already running; skipping."
    exit 0
fi

TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"

# ------------------------------------------------------------------
# 1. PostgreSQL Backup (deduplicated by pg_dump SHA-256)
#    Note: Use plain SQL or deterministic dump hash? pg_dump custom format
#    contains a header timestamp, so hash the schema+data stream (plain SQL)
#    for exact change detection, or hash sorted table row counts + max IDs.
# ------------------------------------------------------------------
DB_STATE_FILE="${BACKUP_DIR}/.latest_db.sha256"
DB_BACKUP_FILE="${BACKUP_DIR}/db_${TIMESTAMP}.dump"
DB_TMP_FILE="${DB_BACKUP_FILE}.tmp"

DB_HASH="$(docker exec "$DB_CONTAINER" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges | sha256sum | awk '{print $1}')"
LAST_DB_HASH=""
LAST_DB_FILE=""
if [ -f "$DB_STATE_FILE" ]; then
    LAST_DB_HASH="$(awk '{print $1}' "$DB_STATE_FILE" || true)"
    LAST_DB_FILE="$(awk '{print $2}' "$DB_STATE_FILE" || true)"
fi

if [ -n "$LAST_DB_HASH" ] && [ "$DB_HASH" = "$LAST_DB_HASH" ] && [ -n "$LAST_DB_FILE" ] && [ -f "$LAST_DB_FILE" ]; then
    echo "[$(date -u +%FT%TZ)] Database unchanged (sha256=${DB_HASH:0:12}); skipping duplicate DB backup."
else
    echo "[$(date -u +%FT%TZ)] Database changed; creating backup -> ${DB_BACKUP_FILE}"
    docker exec "$DB_CONTAINER" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=9 > "$DB_TMP_FILE"

    if [ ! -s "$DB_TMP_FILE" ]; then
        echo "[ERROR] Database backup file is empty!" >&2
        rm -f "$DB_TMP_FILE"
        exit 1
    fi
    docker exec -i "$DB_CONTAINER" pg_restore --list < "$DB_TMP_FILE" > /dev/null
    mv "$DB_TMP_FILE" "$DB_BACKUP_FILE"
    printf '%s %s\n' "$DB_HASH" "$DB_BACKUP_FILE" > "$DB_STATE_FILE"
    echo "[$(date -u +%FT%TZ)] Verified PostgreSQL dump ($(wc -c < "$DB_BACKUP_FILE") bytes)"
fi

# ------------------------------------------------------------------
# 2. Storage Backup (deduplicated by deterministic file-tree SHA-256)
# ------------------------------------------------------------------
STORAGE_STATE_FILE="${BACKUP_DIR}/.latest_storage.sha256"
STORAGE_BACKUP_FILE="${BACKUP_DIR}/storage_${TIMESTAMP}.tar.gz"
STORAGE_TMP_FILE="${STORAGE_BACKUP_FILE}.tmp"

STORAGE_HASH="$(docker exec "$WEB_CONTAINER" sh -c 'find /app/storage -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum | sha256sum' | awk '{print $1}')"
LAST_STORAGE_HASH=""
LAST_STORAGE_FILE=""
if [ -f "$STORAGE_STATE_FILE" ]; then
    LAST_STORAGE_HASH="$(awk '{print $1}' "$STORAGE_STATE_FILE" || true)"
    LAST_STORAGE_FILE="$(awk '{print $2}' "$STORAGE_STATE_FILE" || true)"
fi

if [ -n "$LAST_STORAGE_HASH" ] && [ "$STORAGE_HASH" = "$LAST_STORAGE_HASH" ] && [ -n "$LAST_STORAGE_FILE" ] && [ -f "$LAST_STORAGE_FILE" ]; then
    echo "[$(date -u +%FT%TZ)] Storage unchanged (sha256=${STORAGE_HASH:0:12}); skipping duplicate storage backup."
else
    echo "[$(date -u +%FT%TZ)] Storage changed; creating archive -> ${STORAGE_BACKUP_FILE}"
    docker exec "$WEB_CONTAINER" tar -czf - -C /app storage > "$STORAGE_TMP_FILE"

    if [ ! -s "$STORAGE_TMP_FILE" ]; then
        echo "[ERROR] Storage backup archive is empty!" >&2
        rm -f "$STORAGE_TMP_FILE"
        exit 1
    fi
    tar -tzf "$STORAGE_TMP_FILE" > /dev/null
    mv "$STORAGE_TMP_FILE" "$STORAGE_BACKUP_FILE"
    printf '%s %s\n' "$STORAGE_HASH" "$STORAGE_BACKUP_FILE" > "$STORAGE_STATE_FILE"
    echo "[$(date -u +%FT%TZ)] Verified storage archive ($(wc -c < "$STORAGE_BACKUP_FILE") bytes)"
fi

# ------------------------------------------------------------------
# 3. Retention Pruning (always keeps the latest verified DB & storage file)
# ------------------------------------------------------------------
echo "[$(date -u +%FT%TZ)] Pruning backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -type f \( -name "db_*.dump" -o -name "storage_*.tar.gz" \) -mtime +"$RETENTION_DAYS" \
    ! -path "${DB_BACKUP_FILE}" ! -path "${STORAGE_BACKUP_FILE}" \
    ! -path "${LAST_DB_FILE:-/nonexistent}" ! -path "${LAST_STORAGE_FILE:-/nonexistent}" -delete

echo "[$(date -u +%FT%TZ)] Backup completed successfully."
