# PPE QR collection — completion report

Connection recovery and the current canonical `/ppe/collection` route are documented in [PPE QR connection recovery](ppe-qr-connection-recovery.md). The management interface now resides in the dedicated QR PPE COLLECTION tab.

Implemented and verified in development. No publishing, deployment, database reset, or production data changes were performed. Tests create fresh temporary PostgreSQL clusters and use synthetic workers, contracts, receipts, issuances, and adjustments. The stock-adjustment work already present in this workspace is preserved.

## 1. New functions

**PPE Inventory → PPE QR Collection** provides Generate, View, Download (PNG), Copy Link, and Activate/Deactivate controls for one stable public QR. Generating again reuses its token, so existing printed copies continue to resolve. Inactive links refuse public reads and submissions. Deactivation does not cancel pending requests or prevent staff from processing them.

The mobile **LENOG PPE COLLECTION FORM** resolves before the administrator authentication provider and offers three steps:

1. Full name, NRIC/passport, phone, and a valid contract selected from existing records.
2. Multiple active PPE items, units, available quantities, and positive whole quantities. Zero availability shows **Out of Stock**.
3. Worker/contract/item/quantity/date summary and an explicit review checkbox before submission.

Successful submission produces **Pending Collection** and a unique reference. It does not reserve or deduct stock. Personal inputs are cleared from application state after success and are not placed in local/session storage or response URLs.

**QR PPE Requests** on the existing PPE page lists reference, worker, contract, lines/quantities, request date, status, and actions. Authorized HSE administrators can review masked identifiers and audit events, confirm physical handover, reject, cancel, view issuance history, and export issued records. Confirmation requires an acknowledgement that the worker, contract, and physical handover have been verified. Rejection/cancellation require a reason.

Requests poll every 15 seconds and offer manual refresh. A successful handover refreshes requests, inventory, the existing issuance register, verification, and the HSE dashboard before closing the review dialog.

### Contract and worker rules

- Contracts come from the existing master `contracts` rows and External Project Register, not a hardcoded list. SRFs are excluded. Cancelled, completed, hidden, and expired entries are unavailable; ongoing/on-hold entries remain eligible under the existing project-active semantics. Invalid nonempty end dates fail closed.
- Stored contract values retain the existing convention: the first holder of a CTR stores that CTR, duplicate CTR rows use their existing row-specific value, and external projects use their project reference/fallback. Public selectors use opaque keyed tokens instead of those internal values or IDs.
- Matching uses a unique active normalized NRIC/passport **and** matching normalized name in `hse_manpower`. If there is no active roster match candidate, the existing Manpower Database is checked similarly. Ambiguous or mismatched records remain unlinked for staff review.
- No manpower profile is created, updated, or overwritten. Submitted details are retained on the request, including when no profile matches. A matched roster employee reference is carried into the existing issuance record.

## 2. Database changes

Additive migration `017_hse_ppe_qr_collection.sql` introduces:

| Table | Purpose |
| --- | --- |
| `hse_ppe_qr_config` | Singleton stable token, active state, verified URL/time, administrator attribution |
| `hse_ppe_qr_requests` | Unique reference/submission UUID, encrypted identity/phone, worker/contract snapshots, optional manpower links, status and staff decision |
| `hse_ppe_qr_lines` | Per-item quantities and name/unit snapshots tied to existing PPE items |
| `hse_ppe_qr_audit` | Append-only submission, decision, return, configuration, and export events |
| `hse_ppe_qr_rate_limits` | Database-backed hashed abuse-control buckets |

Nullable metadata is added to existing `hse_ppe_issuance`: QR request link, issuance reference/method, manpower links, precise issue timestamp, and confirming user. Existing rows retain their receipt/issuance data; their method defaults to `manual`. A unique partial index prevents more than one issuance line per QR request/item.

Triggers protect request snapshots and terminal decisions, prevent alteration/erasure of request lines and audit events, and protect QR issuance details. Returns and holding-condition updates remain supported and generate audit entries. QR holdings cannot be deleted or have their quantities silently edited; corrections use the existing adjustment ledger. Foreign keys preserve request/worker/item links.

Migration 017 is registered with the existing transaction/checksum-based startup runner. Required columns, keys, and protection triggers are checked before requests are served. Schema definitions are included for development tooling; production uses the existing startup migration path, not schema reset/push commands.

## 3. Routes and API endpoints

Public browser route: `/ppe/collection`. Previously printed `/ppe-collection/:token` links remain supported.

