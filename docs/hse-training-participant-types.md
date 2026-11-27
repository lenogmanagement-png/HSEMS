# HSE Training participant types

The current registration choices are **LENOG Staff, Contract Manpower, Freelance, Visitor, Client and Vendor**, in that order. Vendor is the sixth radio option, immediately below Client. The existing single-choice component, layout and styling are unchanged.

## Consistent support

`TRAINING_PARTICIPANT_TYPES` in `lib/db/src/hse-training.ts` is shared by:

- Manual attendance and public QR registration fields and backend validation.
- CSV/Excel import validation and the import panel's accepted-type guidance.
- Attendance register editing, participant-type filters and CSV exports.
- Attendance statistics and participant-type breakdowns.

Historical `External Participant` rows remain readable, filterable and exportable. They are not valid new registrations. Existing authorized, audited manual reclassification behavior is unchanged; this update never automatically reclassifies a row.

## Database safety

Migration `022_hse_training_vendor_participant.sql` expands the existing participant-type check constraint to include Vendor, preserving the five previous choices and the historical External Participant value. It performs no UPDATE, DELETE, reset or seed operation. It runs through the existing atomic, checksum-checked startup migration mechanism. Previously applied migrations, including `015`, are unchanged.

The development application applied `022`. Before/after checks confirm the configured database's attendance row count/digest and all previous migration hashes are identical. The new migration's recorded checksum matches its file. Synthetic data is confined to an isolated disposable PostgreSQL test cluster, which is removed after verification.

## Files changed for Vendor

- `lib/db/src/hse-training.ts` — append Vendor to the shared current-type list.
- `lib/db/migrations/022_hse_training_vendor_participant.sql` — compatible database constraint expansion.
- `artifacts/api-server/src/lib/startup-migrations.ts` — register migration 022.
- `.gitignore` — allow the migration file to be tracked.
- `artifacts/api-server/src/lib/training-attendance.test.ts` — extend existing API/import/export/statistics/browser coverage to all six types, including explicit Client/Vendor ordering assertions.
- This document.

## Verification

```sh
pnpm --filter @workspace/api-server test:training:attendance
PORT=24452 BASE_PATH=/ pnpm run build
```

The attendance suite verifies manual and QR saves for each of the six types, CSV and Excel preview/confirmed imports, filtered reads and CSV exports, registered/confirmed totals and per-type breakdowns. Desktop and mobile browser checks assert six radios, Client fifth, Vendor sixth, required single-choice selection and responsive label rendering. Historical compatibility, authorization, duplicate prevention, QR lifecycle, imports and the existing Toolbox regression remain covered.

No publication or deployment is performed by this update.

### Results

- `test:training:attendance`: **16 passed, 0 failed**, including the six-type manual/QR/import/export/statistics/browser scenario and existing Toolbox regression.
- `PORT=24452 BASE_PATH=/ pnpm run build`: **passed**, including all TypeScript checks and API/frontend production bundles. Migration 022 is included in the API build. Existing non-blocking source-map and bundle-size warnings remain.
- Development health endpoint: HTTP 200. Migration 022 is recorded with its correct checksum; prior migration hashes and attendance data are unchanged.
- `git diff --check`: passed. Temporary synthetic test data was removed with the disposable test database.
