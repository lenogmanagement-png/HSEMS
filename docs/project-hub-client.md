# Project Hub read-only client (HSE MS Stage 3B-2)

**Status (2026-11-16):** developed and tested locally against a synthetic server only. Not wired to any route, page or job. Not connected to any Project Hub. No credentials exist. Not deployed.

## Contract

- Source: Project Hub Stage 3B-1 — `docs/openapi.json` (OpenAPI 3.0.3, `info.version` "1", base `/api/integration/v1`) and `docs/README.md`, supplied as from commit `b432aa7` / tag `stage3b1-readonly-api-rc1`.
- Neither file records the commit or tag, so the version is **as supplied, not independently verified**.
- `project-hub.test.ts` checks the client against `docs/openapi.json`:
  - every path and query parameter matches;
  - every documented example validates;
  - every response from the synthetic server validates.
- If either file changes, re-run `pnpm --filter @workspace/api-server run test:project-hub`.

## Code — `artifacts/api-server/src/lib/project-hub/`

| File | Purpose |
|---|---|
| `contract.ts` | Spec enums, per-endpoint parameter validators, response types |
| `config.ts` | Server-only settings (below) |
| `client.ts` | `ProjectHubClient`: GET only, bearer auth, timeout, safe retry, pagination with stale-cursor restart, personnel allowlist |
| `assess.ts` | Pure checks: monthly cell usability, contract / category / classification mapping (approved maps empty), availability meaning |
| `project-hub.mock.ts` | Synthetic Project Hub for tests (127.0.0.1, random tokens, synthetic data) |
| `project-hub.test.ts` | 50 tests |

## Settings (none set; ask before setting)

| Variable | Value |
|---|---|
| `PROJECT_HUB_INTEGRATION_ENABLED` | Must be `true`; off by default |
| `PROJECT_HUB_BASE_URL` | `https://…/api/integration/v1` (plain `http` is accepted for loopback only) |
| `PROJECT_HUB_SERVICE_TOKEN` | Token issued by a Project Hub administrator; ≥ 32 characters |

The token is separate from the Lenog SSO secrets.

## Rules the client enforces

- **Monthly cells:** a cell is usable only if all of these hold:
  - status is `verified` and `final`;
  - nothing is `unresolved`;
  - the project is found.
- **Cross-month records:** a record without daily allocation is never prorated.
- **Mapping:** contract and workforce mappings are empty until approved. The contract map is keyed by Project Hub id only, never by name or reference.
- **Personnel names:** dropped unless HSE MS opts in with `allowPersonIdentity`, even when Project Hub grants `personnel:identity`.
- **Personnel fields:** any field outside the allowlist is dropped, and its name (not its value) is reported.
- **Availability:** `available` means no assignment is recorded. It never means eligible.
- **Cutover:** Project Hub's monthly meta must say cutover `not-configured`.

## Stage 3B-3B: HTTP 401 compatibility correction (2026-11-16)

**Problem found in the first isolated end-to-end run.** Project Hub (or a layer in front of it) can answer 401 without the integration error envelope. Before this fix the client had two flaws:
- it read a JSON 401 of another shape as a generic `http_error`;
- it trusted any JSON `error.code` without checking that the body was Project Hub's envelope.

**Fix (`client.ts`, response classification only):**

| 401 response | Result |
|---|---|
| Documented error envelope (`apiVersion` "1", a documented `error.code`, `error.message`, and `source.system` = `lenog-project-hub` if present) | Its code: `auth_required` or `invalid_credentials`. Any other code on a 401 gives `unexpected_response`. |
| No envelope, but the documented `WWW-Authenticate: Bearer realm="project-hub-integration"` header | `invalid_credentials` if a token was sent, otherwise `auth_required`. `reason` is `integration_realm_header_only`. |
| No envelope and no realm (HTML, plain text, empty, or other JSON) | `integration_unavailable`, `reason` `unauthorized_without_integration_envelope`. This makes no claim about the token and does not assert the integration is disabled. |

**Other answers:**
- A 3xx is `integration_unavailable` with reason `redirected`.
- Other non-envelope 4xx responses are `integration_unavailable` with reason `error_without_integration_envelope` or `non_json_response`.
- A 5xx without an envelope stays `http_error`.

**Unchanged:**
- Successful responses.
- Retry policy: authentication failures and `integration_unavailable` are never retried.
- Token handling.
- All HSE MS application code.

`ProjectHubError` gains an optional `reason` field.

**Tests:** 10 regression tests were added (50 in total). The synthetic server now simulates:
- the sign-in fall-through as a redirect, a JSON 401, an HTML 401 and an empty 401;
- integration 401s as the full envelope, the realm header only, or a spoofed code without `apiVersion`.

Three of the new tests fail against the previous client (`rc1`) and pass with the fix.
