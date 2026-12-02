import { Router, type IRouter, type RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { z } from "zod/v4";
import { canDeleteHseRecord, isModuleViewOnly } from "../middlewares/auth";
import { effectivePimsExpiry, malaysiaToday } from "../lib/pims-validity";
import { readPimsWhatsAppConfig } from "../lib/pims-whatsapp";

export function canManagePims(user: Express.Request["user"]): boolean {
  return !!user && user.id > 0 && user.status === "approved" &&
    canDeleteHseRecord(user) && !isModuleViewOnly(user, "hse");
}

export const requirePimsAdmin: RequestHandler = (req, res, next) => {
  if (!canManagePims(req.user)) {
    res.status(403).json({ error: "PIMS reminder management requires HSE Admin access." });
    return;
  }
  next();
};

export const pimsReminderRouter: IRouter = Router();
const preferenceSchema = z.object({ enabled: z.boolean() });
const recipientSchema = z.object({
  name: z.string().trim().min(1).max(150),
  phone: z.string().max(32).transform(phone => phone.replace(/[\s()-]/g, ""))
    .pipe(z.string().regex(/^\+60[1-9]\d{7,9}$/, "Enter a Malaysian number in international format, such as +60123456789.")),
  wantsWhatsApp: z.boolean(),
  optedIn: z.boolean(),
});
const recipientId = z.coerce.number().int().min(1).max(2147483647);
const recipientColumns = sql`id, name, phone, wants_whatsapp AS "wantsWhatsApp",
  (whatsapp_opted_in_at IS NOT NULL) AS "optedIn"`;

pimsReminderRouter.get("/", async (_req, res) => {
  const [settings, recipients] = await Promise.all([
    db.execute(sql`SELECT enabled FROM hse_pims_reminder_settings WHERE id = 1`),
    db.execute(sql`SELECT ${recipientColumns} FROM hse_pims_reminder_recipients ORDER BY name, id`),
  ]);
  res.json({
    enabled: settings.rows[0]?.enabled ?? false,
    configured: readPimsWhatsAppConfig() !== null,
    recipients: recipients.rows,
  });
});

pimsReminderRouter.put("/settings", async (req, res) => {
  const parsed = preferenceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide an enabled or disabled setting." });
    return;
  }
  await db.execute(sql`
    INSERT INTO hse_pims_reminder_settings (id, enabled)
    VALUES (1, ${parsed.data.enabled})
    ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled
  `);
  res.status(204).end();
});

const saveRecipient: RequestHandler = async (req, res) => {
  const parsed = recipientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  const { name, phone, wantsWhatsApp, optedIn } = parsed.data;
  const id = req.params.id === undefined ? null : recipientId.safeParse(req.params.id);
  if (id && !id.success) {
    res.status(400).json({ error: "Invalid recipient id." });
    return;
  }
  try {
    const result = await db.execute(id ? sql`
      UPDATE hse_pims_reminder_recipients
      SET name = ${name}, phone = ${phone}, wants_whatsapp = ${wantsWhatsApp},
          whatsapp_opted_in_at = CASE
            WHEN NOT ${optedIn} THEN NULL
            WHEN phone = ${phone} THEN COALESCE(whatsapp_opted_in_at, now())
            ELSE now()
          END
      WHERE id = ${id.data}
      RETURNING ${recipientColumns}
    ` : sql`
      INSERT INTO hse_pims_reminder_recipients (name, phone, wants_whatsapp, whatsapp_opted_in_at)
      VALUES (${name}, ${phone}, ${wantsWhatsApp}, CASE WHEN ${optedIn} THEN now() END)
      RETURNING ${recipientColumns}
    `);
    if (!result.rows[0]) {
      res.status(404).json({ error: "Recipient not found." });
      return;
    }
    res.status(id ? 200 : 201).json(result.rows[0]);
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    if (cause?.code !== "23505") throw error;
    res.status(409).json({ error: "This WhatsApp number is already registered." });
  }
};

pimsReminderRouter.post("/recipients", saveRecipient);
pimsReminderRouter.put("/recipients/:id", saveRecipient);

const historyParams = z.object({
  status: z.enum(["pending", "successful", "failed"]).default("pending"),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
});

pimsReminderRouter.get("/history", async (req, res) => {
  const parsed = historyParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid history filter." });
    return;
  }
  const { status, page } = parsed.data;
  const pageSize = 25;
  const offset = (page - 1) * pageSize;
  // Pending is a live preview. Renewal, archiving and consent withdrawal remove
  // upcoming reminders immediately while keeping the recorded delivery outcomes.
  const result = await db.execute(status === "pending" ? sql`
    WITH roster AS (
      SELECT id, name, ${effectivePimsExpiry} AS expiry
      FROM hse_manpower
      WHERE archived_at IS NULL
    )
    SELECT m.name AS "employeeName", m.expiry::text AS "expiryDate", r.name AS "recipientName",
           days.milestone AS "remainingDays", (m.expiry - days.milestone)::text AS "scheduledDate"
    FROM roster m
    CROSS JOIN hse_pims_reminder_recipients r
    CROSS JOIN (VALUES (30), (14), (7), (0)) AS days(milestone)
    WHERE EXISTS (SELECT 1 FROM hse_pims_reminder_settings WHERE id = 1 AND enabled)
      AND r.wants_whatsapp AND r.whatsapp_opted_in_at IS NOT NULL
      AND m.expiry >= ${malaysiaToday} AND m.expiry <= ${malaysiaToday} + 60
      AND m.expiry - days.milestone BETWEEN ${malaysiaToday} AND ${malaysiaToday} + 30
      AND NOT EXISTS (
        SELECT 1 FROM hse_pims_reminder_history h
        WHERE h.manpower_id = m.id AND h.expiry_date = m.expiry AND h.recipient_id = r.id
          AND h.milestone = days.milestone AND h.status IN ('successful', 'failed')
      )
    ORDER BY m.expiry - days.milestone, m.id, r.id, days.milestone
    LIMIT ${pageSize + 1} OFFSET ${offset}
  ` : sql`
    SELECT employee_name AS "employeeName", expiry_date::text AS "expiryDate",
           recipient_name AS "recipientName", milestone AS "remainingDays",
           (expiry_date - milestone)::text AS "scheduledDate", updated_at AS "updatedAt"
    FROM hse_pims_reminder_history
    WHERE status = ${status}
    ORDER BY updated_at DESC, id DESC
    LIMIT ${pageSize + 1} OFFSET ${offset}
  `);
  res.json({ entries: result.rows.slice(0, pageSize), hasMore: result.rows.length > pageSize });
});
