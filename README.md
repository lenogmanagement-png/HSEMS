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
- **HSE Training:** Register, Planner, QR/manual attendance, Analytics with
  Excel/PDF reports, and Training Performance on the main HSE Dashboard.
  Public participant registration uses `/training-attendance/:token`.
- **Admin:** Users (roles and module access), for super admins.
- **Sign-in:** only through Lenog (OpenID Connect). No passwords.

The HSE Training module uses this application's own training and attendance
records; it does not synchronize ODOS Training & Competency. There are no employee
or HRMS records here: `employee_id` on HSE manpower, manpower database and PPE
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

## HSE Training integration

Training Register and Planner share `hse_training_sessions`; QR and manual
attendance share `hse_training_attendance`. Analytics and dashboard performance
read those sources with the existing HSE access rules.

Run all Training calculation, API and browser suites sequentially:

```bash
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:integration
```

The tests create disposable PostgreSQL clusters and use synthetic records,
independent of the configured application database. They require PostgreSQL
utilities and Chromium, as used by the existing browser suites. Sequential
execution keeps browser memory usage bounded.

Implementation and release details:

- [Training Register and Planner](docs/hse-training-phase1.md)
- [QR and manual attendance](docs/hse-training-qr-attendance.md)
- [Training Analytics](docs/hse-training-analytics.md)
- [Main dashboard Training Performance](docs/hse-dashboard-training-performance.md)
- [Public QR URL configuration and outstanding live acceptance](docs/hse-training-qr-configuration.md)

These Training changes are local and unpublished. The recorded release handoff
requires a release containing the public Training routes and the published
`HSE_PUBLIC_APP_URL` configuration, followed by live participant QR acceptance.

## Release Letters

HSE Admin → Release Letters is below Manpower Database, at
`/hse/release-letters`. Drafts support manual personnel entry and selection from
the Manpower Database, automatic single/multiple template selection, status
filtering, name/reference search, optimistic edit locking, and append-only audit
history. ICs are masked in registers/audits and for view-only users; full ICs and
PDFs require HSE edit access. The selected approver, linked by stable portal-linked
HSE account ID and holding approved status plus HSE write/edit access, may approve Pending Approval
letters. Display names grant no approval access. Creators and submitters may approve their own Pending Approval letters when they meet the existing approval eligibility checks.
HSE super admins retain issuance, voiding, approved-letter returns, signatory settings
and recovery permissions. Document signatories are separate from the actual workflow
approver recorded by user ID, name and timestamp in Audit History. Approval retains
the selected name, designation and private signature snapshot. The frontend displays
the server-calculated reason whenever Approve is disabled. See
[approval Development validation](docs/release-letter-approval-validation.md) for
account mapping requirements, inspected database limitations and test results. Issued/voided records cannot be edited. Approved accounts with Release Letter write/edit access may soft-delete Draft
or Voided letters. Read-only users cannot delete.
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

### System Super Admin approval with document signatory selection

The system `super_admin` role may approve another person's Pending Approval
letter on behalf of an active configured signatory. Its confirmation displays
Document Signatory as a select list and Approved By as the authenticated system
administrator. A configured signatory must be explicitly submitted; arbitrary
names and signatory changes from other roles are rejected server-side. Neither
the selected signatory's login nor an account link is required for this flow.

The server locks and validates the selected record, saves its configured name,
designation and linked account ID in the approved document, and uses that
snapshot for rendering. A stored signature is retained byte-for-byte and applied
at issuance using the existing authorization and template flow. An active
signatory without a configured image is explicitly recorded as unsigned and
renders without borrowing another person's signature. Missing/corrupt configured
images and inconsistent configured mappings still block approval. Existing
historical signature-loading behavior is retained.

`approved_by` and `systemApprovalActor` identify the actual authenticated actor;
`documentSignatory` identifies the selected PDF signatory. Audit History records
`Super Admin Approval on Behalf of Selected Signatory`, the reference, both
identities, timestamp, optional remarks and signature hash. Creators and
submitters may approve their own letters. Other roles, including
`hse_super_admin`, retain linked-account matching and cannot change the signatory
at approval. Templates, references, optimistic versions and immutable issued PDFs
remain protected. No schema migration or historical backfill is required.

### Release Letter live account linking and startup migrations

