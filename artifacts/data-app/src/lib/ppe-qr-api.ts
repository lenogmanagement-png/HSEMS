export async function ppeQrRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: path.startsWith("/public/") ? "omit" : "include",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(
      "PPE API is unreachable. Check the backend server and development API proxy.",
    );
  }
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error(
      `PPE API returned HTTP ${response.status} without JSON. Check backend startup and the Preview API proxy.`,
    );
  let data: T & { error?: string };
  try {
    data = (await response.json()) as T & { error?: string };
  } catch {
    throw new Error(
      "PPE API returned invalid JSON. Check the backend response.",
    );
  }
  if (!response.ok)
    throw new Error(
      data.error || `PPE collection failed (HTTP ${response.status}).`,
    );
  return data;
}

export interface CollectionMeta {
  title: string;
  collectionDate: string;
  challenge: string;
  contracts: { key: string; label: string }[];
  items: { key: string; name: string; unit: string; available: number }[];
}
export interface QrConfig {
  configurationIssues?: string[];
  exists: boolean;
  active: boolean;
  url: string | null;
  verifiedAt: string | null;
}
export interface QrRequest {
  id: string;
  reference: string;
  worker_name: string;
  contract_label: string;
  status: "pending" | "issued" | "rejected" | "cancelled";
  created_at: string;
  confirmed_at: string | null;
  confirmed_by_name: string | null;
  manpower_id: number | null;
  manpower_database_id: number | null;
  decision_reason: string | null;
  lines: { name: string; unit: string; quantity: number }[];
}
export interface QrRequestDetail {
  reference: string;
  identification: string;
  phone: string;
  events: {
    action: string;
    actor_name: string | null;
    detail: string | null;
    created_at: string;
  }[];
}
