# HSE Training QR Attendance — completion report

Implemented in the development source and verified with disposable PostgreSQL databases, synthetic sessions/participants, and browser automation. No publishing or deployment was performed. Test database URLs override both application database variables; no production training, attendance, Toolbox or manpower records are used as fixtures.

## 1. Existing Toolbox functionality inspected and reused

- Inspected `routes/toolboxAttendance.ts`, `routes/hseToolbox.ts`, `pages/toolbox-attendance.tsx`, `pages/hse-toolbox.tsx`, `lib/toolbox-api.ts`, and the Toolbox schemas/tests.
- Extracted the existing local `qrcode` canvas rendering into `AttendanceQrCode`, used by both Toolbox and Training. Toolbox keeps its 220px size, margin and error-correction settings. QR tokens never leave the application for an external image-generation service.
- Extracted the existing branded mobile public-page shell into `PublicAttendanceShell`, used by both public forms.
- Reused existing buttons, inputs, labels, dialogs, React Query, public-route separation and approved-account/HSE/view-only authorization middleware.
- Adopted the Toolbox token-link, minimal public response, per-session database uniqueness, and open/close patterns.
- Kept Toolbox API/schema/data behavior unchanged, including its existing duplicate upsert behavior. Training deliberately rejects duplicates without overwriting the first submission. Training uses its own tables and tokens.

## 2. Implemented training attendance functions

- Public route `/training-attendance/:token`, outside the login provider and staff layout. Shows title, date, venue, trainer and organizer.
- Accessible mobile form requiring full name, NRIC/passport, company and participant type, with optional position. Participant types are LENOG Staff, Contract Manpower and External Participant. Passport entry accepts letters and numbers.
- Exact success message: “Attendance Successfully Recorded. Thank you for attending this HSE Training.”
- Exact closed message: “Attendance registration for this training session is closed.”
- Per-session 256-bit random tokens; QR generation is idempotent, unique per session, and closed by default. Open registration is an explicit authorized action.
- Generate/view/hide/download PNG/print QR, copy attendance link, open public page, and open/close registration controls.
- Identification normalization removes whitespace/hyphens and uppercases letters. A database uniqueness constraint enforces one identity per session, including concurrent submissions. The same identity can attend other sessions. Duplicate messages contain no stored identification or participant details.
- Attendance & Records lists saved training sessions; selecting a session opens its attendance panel. Session details also expose **Attendance & QR**.
- Staff panel shows registered/confirmed totals, participant-type breakdown, identification, company/position, source, timestamps and optional manpower link. Lists support status/type filters.
- Public QR submissions record Present attendance. Authorized HSE users can add manual Present/Pending/Absent attendance and correct status to Present/Absent/Pending/Cancelled. Stale status changes are rejected. Cancellation preserves the original entry.
- Session counters and dashboard poll every five seconds; the public form refreshes open/closed information every ten seconds. The server checks registration state on every submission, independently of polling.
- Registered totals exclude Cancelled entries. Confirmed totals count Present entries. Cancelled/archived sessions contribute no attendance to totals. Dashboard unique participants deduplicate normalized identification across the filtered active sessions. Planned participants remain separate estimates.
- Cancelling or archiving a training session closes its registration within the session update transaction. Rescheduling/restoring does not silently reopen registration. Row locks serialize registration/submission/control changes.
- Authorized, exact-identification matching to active Manpower Database profiles. Staff explicitly verify and select a match; public submissions never query or create manpower profiles. Only ID/name/position are returned by the protected match endpoint. Existing manpower rows are never edited by attendance linking.
- Filter-respecting CSV attendance export, with registration timestamps and spreadsheet-formula protection.
- Persistent attendance/control audit events include actor, event, time and relevant status/link changes. Public events have no staff actor. Audit history is protected against UPDATE/DELETE/TRUNCATE and avoids copying identification or QR tokens into event payloads.

## 3. Files added or modified

Added:

- `lib/db/src/schema/hseTrainingAttendance.ts`
- `lib/db/migrations/012_hse_training_qr_attendance.sql`
- `artifacts/api-server/src/lib/hse-training-attendance.ts`
- `artifacts/api-server/src/routes/trainingAttendance.ts`
- `artifacts/api-server/src/lib/training-attendance.test.ts`
- `artifacts/data-app/src/components/attendance-qr-code.tsx`
- `artifacts/data-app/src/components/public-attendance-shell.tsx`
- `artifacts/data-app/src/components/training-attendance-dialog.tsx`
- `artifacts/data-app/src/lib/training-attendance-api.ts`
- `artifacts/data-app/src/pages/training-attendance.tsx`
- `docs/hse-training-qr-attendance.md`

