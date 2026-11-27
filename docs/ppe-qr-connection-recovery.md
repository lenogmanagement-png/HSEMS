# PPE QR connection recovery and dedicated tab

Verified 2026-11-27. Implemented and tested in development; not published or deployed. No production database records or LENOG SSO settings/secrets were changed.

## Exact root cause

The earlier implementation edited `016_hse_ppe_stock_adjustments.sql` after the running development watcher had applied its original contents. The next backend restart correctly refused to serve because the migration checksum no longer matched:

```text
Recorded migration checksum mismatch: 016_hse_ppe_stock_adjustments
```

This stopped Express **before it bound port 8080**. Preview's Vite server remained available on port 24452 and correctly targeted `http://127.0.0.1:8080`. Its workflow log recorded:

```text
http proxy error: /api/hse/ppe/qr/config
Error: connect ECONNREFUSED 127.0.0.1:8080
```

The browser received a plain-text HTTP 500. The PPE client attempted JSON parsing and substituted **“Unable to contact PPE collection.”** This was a startup/migration failure, not an authorization failure, a wrong Preview proxy target, or an unregistered source route.

Read-only inspection identified the workspace database as local `helium:5432/heliumdb`. Its migration record contained the original 016 hash, the adjustment table existed, and the QR request table did not yet exist. Startup had therefore never reached migration 017.

Two development API watchers were also present. The redundant watcher was stopped so one process owns the recovered API port.

## Backend repair

- Restored migration 016 **byte for byte** from the original implementation artifact. Its SHA-256 independently matches the existing database record:

  ```text
  32e8b56c42a6862b41b8002a3974c8692a483d7caa78ff6b718f1f7db655c7a3
  ```

- Moved the subsequently added named constraint checks into new additive migration `018_hse_ppe_adjustment_constraints.sql`. Registered 018 with the existing startup runner. No stored migration checksum was overwritten, and checksum enforcement remains enabled.
- The existing development watcher successfully applied pending migrations 017 and 018, created the QR tables, and resumed serving. The original inventory ledger's row counts and content digests were compared before and after and remained unchanged. Synthetic collection tests ran in separate temporary databases, not the workspace database.
- The client now distinguishes unreachable networking, non-JSON HTTP responses, invalid JSON, and JSON authorization/configuration errors. It no longer treats an HTML HTTP 200 as valid configuration. This diagnostic improvement accompanies the actual backend repair.
- Authorized QR configuration responses identify missing `HSE_PUBLIC_APP_URL` and `PPE_QR_PII_KEY` settings without exposing secret values. The UI displays an actionable **QR setup required** message.

Actual recovered Preview checks:

| Request | Result |
| --- | --- |
| `http://127.0.0.1:8080/api/healthz` | HTTP 200, JSON `{"status":"ok"}` |
| `http://127.0.0.1:24452/api/hse/ppe/qr/config`, anonymous | HTTP 401, JSON `Not authenticated`; confirms Preview reaches Express and administration remains protected |
| `http://127.0.0.1:24452/api/public/ppe-collection`, anonymous | HTTP 410, JSON collection-closed message; confirms the designated public route is registered and does not require administrator login |

The workspace QR remains unconfigured/inactive. Neither public URL nor encryption-key secrets have been silently invented or replaced.

## Public collection URL

New canonical worker route:

```text
/ppe/collection
```

It is mounted before the administrator authentication provider and uses these designated public APIs:

```text
GET  /api/public/ppe-collection
POST /api/public/ppe-collection/requests
```

The server resolves the active QR configuration internally. The canonical URL and public metadata contain no configuration token, manpower IDs, or administrative IDs. Existing `/ppe-collection/:token` pages and their public API routes remain compatible with already printed QR links. Both route forms use the same validation, pending requests, authorization boundaries, issuance transaction, and stock ledger.

Generated absolute URLs use validated `HSE_PUBLIC_APP_URL` and end in `/ppe/collection`. Activation still verifies a signed proof from the matching public configuration/key and checks the collection frontend. Preview/localhost addresses are refused for production QR generation; explicit localhost addresses are permitted only for isolated development verification.

### Actual published-site findings

Read-only live HTTP checks confirmed the existing HSE MS origin:

```text
https://hse-management-system.replit.app
```

The intended worker URL is therefore:

```text
https://hse-management-system.replit.app/ppe/collection
```

**It is not yet verified as a working public worker form on the published build.** Observations:

- `/api/healthz`: HTTP 200.
- `/ppe/collection`: HTTP 200 for the SPA document, but anonymous Chromium navigation redirected to `/login`; the worker-form heading was absent.
- `/api/public/ppe-collection/health`: HTTP 401 `Not authenticated`.

The published application does not currently expose the new public PPE workflow. A generic SPA HTTP 200 is insufficient proof. No production QR was generated, no public setting was pointed at an unverified workflow, and no production record was submitted. Releasing the reviewed code and configuring its published environment remain operator actions.

In development, QR generation successfully produced and verified:

```text
http://127.0.0.1:24481/ppe/collection
```

That address was served during the isolated tests, opened in mobile emulation, and used through request submission and handover. It is a development test address, not a production/shareable worker QR; the temporary test services are stopped after verification.

## Dedicated PPE navigation

Authorized HSE administrators now see:

```text
STOCK | QR PPE COLLECTION | ISSUANCE REGISTER | PPE VERIFICATION
```

There is exactly one `PpeQrManagement` instance, inside the **QR PPE COLLECTION** tab. It contains:

- **QR Code Management**: status, configuration guidance, generate, view, PNG download, copy, activate/deactivate.
- **QR PPE Requests**: reference, worker, contract, items/quantities, request date, status, refresh, and permitted issued-record CSV export.
- Request details, physical-handover acknowledgement/confirmation, rejection/cancellation reasons, and audit/history actions in the existing contextual dialog.

