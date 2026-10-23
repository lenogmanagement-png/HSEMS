import { Router, type IRouter } from "express";
import { requireAuth, requireSuperAdmin } from "../middlewares/auth";
import {
  INTEGRATION_SCOPE,
  LenogIntegrationError,
  bearerToken,
  checkLenogStatus,
  logIntegrationFailure,
  readIntegrationSettings,
  verifyInboundToken,
} from "../lib/lenog-integration";

/* ── The two halves of the Lenog ⇄ HSEMS data connection ──────────────────
   Contract, mechanics and the reasoning behind reusing the sign-in
   credentials are in `lib/lenog-integration.ts`.

   Two routers, because they are gated in opposite ways and must not be
   mounted together:

   `publicRouter`  — Lenog → HSEMS. Mounted in the public section of
                     routes/index.ts, ahead of `requireAuth`. Lenog has no
                     session and no cookie here; the ES256 JWT it signs *is*
                     the authentication, so a session gate would reject every
                     legitimate call. (This API has no CSRF middleware — the
                     endpoint is a GET and carries no cookie-derived
                     authority, so there is nothing for one to protect.)

   `adminRouter`   — the "Test HSEMS → Lenog" button. Mounted behind
                     requireAuth + requireSuperAdmin: it spends this system's
                     credentials, so only a top-level admin may press it.
*/

export const publicRouter: IRouter = Router();
export const adminRouter: IRouter = Router();

/* ── Lenog → HSEMS ─────────────────────────────────────────────────────── */

/**
 * The endpoint Lenog's own "Test connection" calls.
 *
 * Answers only whether this system is reachable and who it is — no data, and
 * no redirect (Lenog does not follow them, and a redirect to the sign-in page
 * would read as a broken connection rather than a refused one).
 *
 * Every failure is the same opaque 401 `invalid_token`: which check failed —
 * signature, issuer, audience, `typ`, `exp`, `sub` — tells a caller holding
 * a forged token what to fix next, and Lenog does not need to know.
 */
publicRouter.get(
  "/lenog-integration/v1/status",
  async (req, res): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");

    const settings = readIntegrationSettings();
    if (!settings) {
      // Nothing to verify against, so nothing can be trusted — the same 401
      // rather than a 503 that would advertise how this system is configured.
      res.status(401).json({ error: "invalid_token" });
      return;
    }

    const token = bearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: "invalid_token" });
      return;
    }

    try {
      await verifyInboundToken(token, settings);
    } catch (err) {
      logIntegrationFailure("inbound", err);
      res.status(401).json({ error: "invalid_token" });
      return;
    }

    res.json({ ok: true, system: "HSEMS" });
  },
);

/* ── HSEMS → Lenog ─────────────────────────────────────────────────────── */

adminRouter.use(
  "/admin/lenog-integration",
  requireAuth,
  requireSuperAdmin,
);

/**
 * Presses the HSEMS → Lenog half of the handshake and reports what came back.
 *
 * Always 200 with `ok` either way: a failed *check* is not a failed request,
 * and the admin needs the reason, which is Lenog's error code translated into
 * something actionable. The token never appears in the response, the logs, or
 * anywhere the browser can see.
 */
adminRouter.get(
  "/admin/lenog-integration/test",
  async (_req, res): Promise<void> => {
    const settings = readIntegrationSettings();
    if (!settings) {
      res.json({
        ok: false,
        code: "not_configured",
        message:
          "This system has no Lenog credentials (SSO_ISSUER, SSO_CLIENT_ID, SSO_CLIENT_SECRET). Sign-in is not set up either.",
      });
      return;
    }

    try {
      const status = await checkLenogStatus(settings);
      res.json({
        ok: true,
        issuer: settings.issuer,
        scope: INTEGRATION_SCOPE,
        system: status.system ?? null,
        time: status.time ?? null,
      });
    } catch (err) {
      logIntegrationFailure("outbound", err);
      const isKnown = err instanceof LenogIntegrationError;
      res.json({
        ok: false,
        code: isKnown ? err.code : "failed",
        message: isKnown
          ? err.message
          : "The check failed before Lenog answered.",
      });
    }
  },
);
