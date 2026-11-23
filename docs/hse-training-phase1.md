# HSE Training — Phase 1 completion report

## Current Overview KPI improvement — 2026-11-23

HSE Training → Overview now displays exactly five cards, in order:

1. Total Training Sessions
2. Completed Training Sessions
3. Upcoming Training Sessions
4. Total Training Attendances
5. Hours of Training

Cancelled Training Sessions and Unique Participants are removed from the UI only.
Their existing API totals, saved statuses and attendance data remain unchanged.
The page now reuses the main dashboard's `KpiRow`/`KpiTile` components: equal
98px-high cards, colored 3px top accents, existing icon styles, theme-aware text,
five equal columns on wide desktop and responsive two/three-column grids below.

The existing `GET /api/hse/training/statistics` response adds `trainingHours` and
`incompleteDurations`. It uses the exact same filtered, read-only transactional
session snapshot as the other Overview cards. Only Completed sessions contribute
hours; saved end minus start is calculated through the existing shared
`sessionHours` function. Upcoming, Planned, Scheduled and Cancelled durations do
not contribute, and participant/attendance numbers never multiply session hours.
Archived sessions remain excluded by the Overview's existing filters.

With no completed sessions, hours are zero. If any completed session's duration
is missing or invalid, hours are `null`, the card displays **Not Available**,
and an explicit message identifies how many completed records have incomplete
duration information. No missing duration is invented or silently reported as a
partial total. API hours retain four decimal places; the card displays up to two.
For example, completed sessions of 2 and 1.5 hours return **3.5 hours**.

The existing Overview year/month/status/category/search filters apply equally to
hours. Existing five-second polling and Training mutation invalidations refresh
the value after completion or saved-time edits. Registration forms, Planner,
QR/manual attendance functionality, authentication, permissions and unrelated
modules are unchanged; no schema/table changes are required.

Files changed for this follow-up:

- `lib/db/src/hse-training.ts`: add the two summary response fields.
- `artifacts/api-server/src/routes/hseTraining.ts`: calculate completed-session
  hours inside the existing read-only statistics transaction.
- `artifacts/data-app/src/pages/hse-training.tsx`: replace the six-card UI with
  the required five shared dashboard cards and incomplete-duration messaging.
- `artifacts/api-server/src/lib/hse-training.test.ts`: synthetic duration/filter
  API tests and browser checks for order, removal, alignment, live edits/status
  updates, incomplete records, themes and mobile layout.
- `artifacts/api-server/src/lib/training-attendance.test.ts`: update only the
  Overview UI assertions for the new attendance-card position and removed Unique
  Participants card; QR/manual attendance tests and production behavior remain
  unchanged.
- `docs/hse-training-phase1.md`: this completion report.

Updated synthetic screenshots go to ignored
`artifacts/test-results/training-overview/`; historical Phase 1 screenshot files
are preserved. The remaining sections below describe the original Phase 1 and
may refer to behavior superseded by later Attendance/Analytics implementations.

### Current follow-up verification

```sh
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:attendance
PORT=8080 BASE_PATH=/ pnpm run build
git diff --check
```

Final results: **10 Training tests + 14 attendance/Toolbox regression tests =
24 passed, zero failures/skips/cancellations**. The attendance suite's old
six-card UI assertions were updated for the new card positions and removal;
the final run passed all existing QR/manual and Toolbox compatibility checks.

The API tests verify 2 + 1.5 = 3.5 hours, exclusion of all non-completed statuses
despite participant estimates of 500, empty-period zero, year/month/status/
category/search filters, saved-duration edits, completion changes, and missing
duration detection. Cancelled and unique-participant totals remain available
through the existing API. Browser checks verify exactly five ordered cards,
removed labels, equal desktop widths/heights and row alignment, incomplete
messaging and live values via existing five-second polling, automatic updates
after duration/completion changes, category filtering, light/dark screenshots,
mobile layout without document overflow and unchanged registration/Planner flows.

Full repository TypeScript checks, API production bundle, frontend production
bundle and diff checks passed. Existing source-map and frontend chunk-size
warnings remain non-blocking. Tests use synthetic records in disposable local
PostgreSQL clusters; no application database or existing training/attendance data
was changed. Nothing was published or deployed.

Phase 1 is implemented and locally verified. No publishing or deployment was performed. Tests use disposable PostgreSQL clusters and synthetic identities/records; neither workspace nor production database URLs are used by the training tests. The migration is prepared for the existing startup migration mechanism; it has not been manually applied to the production database.