Before accepting requests, the API applies migrations 005, 006, 007 and 008 in
order using the same database pool as application requests (`APP_DATABASE_URL`
first, then `DATABASE_URL`). An advisory lock serializes concurrent starts. The
transactional migration ledger skips completed scripts, checks their hashes and
validates the resulting schema. Any failure rolls back pending changes and stops
startup. Existing installations need the base application schema, including
Release Letter migrations 001–004. Runtime SQL is packaged with the API bundle.
No startup migration backfills accounts, edits letters or issues documents.

In Approver Settings, administrators see each signatory's account name, local
portal user ID, active/account status and link status. Numeric ID entry is removed.
An administrator who is the signatory can choose Link Account → Link My Current
Account and confirm the authenticated account. For a different signatory, create
an approver sign-in link. The signatory opens it, signs in through normal LENOG
LOS SSO and confirms their own account. An HSE administrator then reviews that
session-derived account in Approver Settings and confirms the mapping. Invitations
expire after 30 minutes and cannot be reused after linking or an approver edit.
Names and emails are never used to select an identity. Linking grants no roles.

Only administrators can save or unlink mappings. A different existing link must
be explicitly unlinked first. A portal account cannot be linked to two active
signatories; all mapping and activation changes serialize before checking this.
Link/unlink actions have a separate audit table and do not modify letter history.
Normal approval still requires the selected active account and HSE write authority.
Self-approval is allowed under the existing approval permissions. Successful approval records the reference,
configured approver record ID, authenticated account ID, name, action, timestamp
and signature information together with the letter update.

### Release Letter soft deletion and recovery

Apply `004_release_letter_soft_delete.sql` through the migration runner to a
verified Development target to enable deletion. The API remains compatible with
the older schema for listing, editing, transitions and PDFs; deletion is disabled
until both deletion metadata columns exist. The migration is additive and repeatable. Never infer that a remote workspace database is separate
from Production. Inspect the target's schema and authenticated configuration
before deciding whether the Production database needs migration.

The red Delete action appears for HSE users with Release Letter write/edit access
and Draft/Voided rows. Its confirmation includes the reference (or Draft ID),
"Are you sure you want to delete this Release Letter?",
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

**Current Production handoff — editor deletion:** authenticated LIVE API values
reported by the user confirm `databaseReady=true`, `deletionReady=true`,
`permissions.write=true`, and `permissions.delete=false`. The blocking condition
was the backend administrator-only deletion predicate, not database readiness.
Deletion now uses the existing write/edit predicate. At that handoff, approval,
issuance, voiding, approver configuration and recovery retained administrator
rules. The approval-only change below supersedes the approval restriction.
No new role, permission setting, table, migration or endpoint is needed.

Publish the updated API and frontend together through the existing Replit flow.
Then reload the LIVE register as the same HSE editor and confirm configuration
returns `permissions.delete=true`. Draft and Voided rows must show red trash icons
beside View/Edit and View; Pending Approval, Approved and Issued rows must not.
Verify Cancel, Confirm Delete, table/count refresh and audit retention using
explicitly designated test records. View-only users must receive HTTP 403 on
DELETE requests. Development browser tests cover these behaviors with isolated
synthetic records; they do not establish LIVE success.

This correction does not modify or republish LIVE or alter its database schema.
The changed backend permission rule requires publication before it affects LIVE.


### Release Letter approval correction — 2026-10-20

Approval now uses the existing HSE write/edit predicate for approved, authenticated
accounts, including ordinary users. HSE access remains defined by the existing
module grants, legacy null grants, and Operation-department access. View-only,
unapproved and unauthenticated accounts cannot approve. No new role, grant,
schema change or migration is required for this correction.

The backend requires Pending Approval and the current record version, locks the
letter, and rejects both its creator and the actor of the latest Submitted audit
event. Historical letters without that event fall back to the creator. This also
prevents someone submitting another person's draft from approving it. Approval,
template snapshot and the immutable Approved audit entry commit together.
The entry records the authenticated user's ID, name and timestamp; the frontend
now displays that ID alongside the name and time.

Dwayne/Faiq remain configured document signatories. Form and register labels
identify them as such; selecting one does not record their workflow approval.
The existing issuance, voiding, approved-letter return, signatory settings,
recovery, deletion and PDF permissions are preserved through a separate
administrator capability.

Development validation uses a separate temporary PostgreSQL instance on localhost,
port 55439, with isolated schemas and synthetic authenticated principals. It does
not authenticate real staff through Lenog SSO. The default configured database was
queried in a read-only transaction only: its target was helium/heliumdb, its Release
Letter audit/signatory tables existed, and it contained one approved super-admin
account. That does not verify the employee or database used by the published app.

