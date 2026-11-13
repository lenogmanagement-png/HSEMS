# Toolbox attendance category enhancement

The QR form now offers Contract Manpower, Freelance, Visitor, Client, LENOG Management and LENOG Staff. The field is labelled **Attendee Category**. Native radio inputs provide single selection, keyboard support and accessible labels inside rounded cards. The mobile layout is two columns by three rows, with wrapped labels, a green border/background and a check indicator for the selected category. Registration remains disabled until name, NRIC and category are supplied.

The public endpoint validates the submitted category directly, returning HTTP 400 for missing or unsupported values instead of silently converting them to Contract Manpower. Manual entry accepts the six categories. Administrator badges, per-meeting counts and the existing Generate Report print/PDF path use the same labels.

## Files

- `lib/db/src/toolbox-categories.ts`: shared category values, labels and counts.
- `lib/db/src/schema/hseToolboxMeetings.ts`: shared six-category validation for QR and manual registration.
- `lib/db/package.json`: browser-safe category module export, without database initialization.
- `artifacts/api-server/src/routes/toolboxAttendance.ts`: required category validation and storage.
- `artifacts/data-app/src/lib/toolbox-api.ts`: shared category types and labels.
- `artifacts/data-app/src/pages/toolbox-attendance.tsx`: label and responsive radio cards.
- `artifacts/data-app/src/pages/hse-toolbox.tsx`: administrator/manual-entry displays and category counts.
- `artifacts/data-app/src/components/toolbox-meeting-document.tsx`: correct labels in the existing report.
- `artifacts/api-server/src/lib/toolbox-attendance.test.ts`: validation and isolated PostgreSQL HTTP integration tests.
- `artifacts/api-server/src/lib/toolbox-attendance.browser.test.ts`: mobile, administrator and report browser checks using synthetic API fixtures.
- `artifacts/api-server/package.json`: test commands.

## Database compatibility

No DDL or data migration is required by the repository schema: `hse_toolbox_attendees.manpower_type` is `text NOT NULL DEFAULT 'contract'`, without an enum or category CHECK constraint. The existing column, API property `manpowerType`, stored `contract` and `freelance` values and default remain intact. The new stored values are `visitor`, `client`, `lenog_management` and `lenog_staff`.

No production database was accessed or modified. Existing records, QR generation, tokens, links, meeting information, registration fields and authentication code were not changed. Explicitly resubmitting an existing NRIC continues to correct that attendee's record, as before.

## Verification

Passed on 2026-11-13:

- `pnpm typecheck`.
- Frontend production build (`PORT=29468 BASE_PATH=/ pnpm --filter @workspace/data-app build`). Build succeeded with source-map and bundle-size warnings.
- Backend production build (`pnpm --filter @workspace/api-server build`).
- Two validation/integration tests, with no skips. All six categories were registered through the real HTTP route and read from isolated PostgreSQL storage and the real administrator route. Missing/invalid categories, missing NRIC, invalid token, anonymous administrator access, public response privacy, duplicate correction, category counts, closed attendance and unchanged legacy rows were checked.
- One Chromium browser suite: 24 submissions across six categories at widths 320, 375, 390 and 412; two-column/three-row layout; readable labels and no horizontal overflow; missing-category submission disabled; single selection and switching; visible check indicator; administrator labels and counts; report contents and invocation of the existing print function.

The integration suite ran against a fresh local PostgreSQL 16 cluster, in its own temporary schema, removed after testing. To rerun, explicitly supply a disposable test database:

```sh
TOOLBOX_TEST_DATABASE_URL=postgresql://user@localhost:5432/test_database pnpm --filter @workspace/api-server test:toolbox
```

Without `TOOLBOX_TEST_DATABASE_URL`, the storage integration test is skipped. The unit validation test still runs.

Start the frontend preview, then run the browser suite:

```sh
PORT=29468 BASE_PATH=/ pnpm --filter @workspace/data-app dev
TOOLBOX_BROWSER_URL=http://127.0.0.1:29468 pnpm --filter @workspace/api-server test:toolbox:browser
```

The browser suite uses `/repl/tools/bin/chromium` or `REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE`. It tests Chromium with mobile viewports and touch enabled, not native iOS Safari or physical iPhone/Android hardware. Report content and print invocation were verified; a native print dialog/downloaded PDF was not inspected. No separate attendance CSV/XLSX export exists in the Toolbox module. Deployment and live-database verification are outside these local test results.
