/**
 * Name → id resolution for spreadsheet imports.
 *
 * Copied from ODOS's lib/hrms-import-columns.ts (only `makeLookup` and what it
 * needs), so Safe Manhours' import doesn't pull in HRMS client code.
 */

const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

export type Lookup = (
  value: string | null | undefined,
  opts?: { required?: boolean },
) => number | null;

export function makeLookup<T extends { id: number }>(
  rows: T[] | undefined,
  aliasesOf: (row: T) => (string | null | undefined)[],
  what: string,
): Lookup {
  const byAlias = new Map<string, number[]>();
  for (const row of rows ?? []) {
    for (const alias of aliasesOf(row)) {
      const key = alias == null ? "" : norm(String(alias));
      if (!key) continue;
      const ids = byAlias.get(key);
      if (ids) {
        if (!ids.includes(row.id)) ids.push(row.id);
      } else {
        byAlias.set(key, [row.id]);
      }
    }
  }
  return (value, opts) => {
    const raw = (value ?? "").toString().trim();
    if (!raw) {
      if (opts?.required) throw new Error(`${what} is required`);
      return null;
    }
    if (rows == null) {
      throw new Error(
        `The ${what.toLowerCase()} list has not loaded, so "${raw}" cannot be matched. Close this dialog, let the page finish loading, and try again.`,
      );
    }
    const ids = byAlias.get(norm(raw));
    if (!ids || ids.length === 0) {
      throw new Error(`No ${what.toLowerCase()} matches "${raw}"`);
    }
    if (ids.length > 1) {
      throw new Error(
        `"${raw}" matches ${ids.length} different ${what.toLowerCase()} records — use the code instead so there is only one answer`,
      );
    }
    return ids[0];
  };
}
