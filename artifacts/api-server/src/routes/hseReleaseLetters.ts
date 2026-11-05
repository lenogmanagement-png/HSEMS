import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod/v4";
import { pool } from "@workspace/db";
import { requireOperationOrSuperAdmin } from "../middlewares/auth";
import { logger } from "../lib/logger";
import { signatureAuthorizationSchema } from "../lib/release-letter-signatures";
import { releaseLetterStatuses } from "../lib/release-letter-document";
import { ReleaseLetterService, ReleaseError } from "../lib/release-letter-service";
import { OfficialTemplateProvider, TemplateUnavailable } from "../lib/release-letter-pdf";

export function releaseLetterRouter(service: ReleaseLetterService) {
  const router = Router(); const base = "/hse/release-letters";
  router.use(base, requireOperationOrSuperAdmin, (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  const id = (req: Request) => z.coerce.number().int().positive().parse(req.params.id);
  const handle = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response, next: NextFunction) => {
    try { await fn(req, res); }
    catch (error) {
      if (error instanceof ReleaseError) { res.status(error.status).json({ error: error.message }); return; }
      if (error instanceof TemplateUnavailable) { res.status(503).json({ error: error.message }); return; }
      if (error instanceof z.ZodError) { res.status(400).json({ error: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ") }); return; }
      // Do not send query parameters (including ICs) or DB internals to clients.
      const code = (error as { code?: string })?.code;
      logger.error({ code, method: req.method, route: req.route?.path }, "Release Letter request failed");
      const schemaError = code === "42P01" || code === "42703";
      res.status(schemaError ? 503 : 500).json({ error: schemaError ? "Release Letter database setup is not available in this environment." : "The release letter request failed. Please retry or contact an administrator." });
    }
  };
  router.get(`${base}/config`, handle(async (req, res) => { res.json(await service.config(req.user!)); }));
  router.get(`${base}/approvers`, handle(async (req, res) => { res.json(await service.manageApprovers(req.user!)); }));
  router.patch(`${base}/approvers/:id`, handle(async (req, res) => { res.json(await service.updateApprover(req.user!, id(req), req.body)); }));
  // Mapping changes are administrator-only; invitation claims capture a session
  // identity and never grant permissions or write the approver mapping themselves.
  router.post(`${base}/approvers/:id/account`, handle(async (req,res) => { res.json(await service.linkAccount(req.user!,id(req),req.body)); }));
  router.post(`${base}/approvers/:id/invitations`, handle(async (req,res) => { res.json(await service.inviteAccount(req.user!,id(req),req.body)); }));
  router.get(`${base}/account-invitations/:token`, handle(async (req,res) => { res.json(await service.accountInvitation(req.user!,String(req.params.token))); }));
  router.post(`${base}/account-invitations/:token`, handle(async (req,res) => {
    const body=z.object({ expectedUserId: z.number().int().positive() }).strict().parse(req.body);
    if (body.expectedUserId!==req.user!.id) throw new ReleaseError(409,"Your signed-in account changed. Reopen the invitation.");
    res.json(await service.accountInvitation(req.user!,String(req.params.token),true));
  }));
  router.get(`${base}/manpower`, handle(async (req, res) => { res.json(await service.manpower(req.user!, z.string().max(200).parse(req.query.search ?? ""))); }));
  router.get(base, handle(async (req, res) => {
    const query = z.object({ search: z.string().max(200).default(""), status: z.enum(["", ...releaseLetterStatuses]).default(""), page: z.coerce.number().int().min(1).max(100000).default(1) }).parse(req.query);
    res.json(await service.list(req.user!, query.search, query.status, query.page));
  }));
  router.post(`${base}/preview`, handle(async (req, res) => {
    res.type("application/pdf").set("X-Content-Type-Options", "nosniff").set("Content-Disposition", "inline; filename=draft-release-letter.pdf").send(await service.preview(req.user!, req.body));
  }));
  router.get(`${base}/:id`, handle(async (req, res) => { res.json(await service.detail(req.user!, id(req))); }));
  router.post(base, handle(async (req, res) => { res.status(201).json(await service.save(req.user!, req.body)); }));
  router.patch(`${base}/:id`, handle(async (req, res) => {
    const body = z.object({ version: z.number().int().positive(), document: z.unknown() }).strict().parse(req.body);
    res.json(await service.save(req.user!, body.document, id(req), body.version));
  }));
  router.delete(`${base}/:id`, handle(async (req, res) => {
    const body = z.object({ version: z.number().int().positive() }).strict().parse(req.body);
    res.json(await service.remove(req.user!, id(req), body.version));
  }));
  router.post(`${base}/:id/restore`, handle(async (req, res) => {
    const body = z.object({ version: z.number().int().positive() }).strict().parse(req.body);
    res.json(await service.restore(req.user!, id(req), body.version));
  }));
  router.post(`${base}/:id/transition`, handle(async (req, res) => {
    const body = z.object({ action: z.enum(["submit", "approve", "issue", "return", "void"]), version: z.number().int().positive(), reason: z.string().trim().max(2000).optional(), signatureAuthorization: signatureAuthorizationSchema.optional(), superAdminOverrideConfirmed: z.literal(true).optional(), documentSignatoryId: z.number().int().positive().optional() }).strict().parse(req.body);
    res.json(await service.transition(req.user!, id(req), body.action, body.version, body.reason, body.signatureAuthorization, body.superAdminOverrideConfirmed, body.documentSignatoryId));
  }));
  router.post(`${base}/:id/signed-revisions`, handle(async (req, res) => {
    res.status(201).json(await service.generateSignedRevision(req.user!, id(req), req.body));
  }));
  router.get(`${base}/:id/pdf`, handle(async (req, res) => {
    const purpose = z.enum(["preview", "download", "print"]).parse(req.query.purpose ?? "preview");
    const revision = req.query.revision == null ? undefined : z.coerce.number().int().positive().parse(req.query.revision);
    const result = await service.pdf(req.user!, id(req), purpose, revision);
    res.type("application/pdf").set("X-Content-Type-Options", "nosniff").set("Content-Disposition", `${purpose === "download" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(result.filename)}`).send(result.bytes);
  }));
  return router;
}
export default releaseLetterRouter(new ReleaseLetterService(pool, new OfficialTemplateProvider()));
