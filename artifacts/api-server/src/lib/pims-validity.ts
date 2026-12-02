import { sql } from "drizzle-orm";
import { hseManpowerTable as manpower, type HseManpower } from "@workspace/db";

export function withPimsValidity(row: HseManpower) {
  const dates = [row.ogspValidity, row.cidbValidity, row.medicalValidity,
    row.eVettingValidity, row.safetyBriefingValidity];
  const legacyExpiry = dates.every((date): date is string => date !== null)
    ? dates.sort()[0] : null;
  return { ...row, pimsValidity: row.pimsExpiryDate ?? legacyExpiry };
}

export const effectivePimsExpiry = sql<Date | null>`
  COALESCE(${manpower.pimsExpiryDate}, CASE
    WHEN num_nonnulls(${manpower.ogspValidity}, ${manpower.cidbValidity},
      ${manpower.medicalValidity}, ${manpower.eVettingValidity}, ${manpower.safetyBriefingValidity}) = 5
    THEN LEAST(${manpower.ogspValidity}, ${manpower.cidbValidity},
      ${manpower.medicalValidity}, ${manpower.eVettingValidity}, ${manpower.safetyBriefingValidity})
  END)
`;

export const malaysiaToday = sql`(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kuala_Lumpur')::date`;
