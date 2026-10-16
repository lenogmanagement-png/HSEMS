# LENOG Release Letter templates

The active provider reads the uploaded originals from the repository's
`server/templates/release-letters/` directory, anchored independently of the
server's working directory:

- `single-manpower.docx`: exactly one worker.
- `multiple-manpower.docx`: two to 250 workers. The original upload's spelling,
  `mulitple-manpower.docx`, is accepted as a fallback; the correctly spelled
  file takes precedence. Neither original is modified.

Both originals were inspected in development on 2026-10-16. They use portrait
A4, one-inch margins, Times New Roman body text, an image letterhead with the
LENOG logo and company/contact information, a four-column table (No, Name,
NRIC, Position), and blank signature/name/designation paragraphs. The original
validity sentence is red; this formatting is intentionally retained. Original
wording, including its existing spelling and grammar, is otherwise retained.

## Working-copy mapping

`src/lib/release-letter-docx.ts` validates the known structure and creates a
working DOCX in memory. It adds these tokens only to the designated fields:

- `{reference}`, `{letterDate}`, `{effectiveDate}`
- `{effectivePeriod}`, `{validityExpiry}`
- `{approverName}`, `{approverPosition}`
- One prototype personnel row: `{number}`, `{fullName}`, `{icNumber}`, `{position}`

There are no tokens in the uploaded originals. Layout changes that invalidate
this mapping fail with an error, rather than producing a replacement letter.
The row is cloned with its table/cell/paragraph formatting; row heights can
grow, each worker stays together, headers repeat, and Word handles pagination.
The signature block stays together. All other ZIP entries, including images,
relationships, theme, styles, and company letterhead, remain byte-identical.

The one required wording adjustment in the working copy is:

> This letter is valid for a period of {effectivePeriod} from {effectiveDate}, expiring on {validityExpiry}.

This replaces the original fixed one-month-from-issuance statement, which
conflicts with the existing configurable calendar-day form. Effective Date
counts as day one; expiry = Effective Date + period - 1. Dates use DD/MM/YYYY.
Review this sentence and both generated sample PDFs before production release.

## Converter and fonts

The checked initial environment had pdf-lib and Poppler, but no DOCX converter.
Generation uses PizZip and an XML DOM to edit the package, then LibreOffice
Writer to lay out the DOCX and export PDF locally; no document data is sent to
an external conversion service. pdf-lib applies the draft/void watermark only.
Every output page must be portrait A4. Each conversion has a private temporary
directory, an isolated LibreOffice profile, a timeout, and cleanup on failure.

Run `bash scripts/setup-release-letter-converter.sh` from the repository root
for Development. Both that script and `replit.nix` use
`scripts/release-letter-converter.nix`: an immutable LibreOffice/Fontconfig
package with Microsoft's original Core Fonts installed through Nix. The Core
Fonts EULA permits installation and use; review its terms at
https://corefonts.sourceforge.net/eula.htm. The package retains the EULA;
no proprietary font files are committed, renamed, or served as web fonts.
This is the legacy Core Fonts release, not a license to copy fonts from Windows.

The `lenog-release-libreoffice` and `lenog-release-fc-match` wrappers share an
explicit Fontconfig search list pointing at Nix dependencies. Neither relies on
workspace `.local`, user font aliases, or warm caches. The previous setup copied
fonts into `.local`, which `.replitignore` excludes from deployment; the previous
`replit.nix` supplied only LibreOffice and Liberation fonts. This allowed local
conversion to pass while Live blocked Times New Roman substitution.

The existing `.replit` post-build hook now verifies the converter and all four
Times New Roman faces before retaining its existing `pnpm store prune` step.
Dependency failure blocks publication. No startup download or database migration
is required. Refresh Replit's Nix dependencies before building/publishing.
`LIBREOFFICE_BIN` selects another LibreOffice executable within the wrapper,
retaining the same Fontconfig environment. `RELEASE_LETTER_FC_MATCH_BIN` is an
optional diagnostic matcher override and must use that same configuration.
Font validation remains mandatory. Other scripts/languages may require additional
licensed glyph fonts before their PDFs are reviewed.

