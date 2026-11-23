# Main HSE Dashboard — Training Performance

Development implementation, 2026-11-23. Not published or deployed.

## Current completion — simplified monitoring dashboard

This section describes the current implementation. The earlier implementation
notes below are retained as history; their local filters, global-year coupling
and full Overview training section have been superseded.

### UI and reporting scope

- The TRAINING tab has no Year, Month, Training Category or Project/Department
  controls, search fields, or reset button. Text describing those removed
  controls is removed. It automatically reports January–December of the current
  UTC calendar year, across all saved categories and projects.
- Global HSE Year/Location/Project controls and Reset remain unchanged for their
  existing sections. They are not passed to either training view and do not
  change training statistics.
- TRAINING retains its four accent-bordered KPI cards, completed-category donut,
  monthly Planned vs Conducted bars, monthly confirmed-attendance line, next-five
  schedule, Training-module links, light/dark support and responsive layout.
- OVERVIEW contains exactly one training chart: **Training Conducted**, a vertical
  January–December bar chart using **#03B08C**. It has month/count tooltips,
  integer counts, zero-valued months and a clear empty message. The former full
  training section, its cards and its other charts are removed from Overview.
- Both views are read-only. No training creation, editing, deletion or attendance
  management controls are added to the main dashboard.

### Sources and refresh

Both components use a shared current-year React Query hook calling the existing
read-only `GET /api/hse/training/dashboard-summary?year=<current-year>`. The query
key contains only the current year, shares cached data between tabs, polls every
ten seconds, refreshes on window focus, and respects the existing `hse-training`
invalidations. Loading and retry/error states remain isolated to the training
content. Existing dashboard PDF behavior is preserved.

The Register/Planner continue sharing `hse_training_sessions`; the summary reads
creation history for original planning dates and `hse_training_attendance` for
confirmed QR/manual attendance. The Overview bar series uses only each month's
`conducted` session count, never attendance totals. Only Completed, non-archived
sessions contribute, once each; Planned, Scheduled and Cancelled do not.

**Existing schema limitation:** the Register has no separate actual completion
date field. Both views consistently use completed records' saved `trainingDate`
as the documented fallback. They do not infer delivery dates from status-change
timestamps. Capturing an independent actual completion date would require a
separate authorized Register/schema change, excluded from this task.

### Files changed in this simplification

- `artifacts/data-app/src/components/hse-training-performance.tsx`: remove local
  filter state, controls, validation and explanatory filter copy; retain the
  read-only current-year content.
- `artifacts/data-app/src/components/training-conducted-chart.tsx`: new isolated
  Overview chart with loading, empty, tooltip and retry/error states.
- `artifacts/data-app/src/lib/use-training-performance.ts`: shared current-year
  summary query, independent of global HSE filters.
- `artifacts/data-app/src/pages/hse-dashboard.tsx`: replace the Overview training
  section with one chart and stop passing global years into the Training panel.
- `artifacts/api-server/src/lib/training-performance.e2e.test.ts`: update browser
  acceptance for automatic reporting, removed controls, independent global
  filters, one Overview chart, live completion and attendance refresh, empty and
  error states, all existing tabs, themes and mobile layouts.
- `docs/hse-dashboard-training-performance.md`: this report.

QA screenshots are regenerated under `artifacts/training-performance-qa/`,
including separate Overview graph captures for desktop light and mobile dark.
No API route, Register, Planner, QR implementation, schema, authentication or
permissions are changed by this simplification. Existing working-tree changes
outside the listed files belong to earlier work and are preserved.

The unavailable-hours label is kept on one line at a smaller font size inside
its existing KPI card, so a missing-duration record does not overflow the mobile
tile or change the shared card design.

### Current verification

```sh
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:performance
PORT=8080 BASE_PATH=/ pnpm run build
git diff --check
```

The calculation/API/browser suite passes **13 tests, zero failures/skips**.
Coverage includes removal of all local controls, automatic current-year values,
unchanged global Year/Location/Project controls and Reset, independence from a
selected global year, all existing tabs, exactly one Overview training graph,
twelve month labels, corporate-green marks/tooltips, live completion updates,
shared summary/KPI reconciliation, QR/manual live monitoring, responsive themes,
zero-data rendering and isolated API failure/recovery. Browser requests are
checked to contain only `year=<current-year>` with no global or local filters.

