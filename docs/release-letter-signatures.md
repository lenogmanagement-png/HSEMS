# Release Letter handwritten signatures

The existing files are at the project-root-relative paths below. Keep their names unchanged:

- `server/private/release-letter-signatures/02 Dwayne_LSB.jpg` — Dwayne Marshall Labangka, Chief Project Officer, 346 × 128 JPEG.
- `server/private/release-letter-signatures/03 Faiq_LSB.jpg` — Muhammad Fa'iq Aim Bin Jusnih, Assistant Operation Manager, 445 × 296 JPEG.

The server resolves these paths relative to its package, independent of its working directory. The files are not served by an API or copied into the web application. Vite denies `server/private/**`, including requests through `/@fs`. The publishing ignore file explicitly retains the originals; the existing post-build hook now runs `node scripts/check-release-letter-signatures.mjs` and fails if either is absent or cannot be decoded. These are deployment assets, not runtime uploads. Keep both originals in the source/deployment snapshot; a deployment cannot recover assets omitted from its source.

## Authorization and issuance

Selecting the existing Document Signatory dropdown populates printed name/designation only. Draft, Pending Approval and Approved previews remain unsigned. The existing independent workflow approval and HSE administrator issuance permissions still apply.

For issuance using the official DOCX templates, the administrator must enter a reference to documented signatory permission and explicitly confirm they verified that permission covers applying this signature to this approved letter. Retain the actual signed consent or written delegation in the organization's controlled records and enter its retrievable reference. This is an issuer attestation; the application does not verify the contents of external consent records or create permission on behalf of a signatory. Do not enter a reference unless that consent exists and applies to this issuance.

The server verifies the approval record, current active signatory configuration and exact name/designation mapping, and fully decodes the private JPEG before signing. The issuance audit records the authorization reference, confirmation, issuer ID, approved version and approval actor/time, signatory identity, exact filename and SHA-256 hash. Issuance and its audit entry are committed together. Failure leaves the letter unissued.

Images are embedded into a temporary DOCX during issuance and float inside the original blank signature space above the signature line and printed name/designation. The image is limited to 140 × 32 points while retaining its proportions. No original Word template is edited. LibreOffice may downsample the JPEG when exporting; image proportions and text positions are verified by tests. All existing Times New Roman/font and A4 checks remain in force.

Previously issued PDFs continue to return their stored original bytes by default. Missing signature files and republishing do not trigger regeneration. For signature-only corrections, use **Generate Signed Revision** on an Issued letter: enter a reason, a retrievable documented authorization/delegation reference, and explicitly confirm permission. The application uses the saved historical signatory name/designation and overlays the image on a separate copy of the retained PDF. It does not refresh historical details from today's dropdown or rerender the letter from a newer template.

The new immutable `hse_release_letter_signed_revisions` table retains the revision PDF and its hash, original hash, authorization reference, reason, signatory identity, responsible user and timestamp. Audit History receives a corresponding entry in the same transaction. No original letter field, reference, issued/approved date, manpower snapshot, approval history entry or original PDF is updated. A small top-margin revision identifier distinguishes the copy. Each additional revision starts from the retained original; signatures never accumulate from earlier revision copies. An original with recorded signing at issuance is rejected to avoid double signing.

The **PDF version for preview, download and print** selector explicitly chooses Original issued PDF or a retained signed revision. After generation the new revision is selected; reopening a letter starts with its original. Existing API clients without a revision parameter continue to receive the original. Revision exports are audited and use `Cache-Control: no-store`. Voiding the letter watermarks original and revision exports without changing either stored PDF. No signed revisions are permitted for Draft, Pending Approval, Approved, Voided or deleted records. Changes to letter content require the existing separate approval/reissue process; this feature only adds an authorized signature to the original content.

Missing/corrupt images produce a separate signature configuration warning without disabling draft editing, saving or unsigned previews. Issuance rechecks the selected file on every request. Existing issued PDFs remain available.

## Development verification

Tests use synthetic personnel and explicit synthetic authorization references in isolated PostgreSQL schemas. They do not grant actual signatory permission or issue production letters. Generated signed samples are private review artifacts at `artifacts/api-server/.cache/release-letter-samples/` and are excluded from publishing by `.cache`.

