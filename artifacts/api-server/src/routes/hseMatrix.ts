import { formatMatrixWorkbook } from "../lib/hse-matrix-export";
import { Router, type Request, type RequestHandler } from "express";
import { pool } from "@workspace/db";
import type { PoolClient } from "pg";
import { z } from "zod/v4";
import * as XLSX from "xlsx";
import {
  matrixCategoryInput,
  matrixPositionInput,
  matrixTrainingInput,
  matrixFrequency,
  type HseMatrixData,
} from "@workspace/db/hse-matrix";
import {
  requireAuth,
  requireOperationOrSuperAdmin,
  canDeleteHseRecord,
  isModuleViewOnly,
} from "../middlewares/auth";
const router = Router();
router.use("/hse/training/matrix", requireAuth, requireOperationOrSuperAdmin);
const canManage = (req: Request) =>
  !!req.user &&
  req.user.id > 0 &&
  canDeleteHseRecord(req.user) &&
  !isModuleViewOnly(req.user, "hse");
const admin: RequestHandler = (req, res, next) => {
  if (!canManage(req)) {
    res
      .status(403)
      .json({ error: "Only approved HSE administrators can edit the matrix." });
    return;
  }
  next();
};
class MatrixError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
async function snapshot(
  client: PoolClient,
  req: Request,
): Promise<HseMatrixData> {
  const categories = (
    await client.query(
      "SELECT id,name,version FROM hse_matrix_job_categories WHERE archived_at IS NULL ORDER BY lower(name),id",
    )
  ).rows;
  const positions = (
    await client.query(
      'SELECT id,name,version,category_id AS "categoryId" FROM hse_matrix_positions WHERE archived_at IS NULL ORDER BY lower(name),id',
    )
  ).rows;
  const trainingTypes = (
    await client.query(
      'SELECT id,name,version,category,frequency_value::float8 AS "frequencyValue",frequency_unit AS "frequencyUnit",remarks FROM hse_matrix_training_types WHERE archived_at IS NULL ORDER BY lower(name),id',
    )
  ).rows;
  const requirements = (
    await client.query(
      'SELECT r.position_id AS "positionId",r.training_type_id AS "trainingTypeId" FROM hse_matrix_requirements r JOIN hse_matrix_positions p ON p.id=r.position_id JOIN hse_matrix_training_types t ON t.id=r.training_type_id WHERE p.archived_at IS NULL AND t.archived_at IS NULL',
    )
  ).rows;
  return {
    canManage: canManage(req),
    categories,
    positions,
    trainingTypes,
    requirements,
  };
}
router.get(
  ["/hse/training/matrix", "/hse/training/matrix/export.xlsx"],
  async (req, res) => {
    const client = await pool.connect();
    let data: HseMatrixData;
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      data = await snapshot(client, req);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    res.set("Cache-Control", "no-store");
    if (!req.path.endsWith("export.xlsx")) {
      res.json(data);
      return;
    }
    const rows: string[][] = [
      ["LENOG HSE Training Requirements Matrix"],
      ["Job Category", "Position", ...data.trainingTypes.map((t) => t.name)],
      ["Training Frequency", "", ...data.trainingTypes.map(matrixFrequency)],
    ];
    const required = new Set(
      data.requirements.map((r) => `${r.positionId}:${r.trainingTypeId}`),
    );
    const merges: XLSX.Range[] = [];
    for (const c of data.categories) {
      const positions = data.positions.filter((p) => p.categoryId === c.id);
      const start = rows.length;
      for (const p of positions)
        rows.push([
          c.name,
          p.name,
          ...data.trainingTypes.map((t) =>
            required.has(`${p.id}:${t.id}`) ? "X" : "",
          ),
        ]);
      if (!positions.length)
        rows.push([c.name, "", ...data.trainingTypes.map(() => "")]);
      if (rows.length - start > 1)
        merges.push({ s: { r: start, c: 0 }, e: { r: rows.length - 1, c: 0 } });
    }
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet["!cols"] = [
      { wch: 28 },
      { wch: 30 },
      ...data.trainingTypes.map(() => ({ wch: 26 })),
    ];
    sheet["!rows"] = [
      { hpt: 28 },
      {
        hpt: Math.max(
          48,
          ...data.trainingTypes.map((t) => Math.ceil(t.name.length / 22) * 15),
        ),
      },
      { hpt: 24 },
      ...rows.slice(3).map(() => ({ hpt: 24 })),
    ];
    sheet["!merges"] = [
      {
        s: { r: 0, c: 0 },
        e: { r: 0, c: Math.max(1, data.trainingTypes.length + 1) },
      },
      ...merges,
    ];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "HSE Matrix");
    res
      .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .attachment("LENOG-HSE-Matrix.xlsx")
      .send(
        formatMatrixWorkbook(
          XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
        ),
      );
  },
);
const definitions = {
  categories: {
    table: "hse_matrix_job_categories",
    schema: matrixCategoryInput,
  },
  positions: { table: "hse_matrix_positions", schema: matrixPositionInput },
  "training-types": {
    table: "hse_matrix_training_types",
    schema: matrixTrainingInput,
  },
} as const;
type Kind = keyof typeof definitions;
type MatrixInput =
  | z.infer<typeof matrixCategoryInput>
  | z.infer<typeof matrixPositionInput>
  | z.infer<typeof matrixTrainingInput>;
