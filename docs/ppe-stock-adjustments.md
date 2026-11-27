# PPE stock adjustments — completion report

Implemented manual stock correction in **PPE Inventory → Edit PPE Item**. No publishing or deployment was performed. Verification used newly created temporary PostgreSQL clusters with synthetic PPE records; no existing workspace or production database was reset or populated with test data.

## Changes

- The edit form shows a read-only calculated current quantity and prepopulates the new quantity with it. Only real, approved `hse_super_admin` and `super_admin` accounts see adjustment controls. Ordinary item editing retains its existing permission gate. HR/DC admins, ordinary HSE users, pending accounts, and preview guests gain no adjustment permission.
- All supported units (`pcs`, `pair`, `box`) use whole quantities. A corrected quantity must be non-negative and within PostgreSQL integer limits. A trimmed reason is required for a quantity change, with five suggested reasons and a 500-character limit.
- **Review Adjustment** refreshes the stock revision before opening the confirmation dialog. The dialog displays the item name, previous quantity, new quantity, signed difference, and reason. **Cancel** writes nothing; **Confirm Adjustment** saves the item details and adjustment atomically.
- Saving disables repeated submissions. A unique request UUID also makes retries idempotent on the server. Item row locks and database movement triggers serialize corrections with receipt, issuance, and adjustment writes, including existing import/edit paths. A changed revision rejects stale forms, even when multiple movements leave the same net balance. The user must review the latest quantity and enter the correction again.
- The inventory, threshold indicators, on-hand KPIs, stock chart/report exports, and HSE dashboard use adjusted on-hand stock. Queries refresh before the edit dialog closes after success. Dashboard stock also follows the existing rule that delegated holdings do not count as a second issuance.

## Calculation and location scope

```text
Adjustment difference = new physical quantity − current calculated quantity
On hand = sum(receipts) − sum(direct issuances) + sum(adjustment differences)
```

The existing model includes opening quantities in receipts; no separate opening balance is added. Receipt quantities and spending remain unchanged by a stock correction. Delegated issuance rows remain excluded from stock deductions.

A correction made with a location selected applies to that location and flows into the all-locations total. An all-locations correction records its difference without a location; it does not invent an allocation between sites. The form and history identify this scope. A location correction is also refused if it would make overall stock negative.

## Audit trail and migration

Migration `016_hse_ppe_stock_adjustments.sql` adds an adjustment ledger and a stock revision column. Each ledger entry stores item ID, optional location, previous quantity, new quantity, signed difference, reason, actor ID and name, server timestamp, request UUID, and expected revision.

The dedicated **Stock Adjustment History** section inside the edit dialog displays the quantity transition, difference, location, reason, actor, and date/time. The read API is `/api/hse/ppe/adjustments`, filterable by item and location. There are no ledger update/delete endpoints. Database triggers reject updates, deletes, and truncation; restrictive foreign keys protect ledger references. Corrections to an earlier adjustment require another adjustment.

The existing startup migration runner applies migration 016 transactionally before serving requests and checks the required columns, keys, revision triggers, and audit protection. Missing protection stops startup. Existing receipts and issuances are not rewritten by the migration or adjustment workflow. No production migration was manually executed.

## Files changed

| File | Purpose |
| --- | --- |
| `.gitignore` | Track the new SQL migration |
| `lib/db/migrations/016_hse_ppe_stock_adjustments.sql` | Additive ledger, constraints, revision and immutability triggers |
| `lib/db/src/schema/hsePpe.ts` | Ledger schema and protected stock revision |
| `artifacts/api-server/src/lib/startup-migrations.ts` | Register migration and validate protections |
| `artifacts/api-server/src/routes/hsePpe.ts` | Snapshot/history APIs, authorization, validation, atomic and idempotent adjustments, stock aggregation |
| `artifacts/api-server/src/routes/hseDashboard.ts` | Adjusted stock and consistent delegation handling |
| `artifacts/data-app/src/lib/hse-ms-api.ts` | Typed adjustment/snapshot/history client and conflict status |
| `artifacts/data-app/src/pages/hse-ppe.tsx` | Edit controls, confirmation, conflict recovery, history and refresh |
| `artifacts/api-server/src/lib/ppe-stock-adjustments.e2e.test.ts` | Isolated PostgreSQL, API and Chromium development workflow tests |
| `artifacts/api-server/package.json` | `test:ppe-stock` command |
| `docs/ppe-stock-adjustments.md` | Completion report |

## Verification

The development suite uses actual Express routes, authenticated sessions, PostgreSQL, Vite and headless Chromium. It starts with synthetic receipts and issuances before applying migration 016 to simulate an existing installation.

| Requested scenario | Result |
| --- | --- |
| 1. Current on-hand displays correctly | Pass — 20 received minus 6 directly issued = 14; delegated holdings excluded |
| 2. HSE Admin increases stock | Pass — 14 → 20 creates +6 |
| 3. HSE Admin decreases stock | Pass — API and confirmed browser decreases |
| 4. Negative resulting stock rejected | Pass — invalid requests rejected without saving item details |
| 5. Reason required when quantity changes | Pass — server validation and disabled review control |
| 6. Confirmation displays correct values | Pass — all five values checked; cancel leaves balance unchanged |
| 7. Adjustment transaction created | Pass — signed differences, actor and timestamp verified |
| 8. Inventory updates | Pass — browser table updates after confirmation; critical/reorder statuses and location totals verified |
| 9. Refresh preserves stock | Pass — browser reload shows corrected quantity |
| 10. Audit history preserved | Pass — UI history plus database update/delete/truncate rejection |
| 11. Unauthorized users denied | Pass — ordinary/HR/DC/pending/anonymous API requests denied; ordinary user has no adjustment input and retains detail editing |
| 12. Receipts and issuances unaffected | Pass — original rows compared before/after adjustments |
| 13. Production build succeeds | Pass — typechecks, API bundle and frontend production assets |

Additional checks cover duplicate requests, competing adjustments, same-balance revision changes, stock changes before review and after confirmation, whole quantities for every supported unit, repeatable migration application, and startup refusal when audit protection is removed.

Final results: **11/11 development suite checks passed; 5/5 production startup smoke checks passed; production build and typechecks passed.**

Commands:

```sh
pnpm --filter @workspace/api-server run test:ppe-stock
PORT=24480 BASE_PATH=/ NODE_ENV=production pnpm run build
pnpm --filter @workspace/api-server exec tsx --test src/lib/production-startup.test.ts
```

The production startup smoke test also uses an isolated temporary database. Build output includes non-blocking source-map location messages from UI components and the frontend bundle-size warning. No unrelated module changes were made to address those warnings.
