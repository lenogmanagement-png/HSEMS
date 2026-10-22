/** Stable keys for the six F28 questions asking whether replacement is needed. */
export const PPE_REPLACEMENT_ITEM_KEYS = [
  "head.9", "eye_face.8", "foot.9", "hands.4", "body.6", "other.15",
] as const;
export const PPE_EVALUATION_VERSION = 2;
const replacementKeys: ReadonlySet<string> = new Set(PPE_REPLACEMENT_ITEM_KEYS);

export function preferredPpeAnswer(itemKey: string): "yes" | "no" {
  return replacementKeys.has(itemKey) ? "no" : "yes";
}

/** Missing/null metadata is deliberately legacy, never inferred from a date. */
export function isPpeNonCompliant(itemKey: string, answer: string, version?: number | null): boolean {
  if (answer === "na") return false;
  const preferred = version === PPE_EVALUATION_VERSION ? preferredPpeAnswer(itemKey) : "yes";
  return answer === (preferred === "yes" ? "no" : "yes");
}

export function summarizePpeInspection(manpower: readonly {
  items: readonly { itemKey: string; compliance: string }[];
}[]) {
  const totalItems = manpower.reduce((total, person) => total + person.items.length, 0);
  const nonCompliant = manpower.reduce((total, person) => total + person.items.filter(
    item => isPpeNonCompliant(item.itemKey, item.compliance, PPE_EVALUATION_VERSION),
  ).length, 0);
  return {
    nonCompliant,
    finding: nonCompliant === 0
      ? `No non-compliance. ${totalItems} items checked across ${manpower.length} personnel.`
      : `${nonCompliant} non-compliance${nonCompliant === 1 ? "" : "s"} out of ${totalItems} items checked across ${manpower.length} personnel.`,
    result: nonCompliant === 0 ? "pass" as const : "fail" as const,
    caseStatus: nonCompliant === 0 ? null : "open" as const,
  };
}
