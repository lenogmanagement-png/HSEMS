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
| `project-hub.test.ts` | 40 tests |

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
