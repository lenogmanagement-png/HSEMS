import { Router, type IRouter } from "express";
import { asc, eq } from "drizzle-orm";
import {
  db,
  usersTable,
  createSession,
  destroySession,
} from "@workspace/db";
import { SESSION_COOKIE_NAME } from "../middlewares/auth";
import { setSessionCookie } from "./auth";
import { logger } from "../lib/logger";

/* ── Developer sign-in (development only) ─────────────────────────────────
   Signs in as any account without going through Lenog, so the app can be
   worked on and tested as different roles in the Replit workspace.

   On only when NODE_ENV is exactly "development" — the API's dev script sets
   it, the published site runs with "production". Checked as an allow rather
   than "not production" so a server started without NODE_ENV fails closed.
   When off, every route here answers 404 as if it did not exist.

   "Developer" (userId omitted) signs in as a dedicated super admin account,
   created on first use, so there is always a way in even on an empty
   database.
*/

const router: IRouter = Router();

export const DEV_LOGIN_ENABLED = process.env.NODE_ENV === "development";

const DEV_EMAIL = "developer@localhost";
const DEV_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

async function ensureDeveloperAccount() {
  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, DEV_EMAIL));
  if (existing) return existing;
  const [created] = await db
    .insert(usersTable)
    .values({
      firstName: "Developer",
      lastName: "(dev)",
      companyType: "lenog",
      department: "Operation",
      email: DEV_EMAIL,
      phone: "",
      // Same sentinel as SSO-created accounts: never a valid password hash.
      passwordHash: "sso-only",
      role: "super_admin",
      status: "approved",
      approvedAt: new Date(),
    })
    .onConflictDoNothing({ target: usersTable.email })
    .returning();
  if (created) return created;
  const [raced] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, DEV_EMAIL));
  return raced;
}

router.get("/auth/dev/config", (_req, res): void => {
  res.json({ enabled: DEV_LOGIN_ENABLED });
});

router.get("/auth/dev/users", async (_req, res): Promise<void> => {
  if (!DEV_LOGIN_ENABLED) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const users = await db
    .select({
      id: usersTable.id,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      email: usersTable.email,
      role: usersTable.role,
    })
    .from(usersTable)
    .where(eq(usersTable.status, "approved"))
    .orderBy(asc(usersTable.firstName), asc(usersTable.lastName));
  res.json({ users });
});

router.post("/auth/dev/login", async (req, res): Promise<void> => {
  if (!DEV_LOGIN_ENABLED) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  const rawId = req.body?.userId;
  let user;
  if (rawId == null) {
    user = await ensureDeveloperAccount();
  } else {
    const id = Number(rawId);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "userId must be an integer" });
      return;
    }
    [user] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  }
  if (!user) {
    res.status(404).json({ error: "No such user" });
    return;
  }
  if (user.status !== "approved") {
    res.status(403).json({ error: "Account is not approved" });
    return;
  }

  const previous = req.cookies?.[SESSION_COOKIE_NAME];
  if (previous) await destroySession(previous);

  const { token } = await createSession(user.id, { ttlMs: DEV_SESSION_TTL_MS });
  setSessionCookie(res, token, DEV_SESSION_TTL_MS);
  logger.info({ userId: user.id }, "Developer sign-in");
  res.json({ ok: true });
});

export default router;
