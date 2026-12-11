import { CAPTURED } from "./captured";
import { ok, todayIso, type Json, type Routes, type SandboxContext } from "../sandbox-kit";
import { store, type Row, type Stores } from "./index";

type StockRow = Json & {
  id: number;
  min_stock: number;
  reorder_level: number;
  unit_cost: string | null;
  received: number;
  issued: number;
  on_hand: number;
  adjusted: number;
  total_cost: string | null;
  status: string;
};

/**
 * PPE Management. On the real server stock on hand is worked out on every read
 * from receipts minus issuances plus adjustments, and the status from the
 * item's minimum and reorder level. Here the captured stock is the starting
 * point and each receipt or issue made in the lesson is added on top, worked
 * out the same way, so the cards and the chart move as they would.
 */
export function registerPpe(routes: Routes, stores: Stores, ctx: SandboxContext): void {
  void ctx;
  const items = store(stores, "/api/hse/ppe/items");
  const issuance = store(stores, "/api/hse/ppe/issuance");
  const base = ((CAPTURED["/api/hse/ppe/stock"] as StockRow[] | undefined) ?? []).map((r) => structuredClone(r));
  const moves: { itemId: number; locationId: number | null; received: number; issued: number; cost: number }[] = [];
  let nextReceiptId = 992001;
  let nextBatch = 1;

  const statusOf = (r: StockRow) =>
    r.on_hand <= r.min_stock ? "critical" : r.on_hand <= r.reorder_level ? "reorder" : "ok";

  routes.addFirst("GET", "/api/hse/ppe/stock", (req) => {
    const loc = req.query.get("locationId");
    return ok(
      base.map((row) => {
        const r = structuredClone(row);
        for (const m of moves) {
          if (m.itemId !== r.id) continue;
          if (loc && String(m.locationId) !== loc) continue;
          r.received += m.received;
          r.issued += m.issued;
          r.on_hand += m.received - m.issued;
          r.total_cost = (Number(r.total_cost ?? 0) + m.cost).toFixed(2);
        }
        r.status = statusOf(r);
        return r;
      }),
    );
  });

  routes.addFirst("POST", "/api/hse/ppe/receipts", (req) => {
    const b = (req.body ?? {}) as Json;
    const quantity = Number(b.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return { status: 400, body: { error: "quantity must be a positive integer" } };
    }
    const itemId = Number(b.itemId);
    const item = base.find((r) => r.id === itemId);
    if (!item) return { status: 400, body: { error: "Unknown item" } };
    const cost = b.totalCost != null && b.totalCost !== "" ? Number(b.totalCost) : quantity * Number(item.unit_cost ?? 0);
    moves.push({ itemId, locationId: (b.locationId as number | null) ?? null, received: quantity, issued: 0, cost });
    return {
      status: 201,
      body: { id: nextReceiptId++, ...b, totalCost: cost.toFixed(2), receivedDate: b.receivedDate ?? todayIso() },
    };
  });

  routes.addFirst("POST", "/api/hse/ppe/issuance/batch", (req) => {
    const b = (req.body ?? {}) as Json;
    const lines = (b.lines as Json[] | undefined) ?? [];
    if (lines.length === 0) return { status: 400, body: { error: "At least one item line is required." } };
    if (!String(b.holderName ?? "").trim()) return { status: 400, body: { error: "Name is required." } };
    for (const [i, l] of lines.entries()) {
      if (!Number.isInteger(Number(l.quantity)) || Number(l.quantity) <= 0) {
        return { status: 400, body: { error: `Item ${i + 1}: quantity must be a positive integer` } };
      }
    }
    const batchId = lines.length > 1 ? `TUT-BATCH-${nextBatch++}` : null;
    const sites = (CAPTURED["/api/hse/locations"] as Row[] | undefined) ?? [];
    const created = lines.map((l) => {
      const itemId = Number(l.itemId);
      const item = items.find(itemId);
      moves.push({ itemId, locationId: (b.locationId as number | null) ?? null, received: 0, issued: Number(l.quantity), cost: 0 });
      return issuance.create({
        batchId,
        issuanceReference: null,
        issuanceMethod: "manual",
        qrRequestId: null,
        manpowerId: null,
        manpowerDatabaseId: null,
        issuedAt: null,
        confirmedBy: null,
        delegatedFromId: null,
        itemId,
        itemName: item?.name ?? null,
        unit: item?.unit ?? null,
        locationId: b.locationId ?? null,
        locationName: (sites.find((s) => String(s.id) === String(b.locationId))?.name as string | undefined) ?? null,
        employeeId: null,
        holderName: String(b.holderName).trim(),
        nric: b.nric ?? null,
        phone: b.phone ?? null,
        contractAttachedTo: b.contractAttachedTo ?? null,
        issuedBy: b.issuedBy ?? null,
        role: null,
        brand: l.brand ?? null,
        size: l.size ?? null,
        issuedDate: b.issuedDate ?? todayIso(),
        quantity: Number(l.quantity),
        condition: l.condition ?? "new",
        remark: l.remark ?? null,
        returned: false,
        returnedDate: null,
        returnCondition: null,
        returnRemark: null,
        monthsHeld: 0,
      });
    });
    return { status: 201, body: created };
  });
}
