import { sql } from "drizzle-orm";
import { db, severityScoreOf } from "@workspace/db";

/**
 * Incident occurrence scoring — the other axis of the incident risk matrix.
 *
 * Severity is entered by the investigator (1-5). Occurrence is not asked for
 * anywhere: it is computed from exposure, as the number of cases recorded in
 * the month the incident happened against the safe manhours recorded for that
 * same month, expressed per 100,000 manhours and then banded 1-5. Two cases in
 * a month of 20,000 manhours is a far more frequent event than two in a month
 * of 200,000, and only the rate says so.
 *
 * Shared by the register (a column per row) and the dashboard (the matrix) so
 * the two can never disagree. Nothing here is stored — the score moves when the
 * manhours for its month are corrected, which is the point, and a stored copy
 * would quietly keep the old answer.
 */

/** Both drivers in this repo are reached the same way — see routes/hseDashboard.ts. */
const rowsOf = (r: any) => (r.rows ?? r) as any[];

/** Cases per this many manhours — the basis printed next to every rate. */
export const OCCURRENCE_PER = 100_000;

/**
 * Rate bands, in cases per 100,000 manhours, upper bound exclusive.
 *
 * There is no single industry table for a monthly rate at this grain, so these
 * are calibrated against what this register actually carries: a site month runs
 * roughly 18,000-50,000 manhours, which makes one case in a month land between
 * 2 and 5.5. Band 3 therefore means "about one case this month", band 5 means
 * several. Change the thresholds here and both the register column and the
 * dashboard matrix move together.
 */
export const OCCURRENCE_BANDS = [
  { score: 1, below: 1, label: "Rare" },
  { score: 2, below: 3, label: "Unlikely" },
  { score: 3, below: 6, label: "Possible" },
  { score: 4, below: 10, label: "Likely" },
  { score: 5, below: Infinity, label: "Almost certain" },
] as const;

export function occurrenceScoreOf(rate: number): number {
  for (const band of OCCURRENCE_BANDS) if (rate < band.below) return band.score;
  return 5;
}

/** What the scorer adds to an incident row. All four move together or are all null. */
export interface IncidentRisk {
  /** Cases per 100,000 manhours in the incident's month, rounded to 2dp. */
  occurrenceRate: number | null;
  /** That rate banded 1-5 — the matrix's x axis. */
  occurrenceScore: number | null;
  /** The denominator, so a surprising score can be traced to its exposure. */
  occurrenceManhours: number | null;
  /** The numerator: cases recorded in the same month and scope. */
  occurrenceCases: number | null;
  /** Severity read through `severityScoreOf` — scored, or the band's midpoint. */
  severityScore: number;
  /** severity × occurrence, the HIRARC product. Null when occurrence is. */
  riskScore: number | null;
}

type ScorableRow = {
  incidentDate: string | Date | null;
  locationId?: number | null;
  severityScore?: number | null;
  severity?: string | null;
};

const monthOf = (value: string | Date): { year: number; month: number } => {
  // `date` columns come back as "YYYY-MM-DD" strings; parse the text rather
  // than constructing a Date, which would apply a timezone to a plain date and
  // can move the 1st of a month into the previous one.
  if (typeof value === "string") {
    return { year: Number(value.slice(0, 4)), month: Number(value.slice(5, 7)) };
  }
  return { year: value.getFullYear(), month: value.getMonth() + 1 };
};

const key = (year: number, month: number, locationId: number | null) =>
  `${year}-${month}-${locationId ?? ""}`;

/**
 * Load the exposure context once, then score any number of rows against it.
 *
 * The numerator counts every incident in the register for that month and scope,
 * not only the rows handed to the scorer: occurrence is a property of the month
 * a case happened in, so filtering the dashboard to one site or year must not
 * change the score a given incident carries.
 *
 * Manhours are matched at the incident's own site when both the incident and
 * the manhour entries name one. Where either does not — this register's older
 * rows and every manhour entry to date carry no location — the whole month's
 * company-wide exposure is used instead, which is the only honest denominator
 * available. An incident in a month with no manhours recorded at all scores
 * null rather than 5: unknown exposure is not the same as extreme frequency.
 */
export async function buildIncidentRiskScorer(): Promise<
  <T extends ScorableRow>(row: T) => T & IncidentRisk
> {
  const [incidentRows, manhourRows] = await Promise.all([
    db.execute(sql`
      SELECT EXTRACT(YEAR FROM i.incident_date)::int  AS year,
             EXTRACT(MONTH FROM i.incident_date)::int AS month,
             i.location_id                            AS location_id,
             count(*)::int                            AS cases
      FROM incident_register i
      WHERE i.deleted_at IS NULL AND i.incident_date IS NOT NULL
      GROUP BY 1, 2, 3
    `),
    db.execute(sql`
      SELECT m.year::int        AS year,
             m.month::int       AS month,
             m.location_id      AS location_id,
             SUM(m.manhours)::float8 AS manhours
      FROM safe_manhours m
      GROUP BY 1, 2, 3
    `),
  ]);

  const casesAt = new Map<string, number>();
  const casesInMonth = new Map<string, number>();
  for (const r of rowsOf(incidentRows)) {
    const k = key(r.year, r.month, r.location_id ?? null);
    casesAt.set(k, (casesAt.get(k) ?? 0) + r.cases);
    const mk = key(r.year, r.month, null);
    casesInMonth.set(mk, (casesInMonth.get(mk) ?? 0) + r.cases);
  }

  const manhoursAt = new Map<string, number>();
  const manhoursInMonth = new Map<string, number>();
  for (const r of rowsOf(manhourRows)) {
    const hours = Number(r.manhours) || 0;
    const k = key(r.year, r.month, r.location_id ?? null);
    manhoursAt.set(k, (manhoursAt.get(k) ?? 0) + hours);
    const mk = key(r.year, r.month, null);
    manhoursInMonth.set(mk, (manhoursInMonth.get(mk) ?? 0) + hours);
  }

  return <T extends ScorableRow>(row: T): T & IncidentRisk => {
    const severity = severityScoreOf(row);
    const blank: IncidentRisk = {
      occurrenceRate: null,
      occurrenceScore: null,
      occurrenceManhours: null,
      occurrenceCases: null,
      severityScore: severity,
      riskScore: null,
    };
    if (!row.incidentDate) return { ...row, ...blank };

    const { year, month } = monthOf(row.incidentDate);
    if (!Number.isFinite(year) || !Number.isFinite(month)) {
      return { ...row, ...blank };
    }

    const sited = row.locationId ?? null;
    const atSite = sited == null ? 0 : manhoursAt.get(key(year, month, sited)) ?? 0;
    const manhours =
      atSite > 0 ? atSite : manhoursInMonth.get(key(year, month, null)) ?? 0;
    const cases =
      atSite > 0
        ? casesAt.get(key(year, month, sited)) ?? 0
        : casesInMonth.get(key(year, month, null)) ?? 0;

    if (manhours <= 0 || cases <= 0) return { ...row, ...blank };

    const rate = (cases / manhours) * OCCURRENCE_PER;
    const occurrenceScore = occurrenceScoreOf(rate);
    return {
      ...row,
      occurrenceRate: Math.round(rate * 100) / 100,
      occurrenceScore,
      occurrenceManhours: Math.round(manhours),
      occurrenceCases: cases,
      severityScore: severity,
      riskScore: severity * occurrenceScore,
    };
  };
}
