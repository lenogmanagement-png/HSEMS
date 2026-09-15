export type OaiSourceType =
  | "inspection"
  | "boc"
  | "toolbox_meeting"
  | "parking_lot"
  | "manual";
export type OaiStatus = "open" | "closed";

/** The lifecycle the master list tracks, distinct from open/closed. */
export const ACTION_ITEM_STATUSES = [
  { value: "yet_to_start", label: "Yet to Start" },
  { value: "in_progress", label: "In Progress" },
  { value: "on_hold", label: "On Hold" },
  { value: "delayed", label: "Delayed" },
  { value: "complete", label: "Complete" },
];
export const ACTION_STATUS_LABEL: Record<string, string> = Object.fromEntries(
  ACTION_ITEM_STATUSES.map((s) => [s.value, s.label]),
);

export const ACTION_PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];
export const PRIORITY_LABEL: Record<string, string> = Object.fromEntries(
  ACTION_PRIORITIES.map((p) => [p.value, p.label]),
);

/**
 * One assignee: an account (`userId`) or a typed name, never a name the
 * server made up. Typed names exist because most of a project team has no
 * account here.
 */
export type AssigneeEntry = { userId: number | null; name: string | null };

export interface OpenActionItem {
  id: number;
  sourceType: OaiSourceType;
  sourceInspectionId: number | null;
  sourceBocId: number | null;
  title: string;
  description: string | null;
  /** What has to be done, who owns it, by when — the fields the list works from. */
  itemAction: string | null;
  pic: string | null;
  dueDate: string | null;

  assigneeUserId: number | null;
  /**
   * Resolved server-side; null if the account no longer exists.
   * This is the FIRST of `assigneeNames` — kept for the single-assignee
   * consumers that predate multi-assign (the name filter, the unassigned KPI).
   */
  assigneeName: string | null;
  /** Every assignee, in order, resolved server-side. Renders the chips. */
  assigneeNames: string[];
  /** The stored list. Null on items written before multi-assign existed. */
  assignees: AssigneeEntry[] | null;
  priority: string;
  /** Derived from the last status change — never sent by the client. */
  previousStatus: string | null;
  currentStatus: string;
  remark: string | null;
  sourceMeetingId: number | null;
  /**
   * Still written by the inspection and BOC creation paths, since those
   * records carry corrective and preventive actions of their own, but no
   * longer asked for when entering an item by hand.
   */
  correctiveAction: string | null;
  correctiveActionDueDate: string | null;
  preventiveAction: string | null;
  preventiveActionDueDate: string | null;
  status: OaiStatus;
  closedAt: string | null;
  overdue: boolean;
  createdAt: string;
  updatedAt: string;
}

export type InsertManualOpenActionItem = {
  title: string;
  description?: string | null;
  itemAction: string;
  pic?: string | null;
  dueDate: string;
};

/** The fields the master list lets you edit in place. */
export type EditableActionItem = {
  description?: string | null;
  assigneeUserId?: number | null;
  /**
   * Replaces the whole list. The server rewrites `assigneeUserId`/`pic` from
   * the first entry, so never send both this and `assigneeUserId`.
   */
  assignees?: AssigneeEntry[] | null;
  priority?: string;
  currentStatus?: string;
  dueDate?: string | null;
  remark?: string | null;
};

export function editOpenActionItem(id: number, input: EditableActionItem) {
  return request<OpenActionItem>(`/api/hse/open-action-items/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** Initials for the assignee chip — two letters at most. */
export function initialsOf(name: string | null): string {
  if (!name?.trim()) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** The date an item is actually judged against — see withOverdue on the server. */
export function effectiveDueDate(i: OpenActionItem): string | null {
  return i.dueDate ?? i.correctiveActionDueDate;
}

class OaiApiError extends Error {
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
    throw new OaiApiError(res.status, body?.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export function listOpenActionItems() {
  return request<OpenActionItem[]>("/api/hse/open-action-items");
}

export function createOpenActionItem(input: InsertManualOpenActionItem) {
  return request<OpenActionItem>("/api/hse/open-action-items", { method: "POST", body: JSON.stringify(input) });
}

export function updateOpenActionItem(id: number, input: Partial<InsertManualOpenActionItem>) {
  return request<OpenActionItem>(`/api/hse/open-action-items/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

/**
 * Removes the item outright. Restricted to HSE super admins by
 * `requireHseSuperAdmin` on the server — the page hides the control for
 * everyone else, but the server is what enforces it.
 */
export function deleteOpenActionItem(id: number) {
  return request<{ ok: true }>(`/api/hse/open-action-items/${id}`, {
    method: "DELETE",
  });
}

export function closeOpenActionItem(id: number) {
  return request<OpenActionItem>(`/api/hse/open-action-items/${id}/close`, { method: "PATCH" });
}

export { OaiApiError };
