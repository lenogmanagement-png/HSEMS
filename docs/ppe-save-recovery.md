# PPE inspection save recovery

## Reinspection — 2026-11-06

The currently accessible connection resolves through `DATABASE_URL` to
`helium/heliumdb`, schema `public`. `APP_DATABASE_URL` is absent. Read-only
catalog inspection found **no missing objects required by the current PPE
schema**: the inspection header, manpower and answer tables, nullable integer
`evaluation_version` without a default, retry receipt table, primary keys,
unique manpower/item key and expected cascade foreign keys all exist.
The application migration ledger records 005 and 006 as applied on
2026-11-05 at 08:44:20 UTC. There are zero Site Reporting inspection records,
zero PPE manpower/answers and zero Open Action Items in this connection.
This supersedes the older missing-column observation below for this connection.

The published origin configured by SSO is
`https://hse-management-system.replit.app`. Read-only requests returned 200
for its homepage and 401 for `/api/auth/me` and `/api/hse/inspections`.
Neither that response nor `REPLIT_ENVIRONMENT=production` establishes that the
published API uses this workspace's empty database. Its actual database target,
schema and migration/deployment history remain unverified. In particular, the
runtime prefers `APP_DATABASE_URL` over `DATABASE_URL`; a different published
value can explain the discrepancy, but has not been confirmed.

No configured-database writes, migrations or publication were performed during
this reinspection. Do not reapply migrations to the empty accessible database
and call the LIVE issue fixed. The next required input is secure access to the
published API's database/deployment configuration and an authenticated LIVE
session. Apply only the PPE migration actually missing there after target and
backup verification. Both existing SQL files are additive and idempotent;
neither rewrites historical answers or other HSE records. The existing wizard
already displays `PPE inspection saved` after a successful persistence response;
the setup error must remain for an unavailable schema.

The controlled runner now reports retry-table compatibility, validates column
types/nullability, creation timestamp default, actor/submission primary key and
inspection foreign key, and rejects incompatible partial tables before DDL.
It verifies the result before commit and shares the deployment startup advisory
lock. Existing migration files/checksums are unchanged. It deliberately does
not guess how to repair incompatible pre-existing data or constraints.

The existing header supports date/time, inspector, site/location, reference
override, result, case status, corrective/preventive actions and timestamps.
Manpower and answer records retain names/identifiers, order, literal Yes/No/N/A
responses, remarks, evaluation metadata, photo metadata and timestamps. Failed
submissions create a linked action atomically. Inspector attribution remains
the existing text field; retry receipts record the submitting actor. This work
does not introduce new audit fields or redesign the form.

Reinspection validation: all 8 backend tests and both browser tests passed;
API typechecking and `git diff --check` passed. Backend tests use actual Express
routes and a temporary PostgreSQL instance, including backup restoration,
repeat migration, partial-table refusal and historical snapshot preservation.
Browser tests cover wizard completion, retained data/retries, multiple manpower,
register viewing, full saved remarks and historical reopening with intercepted
API responses. These are separate persistence/UI checks, not a browser-to-live-
database acceptance test. LIVE save/reopen and historical records remain untested.

The current API already invokes checksum-tracked startup migrations 005–008
on the same pool used for requests, before listening, and bundles their SQL
files in the build. The older report below describes the earlier implementation;
its statement that 005 does not run at startup no longer describes this checkout.
No unrelated startup migrations were changed or run during this investigation.

## Earlier investigation — 2026-10-22

Version-2 PPE submissions explicitly insert `evaluation_version=2` into
`ppe_inspection_items`. The additive migration 005 was prepared separately and
does not run on application startup. Deploying the changed application without
applying that migration causes PostgreSQL missing-column error 42703, regardless
of whether the inspection passes or fails. A valid mandatory remark exposes the
schema error because the request can proceed past form validation.

Read-only inspection on 2026-10-22 found the accessible configured connection at
helium/heliumdb, schema public, missing `evaluation_version` and containing zero
PPE inspections, workers or answers. No separate Production database connection
is available in environment variables or the available secret-name list. Although
the execution environment reports `REPLIT_ENVIRONMENT=production`, that label does
not prove this empty database is the published application's data source.

The known origin `https://hse-management-system.replit.app` returned 401 for
`/api/auth/me` and `/api/hse/inspections`. No staff session was impersonated or
created. The actual LIVE database schema, backup/restore-point state and saving
workflow remain unverified. The user has been asked for the verified LIVE origin,
secure database access and recovery-point status. No existing configured database
was migrated, and nothing was published. Do not interpret local results as LIVE
restoration or a completed Development/Production comparison.

## Smallest restoration

For the deployed error, apply only migration 005 to the verified database used by
the failing API, after establishing recovery protections:

```sql
ALTER TABLE ppe_inspection_items
  ADD COLUMN IF NOT EXISTS evaluation_version integer;
```

