import { createHash, randomBytes } from "node:crypto";
import { Router, type RequestHandler, type ErrorRequestHandler } from "express";
import { db, pool } from "@workspace/db";
import { sql } from "drizzle-orm";
import { z } from "zod/v4";
import { requireOperationOrSuperAdmin } from "../middlewares/auth";
import {
  activeConfig,
  audit,
  availableContracts,
  collectionInput,
  collectionUrl,
  decideCollection,
  decrypt,
  formChallenge,
  getConfig,
  opaqueKey,
  PpeQrError,
  publicItems,
  query,
  submitCollection,
  verificationProof,
  verifyPublicUrl,
} from "../lib/ppe-qr";
import { csvCell } from "../lib/hse-training-attendance";
export const publicPpeQrRouter = Router();
export const ppeQrRouter = Router();
const privacyHeaders: RequestHandler = (_req, res, next) => {
  res.set({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  next();
};
const safeErrors: ErrorRequestHandler = (error, _req, res, _next) => {
  // Never expose SQL, tokens, encryption material or submitted identity in errors/logs.
  const publicUnavailable =
    _req.originalUrl.startsWith("/api/public/ppe-collection") &&
    error instanceof PpeQrError &&
    error.status === 503;
  res.status(error instanceof PpeQrError ? error.status : 500).json({
    error: publicUnavailable
      ? "PPE collection is temporarily unavailable. Please contact HSE."
      : error instanceof PpeQrError
        ? error.message
        : "Unable to process PPE collection. Please contact HSE or retry.",
  });
};
export const canManagePpeQr = (user: Express.Request["user"]) =>
  !!user &&
  user.id > 0 &&
  user.status === "approved" &&
  (user.role === "hse_super_admin" || user.role === "super_admin");
const manager: RequestHandler = (req, res, next) => {
  if (!canManagePpeQr(req.user)) {
    res.status(403).json({
      error: "PPE QR management requires an approved HSE Admin account.",
    });
    return;
  }
  next();
};
async function consumeLimit(key: string, limit: number) {
  const digest = createHash("sha256").update(`ppe-qr:${key}`).digest("hex");
  const result = await pool.query(
    `INSERT INTO hse_ppe_qr_rate_limits(key,attempts,expires_at) VALUES($1,1,now()+interval '1 minute')
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN hse_ppe_qr_rate_limits.expires_at<=now() THEN 1 ELSE hse_ppe_qr_rate_limits.attempts+1 END,
    expires_at=CASE WHEN hse_ppe_qr_rate_limits.expires_at<=now() THEN now()+interval '1 minute' ELSE hse_ppe_qr_rate_limits.expires_at END RETURNING attempts`,
    [digest],
  );
  return result.rows[0].attempts <= limit;
}
const rateLimit: RequestHandler = async (req, res, next) => {
  const post = req.method === "POST";
  const checks = await Promise.all([
    consumeLimit(`${post ? "submit" : "read"}:ip:${req.ip}`, post ? 30 : 120),
    consumeLimit(
      `${post ? "submit" : "read"}:socket:${req.socket.remoteAddress}`,
      post ? 300 : 1000,
    ),
    ...(post ? [consumeLimit("submit:collection", 300)] : []),
  ]);
  await pool.query(
    "DELETE FROM hse_ppe_qr_rate_limits WHERE expires_at<now()-interval '1 hour'",
  );
  if (checks.some((ok) => !ok)) {
    res.set("Retry-After", "60").status(429).json({
      error: "Too many PPE collection attempts. Please wait a minute.",
    });
    return;
  }
  next();
};
publicPpeQrRouter.use("/public/ppe-collection", privacyHeaders);
// Deployment verifier; no inventory or personal data is returned.
publicPpeQrRouter.get("/public/ppe-collection/health", (_req, res) => {
  res.json({ service: "lenog-ppe-collection" });
});
// Proves that the configured public URL reaches this QR configuration and key,
// even before first activation. Returns no worker, item or contract data.
publicPpeQrRouter.get(
  "/public/ppe-collection/:token/verify",
  rateLimit,
  async (req, res) => {
    const token = String(req.params.token),
      nonce = String(req.query.challenge || "");
    const config = await getConfig();
    if (
      !/^[a-f0-9]{64}$/.test(token) ||
      !/^[a-f0-9]{32}$/.test(nonce) ||
      config?.token !== token
    )
      throw new PpeQrError(404, "PPE verification is unavailable.");
    res.json({ proof: verificationProof(token, nonce) });
  },
);
async function mainCollectionToken() {
  const config = await getConfig();
  if (!config)
    throw new PpeQrError(
      410,
      "PPE collection is currently closed. Please contact HSE.",
    );
  return config.token as string;
}
async function collectionMetadata(token: string) {
  await activeConfig(token);
  const [contracts, items] = await Promise.all([
    availableContracts(token),
    publicItems(token),
  ]);
  return {
    title: "LENOG PPE COLLECTION FORM",
    collectionDate: new Date().toISOString().slice(0, 10),
    challenge: formChallenge(token),
    contracts: contracts.map((c) => ({ key: c.key, label: c.label })),
    items: items.map((i) => ({
      key: i.key,
      name: i.name,
      unit: i.unit,
      available: i.available,
    })),
  };
}
const collectionSubmission: RequestHandler = async (req, res) => {
  const token = req.params.token
    ? String(req.params.token)
    : await mainCollectionToken();
  await activeConfig(token);
  if (
    req.get("origin") &&
    req.get("origin") !== new URL(collectionUrl(token)).origin
  )
    throw new PpeQrError(
      403,
      "Submit this form from the official PPE collection page.",
    );
  const parsed = collectionInput.safeParse(req.body);
  if (!parsed.success)
    throw new PpeQrError(
      400,
      "Enter valid worker details, a valid contract, positive whole PPE quantities, and confirm the summary.",
    );
  const result = await submitCollection(token, parsed.data);
  res
    .status(result.replay ? 200 : 201)
    .json({ reference: result.reference, status: result.status });
};
// Main public collection URL never contains internal IDs or the configuration token.
publicPpeQrRouter.get(
  "/public/ppe-collection",
  rateLimit,
  async (_req, res) => {
    res.json(await collectionMetadata(await mainCollectionToken()));
  },
);
publicPpeQrRouter.post(
  "/public/ppe-collection/requests",
  rateLimit,
  collectionSubmission,
);
// Keep previously printed token links functional through the same validation and ledger.
publicPpeQrRouter.get(
  "/public/ppe-collection/:token",
  rateLimit,
  async (req, res) => {
    res.json(await collectionMetadata(String(req.params.token)));
  },
);
publicPpeQrRouter.post(
  "/public/ppe-collection/:token/requests",
  rateLimit,
  collectionSubmission,
);
publicPpeQrRouter.use(safeErrors);
ppeQrRouter.use(
  "/hse/ppe/qr",
  requireOperationOrSuperAdmin,
  manager,
  privacyHeaders,
);
ppeQrRouter.get("/hse/ppe/qr/config", async (_req, res) => {
  const config = await getConfig();
  const configurationIssues = [
    ...(!process.env.HSE_PUBLIC_APP_URL?.trim()
      ? [
          "Set HSE_PUBLIC_APP_URL to the verified public HTTPS application origin.",
        ]
      : []),
    ...(!/^[a-f0-9]{64}$/i.test(process.env.PPE_QR_PII_KEY || "")
      ? [
          "Set PPE_QR_PII_KEY to a securely generated 64-character hexadecimal encryption key in server secrets.",
        ]
      : []),
  ];
  res.json({
    ...(config
      ? {
          exists: true,
          active: config.active,
          url: config.public_url,
          verifiedAt: config.verified_at,
        }
      : { exists: false, active: false, url: null, verifiedAt: null }),
    configurationIssues,
  });
});
ppeQrRouter.post("/hse/ppe/qr/config/generate", async (req, res) => {
  const existing = await getConfig(),
    proposed = existing?.token || randomBytes(32).toString("hex");
  collectionUrl(proposed);
  opaqueKey(proposed, "configuration-check", 0); // Validate the encryption secret before any write.
  const token = await db.transaction(async (tx) => {
    await query(
      tx,
      sql`INSERT INTO hse_ppe_qr_config(id,token) VALUES(1,${proposed}) ON CONFLICT(id) DO NOTHING`,
    );
    const current = await getConfig(tx, true);
    if (!existing) await audit(tx, "QR_GENERATED", req.user);
    return current.token as string;
  });
  await verifyPublicUrl(token);
  const config = await db.transaction(async (tx) => {
    // Single stable token: concurrent generation never replaces a printed QR.
    await query(
      tx,
      sql`INSERT INTO hse_ppe_qr_config(id,token) VALUES(1,${token}) ON CONFLICT(id) DO NOTHING`,
    );
    const current = await getConfig(tx, true);
    const publicUrl = collectionUrl(current.token);
    await query(
      tx,
      sql`UPDATE hse_ppe_qr_config SET active=true,public_url=${publicUrl},verified_at=now(),updated_by=${req.user!.id},updated_at=now() WHERE id=1`,
    );
    await audit(tx, "QR_ACTIVATED", req.user);
    return {
      exists: true,
      active: true,
      url: publicUrl,
      verifiedAt: new Date().toISOString(),
    };
  });
  res.json(config);
});
ppeQrRouter.patch("/hse/ppe/qr/config", async (req, res) => {
  const input = z.object({ active: z.boolean() }).strict().safeParse(req.body);
  if (!input.success)
    throw new PpeQrError(400, "Choose activate or deactivate.");
  const existing = await getConfig();
  if (!existing) throw new PpeQrError(404, "Generate a PPE QR code first.");
  const url = input.data.active
    ? await verifyPublicUrl(existing.token)
    : existing.public_url;
  await db.transaction(async (tx) => {
    await getConfig(tx, true);
    await query(
      tx,
      sql`UPDATE hse_ppe_qr_config SET active=${input.data.active},public_url=${url},
      verified_at=${input.data.active ? sql`now()` : sql`verified_at`},updated_by=${req.user!.id},updated_at=now() WHERE id=1`,
    );
    await audit(
      tx,
      input.data.active ? "QR_ACTIVATED" : "QR_DEACTIVATED",
      req.user,
    );
  });
  res.json({ active: input.data.active, url });
});
ppeQrRouter.get("/hse/ppe/qr/requests", async (_req, res) => {
  const requests = await query(
    db,
    sql`SELECT r.id,r.reference,r.worker_name,r.contract_label,r.status,r.created_at,r.confirmed_at,r.confirmed_by_name,
    r.manpower_id,r.manpower_database_id,r.decision_reason,
    COALESCE(json_agg(json_build_object('name',l.item_name,'unit',l.unit,'quantity',l.quantity) ORDER BY l.item_id) FILTER(WHERE l.item_id IS NOT NULL),'[]') AS lines
    FROM hse_ppe_qr_requests r LEFT JOIN hse_ppe_qr_lines l ON l.request_id=r.id GROUP BY r.id ORDER BY r.created_at DESC LIMIT 500`,
  );
  res.json(requests);
});
ppeQrRouter.get("/hse/ppe/qr/export", async (req, res) => {
  const issued = await query(
    db,
    sql`SELECT r.reference,r.worker_name,r.contract_label,r.confirmed_at,r.confirmed_by_name,l.item_name,l.quantity,l.unit
    FROM hse_ppe_qr_requests r JOIN hse_ppe_qr_lines l ON l.request_id=r.id WHERE r.status='issued' ORDER BY r.confirmed_at DESC,l.item_id`,
  );
  await audit(
    db,
    "EXPORT_ISSUED",
    req.user,
    undefined,
    `${issued.length} item lines; identity and phone excluded`,
  );
  const csv = [
    [
      "Reference",
      "Worker",
      "Contract",
      "Issued At",
      "Confirmed By",
      "Item",
      "Quantity",
      "Unit",
      "Method",
    ],
    ...issued.map((r) => [
      r.reference,
      r.worker_name,
      r.contract_label,
      r.confirmed_at ? new Date(r.confirmed_at).toISOString() : "",
      r.confirmed_by_name,
      r.item_name,
      r.quantity,
      r.unit,
      "QR",
    ]),
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
  res
    .type("text/csv")
    .attachment("ppe-qr-issued.csv")
    .send("\uFEFF" + csv);
});
ppeQrRouter.get("/hse/ppe/qr/requests/:id", async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success)
    throw new PpeQrError(400, "Invalid PPE request.");
  const [request] = await query(
    db,
    sql`SELECT * FROM hse_ppe_qr_requests WHERE id=${String(req.params.id)}::uuid`,
  );
  if (!request) throw new PpeQrError(404, "PPE request not found.");
  const events = await query(
    db,
    sql`SELECT action,actor_name,detail,created_at FROM hse_ppe_qr_audit WHERE request_id=${request.id}::uuid ORDER BY id`,
  );
  const identity = decrypt(request.identity_encrypted),
    phone = decrypt(request.phone_encrypted);
  // Even administrative request review defaults to masked identifiers.
  res.json({
    reference: request.reference,
    identification: `••••${identity.slice(-4)}`,
    phone: `••••${phone.slice(-4)}`,
    events,
  });
});
ppeQrRouter.post("/hse/ppe/qr/requests/:id/decision", async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success)
    throw new PpeQrError(400, "Invalid PPE request.");
  const input = z
    .object({
      action: z.enum(["confirm", "reject", "cancel"]),
      reason: z.string().trim().max(500).default(""),
      handoverConfirmed: z.boolean().default(false),
    })
    .strict()
    .safeParse(req.body);
  if (
    !input.success ||
    (input.data.action === "confirm" && !input.data.handoverConfirmed) ||
    (input.data.action !== "confirm" && !input.data.reason)
  )
    throw new PpeQrError(
      400,
      "Confirm physical handover, or provide a rejection/cancellation reason.",
    );
  res.json(
    await decideCollection(
      String(req.params.id),
      input.data.action,
      input.data.reason,
      req.user!,
    ),
  );
});
ppeQrRouter.use(safeErrors);
