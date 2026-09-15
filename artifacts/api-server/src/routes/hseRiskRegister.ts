import { Router, type IRouter } from "express";
import { eq, asc } from "drizzle-orm";
import {
  db,
  hseRiskRegisterTable,
  hseLocationsTable,
  insertHseRiskSchema,
  riskBand,
  RISK_ASSESSMENT_TYPES,
} from "@workspace/db";
import { requireOperationOrSuperAdmin } from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hse/risks", requireOperationOrSuperAdmin);

/**
 * Risk band is derived on every read from likelihood x severity, never stored.
 * The residual band is derived the same way where a re-score exists, so the
 * two can always be compared on the same scale.
 */
function shape(row: any) {
  const initial = riskBand(row.likelihood, row.severity);
  const residual =
    row.residualLikelihood != null && row.residualSeverity != null
      ? riskBand(row.residualLikelihood, row.residualSeverity)
      : null;
  return {
    ...row,
    riskScore: initial.score,
    riskLevel: initial.band,
    residualScore: residual?.score ?? null,
    residualLevel: residual?.band ?? null,
  };
}

const baseQuery = () =>
  db
    .select({
      id: hseRiskRegisterTable.id,
      ref: hseRiskRegisterTable.ref,
      assessmentType: hseRiskRegisterTable.assessmentType,
      locationId: hseRiskRegisterTable.locationId,
      locationName: hseLocationsTable.name,
      activity: hseRiskRegisterTable.activity,
      hazard: hseRiskRegisterTable.hazard,
      affects: hseRiskRegisterTable.affects,
      likelihood: hseRiskRegisterTable.likelihood,
      severity: hseRiskRegisterTable.severity,
      existingControls: hseRiskRegisterTable.existingControls,
      additionalControls: hseRiskRegisterTable.additionalControls,
      residualLikelihood: hseRiskRegisterTable.residualLikelihood,
      residualSeverity: hseRiskRegisterTable.residualSeverity,
      owner: hseRiskRegisterTable.owner,
      reviewDate: hseRiskRegisterTable.reviewDate,
      status: hseRiskRegisterTable.status,
      createdAt: hseRiskRegisterTable.createdAt,
      updatedAt: hseRiskRegisterTable.updatedAt,
    })
    .from(hseRiskRegisterTable)
    .leftJoin(
      hseLocationsTable,
      eq(hseRiskRegisterTable.locationId, hseLocationsTable.id),
    );

/**
 * `?type=hirarc|jhsa` narrows the register to one assessment method; without
 * it the whole register comes back, which is what the Risk Register view
 * wants. An unrecognised value is rejected rather than silently ignored — a
 * typo returning every row would read as "this method has no entries missing"
 * when the opposite may be true.
 */
router.get("/hse/risks", async (req, res): Promise<void> => {
  const type = req.query.type as string | undefined;
  if (type != null && !(RISK_ASSESSMENT_TYPES as readonly string[]).includes(type)) {
    res.status(400).json({
      error: `type must be one of: ${RISK_ASSESSMENT_TYPES.join(", ")}`,
    });
    return;
  }
  const q = baseQuery();
  const rows = await (type
    ? q.where(eq(hseRiskRegisterTable.assessmentType, type))
    : q
  ).orderBy(asc(hseRiskRegisterTable.ref));
  res.json(rows.map(shape));
});

/** 1–5 on both axes; anything else makes the derived band meaningless. */
function validScores(body: any): string | null {
  for (const k of ["likelihood", "severity"]) {
    const v = Number(body?.[k]);
    if (!Number.isInteger(v) || v < 1 || v > 5) {
      return `${k} must be an integer from 1 to 5`;
    }
  }
  for (const k of ["residualLikelihood", "residualSeverity"]) {
    if (body?.[k] == null || body?.[k] === "") continue;
    const v = Number(body[k]);
    if (!Number.isInteger(v) || v < 1 || v > 5) {
      return `${k} must be an integer from 1 to 5 when provided`;
    }
  }
  return null;
}

router.post("/hse/risks", async (req, res): Promise<void> => {
  const scoreError = validScores(req.body);
  if (scoreError) {
    res.status(400).json({ error: scoreError });
    return;
  }
  const parsed = insertHseRiskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [created] = await db
      .insert(hseRiskRegisterTable)
      .values(parsed.data)
      .returning();
    const [row] = await baseQuery().where(eq(hseRiskRegisterTable.id, created.id));
    res.status(201).json(shape(row));
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({ error: "That risk reference is already in use." });
      return;
    }
    throw err;
  }
});

router.patch("/hse/risks/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hseRiskRegisterTable)
    .where(eq(hseRiskRegisterTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Risk not found" });
    return;
  }
  // Merge before validating so a partial PATCH still satisfies the full-record
  // schema — same convention as the rest of the API.
  const merged = { ...existing, ...req.body };
  const scoreError = validScores(merged);
  if (scoreError) {
    res.status(400).json({ error: scoreError });
    return;
  }
  const parsed = insertHseRiskSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    await db
      .update(hseRiskRegisterTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(hseRiskRegisterTable.id, id));
    const [row] = await baseQuery().where(eq(hseRiskRegisterTable.id, id));
    res.json(shape(row));
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({ error: "That risk reference is already in use." });
      return;
    }
    throw err;
  }
});

/**
 * Risks are closed, never deleted — the assessment history is what an audit
 * asks for, and a removed row cannot show that a hazard was ever considered.
 */
router.delete("/hse/risks/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [updated] = await db
    .update(hseRiskRegisterTable)
    .set({ status: "closed", updatedAt: new Date() })
    .where(eq(hseRiskRegisterTable.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Risk not found" });
    return;
  }
  res.json({ ok: true, status: "closed" });
});

export default router;
