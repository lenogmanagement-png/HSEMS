# HSE Training participant types

The current registration choices are **LENOG Staff, Contract Manpower, Freelance, Visitor and Client**, in that order.

## Behavior

- Manual registration and the public QR form reuse the existing required, single-choice radio component. Its layout, colors and other registration fields are unchanged.
- CSV/Excel import uses the same backend enum. The import panel lists the five current values. A new row using `External Participant` is invalid and is skipped on confirmed import.
- The attendance register supports all five current values, filters and CSV exports. Registered/Present-only totals and participant-type breakdowns include the new values.
- Historical `External Participant` rows remain unchanged and readable. A historical filter and raw CSV export remain available. Their counts remain in the breakdown while applicable.
- Authorized HSE personnel can reclassify an existing row using its **Participant type** selector in the attendance register. The historical current value is displayed as disabled; only the five current types may be selected as a replacement. Read-only users cannot change it.
- Reclassification changes only the participant type and update timestamp. It uses session locking, expected-value conflict detection and an immutable audit event recording actor/time/old/new type. Attendance identity, source, registration timestamp and attendance status are preserved. Registered and confirmed totals do not change merely because of a type correction.

## Database safety

`015_hse_training_participant_types.sql` expands the database check constraint to accept the five current values plus the historical value. It contains no UPDATE, DELETE or data replacement. Existing migration files are unchanged. The new migration is registered with the existing atomic, checksum-checked startup mechanism.

The development process applied 015 successfully. Before/after checks confirm the attendance rows are identical and all prior migration checksums are preserved. No publication was performed.

## Files changed for this update

- `.gitignore`
- `lib/db/migrations/015_hse_training_participant_types.sql`
- `lib/db/src/hse-training.ts`
- `artifacts/api-server/src/lib/startup-migrations.ts`
- `artifacts/api-server/src/routes/trainingAttendance.ts`
- `artifacts/data-app/src/lib/training-attendance-api.ts`
- `artifacts/data-app/src/components/training-attendance-dialog.tsx`
- `artifacts/data-app/src/components/training-attendance-import.tsx`
- `artifacts/api-server/src/lib/training-attendance.test.ts`
- `artifacts/api-server/src/lib/training-analytics.e2e.test.ts`
- `artifacts/api-server/src/lib/training-performance.e2e.test.ts`
- This document.

## Verification

**44 tests passed, zero failures and zero skips** in the final targeted runs:

| Check | Result |
| --- | --- |
| `test:training:attendance` | 16 passed, including all five types saved through manual and QR registration, CSV and Excel import; current and historical filters/exports; required single-choice radio rendering on 390px and 1440px viewports; audited authorized reclassification; counters; existing Toolbox regression |
| `test:training:analytics` | 13 passed, including source calculations, authorization, privacy, filters, exports and mobile/desktop browser checks |
| `test:training:performance` | 13 passed, including main Dashboard Training calculations, authorization and browser behavior |
| `tsx --test src/lib/hse-training-migration.test.ts` | 2 passed; applied migration 011 and 013 hashes are unchanged |
| `PORT=24452 BASE_PATH=/ pnpm run build` | All library/API/frontend typechecks and production builds passed; 015 is included in the API migration bundle |
| Final development `/api/healthz` and proxied `/api/auth/sso/config` | HTTP 200; SSO remains enabled |
| Data and migration preservation | Existing development attendance row count/digest identical; all ten prior recorded migration hashes unchanged; new 015 recorded once |
| `git diff --check` | Passed |

The historical compatibility fixture is inserted before migration 015 and compared byte-for-byte afterwards. A synthetic authorized operator then explicitly reclassifies it through the browser; the audit and unchanged attendance totals are verified. No historical values are converted automatically.

Concurrent initial browser runs exhausted the development environment's memory and were stopped. The final verification runs were performed sequentially and passed. Older statistics assertions were scoped to their own sessions, while Overview assertions continue to check the full totals including the preserved historical fixture.

Production build output retains the existing non-blocking UI sourcemap and frontend bundle-size warnings. No publication, database reset or existing attendance deletion was performed.
