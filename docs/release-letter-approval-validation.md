# Development update — creator and submitter self-approval (2026-11-06)

Creators and submitters may approve their own Pending Approval letters through
the existing Approve button. The shared backend eligibility check no longer
compares the actor with the creator/latest submitter, so both detail responses
and the locked approval transaction permit self-approval. The frontend retains
that server eligibility result and replaces the obsolete prohibition text.
Existing account, selected signatory, permission, template/signature, version
and status checks remain. No new buttons, fields, stages or permissions were added.

The normal approval path still renders the PDF, snapshots the template/signature,
sets Approved with the authenticated actor and timestamp, and appends Audit
History atomically. References, counters, old letters, signatures and earlier
audit entries are not migrated or rewritten. No schema migration is required.

Development verification uses an independent temporary PostgreSQL instance on
127.0.0.1:55439, randomly named schemas and synthetic sessions/records. All 27
backend tests and both browser tests passed, including creator and distinct
submitter approval, reference/document preservation, PDF rendering, approval audit
attribution and reopening Approved letters. Existing unauthorized-account,
identity-mismatch and duplicate-approval checks remain covered. Nothing published.
All six official DOCX/private-signature regression tests, workspace typechecking
and API/frontend builds also passed. The frontend build retains existing
nonfatal sourcemap and bundle-size warnings. Configured application databases
were not written to; test records use only the temporary local database.

Earlier dated descriptions below that prohibit self-approval are superseded by
this update; their other workflow behavior remains applicable.

# Current flow — configured signatory selection during Super Admin approval

Super Admin confirmation now offers only the active authorized records from
Approver Settings, shows the selected name/designation and the actual authenticated
administrator, and sends the selected record ID with explicit acknowledgement.
The API rejects arbitrary names, missing/nonexistent/inactive IDs and any attempt
by another role to select on behalf. It locks the chosen configuration, validates
it again, and commits the new signatory snapshot with the approval and audit.

The document snapshot uses the chosen configured name, position and linked ID;
`approved_by` remains the actual actor. The approval event is now
`Super Admin Approval on Behalf of Selected Signatory`, with separate
`documentSignatory` and `systemApprovalActor` objects, reference, time, remarks
and existing signature hash. Earlier audit events remain unchanged.

The chosen signature's original bytes are retained without quality changes.
Configured images that are missing/corrupt or have inconsistent identity mappings
still fail closed. An additional configured signatory with no image is explicitly
approved unsigned and renders its own name/designation with no borrowed signature.
Normal-user account checks, creator/latest-submitter separation, references,
version checks and historical PDF/signature behavior remain protected. No new
migration or production-data operation is required.

Validation passed: workspace type checking, API/frontend builds, 48 combined
backend/account-linking/LOS authorization tests, and both Release Letter browser
suites. All six DOCX/private-signature checks passed across the full run and a
focused rerun of the affected saved-record/layout and image-validation checks.
The tests switch between the two stored signatures on both official templates,
compare retained image bytes exactly, verify printed text and word positions,
and issue an explicitly unsigned synthetic Jason record with no borrowed image.
The production database and deployed application were not modified or published.
Existing nonfatal frontend sourcemap and bundle-size warnings remain.

The following sections document earlier implementation stages; their fixed saved
signatory behavior is superseded by this explicit approval-time selection.

---

# System Super Admin override follow-up

System `super_admin` now bypasses only the missing-account and identity-mismatch
checks when approving another person's pending letter. Other roles retain their
existing account-match requirements. Creator/latest-submitter separation and
active-signatory/template/signature/reference/version checks remain enforced.

The detail response exposes the server-calculated override mode. The UI displays
an explicit authority warning and optional remarks. The API requires override
acknowledgement and derives authority from the authenticated actor, never the
client flag. It preserves the saved selected signatory name/position/account,
records the actual administrator in `approved_by`, and appends an immutable
`Approved by Super Admin Override` event containing both identities, reference,
approval time, remarks and signature information. No schema change or historical
record update is needed.

Regression coverage includes unlinked/mismatched selected accounts, normal-user
and other-admin denial, rejected/pending accounts, explicit confirmation, inactive
signatories, creator/latest-submitter denial, repeated approval, retained signatory
metadata and DOCX signature hashes. Browser acceptance covers the warning, remarks,
actual system-admin session, and preserved selected signatory. All database tests
use isolated schemas on a temporary local PostgreSQL instance.

Validation completed: workspace type checking and production API/frontend builds
passed; Release Letter backend suite 26 passed; both browser suites passed;
DOCX/private signature suite 6 passed; authorization suite 23 passed (some account
linking tests overlap the backend suite). Existing frontend sourcemap and bundle
size warnings remain nonfatal. No production data or deployed application was
changed, and no publication occurred.

---

# Current implementation follow-up — live session account linking

