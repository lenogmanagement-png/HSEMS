# Project Hub → HSE MS: read-only integration API (Stage 3B-1)

**Status:** developed and tested locally on synthetic data. **Not deployed. Not connected to HSE MS. No credentials exist.**
Formal contract: [`openapi.json`](openapi.json) (OpenAPI 3.0.3). Code: `integration/` (`router.js`, `service_auth.js`, `views.js`), mounted from `server.js`.

## 1. Endpoints (all `GET`, under `/api/integration/v1`)

| Path | Scope | Purpose |
|---|---|---|
| `/health` | any valid client | Credential check; capabilities (permanent ids present, versioning, cutover, mapping) |
| `/manhours` | `manhours:read` | Reporting records (weekly / date range) with flags; filters `project, reference, from, to, month, verification, review, identifier` |
| `/manhours/{uuid}` | `manhours:read` | One record by permanent id |
| `/manhours/monthly` | `manhours:read` | Calendar-month cells for the Monthly Grid; `year` (required), `month, project, category, verification` |
| `/contracts` | `contracts:read` | Project/contract references, approved fields only (`id, reference, name, site, status`); filters `reference, status` |
| `/personnel` | `personnel:read` | Manpower Pool position, location, assignment-based availability; `availability, position, location, classification, project` |
| `/personnel/{MP-####}` | `personnel:read` | One person (name only with `personnel:identity`) |

Every other method returns **405** (after authentication). There are **no write endpoints**. Lists are paginated (`limit` 1–200, default 50; opaque `cursor`, bound to the data version → **409 `cursor_stale`** if the data changed). Unknown or invalid parameters return **400**.

**Response envelope:**
- `apiVersion`, `source.system` (`lenog-project-hub`), `requestId`, `generatedAt`, `data`, plus `page` and `meta` where relevant.
- Errors are returned as `{ error: { code, message } }`: 400 `unknown_parameter`/`invalid_parameter`/`missing_parameter`/`invalid_cursor`/`invalid_identifier`, 401 `auth_required`/`invalid_credentials`, 403 `insufficient_scope`, 404 `not_found`, 405 `method_not_allowed`, 409 `cursor_stale`, 429 `rate_limited`, 500 `internal_error`. All are documented per endpoint in `openapi.json`.

## 2. Service authentication

**Mechanism:** server-to-server **bearer tokens**, separate from user sign-in.
- Browser session cookies are never accepted.
- Caller-supplied roles or identity headers are ignored.

**Default deny:**
- The routes are **not mounted at all** unless `HUB_INTEGRATION_ENABLED=true` **and** at least one valid client is configured.
- Without that configuration the path falls through to the normal sign-in gate and returns no data (tested).

**Configuration** (server environment / Replit Secrets; **never in source**):

```
HUB_INTEGRATION_ENABLED=true
HUB_INTEGRATION_CLIENTS=[{"id":"hse-ms","tokenSha256":"<sha256 hex of the token>","scopes":["manhours:read","contracts:read","personnel:read"],"expires":"2027-01-31T00:00:00Z"}]
```

- Project Hub stores only the **SHA-256** of each token.
- Tokens must be at least 32 characters, from a cryptographic generator.
- Comparison is constant-time against every client.
- Expired or disabled clients are refused.
- Unknown scopes are dropped.
- Invalid client entries are refused and reported at start-up, without secrets.

**Issuing a token (later, by an authorised administrator, outside the assistant):** generate 32 random bytes as base64url. Give the token to HSE MS through its secret store. Put only `sha256(token)` in `HUB_INTEGRATION_CLIENTS`. Rotate by adding a new client, then disabling the old one.

**Scopes:**

| Scope | Allows |
|---|---|
| `manhours:read` | Manhour records and monthly figures |
| `contracts:read` | Project/contract references |
| `personnel:read` | Position, location, availability |
| `personnel:identity` | Adds the person's name. Grant only if approved |

**Rate limits** (per process):
- 300 requests/minute per client;
- 30 failed authentications/minute per IP;
- responses carry 429 with `Retry-After`.

**Logging:** one JSON line per request with request id, client id, route pattern, status and ms. No query values, tokens, hashes or personal data (tested).

## 3. Data rules

- **Read-only access:**
  - one `BEGIN READ ONLY` transaction per request, reading **only** the registers the endpoint needs;
  - never `/api/state`, never `readAll`;
  - GET requests write nothing: tested by checksum of every register and the audit count.
- **Identifiers:**
  - `id` is the permanent server UUID (from the server-only key map, which is never returned);
  - `legacyId` is the page id (`MHR-#####`);
  - `identifierStatus` is `permanent`, `legacy-only` (before the approved backfill) or `none`.
