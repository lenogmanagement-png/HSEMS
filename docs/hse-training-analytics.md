# HSE Training Analytics — Phase 3

Development implementation at `/hse/training/analytics`. No publication or deployment is performed. Existing work in the checkout, including Phase 2 attendance, is preserved.

## Features

- Nine KPIs: total, completed, upcoming, cancelled, confirmed attendances, unique participants, completed-session hours, actual man-hours, and completion rate.
- January–December planned/completed grouped bars, monthly attendance line, category donut, project/department sessions and attendance bars, exclusive completion-status donut, and top ten completed training topics.
- Year, month, existing training category, exact project/department (including Unassigned), and derived status filters. Every KPI, chart, compliance count, record, and export uses the same filtered cohort.
- Compliance counts and records, monthly statistics table, automatic five-second refresh, focus refresh, explicit refresh, errors/retry, loading and empty states.
- Existing LENOG layout, brand colours, theme variables, and responsive cards/charts; wide detail tables scroll within their container.
- Excel workbook and paginated PDF reports containing LENOG/report title, reporting period/filters, KPI summary, quality statistics, calculation rules, category/month/project/status/topic breakdowns, and training-level records.

## Database and API

No schema changes or migrations. No updates to existing training/attendance records. Register and Planner both use `hse_training_sessions`; QR and manual attendance both use `hse_training_attendance`. Analytics reads those tables in a PostgreSQL **repeatable-read, read-only transaction**, making each response/report internally consistent under concurrent edits. It does not create separate training records.

New endpoints, registered before the existing `:id` training route:

- `GET /api/hse/training/analytics?year=2026`
- `GET /api/hse/training/analytics/export/xlsx?year=2026`
- `GET /api/hse/training/analytics/export/pdf?year=2026`

Optional query fields: `month` (1–12), `category` (existing category enum), `project` (exact stored string, empty string selects Unassigned), `status` (Completed, Scheduled, Planned, Cancelled, Overdue). Year is required, 1900–2199. Invalid/unknown query fields return 400. Responses are `Cache-Control: no-store`.

All endpoints use the existing approved-account authentication and Operation/HSE module authorization. Management exports follow existing read/export access, including approved HSE view-only users; they are read-only operations. No participant detail endpoint or participant permissions are broadened. Participant names, NRIC/passport values, manpower IDs, registration tokens, and attendance rows are never included in the analytics response or management exports. Identity is used internally only to calculate aggregate counts.

The existing XLSX dependency is also declared for the API server, which creates real `.xlsx` files; PDF uses the existing `pdf-lib` dependency. XLSX cells remain strings for user-provided text, rather than executable formulas.

## Calculation rules

1. **Reporting-period cohort:** all non-archived sessions with their **current** `trainingDate` within the selected year/month, matching category, project and derived status. Cancelled sessions remain part of this cohort. There is no immutable original calendar baseline in the current schema.
2. **Total:** cohort session count. **Completed:** only saved Completed status. **Cancelled:** only saved Cancelled status. **Upcoming:** saved Planned/Scheduled with current date today or later, UTC.
3. **Completion rate:** completed / cohort session count × 100. Empty cohort returns Not Available. Monthly "planned" bars represent the same planned cohort, including subsequently completed/cancelled sessions, rather than only records currently marked Planned. Applying a status filter also filters this denominator.
4. **Overdue:** saved Planned/Scheduled with current date before today, UTC. Completed and Cancelled never become Overdue. Rescheduling uses the current date, with no dependence on the original audit date. Status chart buckets are exclusive: overdue sessions do not also appear as Planned/Scheduled.
5. **Confirmed attendance:** saved Present records only, excluding archived/cancelled sessions. Normalize identification (trim, uppercase, remove spaces/hyphens), deduplicate per session, and choose the latest status before testing Present. An old Present row cannot revive a later Absent/Pending/Cancelled status. The existing identity uniqueness constraint and QR/manual write paths remain unchanged.
6. **Unique participants:** distinct reliable normalized identities across the filtered attendance cohort. If any confirmed identity is unreliable, display Not Available for the total, and flag the identity quality count. Names are never treated as reliable identities.
7. **Training hours:** sum recorded same-day end minus start for Completed sessions only. Blank, invalid, equal or reversed times are unavailable. Any missing completed-session duration makes the aggregate unavailable, avoiding a deceptively partial total. The existing training form already rejects invalid/overnight durations.
8. **Actual man-hours:** sum actual `attendedMinutes / 60` per confirmed participant, only when every required duration exists. The pure calculator supports such a future verified input, but the **current attendance schema has no actual attended-duration field**, so the current API returns Not Available when confirmed attendance exists. It never substitutes planned participants or assumes every participant stayed for the full session. Completed sessions without attendance records also make man-hours unavailable.
9. **Attendance availability:** zero means no confirmed attendance records, not verified zero participation. Sessions with no attendance rows are explicitly flagged. Planned participant counts are displayed solely as estimates. No synthetic fixtures are loaded into application data.
10. **Topics:** trimmed case-insensitive title grouping, Completed sessions only; rank by count with alphabetical tie-break; limit ten. Monthly charts keep January–December on the axis, with only selected-month records contributing when a month is selected.

