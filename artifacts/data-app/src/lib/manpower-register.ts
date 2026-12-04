/** Dashboard buckets use PIMS validity only; certificate warning rules stay separate. */
export type ReadinessStatus = "valid" | "expiring_30" | "expiring_60" | "expiring_90" | "expired" | "incomplete";

export const READINESS_CARDS = [
  { key: "valid", label: "Valid", sub: "Beyond 90 days", accent: "green" },
  { key: "expiring_30", label: "Expiring in 30 days", sub: "Today through 30 days", accent: "orange" },
  { key: "expiring_60", label: "Expiring in 60 days", sub: "31–60 days", accent: "amber" },
  { key: "expiring_90", label: "Expiring in 90 days", sub: "61–90 days", accent: "yellow" },
  { key: "expired", label: "Expired", sub: "Immediate renewal", accent: "red" },
  { key: "incomplete", label: "Incomplete", sub: "No PIMS expiry date", accent: "neutral" },
] as const;

export function readinessStatus(expiry: string | null, today: string): ReadinessStatus {
  if (!expiry) return "incomplete";
  const days = (Date.parse(expiry) - Date.parse(today)) / 86400000;
  if (!Number.isFinite(days)) return "incomplete";
  if (days < 0) return "expired";
  if (days <= 30) return "expiring_30";
  if (days <= 60) return "expiring_60";
  if (days <= 90) return "expiring_90";
  return "valid";
}

export type CertificateSort<K extends string> = { key: K; direction: "ascending" | "descending" } | null;

export function nextCertificateSort<K extends string>(current: CertificateSort<K>, key: K): CertificateSort<K> {
  if (current?.key !== key) return { key, direction: "ascending" };
  return current.direction === "ascending" ? { key, direction: "descending" } : null;
}

/** Stable ties retain default ordering. Never mutate records or detach their dates. */
export function sortCertificates<K extends string, T extends Record<K, string | null>>(records: T[], sort: CertificateSort<K>): T[] {
  if (!sort) return records;
  const timestamp = (date: string | null) => date ? Date.parse(date) : NaN;
  return records.slice().sort((a, b) => {
    const left = timestamp(a[sort.key]);
    const right = timestamp(b[sort.key]);
    if (!Number.isFinite(left)) return Number.isFinite(right) ? 1 : 0;
    if (!Number.isFinite(right)) return -1;
    return sort.direction === "ascending" ? left - right : right - left;
  });
}
