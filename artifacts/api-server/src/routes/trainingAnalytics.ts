import { Router } from "express";
import { and, eq, gte, lt, isNull } from "drizzle-orm";
import {
  db,
  hseTrainingSessionsTable as sessions,
  hseTrainingAttendanceTable as attendance,
} from "@workspace/db";
import {
  analyticsFiltersSchema,
  buildTrainingAnalytics,
} from "@workspace/db/hse-training-analytics";
import { requireAuth, requireOperationOrSuperAdmin } from "../middlewares/auth";
import { trainingExcel, trainingPdf } from "../lib/training-analytics-report";

const router = Router();
router.use(
  "/hse/training/analytics",
  requireAuth,
  requireOperationOrSuperAdmin,
  (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  },
);
router.get(
  ["/hse/training/analytics", "/hse/training/analytics/export/:format"],
  async (req, res) => {
    const parsed = analyticsFiltersSchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: "Select a valid year, month, category, project and status.",
      });
      return;
    }
    const format = req.params.format;
    if (format && !["xlsx", "pdf"].includes(String(format))) {
      res.status(400).json({ error: "Unsupported report format" });
      return;
    }
    // Existing HSE read/export policy allows approved HSE readers to export management data.
    // No names, identifications, manpower IDs, registration tokens or audit payloads leave this route.
    const filters = parsed.data;
    const data = await db.transaction(
      async (tx) => {
        const yearCondition = and(
          isNull(sessions.archivedAt),
          gte(sessions.trainingDate, `${filters.year}-01-01`),
          lt(sessions.trainingDate, `${filters.year + 1}-01-01`),
        );
        const allSessions = await tx
          .select({
            id: sessions.id,
            referenceNo: sessions.referenceNo,
            title: sessions.title,
            category: sessions.category,
            trainingDate: sessions.trainingDate,
            startTime: sessions.startTime,
            endTime: sessions.endTime,
            projectDepartment: sessions.projectDepartment,
            status: sessions.status,
            plannedParticipants: sessions.plannedParticipants,
            archivedAt: sessions.archivedAt,
          })
          .from(sessions)
          .where(yearCondition);
        const projects = await tx
          .selectDistinct({ name: sessions.projectDepartment })
          .from(sessions)
          .where(isNull(sessions.archivedAt));
        const allAttendance = await tx
          .select({
            id: attendance.id,
            sessionId: attendance.sessionId,
            identification: attendance.identification,
            status: attendance.status,
            source: attendance.source,
            updatedAt: attendance.updatedAt,
          })
          .from(attendance)
          .innerJoin(sessions, eq(attendance.sessionId, sessions.id))
          .where(yearCondition);
        return {
          ...buildTrainingAnalytics(allSessions, allAttendance, filters),
          projects: projects.map((p) => p.name).sort(),
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    if (!format) {
      res.json(data);
      return;
    }
    const filename = `LENOG-training-${filters.year}${filters.month ? `-${filters.month}` : ""}.${format}`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    if (format === "xlsx") {
      res
        .type(
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        .send(trainingExcel(data));
    } else {
      res.type("application/pdf").send(Buffer.from(await trainingPdf(data)));
    }
  },
);
export default router;