Fixtures and synthetic completion/attendance writes are confined to a newly
created disposable PostgreSQL cluster. The existing main dashboard JSON remains
identical after synthetic Training changes. Empty/error UI states are exercised
with browser-intercepted summary responses; normal chart and update tests use
real API responses from the disposable database.

Full repository TypeScript checks and both API/frontend production builds pass.
Existing non-blocking source-map notices and the large frontend chunk warning
remain. No publication, deployment, application-database write, secret change or
production configuration change was performed.

## Latest completion: TRAINING dashboard tab

The requested navigation is now Overview | General Indicator | Safe Manhour |
UAUC | Audit & Inspection | Incidents | Training. Training uses the shared
`ReportTab` graduation-cap icon, green active underline and responsive horizontal
scrolling. Clicking it opens its own tab panel. The existing Overview training
section remains available and uses the same component, API and calculation
rules; it does not introduce another data store or statistics writer.

The Training panel includes the four aligned KPI cards, monthly Planned vs
Conducted bars, completed-session category donut, new green monthly attendance
line, and next-five upcoming table with Training Title, Training Category, Date,
Venue and Status. Its Planner link is labelled **View Training Planner**.
All three charts have a table toggle. Year, month, category and exact saved
project/department apply consistently to all training results. Existing main
year selection integration and unsupported location-ID explanations remain.

Files modified in this tab enhancement:

| File | Change |
| --- | --- |
| `artifacts/data-app/src/pages/hse-dashboard.tsx` | Add the icon, Training navigation item after Incidents, and dedicated tab panel; preserve all six existing tab contents and calculations. |
| `artifacts/data-app/src/components/hse-training-performance.tsx` | Add category selection, attendance trend, requested KPI/chart labels and category-based upcoming columns/Planner link. |
| `lib/db/src/hse-training-performance.ts` | Validate/filter category, calculate twelve monthly confirmed-attendance values, and include upcoming category. |
| `artifacts/api-server/src/routes/trainingPerformance.ts` | Apply the category filter in the existing parameterized read-only summary query. |
| `artifacts/api-server/src/lib/training-performance.test.ts` | Verify category-cohort consistency, attendance-series/KPI reconciliation and invalid-category rejection. |
| `artifacts/api-server/src/lib/training-performance.e2e.test.ts` | Verify all seven tab positions/clicks, icon, three charts, category/month/year controls, real synthetic QR/manual live refresh, Planner href, themes and mobile navigation. |
| `docs/hse-dashboard-training-performance.md` | Update the implementation and completion report. |

The suite regenerates QA captures under `artifacts/training-performance-qa/`.
Desktop light and mobile dark captures were visually inspected after the run.

Latest validation:

```sh
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:performance
PORT=8080 BASE_PATH=/ pnpm run build
git diff --check
```

Results: **13 tests passed, zero failures/skips**; full repository TypeScript
checks, API production bundle, frontend production bundle and diff checks passed.
Tests use synthetic training and attendance in a newly created disposable
PostgreSQL cluster. A real synthetic public QR submission changes the Training
tab's attendance KPI automatically; the monthly table reconciles with that
updated total. All original dashboard tabs are clicked successfully, and existing
dashboard JSON/source rows remain unchanged by summary reads. Simulated summary
failure remains isolated to the training panel with retry support.

Existing source-map notices and the large frontend chunk warning are non-blocking.
No application database reset, existing-record overwrite, schema migration,
permission/authentication change, environment configuration or deployment was
performed. Previously documented actual-date/duration and location-ID limitations
remain unchanged. Earlier working-tree changes outside the seven listed files
were preserved.

## Dashboard improvements

The main HSE Dashboard now has a **TRAINING** tab immediately after **INCIDENTS**, with the existing graduation-cap icon, typography, active underline and horizontally scrolling tab strip. It opens a dedicated **HSE Training Performance** section. The previously added Overview training section is also retained. Existing HSE sections, KPI formulas, API calculations, authentication and user permissions are unchanged.

The section provides:

