# Lenog HSE MS

The HSE Management System module, split out of the Operation Department system
(ODOS) into its own project. Same stack: pnpm workspace, Express 5 API, React +
Vite front end, Drizzle ORM on PostgreSQL. It is **not linked** to ODOS — the
two hold separate copies of their data.

## What's in it

- **HSE MS:** Dashboard; HSE Admin (PPE Management, Manpower Entry Monitoring,
  Manpower Database, Safe Manhours, External Project Register, Location
  Register); Site Reporting (Monthly Activity Schedule, Toolbox Meeting,
  Scheduled Waste, Awareness Program Summary, UAUC, Incident Register, Site
  Reporting Register incl. PPE/site inspections, BOC); Risk Assessment (Risk
  Register, HIRARC, JHSA); Open Action Items.
- **Public toolbox attendance page** (`/toolbox-attendance/:token`) opened from a
  meeting's QR code — no sign-in, gated by the meeting's token. QR codes printed
  from ODOS still point at ODOS.
- **Admin:** Users (roles and module access), for super admins.
- **Sign-in:** only through Lenog (OpenID Connect). No passwords.

Not included (stays in ODOS): Training & Competency. There are no employee or
HRMS records here: `employee_id` on HSE manpower, manpower database and PPE
issuance is kept only as the ODOS id, with no foreign key.

**Contracts** are a read-only snapshot of ODOS's `contracts` table (only the
columns HSE reads), used by the contract pickers, Safe Manhours and Inspection
Schedule. They are managed in ODOS; re-run the import to refresh them.

## First-time setup

1. **Database:** add Replit's built-in PostgreSQL. Replit sets `DATABASE_URL`.
   Don't point it at an external database. Note the published app gets its own
   production database — the data import must target that one.
2. `pnpm install`
3. Create the tables: `pnpm --filter @workspace/db run push`
4. **Lenog sign-in:** register this project in *published* Lenog's Superadmin
   Portal (redirect URI `https://<this app's domain>/api/auth/sso/callback`),
   then set Secrets `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`,
   `SSO_REDIRECT_URI`, optionally `SSO_PORTAL_URL`. Nobody can sign in until set.
5. Run the **Project** workflow (web on 24452, API on 8080).

**Uploads:** photos and attachments (PPE, site inspections, toolbox, scheduled
waste) are saved as files under `artifacts/api-server/uploads-*`. A published
autoscale app can lose these on redeploy — move them to Replit App Storage
before relying on them in production.

## Importing data from ODOS

Tables are listed in `scripts/hse-tables.txt` (login sessions excluded;
contracts come separately as CSV). The files carry NRIC numbers: never commit
them, never send them through chat, delete them once the import is verified.

**1. Export — run in the ODOS project** (read-only on the source; copy
`scripts/hse-tables.txt` there first):

```bash
pg_dump "$SOURCE_DATABASE_URL" -Fc --no-owner --no-acl \
  $(sed 's/^/-t public./' hse-tables.txt) -f hse-data.dump

psql "$SOURCE_DATABASE_URL" -c "\copy (select id, parent_contract_id, ctr_number, description, client, plant, contract_start_date, contract_end_date, cancelled from contracts) to 'hse-contracts.csv' csv header"
```

Note each table's row count so you can compare after import.

**2. Upload both files here, then import:**

```bash
scripts/import-hse-data.sh hse-data.dump hse-contracts.csv
```

