import { CAPTURED } from "./captured";
import { nowIso, ok, notFound, type Json, type Routes, type SandboxContext } from "../sandbox-kit";
import { store, type Stores } from "./index";
import { DEMO_APPROVER_ID } from "../lessons/release-letters";

type Person = { sourceId: number | null; fullName: string; icNumber: string; position: string };
type Letter = Json & {
  id: number;
  version: number;
  status: "Draft" | "Pending Approval" | "Approved" | "Issued" | "Voided";
  reference: string | null;
  document: Json & { manpower: Person[]; approverRecordId?: number | null; effectiveDate: string; effectivePeriodDays: number };
  audit: Json[];
};

const PREFIX = "DEMO/HSE/RL";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function bad(error: string, status = 400) {
  return { status, body: { error } };
}

function localDay(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function expiry(effectiveDate: string, days: number): string {
  const d = new Date(`${effectiveDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Release Letters. The real module fills a Word template, converts it to PDF
 * and stamps the approver's signature, none of which can run in a browser. The
 * sandbox keeps the workflow itself (Draft, Pending Approval, Approved,
 * Issued, Voided), the server's checks on each move, and the reference that is
 * only given out at issue. PDF preview, print and download answer that they
 * are not part of the tutorial.
 */
export function registerReleaseLetters(routes: Routes, stores: Stores, ctx: SandboxContext): void {
  const userId = Number(ctx.user.id ?? 0);
  const approver = {
    id: DEMO_APPROVER_ID,
    code: "DEMO",
    name: "DEMO Approver Aisyah",
    position: "DEMO HSE Manager",
    userId,
    active: true,
    version: 1,
    linkedAccount: { id: userId, name: ctx.userName, status: "approved", portal_linked: true },
    pendingClaims: [],
  };
  // Only the workflow flags come from the capture: no signature files, no
  // converter warnings from the machine the capture ran on.
  const capturedConfig = (CAPTURED["/api/hse/release-letters/config"] as Json | undefined) ?? {};
  const config = {
    ...capturedConfig,
    ready: true,
    blockers: [],
    revisionsReady: true,
    revisionConverterError: null,
    signatures: { ready: true, errors: [], files: [] },
    approversReady: true,
    approvers: [approver],
    requiresRunningNumber: false,
    referencePrefix: PREFIX,
    sequenceMode: "monthly",
  };
  const letters: Letter[] = [];
  let nextId = 990001;
  let nextAudit = 1;
  let nextSequence = 1;

  const audit = (letter: Letter, event: string, details: Json = {}) =>
    letter.audit.push({ id: nextAudit++, actor_id: userId, actor_name: ctx.userName, event, details, created_at: nowIso() });

  const view = (l: Letter) => ({
    ...l,
    approval:
      l.status === "Pending Approval"
        ? l.document.approverRecordId === DEMO_APPROVER_ID
          ? { allowed: true, reason: null, superAdminOverride: false, userId }
          : { allowed: false, reason: "Select a configured Release Letter approver.", superAdminOverride: false, userId }
        : { allowed: false, reason: null, superAdminOverride: false, userId },
  });

  /** The server's input rules, in the order it reports them. */
  const parse = (body: Json): { document?: Letter["document"]; error?: string } => {
    const runningNumber = String(body.runningNumber ?? "").trim();
    if (runningNumber && !/^[A-Z0-9][A-Z0-9/_-]*$/.test(runningNumber)) {
      return { error: "Use uppercase letters, numbers, slashes, hyphens or underscores for the reference" };
    }
    if (!ISO_DATE.test(String(body.letterDate)) || !ISO_DATE.test(String(body.effectiveDate))) {
      return { error: "Enter valid letter and effective dates." };
    }
    const days = Number(body.effectivePeriodDays);
    if (!Number.isInteger(days) || days < 1 || days > 3650) return { error: "Effective period must be 1 to 3650 days." };
    const manpower = (body.manpower as Person[] | undefined) ?? [];
    if (!manpower.length || manpower.some((p) => !p.fullName?.trim() || !p.icNumber?.trim() || !p.position?.trim())) {
      return { error: "Every personnel row needs a full name, IC number and position." };
    }
    if (body.approverRecordId !== DEMO_APPROVER_ID) {
      return { error: "Select an active Release Letter approver from the configured options." };
    }
    if (runningNumber && letters.some((l) => l.reference === runningNumber)) {
      return { error: "This Running Number (Reference) is already in use. Enter a unique reference number." };
    }
    return {
      document: {
        ...body,
        runningNumber,
        approverName: approver.name,
        approverPosition: approver.position,
        approverId: userId,
        effectivePeriodDays: days,
        manpower,
        validityExpiry: expiry(String(body.effectiveDate), days),
        template: manpower.length === 1 ? 1 : 2,
        approvalSignatureConfigured: true,
      } as unknown as Letter["document"],
    };
  };

  routes.addFirst("GET", "/api/hse/release-letters/config", () => ok(structuredClone(config)));
  routes.addFirst("GET", "/api/hse/release-letters/approvers", () => ok([structuredClone(approver)]));

  routes.addFirst("GET", "/api/hse/release-letters", (req) => {
    const search = (req.query.get("search") ?? "").trim().toLowerCase();
    const status = req.query.get("status") ?? "";
    const page = Math.max(1, Number(req.query.get("page") || 1));
    const rows = letters
      .filter((l) => !status || l.status === status)
      .filter(
        (l) =>
          !search ||
          String(l.reference ?? "").toLowerCase().includes(search) ||
          l.document.manpower.some((p) => `${p.fullName} ${p.position}`.toLowerCase().includes(search)),
      )
      .sort((a, b) => b.id - a.id);
    return ok({ letters: rows.slice((page - 1) * 25, page * 25).map(view), total: rows.length, page, pageSize: 25 });
  });

  routes.addFirst("GET", "/api/hse/release-letters/manpower", (req) => {
    const search = (req.query.get("search") ?? "").trim().toLowerCase();
    return ok(
      store(stores, "/api/hse/manpower-database")
        .rows.filter((r) => !r.archivedAt && String(r.name ?? "").toLowerCase().includes(search))
        .map((r) => ({ id: r.id, fullName: r.name, icNumber: r.nric, position: r.position }))
        .sort((a, b) => String(a.fullName).localeCompare(String(b.fullName))),
    );
  });

  // PDFs are made on the server from Word templates: not part of the tutorial.
  const noPdf = () => bad("PDF previews are not part of the tutorial. In the real system this opens the letter as a PDF.", 503);
  routes.addFirst("POST", "/api/hse/release-letters/preview", noPdf);
  routes.addFirst("GET", /^\/api\/hse\/release-letters\/\d+\/pdf$/, noPdf);

  const find = (id: string) => letters.find((l) => l.id === Number(id));

  routes.addFirst("GET", /^\/api\/hse\/release-letters\/(\d+)$/, (_req, m) => {
    const l = find(m[1]);
    return l ? ok(view(l)) : notFound("Release letter");
  });

  routes.addFirst("POST", "/api/hse/release-letters", (req) => {
    const { document, error } = parse((req.body ?? {}) as Json);
    if (!document) return bad(error!);
    const now = nowIso();
    const l: Letter = {
      id: nextId++,
      version: 1,
      status: "Draft",
      reference: document.runningNumber ? String(document.runningNumber) : null,
      document,
      created_by: userId,
      approved_by: null,
      approved_at: null,
      issued_at: null,
      void_reason: null,
      created_at: now,
      updated_at: now,
      templateVersion: null,
      hasIssuedPdf: false,
      revisions: [],
      audit: [],
    };
    audit(l, "Created");
    letters.push(l);
    return { status: 201, body: view(l) };
  });

  routes.addFirst("PATCH", /^\/api\/hse\/release-letters\/(\d+)$/, (req, m) => {
    const l = find(m[1]);
    if (!l) return notFound("Release letter");
    const body = (req.body ?? {}) as Json;
    if (body.version !== l.version) return bad("This letter changed. Reload it before saving.", 409);
    if (l.status !== "Draft") return bad("Only drafts can be edited. Return an unissued letter to Draft first.", 409);
    const { document, error } = parse((body.document ?? {}) as Json);
    if (!document) return bad(error!);
    l.document = document;
    l.reference = document.runningNumber ? String(document.runningNumber) : null;
    l.version += 1;
    l.updated_at = nowIso();
    audit(l, "Edited");
    return ok(view(l));
  });

  routes.addFirst("POST", /^\/api\/hse\/release-letters\/(\d+)\/transition$/, (req, m) => {
    const l = find(m[1]);
    if (!l) return notFound("Release letter");
    const b = (req.body ?? {}) as Json;
    if (b.version !== l.version) return bad("This letter changed. Reload it before continuing.", 409);
    const reason = String(b.reason ?? "").trim();
    const from = l.status;
    switch (b.action) {
      case "submit":
        if (from !== "Draft") return bad("Only drafts can be submitted.", 409);
        l.status = "Pending Approval";
        l.submitted_by = userId;
        break;
      case "approve":
        if (from !== "Pending Approval") return bad("Only Pending Approval letters can be approved.", 409);
        if (l.document.approverRecordId !== DEMO_APPROVER_ID) return bad("Select a configured Release Letter approver before approval.");
        l.status = "Approved";
        l.approved_by = userId;
        l.approved_at = nowIso();
        l.templateVersion = "tutorial";
        break;
      case "issue": {
        if (from !== "Approved") return bad("Only approved letters can be issued.", 409);
        const auth = (b.signatureAuthorization ?? {}) as Json;
        if (String(auth.reference ?? "").trim().length < 3 || auth.confirmed !== true) {
          return bad(
            "Documented signatory authorization is required. Enter its reference and confirm it permits applying this signature to this approved letter.",
          );
        }
        if (!l.reference) {
          const today = localDay();
          l.reference = `${PREFIX}-${today.slice(2, 4)}${today.slice(5, 7)}_${String(nextSequence++).padStart(3, "0")}`;
        }
        l.status = "Issued";
        l.issued_at = nowIso();
        l.signatureAuthorizationRecordedAtIssue = true;
        break;
      }
      case "return":
        if (!["Pending Approval", "Approved"].includes(from)) return bad("Only pending or approved, unissued letters can return to Draft.", 409);
        if (!reason) return bad("A reason is required.");
        l.status = "Draft";
        l.approved_by = null;
        l.approved_at = null;
        break;
      case "void":
        if (from === "Voided") return bad("This letter is already voided.", 409);
        if (!reason) return bad("A void reason is required.");
        l.status = "Voided";
        l.void_reason = reason;
        break;
      default:
        return bad("Unknown action.");
    }
    l.version += 1;
    l.updated_at = nowIso();
    audit(l, b.action === "return" ? "Returned to Draft" : l.status, { from, to: l.status, reason: reason || null, reference: l.reference });
    return ok(view(l));
  });

  routes.addFirst("DELETE", /^\/api\/hse\/release-letters\/(\d+)$/, (req, m) => {
    const at = letters.findIndex((l) => l.id === Number(m[1]));
    if (at < 0) return notFound("Release letter");
    const l = letters[at];
    if ((req.body as Json | null)?.version !== l.version) return bad("This letter changed. Reload it before deleting.", 409);
    if (!["Draft", "Voided"].includes(l.status)) return bad("Only Draft or Voided Release Letters can be deleted.", 409);
    letters.splice(at, 1);
    return ok({ id: l.id, deleted: true });
  });
}