Deployment inspection: APP_DATABASE_URL takes precedence over DATABASE_URL.
The API resolves staff permissions from the current user row on each authenticated
request. Both API and frontend must be published together through the existing
Replit deployment, with NODE_ENV=production. The existing post-build converter and
Times New Roman checks passed locally. Preserve the existing deployment routing,
SSO settings, DOCX files and database target; no migration is needed for this fix.
The configured published origin, https://hse-management-system.replit.app, returned
200 for the homepage and public SSO configuration and 401 for unauthenticated
Release Letter configuration, as expected.

Before publication, an authenticated LIVE check must confirm the affected ordinary
user has approved status and Release Letter config permissions.write=true. After
the approved publication, config must also return permissions.approve=true and
permissions.administer=false for that ordinary editor. Use designated acceptance
records from a different submitter to verify approval/audit history, and confirm
403 for view-only/no-access/self-approval requests. Local tests do not establish
LIVE success. No publication, role edits or configured-database writes were made.

Validation results: all 22 backend tests and 5 official DOCX/PDF tests passed.
Browser acceptance passed with test PDF fixtures and again with the actual DOCX
templates, including ordinary-user approval through the UI, actual approver audit
attribution, separate Faiq signatory details, and direct API denial for self,
view-only, no-module-access, pending/rejected and anonymous principals.
The complete typecheck/API/frontend build passed; existing sourcemap and bundle
size warnings were nonfatal. Development is ready for review. Final LIVE readiness
remains conditional on authenticated employee permissions and deployment-target
verification; nothing has been published.

### Super Admin approval investigation — 2026-10-20

Both the original committed Release Letter implementation and the current
Development patch recognize the canonical local roles super_admin and
hse_super_admin. Neither role bypasses self-approval prevention. The original
frontend explicitly disabled approval for the draft creator and displayed the
misleading "different HSE super admin" message even when that creator was already
a System Super Admin. The Development patch replaces that message and also
protects the latest actual submitter.

For the reported letter 2026/LSB/HSE/223, the user reports that the same person
created and submitted it. That is sufficient to trigger the self-approval block;
it is not evidence of a role mismatch. Direct verification remains unavailable:
the configured helium/heliumdb database returned no matching account and no
letter with this reference. Its environment label alone does not establish that
it is the published application's database.

Local roles and status come from this app's users row on each session request.
Lenog SSO authenticates identity; its upstream role is not copied into this
app's local role. An authenticated LIVE /api/auth/me response must therefore
confirm role=super_admin and status=approved for the affected user; LIVE Release
Letter config must confirm permissions.approve=true. The pending letter's
created_by and latest Submitted actor_id must identify a different person for
approval to be allowed. Do not send session credentials while collecting these
diagnostics.

Added Development regression coverage for both canonical admin roles, including
accounts outside Operation with empty module grants and a view-only marker:
both retain their existing admin approval capability, approve another employee's
submission, and receive HTTP-style service denial (403) for their own submissions.
Unauthorized/inactive actors are denied without changing the letter or history.
Successful approval records the actual actor ID/name/timestamp and Approved
status, preserves all earlier history and retains the separately selected
document signatory. All 23 backend tests passed. The new investigation changes
tests and documentation only; it adds no ordinary-user privileges or role mapping.
The earlier unpublished editor-approval patch remains in the working tree.
No LIVE records, roles, templates, running numbers or audit events were changed,
and no publication occurred.

### PPE replacement-needed answers — Development correction

Only these F28 stable keys use **No = compliant, Yes = non-compliant** for new
PPE submissions. N/A remains neutral. Every other current or retired key retains
its existing Yes/No interpretation.

| Form item | Stable key | Question |
| --- | --- | --- |
| 1.vii | `head.9` | Head protection needed for replacement |
| 2.vii | `eye_face.8` | Eye protection needed for replacement |
| 3.vii | `foot.9` | Foot protection needed for replacement |
| 4.iv | `hands.4` | Hand protection needed for replacement |
| 5.vi | `body.6` | Coverall needed for replacement |
| 6.xii | `other.15` | Additional PPE needed for replacement |

