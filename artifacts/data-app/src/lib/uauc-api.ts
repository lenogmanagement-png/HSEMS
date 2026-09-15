export type UaucStatus = "open" | "closed";

/**
 * Type of observation, as the form asks for it. These are the same two values
 * the `classification` column has always held — the dashboard's classification
 * donut is built on them — so recording UA/UC feeds the existing charts rather
 * than opening a parallel field. `safe_act` also exists in the column for
 * historic rows but is not offered when recording.
 */
export const UAUC_OBSERVATION_TYPES = [
  { value: "unsafe_act", label: "UA — Unsafe Act" },
  { value: "unsafe_condition", label: "UC — Unsafe Condition" },
];

/** Short form for tables, where the full label doesn't fit. */
export const OBSERVATION_TYPE_SHORT: Record<string, string> = {
  unsafe_act: "UA",
  unsafe_condition: "UC",
  safe_act: "SA",
};

/** The work category an observation sits in. */
export const UAUC_CASE_SPECIFICS = [
  "Chemical Management",
  "Confined Space",
  "Environment",
  "Excavation",
  "Forklift",
  "Grating",
  "Handphone",
  "HPWJ",
  "Insulation",
  "Lifting",
  "Permit to Work",
  "PPE",
  "Scaffolding",
  "Welding",
  "Working at Height",
  "Others",
];

/** The specific control found missing. Alphabetical — the list is long enough
 *  that ordering is what makes the search box usable rather than decorative. */
export const UAUC_GAPS = [
  "ABSORBENT",
  "AESP",
  "AGT",
  "APRON",
  "BARRICADE",
  "BEACON",
  "BENT GRATING",
  "BLOWPIPE",
  "BRAKE",
  "CARTRIDGE",
  "CHEMICAL GLOVES",
  "CHEMICAL REGISTER",
  "CHIN STRAP",
  "CLADDING",
  "CLAMP",
  "CONFINED SPACE CERTIFICATE",
  "COVERALL",
  "CRANE OPERATOR",
  "DAMAGED GRATING",
  "EAR MUFF",
  "EAR PLUG",
  "END FITTINGS/CRIMPING",
  "ESCAPE SET",
  "EXCAVATION SUPERVISOR",
  "EXPIRED DISC",
  "FACE SHIELD",
  "FIRE EXTINGUISHER",
  "FIRST AID BOX",
  "FORK",
  "GAS",
  "GAS DETECTOR",
  "GAS HOSE",
  "GENERAL",
  "GRINDING TRAINING",
  "GUARD",
  "HARNESS",
  "HELMET",
  "HOOKING",
  "HOSE",
  "HOSE CONNECTION",
  "HYDRAULIC",
  "JETTING GUNS",
  "JHA",
  "KERNMANTLE ROPE",
  "LABEL",
  "LANCE",
  "LANCE OPERATOR",
  "LEAK",
  "LEATHER GLOVES",
  "LIFTING SUPERVISOR",
  "LIGHTS",
  "LOOSE CLIPS",
  "LOOSE GRATING",
  "MISSING CLIPS",
  "NOZZLE",
  "PLANKS",
  "PRESSURE REGULATOR",
  "RESCUE PLAN",
  "RESPIRATOR",
  "REVALIDATION",
  "REVERSE ALARM",
  "RIGGER",
  "RUG WOOL",
  "SAFETY GLASSES",
  "SAFETY GLOVES",
  "SAFETY GOGGLES",
  "SAFETY SHOES",
  "SDS",
  "SEAT BELTS",
  "SECONDARY CONTAINMENT",
  "SHIELD",
  "SHORING",
  "SIGN",
  "SLOPE",
  "SMC",
  "SPILL",
  "SPILL KIT",
  "TAG",
  "TAGLINE",
  "TOOLBOX",
  "TYRE",
  "VENTILATION PLAN",
  "WAH TRAINING",
  "WELDING GLOVES",
  "WELDING MASK",
  "WELDING SHIELD",
  "WIRE",
];

export interface UaucReport {
  id: number;
  observationDate: string;
  company: string;
  reporter: string;
  activityDuringObservation: string;
  /** The registered site's name, as chosen from the Location Register. */
  location: string;
  /**
   * The register row behind `location`, where one was picked. Kept beside the
   * name rather than instead of it: the name is what every existing row and
   * every import carries, and the dashboard prefers this when it is set.
   */
  locationId?: number | null;
  /** Free text — the specific spot within the location. */
  subLocation?: string | null;
  observation: string;
  classification: string | null; // "unsafe_act" | "unsafe_condition" | "safe_act"
  caseSpecific: string | null;
  gaps: string | null;
  stopWork: boolean;
  correctiveActionImmediate: string | null;
  status: UaucStatus;
  dateReportClosed: string | null;
  createdAt: string;
  updatedAt: string;
}

export type InsertUaucReport = Omit<UaucReport, "id" | "createdAt" | "updatedAt">;

class UaucApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: { "content-type": "application/json" },
    ...init,
  });
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new UaucApiError(res.status, body?.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export function listUaucReports() {
  return request<UaucReport[]>("/api/hse/uauc");
}

export function createUaucReport(input: InsertUaucReport) {
  return request<UaucReport>("/api/hse/uauc", { method: "POST", body: JSON.stringify(input) });
}

export function updateUaucReport(id: number, input: Partial<InsertUaucReport>) {
  return request<UaucReport>(`/api/hse/uauc/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

// Server-side this sits behind requireHseSuperAdmin, so a non-super-admin
// gets a 403 with a readable message even if the button somehow shows.
export function deleteUaucReport(id: number) {
  return request<{ ok: true }>(`/api/hse/uauc/${id}`, { method: "DELETE" });
}

export { UaucApiError };
