import assert from "node:assert/strict";
import { test } from "node:test";
const { readinessStatus, nextCertificateSort, sortCertificates, READINESS_CARDS } = await import(
  new URL("../../../data-app/src/lib/manpower-register.ts", import.meta.url).href
);

test("PIMS buckets partition calendar boundaries across leap days and years", () => {
  for (const today of ["2026-12-04", "2028-02-28", "2026-12-31"]) {
    for (const [days, expected] of [[-5000, "expired"], [-1, "expired"], [0, "expiring_30"], [30, "expiring_30"], [31, "expiring_60"], [60, "expiring_60"], [61, "expiring_90"], [90, "expiring_90"], [91, "valid"]] as const) {
      const expiry = new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
      assert.equal(readinessStatus(expiry, today), expected, `${today} + ${days}`);
    }
    assert.equal(readinessStatus(null, today), "incomplete");
  }
  assert.deepEqual(READINESS_CARDS.map((c: { key: string }) => c.key), ["valid", "expiring_30", "expiring_60", "expiring_90", "expired", "incomplete"]);
});

test("date sorting cycles, switches columns, keeps missing last and preserves rows/default order", () => {
  const rows = [
    { id: 1, date: "2099-01-01", other: "2020-01-01" },
    { id: 2, date: null, other: "2030-01-01" },
    { id: 3, date: "2020-01-01", other: null },
    { id: 4, date: "2099-01-01", other: "2040-01-01" },
  ];
  const original = structuredClone(rows);
  const asc = nextCertificateSort(null, "date");
  assert.deepEqual(sortCertificates(rows, asc).map((r: { id: number }) => r.id), [3, 1, 4, 2]);
  const desc = nextCertificateSort(asc, "date");
  assert.deepEqual(sortCertificates(rows, desc).map((r: { id: number }) => r.id), [1, 4, 3, 2]);
  assert.equal(nextCertificateSort(desc, "date"), null);
  assert.equal(sortCertificates(rows, null), rows);
  assert.deepEqual(nextCertificateSort(desc, "other"), { key: "other", direction: "ascending" });
  assert.deepEqual(rows, original);
  for (const row of sortCertificates(rows, desc)) assert.equal(row, rows.find(r => r.id === row.id));
});
