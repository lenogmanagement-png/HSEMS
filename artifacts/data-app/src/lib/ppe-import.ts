import { parseDate, type ImportColumn } from "@/components/spreadsheet-import-dialog";
import {
  createPpeItem,
  createPpeReceipt,
  createPpeIssuance,
  type HseLocation,
  type PpeItem,
} from "@/lib/hse-ms-api";
import { ppeItemName } from "@/lib/ppe-catalogue";

/**
 * Spreadsheet imports for PPE Management: the item catalogue, stock
 * received, and the issuance register. They run through the shared
 * SpreadsheetImportDialog, one row at a time through the ordinary create
 * endpoints, so an import gets the same validation as a manual entry.
 *
 * Receipts and holdings point at an item and a location by id; a spreadsheet
 * names them instead. Names are resolved here against the catalogue and the
 * Location Register, and a name that matches nothing fails that row with the
 * name in the message — never a guess, and never a new item created on the
 * side. Register the items first (or import the catalogue), then the stock.
 *
 * The columns carry no `parse`: every cell reaches `create*` as text, so a
 * bad value can be reported as the text the person typed.
 */

type Values = Record<string, unknown>;

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const orNull = (v: unknown) => text(v) || null;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function positiveInt(v: unknown, label: string): number {
  const s = text(v);
  const n = Number(s);
  if (!s || !Number.isInteger(n) || n <= 0)
    throw new Error(`${label} must be a whole number above 0 (got "${s}")`);
  return n;
}

function wholeOrZero(v: unknown, label: string): number {
  const s = text(v);
  if (!s) return 0;
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`${label} must be a whole number (got "${s}")`);
  return n;
}

/** RM amounts: "1,250.50", "RM 12" and "12" all become "1250.50" / "12". */
function money(v: unknown, label: string): string | null {
  const s = text(v).replace(/^rm\s*/i, "").replace(/,/g, "");
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s))
    throw new Error(`${label} must be an amount in RM (got "${text(v)}")`);
  return s;
}

function date(v: unknown, label: string): string | null {
  const s = parseDate(text(v));
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s))
    throw new Error(`${label} isn't a date I can read (got "${text(v)}") — use YYYY-MM-DD`);
  return s;
}

function oneOf<T extends string>(
  v: unknown,
  label: string,
  accepted: Record<string, T>,
): T | null {
  const s = norm(text(v));
  if (!s) return null;
  const hit = accepted[s];
  if (!hit)
    throw new Error(
      `${label} "${text(v)}" isn't one of: ${[...new Set(Object.values(accepted))].join(", ")}`,
    );
  return hit;
}

const UNITS = { pcs: "pcs", pc: "pcs", piece: "pcs", pieces: "pcs", pair: "pair", pairs: "pair", box: "box", boxes: "box" } as const;
const CLASSES = { consumable: "consumable", returnable: "returnable" } as const;
const CONDITIONS = { good: "Good", fair: "Fair", poor: "Poor" } as const;

/* ── Lookups ───────────────────────────────────────────────────────────── */

export function makeResolvers(items: PpeItem[], locations: HseLocation[]) {
  const itemByName = new Map(items.map((i) => [norm(i.name), i]));
  const locByKey = new Map<string, HseLocation>();
  for (const l of locations) {
    locByKey.set(norm(l.name), l);
    if (l.code) locByKey.set(norm(l.code), l);
  }
  return {
    item(v: unknown): number {
      const s = text(v);
      const hit = itemByName.get(norm(s));
      if (!hit)
        throw new Error(
          `No catalogue item named "${s}". Use the full item name as it shows on the Stock tab, or register the item first.`,
        );
      return hit.id;
    },
    location(v: unknown): number | null {
      const s = text(v);
      if (!s) return null;
      const hit = locByKey.get(norm(s));
      if (!hit)
        throw new Error(`No location "${s}" in the Location Register (name or short code).`);
      return hit.id;
    },
  };
}

/* ── Item catalogue ────────────────────────────────────────────────────── */

export const PPE_ITEM_IMPORT_COLUMNS: ImportColumn[] = [
  { key: "category", label: "Category*", example: "Coverall", required: true },
  { key: "variant", label: "Variant", example: "Dark Green" },
  { key: "size", label: "Size", example: "XL" },
  {
    key: "name",
    label: "Item Name",
    example: "(leave blank to build it from Category — Variant (Size))",
  },
  { key: "itemClass", label: "Class", example: "returnable" },
  { key: "unit", label: "Unit", example: "pcs" },
  { key: "minStock", label: "Min Stock", example: "5" },
  { key: "reorderLevel", label: "Reorder Level", example: "10" },
  { key: "unitCost", label: "Unit Cost (RM)", example: "45.00" },
];