The original Development validation below is historical. Its manually entered
account-ID workflow has been replaced by authenticated account linking. Production
IDs no longer need to be discovered from Development.

The API now runs migrations 005–008 before listening, against its actual runtime
database pool, under an advisory lock and an atomic transaction. Completed scripts
are recorded by checksum and skipped. Existing data is not backfilled or rewritten.
Migration 008 adds only account-link requests and a separate mapping audit table.

Administrator self-linking obtains the ID exclusively from the server session.
For ordinary approvers, an administrator creates a 30-minute invitation; the
approver signs in normally and confirms their session account, then an
administrator reviews and confirms that captured identity. Invitations store only
a token hash, are bound to the selected approver/version, and become unusable on
completion, replacement or expiry. Only administrators can save/unlink mappings.
No typed account ID is accepted. Duplicate active mappings and silent replacement
of an existing different account are rejected.

Approval retains the existing permission, active approver, creator/latest submitter,
version and signature checks. Its audit payload additionally identifies the
configured approver record and authenticated portal/local user ID explicitly.
All verification writes use isolated local PostgreSQL schemas; no deployment,
production mapping, letter approval or historical-data update was performed.

Validation of the follow-up completed successfully:

- Workspace type checking and API/frontend production builds passed.
- Release Letter backend and account-linking/migration tests: 25 passed.
- LOS integration authorization, PPE/inspection backend, DOCX/signature and signed
  revision tests: 37 passed.
- Release Letter browser suites: 2 passed, including administrator self-link/unlink,
  duplicate rejection, separate-session invitation claim and administrator review.
- Dedicated authorization command: 23 passed (overlaps the suites above).
- Built production API smoke test: startup applied packaged migrations 005–008 on
  an isolated database, retained existing PPE rows, became healthy, then restarted
  with the same four migration records and unchanged data.
- Pending-migration rollback, concurrent startup, checksum refusal, invitation
  expiration/staleness, forged IDs, permissions and historical-data preservation
  are covered. Database writes were confined to temporary local test databases.

The expanded settings dialog scrolls within the viewport so both configured
approvers and their review actions remain reachable. Existing nonfatal frontend
sourcemap and bundle-size warnings remain. No application was published.

---

# Release Letter approval — Development validation, 2026-11-05

The Development implementation permits an approved HSE editor to approve a Pending Approval letter when their authenticated account ID matches its selected approver. The creator and latest submitter of that same letter remain blocked, including when selected or holding either administrator role. No separate HSE Super Admin is required for approval.

## Findings and root cause

The selected approver was treated as document signatory metadata rather than an authorization identity. The frontend used separate permission/template/self-approval checks, hid Approve for some users, and explained only self-approval. The API permitted any authorized HSE editor other than the creator/latest submitter; it did not enforce selected approver identity. Correcting a role message alone would leave that mismatch.

Migration 003 originally attempted to associate Dwayne/Faiq with a local account using normalized display names, only when initially seeding the rows. Missing accounts, differing names or accounts created later left `user_id` NULL. Settings exposed no way to correct the account link. Display names cannot safely authorize a workflow.

The configured database was inspected only inside `BEGIN READ ONLY` transactions. It reported `heliumdb`, one account, no Dwayne/Faiq name candidates, both configured approver `user_id` values NULL, one Release Letter, and zero Pending Approval letters. The previously documented reference `2026/LSB/HSE/223` was absent. The configured database is not verified as the affected deployed application's database. These findings establish a mapping gap in the accessible environment; they do not establish the exact cause of an unseen employee's deployed button state. No actual staff session or external Lenog login was available.

The identity chain was inspected in `ssoAuth.ts`, `auth/session.ts` and `middlewares/auth.ts`: validated OIDC issuer/subject maps through `sso_identities` to stable `users.id`; initial email linking requires the portal's `email_verified=true`. Sessions reload the current local account and permissions. The approval rule compares that authenticated stable local account ID with the selected approver's explicit `user_id`, never the name or unverified client email. No SSO behavior or staff role was changed.

## Implementation

Detail responses contain server-calculated approval eligibility, the authenticated account ID, and a specific failure reason. The frontend uses that result, displays Approve for pending letters even when unavailable, and explains missing/inactive mappings, account mismatch, self-approval, permissions, unavailable templates/signatures, missing references, in-progress work, and changed account identity. Approval checks the same eligibility again while holding the letter row lock. It locks the selected configuration against concurrent reassignment for the duration of approval. Version checking still rejects stale requests.

Approver Settings now accepts an explicit existing HSE account ID. Administrator configuration does not grant login, account approval, module access or role permissions. Fresh seeds no longer infer identity from names. Reapplying the SQL preserves all existing mappings and administrator edits through `ON CONFLICT DO NOTHING`; no backfill, existing-database migration or broad schema push was performed.

