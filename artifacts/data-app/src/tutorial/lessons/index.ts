import type { Lesson, PlannedLesson } from "../types";
import { t } from "./helpers";
import { basicsLesson } from "./basics";
import { uaucIncidentsLesson } from "./uauc-incidents";
import { toolboxLesson } from "./toolbox";
import { dashboardLesson } from "./dashboard";
import { riskActionsLesson } from "./risk-actions";
import { siteReportingLesson } from "./site-reporting";
import { bocLesson } from "./boc";
import { safeManhoursLesson } from "./safe-manhours";
import { activityAwarenessLesson } from "./activity-awareness";
import { ppeLesson } from "./ppe";
import { manpowerLesson } from "./manpower";
import { scheduledWasteLesson } from "./scheduled-waste";

/** Built lessons, in the order the picker suggests them. */
export const LESSONS: Lesson[] = [
  basicsLesson,
  dashboardLesson,
  safeManhoursLesson,
  ppeLesson,
  manpowerLesson,
  activityAwarenessLesson,
  uaucIncidentsLesson,
  toolboxLesson,
  siteReportingLesson,
  bocLesson,
  scheduledWasteLesson,
  riskActionsLesson,
];

/**
 * Lessons still to build. Only super admins see them in the picker, marked
 * "Coming soon", so nobody else is offered a lesson they cannot start.
 */
export const PLANNED_LESSONS: PlannedLesson[] = [
  { id: "training", module: "training", title: t("HSE Training: plan, attend, matrix", "HSE Training: rancang, hadir, matriks"), phase: 2 },
  { id: "release-letters", module: "hse_admin", title: t("Release letters and approval", "Surat pelepasan dan kelulusan"), phase: 2 },
];

export function findLesson(id: string): Lesson | undefined {
  return LESSONS.find((l) => l.id === id);
}
