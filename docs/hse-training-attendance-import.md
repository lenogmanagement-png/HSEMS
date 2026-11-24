# HSE Training attendance improvement — completion report

Implemented in the development source on 2026-11-24. No publishing, production record writes, data reset or SSO secret changes were performed. All write tests use synthetic records in disposable PostgreSQL clusters, with both application database environment variables directed to those clusters.

## QR root cause and configuration

The QR button is disabled because `HSE_PUBLIC_APP_URL` is missing in development. Production's environment value cannot be inspected through the available tools and remains unknown.

Verified published origin: `https://hse-management-system.replit.app`. Its anonymous public Training API and mobile attendance route now work through to invalid-token feedback, while internal Training APIs still require login. No production attendance token was generated or submitted. Configuration steps, evidence and the distinction between development and production are recorded in [QR configuration](hse-training-qr-configuration.md).

The existing fail-closed URL validation and public/staff route separation are retained. Production needs the environment-specific manual configuration described in that document. Development is not pointed at production; tests use a reachable isolated loopback frontend.

## Features implemented

- **Import Attendance** sits beside **Export Attendance (CSV)** and **Add Manual Attendance** in the selected training's attendance panel.
- Upload CSV or Excel `.xlsx`, maximum 2 MB, one worksheet and 1,000 participant rows. A downloadable CSV template opens in Excel and includes Full Name, NRIC / Passport, Company, Position, Participant Type and Attendance Status. The six template columns are required in that order; Position values may be blank.
- Backend validates actual file contents, headers, participant fields, allowed participant types and attendance statuses. Invalid records receive row-level messages. Corrupt files, unsupported formats, oversized files, macros/external links and excessive expanded workbook size are rejected.
- Preview shows participant details with masked identifiers and separate valid/duplicate/invalid counts. Nothing is imported during preview. Valid rows are saved only through explicit confirmation.
- The route-selected session is authoritative. No spreadsheet session identifier is trusted. Preview confirmation is bound to the authenticated user, selected session and exact file content; the database proof expires after 15 minutes and is consumed once in the same transaction as the import. It works across application instances without new secrets or persisted uploaded files.
- Matching uses normalized NRIC/passport identifiers, never participant names. Duplicates within a file or the selected session are skipped. Database uniqueness and session locks protect concurrent requests. The same person can attend other sessions.
- Existing attendance is never overwritten. A QR submission received after preview takes precedence at confirmation. Corrections continue through the existing explicit staff status controls.
- Imported records use source `Import`. Session registered totals exclude Cancelled records; confirmed totals include Present only. Imports feed the existing Overview, Analytics and main Dashboard Training aggregates. The main dashboard retains its existing completed-session cohort. Analytics also displays the imported source count.
- Existing HSE authorization and view-only restrictions apply before multipart parsing. Backend file size/type/content validation is authoritative. Spreadsheet formulas and formula-like row values are rejected; existing exports retain CSV formula neutralization. Raw identifiers never enter management/dashboard summaries or import audit payloads.
- Immutable `IMPORT_ATTENDANCE` audit events record importing user, server timestamp, format and imported/duplicate/invalid/total counts. The file itself and participant identification values are not copied into audit history.

## Files added or modified

| File | Purpose |
| --- | --- |
| `.gitignore` | Include the new source migration in version control |
| `lib/db/migrations/013_hse_training_attendance_import.sql` | Original applied migration allowing Import source; retained byte-for-byte |
| `lib/db/migrations/014_hse_training_import_previews.sql` | Add short-lived preview metadata table without editing applied migration 013 |
| `lib/db/src/schema/hseTrainingAttendance.ts` | Declare preview metadata schema |
| `lib/db/src/hse-training.ts` | Import preview response and attendance source types |
| `lib/db/src/hse-training-analytics.ts` | Count imported Present records as a source category |
| `artifacts/api-server/src/lib/startup-migrations.ts` | Register and validate the additive migration |
| `artifacts/api-server/src/lib/training-attendance-import.ts` | Workbook/CSV parsing, row validation and proof helpers |
| `artifacts/api-server/src/routes/trainingAttendance.ts` | Protected template, preview and confirmed-import endpoints |
| `artifacts/api-server/src/lib/training-attendance.test.ts` | Synthetic API, concurrency, privacy, KPI and browser coverage |
| `artifacts/data-app/src/lib/training-attendance-api.ts` | Multipart preview and confirmation client |
| `artifacts/data-app/src/components/training-attendance-import.tsx` | Template, upload, preview, confirmation and results interface |
| `artifacts/data-app/src/components/training-attendance-dialog.tsx` | Button placement, panel integration and shared cache refresh |
| `artifacts/data-app/src/components/training-analytics-dashboard.tsx` | Imported attendance source display |
| `docs/hse-training-qr-configuration.md` | Updated live findings and exact manual configuration |
| `docs/hse-training-attendance-import.md` | This completion report |

