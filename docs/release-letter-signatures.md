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

1. Verify the deployed database target and run `node scripts/migrate-release-letter-revisions.mjs` against that target. It transactionally applies **only** migration 007; it does not update original letters or rerun unrelated migrations. Without it, original exports remain available and revision creation shows a setup message.
2. Deploy the API and frontend together with the existing Replit flow and both private assets. The converter Nix package now includes `lenog-release-pdftotext` from Poppler; the existing post-build hook checks that locator, LibreOffice, all four Times New Roman faces and both private JPEGs. This new revision workflow needs a new deployment. No deployment was performed here.
3. Authenticate as an authorized HSE administrator and check runtime configuration/diagnostic output in Production. If either asset is unreadable, correct the private deployment asset/permissions and rerun the check. Do not move assets to a public folder.
4. For each listed issued record, inspect the original PDF and saved signatory, verify documented signatory consent/delegation covering that historical letter, then explicitly Generate Signed Revision. Preserve the original and review the revision using all three export actions. Draft/pending records remain unsigned until normal authorized issuance.

A Production signature asset failure, stale application deployment or signatory mismatch cannot be ruled out until the authenticated check is available. Historical unsigned stored PDFs require **authorized signed revisions**, even after assets and code are correct; another republish alone cannot sign them.