The wizard defaults those six answers to No. Its issue counter and snapshot
controls use the same pure rules as the server's finding/result calculation.
Remarks remain editable and survive response changes. New PPE answers save
`evaluation_version=2`; missing/null metadata preserves the original historical
interpretation. Do not infer rule versions from inspection dates, change saved
Yes/No answers, backfill metadata, or recalculate historical findings/results.
The read-only viewer uses each saved answer's version for status colors/counts.
Printed forms retain literal saved answers and remarks. Register exports and
dashboards continue reading the saved inspection result and case status.

Publishing preparation requires the single additive migration below against the
verified intended database, then publishing API/frontend together and refreshing
existing browser sessions:

```bash
node scripts/migrate-ppe-evaluation.mjs --inspect
# Verify this is the intended target and review its recovery protections first.
# Use its fingerprint and a protected backup directory outside this repository:
node scripts/migrate-ppe-evaluation.mjs --apply --expected-target <fingerprint> --backup-dir <protected-directory>
```

Migration 005 adds only nullable `ppe_inspection_items.evaluation_version`, with no default,
UPDATE, backfill or data deletion. It does not run at startup. No broad schema push
or Release Letter migration is required. The correction's testing applies the
migration only inside a new temporary local PostgreSQL instance; no existing
Development or Production database has been migrated by this task. PPE saves
are transactional, so a missing migration/child insert failure leaves no partial
inspection. Existing historical readers remain compatible with absent metadata.

Development verification commands:

```bash
pnpm --filter @workspace/api-server run test:inspections
pnpm --filter @workspace/api-server run test:inspections:browser
PORT=24452 BASE_PATH=/ pnpm run build
```

Coverage includes all six reversed keys, all 37 other current questions, N/A,
legacy versions, migration repeatability/history preservation, API save/read,
remarks/evidence, a three-person 129-answer form, stored-result dashboard counts,
print ticks and rollback without the migration. Test records and personnel are
synthetic and isolated; browser API requests are intercepted. This change is
prepared for publishing review and has not been published.

The mandatory-remark follow-up adds frontend/API validation for Yes on these six
keys, detailed worker/item/remark findings, transactional linked Open Action Items,
and protection against manual register result overrides. Completed records show
full remarks. See [PPE Development validation](docs/ppe-checklist-validation.md)
for test results and the publishing handoff. Historical records are not
revalidated, backfilled or recalculated. This follow-up is also unpublished.

The compliance standardization additionally requires remarks for non-compliant
No answers on all normal PPE questions. Exactly the six keys in the table above
default to No and fail on Yes; all 37 other current questions still default to
Yes and fail on No. Frontend and backend use the same non-compliance predicate
for mandatory remarks, with the message "Remark is required for a non-compliant
PPE response." Compliant answers and N/A retain optional remarks. There is no
global reversal, wording/layout change, new evaluation version or historical
recalculation. The configured database compatibility gate remains outstanding;
isolated Development tests apply the additive migrations before verifying saves.

### PPE save error: missing evaluation_version

The application requires migration 005 before version-2 PPE saves can succeed.
The reported missing-column error is schema/deployment drift; entering a remark
does not cause the database failure. Reinspection on 2026-11-06 found both PPE
migrations already installed in the accessible helium/heliumdb public schema;
the ledger records application on 2026-11-05. This connection contains zero
inspection records and is not verified as the LIVE target. The current API
also runs these migrations before listening, using its application database pool.
The known published origin returned HTTP 401
for inspection access. No authenticated LIVE schema/save verification, Production
migration or publication has been performed by this repair.

The migration runner now defaults to read-only inspection and requires an exact
target fingerprint plus a verified readable, protected full backup before applying
the additive PPE migrations. It also validates the retry table's columns and keys,
rejects incompatible partial tables and shares the startup migration lock.
`--evaluation-only` applies only 005 and is sufficient
for the existing deployed save path that reports the missing column. The nullable
integer intentionally has no database default: old answers remain NULL, and the
server explicitly writes version 2 for new answers. Never backfill historical rows.

The prepared retry enhancement also requires additive migration 006, which creates
PPE-only submission receipts without modifying historical records. Updated API and
frontend must be published together after both migrations for retry protection.
The wizard retains its answers, remarks and submission UUID after failure. The API
serializes concurrent retries and returns the saved inspection for the same UUID;
a lost HTTP response cannot create another inspection or corrective-action item.
Changed content under an already-saved UUID returns 409. Missing schema returns
a clear 503 before allocating a parent record. See
[PPE save recovery](docs/ppe-save-recovery.md) for evidence, tests and LIVE handoff.
