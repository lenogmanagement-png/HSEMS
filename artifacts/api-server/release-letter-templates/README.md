# Official Release Letter originals

No official release-letter template has been found or installed. Do not add a
fabricated layout here. Approval and issuance intentionally fail closed.

Required inputs from LENOG's document owner:

- Template 1: original single-person letter, including all official wording,
  letterhead, signature arrangement and blank variable fields.
- Template 2: original multiple-person letter and approved continuation page
  for personnel lists exceeding one page.
- Assigned Release Letter reference prefix; continuous versus monthly sequence.
- Confirmation of the effective-period rule. The current editor explicitly uses
  inclusive calendar days: Effective Date + days minus one = Validity Expiry.

After reviewing the originals, provide portrait A4 source PDFs with the official
static content intact and map the blank fields in `manifest.json`. PDFs are
overlaid, not recreated. Do not accept an arbitrary uploaded PDF as an official
template. Verify wording, letterhead, signatures, field placement and continuation
pagination against the original before recording verification metadata.

The manifest has these properties (validated by `src/lib/release-letter-pdf.ts`):

- `verifiedBy`, `verifiedAt`
- `referencePrefix`, `sequenceMode` (`continuous` or `monthly`)
- `effectivePeriodConvention`: `inclusive_calendar_days`
- `templates`: keys `1` and `2`, each containing:
  - `version`, relative `pdfFile`, SHA-256 `sha256`
  - `fields`: `{ key, page, x, y, width, fontSize }`; zero-based pages, PDF
    points measured from bottom-left. Required keys: `reference`, `letterDate`,
    `effectiveDate`, `effectivePeriod`, `validityExpiry`, `approverName`,
    `approverPosition`; place the last two in the approval/signature section
    of both templates. Template 1 also needs
    `fullName`, `icNumber`, `position`.
  - Template 2 `personnel`: `{ page, y, rowHeight, capacity, columns }`.
    Columns contain `{ key, x, width }` for `number`, `fullName`, `icNumber`,
    `position`. The first `y` is the first row's baseline.
  - Optional `continuation`: `pdfFile`, `sha256`, `fields`, and `personnel` for
    an original one-page continuation PDF. This is mandatory when a letter
    exceeds the first page's personnel capacity.

All pages must be portrait A4. Overlong/unsupported text and out-of-page fields
block output rather than silently truncate a worker's name or IC. Standard
Helvetica is currently supported; originals requiring another font need an
approved font adapter before issuance. Dates render DD/MM/YYYY and the period
renders as calendar days; verify those formats against the supplied originals.

Approval snapshots the verified template bytes and mapping into PostgreSQL.
Issuance stores its generated PDF in PostgreSQL. Later template edits never
rewrite an issued PDF, and an approved letter uses its approved template version.
Unissued previews and voided exports are watermarked.

Manual Running Numbers (for example `2026/LSB/HSE/216`) are reserved when a
draft is saved and appear in previews and issued PDFs. Leaving the field blank
retains the configured automatic numbering on issuance. Manual approver name
and position are document details, independent of the authenticated user who
performs approval. Existing issued PDFs remain unchanged. An old approved
snapshot missing signature field mappings must return to Draft and be approved
with an updated verified template before newly entered approver details can render.
