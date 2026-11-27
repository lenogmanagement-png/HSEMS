import { z } from "zod/v4";
export const matrixName = z.string().trim().min(1).max(160);
export const matrixCategoryInput = z.object({ name: matrixName }).strict();
export const matrixPositionInput = z
  .object({ name: matrixName, categoryId: z.uuid() })
  .strict();
export const matrixTrainingInput = z
  .object({
    name: matrixName,
    category: z.string().trim().max(160).default(""),
    frequencyUnit: z.enum(["no_expiry", "months", "years"]).nullable(),
    frequencyValue: z.number().positive().max(1000000).finite().nullable(),
    remarks: z.string().trim().max(4000).default(""),
  })
  .strict()
  .refine(
    (v) =>
      v.frequencyUnit === "months" || v.frequencyUnit === "years"
        ? v.frequencyValue !== null
        : v.frequencyValue === null,
    "Enter a positive frequency for months or years; leave the value empty otherwise.",
  );
export type MatrixEntity = { id: string; name: string; version: number };
export type MatrixPosition = MatrixEntity & { categoryId: string };
export type MatrixTraining = MatrixEntity & z.infer<typeof matrixTrainingInput>;
export type HseMatrixData = {
  canManage: boolean;
  categories: MatrixEntity[];
  positions: MatrixPosition[];
  trainingTypes: MatrixTraining[];
  requirements: { positionId: string; trainingTypeId: string }[];
};
export function matrixFrequency(
  t: Pick<MatrixTraining, "frequencyUnit" | "frequencyValue">,
) {
  if (t.frequencyUnit === null) return "Not set";
  if (t.frequencyUnit === "no_expiry") return "No Expiry";
  return `${t.frequencyValue} ${t.frequencyUnit === "months" ? (t.frequencyValue === 1 ? "Month" : "Months") : t.frequencyValue === 1 ? "Year" : "Years"}`;
}
