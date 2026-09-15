import { HSE_FORM_CODES, hseFormRefNo } from "@/lib/hse-form-ref";

/**
 * Scheduled waste disposal records — hand-written fetch client, same shape as
 * `toolbox-api.ts`. Not in the OpenAPI codegen, like the rest of HSE.
 */

export const SCHEDULED_WASTE_STATUSES = [
  "received",
  "scheduled",
  "disposed",
] as const;
export type ScheduledWasteStatus = (typeof SCHEDULED_WASTE_STATUSES)[number];

/** Display labels; the database stores the underscored lowercase form. */
export const SCHEDULED_WASTE_STATUS_LABEL: Record<
  ScheduledWasteStatus,
  string
> = {
  received: "Received",
  scheduled: "Scheduled",
  disposed: "Disposed",
};

export const SCHEDULED_WASTE_UNITS = [
  "kg",
  "tonne",
  "litre",
  "drum",
  "unit",
] as const;

/** The printed form has room for two rows of three photographs. */
export const MAX_WASTE_PHOTOS = 6;

export interface ScheduledWastePhoto {
  id: number;
  wasteId: number;
  fileName: string;
  originalName: string;
  mimeType: string | null;
  fileSize: number | null;
  createdAt: string;
}

export interface ScheduledWaste {
  id: number;
  disposalDate: string;
  applicantName: string;
  description: string;
  amount: string | null;
  amountUnit: string | null;
  receivingPic: string | null;
  status: ScheduledWasteStatus;
  remark: string | null;
  refNo: string | null;
  /** Snapshot taken when the record was signed — not a live join onto users. */
  signedByUserId: number | null;
  signedByName: string | null;
  signedByPosition: string | null;
  signedAt: string | null;
  createdAt: string;
  updatedAt: string;
  photos: ScheduledWastePhoto[];
}

export type NewScheduledWaste = {
  disposalDate: string;
  applicantName: string;
  description: string;
  status: ScheduledWasteStatus;
  amount?: string | null;
  amountUnit?: string | null;
  receivingPic?: string | null;
  remark?: string | null;
};

class ScheduledWasteApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers:
      init?.body instanceof FormData
        ? undefined
        : { "content-type": "application/json" },
    ...init,
  });
  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new ScheduledWasteApiError(
      res.status,
      body?.error || `Request failed (${res.status})`,
    );
  }
  return body as T;
}

export const listScheduledWaste = () =>
  request<ScheduledWaste[]>("/api/hse/scheduled-waste");

export const createScheduledWaste = (input: NewScheduledWaste) =>
  request<ScheduledWaste>("/api/hse/scheduled-waste", {
    method: "POST",
    body: JSON.stringify(input),
  });

export const updateScheduledWaste = (
  id: number,
  input: Partial<NewScheduledWaste>,
) =>
  request<ScheduledWaste>(`/api/hse/scheduled-waste/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

export const deleteScheduledWaste = (id: number) =>
  request<{ ok: boolean }>(`/api/hse/scheduled-waste/${id}`, {
    method: "DELETE",
  });

/* ── Signature assignment ─────────────────────────────────────────────── */

/** Sign as the current user. The server snapshots the name and position. */
export const signScheduledWaste = (id: number) =>
  request<ScheduledWaste>(`/api/hse/scheduled-waste/${id}/sign`, {
    method: "POST",
  });

/** Withdraw a signature — your own, or any if you are an HSE super admin. */
export const unsignScheduledWaste = (id: number) =>
  request<ScheduledWaste>(`/api/hse/scheduled-waste/${id}/sign`, {
    method: "DELETE",
  });

/**
 * The signature image of whoever signed. Served from the shared signature
 * store rather than copied onto the record, so re-uploading a better scan
 * updates every document it appears on.
 */
export const signatureImageUrl = (userId: number) =>
  `/api/signatures/user/${userId}/file`;

/* ── Photographs ──────────────────────────────────────────────────────── */

export function uploadScheduledWastePhotos(id: number, files: File[]) {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  return request<ScheduledWastePhoto[]>(
    `/api/hse/scheduled-waste/${id}/photos`,
    { method: "POST", body: form },
  );
}

export const deleteScheduledWastePhoto = (id: number) =>
  request<{ ok: boolean }>(`/api/hse/scheduled-waste/photos/${id}`, {
    method: "DELETE",
  });

export const scheduledWastePhotoUrl = (id: number) =>
  `/api/hse/scheduled-waste/photos/${id}/file`;

/* ── Reference number ─────────────────────────────────────────────────── */

/**
 * The controlled-document reference, e.g. LENOG-ISO-HSE-F09-2608_012.
 *
 * Derived from the record id, exactly as the toolbox meeting's is: unique and
 * fixed for the life of the record with no extra column, no allocation race
 * between two people creating records at once, and no way for it to change
 * after a form has been printed and signed. A stored value always wins, so the
 * derived format is only the default.
 */
export const scheduledWasteRefNo = (w: {
  id: number;
  disposalDate?: string | null;
  refNo?: string | null;
}) =>
  w.refNo?.trim() ||
  hseFormRefNo(HSE_FORM_CODES.scheduledWaste, w.disposalDate, w.id);

/** Server-side this sits behind requireHseSuperAdmin. */
export function updateScheduledWasteRefNo(id: number, refNo: string) {
  return request<ScheduledWaste>(`/api/hse/scheduled-waste/${id}/ref-no`, {
    method: "PATCH",
    body: JSON.stringify({ refNo }),
  });
}

/** "500.00 kg", or a dash when no quantity was recorded. */
export function formatAmount(w: {
  amount: string | null;
  amountUnit: string | null;
}): string {
  if (w.amount == null || w.amount === "") return "—";
  const n = Number(w.amount);
  const figure = Number.isFinite(n) ? n.toLocaleString("en-MY") : w.amount;
  return w.amountUnit ? `${figure} ${w.amountUnit}` : figure;
}