- **Versioning:** per-record versions are **not supported** by the register storage. `version.register` and `lastModified.register` describe the whole register (`recordVersioning: "unsupported"`).
- **Categories:** Project Hub's own (`lenog`, `subcontractor`, `categorySystem: "project-hub"`). **No mapping** to HSE MS Internal/Contract/Freelance (`categoryMapping: "not-approved"`).
- **Monthly status:**

  | Status | Meaning |
  |---|---|
  | `verified` | All contributing records verified; nothing unresolved |
  | `provisional` | Contains unverified records; nothing unresolved |
  | `incomplete` | Some hours could not be placed in a month and are listed under `unresolved` |
  | `history-only` | A stored Hub total exists but no reporting records |
  | `no-data` | No records and no stored total |

  - `reportedZero: true` marks a month where records exist with total 0, which is distinct from `no-data`.
  - `final` is true only for `verified`.
- **Monthly calculation:**
  - cross-month records count **only** through actual daily allocations;
  - otherwise they are listed in every month they span, with their **full** hours, never prorated;
  - missing start dates and duplicate or overlapping periods are listed the same way;
  - records with no valid end date go to `meta.unplacedRecords`;
  - `hubStoredMonthlyTotal` is Project Hub's existing figure (end-date rule), shown for comparison and **never changed**;
  - HSE MS historical figures are not read or imported;
  - **cutover: `not-configured`**.
- **Contracts** (allowlist — approved initial fields only):
  - returned: `id` (Project Hub id), `reference` (CTR / contract code, `null` where none), `name`, `site`, `status`;
  - **never returned:** PO / LOA numbers, values, budget, pricing, client, commercial references, phase, dates, region, kind, ODOS ids. The orders register is not read;
  - filters only on returned fields (`reference`, `status`);
  - no matching with ODOS or HSE MS by name or otherwise.
- **Manhour records** carry no purchase order (commercial reference, not approved); the `po` filter was removed.
- **Personnel** (allowlist):
  - returned: `id`, `position`, `classification` (Project Hub value), `location`, `availability`, plus `name` only with `personnel:identity`;
  - **never returned:** I/C (NRIC), phone, private contact, evaluations, blacklist / watchlist status, reason or approver, remarks, approvals, documents/competencies, site history;
  - `personnelStatus` is not held by Project Hub (`supported: false`);
  - ids are pool ids (`MP-####`), **not yet permanent UUIDs**;
  - no matching with HSE MS personnel.
- **Availability** (separate from blacklist status):
  - Project Hub never stores availability; the API derives it **only** from stored assignment records (Readiness and Allocation) with the Manpower Pool page's assignment rule (parity-tested against the page's own code);
  - the blacklist field is **never read**, so a person's output is identical whatever their blacklist status (tested, including a guard that fails if the field is accessed);
  - statuses: `available` (no current or planned assignment recorded — **not** an eligibility or deployability statement), `on-project`, `named-in-readiness`, `unknown` (an assignment record names the person but its project or Readiness entry no longer exists);
  - `meta.availabilityBasis: "assignments-only"`, `meta.eligibilityIncluded: false`.
  - Consequence to note: the Project Hub page shows a blacklisted person as "Blacklisted"; the API shows them by assignment like anyone else (e.g. `available`). HSE MS must not treat `available` as eligible to deploy.

## 4. Performance and storage limits

Each request reads whole JSON registers (Project Hub's current storage) and builds the view in memory. Measured on synthetic data (in-memory build only, excluding network/DB transfer):

| Manhour records | `mhr` register | key map | list build | monthly (1 year) |
|---|---|---|---|---|
| 2,000 | 283 KB | 158 KB | 46 ms | 72 ms |
| 20,000 | 2.8 MB | 1.6 MB | 196 ms | 308 ms |

This is adequate for low-frequency server-to-server polling (e.g. a Monthly Grid refresh). It **does not scale** to frequent polling or very large registers, because every request transfers the full registers.

**Before production-scale use:**
1. A per-process cache keyed by register version (small change).
2. Later, the "Stage 2" plan in `db.js`: move `mhr` (and `mpool`) into real tables with per-record version and `updated_at`. That would also enable record-level versioning, incremental sync (`updatedSince`) and stable cursors.

Rate limits are per process (autoscale instances each count separately).

## 5. Known limitations and open items

1. No production credentials exist. Issuing them needs approval (section 2).
2. Permanent ids exist only for records created after Stage 3A, or after the approved backfill. Before that most records are `legacy-only`.
3. Per-record versioning and modification time are unsupported (register-level only).
4. Category mapping (Project Hub ↔ HSE MS) and contract mapping (Project Hub ↔ ODOS) are not approved, so the API exposes no mapping.
5. Personnel ids are pool ids, not permanent UUIDs. `personnelStatus` is not available. Whether to grant `personnel:identity` is a business/DPO decision. Eligibility (including any restriction) is not exposed; if HSE MS needs it, a separately approved, minimal attribute would be required.
6. Cutover is not implemented (by decision). A future contract-specific cutover would be a configuration plus a `cutover` block in `meta`.
7. Network exposure: once enabled in a deployment, the API is reachable on the app's public URL, protected only by the token. A platform-level allowlist/mTLS isn't available on Replit autoscale. Keep it disabled until the HSE MS connection test, and use short-lived, narrowly scoped tokens.
8. Write and correction APIs (HSE MS correcting Project Hub records) are out of scope (Stage 3B-2+).
