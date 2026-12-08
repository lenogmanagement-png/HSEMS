import { Router, type IRouter } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { effectivePimsExpiry, malaysiaToday } from "../lib/pims-validity";
import { requireOperationOrSuperAdmin } from "../middlewares/auth";
import { buildIncidentRiskScorer } from "../lib/incidentRisk";

const router: IRouter = Router();

router.use("/hse/dashboard", requireOperationOrSuperAdmin);

const rowsOf = (r: any) => (r.rows ?? r) as any[];

/**
 * Incident categories, in the order the safety pyramid reads.
 *
 * `incident_register.incident_type` is free text — it predates this dashboard
 * and nothing has ever constrained it — so each category carries the spellings
 * seen in practice and matching is case-insensitive. Anything unmatched lands
 * in `other` rather than being dropped: a miscategorised incident is a data
 * problem to fix, but a silently discarded one is a reporting lie.
 *
 * `recordable` marks the three that feed TRCF (fatality is counted separately
 * as it dominates every other measure).
 */
const INCIDENT_CATEGORIES: {
  key: string;
  label: string;
  /** Substring spellings — matched anywhere in the free-text type. */
  match: string[];
  /**
   * Spellings that must match the whole field. Short codes only: "LOC" as a
   * substring hits "location", which would sweep half the register into
   * Loss of Containment.
   */
  exact?: string[];
  recordable?: boolean;
}[] = [
  { key: "fatality", label: "Fatality", match: ["fatality", "fatal"] },
  { key: "lti", label: "Lost Time Injury", match: ["lti", "lost time injury", "lost time"], recordable: true },
  { key: "mtc", label: "Medical Treatment Case", match: ["mtc", "medical treatment"], recordable: true },
  { key: "fac", label: "First Aid Case", match: ["fac", "first aid"], recordable: true },
  { key: "nearMiss", label: "Near Miss", match: ["near miss", "nearmiss", "nm"] },
  { key: "fire", label: "Fire / Explosion", match: ["fire", "explosion"] },
  { key: "spill", label: "Spill / Release", match: ["spill", "release", "leak"] },
  { key: "assetDamage", label: "Asset Damage", match: ["asset", "property damage", "equipment damage"] },
  { key: "zeto", label: "ZeTo Rule Breach", match: ["zeto", "zero tolerance"] },
  { key: "nonConformance", label: "Non-Conformance", match: ["non-conformance", "nonconformance", "nc"] },
  { key: "occupational", label: "Occupational Illness", match: ["occupational", "illness", "disease"] },
  { key: "infringement", label: "Infringement", match: ["infringement", "violation", "security breach"] },
  // Added for the Safety Index table on the dashboard's summary page. Until
  // an incident is actually typed one of these spellings it lands in
  // "other" exactly as before — nothing is re-labelled retrospectively.
  {
    key: "rwc",
    label: "Restricted Workday Case",
    match: ["restricted work", "restricted duty"],
    exact: ["rwc"],
    // Deliberately NOT marked recordable. By the industry definition a
    // restricted workday case is one, but TRCF here has always meant
    // LTI + MTC + FAC (see the note above), and quietly widening a KPI that
    // gets reported to the client is not this change's business. Flip it
    // only as a decision someone has actually taken.
  },
  {
    key: "lopc",
    label: "Loss of Primary Containment",
    match: ["loss of primary containment", "primary containment"],
    exact: ["lopc"],
  },
  {
    key: "loc",
    label: "Loss of Containment",
    match: ["loss of containment"],
    exact: ["loc"],
  },
];

function categorise(incidentType: string | null): string {
  const t = (incidentType ?? "").trim().toLowerCase();
  if (!t) return "other";
  for (const c of INCIDENT_CATEGORIES) {
    if (c.exact?.some((m) => t === m)) return c.key;
    if (c.match.some((m) => t === m || t.includes(m))) return c.key;
  }
  return "other";
}


/**
 * Every figure the HSE MS dashboard shows, derived from live tables.
 *
 * The source report hardcoded all of it — manhours, incident counts, audit
 * closure and UAUC totals were literal arrays, per year and location. Deriving
 * it means one record edit moves every chart that depends on it, and no two
 * charts can disagree.
 *
 * Filters: `year`, `locationId`, `projectId` — each accepting several
 * comma-separated values. Location is the dimension the
 * whole report is organised around, so it is honoured everywhere a table
 * carries it. Where a table has no project link the project filter cannot
 * apply; the response says so rather than quietly ignoring it.
 */
