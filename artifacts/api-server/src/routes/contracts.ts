import { Router, type IRouter } from "express";
import { asc, isNull } from "drizzle-orm";
import { db, contractsTable } from "@workspace/db";

const router: IRouter = Router();

/**
 * Master contracts, read-only.
 *
 * `contracts` here is a snapshot copied from the Operation Department system
 * (ODOS) at import time — only the columns HSE uses. HSE records attach to a
 * contract by its CTR number (see lib/hse-contract-options.ts), and Safe
 * Manhours / Inspection Schedule read plant and dates from it. Contracts are
 * managed in ODOS; there is deliberately no way to create or edit one here.
 */
router.get("/contracts", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(contractsTable)
    .where(isNull(contractsTable.parentContractId))
    .orderBy(asc(contractsTable.id));
  res.json(rows);
});

export default router;