- Four existing-dashboard-style KPI tiles with the same coloured 3px top accents, typography, surfaces and theme support: Training Planned, Training Conducted, Training Hours, Total Training Attendances.
- **Types of Training Conducted** donut, built dynamically from saved completed-session categories, with a data-table toggle.
- **Monthly Training Performance** grouped Planned vs Conducted bars for January–December, with a data-table toggle.
- **Monthly Attendance Trend** line chart, using confirmed attendance in completed sessions and the same January–December period, with a data-table toggle and LENOG green accent.
- Next five upcoming sessions, ordered by current scheduled date/start time, with Training Title, Training Category, Date, Venue and Status.
- **View HSE Training** link to `/hse/training/overview` and **View Training Planner** link to `/hse/training/planner`.
- Independent loading, empty and error/retry states. A failed training summary request does not stop the existing dashboard from rendering or prevent use of its other tabs.
- Automatic ten-second refresh and focus refresh. Existing Training query invalidations also refresh the new summary.
- Responsive cards/charts and a horizontally scrolling schedule table when needed.

The main dashboard's existing PDF layout is preserved: the new screen section uses its existing `dashboard-export-hide` hook. Training reports remain available through the existing Training Analytics module. No changes to dashboard PDF generation were made.

## Data sources and API

New endpoint:

```text
GET /api/hse/training/dashboard-summary?year=2026
```

Optional parameters:

- `month`: 1–12.
- `category`: one of the existing Training Register category values.
- `project`: exact saved project/department string; an empty string selects Unassigned.

Year is required, 1900–2199. Unsupported query fields and invalid values return 400.

Read-only data sources:

| Source                    | Use                                                                                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `hse_training_sessions`   | Single Register/Planner session source, saved category, status, scheduled date, duration times, project/department and upcoming schedule |
| `hse_training_audit`      | Earliest CREATE snapshot's original scheduled date, using the existing indexed session/history lookup                                    |
| `hse_training_attendance` | Shared QR/manual attendance source; only completed-session, confirmed Present rows contribute                                            |

The route uses a **repeatable-read, read-only transaction**. It returns aggregate statistics and at most five training-level upcoming rows. Identity normalization, latest-status resolution and per-session attendance aggregation happen inside SQL; NRIC/passport values, participant names, manpower IDs and registration tokens never enter the response. Only completed sessions in the selected conducted cohort are included in the attendance query. Queries are parameterized, use existing session/history/attendance indexes, and create no duplicate records or materialized statistics.

The response is `Cache-Control: no-store`. The existing approved-account and Operation/HSE module access middleware applies server-side, including approved HSE view-only access. No permissions are expanded.

**Database changes: none.** No migrations, new database, session writes, attendance writes, or production configuration changes are required.

## KPI calculation rules

### Training Planned

Count each non-archived, non-cancelled session once when its planning date is in the selected training period. Sessions now Completed remain included.

Use the original `trainingDate` in the earliest CREATE audit snapshot when that date is valid. When creation history is unavailable, use the current scheduled date and report a fallback count. Later rescheduling does not create another session or add a second planned count.

For example, a training originally planned for January and rescheduled to February contributes one January planned session. If completed on the recorded February training date, it contributes one February conducted session.

### Training Conducted

Count Completed sessions within the conducted reporting period, excluding archived/cancelled records. Prefer an explicit actual completion date when the input source supplies one. **The existing Training schema has no separate actual completion-date field**, so the current API uses the completed record's `trainingDate` and explicitly reports this fallback. A status-change/audit timestamp is not treated as the actual day training occurred.

A session planned in 2025 and conducted in 2026 can contribute to 2025 Planned and 2026 Conducted without duplicating the training record.

### Total Training Hours

Sum completed-session durations in the conducted cohort, never multiplying by participant estimates or attendance counts. The calculation supports a verified actual duration when supplied. **The existing schema only stores start/end times**, so the API currently calculates recorded same-day end minus start. Invalid, blank, equal or reversed times are unavailable. If any completed duration is missing, the total displays **Not Available**, with a data-quality count instead of a misleading partial total.

The UI displays at most one decimal place; underlying totals retain four decimal places. No completed sessions yields zero hours.

### Total Attendances

Count confirmed Present attendance across Completed sessions in the conducted period only. QR and manual entries use the same attendance table. Normalize identification (trim, uppercase, remove spaces/hyphens), choose the latest record per identity/session before testing its status, and count it once. Existing write-path normalization and the session/identity uniqueness constraint remain in place.

