import { notFound, nowIso, ok, todayIso, type Json, type Routes, type SandboxContext } from "../sandbox-kit";
import { store, type Row, type Stores } from "./index";

/**
 * Site Reporting Register and BOC Record. The server works out a site
 * inspection's finding, result and case from its checklist, and closing a case
 * also closes the action items exported from it. A BOC record is an open case
 * from the moment it is recorded, and an action item raised from it takes its
 * title from the worker and category. Each is done the same way here so the
 * lessons read the same screens a real save would show.
 */
export function registerSiteReporting(routes: Routes, stores: Stores, ctx: SandboxContext): void {
  void ctx;
  const inspections = store(stores, "/api/hse/inspections");
  const actions = store(stores, "/api/hse/open-action-items");
  const bocs = store(stores, "/api/hse/boc");
  const siteForms = new Map<number, { items: Json[]; findings: Json[] }>();
  let nextChildId = 991001;

  routes.addFirst("POST", "/api/hse/inspections/site", (req) => {
    const form = (req.body ?? {}) as Json;
    const items = (form.items as Json[] | undefined) ?? [];
    const findings = (form.findings as Json[] | undefined) ?? [];
    if (!String(form.projectTitle ?? "").trim()) return { status: 400, body: { error: "Project Title is required" } };
    if (!form.inspectionDate) return { status: 400, body: { error: "Inspection date is required" } };
    const nonCompliant = items.filter((i) => i.compliance === "no").length;
    const openFindings = findings.filter((f) => f.status === "open").length;
    const result = nonCompliant === 0 && openFindings === 0 ? "pass" : "fail";
    const row = inspections.create({
      contractId: null,
      ctrNumber: null,
      area: null,
      refNo: null,
      subLocation: null,
      locationId: null,
      correctiveActionImmediate: null,
      correctiveActionDueDate: null,
      preventiveAction: null,
      preventiveActionDueDate: null,
      caseClosedAt: null,
      inspectionDate: form.inspectionDate,
      inspectionTime: form.inspectionTime ?? null,
      projectTitle: form.projectTitle,
      inspectionType: "Site Inspection",
      type: "routine",
      workActivity: "Site Inspection",
      location: form.location ?? null,
      ledBy: form.ledBy ?? null,
      inspectedBy: form.ledBy ?? null,
      preparedBy: form.preparedBy ?? null,
      finding:
        nonCompliant === 0 && findings.length === 0
          ? `No non-compliance. ${items.length} items checked.`
          : `${nonCompliant} non-compliance${nonCompliant === 1 ? "" : "s"} out of ${items.length} items checked; ${findings.length} audit finding${findings.length === 1 ? "" : "s"} raised.`,
      result,
      caseStatus: result === "pass" ? null : "open",
    });
    const savedItems = items.map((i) => ({ id: nextChildId++, inspectionId: row.id, ...i }));
    const savedFindings = findings.map((f, index) => ({
      id: nextChildId++,
      inspectionId: row.id,
      sortOrder: index,
      photos: [],
      ...f,
    }));
    siteForms.set(row.id, { items: savedItems, findings: savedFindings });
    return { status: 201, body: { ...row, findings: savedFindings } };
  });

  routes.addFirst("GET", "/api/hse/inspections/:id/site", (_req, m) => {
    const row = inspections.find(m[1]);
    if (!row) return notFound("Inspection");
    return ok(siteForms.get(row.id) ?? { items: [], findings: [] });
  });

  routes.addFirst("PATCH", "/api/hse/inspections/:id/close", (_req, m) => {
    const row = inspections.find(m[1]);
    if (!row) return notFound("Record");
    const closedAt = nowIso();
    inspections.update(row, { caseStatus: "closed", caseClosedAt: closedAt });
    for (const a of actions.rows) {
      if (a.sourceType === "inspection" && String(a.sourceInspectionId) === String(row.id) && a.status === "open") {
        actions.update(a, { status: "closed", closedAt, previousStatus: a.currentStatus, currentStatus: "complete", overdue: false });
      }
    }
    return ok(row);
  });

  routes.addFirst("PATCH", "/api/hse/inspections/:id/reopen", (_req, m) => {
    const row = inspections.find(m[1]);
    if (!row) return notFound("Record");
    inspections.update(row, { caseStatus: row.result === "fail" ? "open" : null, caseClosedAt: null });
    for (const a of actions.rows) {
      if (a.sourceType === "inspection" && String(a.sourceInspectionId) === String(row.id) && a.status === "closed") {
        actions.update(a, { status: "open", closedAt: null, previousStatus: a.currentStatus, currentStatus: "in_progress" });
      }
    }
    return ok(row);
  });

  routes.addFirst("POST", "/api/hse/boc", (req) => {
    const row = bocs.create({ locationId: null, caseClosedAt: null, ...(req.body ?? {}), caseStatus: "open" });
    return { status: 201, body: row };
  });

  routes.addFirst("PATCH", "/api/hse/boc/:id/close", (_req, m) => {
    const row = bocs.find(m[1]);
    if (!row) return notFound("BOC record");
    bocs.update(row, { caseStatus: "closed", caseClosedAt: nowIso() });
    return ok(row);
  });

  routes.addFirst("POST", "/api/hse/boc/:id/create-action-item", (req, m) => {
    const boc = bocs.find(m[1]) as Row | undefined;
    if (!boc) return notFound("BOC record");
    if (actions.rows.some((a) => String(a.sourceBocId) === String(boc.id))) {
      return { status: 400, body: { error: "An Open Action Item already exists for this BOC record" } };
    }
    const b = (req.body ?? {}) as Json;
    if (!String(b.correctiveAction ?? "").trim() || !b.correctiveActionDueDate) {
      return { status: 400, body: { error: "Corrective action and its due date are required" } };
    }
    const description = [
      `${boc.behaviour === "undesired" ? "Undesired" : "Desired"} behaviour observed at ${boc.location}, ${boc.area} / ${boc.unit}.`,
      boc.rate ? `Rate: ${boc.rate}.` : null,
      boc.findings ? `Findings: ${boc.findings}` : null,
      boc.action ? `Action taken: ${boc.action}` : null,
      `BOC form submitted on ${boc.bocDate}.`,
    ]
      .filter(Boolean)
      .join(" ");
    const created = actions.create({
      sourceType: "boc",
      sourceInspectionId: null,
      sourceBocId: boc.id,
      sourceToolboxMeetingId: null,
      sourceMeetingId: null,
      sourceParkingLotItemId: null,
      title: `BOC — ${boc.workerName} (${boc.category})`,
      description,
      correctiveAction: b.correctiveAction,
      correctiveActionDueDate: b.correctiveActionDueDate,
      preventiveAction: b.preventiveAction || null,
      preventiveActionDueDate: b.preventiveActionDueDate || null,
      itemAction: b.correctiveAction,
      dueDate: b.correctiveActionDueDate,
      pic: null,
      assigneeUserId: null,
      assignees: null,
      assigneeNames: [],
      assigneeName: null,
      priority: "medium",
      previousStatus: null,
      currentStatus: "yet_to_start",
      remark: null,
      status: "open",
      closedAt: null,
      overdue: String(b.correctiveActionDueDate) < todayIso(),
    });
    bocs.update(boc, { caseStatus: "open" });
    return { status: 201, body: created };
  });
}
