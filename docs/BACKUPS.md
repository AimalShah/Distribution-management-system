# Database Backups and Recovery

This document defines the backup, retention, and restore procedures for the AM-Enterprise DMS PostgreSQL database (hosted on Neon Serverless Postgres; see [ADR 0012](adr/0012-neon-serverless-postgres.md)).

## 1. Recovery Layers

Use two complementary layers so you can recover from both operator mistakes and account/provider incidents:

1. **Neon Point-in-Time Restore (PITR) & Branch Snapshots (primary fast recovery)**
   - Neon continuously retains WAL history according to your plan's restore window (24 hours on Free, up to 7–30 days on Launch/Scale).
   - You can branch or restore to any second within the restore window without touching production.
   - Always take a named Neon snapshot/branch immediately before running production schema migrations (`pnpm db:migrate:deploy`).
2. **Off-site Logical Dumps (`scripts/backup-db.sh`) (independent portable archive)**
   - Produces compressed plain-SQL dumps (`dms-YYYYMMDDTHHMMSSZ.sql.gz`) via `pg_dump`.
   - Stored outside Neon (for example, S3, Cloudflare R2, or encrypted operator storage) so backups survive provider or project deletion.

## 2. Running a Logical Backup

The backup script reads `DATABASE_URL_UNPOOLED` first (recommended on Neon to bypass PgBouncer pooling) and falls back to `DATABASE_URL`.

```sh
# One-off backup to ./backups with 14-day retention
DATABASE_URL_UNPOOLED="postgresql://..." ./scripts/backup-db.sh

# Custom destination and 30-day retention
BACKUP_DIR="/var/backups/dms" \
BACKUP_RETENTION_DAYS=30 \
DATABASE_URL_UNPOOLED="postgresql://..." \
  ./scripts/backup-db.sh
```

Requirements:
- `pg_dump` (PostgreSQL client tools, major version >= server version — PostgreSQL 16).
- `gzip`.

The script writes to a temporary file first and renames atomically on completion (`umask 077` so backup files are readable only by the owner), then prunes `dms-*.sql.gz` files older than `BACKUP_RETENTION_DAYS`.

### Scheduling (cron example)

Run nightly at 02:00 UTC from a trusted ops host or CI runner, then sync `${BACKUP_DIR}` to encrypted object storage:

```cron
0 2 * * * /bin/bash -lc 'set -a && source /etc/dms/backup.env && set +a && /opt/dms/scripts/backup-db.sh' >> /var/log/dms-backup.log 2>&1
```

## 3. Restoring from a Backup

### Option A: Neon PITR (fastest)

1. Open the Neon Console for the production project.
2. Select **Branches → Create Branch** and choose the target timestamp or pre-deploy snapshot.
3. Verify data on the new branch by pointing a staging/local API instance at it and running health + read checks (see [DEPLOYMENT.md](DEPLOYMENT.md#4-backup-and-restore-rehearsal)).
4. Promote or switch connection strings only after verification succeeds.

### Option B: Restoring a `.sql.gz` logical dump

Restore into a **fresh, empty** target database (never overwrite a live production database in place):

```sh
# 1. Create a fresh target database (or a fresh Neon branch)
# 2. Stream the compressed dump into psql using the direct/unpooled URL
gunzip -c backups/dms-20260101T020000Z.sql.gz | psql "$TARGET_DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1
```

After restoring:
1. Run `pnpm db:migrate:deploy` against the restored database if the target app version is newer than the dump.
2. Start the API against the restored database and verify `GET /api/health` returns `{"status":"ok","db":"ok"}`.
3. Sign in and spot-check recent sales invoices, payments, stock levels, and customer balances.

## 4. Restore Drills

Rehearse a restore at least quarterly (and before the first production launch):
- Restore the latest `.sql.gz` dump or Neon branch snapshot into a scratch database.
- Confirm row counts and key workflows (sign-in, invoice list, customer statement PDF).
- Record the date, backup file/snapshot ID, restore duration, and operator name in your operations log.
- Delete the scratch database/branch after verification.
