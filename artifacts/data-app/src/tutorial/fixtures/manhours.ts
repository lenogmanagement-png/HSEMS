import { noContent, notFound, ok, type Json, type Routes, type SandboxContext } from "../sandbox-kit";
import { store, type Row, type Stores } from "./index";

/**
 * Safe Manhours, the External Project Register and the Location Register.
 *
 * On the real server the register and the grid's annotations are one table
 * (`safe_manhours_projects`): a register entry is a row with no contract. The
 * captured answers hold it twice, so here the register reads and writes the
 * grid's store, and a project registered in a lesson shows on the grid at
 * once. A manhour figure is an upsert per row, year, month and workforce type.
 */
export function registerManhours(routes: Routes, stores: Stores, ctx: SandboxContext): void {
  void ctx;
  const projects = store(stores, "/api/hse/safe-manhours/projects");
  const entries = store(stores, "/api/hse/safe-manhours");
  const locations = store(stores, "/api/hse/locations");

  const registerRows = () =>
    projects.rows
      .filter((p) => p.contractId == null)
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));

  routes.addFirst("GET", "/api/hse/external-projects", () => ok(registerRows()));
  routes.addFirst("POST", "/api/hse/external-projects", (req) => {
    const b = (req.body ?? {}) as Json;
    for (const f of ["name", "plant", "client", "projectReference", "contractStartDate", "contractEndDate"]) {
      if (!String(b[f] ?? "").trim()) return { status: 400, body: { error: `${f} is required` } };
    }
    const row = projects.create({
      hidden: false,
      locationId: null,
      location: null,
      subLocation: null,
      remark: null,
      projectStatus: "ongoing",
      ...b,
      contractId: null,
    });
    return { status: 201, body: row };
  });
  routes.addFirst("PATCH", "/api/hse/external-projects/:id", (req, m) => {
    const row = projects.find(m[1]);
    if (!row || row.contractId != null) return notFound("Project");
    const { contractId: _c, ...rest } = (req.body ?? {}) as Json;
    return ok(projects.update(row, rest));
  });
  routes.addFirst("DELETE", "/api/hse/external-projects/:id", (_req, m) => {
    const row = projects.find(m[1]);
    if (!row || row.contractId != null) return notFound("Project");
    if (entries.rows.some((e) => String(e.projectId) === String(row.id))) {
      return { status: 409, body: { error: "This project has manhours recorded against it, so it cannot be deleted." } };
    }
    projects.remove(row.id);
    return noContent();
  });

  routes.addFirst("PATCH", "/api/hse/safe-manhours/projects", (req) => {
    const { contractId, projectId, ...rest } = (req.body ?? {}) as Json;
    const fields: Json = {
      ...(rest.locationId !== undefined ? { locationId: rest.locationId == null ? null : Number(rest.locationId) } : {}),
      location: rest.location ?? null,
      subLocation: rest.subLocation ?? null,
      remark: rest.remark ?? null,
      ...(rest.projectStatus !== undefined ? { projectStatus: rest.projectStatus } : {}),
    };
    if (projectId != null) {
      const row = projects.find(projectId as number);
      if (!row) return notFound("Row");
      return ok(projects.update(row, fields));
    }
    if (contractId == null) return { status: 400, body: { error: "contractId or projectId is required" } };
    const existing = projects.rows.find((p) => String(p.contractId) === String(contractId));
    if (existing) return ok(projects.update(existing, fields));
    return ok(projects.create({ contractId: Number(contractId), hidden: false, projectStatus: "ongoing", ...fields }));
  });

  routes.addFirst("POST", "/api/hse/safe-manhours", (req) => {
    const b = (req.body ?? {}) as Json;
    const manhours = Number(b.manhours);
    if (!Number.isFinite(manhours) || manhours < 0) return { status: 400, body: { error: "Manhours must be zero or more" } };
    const key = (e: Row) =>
      (b.projectId != null ? String(e.projectId) === String(b.projectId) : String(e.contractId) === String(b.contractId)) &&
      Number(e.year) === Number(b.year) &&
      Number(e.month) === Number(b.month) &&
      e.workforceType === b.workforceType;
    const value = manhours.toFixed(2);
    const existing = entries.rows.find(key);
    if (existing) return ok(entries.update(existing, { manhours: value }));
    const owner = b.projectId != null ? projects.find(b.projectId as number) : undefined;
    return ok(
      entries.create({
        contractId: b.contractId ?? null,
        projectId: b.projectId ?? null,
        year: Number(b.year),
        month: Number(b.month),
        workforceType: b.workforceType,
        manhours: value,
        locationId: owner?.locationId ?? null,
      }),
    );
  });

  routes.addFirst("POST", "/api/hse/locations", (req) => {
    const b = (req.body ?? {}) as Json;
    const name = String(b.name ?? "").trim();
    if (!name) return { status: 400, body: { error: "Site name is required" } };
    if (locations.rows.some((l) => String(l.name).toLowerCase() === name.toLowerCase())) {
      return { status: 409, body: { error: "A location with that name already exists." } };
    }
    return { status: 201, body: locations.create({ code: null, sortOrder: 0, active: 1, ...b, name }) };
  });
}