Before publishing, run `PORT=24452 BASE_PATH=/ pnpm run build`,
`bash scripts/check-release-letter-converter.sh`, and
`pnpm --filter @workspace/api-server run test:release-letters:docx`.
With Vite running on 24452, run
`RELEASE_BROWSER_OFFICIAL_TEMPLATES=true pnpm --filter @workspace/api-server run test:release-letters:browser`
to exercise both official templates and the Preview PDF button with synthetic
records in an isolated test schema. Generated review PDFs are under
`artifacts/api-server/.cache/release-letter-samples/`; original DOCX files and
previously saved/issued PDFs are unchanged. Tests inspect embedded regular/bold
Times New Roman, reject substitution, check all letter fields, and expand the
personnel table to 35 rows. A local production build is not a Live verification:
publish only after review, then repeat authenticated previews on Live and after
an instance restart. Do not copy Development data to Production.

## Workflow and compatibility

- New and edited drafts have Preview PDF; it renders current form data without
  saving or issuing it and always carries `DRAFT - NOT ISSUED`.
- Save Draft uses the existing document JSON and database tables; no schema
  migration is needed. Saved records can generate previews again.
- Approver selection uses the independent `hse_release_letter_approvers`
  configuration. Migration `003_release_letter_approvers.sql` seeds Dwayne
  Marshall Labangka (Chief Project Officer) and Muhammad Fa'iq Aim Bin Jusnih
  (Assistant Operation Manager). It links an existing Users record only on an
  unambiguous normalized full-name match. It never creates/changes login
  accounts and does not filter signatories by login status or company type.
- HSE super admins and super admins can manage names, designations and active
  status through **Approver Settings** and the protected `/approvers` API.
  Updates use optimistic versions and record the updating administrator/time.
- Each saved letter keeps `approverRecordId` (configuration record), legacy
  `approverId` (linked Users ID when applicable), full name and designation in
  its existing document JSON. A new selection/save/form preview resolves the
  server's current configuration. Reopening and exporting a saved record
  preserves its saved snapshot; approval resolves and snapshots current settings.
  Old records and issued PDF bytes are not migrated or rewritten.
- Selection grants no workflow privileges, approval or signature. Actual
  approval remains a separate authorized action by a different administrator.
  No handwritten or digital signature is inserted.
- Uploaded DOCX files do not contain a numbering configuration. Enter a unique
  Running Number before approval; no official prefix is invented. The existing
  verified PDF-manifest provider and its numbering rules remain supported when
  explicitly configured. Previously approved/issued records retain their saved
  snapshots and original numbering behavior.
- Approval stores the working DOCX bytes in the existing `template_pdf` bytea
  column with `template_snapshot.format = "docx-v1"`. The historical column name
  remains for compatibility. Old PDF snapshots still render with the PDF adapter.
- Issuance saves the final PDF bytes in `issued_pdf`. Later downloads and prints
  use these immutable bytes, independent of current templates/fonts/approvers.
  Existing permission, separate approver, version, audit and void controls remain.
- Download PDF and Print PDF remain issuance-only under existing permissions.
  Any browser PDF viewer can also export its visibly watermarked draft preview.

## Development checks and review samples

- `pnpm run typecheck`
- `PORT=24452 BASE_PATH=/ pnpm run build` (build only; does not deploy)
- `pnpm --filter @workspace/api-server run test:release-letters`
- `pnpm --filter @workspace/api-server run test:release-letters:docx`
- `pnpm --filter @workspace/api-server run test:release-letters:browser`

The DOCX test writes synthetic review PDFs under
`artifacts/api-server/release-letter-samples/`: single, multiple (two workers),
and multiple (35 workers). Tests verify field text, A4, expanding pagination,
missing-template messages, and byte-for-byte preservation of original package
parts. Integration tests use disposable database schemas, never existing
letter rows. Samples are development artifacts and excluded from deployment.

No production publication is authorized until the document owner reviews and
approves the generated output.

## Approver configuration correction (development)

The previous Users query required `company_type = lenog`, `status = approved`,
and a complete Dwayne/Faiq name token. It excluded Fa'iq and any authorized
signatory without a matching login account. The connected development database
had no matching accounts. The new configuration removes these dependencies.

Migration 003 is additive and idempotent: rerunning it does not overwrite
administrator edits or touch existing Users/letters/manpower/audit/counters.
Apply it explicitly to the development database; no global `db push` is needed.
Do not run it against production or publish until authorized. Development
before/after fingerprints verified the existing tables were unchanged.

Review samples `approver-dwayne-DRAFT.pdf` and `approver-faiq-DRAFT.pdf` use
synthetic manpower with the configured signatory names and designations.
Tests cover both browser selections, designation auto-fill, save/reopen/PDF,
settings permissions, inactive options, account reuse regardless of login status,
optimistic updates, repeat migration and historical snapshot preservation.
