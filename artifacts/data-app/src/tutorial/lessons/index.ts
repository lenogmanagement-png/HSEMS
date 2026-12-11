import type { Lesson, PlannedLesson } from "../types";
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
import { trainingLesson } from "./training";
import { releaseLettersLesson } from "./release-letters";

/** Built lessons, in the order the picker suggests them. */
export const LESSONS: Lesson[] = [
  basicsLesson,
  dashboardLesson,
  safeManhoursLesson,
  ppeLesson,
  manpowerLesson,
  releaseLettersLesson,
  activityAwarenessLesson,
  trainingLesson,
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
 * Every planned lesson is built for now; add one here before building it.
 */
export const PLANNED_LESSONS: PlannedLesson[] = [];

export function findLesson(id: string): Lesson | undefined {
  return LESSONS.find((l) => l.id === id);
}
