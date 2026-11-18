# Restore production incident audit protection

## Purpose

The latest publish passed compilation and converter checks but failed the API
startup health check. Read-only production checks confirmed that the incident
audit table exists without the required protection trigger.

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

1. Open Replit's **Database** tool.
2. Select the **production** database, not development.
3. Open **My Data**, turn on **Enable Editing**, and open the **SQL console**.
4. Copy the entire contents of `db/production-objects.sql`, including `BEGIN`,
   `COMMIT`, and the final verification query, into the console.
5. Run the complete script as one batch.
6. Confirm the final result is one row with `audit_protection_ready` set to
   `true`. Turn editing off afterward.
7. Only after that result, retry **Publish**.

This repairs the confirmed missing trigger; it does not guarantee there are no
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

Reference: https://docs.replit.com/help/troubleshooting/databases
