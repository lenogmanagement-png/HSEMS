import { Router, type IRouter } from "express";
import { eq, desc, and, isNull } from "drizzle-orm";
import {
  db,
  incidentRegisterTable,
  insertIncidentRegisterSchema,
  severityBandOf,
  pool,
} from "@workspace/db";
import { requireOperationOrSuperAdmin, requireIncidentDeletion } from "../middlewares/auth";
import { buildIncidentRiskScorer } from "../lib/incidentRisk";
import { logger } from "../lib/logger";

/**
 * The three-tier `severity` text column is a derived band of the 1-5 score the
 * form now sends: everything still reading the word — search, the HSE General
 * Indicator — keeps working without a retype of a live column. A payload that
 * carries only the word (the CSV import) is left exactly as it was.
 */
function withSeverityBand<T extends { severityScore?: number | null; severity?: unknown }>(
  values: T,
): T & { severity: string } {
  const severity =
    values.severityScore != null
      ? severityBandOf(values.severityScore)
      : typeof values.severity === "string" && values.severity
        ? values.severity
        : "low";
  return { ...values, severity };
}

const router: IRouter = Router();

// Authentication and the existing HSE deletion policy run before any lookup.
router.delete("/hse/incidents/:id", requireIncidentDeletion, async (req, res): Promise<void> => {
  const actor = req.user!;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ code: "INVALID_INCIDENT_DELETION", error: "Invalid incident ID. Refresh the register and select the incident again." });
    return;
  }
  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    const result = await client.query("SELECT reference_no, deleted_at FROM incident_register WHERE id=$1 FOR UPDATE", [id]);
    const incident = result.rows[0];
    if (!incident || incident.deleted_at) {
      await client.query("ROLLBACK");
      res.status(incident ? 409 : 404).json({
        code: incident ? "INCIDENT_ALREADY_DELETED" : "INCIDENT_NOT_FOUND",
        error: incident ? "Incident already deleted. Refresh the register." : "Incident record not found. Refresh the register.",
      });
      return;
    }
    if (req.body?.warningConfirmed !== true || !incident.reference_no?.trim() || req.body?.referenceNo !== incident.reference_no) {
      await client.query("ROLLBACK");
      res.status(400).json({ code: "INVALID_INCIDENT_CONFIRMATION", error: "Confirm the warning and type the exact incident reference. Records without a reference must be edited first." });
      return;
    }
    const deletedAt = new Date();
    await client.query("UPDATE incident_register SET deleted_at=$2, deleted_by=$3, updated_at=$2 WHERE id=$1", [id, deletedAt, actor.id]);
    // Email is the existing account login/username; never accept actor details from the client.
    await client.query(`INSERT INTO incident_deletion_audit(incident_id, reference_no, deleted_at, user_id, username, action)
      VALUES($1,$2,$3,$4,$5,'INCIDENT_DELETED')`, [id, incident.reference_no, deletedAt, actor.id, actor.email]);
    await client.query("COMMIT");
    res.json({ id, deleted: true });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    logger.error({ err: error, incidentId: id, actorId: actor.id }, "Incident deletion failed");
    res.status(500).json({ code: "INCIDENT_DELETION_FAILED", error: "Unable to delete the incident. Refresh the register to verify its status before retrying." });
  } finally { client?.release(); }
});

router.use("/hse/incidents", requireOperationOrSuperAdmin);

router.get("/hse/incidents", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(incidentRegisterTable)
    .where(isNull(incidentRegisterTable.deletedAt))
    .orderBy(desc(incidentRegisterTable.incidentDate));
  // Occurrence and risk are computed per read, never stored — see lib/incidentRisk.
  const score = await buildIncidentRiskScorer();
  res.json(rows.map(score));
});

router.post("/hse/incidents", async (req, res): Promise<void> => {
  const parsed = insertIncidentRegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(incidentRegisterTable)
    .values(withSeverityBand(parsed.data))
    .returning();
  const score = await buildIncidentRiskScorer();
  res.status(201).json(score(created));
});

router.patch("/hse/incidents/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(incidentRegisterTable)
    .where(and(eq(incidentRegisterTable.id, id), isNull(incidentRegisterTable.deletedAt)));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  const merged = { ...existing, ...req.body };
  const parsed = insertIncidentRegisterSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  // status/closedAt are managed by this endpoint directly via req.body
  // rather than the insert schema (which omits them, same reasoning as
  // Inspection Schedule's caseStatus — closing is an explicit action,
  // not a side effect of editing other fields).
  const status =
    req.body.status === "closed"
      ? "closed"
      : req.body.status === "open"
        ? "open"
        : existing.status;
  const closedAt =
    status === "closed"
      ? existing.status === "closed"
        ? existing.closedAt
        : new Date()
      : null;

  const [updated] = await db
    .update(incidentRegisterTable)
    .set({ ...withSeverityBand(parsed.data), status, closedAt })
    .where(and(eq(incidentRegisterTable.id, id), isNull(incidentRegisterTable.deletedAt)))
    .returning();

  if (!updated) {
    res.status(409).json({ error: "Incident was deleted while being edited. Refresh the register." });
    return;
  }

  const score = await buildIncidentRiskScorer();
  res.json(score(updated));
});

export default router;