Stock filters, location selection, KPI cards, stock records, and adjustment controls are retained in **STOCK**. Inventory management actions remain available. The QR management sections do not appear above the tabs or inside Stock/Verification/Issuance. Existing role gates still limit QR administration and PPE Verification; no extra role receives permissions automatically.

The public form uses existing theme tokens for background, cards, text, and errors, retaining mobile layout and dark/light theme compatibility.

## Issuance and privacy behavior

The stock logic is preserved:

```text
On hand = receipts − direct issuances + adjustment differences
```

A worker submits a pending request without stock deduction. Authorized handover confirmation locks the request and selected items, rechecks contract/item/unit eligibility and available stock, inserts existing PPE issuance rows, records the decision and audit event, then commits atomically. Duplicate submissions/confirmations cannot deduct twice. Reject/cancel leave stock untouched. Returnable holdings keep existing return tracking and QR history protection.

Public responses never return full identifiers or phone numbers. Encryption, masking, rate limits, signed challenges, anti-abuse validation, approved-role checks, and administrator endpoint authentication remain in force. Existing receipt, issuance, and adjustment history is preserved.

## Verification results

- **18/18 QR/client checks passed**: original recorded migration checksum upgrade, public API reachability, canonical URL generation, QR view/download, clipboard contents, mobile registration/selection/review/submission, pending request visibility, authorized handover, existing issuance-register visibility, exactly-once deduction, concurrent handovers, rollback on insufficient stock, cancellation, privacy, role checks, unchanged history, legacy links, deactivation/reactivation, tab order, Stock isolation, and PPE Verification navigation.
- **11/11 stock-adjustment regression checks passed**: existing stock calculation, adjustments, history, permissions, concurrency, location totals, refresh, and browser editing.
- **Production build passed**: library/API/frontend typechecks and bundles. Existing non-blocking source-map location and frontend bundle-size warnings remain.
- **5/5 production startup smoke checks passed** on the final bundle, including migration readiness, authentication, health isolation, missing protection detection, and missing runtime configuration behavior.

Commands:

```sh
pnpm --filter @workspace/api-server run test:ppe-qr
pnpm --filter @workspace/api-server run test:ppe-stock
PORT=24480 BASE_PATH=/ NODE_ENV=production pnpm run build
pnpm --filter @workspace/api-server exec tsx --test src/lib/production-startup.test.ts
```

All workflow writes during these tests used synthetic records in newly created temporary PostgreSQL clusters. Live-site checks were anonymous reads. Physical phone-camera acceptance against the released public domain remains a manual deployment check; mobile testing here used Chromium emulation.

## Remaining manual configuration

1. Review the changes and release them through the existing operator-controlled publishing process. No deployment was performed by this task.
2. In Replit's **published application environment/Secrets**, set the server variable:

   ```text
   HSE_PUBLIC_APP_URL=https://hse-management-system.replit.app
   ```

   This is an origin/base setting; do not append `/ppe/collection`. Do not substitute localhost or a temporary Preview hostname.
3. If `PPE_QR_PII_KEY` is already configured and requests exist, preserve that key. If absent, securely generate 32 random bytes represented as **64 hexadecimal characters** and save the result as server secret `PPE_QR_PII_KEY`. Use the [non-printing key generation procedure](ppe-qr-secret-setup.md) after verifying the target environment has no existing dependent encrypted records. Never paste the key into chat, source control, logs, or a browser field. Keep it stable across instances and backed up; replacing it is not a valid way to repair old encrypted requests.
4. Activate/restart the reviewed release through the normal operator process so it receives those settings and runs pending additive migrations. Do not change LENOG SSO secrets or stored migration checksums.
5. Obtain separate production activation approval first: **Generate QR Code also activates collection**. Then sign in as an authorized HSE administrator, open **QR PPE COLLECTION**, and select **Generate QR Code**. Generation must complete its public URL verification. Download/copy the resulting canonical link, test it anonymously on a physical phone, and verify internal PPE administration still requires sign-in.

Until the released public endpoints work, generation against that published origin correctly refuses verification. The explicit development test command above generates a functioning local QR using isolated synthetic configuration without modifying published settings or inventory.

## Files changed in this repair

- `lib/db/migrations/016_hse_ppe_stock_adjustments.sql`: restored original applied bytes.
- `lib/db/migrations/018_hse_ppe_adjustment_constraints.sql`: new additive constraints migration.
- `.gitignore`, `artifacts/api-server/src/lib/startup-migrations.ts`: track/register 018.
- `artifacts/api-server/src/lib/ppe-qr.ts`: canonical URL generation and legacy-link compatibility.
- `artifacts/api-server/src/routes/ppeQr.ts`: canonical public APIs, shared submission handling, configuration diagnostics, shared collection rate bucket.
- `artifacts/data-app/src/App.tsx`, `artifacts/data-app/src/pages/ppe-collection.tsx`: canonical public page and theme support.
- `artifacts/data-app/src/pages/hse-ppe.tsx`, `artifacts/data-app/src/components/ppe-qr-management.tsx`: dedicated tab, Stock layout, setup guidance and request details.
- `artifacts/data-app/src/lib/ppe-qr-api.ts`: precise network/HTTP/JSON diagnostics.
- `artifacts/api-server/src/lib/ppe-qr-client.test.ts`, `artifacts/api-server/src/lib/ppe-qr.e2e.test.ts`, `artifacts/api-server/package.json`: client, migration-upgrade and complete workflow/navigation verification.
- This report and the current-route note in `docs/ppe-qr-collection.md`.