The correct definition is nullable integer with **no database default**. Historical
answers remain NULL and preserve legacy evaluation. New submissions explicitly
write 2. Do not use DEFAULT 2, UPDATE, backfill or a broad schema push. Restoring
the missing column on the actual LIVE database does not itself require publishing
new application code. Do not infer the target from this workspace's connection.

## Prepared error handling and retry changes

- The API checks required schema before writes. Missing/wrong evaluation metadata,
  or missing receipts for a retry-aware request, returns 503 `PPE_SCHEMA_NOT_READY`
  with a useful setup message, while the wizard retains entered form data.
- Every new wizard submission carries a UUID retained across failed retries.
  The API uses actor-scoped, durable receipts and a transaction advisory lock.
  Concurrent retries and a lost success response return the same inspection ID,
  without duplicate manpower, answers, references or corrective-action items.
- Reusing a committed UUID with changed answers returns 409 with the saved ID.
  Failed transactions leave no receipt and can be retried. Legacy callers without
  a UUID remain supported; an uncertain save tells them to check the register.
- Answers cannot be edited or the dialog dismissed during a save; double clicks
  are guarded synchronously. Error handling does not reset answers or remarks.
- Migration 006 creates only `ppe_inspection_submissions`, containing actor ID,
  UUID, payload hash, inspection link and creation timestamp. It does not copy
  manpower data. It preserves existing authorized inspection deletion through
  an ON DELETE CASCADE reference.
- The six stable-key rules, frontend/backend remark validation and overall
  multi-worker assessment continue using the existing shared rule module.
  The subsequent standardization requires a remark on every new non-compliant
  response: Yes on exactly the six exceptions, No on normal questions. No new
  evaluation version or historical recalculation is needed for this validation.

Retry improvements require applying 005 and 006, then publishing the updated API
and frontend together. They are separate from the immediate 005-only restoration.

## Controlled migration procedure

The runner uses APP_DATABASE_URL first, otherwise DATABASE_URL. Provide credentials
securely through the environment, never command arguments or chat. From a session
connected to the verified intended database:

```bash
node scripts/migrate-ppe-evaluation.mjs --inspect
node scripts/migrate-ppe-evaluation.mjs --apply \
  --expected-target <verified-fingerprint> \
  --backup-dir <protected-directory-outside-repository> \
  --evaluation-only
```

Omit `--evaluation-only` when preparing the retry enhancement; it applies both PPE
migrations. The runner defaults to read-only, refuses a mismatched target/replica
or unexpected column definition, and requires a protected backup directory. Before
DDL it creates a full custom-format dump (0600), checks that pg_restore can read
the archive and records a SHA-256 checksum. Credentials stay in child environment
variables. A readable archive is not a tested Production restore: record the
actual LIVE provider's recovery-point status and restoration procedure separately.

DDL is transactional with a 5-second lock timeout and 30-second statement timeout.
The script verifies the resulting column before commit. It never changes old
answers, remarks, manpower, findings, references, results or audit events. Retain
the protected backup independently of this checkout. Do not drop the column to
roll back once version-2 answers have been saved.

## Development acceptance and LIVE gate

Automated acceptance uses synthetic records and a temporary local PostgreSQL
instance, not the configured database. It exercises missing-schema rejection,
005-only compatibility, wrong-target refusal, protected backup creation, backup
restore into a separate temporary database, repeat migration/history preservation,
pass saves, six Yes-with-remark failures, 24 missing-remark rejections, single-worker
failure among three personnel, linked actions, concurrent retries, a committed
save with a lost response, changed-payload conflict, actor isolation and rollback
followed by safe retry. Browser acceptance exercises the actual wizard with
intercepted schema/network errors and verifies retained answers/remarks/UUID.

Commands:

```bash
pnpm --filter @workspace/api-server run test:inspections
pnpm --filter @workspace/api-server run test:inspections:browser
PORT=24452 BASE_PATH=/ pnpm run build
```

Development result: 8 backend tests and 2 browser acceptance tests passed, along
with workspace typechecking and API/frontend builds. The build retains existing
nonfatal sourcemap and bundle-size warnings. Backup restoration was tested only
against synthetic data in a separate temporary local database.

LIVE completion requires all of the following, using designated acceptance data:

1. Verify the published API's actual connection precedence and exact target,
   column metadata, existing PPE counts and recovery point.
2. Apply 005 if missing; compare historical snapshots/counts and saved results.
3. Through the authenticated published app, save an all-compliant inspection,
   a Yes-with-remark failure and a multi-worker inspection with one failure.
   Confirm Yes-without-remark is rejected without creating records.
4. Read back the saved inspection, remarks, workers, result and corrective case;
   verify register/dashboard results and unchanged historical evaluations.
5. For retry protection, apply 006 and publish the prepared API/frontend with
   authorization, then verify retries return one inspection/reference/action.

Until these LIVE checks are completed, saving in Production is **not confirmed
restored**. No destructive operations or automatic publication are authorized.
