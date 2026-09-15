import { Router, type IRouter } from "express";
import { eq, desc } from "drizzle-orm";
import { db, uaucReportsTable, insertUaucReportSchema } from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hse/uauc", requireOperationOrSuperAdmin);

router.get("/hse/uauc", async (_req, res): Promise<void> => {
  const rows = await db.select().from(uaucReportsTable).orderBy(desc(uaucReportsTable.observationDate));
  res.json(rows);
});

router.post("/hse/uauc", async (req, res): Promise<void> => {
  const parsed = insertUaucReportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db.insert(uaucReportsTable).values(parsed.data).returning();
  res.status(201).json(created);
});

router.patch("/hse/uauc/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const [existing] = await db.select().from(uaucReportsTable).where(eq(uaucReportsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }

  const merged = { ...existing, ...req.body };
  const parsed = insertUaucReportSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [updated] = await db
    .update(uaucReportsTable)
    .set(parsed.data)
    .where(eq(uaucReportsTable.id, id))
    .returning();
  res.json(updated);
});

// UAUC records are a documentation trail, so removal is not part of the
// normal workflow — closing a report is a status update, and that is what
// everyone holding the HSE module gets. Deletion exists only for genuine
// mistakes (a duplicate, a test row) and is therefore restricted to the two
// super admin roles by requireHseSuperAdmin, on top of the module check the
// whole router already sits behind.
router.delete(
  "/hse/uauc/:id",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }

    const [deleted] = await db
      .delete(uaucReportsTable)
      .where(eq(uaucReportsTable.id, id))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    res.json({ ok: true });
  },
);

export default router;