export function importPpeItem(v: Values) {
  const category = text(v.category);
  const typed = text(v.name);
  // The template's example text in this column is an instruction, not a name.
  const name =
    typed && !typed.startsWith("(")
      ? typed
      : ppeItemName({ category, variant: orNull(v.variant), size: orNull(v.size) });
  const minStock = wholeOrZero(v.minStock, "Min Stock");
  const reorderLevel = wholeOrZero(v.reorderLevel, "Reorder Level") || minStock;
  if (reorderLevel < minStock)
    throw new Error(`Reorder Level (${reorderLevel}) can't be below Min Stock (${minStock})`);
  return createPpeItem({
    name,
    category,
    variant: orNull(v.variant),
    size: orNull(v.size),
    itemClass: oneOf(v.itemClass, "Class", CLASSES),
    unit: oneOf(v.unit, "Unit", UNITS) ?? "pcs",
    minStock,
    reorderLevel,
    unitCost: money(v.unitCost, "Unit Cost"),
  });
}

/* ── Stock received ────────────────────────────────────────────────────── */

export const PPE_RECEIPT_IMPORT_COLUMNS: ImportColumn[] = [
  { key: "item", label: "Item*", example: "Coverall — Dark Green (XL)", required: true },
  { key: "quantity", label: "Quantity*", example: "20", required: true },
  { key: "receivedDate", label: "Received Date", example: "2026-09-01" },
  { key: "location", label: "Location", example: "Kertih Petrochemical Complex" },
  { key: "supplier", label: "Supplier", example: "ABC Safety Supplies" },
  { key: "totalCost", label: "Total Cost (RM)", example: "900.00" },
  { key: "remark", label: "Remark", example: "" },
];

export function importPpeReceipt(v: Values, r: ReturnType<typeof makeResolvers>) {
  return createPpeReceipt({
    itemId: r.item(v.item),
    quantity: positiveInt(v.quantity, "Quantity"),
    receivedDate: date(v.receivedDate, "Received Date"),
    locationId: r.location(v.location),
    supplier: orNull(v.supplier),
    totalCost: money(v.totalCost, "Total Cost"),
    remark: orNull(v.remark),
  } as Parameters<typeof createPpeReceipt>[0]);
}

/* ── Issuance register ─────────────────────────────────────────────────── */

export const PPE_ISSUANCE_IMPORT_COLUMNS: ImportColumn[] = [
  { key: "holderName", label: "Holder Name*", example: "Ahmad bin Ali", required: true },
  { key: "item", label: "Item*", example: "Safety Helmet — White", required: true },
  { key: "quantity", label: "Quantity", example: "1" },
  { key: "issuedDate", label: "Issued Date", example: "2026-09-01" },
  { key: "nric", label: "NRIC", example: "900101-11-1234" },
  { key: "phone", label: "Phone", example: "012-3456789" },
  { key: "contractAttachedTo", label: "Contract / Project", example: "CTR-2026-001" },
  { key: "location", label: "Location", example: "Kertih Petrochemical Complex" },
  { key: "issuedBy", label: "Issued By", example: "Store keeper name" },
  { key: "role", label: "Role", example: "Rigger" },
  { key: "brand", label: "Brand", example: "Proguard" },
  { key: "size", label: "Size", example: "L" },
  { key: "condition", label: "Condition", example: "Good" },
  { key: "remark", label: "Remark", example: "" },
];

export function importPpeIssuance(v: Values, r: ReturnType<typeof makeResolvers>) {
  return createPpeIssuance({
    holderName: text(v.holderName),
    itemId: r.item(v.item),
    quantity: text(v.quantity) ? positiveInt(v.quantity, "Quantity") : 1,
    issuedDate: date(v.issuedDate, "Issued Date"),
    nric: orNull(v.nric),
    phone: orNull(v.phone),
    contractAttachedTo: orNull(v.contractAttachedTo),
    locationId: r.location(v.location),
    issuedBy: orNull(v.issuedBy),
    role: orNull(v.role),
    brand: orNull(v.brand),
    size: orNull(v.size),
    condition: oneOf(v.condition, "Condition", CONDITIONS),
    remark: orNull(v.remark),
  });
}
