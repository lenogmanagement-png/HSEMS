import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
const rowsOf = (r: any) => (r.rows ?? r) as any[];
// Snapshot uses a single statement so quantity and revision are consistent.
export const stockSnapshot = async (
  executor: Pick<typeof db, "execute">,
  id: number,
  locationId: number | null,
) => {
  const [row] = rowsOf(
    await executor.execute(sql`
    SELECT it.id, it.stock_revision::text AS revision,
      ((SELECT COALESCE(SUM(quantity),0) FROM hse_ppe_receipts
        WHERE item_id = it.id ${locationId ? sql`AND location_id = ${locationId}` : sql``})
       - (SELECT COALESCE(SUM(quantity),0) FROM hse_ppe_issuance
        WHERE item_id = it.id AND delegated_from_id IS NULL ${locationId ? sql`AND location_id = ${locationId}` : sql``})
       + (SELECT COALESCE(SUM(difference),0) FROM hse_ppe_adjustments
        WHERE item_id = it.id ${locationId ? sql`AND location_id = ${locationId}` : sql``}))::int AS quantity
    FROM hse_ppe_items it WHERE it.id = ${id}
  `),
  );
  return row;
};
