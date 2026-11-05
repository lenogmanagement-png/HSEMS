import { z } from "zod/v4";

export const releaseLetterStatuses = ["Draft", "Pending Approval", "Approved", "Issued", "Voided"] as const;
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Use a valid calendar date");
export const releaseLetterInput = z.object({
  runningNumber: z.string().trim().max(120).regex(/^$|^[A-Z0-9][A-Z0-9/_-]*$/, "Use uppercase letters, numbers, slashes, hyphens or underscores for the reference").default(""),
  approverRecordId: z.number().int().positive().nullable().optional(),
  approverId: z.number().int().positive().nullable().optional(),
  approverName: z.string().trim().max(200).default(""),
  approverPosition: z.string().trim().max(150).default(""),
  letterDate: calendarDate,
  effectiveDate: calendarDate,
  // Inclusive calendar days. This is explicit in the editor; it is never
  // inferred from Letter Date or from a worker's certificate validity.
  effectivePeriodDays: z.number().int().min(1).max(3650),
  manpower: z.array(z.object({
    sourceId: z.number().int().positive().nullable().default(null),
    fullName: z.string().trim().min(1).max(200),
    icNumber: z.string().trim().min(1).max(40),
    position: z.string().trim().min(1).max(150),
  }).strict()).min(1).max(250),
}).strict().superRefine((value, context) => {
  const ids = new Set<string>();
  value.manpower.forEach((person, index) => {
    const ic = person.icNumber.replace(/[\s-]/g, "").toUpperCase();
    if (ids.has(ic)) context.addIssue({ code: "custom", path: ["manpower", index, "icNumber"], message: "This person is already included" });
    ids.add(ic);
  });
});
export type ReleaseLetterInput = z.infer<typeof releaseLetterInput>;
export type ReleaseLetterDocument = ReleaseLetterInput & { validityExpiry: string; template: 1 | 2; approvalSignatureConfigured?: boolean; approvalSignature?: { filename: string; sha256: string; imageBase64: string; width: number; height: number } };

export function releaseDocument(input: unknown): ReleaseLetterDocument {
  const value = releaseLetterInput.parse(input);
  const expiry = new Date(`${value.effectiveDate}T00:00:00Z`);
  expiry.setUTCDate(expiry.getUTCDate() + value.effectivePeriodDays - 1);
  if (expiry.getUTCFullYear() > 9999) throw new Error("Validity expiry is outside the supported date range");
  return { ...value, validityExpiry: expiry.toISOString().slice(0, 10), template: value.manpower.length === 1 ? 1 : 2 };
}

export function maskIc(value: string): string {
  if (value.length <= 4) return "••••";
  return "•".repeat(Math.max(4, value.length - 4)) + value.slice(-4);
}

export function redactedDocument(document: ReleaseLetterDocument): ReleaseLetterDocument {
  const { approvalSignature: _privateSignature, ...publicDocument } = document;
  return { ...publicDocument, manpower: document.manpower.map(person => ({ ...person, icNumber: maskIc(person.icNumber) })) };
}