It refuses to run if the tables already hold data (`--replace` overwrites a
previous test import in *this* project's database only). ODOS foreign keys to
tables HSEMS doesn't have are skipped; the schema push recreates HSEMS's own.
Afterwards it prints row counts — compare, then delete both files.

## Access rules (unchanged from ODOS)

- `super_admin` sees everything, including Users.
- HSE access: `hse_super_admin`, an `hse` module grant, or a Lenog-company user
  in the Operation department. `moduleAccess = null` means full access.
- Only `super_admin` / `hse_super_admin` may delete HSE records outright.

## Release Letters

HSE Admin → Release Letters is below Manpower Database, at
`/hse/release-letters`. Drafts support manual personnel entry and selection from
the Manpower Database, automatic single/multiple template selection, status
filtering, name/reference search, optimistic edit locking, and append-only audit
history. ICs are masked in registers/audits and for view-only users; full ICs and
PDFs require HSE edit access. HSE super admins approve, issue and void. A creator
cannot approve their own letter. Issued/voided records cannot be edited. Only approved accounts with the
`super_admin` or `hse_super_admin` role may soft-delete Draft or Voided letters.
Pending Approval, Approved and Issued letters cannot be deleted.

Apply only the new module's additive migration to the intended database:

```bash
node scripts/migrate-release-letters.mjs
```

This applies migrations 001–004, creating Release Letter tables, indexes and the
immutable-audit trigger and adding nullable deletion metadata. Existing letters,
PDFs, documents, references and counters are preserved. It does not run on server startup.
Apply the same migration to production only after verifying the production target
and before deploying this module; never assume the workspace database is production.

Run functional tests with:

```bash
pnpm --filter @workspace/api-server run test:release-letters
```

Tests use synthetic personnel and a randomly named isolated PostgreSQL schema,
which is removed afterward. They do not create public HSE records or allocate real
official references. PDF fixtures are explicitly test-only.

The original official Templates 1 and 2 and assigned reference code are missing.
Draft saving/submission works, but approval/issuance and official PDF preview are
blocked until verified originals are installed. Template requirements are in
`artifacts/api-server/release-letter-templates/README.md`. No provisional Release
Letter code or final layout has been invented.

Letter Date, Effective Date, inclusive calendar-day Effective Period, and derived
Validity Expiry are separate values. The editor states the expiry rule explicitly.
Running Number (Reference) is the first editor field. A manually entered unique
reference (for example `2026/LSB/HSE/216`) is reserved on Save Draft and appears
in the register, saved preview and issued letter. Approver Name and Approver
Position/Designation are manually editable and stored in the existing PostgreSQL
`document` JSONB snapshot along with the running number. Existing records need
no backfill. The `reference` column remains the unique authoritative register key.
Leaving Running Number blank retains automatic references in the configured
`<official prefix>-YYMM_XXX` format, using Letter Date, allocated transactionally
on issuance. Automatic allocation skips manually reserved references.
Voided references are retained and never reused.
Verified templates and issued PDFs are stored in PostgreSQL, independent of local
upload disks. Production readiness requires approved originals, full acceptance
testing, production migration verification and a known deployment workflow.

The migration command applies `001_release_letters.sql`, the additive
`002_release_letter_details.sql`, and `003_release_letter_approvers.sql`, in that
order within one transaction. Migration 003 creates independent approver
configuration and inserts the initial Dwayne and Faiq entries only when their
unique codes are absent; reruns preserve administrator edits and active status.
For an existing production database, inspect its state and back it up first;
if only migration 003 is missing, apply only that SQL file in a transaction to
the verified production target. The second migration permits draft references
without changing existing rows, issued PDF bytes, counters or audit history.
For production, install both verified official templates with `approverName`
and `approverPosition` signature mappings, apply the migration to the verified
production database, build/deploy both the API and frontend, then verify manual
reference uniqueness, draft edits after refresh and both templates' previews and
issued PDFs on the published app. A successful local build is not publication.

Browser acceptance tests also use an isolated schema and clearly marked test
templates, never official or public records. Start the Vite development frontend
on port 24452, then run:

```bash
pnpm --filter @workspace/api-server run test:release-letters:browser
```

### Release Letter soft deletion and recovery

Apply `004_release_letter_soft_delete.sql` through the migration runner to a
verified Development target to enable deletion. The API remains compatible with
the older schema for listing, editing, transitions and PDFs; deletion is disabled
until both deletion metadata columns exist. The migration is additive and repeatable. Never infer that a remote workspace database is separate
from Production. Inspect the target's schema and authenticated configuration
before deciding whether the Production database needs migration.

The red Delete action appears only for HSE administrators and Draft/Voided rows.
Its confirmation includes the reference (or Draft ID), the active-register warning,
Cancel and Confirm Delete. Deletion locks the row, validates its current status and
version, records `deleted_at`/`deleted_by`, increments its version and appends an
immutable Deleted audit event in one transaction. Normal lists, search, filters,
counts, detail, editing, transitions and PDF routes exclude deleted records.
References remain reserved and automatic issuance skips deleted reservations.

Recovery is supported through an administrator-only API, without a new register
screen. An authorized database administrator can locate a deleted record using:

```sql
SELECT id, reference, status, version, deleted_at, deleted_by
FROM hse_release_letters WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC;
```

With an authenticated HSE administrator session, send
`POST /api/hse/release-letters/:id/restore` with JSON `{"version": <current version>}`.
Recovery validates the version, retains the original status/reference/documents,
clears deletion metadata and appends a Restored audit event atomically. Do not
remove audit events or change references to recover records.

Validation: backend tests cover all protected statuses, unauthorized roles,
stale/concurrent requests, immutable audit retention, PDF/document preservation,
recovery, repeat migration and reference-number non-reuse. The browser regression
uses a synthetic isolated schema and exercises confirmation, Cancel, Draft/Voided
deletion, table/count refresh, persistence after reload and regular-user restrictions.
No existing register records are deleted by these tests.

The register retrieval failure was traced to PostgreSQL `42703`: the API filtered
on `deleted_at` before migration 004 had added that column. Read paths now check
the schema resolved by the active connection and apply the soft-delete predicate
only when that column exists. A partial migration with `deleted_at` present still
excludes deleted rows, while Delete/Restore remain unavailable until both metadata
columns exist. Schema readiness is rechecked, so migration needs no API restart.
A failed listing displays "Letter count unavailable", never a fabricated zero.
The register uses the existing ghost-style Trash2 icon beside View/Edit; personnel
removal in the form is unchanged.

### Delete-button correction verified 2026-10-16

The main register already had its Delete icon, confirmation and DELETE API.
The configured workspace database (`helium`, `public`) lacked both deletion
columns. Configuration intentionally returned `permissions.delete=false` until
migration 004 was applied; this hid every trash icon even for administrators.
The existing additive migration runner has now been applied successfully to that
configured database. Its approved super-admin account resolves to
`databaseReady=true`, `deletionReady=true`, `permissions.delete=true`.
The register had zero records before and after migration; no saved letters were
removed or test letters added to the public register. No user roles were changed.

The configuration query now refreshes on window focus. The setup notice also
offers **Check availability**, so administrators can recheck after migration
without reloading. The existing soft-delete implementation is reused throughout.

Development browser acceptance uses the actual Vite listing and API/service
against isolated PostgreSQL schemas with synthetic authenticated principals;
it does not log into real staff accounts or exercise the external SSO provider.
It verifies red, visible Draft/Voided trash icons, reference confirmation,
Cancel, deletion, count refresh, persistence after reload, protected statuses,
and administrator versus regular-user authorization. Backend tests also verify
audit/PDF/document/reference preservation and reference-number non-reuse.
Screenshots are generated under `.cache/release-letter-delete-*.png`.

**Production handoff:** the public LIVE JavaScript at
`https://hse-management-system.replit.app/assets/index-BxYW3e17.js` already
contained the Delete icon, permission gate, confirmation and database-update
notice when inspected. A missing frontend implementation is therefore not the
observed LIVE bundle's cause. The LIVE config endpoint requires authentication
(HTTP 401 without a session); its database migration state and current staff
session cannot be established from that public bundle. The workspace database
must not be assumed to be the LIVE database.

1. On the verified Production database, check whether both `deleted_at` and
   `deleted_by` exist on the resolved `hse_release_letters` table. If missing,
   apply the existing additive migration runner above (or migration 004 alone
   in a transaction when migrations 001–003 are already installed). Preserve
   all existing tables and data; do not use schema reset/import commands.
2. Publish the prepared frontend correction using the existing Replit publishing
   flow. The existing DELETE backend requires no duplicate endpoint. A frontend
   redeployment alone cannot fix missing database columns.
3. Sign in on LIVE as an approved `super_admin` or `hse_super_admin`, check config
   for `deletionReady=true` and `permissions.delete=true`, and verify a designated
   test Draft and Voided letter show the icons. Check Cancel and Confirm Delete,
   audit retention and updated count, then verify regular users cannot delete
   and protected statuses have no icons. Use test records, not existing letters.

LIVE was not modified or republished during this correction. Production database
verification and publishing of the configuration-refresh change remain pending;
Development success does not establish LIVE success.
