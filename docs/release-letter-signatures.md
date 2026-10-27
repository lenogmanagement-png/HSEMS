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

Previously issued PDFs continue to return their stored bytes for preview, download and print. Missing signature files do not trigger regeneration. For a correction, an authorized administrator must void the original with a reason referencing the replacement, create a new letter with a distinct running number referencing the original in the controlled reissue record, obtain independent approval and fresh applicable signatory authorization, and issue it through the same workflow. The original record, number, PDF and audit trail remain preserved. There is no automatic bulk signing or reissue.

Missing/corrupt images produce a separate signature configuration warning without disabling draft editing, saving or unsigned previews. Issuance rechecks the selected file on every request. Existing issued PDFs remain available.

## Development verification

Tests use synthetic personnel and explicit synthetic authorization references in isolated PostgreSQL schemas. They do not grant actual signatory permission or issue production letters. Generated signed samples are private review artifacts at `artifacts/api-server/.cache/release-letter-samples/` and are excluded from publishing by `.cache`.

Commands:

```sh
pnpm --filter @workspace/api-server run test:release-letters
pnpm --filter @workspace/api-server run test:release-letters:docx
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
| DOCX conversion, original template preservation, fonts, pagination and JPEG configuration tests | 6 passed |
| Official-template browser suite, including all four signed combinations | Passed; no browser page errors |
| Missing/corrupt files, unmatched name/designation, missing/false consent confirmation | Rejected with configuration/authorization errors |
| Unissued previews | Unsigned; existing draft watermark retained |
| Issued preview/download/print | Identical stored PDF bytes; voiding retains original stored bytes |
| Direct Vite filesystem request to each private JPEG | HTTP 403 |
| TypeScript checks and complete application build | Passed with existing Vite bundle-size advisory |
| Deployment converter, four Times New Roman faces and private JPEG preflight | Passed |

All four rasterized samples were visually reviewed. No original Word templates or operational database records were changed; no database migration is required. Deployment files and preflight are ready for a separately approved publish. Production itself has not been published or tested by this change.