## 1. Completed functions

- New **HSE Training** sidebar group, with Overview, Training Register, Training Planner, Attendance & Records, and Training Analytics entries. Existing menu entries and modules are preserved.
- Overview with saved-record totals, completed/upcoming/cancelled sessions, recent updates, upcoming sessions, and year/month/category/status/search filters. Archived sessions are excluded by default.
- Register with add, view, edit, search, filters, status updates, and administrator-only archive/restore with a typed reference confirmation. There is no permanent-delete endpoint.
- Required title/category/date/venue; optional type, times, project/department, trainer, organizer, description, planned participant estimate and remarks. References are generated by PostgreSQL and cannot be entered or changed through the API.
- Monthly calendar with date selection and scheduling, session details and editing/rescheduling, previous/next month navigation, Today action, and a yearly overview with month drill-down. Both planner and register use `hse_training_sessions`.
- Existing typography, theme components, responsive layout, and corporate greens `#03715A`, `#03B08C`, `#6DC6B0`.
- Required-field/date/time/count validation, future-completion rejection, explicit status transitions, and record-version checks to reject stale edits.
- Existing approved-account authentication and HSE authorization gates on every endpoint. Existing view-only permissions block writes server-side. A real persisted user is required to write; preview guests cannot save. Frontend controls use permissions returned by the server.
- Create, update, status, archive and restore operations record the actor and before/after snapshots within the same transaction.

Attendance and Analytics submenu destinations describe the deferred work; those features have not been implemented. Attendance KPI cards display unavailable rather than reporting estimates as actual attendance. Upcoming means active Planned/Scheduled training dated today or later, using UTC. All dashboard figures respect the selected filters.

Status transitions: Planned → Scheduled/Completed/Cancelled; Scheduled → Planned/Completed/Cancelled; Cancelled → Planned/Scheduled; Completed has no outgoing status transition. Corrective edits retain audit snapshots. Rescheduling is an edit to the same session ID.

## 2. Database structures

Additive migration: `lib/db/migrations/011_hse_training.sql`.

| Object | Purpose |
| --- | --- |
| `hse_training_sessions` | UUID session key; unique generated reference; all core registration fields; planned participant estimate; status; version; archive timestamp; creator/updater user foreign keys; timestamps. |
| `hse_training_reference_seq` | Concurrent-safe generation of `HSE-TR-<number>` references. |
| `hse_training_audit` | UUID audit key; session/user foreign keys; action; before/after JSON snapshots; timestamp. |
| `hse_training_active_date_idx` | Index of dates for non-archived sessions. |
| `hse_training_audit_session_idx` | Session/history lookup index. |

The SQL migration adds database checks for required title/venue, valid categories/statuses, date range, clock times/time order, nonnegative participant estimates and positive versions. It does not reset the database, change existing tables, or backfill existing HSE/manpower/awareness/toolbox data. It is registered in the existing transactional, checksum-verified startup migration runner and packaged in the API build. Repeated execution and preservation of saved training/history were tested.

Attendance and document tables are intentionally deferred to Phase 2.

## 3. Files added or modified

| File | Change |
| --- | --- |
| `.gitignore` | Allow the new SQL migration to be tracked. |
| `lib/db/package.json` | Export the shared training validation/types/constants without importing a database connection into the browser. |
| `lib/db/src/hse-training.ts` | Shared input contract, categories, statuses/transitions, filters and response types. |
| `lib/db/src/schema/hseTraining.ts` | Drizzle session, reference sequence and audit models. |
| `lib/db/src/schema/index.ts` | Export training models. |
| `lib/db/migrations/011_hse_training.sql` | Additive PostgreSQL migration. |
| `artifacts/api-server/package.json` | Add `test:training` command. |
| `artifacts/api-server/src/lib/startup-migrations.ts` | Register migration and verify core training columns. |
| `artifacts/api-server/src/routes/index.ts` | Mount training router. |
| `artifacts/api-server/src/routes/hseTraining.ts` | Authenticated core API. |
| `artifacts/api-server/src/lib/hse-training.test.ts` | Validation, real-database/API, browser and regression verification. |
| `artifacts/data-app/src/App.tsx` | Add scoped training routes and root redirect. |
| `artifacts/data-app/src/components/layout.tsx` | Add sidebar group and five children. |
| `artifacts/data-app/src/lib/hse-training-api.ts` | Typed API client. |
| `artifacts/data-app/src/pages/hse-training.tsx` | Overview, register, planner, details/editor, archive confirmation and deferred-phase destinations. |
| `docs/hse-training-phase1.md` | This completion report. |
| `artifacts/hse-training-phase1-overview.png` | Light-theme screenshot using synthetic test data. |
| `artifacts/hse-training-phase1-dark.png` | Dark-theme screenshot using synthetic test data. |

