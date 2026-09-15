/** Mirrors WEEKLY_ACTIVITY_TYPES in the schema. */
export type WeeklyActivityType =
  | "toolbox"
  | "inspection"
  | "awareness"
  | "meeting"
  | "other";

/** What an HSE super admin may set a meeting to. Mirrors the schema. */
export type WeeklyActivityManualStatus = "done" | "pending" | "missed";

/**
 * What each activity type means on the calendar: how it is labelled, and
 * which module it belongs to. "other" has no module — it is a plain planned
 * line with free text, which is what this page held before.
 */
export const WEEKLY_ACTIVITY_TYPES: {
  key: WeeklyActivityType;
  label: string;
  href: string | null;
  /** Calendar chip colours — one hue per activity type. */
  chip: string;
  /** The chip's fill alone, for the legend swatch. */
  swatch: string;
}[] = [
  {
    key: "toolbox",
    label: "Toolbox Meeting",
    href: "/hse/toolbox",
    chip: "bg-blue-500/15 text-blue-700 hover:bg-blue-500/25",
    swatch: "bg-blue-500/40",
  },
  {
    key: "inspection",
    label: "Inspection",
    href: "/hse/inspections",
    chip: "bg-purple-500/15 text-purple-700 hover:bg-purple-500/25",
    swatch: "bg-purple-500/40",
  },
  {
    key: "awareness",
    label: "HSE Awareness Program",
    href: "/hse/awareness",
    chip: "bg-teal-500/15 text-teal-700 hover:bg-teal-500/25",
    swatch: "bg-teal-500/40",
  },
  {
    key: "meeting",
    label: "Meeting",
    // No module: a meeting is recorded nowhere but here, so its outcome is
    // stated on this page rather than read from somewhere else.
    href: null,
    chip: "bg-indigo-500/15 text-indigo-700 hover:bg-indigo-500/25",
    swatch: "bg-indigo-500/40",
  },
  {
    key: "other",
    label: "Others",
    href: null,
    chip: "bg-slate-500/15 text-slate-700 hover:bg-slate-500/25",
    swatch: "bg-slate-500/40",
  },
];

export function weeklyActivityMeta(type: WeeklyActivityType | undefined) {
  // Falls back to the "other" entry — found by key rather than by index, so
  // adding a type to the list above can't silently change the default.
  return (
    WEEKLY_ACTIVITY_TYPES.find((t) => t.key === type) ??
    WEEKLY_ACTIVITY_TYPES.find((t) => t.key === "other")!
  );
}

export interface HseWeeklyActivity {
  id: number;
  activityDate: string;
  activityType: WeeklyActivityType;
  activity: string;
  activityTime: string | null;
  personInCharge: string | null;
  location: string | null;
  /** Set only for meetings, and only by an HSE super admin. */
  manualStatus: WeeklyActivityManualStatus | null;
  createdAt: string;
  updatedAt: string;
}

export type InsertHseWeeklyActivity = Omit<
  HseWeeklyActivity,
  "id" | "createdAt" | "updatedAt" | "manualStatus"
>;

class WeeklyActivityApiError extends Error {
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
  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new WeeklyActivityApiError(res.status, body?.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export function listWeeklyActivities() {
  return request<HseWeeklyActivity[]>("/api/hse/weekly-activities");
}

export function createWeeklyActivity(input: InsertHseWeeklyActivity) {
  return request<HseWeeklyActivity>("/api/hse/weekly-activities", { method: "POST", body: JSON.stringify(input) });
}

export function updateWeeklyActivity(id: number, input: Partial<InsertHseWeeklyActivity>) {
  return request<HseWeeklyActivity>(`/api/hse/weekly-activities/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteWeeklyActivity(id: number) {
  return request<void>(`/api/hse/weekly-activities/${id}`, { method: "DELETE" });
}

/**
 * State a meeting's outcome. HSE super admins only, and refused by the server
 * for any other activity type — those are read from their own modules.
 */
export function setWeeklyActivityStatus(
  id: number,
  status: WeeklyActivityManualStatus,
) {
  return request<HseWeeklyActivity>(`/api/hse/weekly-activities/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export { WeeklyActivityApiError };