Commands:

```sh
pnpm --filter @workspace/api-server run test:release-letters
pnpm --filter @workspace/api-server run test:release-letters:docx
pnpm --filter @workspace/api-server run test:release-letters:revisions
RELEASE_BROWSER_OFFICIAL_TEMPLATES=true pnpm --filter @workspace/api-server run test:release-letters:browser
PORT=24452 BASE_PATH=/ pnpm run build
node scripts/check-release-letter-signatures.mjs
bash scripts/check-release-letter-converter.sh
```

The browser suite expects the existing Development Vite server on port 24452 and Chromium at `/repl/tools/bin/chromium`. Print validation checks the PDF endpoint, popup and printable PDF; physical printer output remains browser/device dependent.

Publishing is a separate action and has not been requested or performed.

### Results — 27 October 2026

| Check | Result |
| --- | --- |
| Dwayne, Template 1 | Passed: image, proportions, unchanged text coordinates, preview/download/print |
| Dwayne, Template 2 | Passed: image, proportions, unchanged text coordinates, preview/download/print |
| Faiq, Template 1 | Passed: image, proportions, unchanged text coordinates, preview/download/print |
| Faiq, Template 2 | Passed: image, proportions, unchanged text coordinates, preview/download/print |
| Existing lifecycle, numbering, audit, persistence and permissions tests | 23 passed |
| Historical signed revisions, original row/bytes preservation, duplicate concurrency, authorization, revision immutability and fail-closed locator | 2 tests passed across both signatories and templates |
| DOCX conversion, original template preservation, fonts, pagination and JPEG configuration tests | 6 passed |
| Official-template browser suite, including new issuance and historical signed revisions for all four combinations | Passed; original and revision preview/download/print selected and tested; no browser page errors |
| Missing/corrupt files, unmatched name/designation, missing/false consent confirmation | Rejected with configuration/authorization errors |
| Unissued previews | Unsigned; existing draft watermark retained |
| Issued preview/download/print | Identical stored PDF bytes; voiding retains original stored bytes |
| Direct Vite filesystem request to each private JPEG | HTTP 403 |
| TypeScript checks and complete application build | Passed with existing Vite bundle-size advisory |
| Deployment converter, four Times New Roman faces and private JPEG preflight | Passed |

All four rasterized samples were visually reviewed. No original Word templates or operational database records were changed; the signed-revision feature requires additive migration 007. Production has not been published, migrated or authenticated by this change.


## Investigation of existing records and Production readiness

The exact server behavior responsible for retained unsigned output is the `issued_pdf` branch in `ReleaseLetterService.pdf()`: preview, download and print return the stored official PDF without running the converter or reading the signature files. Uploading JPGs, changing a template or republishing cannot update that snapshot. Cache-Control is already no-store. The first integration intentionally signed only future authorized issuance, so it had no path for historical signed revisions; this change supplies that missing path.

The workspace's accessible configured database identifies as heliumdb and contains none of the four requested references: `2026/LSB/HSE/219`, `2026/LSB/HSE/221`, `2026/LSB/HSE/223`, `2026/LSB/HSE/224`. The known published origin `https://hse-management-system.replit.app/api/hse/release-letters/config` returned HTTP 401 without a staff session. Therefore the actual Production asset filesystem, deployed integration version, converter, database target, four original PDFs and signing audit entries **remain unverified**. Local asset success does not establish Production asset availability. No live records were signed or modified.

For direct evidence run this metadata-only, read-only command **inside the actual deployed API environment**, using its existing database configuration:

```sh
node scripts/inspect-release-letter-signatures.mjs
```

It reports readability, dimensions and hashes for both exact filenames, availability of the converter and PDF text locator, revision-schema readiness, and the four references' stored-PDF/signing-audit metadata. It does not output manpower details, image bytes, PDF bytes or credentials. The same deployed authenticated `/api/hse/release-letters/config` reports `signatureIntegrationVersion: "signed-revisions-v1"`, `signatures.files`, `revisionsReady` and `revisionConverterError` after this deployment. Signature files themselves have no public route.

The confirmed workspace originals are:

| File | SHA-256 |
| --- | --- |
| `02 Dwayne_LSB.jpg` | `b03553a068972e84438bbdf072327fb4b2927d502affed9fa30b499d428fa95c` |
| `03 Faiq_LSB.jpg` | `57ea08c5aa0893196d9a86af405a278a5736d287c9cb33a6f2fb564eaabe6fc1` |

Required release steps, to be performed separately after review:

1. Before any Production database change, verify the actual deployed database target and its recovery arrangements: record a current backup/restore-point identifier and UTC timestamp, confirm it covers that same database (including original PDFs and audit), confirm the restore procedure and responsible owner, and verify that the recovery point is accessible. A workspace test or readable backup archive alone does not establish Production restore readiness. These Production recovery facts remain unverified; do not apply the migration while this gate is unresolved. After verification, run `node scripts/migrate-release-letter-revisions.mjs` against that target. It transactionally applies **only** migration 007; it does not update original letters or rerun unrelated migrations. Without it, original exports remain available and revision creation shows a setup message.
2. Deploy the API and frontend together with the existing Replit flow and both private assets. The converter Nix package now includes `lenog-release-pdftotext` from Poppler; the existing post-build hook checks that locator, LibreOffice, all four Times New Roman faces and both private JPEGs. This new revision workflow needs a new deployment. No deployment was performed here.
3. Authenticate as an authorized HSE administrator and check runtime configuration/diagnostic output in Production. If either asset is unreadable, correct the private deployment asset/permissions and rerun the check. Do not move assets to a public folder.
4. For each listed issued record, inspect the original PDF and saved signatory, verify documented signatory consent/delegation covering that historical letter, then explicitly Generate Signed Revision. Preserve the original and review the revision using all three export actions. Draft/pending records remain unsigned until normal authorized issuance.

A Production signature asset failure, stale application deployment or signatory mismatch cannot be ruled out until the authenticated check is available. Historical unsigned stored PDFs require **authorized signed revisions**, even after assets and code are correct; another republish alone cannot sign them.


## Final deployment readiness review — 27 October 2026

**Application package ready; Production clearance pending external verification.** No Production migration, publish, or LIVE signed revision was performed during this review.

| Requirement | Final evidence / status |
| --- | --- |
| Migration 007 is additive | Creates only the signed-revision table, its sequence/constraints and its immutability function/trigger. No data UPDATE/DELETE, original-table ALTER, counter changes or audit rewrites. |
| Migration 007 is repeatable | Rerun twice transactionally against populated isolated test tables. All original letter rows/PDF bytes, running-number counters, audit entries and signed-revision rows remained exactly equal before/after; immutability enforcement still rejected updates afterward. Applies to the expected schema; actual Production schema still needs inspection. |
| Final original/revision browser acceptance | Passed for both signatories × both manpower templates: authorization controls, original/revision selection, Preview PDF, Download PDF and Print PDF; no browser page errors. Print checks validate the printable PDF and popup, not a physical printer. |
| Backend and frontend | Complete typecheck and API/frontend build passed for the same checkout. Production must use the Production environment settings and publish both together through the existing Replit deployment. |
| Both private signature files | Tracked at `server/private/release-letter-signatures/` with the exact filenames and previously recorded hashes; full JPEG decoding passed. This is the inspected absolute location behind the user's `private/release-letter-signatures/` path. |
| Assets in deployment | `.replitignore` explicitly retains both originals and migration 007; the existing post-build hook validates both JPGs and converter dependencies. The application resolves files relative to the API package, not the process working directory. No public image route is introduced. |
| Private web access | Direct Vite `/@fs` requests to both signature JPGs returned 403; private generated samples are also denied. Actual Production runtime permissions remain a post-deployment verification item. |
| Authorization and retained history | Existing administrator permission, nonempty documented consent/delegation reference, explicit confirmation and revision reason required server-side. The issuer must verify the actual permission document; the reference does not manufacture signatory consent. The new PDF, original PDF hash, reason, responsible user, timestamp and audit entry are separately retained. |
| Existing Issued records | Uses the original PDF and saved signatory name/designation, including records without a configured signatory ID. No manpower re-entry, date/reference changes or current-roster refresh required. |
| Production recovery | **Unverified/blocking before database changes:** no accessible provider backup/restore-point evidence, recovery timestamp, restoration owner/procedure or verified LIVE database target. |
| Authenticated Production inspection | **Unavailable:** known Production config endpoint returned 401; workspace database has none of references 219, 221, 223, 224. It is not evidence of their LIVE state. |