Modified:

- `.gitignore`: track the migration; ignore generated test output.
- `lib/db/src/schema/index.ts`: export the new models.
- `lib/db/src/hse-training.ts`: shared participant schema, types/constants and numeric attendance KPIs.
- `artifacts/api-server/package.json`: add `test:training:attendance`.
- `artifacts/api-server/src/lib/startup-migrations.ts`: register migration and verify structures, keys and audit protection.
- `artifacts/api-server/src/routes/index.ts`: mount public routes before authentication and management routes behind existing authentication.
- `artifacts/api-server/src/routes/hseTraining.ts`: calculate actual filtered attendance and close registration on archive/cancellation. Dashboard data uses a consistent read transaction.
- `artifacts/api-server/src/app.ts`: redact public training tokens in request log paths.
- `artifacts/api-server/src/lib/hse-training.test.ts`: adapt isolated setup to the new dependent tables and assert zero initial attendance.
- `artifacts/data-app/src/App.tsx`: register the public training attendance route.
- `artifacts/data-app/src/pages/hse-training.tsx`: enable attendance management, actual KPI values and polling; retain the existing sidebar placement below Site Reporting and above Scheduled Waste.
- `artifacts/data-app/src/pages/hse-toolbox.tsx`: use the shared QR renderer.
- `artifacts/data-app/src/pages/toolbox-attendance.tsx`: use the shared public shell.

The earlier sidebar placement change in `components/layout.tsx` is preserved. No authentication role definitions or grant rules were changed.

Synthetic browser screenshots are generated under the ignored `artifacts/test-results/` directory. Historical Phase 1 screenshots are preserved.

## 4. API endpoints

Public, token-protected, rate-limited, no login:

| Method/path | Function |
| --- | --- |
| `GET /api/public/training/:token` | Return only title/date/venue/trainer/organizer/effective registration state. |
| `POST /api/public/training/:token/attend` | Validate and create one Present attendee; return only `{ok:true}`. |

Authenticated HSE management base: `/api/hse/training/:id/attendance`.

| Method/suffix | Function |
| --- | --- |
| `GET /` | Filtered attendance list, whole-session totals and QR/control metadata. |
| `POST /` | Add validated manual attendance. |
| `GET /export` | Download filtered CSV. |
| `POST /qr` | Generate/retrieve this session's stable QR attendance URL. |
| `PATCH /registration` | Open/close registration. |
| `PATCH /:attendanceId` | Correct status with an `expectedStatus` conflict check. |
| `GET /:attendanceId/manpower-matches` | Find active exact-identification matches. |
| `PATCH /:attendanceId/manpower` | Link/unlink a verified manpower profile. |

Extended existing endpoints:

- `GET /api/hse/training/statistics`: actual Present attendances and unique participants, respecting existing training filters and excluding cancelled/archived sessions.
- Training update/status/archive actions: close registration when a session is cancelled or archived, preserving attendance history.

Anonymous, unapproved and denied users cannot access staff lists/exports/matches. Existing HSE view-only users may read but cannot mutate. Public tokens are not database IDs, never authorize staff management and are redacted from request log paths. Public and staff attendance responses use `Cache-Control: no-store`; public API responses expose no participant list, identification, manpower data or user IDs. Unexpected attendance API errors return a generic message without echoing SQL or submitted personal data.

Public limits are stored in PostgreSQL, shared across API processes: 60 POST attempts/minute per source IP, 300 POST attempts/minute per token, and 120 public GET requests/minute per source IP. Responses return HTTP 429 and `Retry-After`. Only hashed rate keys are stored, with expired entries cleaned up. The existing reverse-proxy IP configuration is preserved; high-volume events behind one shared IP may need to wait for the next limit window.

## 5. Database changes

Migration `012_hse_training_qr_attendance.sql` creates only training-specific objects:

| Object | Contents |
| --- | --- |
| `hse_training_registration` | Session foreign-key/primary-key, unique random token, open/closed state, timestamps. |
| `hse_training_attendance` | UUID, session relationship, participant fields, normalized identification, participant type, status/source, optional manpower relationship, timestamps; unique session/identification pair. |
| `hse_training_attendance_audit` | UUID, session/attendance/user relationships, event, before/after status/link payloads, timestamp. |
| `hse_training_attendance_rate_limits` | Hashed rate key, attempts, expiry. |

