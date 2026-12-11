import { ok, type Collection, type Json, type Routes, type SandboxContext } from "../sandbox-kit";
import type { SandboxRequest } from "../types";
import { CAPTURED } from "./captured";
import { registerToolbox } from "./toolbox";
import { registerSiteReporting } from "./site-reporting";
import { registerManhours } from "./manhours";
import { registerPpe } from "./ppe";
import { registerTraining } from "./training";
import { registerReleaseLetters } from "./release-letters";

/**
 * Every screen's dummy data, registered fresh for each lesson run.
 *
 * Most of it is CAPTURED: real HSEMS API answers recorded from a throwaway
 * database loaded with `scripts/tutorial-capture/seed.sql`, so the screens
 * get exactly the shapes they expect. A captured list of records becomes an
 * in-memory collection (list, read, create, update, delete), so saves work
 * on screen and show in the list; everything else is a fixed answer.
 *
 * Endpoints a lesson needs to behave in a particular way are registered
 * before the captured ones in `registerFixtures`, so they win.
 */

export type Row = Json & { id: number };

/** The in-memory tables built from captured lists, by API path. */
export type Stores = Map<string, Collection<Row>>;

function isRecordList(v: unknown): v is Row[] {
  return Array.isArray(v) && v.length > 0 && v.every((r) => r && typeof r === "object" && "id" in r);
}

function splitKey(key: string): { path: string; query: string } {
  const [path, query = ""] = key.split("?");
  return { path, query };
}

function sameQuery(a: URLSearchParams, b: string): boolean {
  const want = new URLSearchParams(b);
  const keys = new Set([...a.keys(), ...want.keys()]);
  for (const k of keys) if ((a.get(k) ?? "") !== (want.get(k) ?? "")) return false;
  return true;
}

/** Lists filtered by a query parameter on the real server, e.g. `?type=hirarc`. */
const LIST_FILTERS: Record<string, (rows: Row[], req: SandboxRequest) => Row[]> = {
  "/api/hse/risks": (rows, req) => {
    const type = req.query.get("type");
    return type ? rows.filter((r) => r.assessmentType === type) : rows;
  },
  "/api/hse/projects": (rows, req) => {
    const site = req.query.get("locationId");
    return site ? rows.filter((r) => String(r.locationId) === site) : rows;
  },
};

function riskBand(l: unknown, s: unknown): { score: number; band: string } | null {
  if (l == null || s == null) return null;
  const score = Number(l) * Number(s);
  // Same cut as riskBand in the schema (and riskBandOf in the web app).
  return { score, band: score >= 20 ? "Critical" : score >= 10 ? "High" : score >= 5 ? "Medium" : "Low" };
}

function locationName(id: unknown): string | null {
  const sites = (CAPTURED["/api/hse/locations"] as Row[] | undefined) ?? [];
  return (sites.find((l) => String(l.id) === String(id))?.name as string | undefined) ?? null;
}

/** Fields the real server works out on every save, worked out the same way here. */
/** PIMS validity: the earliest of the five PIMS dates, or none while any is blank (see pims-validity.ts). */
function pimsValidity(r: Row): Json {
  const dates = ["ogspValidity", "cidbValidity", "medicalValidity", "eVettingValidity", "safetyBriefingValidity"].map(
    (f) => (r[f] as string | null | undefined) || null,
  );
  const earliest = dates.every(Boolean) ? (dates as string[]).sort()[0] : null;
  return { pimsValidity: (r.pimsExpiryDate as string | null | undefined) ?? earliest };
}

const DERIVE: Record<string, (row: Row) => Json> = {
  "/api/hse/manpower": pimsValidity,
  "/api/hse/manpower-database": pimsValidity,
  "/api/hse/risks": (r) => {
    const initial = riskBand(r.likelihood, r.severity);
    const residual = riskBand(r.residualLikelihood, r.residualSeverity);
    return {
      status: r.status ?? "active",
      locationName: locationName(r.locationId),
      riskScore: initial?.score ?? 0,
      riskLevel: initial?.band ?? "Low",
      residualScore: residual?.score ?? null,
      residualLevel: residual?.band ?? null,
    };
  },
};

function registerCaptured(routes: Routes): Stores {
  const stores: Stores = new Map();
  const byPath = new Map<string, { query: string; body: unknown }[]>();
  for (const [key, body] of Object.entries(CAPTURED)) {
    const { path, query } = splitKey(key);
    if (!byPath.has(path)) byPath.set(path, []);
    byPath.get(path)!.push({ query, body });
  }
  // Longest paths first: a collection answers `base/:id`, which would
  // otherwise swallow a deeper captured path such as /safe-manhours/projects.
  const ordered = [...byPath].sort(([a], [b]) => b.length - a.length);
  for (const [path, variants] of ordered) {
    const plain = variants.find((v) => v.query === "");
    if (plain && isRecordList(plain.body)) {
      const filter = LIST_FILTERS[path];
      stores.set(
        path,
        routes.collection<Row>(path, plain.body, {
          list: (rows, req) => (filter ? filter(rows, req) : rows),
          derive: DERIVE[path],
        }),
      );
      continue;
    }
    // Fixed answers: the exact query first, then any capture of the path.
    routes.add("GET", new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), (req) => {
      const exact = variants.find((v) => sameQuery(req.query, v.query));
      return ok(structuredClone((exact ?? plain ?? variants[0]).body));
    });
  }
  return stores;
}

export function registerFixtures(routes: Routes, ctx: SandboxContext): void {
  const stores = registerCaptured(routes);
  // Screen-specific behaviour, checked before the captured answers.
  registerToolbox(routes, stores, ctx);
  registerSiteReporting(routes, stores, ctx);
  registerManhours(routes, stores, ctx);
  registerPpe(routes, stores, ctx);
  registerTraining(routes, stores, ctx);
  registerReleaseLetters(routes, stores, ctx);
}

/** A captured table; throws if a re-capture lost it, so the lesson test fails loudly. */
export function store(stores: Stores, path: string): Collection<Row> {
  const s = stores.get(path);
  if (!s) throw new Error(`Tutorial dummy data has no records for ${path}`);
  return s;
}