For application rollback, retain the additive revision table and all original/revision documents, and restore the prior application version. Do not delete revision records or roll back by dropping tables. Any database recovery must follow the verified Production provider procedure, with the recorded recovery owner handling writes created after the chosen recovery point. No rollback or restore operation was performed.

Once the recovery gate and actual target are verified, apply only 007, publish both application components and the retained assets, and run the read-only deployed inspection command. Authenticated runtime config must show `signatureIntegrationVersion="signed-revisions-v1"`, both `signatures.files[].readable=true`, `revisionsReady=true`, and `revisionConverterError=null`.

Then an authorized administrator can explicitly generate and validate a signed revision for each intended LIVE letter, after checking its consent/delegation. Until those revisions are generated and their original/revision exports verified, no claim that existing LIVE letters are signed is justified.

## LIVE investigation after republishing — 27 October 2026

This inspection fetched the published application directly; no Development tests were run.

- The LIVE homepage serves `/assets/index-DTgVE3NI.js`. The downloaded asset is 2,084,139 bytes with SHA-256 `641d2b41b9cea9e2f79716e669744027df7f649d9bff340d69bf804d8939190c`, and is byte-for-byte identical to the built frontend containing Generate Signed Revision, the revision POST endpoint, consent confirmation and the original/revision export selector. **The revision frontend is published.**
- LIVE `/api/healthz` returned HTTP 200 with `{"status":"ok"}`. This verifies backend responsiveness, not its deployed revision implementation.
- LIVE `/api/hse/release-letters/config` returned HTTP 401 with `{"error":"Not authenticated"}`. Consequently, actual Production migration readiness, backend integration version, private file readability and the four records remain unverified. HTTP 401 is an authentication boundary, not evidence that migration 007 is absent or that the revision endpoint is missing.
- The available Replit CLI has no Production deployment/shell command. Its secret-name list contains session/SSO configuration only; no Production database connection or authorized staff session is available. Session/SSO secrets were not retrieved or used to manufacture a staff session.
- No Production database change, signature application, revision generation, publication or local test run was performed in this investigation. No LIVE letter is claimed signed.

The immediate administrator action is to sign into the **published app** as an authorized HSE administrator and open `/api/hse/release-letters/config` in the same browser. Check these fields:

| LIVE field | Required value / action |
| --- | --- |
| `signatureIntegrationVersion` | `signed-revisions-v1`; if absent, inspect/update the deployed backend rather than rebuilding the already confirmed frontend. |
| `permissions.administer` | `true`; otherwise an existing authorized HSE administrator must perform this operation. |
| `revisionsReady` | `true`; if false, first verify the actual Production database and its current recovery protection, then apply only migration 007 using `node scripts/migrate-release-letter-revisions.mjs` in that deployed environment. Do not run the command against the workspace database as a substitute. |
| `signatures.ready` and both `signatures.files[].readable` | `true`; if false, inspect/correct the actual deployed `server/private/release-letter-signatures/` files and their read permissions. Keep them private. |
| `revisionConverterError` | `null`; otherwise correct the deployed Nix converter dependency identified in the error. |

For a single read-only check of config plus references 219, 221, 223 and 224, an administrator can paste `scripts/inspect-live-release-letters.browser.js` into the console of the signed-in LIVE browser. It uses that browser's existing authentication and prints only configuration and record/revision metadata; it makes no mutations and outputs no manpower data, passwords, tokens or PDF bytes. Sharing its output allows the exact Production blocker to be distinguished without providing credentials.

Once those checks pass, open each existing Issued record and click Generate Signed Revision. The administrator must verify applicable documented consent/delegation, enter its reference and a reason, and explicitly confirm permission. After successful generation, select Signed revision 1 (or the returned revision number), verify the handwritten signature in Preview, Download and Print, and confirm Original issued PDF remains selectable and unchanged. No manpower re-entry or historical edits are required. If the button is disabled, the configuration response above identifies the gating setup failure; do not assume another republish will fix it.