One person attending two completed sessions contributes two attendances; therefore the tile is labelled **Total Training Attendances**, not unique participants. Planned participant estimates, Pending/Absent/Cancelled attendance, cancelled sessions and attendance for future/scheduled sessions do not contribute.

Zero means no confirmed records, not proof of zero actual participation. Completed sessions without any attendance records are flagged in the quality section.

### Charts and schedule

- Category counts use saved category values in the conducted cohort; empty category text maps to Other. No category totals are hardcoded.
- Monthly Planned uses original planning dates where available; Conducted uses completion-date semantics described above. Both arrays reconcile with their respective KPIs. A month filter limits contributing records while retaining all twelve month labels.
- Monthly Attendances uses those same completed-session dates and deduplicated counts; its twelve monthly values sum to Total Training Attendances. Scheduled-session attendance and planned participant estimates are excluded.
- Upcoming uses the **current** scheduled date, is restricted to Planned/Scheduled sessions today or later in UTC, respects the local period/project filters, sorts deterministically and returns five records. Empty training type falls back to the saved category.

## Filters

The existing dashboard permits multiple years and uses linked location/project IDs. Training stores a free-text project/department, with no reliable relationship to those IDs.

The new section therefore has local year/month/category/project-department controls. Category options reuse the existing Register categories, and the server validates category before filtering saved sessions. Choosing exactly one year in the main dashboard sets the training year as well; the local selector can still be used independently. Multi-year/all-year main selections leave the local single-year reporting period visible and explicit. Main location/project ID filters are not guessed from free text. The UI explains that those filters do not apply to training.

These controls do not change existing dashboard filtering behavior. Cards, charts and upcoming schedule all use the local training filters in one request.

## Files modified for this enhancement

Added:

- `lib/db/src/hse-training-performance.ts` — shared summary types, strict query schema and pure calculation logic.
- `artifacts/api-server/src/routes/trainingPerformance.ts` — authenticated read-only summary endpoint and database aggregation.
- `artifacts/api-server/src/lib/training-performance.test.ts` — synthetic calculation/filter tests.
- `artifacts/api-server/src/lib/training-performance.e2e.test.ts` — disposable-database API/browser tests.
- `artifacts/data-app/src/components/hse-training-performance.tsx` — isolated dashboard section using existing reporting components.
- `docs/hse-dashboard-training-performance.md` — this completion report.

Updated:

- `lib/db/package.json` — export the shared performance module.
- `artifacts/api-server/package.json` — add `test:training:performance`.
- `artifacts/api-server/src/routes/index.ts` — mount the dedicated summary route before generic training ID routes.
- `artifacts/data-app/src/pages/hse-dashboard.tsx` — import/render the Overview section and add the Training tab/panel immediately after Incidents; existing calculations and tab contents are untouched.

Synthetic QA screenshots are under `artifacts/training-performance-qa/` (desktop light/dark and mobile dark). Pre-existing dirty files in the checkout belong to earlier work and were preserved.

## Verification

Commands:

```sh
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:performance
LOG_LEVEL=error pnpm --filter @workspace/api-server exec tsx --test src/lib/training-analytics.test.ts
PORT=8080 BASE_PATH=/ pnpm run build
git diff --check
```

New tests: **12 passed, zero failures/skips** (six calculation tests and six integration tests including the suite wrapper).

Coverage:

1. Planned count includes completed, excludes cancelled/archived and preserves the original date through rescheduling.
2. Conducted count and independent completion-date/year/month cohorts.
3. Session-hour arithmetic, verified-duration input, missing durations and exclusion of participant multipliers.
4. QR/manual attendance counts, duplicate rejection within a session and exclusion of scheduled-session attendance.
5. Saved category totals and chart/KPI reconciliation.
6. Twelve monthly planned/conducted values using independent dates.
7. Upcoming ordering, status/date filtering and five-row limit.
8. Local year/month/project filters, empty periods and single-year main-dashboard integration.
9. Real synthetic QR submission and automatic refresh after a new manual attendance record.
10. Authentication/authorization, validation, private identifiers absent and no-store responses.
11. Light/dark cards/charts, mobile width without document overflow, links and table/chart toggle.
12. Error/retry isolation: existing Overview remains visible during a 503; other dashboard tabs remain operational.
13. Summary reads preserve source rows. Existing main dashboard JSON is identical before and after synthetic training changes and summary reads.

