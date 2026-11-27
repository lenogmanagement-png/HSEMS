# HSE Matrix — Phase 1

The HSE Training matrix is available at `/hse/training/matrix`, between Attendance & Records and Training Analytics in both the section navigation and sidebar.

## Scope and use

The matrix starts empty. HSE super admins and system super admins with an approved, persisted account can add and edit job categories, positions and training types. Other authorized HSE users can view and export it. The API enforces the same permissions independently of the interface.

1. Add Job Category, then Add Position under that category.
2. Use Manage Training Types to add a name, optional category, frequency and remarks.
3. Select a position/training cell to add X; select it again to remove X. Each change is saved immediately to PostgreSQL. A saved status appears only after the server accepts it.
4. Use Manage Job Categories or Manage Positions to edit names or move a position to another category.
5. Archive an unused entry by typing its exact name. A category with active positions cannot be archived. Positions and training types with assigned requirements must have their X markings cleared first. Archiving retains the underlying record.
6. Export Excel downloads an XLSX workbook with category groups, position rows, training names, a frequency row and X markings. It includes wrapped headings, alternating row colors and frozen left columns/header rows.

Frequency is initially **Not set**. Admins can explicitly choose No Expiry, Months or Years and enter a custom positive number (including fractions, up to 1,000,000). This is a display attribute, not certificate validity or an expiry calculation.

The matrix supports keyboard-operable cells with checkbox semantics, horizontal and vertical scrolling, fixed Job Category and Position columns, a fixed header, alternating rows, and existing light/dark theme variables.

## Storage and migration

`lib/db/migrations/020_hse_matrix_phase1.sql` is additive, contains no seed data and is included in the existing checksum-protected, transactional startup migration runner. It creates:

| Table | Purpose |
| --- | --- |
| `hse_matrix_job_categories` | Manually entered categories and archive metadata |
| `hse_matrix_positions` | Positions linked only to matrix categories |
| `hse_matrix_training_types` | Names, optional categories, frequency values/units and remarks |
| `hse_matrix_requirements` | Required position/training pairs; absence means blank |

Active names are unique ignoring case and surrounding spaces. Position names are unique within their category. Foreign keys prevent broken references. Writes are serialized transactionally; record versions and expected cell state prevent silent conflicting edits. Export and matrix reads use a consistent database snapshot.

No manpower, attendance, certificate, training register or analytics integration is included. Pre-existing unfinished migration `019_hse_training_matrix.sql` and its draft competency code have been preserved and are not registered as startup migrations by this change. Existing workspace PPE changes have also been preserved.

`021_hse_matrix_frequency_validation.sql` adds an explicit frequency consistency constraint, preserving the exact contents and checksum of the already applied `020` migration. Both migrations are safe to apply repeatedly.

## Files added

- `lib/db/migrations/020_hse_matrix_phase1.sql`
- `lib/db/migrations/021_hse_matrix_frequency_validation.sql`
- `lib/db/src/schema/hseMatrixPhase1.ts`
- `lib/db/src/hse-matrix.ts`
- `artifacts/api-server/src/routes/hseMatrix.ts`
- `artifacts/api-server/src/lib/hse-matrix-export.ts`
- `artifacts/api-server/src/lib/hse-matrix.e2e.test.ts`
- `artifacts/data-app/src/components/hse-matrix.tsx`
- `artifacts/data-app/src/lib/hse-matrix-api.ts`
- `docs/hse-matrix-phase1.md`

## Existing files updated

- `.gitignore` — allow the additive migration to be tracked.
- `lib/db/package.json` — shared matrix input/types export.
- `lib/db/src/schema/index.ts` — Phase 1 schema export.
- `artifacts/api-server/package.json` — matrix test command.
- `artifacts/api-server/src/lib/startup-migrations.ts` — migration registration and schema/primary-key validation.
- `artifacts/api-server/src/lib/hse-training.test.ts` and `training-attendance.test.ts` — adapt disposable migration fixtures to pre-existing draft foreign keys; application behavior is unchanged.
- `artifacts/api-server/src/lib/toolbox-attendance.browser.test.ts` — wait for DOM readiness and the existing UI assertions rather than external font loading during navigation.
- `artifacts/api-server/src/routes/index.ts` — matrix route registration ahead of the generic training record route.
- `artifacts/data-app/src/App.tsx` — matrix page route.
- `artifacts/data-app/src/components/layout.tsx` — sidebar entry.
- `artifacts/data-app/src/pages/hse-training.tsx` — section entry and matrix rendering.

## Verification

Run the isolated PostgreSQL/API/browser suite with:

```sh
pnpm --filter @workspace/api-server test:training:matrix
```

The suite replaces both database environment variables with a freshly created disposable PostgreSQL cluster before importing the application. Synthetic users, categories, positions, types and requirements exist only there. The cluster is stopped and removed in `finally`, without deleting or resetting records in the configured application database. Browser screenshots are written under the ignored `artifacts/test-results/hse-matrix/` directory.

The suite covers blank storage, migration repeatability, permissions, duplicate names, category/position/type creation and editing, custom/unset/no-expiry frequencies, optimistic conflicts, X selection/removal and refresh persistence, confirmed unused-only archives, real XLSX contents and formatting, sidebar/tab ordering, both scroll axes and sticky geometry, desktop/mobile rendering, light/dark themes, reader restrictions, and unchanged training/attendance/manpower snapshots.

Build and existing training regression commands:

```sh
PORT=24452 BASE_PATH=/ pnpm run build
pnpm --filter @workspace/api-server test:training:integration
pnpm --filter @workspace/api-server exec tsx --test src/lib/production-startup.test.ts
```

No publishing or deployment command is part of this work.

## Completion results

| Requested verification | Result |
| --- | --- |
| HSE Matrix tab/sidebar and initial empty state | Passed |
| Add/edit job category | Passed |
| Add/edit position | Passed |
| Add/edit training type, category and remarks | Passed |
| Frequency persistence: custom values, Months, Years, No Expiry and Not set | Passed |
| Select/remove X, conflict handling and persistence after refresh | Passed |
| Horizontal/vertical scrolling and sticky columns/header | Passed |
| Excel download, frequency row, X values, grouping, wrapping and frozen panes | Passed |
| Dark/light and mobile layout | Passed |
| Confirmed unused-only archival and retained records | Passed |
| Backend authorization, duplicate protection and unchanged existing record snapshots | Passed |
| Production build and startup | Passed |

- Matrix suite: **8/8 passed**, including API/database and Chromium checks covering the requested acceptance cases.
- Existing register/planner, analytics and dashboard performance checks passed. The combined integration run initially reported 50/52; both failures represented the same nested Toolbox browser test waiting for external page resources. After changing test navigation to DOM readiness, the focused attendance suite passed **16/16**, including that nested Toolbox suite. No Toolbox application code changed.
- Production startup suite: **5/5 passed**, including migrations, authentication, health and startup failure handling.
- `PORT=24452 BASE_PATH=/ pnpm run build`: **passed**, including shared-library, API and frontend TypeScript checking and both production bundles. Existing non-blocking source-map and large-bundle warnings remain.
- Final API typecheck and `git diff --check`: **passed**.
- The configured application database has both `020` and `021` recorded with matching file checksums. All four matrix tables were verified to contain **zero rows**. No synthetic data was inserted there.
- Synthetic test clusters were stopped and deleted; generated regression screenshots were restored to avoid unrelated tracked changes. Matrix QA screenshots remain under the ignored test-results directory.
- Phase 1 only. No deployment or publication was performed.
