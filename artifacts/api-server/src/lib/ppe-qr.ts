import { isIP } from "node:net";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod/v4";
import { publicTrainingAttendanceUrl } from "./hse-training-attendance";
import { stockSnapshot } from "./ppe-stock";
export type Executor = Pick<typeof db, "execute">;
export const query = async (tx: Executor, statement: SQL): Promise<any[]> => {
  const result = await tx.execute(statement);
  return (result as any).rows ?? result;
};
export class PpeQrError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const normalizeIdentity = (value: string) =>
  value.toUpperCase().replace(/[^A-Z0-9]/g, "");
const normalizeName = (value: string) =>
  value.trim().replace(/\s+/g, " ").toUpperCase();
export const opaqueKey = (token: string, type: string, id: number) =>
  createHmac("sha256", piiKey()).update(`${token}:${type}:${id}`).digest("hex");
function piiKey() {
  const value = process.env.PPE_QR_PII_KEY;
  if (!value || !/^[a-f0-9]{64}$/i.test(value))
    throw new PpeQrError(
      503,
      "Configure PPE_QR_PII_KEY before activating PPE collection. Keep this encryption key in secure secrets storage.",
    );
  return Buffer.from(value, "hex");
}
function encrypt(value: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", piiKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), ciphertext]
    .map((x) => x.toString("base64url"))
    .join(".");
}
export function decrypt(value: string) {
  const [iv, tag, data] = value
    .split(".")
    .map((x) => Buffer.from(x, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", piiKey(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString("utf8");
}
export function collectionUrl(token: string) {
  try {
    const result = publicTrainingAttendanceUrl("ppe").replace(
      /training-attendance\/ppe$/,
      "ppe/collection",
    );
    const hostname = new URL(result).hostname;
    if (
      process.env.NODE_ENV === "production" &&
      (isIP(hostname.replace(/^\[|\]$/g, "")) ||
        !hostname.includes(".") ||
        /(?:^|\.)(?:localhost|local|internal)$/.test(hostname))
    )
      throw new Error("A public application hostname is required");
    return result;
  } catch {
    throw new PpeQrError(
      503,
      "Set HSE_PUBLIC_APP_URL to the verified public HTTPS application URL before generating or activating PPE QR collection.",
    );
  }
}
export const verificationProof = (token: string, nonce: string) =>
  createHmac("sha256", piiKey())
    .update(`verify:${token}:${nonce}`)
    .digest("hex");
export async function verifyPublicUrl(token: string) {
  piiKey();
  const url = collectionUrl(token);
  const nonce = randomBytes(16).toString("hex");
  const api = new URL(
    `/api/public/ppe-collection/${token}/verify?challenge=${nonce}`,
    url,
  ).href;
  try {
    const check = await fetch(api, {
      signal: AbortSignal.timeout(7000),
      redirect: "error",
    });
    const data = (await check.json()) as { proof?: string };
    const page = await fetch(url, {
      signal: AbortSignal.timeout(7000),
      redirect: "error",
    });
    if (
      !check.ok ||
      data.proof !== verificationProof(token, nonce) ||
      !page.ok ||
      !page.headers.get("content-type")?.includes("text/html") ||
      !/id=["']root["']/.test(await page.text())
    )
      throw new Error("unverified");
    return url;
  } catch {
    throw new PpeQrError(
      503,
      "The configured public application URL could not be verified. Check public frontend and PPE API routing before sharing the QR.",
    );
  }
}
export async function getConfig(tx: Executor = db, lock = false) {
  const [config] = await query(
    tx,
    sql`SELECT * FROM hse_ppe_qr_config WHERE id=1 ${lock ? sql`FOR UPDATE` : sql``}`,
  );
  return config;
}
export async function activeConfig(
  token: string,
  tx: Executor = db,
  lock = false,
) {
  if (!/^[a-f0-9]{64}$/.test(token))
    throw new PpeQrError(404, "This PPE collection link is invalid.");
  const config = await getConfig(tx, lock);
  if (!config || config.token !== token)
    throw new PpeQrError(404, "This PPE collection link is invalid.");
  const canonical = collectionUrl(token);
  const legacy = canonical.replace(
    /ppe\/collection$/,
    `ppe-collection/${token}`,
  );
  if (!config.active || ![canonical, legacy].includes(config.public_url))
    throw new PpeQrError(
      410,
      "PPE collection is currently closed. Please contact HSE.",
    );
  piiKey();
  return config;
}
const ended = (date: string | null) =>
  !!date &&
  (!Number.isFinite(new Date(date).getTime()) ||
    new Date(date).getTime() < new Date(new Date().toDateString()).getTime());
export async function availableContracts(token: string, tx: Executor = db) {
  const masters = await query(
    tx,
    sql`SELECT c.*, p.project_status, p.hidden FROM contracts c
    LEFT JOIN safe_manhours_projects p ON p.contract_id=c.id WHERE c.parent_contract_id IS NULL ORDER BY c.id`,
  );
  const seen = new Set<string>();
  const taken = new Set<string>();
  const result: {
    key: string;
    value: string;
    label: string;
    source: string;
    id: number;
  }[] = [];
  for (const row of masters) {
    const ctr = row.ctr_number?.trim() || "";
    const first = !!ctr && !taken.has(ctr);
    if (ctr) taken.add(ctr);
    const value = first ? ctr : `#${row.id}`;
    seen.add(value);
    if (
      row.cancelled ||
      row.hidden ||
      ["cancelled", "completed"].includes(row.project_status) ||
      ended(row.contract_end_date)
    )
      continue;
    result.push({
      key: opaqueKey(token, "contract", row.id),
      value,
      label: `${row.description || row.client || ctr || "Contract"}${ctr ? ` (${ctr})` : ""}${!first && row.client ? ` · ${row.client}` : ""}`,
      source: "contract",
      id: row.id,
    });
  }
  const projects = await query(
    tx,
    sql`SELECT * FROM safe_manhours_projects WHERE contract_id IS NULL ORDER BY id`,
  );
  for (const p of projects) {
    const value = p.project_reference?.trim() || `EXT-${p.id}`;
    if (
      seen.has(value) ||
      p.hidden ||
      ["cancelled", "completed"].includes(p.project_status) ||
      ended(p.contract_end_date)
    )
      continue;
    seen.add(value);
    result.push({
      key: opaqueKey(token, "project", p.id),
      value,
      label: `${p.name || p.client || "External project"}${p.project_reference?.trim() ? ` (${p.project_reference.trim()})` : ""} · External project`,
      source: "project",
      id: p.id,
    });
  }
  return result.sort((a, b) => a.label.localeCompare(b.label));
}
export async function publicItems(token: string, tx: Executor = db) {
  const items = await query(
    tx,
    sql`SELECT id,name,unit FROM hse_ppe_items WHERE active=1 ORDER BY sort_order,name`,
  );
  return Promise.all(
    items.map(async (item) => ({
      ...item,
      key: opaqueKey(token, "item", item.id),
      available: Math.max(0, (await stockSnapshot(tx, item.id, null)).quantity),
    })),
  );
}
export function formChallenge(token: string) {
  const payload = `${Date.now()}.${randomBytes(16).toString("hex")}`;
  return `${payload}.${createHmac("sha256", piiKey()).update(`${token}:${payload}`).digest("hex")}`;
}
function validateChallenge(token: string, challenge: string) {
  const [time, nonce, signature] = challenge.split(".");
  const expected = createHmac("sha256", piiKey())
    .update(`${token}:${time}.${nonce}`)
    .digest("hex");
  const age = Date.now() - Number(time);
  if (
    !/^[a-f0-9]{32}$/.test(nonce || "") ||
    !/^[a-f0-9]{64}$/.test(signature || "") ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ||
    age < 1500 ||
    age > 30 * 60 * 1000
  )
    throw new PpeQrError(
      400,
      "Please review the form again before submitting. Refresh if the form has expired.",
    );
}
export const collectionInput = z
  .object({
    submissionId: z.uuid(),
    challenge: z.string().max(200),
    website: z.literal("").default(""),
    fullName: z.string().trim().min(2).max(150),
    identification: z
      .string()
      .trim()
      .min(5)
      .max(30)
      .refine(
        (v) => /^[A-Za-z0-9 -]+$/.test(v) && normalizeIdentity(v).length >= 5,
      ),
    phone: z
      .string()
      .trim()
      .min(7)
      .max(25)
      .refine(
        (v) => /^\+?[0-9 ()-]+$/.test(v) && v.replace(/\D/g, "").length >= 7,
      ),
    contractKey: z.string().regex(/^[a-f0-9]{64}$/),
    lines: z
      .array(
        z
          .object({
            itemKey: z.string().regex(/^[a-f0-9]{64}$/),
            quantity: z.number().int().min(1).max(1000),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    confirmed: z.literal(true),
  })
  .strict();
export async function audit(
  tx: Executor,
  action: string,
  actor?: { id: number; firstName: string; lastName: string },
  requestId?: string,
  detail?: string,
) {
  await query(
    tx,
    sql`INSERT INTO hse_ppe_qr_audit(request_id,action,actor_id,actor_name,detail)
    VALUES(${requestId ?? null}::uuid,${action},${actor?.id ?? null},${actor ? `${actor.firstName} ${actor.lastName}` : null},${detail ?? null})`,
  );
}
export async function submitCollection(
  token: string,
  input: z.infer<typeof collectionInput>,
) {
  validateChallenge(token, input.challenge);
  return db.transaction(async (tx) => {
    await activeConfig(token, tx, true); // Also serializes link deactivation with submissions.
    const lines = [...input.lines].sort((a, b) =>
      a.itemKey.localeCompare(b.itemKey),
    );
    if (new Set(lines.map((l) => l.itemKey)).size !== lines.length)
      throw new PpeQrError(400, "Select each PPE item once.");
    const payload = {
      name: normalizeName(input.fullName),
      identification: normalizeIdentity(input.identification),
      phone: input.phone.replace(/\D/g, ""),
      contract: input.contractKey,
      lines,
    };
    const hash = createHmac("sha256", piiKey())
      .update(`${token}:${JSON.stringify(payload)}`)
      .digest("hex");
    const [previous] = await query(
      tx,
      sql`SELECT reference,status,payload_hash FROM hse_ppe_qr_requests WHERE submission_id=${input.submissionId}::uuid`,
    );
    if (previous) {
      if (previous.payload_hash !== hash)
        throw new PpeQrError(
          409,
          "This submission has already been used. Refresh to begin a new request.",
        );
      return {
        reference: previous.reference,
        status: previous.status,
        replay: true,
      };
    }
    const [duplicate] = await query(
      tx,
      sql`SELECT id FROM hse_ppe_qr_requests WHERE payload_hash=${hash}
      AND (status='pending' OR created_at>now()-interval '10 minutes') LIMIT 1`,
    );
    if (duplicate)
      throw new PpeQrError(
        409,
        "This collection request has already been submitted. Please check with HSE before submitting again.",
      );
    const contract = (await availableContracts(token, tx)).find(
      (c) => c.key === input.contractKey,
    );
    if (!contract)
      throw new PpeQrError(400, "Select a currently available contract.");
    const items = await query(
      tx,
      sql`SELECT id,name,unit FROM hse_ppe_items WHERE active=1 ORDER BY id FOR UPDATE`,
    );
    const selected = lines.map((line) => {
      const item = items.find(
        (i) => opaqueKey(token, "item", i.id) === line.itemKey,
      );
      if (!item)
        throw new PpeQrError(
          400,
          "A selected item is no longer available. Refresh the PPE list.",
        );
      return { ...item, quantity: line.quantity };
    });
    for (const item of selected) {
      if ((await stockSnapshot(tx, item.id, null)).quantity < item.quantity)
        throw new PpeQrError(
          409,
          `Insufficient stock for ${item.name}. Refresh the list and select again.`,
        );
    }
    const identity = normalizeIdentity(input.identification);
    const roster = await query(
      tx,
      sql`SELECT id,employee_id,name FROM hse_manpower WHERE archived_at IS NULL
      AND upper(regexp_replace(nric,'[^a-zA-Z0-9]','','g'))=${identity}`,
    );
    const master = roster.length
      ? []
      : await query(
          tx,
          sql`SELECT id,name FROM hse_manpower_database WHERE archived_at IS NULL
      AND upper(regexp_replace(nric,'[^a-zA-Z0-9]','','g'))=${identity}`,
        );
    const manpowerId =
      roster.length === 1 && normalizeName(roster[0].name) === payload.name
        ? roster[0].id
        : null;
    const masterId =
      master.length === 1 && normalizeName(master[0].name) === payload.name
        ? master[0].id
        : null;
    const id = randomUUID(),
      reference = `PPE-QR-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(5).toString("hex").toUpperCase()}`;
    await query(
      tx,
      sql`INSERT INTO hse_ppe_qr_requests(id,reference,submission_id,payload_hash,worker_name,identity_encrypted,phone_encrypted,
      contract_value,contract_label,contract_source,contract_source_id,manpower_id,manpower_database_id)
      VALUES(${id}::uuid,${reference},${input.submissionId}::uuid,${hash},${input.fullName},${encrypt(identity)},${encrypt(input.phone)},
        ${contract.value},${contract.label},${contract.source},${contract.id},${manpowerId},${masterId})`,
    );
    for (const item of selected)
      await query(
        tx,
        sql`INSERT INTO hse_ppe_qr_lines(request_id,item_id,quantity,item_name,unit)
      VALUES(${id}::uuid,${item.id},${item.quantity},${item.name},${item.unit})`,
      );
    await audit(tx, "SUBMITTED", undefined, id);
    return { reference, status: "pending", replay: false };
  });
}
export async function decideCollection(
  id: string,
  action: "confirm" | "reject" | "cancel",
  reason: string,
  actor: { id: number; firstName: string; lastName: string },
) {
  return db.transaction(async (tx) => {
    const [request] = await query(
      tx,
      sql`SELECT * FROM hse_ppe_qr_requests WHERE id=${id}::uuid FOR UPDATE`,
    );
    if (!request) throw new PpeQrError(404, "PPE request not found.");
    const target =
      action === "confirm"
        ? "issued"
        : action === "reject"
          ? "rejected"
          : "cancelled";
    if (request.status === target)
      return { reference: request.reference, status: target, replay: true };
    if (request.status !== "pending")
      throw new PpeQrError(
        409,
        "This request has already been processed. Refresh the request list.",
      );
    if (action === "confirm") {
      const config = await getConfig(tx);
      if (request.contract_source === "contract") {
        await query(
          tx,
          sql`SELECT id FROM contracts WHERE id=${request.contract_source_id} FOR SHARE`,
        );
        await query(
          tx,
          sql`SELECT id FROM safe_manhours_projects WHERE contract_id=${request.contract_source_id} FOR SHARE`,
        );
      } else {
        await query(
          tx,
          sql`SELECT id FROM safe_manhours_projects WHERE id=${request.contract_source_id} FOR SHARE`,
        );
      }
      const validContract = (await availableContracts(config.token, tx)).some(
        (c) =>
          c.id === request.contract_source_id &&
          c.source === request.contract_source &&
          c.value === request.contract_value,
      );
      if (!validContract)
        throw new PpeQrError(
          409,
          "This contract is no longer available. Reject the request and ask the worker to select a valid contract.",
        );
      const lines = await query(
        tx,
        sql`SELECT l.*,i.active,i.item_class,i.unit AS current_unit FROM hse_ppe_qr_lines l JOIN hse_ppe_items i ON i.id=l.item_id
        WHERE l.request_id=${id}::uuid ORDER BY i.id FOR UPDATE OF i`,
      );
      if (!lines.length)
        throw new PpeQrError(409, "The request has no PPE lines.");
      for (const line of lines)
        if (
          line.active !== 1 ||
          line.unit !== line.current_unit ||
          (await stockSnapshot(tx, line.item_id, null)).quantity < line.quantity
        )
          throw new PpeQrError(
            409,
            `Insufficient stock or changed item details for ${line.item_name}. No items were issued.`,
          );
      const identity = decrypt(request.identity_encrypted),
        phone = decrypt(request.phone_encrypted);
      const [worker] = request.manpower_id
        ? await query(
            tx,
            sql`SELECT employee_id FROM hse_manpower WHERE id=${request.manpower_id}`,
          )
        : [];
      for (const line of lines)
        await query(
          tx,
          sql`INSERT INTO hse_ppe_issuance
        (batch_id,item_id,employee_id,holder_name,nric,phone,contract_attached_to,issued_by,issued_date,quantity,condition,
         qr_request_id,issuance_reference,issuance_method,manpower_id,manpower_database_id,issued_at,confirmed_by)
        VALUES(${lines.length > 1 ? id : null},${line.item_id},${worker?.employee_id ?? null},${request.worker_name},${identity},${phone},
          ${request.contract_value},${`${actor.firstName} ${actor.lastName}`},CURRENT_DATE,${line.quantity},'Good',
          ${id}::uuid,${request.reference},'QR',${request.manpower_id},${request.manpower_database_id},now(),${actor.id})`,
        );
    }
    await query(
      tx,
      sql`UPDATE hse_ppe_qr_requests SET status=${target},confirmed_at=now(),confirmed_by=${actor.id},
      confirmed_by_name=${`${actor.firstName} ${actor.lastName}`},decision_reason=${reason || null} WHERE id=${id}::uuid`,
    );
    await audit(tx, target.toUpperCase(), actor, id, reason || undefined);
    return { reference: request.reference, status: target, replay: false };
  });
}
