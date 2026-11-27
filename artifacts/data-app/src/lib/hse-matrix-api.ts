export * from "@workspace/db/hse-matrix";
import type { HseMatrixData, MatrixEntity } from "@workspace/db/hse-matrix";
export type MatrixKind = "categories" | "positions" | "training-types";
async function request<T>(suffix = "", init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/hse/training/matrix${suffix}`, {
    credentials: "include",
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const data = await r.json().catch(() => null);
  if (!r.ok)
    throw new Error(data?.error || `Matrix request failed (${r.status})`);
  return data;
}
export const matrixApi = {
  get: () => request<HseMatrixData>(),
  save: (kind: MatrixKind, data: unknown, existing?: MatrixEntity) =>
    request(existing ? `/${kind}/${existing.id}` : `/${kind}`, {
      method: existing ? "PATCH" : "POST",
      body: JSON.stringify(
        existing ? { version: existing.version, data } : data,
      ),
    }),
  archive: (kind: MatrixKind, record: MatrixEntity, confirmation: string) =>
    request(`/${kind}/${record.id}/archive`, {
      method: "POST",
      body: JSON.stringify({ version: record.version, confirmation }),
    }),
  requirement: (
    positionId: string,
    trainingTypeId: string,
    required: boolean,
  ) =>
    request("/requirements", {
      method: "PUT",
      body: JSON.stringify({
        positionId,
        trainingTypeId,
        required,
        expectedRequired: !required,
      }),
    }),
  export: async () => {
    const r = await fetch("/api/hse/training/matrix/export.xlsx", {
      credentials: "include",
    });
    if (!r.ok) {
      const data = await r.json().catch(() => null);
      throw new Error(data?.error || "Excel export failed");
    }
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = "LENOG-HSE-Matrix.xlsx";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