## 4. API endpoints

Base path: `/api/hse/training`.

| Method/path | Function |
| --- | --- |
| `GET /` | List/search sessions with year/month/category/status/search/archived filters. |
| `POST /` | Validate and create a session with a generated unique reference and audit row. |
| `GET /:id` | Retrieve a saved session. |
| `PATCH /:id` | Validate and save all editable core fields, including rescheduling. Requires current `version`. |
| `PATCH /:id/status` | Update status using `{version, status}` and allowed transitions. |
| `PATCH /:id/archive` | Administrator-only archive/restore using `{version, archived, confirmation}`. Confirmation must match the reference. |
| `GET /calendar` | Retrieve the same sessions with the same supported filters. |
| `GET /statistics` | Filtered totals and recent/upcoming lists; attendance measures are `null` until Phase 2. |
| `GET /permissions` | Return effective write/archive capabilities from the authenticated server-side identity. |

Existing HSE gates are preserved: approved account plus the existing HSE grant/department rules, with the existing legacy null-grant behavior. Administrator archiving uses the existing `super_admin`/`hse_super_admin` predicate. Unknown/expired sessions, pending accounts, denied users and view-only writes are refused. No new permissions are inferred from browser role labels.

## 5. Test results

`pnpm --filter @workspace/api-server test:training`: **9 passed, 0 failed, 0 skipped**.

| Requested verification | Result |
| --- | --- |
| Sidebar appears | Browser verified HSE Training entry and training navigation. |
| Save and register | Real API and browser create/save checks passed. |
| Correct calendar dates | API month filtering and browser date-cell assertions passed. |
| Edit updates planner/register | Rescheduling retained session ID and updated both views. |
| KPIs reflect records | Real database totals, status/month filters and browser KPI checks passed. |
| Search/filters/status | Category/status/date/search filters and valid/invalid status changes passed. |
| Persistence after refresh | Browser reload retrieved the saved record from PostgreSQL. |
| Unauthorized writes | Anonymous, unapproved, denied and view-only identities rejected on create/update/status/archive endpoints. Authorized non-admin users can create/update but cannot archive. |
| Existing modules | Awareness, toolbox, manpower, manpower database, incidents, risks and inspections returned HTTP 200 under authenticated smoke checks. Synthetic legacy awareness/toolbox rows remained byte-for-byte equivalent as JSON; the manpower database remained empty. |
| Additional checks | Unique references under concurrent creation; protected references; date/time/count validation; invalid filter rejection; future-completion rejection; stale version conflict; archive/restore confirmation/history; repeated migrations; desktop/mobile browser smoke checks; light/dark screenshots; no browser page errors. |

`pnpm --filter @workspace/api-server exec tsx --test src/lib/production-startup.test.ts`: **5 passed, 0 failed, 0 skipped**. This runs the built production server with a separate disposable PostgreSQL cluster, checking startup migrations, existing authenticated routes, isolated health checks, audit-trigger repair and missing-configuration failures.

These are local synthetic tests and selected existing-module regression checks, not a complete production user-acceptance test of every existing workflow.

## 6. Production build

`PORT=24470 BASE_PATH=/ pnpm run build`: **passed (exit 0)**, including shared-library/frontend/API type checks and production bundles. Nonblocking shared-UI sourcemap and large-bundle warnings remain. The SQL migration is included in `artifacts/api-server/dist/migrations/`.

No automatic publishing or deployment was performed.

## 7. Outstanding work — requires Phase 1 approval

**Phase 2:** actual/manual confirmed attendance counts; individual Present/Absent/Pending attendees; manpower selection; external participant entry; per-session deduplication; attendance dates/confirmation; attendance sheets and supporting-document storage/uploads/retrieval; attendance summaries and participant-level KPI calculations; attendance/document database tables and secure APIs. Keep planned participant estimates separate from confirmed present attendance.

**Phase 3:** reporting dashboard; monthly/yearly charts; sessions by category/status; monthly attendances; participation by project/department; planned-versus-completed reports; filter-respecting Excel/PDF exports; further audit/reporting views and controls.

Neither phase has been started. Phase 1 is ready for review and approval.
