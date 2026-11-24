# HSE MS development login / Preview recovery

Investigated and repaired 2026-11-24. No publication, production secret replacement, authentication bypass or existing-record deletion was performed.

## Exact root cause

The development backend had stopped before binding port 8080. Vite remained on port 24452 and correctly proxied `/api` to `http://127.0.0.1:8080`, but the missing API listener caused proxy HTTP 500 responses. The login component consequently displayed its existing server-unavailable error.

The actual startup error was:

```text
Recorded migration checksum mismatch: 013_hse_training_attendance_import
```

During the previous attendance-import work, the active development watcher applied the initial 013 migration. That same source file was then extended with preview-table SQL. The file's new bytes no longer matched the already-applied migration's recorded checksum. Startup correctly refused to proceed. This was an implementation mistake in the preceding work; changing the login error message would not repair it.

The first three lines of 013, including their original final newline, were independently verified to match the database's existing hash:

```text
7039ec3426fcbd976d1ff94e05b218a51cfc856d234dd4bb5f4136b28284fb74
```

Migration 011 and all other previously applied migrations matched their recorded hashes. The previous 011 mismatch had not returned. Participant-type declarations did not produce a compilation or runtime error.

Two independent development API watchers were also running and earlier logs contained `EADDRINUSE` errors on port 8080. Both eventually stopped serving because of the checksum mismatch. The redundant watcher was stopped; the remaining watcher now owns one healthy API listener. No workflow configuration or production process was changed.

## Repair and files changed for this recovery

- `lib/db/migrations/013_hse_training_attendance_import.sql`: restored the original, verified applied bytes. No database checksum was changed.
- `lib/db/migrations/014_hse_training_import_previews.sql`: moved the appended preview-table DDL into a new additive migration.
- `artifacts/api-server/src/lib/startup-migrations.ts`: registered 014 after 013; retained strict checksum verification and atomic startup migration behavior.
- `.gitignore`: included the new migration source.
- `artifacts/api-server/src/lib/hse-training-migration.test.ts`: added an immutable checksum regression test for 013 alongside the existing 011 test.
- `artifacts/api-server/src/lib/training-attendance.test.ts`: reproduces an installation with original 013 already recorded, upgrades through 014, checks the old journal row remains unchanged and checks repeat startup is safe. Existing attendance/import/Toolbox tests remain.
- `artifacts/api-server/src/lib/sso-auth.test.ts`: verifies a full synthetic OIDC callback produces an authorized session that can read HSE Training and permissions, while anonymous requests remain denied.
- `docs/hse-training-attendance-import.md`: corrected the migration description and linked this recovery.
- `docs/hse-login-preview-recovery.md`: this report.

No frontend login message, Vite proxy, authentication implementation or participant-type code needed changing. Attendance import, QR attendance and existing HSE Training functionality remain present.

## Runtime and Preview verification

| Check | Result |
| --- | --- |
| Development backend startup | Required schema verified; listening on `0.0.0.0:8080` |
| Direct API `/api/healthz` | HTTP 200, `{"status":"ok"}` |
| Direct and Vite-proxied `/api/auth/sso/config` | HTTP 200, `enabled: true`, existing LENOG portal URL |
| External Replit Preview `/api/auth/sso/config` | HTTP 200 with the same configuration |
| Browser `/login` on localhost and external Replit Preview | HTTP 200; Sign in with Lenog visible; no server-unavailable message; no page errors |
| SSO start endpoint | HTTP 302 to the existing LENOG `/api/oidc/authorize`; authorization-code flow, PKCE S256, state and nonce present |
| Published `/api/healthz` and `/api/auth/sso/config` | HTTP 200; published SSO enabled |
| Published `/login` in browser | Sign in with Lenog visible, no unavailable message or page errors |

The published application was not affected by this development startup failure. No publication or production write was used to check it.

## Authentication configuration still requiring operator action

Existing SSO issuer, client ID, client secret and redirect URI are present. Their values were not changed. Development currently inherits this callback:

```text
https://hse-management-system.replit.app/api/auth/sso/callback
```

That is the published application's callback. A flow started on Preview cannot reliably complete into Preview with a callback on a different cookie origin. The server outage and login-page error are repaired, but a real Preview SSO login still requires environment-specific identity-provider configuration.

For the current Preview host, the required development callback is:

```text
https://5ba57ec3-a206-42ce-8042-266d60e737f5-00-bogbzpd8vkwl.sisko.replit.dev/api/auth/sso/callback
```

A LENOG identity-provider administrator must register the development callback for an authorized development client (or approve it as an additional callback where supported), then set `SSO_REDIRECT_URI` in Replit's **testing-only** configuration to that exact registered address and restart the development API. Preserve the published callback, production client and production secrets. If a separate development client is required, use its issued development credentials only in the testing environment. Do not switch the callback before provider registration. Preview hosts can change, so recheck the active address before registration.

No real LENOG user credentials were available for a completed live SSO callback. Authenticated HSE Training access was instead verified through the full synthetic identity-provider flow in a disposable database, without bypassing production authentication.

## Data preservation

A pre-repair snapshot recorded row counts and deterministic whole-row digests for 56 existing public tables, excluding transient session/SSO-flow/rate-limit tables. After startup:

- All 55 existing non-migration tables had identical counts and digests.
- The migration journal increased from 9 to 10 rows solely by adding 014.
- All nine prior migration checksums were preserved and every applied source migration now matches its recorded hash.
- The new preview metadata table exists; no historical training, attendance, user or other business record was deleted or rewritten.

All write tests use disposable PostgreSQL clusters with both database variables overridden. No reset, checksum overwrite or production data fixture was used.

## Test and build results

**21 targeted tests passed, zero failures, zero skips.**

| Verification | Result |
| --- | --- |
| `LOG_LEVEL=error pnpm --filter @workspace/api-server exec tsx --test src/lib/hse-training-migration.test.ts src/lib/sso-auth.test.ts` | 6 passed, including immutable 011/013 hashes and a complete synthetic OIDC callback with authorized Training access |
| `LOG_LEVEL=error pnpm --filter @workspace/api-server run test:training:attendance` | 15 passed, including original-013 upgrade through 014, repeat startup, QR/public mobile attendance, Excel/CSV import, counters, authorization and existing Toolbox browser regressions |
| `PORT=24452 BASE_PATH=/ pnpm run build` | Passed library, API and frontend typechecks and production builds; migration 014 copied into the API bundle |
| Unmocked browser verification | Localhost, external Preview and published login pages all show the SSO button without unavailable errors or page exceptions |
| Final direct/proxied API checks and `git diff --check` | Passed |

The build retains the existing non-blocking UI sourcemap and frontend chunk-size warnings. The production build was generated locally; nothing was published or deployed.