## Validation

Final results: **41 tests passed, zero failures, zero skips** across the three targeted suites. The attendance suite also runs the existing Toolbox browser suite as a regression check.

| Command | Result |
| --- | --- |
| `LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:attendance` | 15 passed; synthetic PostgreSQL, mobile public attendance, staff QR PNG/CSV downloads, CSV/Excel imports, confirmation browser UI, audit, concurrency and KPI integration |
| `LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:analytics` | 13 passed; calculations, access, filters, readable Excel/PDF exports, mobile/desktop analytics |
| `LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:performance` | 13 passed; main dashboard cohort/KPI calculations, access, privacy and browser isolation |
| `PORT=24452 BASE_PATH=/ pnpm run build` | Passed library/backend/frontend typechecks and production API/frontend builds |
| Final API typecheck and `git diff --check` | Passed |

The production build emits non-blocking sourcemap warnings from existing UI components and the frontend chunk-size warning. Build output includes the new migration. No publication was performed.

| Requested acceptance check | Evidence |
| --- | --- |
| 1. QR generation after configuration | Reachable loopback frontend configured in isolated test process; QR canvas rendered and PNG downloaded |
| 2. Correct training link | Distinct stable tokens resolve only to their own training; same identity accepted in another session |
| 3. Public mobile form | Android/iPhone-sized emulation loads without administrator login; live invalid-link page also stays public |
| 4. Attendance submission | Anonymous synthetic submissions saved to the token-selected session; open/closed controls verified |
| 5. Existing export | Authorized/filter-respecting CSV download and formula neutralization verified |
| 6. Excel import | Actual `.xlsx` workbook preview and confirmed import; same participant in another session accepted |
| 7. CSV import | Preview and confirmed backend import plus browser upload/preview/confirm/visible saved row |
| 8. Invalid entries | Invalid identities, missing values, formula rows/cached Excel formulas, malformed/unsupported/oversized files and excess rows rejected |
| 9. Duplicates | Normalized in-file and existing-session identities identified; concurrent confirmations consume proof once |
| 10. Selected training | Proof rejects other sessions/users and altered files; records appear in selected training |
| 11. Counters/KPIs | Registered and Present-only totals checked after import, including Overview, Analytics, main Training Dashboard and browser refreshed count |
| 12. Toolbox regression | Existing API checks and nested Toolbox mobile browser suite passed; no Toolbox code changed |

Tests also verified that preview creates no attendance records, confirmation replay is rejected, a QR submission between preview and confirmation is preserved, imported source appears in exports, and audit records contain actor/time/counts without participant identifiers.

## Release and remaining manual steps

No publication was performed. Set/check `HSE_PUBLIC_APP_URL` in Replit's **published** configuration using the verified value above. The additive migration runs automatically through the existing atomic, checksum-checked startup migration mechanism when the changed application starts. No manual SQL reset or data replacement is required. Replit configuration activation and the import release remain operator-controlled actions.

A real phone scan and a valid-token production acceptance submission remain post-release checks. Local mobile emulation and actual development public-form submission are covered by the synthetic suite.

## Development startup correction

The development watcher applied the initial 013 migration before the preview table was appended during implementation. That edit caused a checksum mismatch and stopped API startup. The original 013 has been restored to its recorded bytes, and the preview table is now an additive 014 migration. See [login recovery report](hse-login-preview-recovery.md) for the diagnosis, preservation checks and final verification.