The API/browser suite overrides both database URL variables with a newly created private temporary PostgreSQL cluster **before** importing application database code. It never uses the development or production database for fixtures. Browser charts use real API summary data; only the main dashboard's available-year options are seeded in a browser response to exercise single-year selection without changing unrelated HSE data.

Final results:

| Check                                                           | Result    |
| --------------------------------------------------------------- | --------- |
| New Training Performance calculation/API/browser tests          | 12 passed |
| Existing Training Analytics calculation/export regression tests | 7 passed  |
| Full repository TypeScript checks                               | Passed    |
| API production bundle                                           | Passed    |
| Frontend production bundle                                      | Passed    |
| Whitespace/diff checks                                          | Passed    |

The production build exits successfully. Existing non-blocking shared-UI source-map notices and the large frontend chunk warning remain. No new runtime errors were observed in the browser suite.

## Remaining data limitations

- No separate actual completion date/duration fields exist in the current Training schema. Recorded date/times are explicit fallbacks; capturing verified actual values requires a future authorized Training data-entry change.
- Records without CREATE history cannot recover their original planning date; current date is the documented fallback.
- Location/project ID filtering is unsupported by current Training data. The local exact project/department control is available instead.
- A missing attendance roster cannot establish that nobody attended. Counts are confirmed records, with quality flags.

No deployment or publication was performed.

## Integration continuation — 2026-11-23

Added a single API package command covering Register/Planner, QR/manual
attendance, Analytics and main-dashboard Training Performance:

```sh
LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:integration
```

The command runs all six existing test files with `--test-concurrency=1` so
browser suites run sequentially. Fresh verification: **48 passed, zero failures,
zero skips**, including existing Toolbox compatibility. Every database fixture
remained in a disposable PostgreSQL cluster. The full repository typecheck and
API/frontend production build also passed; existing source-map and bundle-size
warnings remain non-blocking. `git diff --check` passed.

Updated the root README and Replit architecture notes to describe local Training
integration rather than saying Training is excluded, and linked the existing
feature reports and QR release handoff. Historical tracked Phase 1 screenshots
overwritten by the regression suite were restored to their pre-run versions.
No application database, environment configuration or published deployment was
changed. Live QR configuration and acceptance remain the separate release work
documented in `hse-training-qr-configuration.md`.

## Detailed requirement review — 2026-11-23

Reviewed the implementation against the full Main Dashboard Enhancement request.
All requested cards, charts, upcoming columns/links, applicable period controls,
source integration, permission checks and failure isolation are implemented.
The main dashboard change remains one import and one section render; its existing
calculations and sections are preserved. Existing unrelated working-tree changes
belong to earlier Training work and were not changed by this review.

Visual inspection identified pale upcoming-table text in the light-theme QA
capture, and the browser check confirmed that row colors were still transitioning
when the screenshot was taken. The Training Performance section now explicitly applies the existing
`text-foreground` theme utility, keeping the fix scoped to this section. The
browser suite checks the computed upcoming-cell text color against the current
theme foreground in both light and dark modes after the row transition settles,
in addition to its existing responsive/chart checks. QA screenshots are
regenerated by that suite.

Review changes are limited to the Training Performance component, its existing
API/browser test and this report. No schema, authentication, permission or
unrelated module changes are required. The previously documented date/duration
and location-mapping limitations remain explicit rather than introducing new
data-entry fields or guessing values.

Final verification after the review correction:

- `LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:performance`: **12 passed, zero failures/skips**, including both settled-theme text checks, live manual-attendance refresh, QR integration and simulated API failure isolation.
- `PORT=8080 BASE_PATH=/ pnpm run build`: passed repository TypeScript checks and both API/frontend production builds.
- `git diff --check`: passed.
- Regenerated desktop light/dark and mobile dark screenshots; visually confirmed readable upcoming rows in the final light capture.

The broader **48-test** Training integration result above preceded this scoped
theme/test correction. Only the affected 12-test suite and full build were rerun
afterward. Existing source-map notices and the frontend chunk-size warning remain
non-blocking. No database reset, existing-record overwrite or publication occurred.