Values retain four decimal places in the API/exports and display at most two decimals in the UI. All exports calculate a fresh consistent snapshot using active filters; live changes after the last on-screen refresh can appear in the export.

## Files for Phase 3

Added:

- `lib/db/src/hse-training-analytics.ts` — shared types, filter validation and pure analytics calculations.
- `artifacts/api-server/src/routes/trainingAnalytics.ts` — authenticated read-only analytics and exports.
- `artifacts/api-server/src/lib/training-analytics-report.ts` — common report sections, XLSX and PDF generation.
- `artifacts/api-server/src/lib/training-analytics.test.ts` — synthetic calculation/export tests.
- `artifacts/api-server/src/lib/training-analytics.e2e.test.ts` — disposable PostgreSQL API/browser integration tests.
- `artifacts/data-app/src/components/training-analytics-dashboard.tsx` — dashboard.
- `docs/hse-training-analytics.md` — implementation and verification report.

Updated:

- `lib/db/package.json` — export shared analytics module.
- `artifacts/api-server/package.json` and `pnpm-lock.yaml` — server XLSX dependency and analytics test command.
- `artifacts/api-server/src/routes/index.ts` — mount analytics router before generic training routes.
- `artifacts/data-app/src/pages/hse-training.tsx` — replace Phase 3 placeholder with dashboard.

Other dirty files existed before Phase 3 and are not part of this change.

## Verification

Run from repository root:

```sh
pnpm --filter @workspace/api-server run test:training:analytics
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:attendance
PORT=8080 BASE_PATH=/ pnpm run build
```

Integration suites create private, disposable PostgreSQL clusters under the OS temporary directory and override both database URL variables before importing application database code. They do not use the development or production database. Run browser suites sequentially to fit the development container memory budget.

Results (2026-11-23):

| Check                                                                                                   | Result    |
| ------------------------------------------------------------------------------------------------------- | --------- |
| Analytics calculation, data-quality, filter, chart-data and export tests                                | 7 passed  |
| Analytics API/browser suite, including wrapper                                                          | 6 passed  |
| Existing Training Register/Planner/permissions/browser suite                                            | 9 passed  |
| Existing QR/manual attendance, permissions, duplicate/rate-limit and shared Toolbox compatibility suite | 14 passed |
| Full repository TypeScript checks                                                                       | Passed    |
| API and frontend production builds                                                                      | Passed    |
| Whitespace/diff checks                                                                                  | Passed    |

The analytics browser suite verifies all six charts render, filters agree with saved records, both report downloads work, new manual attendance and session edits appear automatically, dark/light rendering, mobile width without document overflow, empty results and recoverable API errors. The source suites also verify public QR submissions, race-safe duplicate prevention, status corrections, cancellation and existing Toolbox compatibility. Test records exist only in disposable clusters.

QA screenshots are saved under `artifacts/training-analytics-qa/` (desktop light/dark, dark charts, mobile dark). Existing Phase 1 screenshot outputs generated during regression testing were restored to their pre-task versions.

The production build exits successfully with non-blocking source-map notices for existing UI components and a large frontend chunk warning. Initial simultaneous browser runs exhausted container memory; suites were rerun sequentially and passed. Test-only TypeScript typing issues found by the full build were corrected before the successful build.

## Known data limits

- Actual participant duration capture is not part of the existing attendance schema. Man-hours intentionally remain Not Available until verified duration data is collected through an authorized follow-up change.
- Attendance completeness cannot be inferred when there are no attendance records. Quality counts and zero-record semantics are explicit.
- The original planned calendar baseline cannot be reconstructed from a dedicated field; the cohort uses the current schedule, as documented.
- PDF uses the existing standard Helvetica font; characters outside Latin-1 are rendered with a visible `?` replacement. Excel preserves full Unicode. A multilingual PDF font asset would be needed to preserve other scripts in PDF.