Includes session/history/expiry indexes, field/category/status/source checks and the attendance audit immutability function/trigger. Manpower links use `ON DELETE SET NULL` to preserve attendance if the external profile is administratively removed. No existing table is reset, rebuilt or backfilled; no existing training/Toolbox/manpower rows are updated by this migration. Startup migration checks and repeatability were verified in isolated databases. The SQL is packaged with the API production bundle.

## 6. End-to-end results

- `pnpm --filter @workspace/api-server test:training:attendance`: **14 passed, 0 failed, 0 skipped**.
- Existing Toolbox browser suite, executed as a separate child runner against the local development UI with synthetic API fixtures: **1 passed, 0 failed, 0 skipped**. Covers all six Toolbox participant types and mobile widths.
- `pnpm --filter @workspace/api-server test:training`: **9 passed, 0 failed, 0 skipped**.
- `pnpm --filter @workspace/api-server exec tsx --test src/lib/production-startup.test.ts`: **5 passed, 0 failed, 0 skipped**, including startup with the packaged attendance migration, authenticated existing routes and isolated health checks.

| Requested case | Result |
| --- | --- |
| Create training | Authorized real API creates synthetic sessions. |
| Unique QR | Distinct 64-hex tokens per session; repeat generation retains the same URL; closed initially. |
| Mobile public link | Android and iPhone sized, touch-enabled browser contexts load the public form without authentication; no horizontal overflow on the tested form. |
| Submit participant | Validated public POST returns success; mobile success message is verified. |
| Correct session | Staff list and database foreign keys associate attendance with the intended session. |
| Counter updates | Staff polling updates the confirmed counter after a separate mobile submission; dashboard KPIs agree with saved records. |
| Duplicate prevention | Concurrent repeated submissions yield one row; case/spacing/hyphen variants return a friendly 409 without overwriting the first name. |
| Same person, another training | Accepted; total attendances increase while unique participants remain deduplicated. |
| Close attendance | Staff browser control and API both close registration. |
| Reject closed submissions | Server returns the exact closed message and creates no new row; the public page removes the form. Cancellation also closes registration and excludes totals. |
| Export list | API and browser download CSV; status/type filters, timestamps and formula protection verified. |
| Toolbox regression | Real create/public submit/duplicate-upsert/close flow passes; legacy synthetic Toolbox rows and manpower profiles remain unchanged. Existing mobile/QR browser suite passes. |

Additional checks: invalid participant values and forbidden extra fields; unauthorized/manual/status/QR/link writes; private list/export/match protection; stale status updates; manual Pending/Present/Cancelled counts; planned estimates unchanged; exact authorized manpower linking and mismatch rejection; rate-limit rejection without attendance insertion; append-only audit; repeat migration without lost history; QR PNG download, print popup and clipboard copy; public token log redaction; no browser page errors.

Mobile tests use Chromium with Android/iPhone viewport, touch and user-agent emulation. Physical device scans and native Safari/WebKit were not available in this environment.

## 7. Production build

`PORT=24472 BASE_PATH=/ pnpm run build`: **passed (exit 0)**, including library/frontend/API type checks and production bundles. Existing nonblocking shared-UI sourcemap and large-bundle warnings remain. No publish/deploy action was taken.

## 8. Configuration and outstanding work

Set server environment variable `HSE_PUBLIC_APP_URL` to the published HTTPS application address, optionally including its application base path. For example, `https://your-published-hse-domain.example`. The value is not inferred from browser origin, Host or forwarded headers. Credentials, query strings, fragments, insecure public HTTP and known preview domains are rejected. Explicit localhost HTTP is supported only outside production for local tests.

When the address is missing/invalid, staff see a configuration message and QR generation/opening is blocked. Existing attendance can still be viewed/exported and registration can still be closed. No development preview URL is silently shared. Local tests configured a synthetic public HTTPS URL for URL validation and explicit localhost for browser workflows; they did not change production configuration.

No known functional failures remain in the verified flows. Before publishing, configure/verify the real public address and perform physical QR scans on representative Android/iOS devices. Native iOS Safari behavior is a remaining acceptance check. Registration establishes self-reported Present attendance; HSE staff retain correction controls.

Supporting-document uploads and full analytics/Excel/PDF reporting remain outside this QR enhancement. No deployment has been performed.