| Method | API endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/public/ppe-collection/health` | Minimal PPE service marker |
| GET | `/api/public/ppe-collection/:token/verify?challenge=…` | Rate-limited proof that the configured public URL reaches the same QR configuration and encryption key; no worker/inventory data |
| GET | `/api/public/ppe-collection/:token` | Active-form metadata, eligible contract/item tokens, availability and signed form challenge |
| POST | `/api/public/ppe-collection/:token/requests` | Validated, confirmed public collection request; response contains only reference/status |
| GET | `/api/hse/ppe/qr/config` | Authorized QR state and verified URL |
| POST | `/api/hse/ppe/qr/config/generate` | Generate/reuse and verify the stable QR, then activate |
| PATCH | `/api/hse/ppe/qr/config` | Activate with re-verification, or deactivate |
| GET | `/api/hse/ppe/qr/requests` | Latest 500 requests with item lines and decision information |
| GET | `/api/hse/ppe/qr/requests/:id` | Masked identification/phone and request audit trail |
| POST | `/api/hse/ppe/qr/requests/:id/decision` | Confirm physical handover, reject, or cancel |
| GET | `/api/hse/ppe/qr/export` | All issued QR item lines as CSV; identifiers and phones excluded |

Existing `/api/hse/ppe/issuance` includes QR reference, method, links, timestamp, and confirmer. The existing issuance register displays the QR reference next to its holder. Existing return/delegation tracking continues to work. QR identifiers and phones are masked for ordinary HSE readers; full QR identifiers are available to the existing HSE/system administrator readers. Access to non-QR records is unchanged.

## 4. Stock deduction

Handover confirmation runs inside **one database transaction**:

1. Lock the request and reject conflicting terminal decisions. A repeat of the same decision returns the recorded result.
2. Revalidate the selected contract and lock its source records.
3. Lock all selected PPE rows in ascending ID order; verify each item is active, its unit matches the request snapshot, and sufficient stock exists for every line.
4. Insert one **existing `hse_ppe_issuance` row** per item. Multiple lines share the request UUID as the existing batch identifier.
5. Record `issued`, server date/time, staff identity, and the audit event, then commit.

The shared stock calculation remains:

```text
On hand = receipts − direct issuances + adjustment differences
```

Opening balances already represented by receipts are not added again. QR rows are direct issuances, so stock changes through the normal ledger automatically. No stored stock quantity is overwritten. The existing item revision/movement triggers serialize these locks with receipts, other issuances, and stock adjustments. Failure on any line rolls back the whole handover. Unique request/item issuance keys and request locks prevent duplicate deductions.

All-locations stock is used by this single main collection QR; created issuances have no fabricated site allocation. Existing delegated holdings remain excluded from a second stock deduction. Existing returned PPE remains subject to the current rule: recording a return tracks the holding but does not replenish new-stock quantities automatically.

## 5. Security and deployment configuration

- Existing approved `hse_super_admin` and `super_admin` roles manage QR configuration, requests, decisions, history, and exports. Ordinary HSE editors, view-only users, pending accounts, anonymous callers, and preview guests gain no QR administration permission. Existing authentication settings and manual PPE editing permissions are unchanged.
- Only designated public collection/verification endpoints bypass administrator login. Public item/contract selectors are opaque HMAC values; no manpower or administrative database IDs are exposed.
- Request NRIC/passport and phone are encrypted with AES-256-GCM. Ciphertext stays out of API responses. Matching is server-side and does not expose whether a public worker has an existing profile. Confirmed issuance details use the established protected issuance ledger; QR fields are masked for ordinary HSE readers and omitted from CSV exports.
- Public APIs send no-store/no-referrer headers. QR API tokens are redacted from ordinary request logs. Public parser errors and route errors do not echo submitted personal information or SQL. The public form has a 16 KB parser limit and strict field/line/quantity validation.
- Database rate limits apply per client IP, connection peer, and submission token. The peer bucket prevents arbitrary forwarded-IP values from bypassing the limit. Expired buckets are cleaned up; raw IP/token values are not stored in the rate table.
- Signed, expiring form challenges, a short minimum form age, a honeypot, same-origin browser submission checks, explicit summary confirmation, and pending-only stock handling provide layered abuse protection. The phone UI does not rely on the worker's clock for its minimum review delay.
- A unique submission UUID makes exact retries safe. A keyed canonical payload fingerprint rejects a fresh duplicate submission while the original is pending, or within ten minutes of a recent terminal request. Request snapshots and audit history cannot be edited away by administrators through this feature.
- CSV cells use the existing formula-escaping helper. Exports themselves are audited.

Before activating outside development, provision:

| Setting | Requirement |
| --- | --- |
| `HSE_PUBLIC_APP_URL` | The real public HTTPS application origin/base URL, with working frontend and `/api` routing. Preview hosts are refused. Production also refuses local/internal names and IP literals. |
| `PPE_QR_PII_KEY` | A securely generated 64-character hexadecimal AES-256 key in secrets storage, stable across instances and backed up securely. It is also used to derive selector/challenge proofs. Do not put it in source control. |

Generation/activation verifies a fresh signed proof through that public API address and checks that the collection page serves frontend HTML. Verification failure leaves an ungenerated configuration inactive and refuses activation. No preview URL is automatically substituted.

No new automatic personnel-retention or deletion policy is introduced. PPE requests and their audit history are retained alongside the existing inventory records; only temporary rate buckets expire. An organization-specific retention period was not supplied in this task. Key rotation needs a deliberate re-encryption/migration procedure; replacing or losing the key prevents decrypting older pending requests.

## 6. Test results

Final development results: **12/12 QR suite checks passed; 11/11 existing stock-adjustment regression checks passed.** All checks use isolated synthetic data, actual Express APIs, PostgreSQL, Vite and Chromium; no real worker data is used.

| Requested scenario | Result |
| --- | --- |
| 1. Generate collection QR | Pass — stable token, URL proof, invalid configuration and permission checks |
| 2. Mobile scan destination | Pass in mobile browser emulation — generated link opens the public form without login; QR view and PNG download verified |
| 3. Worker registration | Pass — validation, encrypted request storage, no public PII response |
| 4. Select PPE | Pass — dynamic active inventory, availability, units, out-of-stock display, multi-item selection |
| 5. Submit request | Pass — explicit summary confirmation and pending reference |
| 6. Confirm handover | Pass — staff acknowledgement and role gate; UI and API workflows |
| 7. Automatic stock deduction | Pass — only after handover, reflected in normal stock snapshots |
| 8. Issuance created | Pass — reference, QR method, contract, batch, quantities, timestamp and confirmer verified |
| 9. Worker linkage | Pass — roster and Manpower Database matches; unknown workers remain request-only; master rows unchanged |
| 10. Duplicate submissions | Pass — exact retries are idempotent; new duplicate submissions rejected; confirmation retries never deduct twice |
| 11. Negative stock prevention | Pass — negative/fractional/excess quantities rejected; competing handovers cannot overdraw; multi-item failure writes no issuance |
| 12. Cancel pending | Pass — reason required, no deduction, terminal request cannot subsequently issue |
| 13. Preserve inventory | Pass — original receipts/issuances compared unchanged; prior adjustment remains intact; full adjustment regression suite passes |
| 14. Returnable items | Pass — existing return fields and holding records retained; return audited; historical QR quantities/deletion protected |
| 15. Production build | Pass — library, API, and frontend typechecks plus production bundles |

Additional tests cover contract cancellation and changed units after submission, inactive items at confirmation, QR deactivation/reactivation, response masking, unsafe-origin submission, malformed JSON privacy, audit/line immutability, CSV privacy, and database-backed abuse limits.

Reproduce:

```sh
pnpm --filter @workspace/api-server run test:ppe-qr
pnpm --filter @workspace/api-server run test:ppe-stock
PORT=24480 BASE_PATH=/ NODE_ENV=production pnpm run build
pnpm --filter @workspace/api-server exec tsx --test src/lib/production-startup.test.ts
```

## 7. Remaining limitations

- No verified public production address was supplied/configured in this workspace. The complete workflow was verified locally; live QR activation requires the two settings above, successful runtime verification, and a real phone-camera check against the intended public site. Mobile verification here used Chromium emulation, not physical camera hardware.
- Only the recommended pending → confirmed workflow is implemented. No immediate-issuance setting is provided because no documented requirement for bypassing physical handover was supplied.
- Pending requests do not reserve stock. If availability, unit, activity, or contract eligibility changes, confirmation refuses the request; staff can replenish stock or reject/cancel and ask for a revised request.
- The QR uses all-locations inventory; it does not introduce site allocation or a new stock subsystem.
- The admin table shows the latest 500 requests. The issued CSV is not limited to those 500. Public submissions support up to 30 distinct items and 1,000 whole units per line, additionally limited by live stock.
- No separate storekeeper role, external SMS/OTP/CAPTCHA service, automatic manpower-registration workflow, automatic request expiry, or cryptographic-key rotation UI was introduced. Physical staff verification is mandatory.

## 8. Build and delivery

Production build passed. Output includes the existing non-blocking source-map location messages from UI components and the frontend bundle-size warning. No unrelated HSE modules were changed to address those warnings. The final production bundle also passed **5/5 isolated startup smoke checks**, including migration readiness, authentication, health isolation, audit protection, and missing-runtime-configuration behavior.

Implementation files:

- `lib/db/migrations/017_hse_ppe_qr_collection.sql`
- `lib/db/src/schema/hsePpeQr.ts`, `lib/db/src/schema/hsePpe.ts`, `lib/db/src/schema/index.ts`
- `artifacts/api-server/src/lib/ppe-qr.ts`, `artifacts/api-server/src/lib/ppe-stock.ts`, `artifacts/api-server/src/lib/startup-migrations.ts`
- `artifacts/api-server/src/routes/ppeQr.ts`, `artifacts/api-server/src/routes/hsePpe.ts`, `artifacts/api-server/src/routes/index.ts`, `artifacts/api-server/src/app.ts`
- `artifacts/data-app/src/pages/ppe-collection.tsx`, `artifacts/data-app/src/components/ppe-qr-management.tsx`, `artifacts/data-app/src/lib/ppe-qr-api.ts`
- `artifacts/data-app/src/App.tsx`, `artifacts/data-app/src/pages/hse-ppe.tsx`, `artifacts/data-app/src/lib/hse-ms-api.ts`
- `artifacts/api-server/src/lib/ppe-qr.e2e.test.ts`, `artifacts/api-server/package.json`, `.gitignore`, and this report
