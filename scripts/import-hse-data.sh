#!/usr/bin/env bash
# Import HSE data exported from the Operation Department system (ODOS).
#
#   scripts/import-hse-data.sh <hse-data.dump> <hse-contracts.csv> [--replace]
#
# Both files are made on the ODOS side with the commands in README.md. The
# dump carries personal data (NRIC numbers): never commit it, never send it
# through chat, delete both files once the import is verified.
#
# Refuses to run if the target tables already hold rows, unless --replace is
# given, which DROPS and recreates those tables in THIS project's database only.
set -euo pipefail

DUMP="${1:-}"; CSV="${2:-}"; MODE="${3:-}"
if [ -z "$DUMP" ] || [ ! -f "$DUMP" ] || [ -z "$CSV" ] || [ ! -f "$CSV" ]; then
  echo "usage: scripts/import-hse-data.sh <hse-data.dump> <hse-contracts.csv> [--replace]" >&2
  exit 1
fi
URL="${APP_DATABASE_URL:-${DATABASE_URL:-}}"
if [ -z "$URL" ]; then
  echo "No database: set DATABASE_URL (Replit sets it when you add a database)." >&2
  exit 1
fi
HERE="$(cd "$(dirname "$0")" && pwd)"
TABLES="$HERE/hse-tables.txt"

has_rows=0
for t in $(cat "$TABLES") contracts; do
  exists=$(psql "$URL" -Atc "select to_regclass('public.$t') is not null")
  if [ "$exists" = "t" ]; then
    n=$(psql "$URL" -Atc "select count(*) from public.\"$t\"")
    if [ "$n" != "0" ]; then echo "  $t already has $n rows"; has_rows=1; fi
  fi
done
if [ "$has_rows" = "1" ] && [ "$MODE" != "--replace" ]; then
  echo "Refusing to import: tables above already contain data. Re-run with --replace to overwrite them." >&2
  exit 1
fi

echo "Clearing target tables (empty, or --replace) ..."
for t in $(cat "$TABLES") contracts; do
  psql "$URL" -Atqc "drop table if exists public.\"$t\" cascade" >/dev/null
done

echo "Restoring $DUMP without foreign keys ..."
# ODOS's dump carries foreign keys to tables HSEMS doesn't have (employees,
# HRMS courses). All FK constraints are skipped here; the schema push below
# recreates the ones HSEMS's schema actually declares.
TOC="$(mktemp)"
pg_restore -l "$DUMP" | grep -v "FK CONSTRAINT" > "$TOC"
pg_restore --no-owner --no-acl --exit-on-error -L "$TOC" -d "$URL" "$DUMP"
rm -f "$TOC"

echo "Creating the contracts table and any newer tables/columns/foreign keys ..."
(cd "$HERE/.." && pnpm --filter @workspace/db run push)

echo "Loading contracts from $CSV ..."
psql "$URL" -v ON_ERROR_STOP=1 -c "\copy public.contracts (id, parent_contract_id, ctr_number, description, client, plant, contract_start_date, contract_end_date, cancelled) from '$CSV' csv header"
psql "$URL" -Atqc "select setval(pg_get_serial_sequence('public.contracts','id'), coalesce((select max(id) from public.contracts), 1))" >/dev/null

echo "Row counts after import:"
for t in $(cat "$TABLES") contracts; do
  printf "  %-36s %s\n" "$t" "$(psql "$URL" -Atc "select count(*) from public.\"$t\"" 2>/dev/null || echo missing)"
done
echo "Done. Compare these counts with the export, then delete the dump and CSV."
echo "Uploaded photos/attachments are files, not database rows — copy ODOS's artifacts/api-server/uploads-* folders separately if needed."