Approval saves Approved status, actual actor ID and approval time, selected name/designation and, for official DOCX letters, private signature bytes/dimensions/hash in the existing document JSONB. The Approved audit entry includes actor identity, selected name/designation, approval timestamp and signature hash. The status, snapshot and event commit together. Raw signature bytes are omitted from API documents and redacted audit snapshots. New issuance uses the retained approval signature with an integrity check. Historical letters without that snapshot retain the existing signature-loading path. Existing issuance authorization and document locking remain in place; Draft/Pending PDFs remain unsigned.

## Files changed for this repair

- `artifacts/api-server/src/lib/release-letter-service.ts`: shared eligibility, selected identity authorization, explicit mapping updates, signature retention and audit attribution.
- `artifacts/api-server/src/lib/release-letter-document.ts`: private approval signature snapshot type and redaction.
- `artifacts/data-app/src/pages/hse-release-letters.tsx`: authoritative button eligibility, visible reasons and account mapping settings.
- `artifacts/data-app/src/lib/release-letters-api.ts`: eligibility response and mapping request types.
- `lib/db/migrations/003_release_letter_approvers.sql`: fresh seeding without name-based account inference; existing records are untouched on rerun.
- `lib/db/src/schema/hseReleaseLetterApprovers.ts`: clarify the identity mapping and permission boundary; no schema alteration.
- `artifacts/api-server/src/lib/release-letter-approval.browser.test.ts`: new separate-session identity regression.
- `artifacts/api-server/src/lib/release-letter.browser.test.ts`, `release-letter.test.ts`, `release-letter-docx.test.ts`: explicit selected accounts and signature/audit/preservation coverage.
- `artifacts/api-server/package.json`: include the new regression in the browser test command.
- `README.md` and this report: current approval contract, findings and validation.

The preexisting changes in `docs/release-letter-signatures.md` and untracked `scripts/inspect-live-release-letters.browser.js` were left intact and are not part of this repair.

## Development tests

All writes used a new temporary PostgreSQL instance at `127.0.0.1:55439`, separate from the configured application database. Tests created random isolated schemas and removed them afterward. No public Release Letter, official running-number counter, existing signature image or existing audit record was altered.

| Check | Result |
| --- | --- |
| Release Letter backend suite | 23 passed |
| Browser suites | 2 passed |
| Official DOCX/PDF and private signatures | 6 passed |
| Workspace typecheck, API build and frontend build | Passed |
| Git whitespace/error check | Passed |

The new browser test creates separate database-backed users and opaque sessions through the actual `createSession` implementation, uses production `attachUser`, `requireAuth` and view-only middleware, and opens the real Development frontend. It includes a submitter, ordinary-editor Dwayne, ordinary-editor Faiq, an HSE administrator with the same name as Dwayne, and a reader. Synthetic OIDC links and reserved `.invalid` emails are used; this does not claim real employee SSO acceptance.

Verified behavior includes approval through the UI by each selected Dwayne/Faiq account; correct status/actor/name/designation/time/audit persistence; denial of a same-name administrator and a forged client approver ID; successful matching after changing an account's display name; missing/inactive mapping reasons; immediate permission revocation from the current database row despite an existing session; creator and distinct latest-submitter denial despite being selected; exact self-approval reason beside the disabled button; repeated approval rejection; unchanged audit history on denial; and unchanged account roles/module grants. Official-template tests verify retained signature bytes against their SHA-256 hash, matching audit hash/time, no raw-signature API disclosure, both document templates, and immutable issued PDFs. Existing tests retain coverage of counters, references, migration rollback/repeatability, soft deletion/recovery and immutable audits.

Commands used, with the existing Vite Development server on port 24452:

```bash
APP_DATABASE_URL=postgresql://runner@127.0.0.1:55439/postgres pnpm --filter @workspace/api-server test:release-letters
APP_DATABASE_URL=postgresql://runner@127.0.0.1:55439/postgres pnpm --filter @workspace/api-server test:release-letters:browser
APP_DATABASE_URL=postgresql://runner@127.0.0.1:55439/postgres pnpm --filter @workspace/api-server test:release-letters:docx
PORT=24452 BASE_PATH=/ pnpm build
```

Existing frontend sourcemap and bundle-size warnings were nonfatal. No publication or production-data operation occurred.

## Remaining real-account verification

The accessible database has neither affected staff account, so their true portal-linked HSE IDs cannot be safely assigned here. Before real employee acceptance, verify Dwayne's and Faiq's `/api/auth/me` IDs and existing OIDC account links in the intended Development environment, then link those IDs through Approver Settings. Do not guess IDs from display names or use upstream portal numeric IDs in place of the mapped local `users.id`. Confirm approved account status and existing HSE edit access. The mapping is a data prerequisite; it does not require promoting either approver to HSE Super Admin.

No production mapping or deployment is authorized by this repair. Production remains unchanged and unpublished.
