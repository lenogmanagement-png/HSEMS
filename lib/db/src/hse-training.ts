import { z } from "zod/v4";

export const TRAINING_CATEGORIES = [
  "HSE Awareness",
  "Competency Training",
  "Safety Induction",
  "Refresher Training",
  "Emergency Response Training",
  "External Training",
  "Other",
] as const;
export const TRAINING_STATUSES = [
  "Planned",
  "Scheduled",
  "Completed",
  "Cancelled",
] as const;
export type TrainingStatus = (typeof TRAINING_STATUSES)[number];
export const TRAINING_TRANSITIONS: Record<
  TrainingStatus,
  readonly TrainingStatus[]
> = {
  Planned: ["Scheduled", "Completed", "Cancelled"],
  Scheduled: ["Planned", "Completed", "Cancelled"],
  Completed: [],
  Cancelled: ["Planned", "Scheduled"],
};
const optionalText = z.string().trim().max(4000).default("");
export const trainingInputSchema = z
  .object({
    title: z.string().trim().min(1, "Training title is required").max(200),
    category: z.enum(TRAINING_CATEGORIES),
    trainingType: optionalText,
    trainingDate: z.iso
      .date()
      .refine(
        (value) => value >= "1900-01-01" && value <= "2199-12-31",
        "Date must be between 1900 and 2199",
      ),
    startTime: z
      .union([z.literal(""), z.iso.time({ precision: -1 })])
      .default(""),
    endTime: z
      .union([z.literal(""), z.iso.time({ precision: -1 })])
      .default(""),
    venue: z.string().trim().min(1, "Training venue is required").max(500),
    projectDepartment: optionalText,
    trainer: optionalText,
    organizer: optionalText,
    description: optionalText,
    status: z.enum(TRAINING_STATUSES).default("Planned"),
    plannedParticipants: z
      .number()
      .int()
      .min(0)
      .max(2147483647)
      .nullable()
      .default(null),
    remarks: optionalText,
  })
  .strict()
  .refine((value) => !value.endTime || !!value.startTime, {
    message: "Enter a start time before an end time",
    path: ["endTime"],
  })
  .refine(
    (value) =>
      !value.startTime || !value.endTime || value.endTime > value.startTime,
    {
      message: "End time must be later than start time on the same day",
      path: ["endTime"],
    },
  );
export type TrainingInput = z.infer<typeof trainingInputSchema>;
export interface TrainingSession extends TrainingInput {
  id: string;
  referenceNo: string;
  version: number;
  archivedAt: string | null;
  createdBy: number;
  updatedBy: number;
  createdAt: string;
  updatedAt: string;
}
export type TrainingFilters = {
  year?: string;
  month?: string;
  category?: string;
  status?: string;
  search?: string;
  archived?: string;
};
export interface TrainingSummary {
  total: number;
  completed: number;
  upcoming: number;
  cancelled: number;
  totalAttendances: number;
  uniqueParticipants: number;
  trainingHours: number | null;
  incompleteDurations: number;
  recent: TrainingSession[];
  upcomingSessions: TrainingSession[];
}

export const TRAINING_PARTICIPANT_TYPES = [
  "LENOG Staff",
  "Contract Manpower",
  "Freelance",
  "Visitor",
  "Client",
  "Vendor",
] as const;
// Historical values remain readable/filterable but are never accepted for new registrations.
export const TRAINING_RECORDED_PARTICIPANT_TYPES = [
  ...TRAINING_PARTICIPANT_TYPES,
  "External Participant",
] as const;
export const TRAINING_ATTENDANCE_STATUSES = [
  "Present",
  "Absent",
  "Pending",
  "Cancelled",
] as const;
export function normalizeTrainingIdentity(value: string) {
  return value.trim().toUpperCase().replace(/[\s-]/g, "");
}
export const trainingAttendeeInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    identification: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .transform(normalizeTrainingIdentity)
      .pipe(
        z
          .string()
          .regex(
            /^[A-Z0-9]{4,30}$/,
            "Enter a valid NRIC or passport number (4–30 letters or digits)",
          ),
      ),
    company: z.string().trim().min(1).max(200),
    position: z.string().trim().max(160).default(""),
    participantType: z.enum(TRAINING_PARTICIPANT_TYPES),
  })
  .strict();
export type TrainingAttendeeInput = z.input<typeof trainingAttendeeInputSchema>;
export interface TrainingAttendee {
  id: string;
  sessionId: string;
  name: string;
  identification: string;
  company: string;
  position: string;
  participantType: (typeof TRAINING_RECORDED_PARTICIPANT_TYPES)[number];
  status: (typeof TRAINING_ATTENDANCE_STATUSES)[number];
  manpowerId: number | null;
  source: "QR" | "Manual" | "Import";
  registeredAt: string;
  updatedAt: string;
}
export interface TrainingAttendanceData {
  attendees: TrainingAttendee[];
  summary: {
    registered: number;
    confirmed: number;
    byType: Record<string, number>;
  };
  registration: {
    generated: boolean;
    attendanceOpen: boolean;
    attendanceUrl: string | null;
    configurationError: string | null;
    blockedReason: string | null;
  };
}
export interface PublicTrainingAttendance {
  title: string;
  trainingDate: string;
  venue: string;
  trainer: string;
  organizer: string;
  attendanceOpen: boolean;
}

export interface AttendanceImportPreview {
  proof: string;
  counts: { valid: number; duplicate: number; invalid: number };
  rows: {
    row: number;
    name: string;
    identification: string;
    company: string;
    position: string;
    participantType: string;
    status: string;
    state: "valid" | "duplicate" | "invalid";
    message: string;
  }[];
}