router.get("/hse/dashboard", async (req, res): Promise<void> => {
  /**
   * Each filter accepts several values — "2024,2025", or a repeated query
   * parameter — and an empty list means the filter is off, exactly as a
   * missing parameter used to. One value behaves precisely as it did before.
   *
   * Everything is coerced to a positive integer and anything else is dropped,
   * which is what makes it safe to build the `IN (…)` list below by hand: by
   * the time a value reaches the SQL it cannot be anything but a number.
   */
  const asIds = (v: unknown): number[] => {
    const parts = Array.isArray(v)
      ? v.flatMap((x) => String(x).split(","))
      : typeof v === "string"
        ? v.split(",")
        : [];
    const out = new Set<number>();
    for (const part of parts) {
      const n = Number(part.trim());
      if (Number.isInteger(n) && n > 0) out.add(n);
    }
    return [...out];
  };
  const years = asIds(req.query["year"]);
  const locationIds = asIds(req.query["locationId"]);
  const projectIds = asIds(req.query["projectId"]);
  const hasFilter =
    years.length > 0 || locationIds.length > 0 || projectIds.length > 0;

  /** `IN (…)` over the validated integers above. */
  const inList = (ids: number[]) => sql.raw(`(${ids.join(",")})`);

  /** Year predicate against a table's own `year` column. */
  const yrCol = (alias: string) =>
    years.length === 0
      ? sql``
      : sql` AND ${sql.raw(alias)}.year IN ${inList(years)}`;

  /** Location predicate for a table that carries `location_id`. */
  const loc = (alias: string) =>
    locationIds.length === 0
      ? sql``
      : sql` AND ${sql.raw(alias)}.location_id IN ${inList(locationIds)}`;

  /** Year predicate against a date column. */
  const yr = (alias: string, column: string) =>
    years.length === 0
      ? sql``
      : sql` AND EXTRACT(YEAR FROM ${sql.raw(alias)}.${sql.raw(column)}) IN ${inList(years)}`;

  // Split out of the query below because the two stacked breakdowns that
  // follow have to bucket by exactly the same site, and a second transcription
  // of this COALESCE is a second thing to keep in step.
  const manhourSite = sql`COALESCE(
    NULLIF(TRIM(lp.name), ''),
    NULLIF(TRIM(lc.name), ''),
    NULLIF(TRIM(pp.location), ''),
    NULLIF(TRIM(pc.location), ''),
    NULLIF(TRIM(c.plant), ''),
    'Unassigned'
  )`;
  const manhourSiteJoins = sql`
    LEFT JOIN safe_manhours_projects pp ON pp.id = m.project_id
    LEFT JOIN safe_manhours_projects pc ON pc.contract_id = m.contract_id
    LEFT JOIN hse_locations lp ON lp.id = pp.location_id
    LEFT JOIN hse_locations lc ON lc.id = pc.location_id
    LEFT JOIN contracts c ON c.id = m.contract_id`;

  /**
   * Every query below is independent of the others: each reads only the
   * filters and the SQL fragments above, never another query's result. So all
   * of them start here at once and the page waits for the slowest one, not the
   * sum of 42 round trips one after another. The pool queues any beyond its
   * connection limit.
   *
   * `start` marks each promise handled straight away so a failure in one that
   * has not been awaited yet cannot crash the process as an unhandled
   * rejection; awaiting it below still throws into the error handler exactly as
   * the sequential version did.
   */
  const start = (query: ReturnType<typeof sql>) => {
    // db.execute() is lazy: it runs when first awaited, and again on every
    // later await. Promise.resolve runs it exactly once, now.
    const pending = Promise.resolve(db.execute(query));
    pending.catch(() => {});
    return pending;
  };
  const queries = {
    manhourTotals: start(
      sql`
        SELECT COALESCE(SUM(m.manhours), 0)::numeric AS total,
               count(*)::int                         AS entries
        FROM safe_manhours m
        WHERE true
          ${yrCol("m")}
          ${loc("m")}
      `,
    ),
    manhoursByMonth: start(
      sql`
        SELECT m.year, m.month,
               COALESCE(SUM(m.manhours), 0)::numeric AS manhours
        FROM safe_manhours m
        WHERE true
          ${yrCol("m")}
          ${loc("m")}
        GROUP BY m.year, m.month
        ORDER BY m.year, m.month
      `,
    ),
    manhoursByLocation: start(
      sql`
        SELECT ${manhourSite} AS name,
               COALESCE(SUM(m.manhours), 0)::numeric AS manhours
        FROM safe_manhours m
        ${manhourSiteJoins}
        WHERE true
          ${yrCol("m")}
          ${loc("m")}
        GROUP BY 1 ORDER BY manhours DESC
      `,
    ),
    manhoursByMonthLocation: start(
      sql`
        SELECT m.year, m.month,
               ${manhourSite} AS location,
               COALESCE(SUM(m.manhours), 0)::numeric AS manhours
        FROM safe_manhours m
        ${manhourSiteJoins}
        WHERE true
          ${yrCol("m")}
          ${loc("m")}
        GROUP BY 1, 2, 3
        ORDER BY 1, 2
      `,
    ),
    manhoursByLocationWorkforce: start(
      sql`
        SELECT ${manhourSite} AS name,
               m.workforce_type AS workforce,
               COALESCE(SUM(m.manhours), 0)::numeric AS manhours
        FROM safe_manhours m
        ${manhourSiteJoins}
        WHERE true
          ${yrCol("m")}
          ${loc("m")}
        GROUP BY 1, 2
        ORDER BY 1, 2
      `,
    ),
    activeSites: start(
      sql`
        SELECT COUNT(DISTINCT p.location_id)::int AS n
        FROM safe_manhours_projects p
        LEFT JOIN contracts c ON c.id = p.contract_id
        WHERE p.location_id IS NOT NULL
          AND p.hidden = false
          ${loc("p")}
          AND (
            (p.contract_id IS NOT NULL
              AND COALESCE(c.cancelled, false) = false
              AND (NULLIF(c.contract_end_date, '')::date IS NULL
                   OR NULLIF(c.contract_end_date, '')::date >= CURRENT_DATE))
            OR
            (p.contract_id IS NULL
              AND p.project_status NOT IN ('cancelled', 'completed')
              AND (NULLIF(p.contract_end_date, '')::date IS NULL
                   OR NULLIF(p.contract_end_date, '')::date >= CURRENT_DATE))
          )
      `,
    ),
    manhoursByWorkforce: start(
      sql`
        SELECT m.workforce_type AS name,
               COALESCE(SUM(m.manhours), 0)::numeric AS manhours
        FROM safe_manhours m
        WHERE true
          ${yrCol("m")}
          ${loc("m")}
        GROUP BY m.workforce_type ORDER BY manhours DESC
      `,
    ),
    manhoursByYear: start(
      sql`
        SELECT m.year, COALESCE(SUM(m.manhours), 0)::numeric AS manhours
        FROM safe_manhours m
        WHERE true ${loc("m")}
        GROUP BY m.year ORDER BY m.year
      `,
    ),
    incidentRows: start(
      sql`
        SELECT i.id, i.incident_type, i.severity, i.severity_score, i.status,
               i.incident_date, i.location_id,
               COALESCE(l.name, i.location, 'Unassigned') AS location_label,
               EXTRACT(YEAR FROM i.incident_date)::int    AS year,
               EXTRACT(MONTH FROM i.incident_date)::int   AS month
        FROM incident_register i
        LEFT JOIN hse_locations l ON l.id = i.location_id
        WHERE i.deleted_at IS NULL ${yr("i", "incident_date")} ${loc("i")}
      `,
    ),
    incidentsByYear: start(
      sql`
        SELECT EXTRACT(YEAR FROM i.incident_date)::int AS year, count(*)::int AS value
        FROM incident_register i
        WHERE i.deleted_at IS NULL AND i.incident_date IS NOT NULL ${loc("i")}
        GROUP BY 1 ORDER BY 1
      `,
    ),
    uaucByClassification: start(
      sql`
        SELECT COALESCE(NULLIF(TRIM(u.classification), ''), 'Unclassified') AS name,
               count(*)::int AS value
        FROM uauc_reports u
        WHERE true ${yr("u", "observation_date")} ${loc("u")}
        GROUP BY 1 ORDER BY value DESC
      `,
    ),
    uaucTotals: start(
      sql`
        SELECT count(*)::int                                                       AS total,
               count(*) FILTER (WHERE lower(COALESCE(u.status,'')) = 'closed')::int AS closed,
               -- stop_work is a real boolean column, not text like the status
               -- fields beside it.
               count(*) FILTER (WHERE u.stop_work IS TRUE)::int AS stop_work
        FROM uauc_reports u
        WHERE true ${yr("u", "observation_date")} ${loc("u")}
      `,
    ),
    uaucByLocation: start(
      sql`
        SELECT COALESCE(l.name, NULLIF(TRIM(u.location), ''), 'Unassigned') AS name,
               count(*)::int AS value
        FROM uauc_reports u
        LEFT JOIN hse_locations l ON l.id = u.location_id
        WHERE true ${yr("u", "observation_date")} ${loc("u")}
        GROUP BY 1 ORDER BY value DESC
      `,
    ),
    uaucTopGaps: start(
      sql`
        -- Folded to upper case before grouping: the picker's options are all
        -- upper case, but imported rows are not, and "General"/"GENERAL" are
        -- one gap counted twice if they are not folded together.
        SELECT UPPER(TRIM(u.gaps)) AS name, count(*)::int AS value
        FROM uauc_reports u
        WHERE NULLIF(TRIM(COALESCE(u.gaps, '')), '') IS NOT NULL
          ${yr("u", "observation_date")} ${loc("u")}
        GROUP BY 1
        ORDER BY value DESC, name ASC
        LIMIT 8
      `,
    ),
    uaucTopCaseSpecifics: start(
      sql`
        SELECT UPPER(TRIM(u.case_specific)) AS name, count(*)::int AS value
        FROM uauc_reports u
        WHERE NULLIF(TRIM(COALESCE(u.case_specific, '')), '') IS NOT NULL
          ${yr("u", "observation_date")} ${loc("u")}
        GROUP BY 1
        ORDER BY value DESC, name ASC
        LIMIT 8
      `,
    ),
    uaucByLocationSub: start(
      sql`
        SELECT COALESCE(l.name, NULLIF(TRIM(u.location), ''), 'Unassigned') AS name,
               NULLIF(TRIM(COALESCE(u.sub_location, '')), '')               AS sub,
               count(*)::int AS value
        FROM uauc_reports u
        LEFT JOIN hse_locations l ON l.id = u.location_id
        WHERE true ${yr("u", "observation_date")} ${loc("u")}
        GROUP BY 1, 2 ORDER BY value DESC
      `,
    ),
    uaucByMonth: start(
      sql`
        SELECT to_char(date_trunc('month', u.observation_date), 'Mon YY') AS month,
               date_trunc('month', u.observation_date)                    AS sort_key,
               count(*)::int AS value
        FROM uauc_reports u
        WHERE u.observation_date IS NOT NULL ${yr("u", "observation_date")} ${loc("u")}
        GROUP BY 1, 2 ORDER BY 2
      `,
    ),
    inspectionTotals: start(
      sql`
        SELECT count(*)::int                                                          AS total,
               count(*) FILTER (WHERE lower(COALESCE(s.result,'')) = 'pass')::int      AS passed,
               count(*) FILTER (WHERE lower(COALESCE(s.result,'')) = 'fail')::int      AS failed,
               count(*) FILTER (WHERE s.case_status = 'open')::int                     AS open_cases,
               count(*) FILTER (WHERE s.case_status = 'closed')::int                   AS closed_cases,
               count(*) FILTER (WHERE NULLIF(TRIM(COALESCE(s.finding,'')), '') IS NOT NULL)::int AS findings
        FROM inspection_schedule s
        WHERE true ${yr("s", "inspection_date")} ${loc("s")}
      `,
    ),
    inspectionsByType: start(
      sql`
        SELECT COALESCE(NULLIF(TRIM(s.type), ''), 'Unspecified') AS name, count(*)::int AS value
        FROM inspection_schedule s
        WHERE true ${yr("s", "inspection_date")} ${loc("s")}
        GROUP BY 1 ORDER BY value DESC
      `,
    ),
    inspectionsByLocationSub: start(
      sql`
        SELECT COALESCE(l.name, NULLIF(TRIM(s.location), ''), 'Unassigned') AS name,
               NULLIF(TRIM(COALESCE(s.sub_location, '')), '')               AS sub,
               count(*)::int AS value
        FROM inspection_schedule s
        LEFT JOIN hse_locations l ON l.id = s.location_id
        WHERE true ${yr("s", "inspection_date")} ${loc("s")}
        GROUP BY 1, 2 ORDER BY value DESC
      `,
    ),
    inspectionsByInspectionType: start(
      sql`
        SELECT COALESCE(NULLIF(TRIM(s.inspection_type), ''), 'Unspecified') AS name,
               count(*)::int AS value
        FROM inspection_schedule s
        WHERE true ${yr("s", "inspection_date")} ${loc("s")}
        GROUP BY 1 ORDER BY value DESC
      `,
    ),
    inspectionsByMonth: start(
      sql`
        SELECT to_char(date_trunc('month', s.inspection_date), 'Mon YY') AS month,
               date_trunc('month', s.inspection_date)                    AS sort_key,
               count(*)::int AS value,
               count(*) FILTER (WHERE lower(COALESCE(s.result,'')) = 'fail')::int AS failed
        FROM inspection_schedule s
        WHERE s.inspection_date IS NOT NULL ${yr("s", "inspection_date")} ${loc("s")}
        GROUP BY 1, 2 ORDER BY 2
      `,
    ),
    actionTotals: start(
      sql`
        SELECT count(*)::int                                             AS total,
               count(*) FILTER (WHERE o.status = 'open')::int             AS open,
               count(*) FILTER (
                 WHERE o.status = 'open'
                   AND (o.corrective_action_due_date < CURRENT_DATE
                     OR o.preventive_action_due_date < CURRENT_DATE)
               )::int                                                     AS overdue
        FROM open_action_items o
      `,
    ),
    auditClosureFlow: start(
      sql`
        WITH flow AS (
          SELECT date_trunc('month', i.inspection_date) AS m,
                 'casesOpened' AS series, count(*)::int AS value
          FROM inspection_schedule i
          WHERE i.case_status IS NOT NULL AND i.inspection_date IS NOT NULL
            ${yr("i", "inspection_date")} ${loc("i")}
          GROUP BY 1
          UNION ALL
          SELECT date_trunc('month', i.case_closed_at),
                 'casesClosed', count(*)::int
          FROM inspection_schedule i
          WHERE i.case_closed_at IS NOT NULL
            ${yr("i", "case_closed_at")} ${loc("i")}
          GROUP BY 1
          UNION ALL
          SELECT date_trunc('month', o.created_at),
                 'actionsOpened', count(*)::int
          FROM open_action_items o
          WHERE o.created_at IS NOT NULL ${yr("o", "created_at")}
          GROUP BY 1
          UNION ALL
          SELECT date_trunc('month', o.closed_at),
                 'actionsClosed', count(*)::int
          FROM open_action_items o
          WHERE o.closed_at IS NOT NULL ${yr("o", "closed_at")}
          GROUP BY 1
        )
        SELECT to_char(m, 'Mon YY') AS month, m AS sort_key, series, value
        FROM flow ORDER BY m
      `,
    ),
    bocTotals: start(
      sql`
        SELECT count(*)::int AS total,
               count(*) FILTER (WHERE lower(COALESCE(b.behaviour,'')) LIKE '%undesired%')::int AS undesired
        FROM boc_reports b
        WHERE true ${yr("b", "boc_date")} ${loc("b")}
      `,
    ),
    toolboxTotals: start(
      sql`
        SELECT count(*)::int AS total
        FROM hse_toolbox_meetings t
        WHERE true ${yr("t", "meeting_date")}
      `,
    ),
    entryTotals: start(
      sql`
        WITH v AS (
          SELECT ${effectivePimsExpiry} AS pims, ${malaysiaToday} AS today
          FROM hse_manpower
          WHERE archived_at IS NULL
        )
        SELECT count(*)::int                                                        AS total,
               count(*) FILTER (WHERE pims IS NULL)::int                            AS incomplete,
               count(*) FILTER (WHERE pims < today)::int                            AS expired,
               count(*) FILTER (WHERE pims >= today
                                  AND pims <= today + 30)::int                      AS expiring,
               count(*) FILTER (WHERE pims > today + 30)::int                       AS valid
        FROM v
      `,
    ),
    allIncidentDates: start(
      sql`
        SELECT i.incident_type, i.incident_date
        FROM incident_register i
        WHERE i.deleted_at IS NULL AND i.incident_date IS NOT NULL ${loc("i")}
      `,
    ),
    firstManhour: start(
      sql`
        SELECT MIN(make_date(m.year, m.month, 1)) AS started
        FROM safe_manhours m
        WHERE true ${loc("m")}
      `,
    ),
    cumulative: start(
      sql`
        SELECT COALESCE(SUM(m.manhours), 0)::numeric AS total,
               MIN(m.year)::int                      AS first_year
        FROM safe_manhours m
      `,
    ),
    uaucByQuarter: start(
      sql`
        SELECT to_char(date_trunc('quarter', u.observation_date), 'YYYY "Q"Q') AS quarter,
               date_trunc('quarter', u.observation_date)                       AS sort_key,
               COALESCE(NULLIF(TRIM(u.classification), ''), 'Unclassified')     AS name,
               count(*)::int AS value
        FROM uauc_reports u
        WHERE u.observation_date IS NOT NULL ${yr("u", "observation_date")} ${loc("u")}
        GROUP BY 1, 2, 3 ORDER BY 2
      `,
    ),
    uaucByMonthClass: start(
      sql`
        SELECT to_char(date_trunc('month', u.observation_date), 'Mon YY') AS month,
               date_trunc('month', u.observation_date)                    AS sort_key,
               COALESCE(NULLIF(TRIM(u.classification), ''), 'Unclassified') AS name,
               count(*)::int AS value
        FROM uauc_reports u
        WHERE u.observation_date IS NOT NULL ${yr("u", "observation_date")} ${loc("u")}
        GROUP BY 1, 2, 3 ORDER BY 2
      `,
    ),
    incidentsByMonth: start(
      sql`
        SELECT to_char(date_trunc('month', i.incident_date), 'Mon YY') AS month,
               date_trunc('month', i.incident_date)                    AS sort_key,
               count(*)::int AS value
        FROM incident_register i
        WHERE i.deleted_at IS NULL AND i.incident_date IS NOT NULL ${yr("i", "incident_date")} ${loc("i")}
        GROUP BY 1, 2 ORDER BY 2
      `,
    ),
    incidentsByYearMonth: start(
      sql`
        SELECT EXTRACT(YEAR FROM i.incident_date)::int  AS year,
               EXTRACT(MONTH FROM i.incident_date)::int AS month,
               count(*)::int AS value
        FROM incident_register i
        WHERE i.deleted_at IS NULL AND i.incident_date IS NOT NULL ${yr("i", "incident_date")} ${loc("i")}
        GROUP BY 1, 2 ORDER BY 1, 2
      `,
    ),
    incidentRegister: start(
      sql`
        SELECT i.id, i.reference_no, i.incident_type, i.severity, i.severity_score,
               i.status, i.incident_date, i.description, i.investigator,
               i.location_id,
               COALESCE(l.name, i.location, 'Unassigned') AS location_label
        FROM incident_register i
        LEFT JOIN hse_locations l ON l.id = i.location_id
        WHERE i.deleted_at IS NULL ${yr("i", "incident_date")} ${loc("i")}
        ORDER BY i.incident_date DESC NULLS LAST, i.id DESC
        LIMIT 100
      `,
    ),
    inspectionRegister: start(
      sql`
        SELECT s.id, s.inspection_date, s.type, s.work_activity, s.result,
               s.case_status, s.finding, s.inspected_by,
               COALESCE(l.name, NULLIF(TRIM(s.location), ''), 'Unassigned') AS location_label
        FROM inspection_schedule s
        LEFT JOIN hse_locations l ON l.id = s.location_id
        WHERE true ${yr("s", "inspection_date")} ${loc("s")}
        ORDER BY s.inspection_date DESC NULLS LAST, s.id DESC
        LIMIT 100
      `,
    ),
    toolboxByMonth: start(
      sql`
        SELECT to_char(date_trunc('month', t.meeting_date), 'Mon YY') AS month,
               date_trunc('month', t.meeting_date)                    AS sort_key,
               count(*)::int AS value
        FROM hse_toolbox_meetings t
        WHERE t.meeting_date IS NOT NULL ${yr("t", "meeting_date")}
        GROUP BY 1, 2 ORDER BY 2
      `,
    ),
    bocByMonth: start(
      sql`
        SELECT to_char(date_trunc('month', b.boc_date), 'Mon YY') AS month,
               date_trunc('month', b.boc_date)                    AS sort_key,
               count(*)::int AS value
        FROM boc_reports b
        WHERE b.boc_date IS NOT NULL ${yr("b", "boc_date")} ${loc("b")}
        GROUP BY 1, 2 ORDER BY 2
      `,
    ),
    riskMatrix: start(
      sql`
        SELECT likelihood, severity, count(*)::int AS count
        FROM hse_risk_register
        WHERE status = 'active' ${loc("hse_risk_register")}
        GROUP BY 1, 2
      `,
    ),
    riskByBand: start(
      sql`
        SELECT CASE
                 WHEN likelihood * severity >= 20 THEN 'Critical'
                 WHEN likelihood * severity >= 10 THEN 'High'
                 WHEN likelihood * severity >= 5  THEN 'Medium'
                 ELSE 'Low'
               END AS name,
               count(*)::int AS value
        FROM hse_risk_register
        WHERE status = 'active' ${loc("hse_risk_register")}
        GROUP BY 1
      `,
    ),
    ppeStock: start(
      sql`
        SELECT it.name, it.unit, it.min_stock, it.reorder_level,
               (COALESCE(rec.qty, 0) - COALESCE(iss.qty, 0) + COALESCE(adj.qty, 0))::int AS on_hand
        FROM hse_ppe_items it
        LEFT JOIN (
          SELECT r.item_id, SUM(r.quantity)::int AS qty FROM hse_ppe_receipts r
          WHERE true ${loc("r")}
          GROUP BY r.item_id
        ) rec ON rec.item_id = it.id
        LEFT JOIN (
          SELECT i.item_id, SUM(i.quantity)::int AS qty FROM hse_ppe_issuance i
          WHERE i.delegated_from_id IS NULL ${loc("i")}
          GROUP BY i.item_id
        ) iss ON iss.item_id = it.id
        LEFT JOIN (
          SELECT a.item_id, SUM(a.difference)::int AS qty FROM hse_ppe_adjustments a
          WHERE true ${loc("a")}
          GROUP BY a.item_id
        ) adj ON adj.item_id = it.id
        WHERE it.active = 1
        ORDER BY it.sort_order, it.name
      `,
    ),
    ppeByMonth: start(
      sql`
        WITH issued AS (
          SELECT date_trunc('month', i.issued_date) AS sort_key,
                 SUM(i.quantity)::int               AS issued
          FROM hse_ppe_issuance i
          WHERE i.issued_date IS NOT NULL ${yr("i", "issued_date")} ${loc("i")}
          GROUP BY 1
        ),
        received AS (
          SELECT date_trunc('month', r.received_date) AS sort_key,
                 SUM(r.quantity)::int                 AS received,
                 SUM(COALESCE(r.total_cost, r.quantity * COALESCE(it.unit_cost, 0)))::numeric AS spend
          FROM hse_ppe_receipts r
          LEFT JOIN hse_ppe_items it ON it.id = r.item_id
          WHERE r.received_date IS NOT NULL ${yr("r", "received_date")} ${loc("r")}
          GROUP BY 1
        )
        SELECT to_char(COALESCE(issued.sort_key, received.sort_key), 'Mon YY') AS month,
               COALESCE(issued.sort_key, received.sort_key)                    AS sort_key,
               COALESCE(issued.issued, 0)                                      AS issued,
               COALESCE(received.received, 0)                                  AS received,
               COALESCE(received.spend, 0)                                     AS spend
        FROM issued
        FULL OUTER JOIN received ON received.sort_key = issued.sort_key
        ORDER BY 2
      `,
    ),
  };

  // ── Safe manhours ────────────────────────────────────────────────────
  const [manhourTotals] = rowsOf(await queries.manhourTotals);

  const manhoursByMonth = rowsOf(await queries.manhoursByMonth);

  /**
   * Manhours per site.
   *
   * The site comes off the annotation row on `safe_manhours_projects` — the
   * row that hangs off either an external project (`m.project_id`) or a
   * Contract Management contract (`m.contract_id`, unique on that table so
   * this join cannot multiply the sum). In preference order: the Location
   * Site from the register, then the free-text State beside it, then the
   * contract's own Plant, which is the fallback the grid itself shows.
   *
   * It deliberately does NOT read `safe_manhours.location_id`. That column
   * is an additive link nothing has ever written to — no route sets it and
   * the grid does not send it — so joining on it put every row in one
   * "Unassigned" bucket and reported exactly one active site however many
   * had been keyed in. The register link that replaced it lives one level
   * up, on the project/contract, not on each month's figure.
   */

  const manhoursByLocation = rowsOf(await queries.manhoursByLocation);

  /**
   * The same two totals again, each split one level further, so the dashboard
   * can stack them: months by site, and sites by workforce type.
   *
   * Returned long rather than pivoted into a column per series. Which sites
   * and which workforce types exist depends entirely on the filters, so a
   * fixed set of columns cannot be declared here, and the chart has to walk
   * the rows to discover its own series either way.
   */
  const manhoursByMonthLocation = rowsOf(await queries.manhoursByMonthLocation);

  const manhoursByLocationWorkforce = rowsOf(await queries.manhoursByLocationWorkforce);

  /**
   * Active sites: distinct locations from the HSE Location Register across
   * every contract and project that is still running.
   *
   * Counted from the attachment, not from manhours — a site is active
   * because work is live there, whether or not this month's hours have been
   * keyed in yet. DISTINCT is the whole point: one site carrying five live
   * contracts is one site.
   *
   * "Still running" is the same test the Safe Manhours grid applies to its
   * own rows. A contract row follows Contract Management — not cancelled,
   * and its end date not passed. A register project follows its own status
   * and end date. Hidden rows are off HSE's list entirely, so they count for
   * nothing. Dates are text columns, hence the NULLIF/cast: an empty string
   * is "no end date", not a date of zero.
   */
  const [activeSites] = rowsOf(await queries.activeSites);
  const activeLocations = Number(activeSites?.n ?? 0);

  const manhoursByWorkforce = rowsOf(await queries.manhoursByWorkforce);

  const manhoursByYear = rowsOf(await queries.manhoursByYear);

  // ── Incidents ────────────────────────────────────────────────────────
  const incidentRows = rowsOf(await queries.incidentRows);

  const byCategory: Record<string, number> = { other: 0 };
  for (const c of INCIDENT_CATEGORIES) byCategory[c.key] = 0;
  for (const r of incidentRows) byCategory[categorise(r.incident_type)]++;

  const recordableKeys = INCIDENT_CATEGORIES.filter((c) => c.recordable).map((c) => c.key);
  const recordable = recordableKeys.reduce((s, k) => s + (byCategory[k] ?? 0), 0);
  const totalManhours = Number(manhourTotals?.total ?? 0);

  /**
   * TRCF — total recordable case frequency, per 200,000 manhours.
   *
   * Null rather than 0 when there are no manhours to divide by: an empty
   * system reporting "0.00 TRCF" reads as a perfect safety record, which is
   * exactly the wrong conclusion to invite.
   */
  const trcf =
    totalManhours > 0
      ? Math.round((recordable / totalManhours) * 200000 * 100) / 100
      : null;

  /**
   * The two other frequency rates the Safety Index table reports, on the
   * bases the industry states them: LTIF per 1,000,000 manhours and FAR per
   * 100,000,000 (IOGP), against TRCF's per 200,000 above. The table prints
   * the basis next to each so the three can never be read as comparable
   * numbers. Null rather than 0 with no manhours, same reasoning as TRCF.
   */
  const rate = (cases: number, per: number) =>
    totalManhours > 0
      ? Math.round((cases / totalManhours) * per * 100) / 100
      : null;
  const ltif = rate(byCategory.lti ?? 0, 1_000_000);
  const far = rate(byCategory.fatality ?? 0, 100_000_000);

  const incidentsByLocation = Object.entries(
    incidentRows.reduce((acc: Record<string, number>, r: any) => {
      acc[r.location_label] = (acc[r.location_label] ?? 0) + 1;
      return acc;
    }, {}),
  ).map(([name, value]) => ({ name, value }));

  /**
   * The same counts split by calendar month as well as by location — one line
   * per site on the incident timeline.
   *
   * Derived from `incidentRows` rather than from its own query: those rows are
   * already in scope and already carry the resolved location label, so the
   * timeline and the location totals above can never disagree about which site
   * an incident belongs to. Undated rows are dropped, since there is no month
   * to place them in.
   */
  const incidentMonthLocationCells = new Map<
    string,
    { year: number; month: number; location: string; value: number }
  >();
  for (const r of incidentRows as any[]) {
    if (r.year == null || r.month == null) continue;
    const key = `${r.year}-${r.month}-${r.location_label}`;
    const cell = incidentMonthLocationCells.get(key) ?? {
      year: Number(r.year),
      month: Number(r.month),
      location: r.location_label as string,
      value: 0,
    };
    cell.value++;
    incidentMonthLocationCells.set(key, cell);
  }
  const incidentsByMonthLocation = [...incidentMonthLocationCells.values()].sort(
    (a, b) => a.year - b.year || a.month - b.month,
  );

  const incidentsByYear = rowsOf(await queries.incidentsByYear);

  const openIncidents = incidentRows.filter(
    (r: any) => (r.status ?? "").toLowerCase() !== "closed",
  ).length;

  // ── UAUC ─────────────────────────────────────────────────────────────
  const uaucByClassification = rowsOf(await queries.uaucByClassification);

  const [uaucTotals] = rowsOf(await queries.uaucTotals);

  const uaucByLocation = rowsOf(await queries.uaucByLocation);

  /**
   * The controls found missing most often. `gaps` is the specific control
   * (TAG, SPILL KIT, WAH TRAINING, …), free text by design — see the column
   * comment on uauc_reports.
   *
   * Capped at eight in SQL rather than on the page: the tail of a free-text
   * column is long and almost entirely ones, and shipping it across only to
   * drop it is wasted. The share each one represents is computed against
   * `uaucTotals.total` — every observation in scope, including those with no
   * gap recorded — so "covers 20% of observations" means what it says.
   */
  const uaucTopGaps = rowsOf(await queries.uaucTopGaps);

  /**
   * The work categories the observations sit in (Scaffolding, Working at
   * Height, Permit to Work, …), ranked and capped the same way as the gaps
   * above and read against the same denominator.
   */
  const uaucTopCaseSpecifics = rowsOf(await queries.uaucTopCaseSpecifics);

  /**
   * The same observations one level deeper: registered site, then the spot
   * within it. `sub_location` is free text and usually empty — most reports
   * name only the site — so a null is a real answer here, not missing data,
   * and the page shows it as its own share of the site rather than dropping it.
   */
  const uaucByLocationSub = rowsOf(await queries.uaucByLocationSub);

  const uaucByMonth = rowsOf(await queries.uaucByMonth);

  // ── Audit and inspection ─────────────────────────────────────────────
  const [inspectionTotals] = rowsOf(await queries.inspectionTotals);

  const inspectionsByType = rowsOf(await queries.inspectionsByType);

  /**
   * Inspections by registered site, then by the spot within it — the same
   * shape the UAUC location treemap reads, so the two cards can share a
   * component. `sub_location` is free text and often empty; a null is a real
   * answer, not missing data.
   */
  const inspectionsByLocationSub = rowsOf(await queries.inspectionsByLocationSub);

  /**
   * What was inspected — PPE Inspection, Site Inspection, Toolbox Talk. A
   * different axis from `type` above, which says whether the visit was an
   * audit or a routine round.
   */
  const inspectionsByInspectionType = rowsOf(await queries.inspectionsByInspectionType);

  const inspectionsByMonth = rowsOf(await queries.inspectionsByMonth);

  // ── Open action items, BOC, toolbox (leading indicators) ─────────────
  const [actionTotals] = rowsOf(await queries.actionTotals);

  /**
   * Raised against settled, month by month, for the two things that carry a
   * case: a failed inspection and an action item.
   *
   * Four series from one query rather than four round trips, tagged by name
   * and pivoted on the page. Each is dated by its own event — an inspection
   * case by the inspection, its closure by `case_closed_at` — so a case
   * raised in July and closed in September appears in both months rather
   * than only the one, which is the whole point of plotting them together.
   *
   * Action items carry no location, so the location filter cannot narrow
   * them; the same is already true of the action totals beside this.
   */
  const auditClosureFlow = rowsOf(await queries.auditClosureFlow);

  const [bocTotals] = rowsOf(await queries.bocTotals);

  /**
   * Toolbox meetings come from `hse_toolbox_meetings` — the table the Toolbox
   * module actually writes (see routes/hseToolbox.ts). The similarly-named
   * `toolbox_meetings` is a superseded first cut that no route reads or
   * writes any more; pointed at it, this count was always zero however many
   * briefings had been recorded.
   *
   * No location filter: the table records the site as free text, with no
   * link into the Location Register, so there is nothing to match `loc()`
   * against.
   */
  const [toolboxTotals] = rowsOf(await queries.toolboxTotals);

  // ── Plant entry validity ─────────────────────────────────────────────
  // Match the register’s effective PIMS date and 30-day readiness window.
  const [entryTotals] = rowsOf(await queries.entryTotals);

  // ── Safe days ────────────────────────────────────────────────────────
  /**
   * Days since the last recordable case (FAC / MTC / LTI, plus fatality).
   *
   * Deliberately ignores the year filter: "days since" is a to-date measure,
   * and counting it inside a past year would produce a number that only ever
   * grows stale. Location is still honoured, because a site's clean run is a
   * real thing to report.
   *
   * With no recordable case on record the counter falls back to the first
   * manhour ever logged, and `basis` says which of the two produced it — the
   * page must be able to caption it honestly rather than implying an incident
   * happened that day.
   */
  const allIncidentDates = rowsOf(await queries.allIncidentDates);
  const recordableSet = new Set([...recordableKeys, "fatality"]);
  const lastRecordable = allIncidentDates
    .filter((r: any) => recordableSet.has(categorise(r.incident_type)))
    .map((r: any) => new Date(r.incident_date))
    .sort((a: Date, b: Date) => b.getTime() - a.getTime())[0];

  const [firstManhour] = rowsOf(await queries.firstManhour);

  const dayCount = (from: Date | null | undefined) =>
    from == null
      ? null
      : Math.max(0, Math.floor((Date.now() - from.getTime()) / 86400000));

  const safeSince = lastRecordable ?? (firstManhour?.started ? new Date(firstManhour.started) : null);
  const safety = {
    safeDays: dayCount(safeSince),
    since: safeSince ? safeSince.toISOString().slice(0, 10) : null,
    basis: lastRecordable ? "last-recordable" : safeSince ? "first-record" : null,
  };

  // ── Cumulative manhours ──────────────────────────────────────────────
  /**
   * Company total, unfiltered by year or location — the source report's
   * "Total Safe Hours" headline, which is cumulative by definition and would
   * be meaningless if a filter could shrink it.
   */
  const [cumulative] = rowsOf(await queries.cumulative);

  // ── UAUC by quarter ──────────────────────────────────────────────────
  const uaucByQuarter = rowsOf(await queries.uaucByQuarter);

  /**
   * The same split as `uaucByQuarter`, a month at a time — the observation
   * trend is read monthly. Kept as its own query rather than derived from the
   * quarterly rows, which cannot be un-summed back into months.
   */
  const uaucByMonthClass = rowsOf(await queries.uaucByMonthClass);

  // ── Incidents by month ───────────────────────────────────────────────
  const incidentsByMonth = rowsOf(await queries.incidentsByMonth);

  /**
   * The same incidents keyed by calendar month rather than by a month label,
   * so the overview can draw one line per year against a shared Jan–Dec axis.
   *
   * Separate from `incidentsByMonth` rather than replacing it: that series is
   * a single continuous timeline ("Jan 25", "Feb 25", …) and is what the
   * incident tab's trend and its composed chart are built on. This one is the
   * same counts pivoted for year-on-year comparison, which needs the year and
   * the month apart. Both honour the year filter, so picking a year leaves
   * one line — the comparison is what the default "all years" is for.
   */
  const incidentsByYearMonth = rowsOf(await queries.incidentsByYearMonth);

  /**
   * The register itself, most recent first. The source report showed the rows
   * beneath the charts, and reading a count without being able to see what it
   * counted is what makes a safety dashboard untrustworthy. Capped so one
   * busy site cannot make the response unbounded.
   */
  const incidentRegister = rowsOf(await queries.incidentRegister);

  /**
   * The incident risk matrix: severity as entered (1-5) against occurrence
   * banded from exposure (1-5), counted per cell.
   *
   * `likelihood` is the occurrence score — the name the shared RiskMatrix
   * component and the HIRARC register use for the same axis, so one component
   * can draw both. Cases whose month has no manhours recorded cannot be placed
   * on the occurrence axis at all; they are counted in `riskUnscored` rather
   * than dropped quietly or parked in a corner cell they did not earn.
   */
  const scoreIncident = await buildIncidentRiskScorer();
  const asScorable = (r: any) => ({
    incidentDate: r.incident_date,
    locationId: r.location_id ?? null,
    severityScore: r.severity_score ?? null,
    severity: r.severity,
  });

  const matrixCells = new Map<
    string,
    { likelihood: number; severity: number; count: number }
  >();
  let incidentRiskUnscored = 0;
  for (const row of incidentRows) {
    const scored = scoreIncident(asScorable(row));
    if (scored.occurrenceScore == null) {
      incidentRiskUnscored++;
      continue;
    }
    const k = `${scored.occurrenceScore}-${scored.severityScore}`;
    const cell =
      matrixCells.get(k) ??
      { likelihood: scored.occurrenceScore, severity: scored.severityScore, count: 0 };
    cell.count++;
    matrixCells.set(k, cell);
  }
  const incidentRiskMatrix = [...matrixCells.values()];

  /** The register rows with the same three derived numbers the matrix is built on. */
  const incidentRegisterScored = incidentRegister.map((r: any) => {
    const scored = scoreIncident(asScorable(r));
    return {
      ...r,
      severity_score: scored.severityScore,
      occurrence_score: scored.occurrenceScore,
      occurrence_rate: scored.occurrenceRate,
      risk_score: scored.riskScore,
    };
  });

  const inspectionRegister = rowsOf(await queries.inspectionRegister);

  // ── Toolbox and BOC by month (leading-indicator trend) ────────────────
  const toolboxByMonth = rowsOf(await queries.toolboxByMonth);

  const bocByMonth = rowsOf(await queries.bocByMonth);

  // ── Risk register ────────────────────────────────────────────────────
  /** Occupied cells of the 5×5 matrix, for the grid the report leads with. */
  const riskMatrix = rowsOf(await queries.riskMatrix);

  const riskByBand = rowsOf(await queries.riskByBand);

  // ── PPE ──────────────────────────────────────────────────────────────
  const ppeStock = rowsOf(await queries.ppeStock);

  /**
   * PPE movement by month: issued out against received in, plus what the
   * receipts cost. Spend comes from the receipt's own `total_cost` where it
   * was recorded and falls back to the catalogue unit cost × quantity — the
   * schema keeps both because the paid price and the list price diverge.
   *
   * There is no forecast here. The source report projected three months
   * forward from a hardcoded burn rate; nothing in these tables supports that
   * without inventing a trend, so the panel is left out rather than faked.
   */
  const ppeByMonth = rowsOf(await queries.ppeByMonth);

  // ── Health score ─────────────────────────────────────────────────────
  /**
   * Six criteria, mirroring the source report's weighting (20/20/15/15/15/15).
   *
   * Reported as null when there is nothing to score against — no manhours and
   * no records at all. A system with no data scoring 100 "Excellent" because
   * nothing bad has been recorded is the single most misleading thing this
   * dashboard could say.
   */
  const auditClosure =
    inspectionTotals?.total > 0
      ? Math.round((inspectionTotals.closed_cases / inspectionTotals.total) * 100)
      : null;

  const anyData =
    totalManhours > 0 || incidentRows.length > 0 || (inspectionTotals?.total ?? 0) > 0;

  let healthScore: number | null = null;
  let healthLabel: string | null = null;
  if (anyData) {
    let hs = 0;
    if (byCategory.fatality === 0) hs += 20;
    if (byCategory.lti === 0) hs += 20;
    if (trcf === 0) hs += 15;
    if (auditClosure != null && auditClosure >= 70) hs += 15;
    if (byCategory.zeto === 0) hs += 15;
    if (byCategory.fire === 0 && byCategory.spill === 0) hs += 15;
    healthScore = hs;
    healthLabel = hs >= 90 ? "Excellent" : hs >= 75 ? "Good" : hs >= 60 ? "Fair" : "Critical";
  }

  res.json({
    filters: {
      // Lists now, since each filter takes several values. Kept under the
      // same names so an existing reader sees the same keys.
      year: years,
      locationId: locationIds,
      projectId: projectIds,
      active: hasFilter,
      /**
       * No HSE table carries a project link yet, so the project filter cannot
       * narrow anything. Said out loud rather than silently ignored.
       */
      unfiltered:
        projectIds.length > 0
          ? ["Project filter — no HSE record carries a project link yet"]
          : [],
    },
    headline: {
      manhours: totalManhours,
      manhourEntries: manhourTotals?.entries ?? 0,
      recordableCases: recordable,
      trcf,
      totalIncidents: incidentRows.length,
      openIncidents,
      uauc: uaucTotals?.total ?? 0,
      inspections: inspectionTotals?.total ?? 0,
      auditClosure,
      healthScore,
      healthLabel,
      /** Company-wide and never narrowed by a filter — see the query. */
      cumulativeManhours: Number(cumulative?.total ?? 0),
      cumulativeSince: cumulative?.first_year ?? null,
      activeLocations,
    },
    safety,
    manhours: {
      byMonth: manhoursByMonth,
      byMonthLocation: manhoursByMonthLocation,
      byLocation: manhoursByLocation,
      byLocationWorkforce: manhoursByLocationWorkforce,
      byWorkforce: manhoursByWorkforce,
      byYear: manhoursByYear,
    },
    incidents: {
      categories: INCIDENT_CATEGORIES.map((c) => ({
        key: c.key,
        label: c.label,
        value: byCategory[c.key] ?? 0,
        recordable: !!c.recordable,
      })).concat([
        { key: "other", label: "Uncategorised", value: byCategory.other, recordable: false },
      ]),
      byLocation: incidentsByLocation,
      byMonthLocation: incidentsByMonthLocation,
      /** Severity × occurrence cells, and the cases exposure cannot place. */
      riskMatrix: incidentRiskMatrix,
      riskUnscored: incidentRiskUnscored,
      /**
       * The summary page's Safety Index box: exposure and the three
       * frequency rates, together so they can't disagree with each other.
       * Per-category case counts are `categories` above.
       */
      safetyIndex: { manhours: totalManhours, trcf, ltif, far },
      byYear: incidentsByYear,
      byMonth: incidentsByMonth,
      byYearMonth: incidentsByYearMonth,
      register: incidentRegisterScored,
    },
    uauc: {
      byClassification: uaucByClassification,
      byLocation: uaucByLocation,
      byLocationSub: uaucByLocationSub,
      byMonth: uaucByMonth,
      byQuarter: uaucByQuarter,
      byMonthClass: uaucByMonthClass,
      topGaps: uaucTopGaps,
      topCaseSpecifics: uaucTopCaseSpecifics,
      totals: uaucTotals,
    },
    audit: {
      totals: inspectionTotals,
      byType: inspectionsByType,
      byInspectionType: inspectionsByInspectionType,
      byLocationSub: inspectionsByLocationSub,
      byMonth: inspectionsByMonth,
      closureFlow: auditClosureFlow,
      register: inspectionRegister,
    },
    actions: actionTotals,
    boc: { ...bocTotals, byMonth: bocByMonth },
    toolbox: { ...toolboxTotals, byMonth: toolboxByMonth },
    entry: entryTotals,
    risk: { byBand: riskByBand, matrix: riskMatrix },
    ppe: {
      byMonth: ppeByMonth,
      stock: ppeStock.map((r: any) => ({
        ...r,
        status:
          r.on_hand <= r.min_stock
            ? "critical"
            : r.on_hand <= r.reorder_level
              ? "reorder"
              : "ok",
      })),
    },
    kpi: {
      /**
       * Leading indicators are the proactive activity — things done to prevent
       * harm. Lagging are the outcomes. Kept as two explicit lists so the page
       * cannot quietly present one as the other.
       */
      leading: [
        { name: "UAUC observations", value: uaucTotals?.total ?? 0 },
        { name: "Inspections", value: inspectionTotals?.total ?? 0 },
        { name: "Toolbox meetings", value: toolboxTotals?.total ?? 0 },
        { name: "BOC observations", value: bocTotals?.total ?? 0 },
      ],
      lagging: [
        { name: "Recordable cases", value: recordable },
        { name: "Lost time injuries", value: byCategory.lti },
        { name: "Near misses", value: byCategory.nearMiss },
        { name: "Open action items", value: actionTotals?.open ?? 0 },
      ],
    },
  });
});

export default router;
