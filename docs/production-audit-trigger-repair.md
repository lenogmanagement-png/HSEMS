# Restore production incident audit protection

## Purpose

An earlier investigation recorded a production incident audit table without its
required protection trigger. This is historical evidence, not confirmation of
the cause of a subsequent failed Promote attempt. Inspect the failed revision's
runtime logs before attributing a current publishing failure to this object.

Publish copies table and column changes but does not create database triggers.
Republishing alone does not repair this missing trigger.

The prepared SQL is in `db/production-objects.sql`. It restores the existing
protection function and enables a statement-level trigger blocking UPDATE,
DELETE, and TRUNCATE on incident audit records. INSERT remains allowed.

The script does not delete or rewrite records, change ownership, edit migration
history, or add tables or columns. It cannot recover previously lost audit data.
It can be run again safely. It uses a single transaction and short timeouts to
avoid waiting indefinitely for locks; it may briefly wait for or block writes.

## Run it manually

### If the selected multi-statement batch did not execute

The exact reason cannot be determined without the console's response. Replit
documents support for multiple statements; do not assume that the console
categorically rejects them. Editing being off, an incomplete selection, an
uncommitted transaction, or an error are possible explanations, not confirmed
causes.

Use `db/production-objects-console.sql` as the alternative. Its entire contents
form one PostgreSQL `DO` statement; all repair changes are atomic without
separate BEGIN/COMMIT submissions. It restores the same function and protection
trigger, preserves existing ALWAYS firing if configured, and checks the trigger
before returning. An error rolls back its changes. It does not alter records,
table structures, ownership, grants, or migration history. A five-second lock
timeout prevents indefinite lock waits; this alternative does not claim the
original batch's separate 30-second statement-timeout setting.

Guide a non-programmer through **one action per chat turn**, waiting for
confirmation each time:

1. Open Database and select Production, database `neondb`.
2. Open My Data and enable editing.
3. Open SQL console. Use a fresh console session if an earlier transaction is
   still open; do not blindly commit an unknown transaction.
4. Replace the editor contents with the entire single-statement repair file,
   select all of it, and click **Run** once. Do not select an inner SQL fragment.
   A successful statement may show `DO`, a completion message, or the script's
   notice rather than a table of results. Treat an error as a stop condition.
5. Replace the editor contents with the entire contents of
   `db/verify-production-audit-protection.sql` and click **Run**. The required
   result is one row with `audit_protection_ready = true` (or `t`). Do not claim
   success from a notice or absence of output alone.
6. Turn editing off.

Do not publish, restore, or reset the database as part of this procedure.
No SQL from either alternative was executed while preparing these files.

### Original reviewed multi-statement batch

Production execution requires explicit approval. Do not run this script as part
of startup, build, or publishing.

Before approving execution, inspect the production schema read-only:

```sql
SELECT current_setting('server_version_num')::integer >= 140000
         AS supported_postgres_version,
       to_regclass('public.incident_deletion_audit') AS audit_table,
       to_regprocedure('public.incident_deletion_audit_immutable()') AS protection_function;

SELECT t.tgname, t.tgenabled, t.tgtype, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger t
WHERE t.tgrelid = to_regclass('public.incident_deletion_audit')
  AND NOT t.tgisinternal;
```

The repair expects the audit table created by migration 009 and permission to
replace its existing trigger function and trigger. Review any unexpected
existing function/trigger definition before replacing it. If the expected
enabled trigger already exists, do not treat this repair as the publishing fix.

1. Open Replit's **Database** tool.
2. Select the **production** database, not development.
3. Open **My Data**, turn on **Enable Editing**, and open the **SQL console**.
4. Copy the entire contents of `db/production-objects.sql`, including `BEGIN`,
   `COMMIT`, and the final verification query, into the console.
5. Run the complete script as one batch.
6. Confirm the final result is one row with `audit_protection_ready` set to
   `true`. Turn editing off afterward.
7. Only after that result, retry **Publish**.

This repairs a missing trigger when confirmed; it does not guarantee there are no
other startup errors. If publishing still fails, inspect the new attempt rather
than repeating this repair or weakening the startup checks.

## If the console reports an error

- Stop. Do not retry Publish yet.
- If the session says a transaction is aborted, run `ROLLBACK;` in that same
  console session before another attempt.
- A lock timeout means the script could not acquire its required lock within
  five seconds. Its transaction should be rolled back before trying again.
- A missing-table or permission error needs review. Do not drop tables, change
  ownership, delete migration history, or disable audit checks to get past it.
- Share the error message without connection strings, credentials, or row data.

No repair SQL has been executed by the assistant. This is a manual operation
for the production SQL console, not an application startup or build step.

## Local validation

`pnpm --filter @workspace/api-server run test:production-startup` builds and runs
the actual production bundle against a new temporary PostgreSQL cluster with
synthetic records. It reproduces the startup refusal after removing the audit
trigger while retaining the migration ledger, executes this repair twice,
compares the audit row before and after, checks that UPDATE/DELETE/TRUNCATE are
rejected, and verifies that startup succeeds again. It never connects to the
workspace or production database. Compatibility with the current production
schema still requires the read-only checks above.

Reference: https://docs.replit.com/help/troubleshooting/databases
