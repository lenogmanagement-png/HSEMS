import { Router } from "express";
import { sql, isNull } from "drizzle-orm";
import { db, hseTrainingSessionsTable as sessions } from "@workspace/db";
import {
  buildTrainingPerformance,
  trainingPerformanceFiltersSchema,
  type PerformanceSession,
  type SessionAttendanceTotal,
  performanceConductedDate,
} from "@workspace/db/hse-training-performance";
import { requireAuth, requireOperationOrSuperAdmin } from "../middlewares/auth";

const router = Router();
router.get(
  "/hse/training/dashboard-summary",
  requireAuth,
  requireOperationOrSuperAdmin,
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const parsed = trainingPerformanceFiltersSchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error:
          "Select a valid training year, month, category and project/department.",
      });
      return;
    }
    const filters = parsed.data;
    const start = `${filters.year}-01-01`,
      end = `${filters.year + 1}-01-01`;
    const result = await db.transaction(
      async (tx) => {
        // Indexed audit lookup preserves the first saved planning date without rewriting a session.
        // A status/audit timestamp is not an actual delivery date; current trainingDate is the explicit fallback.
        const { rows: records } = await tx.execute<PerformanceSession>(sql`
      SELECT s.id, s.reference_no AS "referenceNo", s.title, s.category,
        s.training_date::text AS "trainingDate", s.start_time AS "startTime", s.end_time AS "endTime",
        s.project_department AS "projectDepartment", s.status, s.planned_participants AS "plannedParticipants",
        s.archived_at AS "archivedAt", s.training_type AS "trainingType", s.venue,
        history.original_date AS "originalScheduledDate"
      FROM hse_training_sessions s
      LEFT JOIN LATERAL (
        SELECT a.after->>'trainingDate' AS original_date FROM hse_training_audit a
        WHERE a.session_id=s.id AND a.action='CREATE'
        ORDER BY a.created_at,a.id LIMIT 1
      ) history ON true
      WHERE s.archived_at IS NULL AND s.status<>'Cancelled'
        ${filters.project === undefined ? sql`` : sql`AND s.project_department=${filters.project}`}
        ${filters.category === undefined ? sql`` : sql`AND s.category=${filters.category}`}
        AND ((s.training_date>=${start}::date AND s.training_date<${end}::date)
          OR left(history.original_date,4)=${String(filters.year)})
    `);
        const completedIds = records
          .filter(
            (s) =>
              s.status === "Completed" &&
              Number(performanceConductedDate(s).slice(0, 4)) ===
                filters.year &&
              (!filters.month ||
                Number(performanceConductedDate(s).slice(5, 7)) ===
                  filters.month),
          )
          .map((s) => s.id);
        let attendance: SessionAttendanceTotal[] = [];
        if (completedIds.length) {
          // Only session-level counts enter application memory. Identity and status resolution stay in SQL.
          // Latest row wins before Present filtering, including legacy QR/manual normalization collisions.
          const result = await tx.execute<SessionAttendanceTotal>(sql`
        SELECT latest.session_id AS "sessionId", count(*) FILTER (WHERE latest.status='Present')::int AS confirmed
        FROM (
          SELECT DISTINCT ON (a.session_id,coalesce(nullif(regexp_replace(upper(trim(a.identification)),'[[:space:]-]','','g'),''),a.id::text))
            a.session_id,a.status
          FROM hse_training_attendance a
          WHERE a.session_id IN (${sql.join(
            completedIds.map((id) => sql`${id}::uuid`),
            sql`,`,
          )})
          ORDER BY a.session_id,coalesce(nullif(regexp_replace(upper(trim(a.identification)),'[[:space:]-]','','g'),''),a.id::text),a.updated_at DESC,a.id DESC
        ) latest GROUP BY latest.session_id
      `);
          attendance = result.rows;
        }
        const projects = await tx
          .selectDistinct({ name: sessions.projectDepartment })
          .from(sessions)
          .where(isNull(sessions.archivedAt));
        return {
          ...buildTrainingPerformance(records, attendance, filters),
          projects: projects.map((p) => p.name).sort(),
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    res.json(result);
  },
);
export default router;