// Serialize this small master-data editor, including archive checks and cell writes.
// Every update also checks the version displayed by the editor, avoiding silent lost edits.
async function write(
  req: Request,
  operation: (c: PoolClient) => Promise<unknown>,
) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(784930123)");
    const result = await operation(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    if ((e as { code?: string }).code === "23505")
      throw new MatrixError(
        409,
        "That name already exists. Positions must be unique within their job category.",
      );
    throw e;
  } finally {
    c.release();
  }
}
async function activeCategory(c: PoolClient, id: string) {
  if (
    !(
      await c.query(
        "SELECT id FROM hse_matrix_job_categories WHERE id=$1 AND archived_at IS NULL",
        [id],
      )
    ).rowCount
  )
    throw new MatrixError(409, "Choose an active job category.");
}
router.post("/hse/training/matrix/:kind", admin, async (req, res) => {
  const def = Object.hasOwn(definitions, String(req.params.kind))
    ? definitions[req.params.kind as Kind]
    : undefined;
  if (!def) {
    res.status(404).json({ error: "Unknown matrix entity" });
    return;
  }
  const parsed = def.schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  const record = await write(req, async (c) => {
    const v = parsed.data as MatrixInput;
    if ("categoryId" in v) await activeCategory(c, v.categoryId);
    const cols = ["name"],
      values: unknown[] = [v.name];
    if ("categoryId" in v) {
      cols.push("category_id");
      values.push(v.categoryId);
    }
    if ("frequencyUnit" in v) {
      cols.push("category", "frequency_value", "frequency_unit", "remarks");
      values.push(v.category, v.frequencyValue, v.frequencyUnit, v.remarks);
    }
    cols.push("created_by", "updated_by");
    values.push(req.user!.id, req.user!.id);
    return (
      await c.query(
        `INSERT INTO ${def.table} (${cols.join(",")}) VALUES (${values.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
        values,
      )
    ).rows[0];
  });
  res.status(201).json(record);
});
router.patch("/hse/training/matrix/:kind/:id", admin, async (req, res) => {
  const def = Object.hasOwn(definitions, String(req.params.kind))
    ? definitions[req.params.kind as Kind]
    : undefined;
  if (!def) {
    res.status(404).json({ error: "Unknown matrix entity" });
    return;
  }
  const envelope = z
    .object({ version: z.number().int().positive(), data: z.unknown() })
    .strict()
    .safeParse(req.body);
  if (!envelope.success || !z.uuid().safeParse(req.params.id).success) {
    res
      .status(400)
      .json({ error: "A valid identifier and saved version are required." });
    return;
  }
  const parsed = def.schema.safeParse(envelope.data.data);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  await write(req, async (c) => {
    const before = (
      await c.query(
        `SELECT * FROM ${def.table} WHERE id=$1 AND archived_at IS NULL`,
        [req.params.id],
      )
    ).rows[0];
    if (!before) throw new MatrixError(404, "Active record not found.");
    if (before.version !== envelope.data.version)
      throw new MatrixError(
        409,
        "This record changed. Refresh and reopen the editor.",
      );
    const v = parsed.data as MatrixInput;
    const sets = ["name=$1"];
    const values: unknown[] = [v.name];
    if ("categoryId" in v) {
      await activeCategory(c, v.categoryId);
      values.push(v.categoryId);
      sets.push(`category_id=$${values.length}`);
    }
    if ("frequencyUnit" in v) {
      for (const [key, value] of [
        ["category", v.category],
        ["frequency_value", v.frequencyValue],
        ["frequency_unit", v.frequencyUnit],
        ["remarks", v.remarks],
      ]) {
        values.push(value);
        sets.push(`${key}=$${values.length}`);
      }
    }
    values.push(req.user!.id, req.params.id);
    await c.query(
      `UPDATE ${def.table} SET ${sets.join(",")},version=version+1,updated_at=now(),updated_by=$${values.length - 1} WHERE id=$${values.length}`,
      values,
    );
  });
  res.json({ saved: true });
});
router.post(
  "/hse/training/matrix/:kind/:id/archive",
  admin,
  async (req, res) => {
    const def = Object.hasOwn(definitions, String(req.params.kind))
      ? definitions[req.params.kind as Kind]
      : undefined;
    if (!def) {
      res.status(404).json({ error: "Unknown matrix entity" });
      return;
    }
    const parsed = z
      .object({
        version: z.number().int().positive(),
        confirmation: z.string(),
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success || !z.uuid().safeParse(req.params.id).success) {
      res.status(400).json({
        error: "Confirm the record name and saved version to archive.",
      });
      return;
    }
    await write(req, async (c) => {
      const before = (
        await c.query(
          `SELECT * FROM ${def.table} WHERE id=$1 AND archived_at IS NULL`,
          [req.params.id],
        )
      ).rows[0];
      if (!before) throw new MatrixError(404, "Active record not found.");
      if (before.version !== parsed.data.version)
        throw new MatrixError(
          409,
          "This record changed. Refresh and try again.",
        );
      if (before.name !== parsed.data.confirmation)
        throw new MatrixError(
          400,
          "Type the exact record name to confirm archiving.",
        );
      const used =
        req.params.kind === "categories"
          ? await c.query(
              "SELECT 1 FROM hse_matrix_positions WHERE category_id=$1 AND archived_at IS NULL LIMIT 1",
              [before.id],
            )
          : await c.query(
              `SELECT 1 FROM hse_matrix_requirements WHERE ${req.params.kind === "positions" ? "position_id" : "training_type_id"}=$1 LIMIT 1`,
              [before.id],
            );
      if (used.rowCount)
        throw new MatrixError(
          409,
          "This record is in use. Clear its requirements or archive its positions first.",
        );
      await c.query(
        `UPDATE ${def.table} SET archived_at=now(),version=version+1,updated_at=now(),updated_by=$2 WHERE id=$1`,
        [before.id, req.user!.id],
      );
    });
    res.json({ saved: true });
  },
);
router.put("/hse/training/matrix/requirements", admin, async (req, res) => {
  const parsed = z
    .object({
      positionId: z.uuid(),
      trainingTypeId: z.uuid(),
      required: z.boolean(),
      expectedRequired: z.boolean(),
    })
    .strict()
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  await write(req, async (c) => {
    const v = parsed.data;
    const active = await c.query(
      "SELECT 1 FROM hse_matrix_positions p JOIN hse_matrix_job_categories c ON c.id=p.category_id CROSS JOIN hse_matrix_training_types t WHERE p.id=$1 AND t.id=$2 AND p.archived_at IS NULL AND c.archived_at IS NULL AND t.archived_at IS NULL",
      [v.positionId, v.trainingTypeId],
    );
    if (!active.rowCount)
      throw new MatrixError(
        409,
        "The position or training type is no longer active. Refresh the matrix.",
      );
    const existing = await c.query(
      "SELECT 1 FROM hse_matrix_requirements WHERE position_id=$1 AND training_type_id=$2",
      [v.positionId, v.trainingTypeId],
    );
    if (!!existing.rowCount !== v.expectedRequired)
      throw new MatrixError(
        409,
        "This requirement changed. Review the refreshed matrix and try again.",
      );
    if (v.required)
      await c.query(
        "INSERT INTO hse_matrix_requirements(position_id,training_type_id,updated_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [v.positionId, v.trainingTypeId, req.user!.id],
      );
    else
      await c.query(
        "DELETE FROM hse_matrix_requirements WHERE position_id=$1 AND training_type_id=$2",
        [v.positionId, v.trainingTypeId],
      );
  });
  res.json({ saved: true });
});
router.use(((err, req, res, next) => {
  if (err instanceof MatrixError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  next(err);
}) as import("express").ErrorRequestHandler);
export default router;
