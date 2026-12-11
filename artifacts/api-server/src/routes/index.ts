import hseMatrixRouter from "./hseMatrix";
import { publicPpeQrRouter, ppeQrRouter } from "./ppeQr";
import trainingPerformanceRouter from "./trainingPerformance";
import trainingAnalyticsRouter from "./trainingAnalytics";
import { publicTrainingAttendanceRouter, trainingAttendanceRouter } from "./trainingAttendance";
import hseTrainingRouter from "./hseTraining";
import tutorialRouter from "./tutorial";
import { Router, type IRouter } from "express";
import authRouter from "./auth";
import ssoAuthRouter from "./ssoAuth";
import devAuthRouter from "./devAuth";
import {
  publicRouter as lenogIntegrationPublicRouter,
  adminRouter as lenogIntegrationAdminRouter,
} from "./lenogIntegration";
import toolboxAttendanceRouter from "./toolboxAttendance";
import adminUsersRouter from "./adminUsers";
import subDepartmentsRouter from "./subDepartments";
import contractsRouter from "./contracts";
import hseManpowerRouter from "./hseManpower";
import hseManpowerDatabaseRouter from "./hseManpowerDatabase";
import hseReleaseLettersRouter from "./hseReleaseLetters";
import uaucRouter from "./uauc";
import safeManhoursRouter from "./safeManhours";
import hseWeeklyActivitiesRouter from "./hseWeeklyActivities";
import hseAwarenessProgramsRouter from "./hseAwarenessPrograms";
import ppeInspectionsRouter from "./ppeInspections";
import siteInspectionsRouter from "./siteInspections";
import inspectionScheduleRouter from "./inspectionSchedule";
import bocReportsRouter from "./bocReports";
import openActionItemsRouter from "./openActionItems";
import hseMeetingsRouter from "./hseMeetings";
import incidentRegisterRouter from "./incidentRegister";
import hseToolboxRouter from "./hseToolbox";
import hseScheduledWasteRouter from "./hseScheduledWaste";
import hseSwRegistersRouter from "./hseSwRegisters";
import hseReferenceRouter from "./hseReference";
import hseExternalProjectsRouter from "./hseExternalProjects";
import hseRiskRegisterRouter from "./hseRiskRegister";
import hsePpeRouter from "./hsePpe";
import hseDashboardRouter from "./hseDashboard";
import { requireAuth, enforceViewOnly, requireIncidentDeletion } from "../middlewares/auth";

const router: IRouter = Router();
// Public — no session required. Sign-in is only through Lenog (ssoAuth).
router.use(authRouter);
router.use(ssoAuthRouter);
// Development only — answers 404 on the published site (see devAuth.ts).
router.use(devAuthRouter);
// Lenog -> HSEMS data connection status. Public on purpose and mounted
// here, ahead of requireAuth: Lenog calls it server to server with no
// session and no cookie, and the ES256 JWT it signs is the authentication
// (see lenogIntegration.ts).
router.use(lenogIntegrationPublicRouter);
// Toolbox attendance sign-in, reached by scanning a meeting's QR code. Public
// on purpose — the site crew signing in have no account — and gated instead by
// an unguessable per-meeting token.
router.use(toolboxAttendanceRouter);
router.use(publicTrainingAttendanceRouter);
router.use(publicPpeQrRouter);
// Everything below requires an approved, authenticated user.
// Preserve incident-specific 401/403 responses before the general login gate.
router.delete("/hse/incidents/:id", requireIncidentDeletion);
router.use(requireAuth);
// Every signed-in user, view-only ones included: progress is their own.
router.use(tutorialRouter);
router.use(enforceViewOnly);
router.use(adminUsersRouter);
// "Test HSEMS -> Lenog" — gated to super admins inside the router itself.
router.use(lenogIntegrationAdminRouter);
router.use(subDepartmentsRouter);
router.use(contractsRouter);
router.use(hseManpowerRouter);
router.use(hseManpowerDatabaseRouter);
router.use(hseReleaseLettersRouter);
router.use(uaucRouter);
router.use(safeManhoursRouter);
router.use(hseWeeklyActivitiesRouter);
router.use(hseAwarenessProgramsRouter);
router.use(ppeInspectionsRouter);
router.use(siteInspectionsRouter);
router.use(inspectionScheduleRouter);
router.use(bocReportsRouter);
router.use(openActionItemsRouter);
router.use(hseMeetingsRouter);
router.use(incidentRegisterRouter);
router.use(hseToolboxRouter);
router.use(hseScheduledWasteRouter);
router.use(hseSwRegistersRouter);
router.use(hseReferenceRouter);
router.use(hseExternalProjectsRouter);
router.use(hseRiskRegisterRouter);
router.use(hsePpeRouter);
router.use(ppeQrRouter);
router.use(hseDashboardRouter);
router.use(trainingAttendanceRouter);
router.use(trainingAnalyticsRouter);
router.use(trainingPerformanceRouter);
router.use(hseMatrixRouter);
router.use(hseTrainingRouter);
export default router;
