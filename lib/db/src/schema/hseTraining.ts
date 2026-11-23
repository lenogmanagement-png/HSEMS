import {
  pgTable,
  pgSequence,
  uuid,
  text,
  integer,
  date,
  timestamp,
  jsonb,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";

export const hseTrainingReferenceSequence = pgSequence(
  "hse_training_reference_seq",
);

export const hseTrainingSessionsTable = pgTable("hse_training_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  referenceNo: text("reference_no")
    .notNull()
    .unique()
    .default(sql`'HSE-TR-' || lpad(nextval('hse_training_reference_seq')::text, 8, '0')`),
  title: text("title").notNull(),
  category: text("category").notNull(),
  trainingType: text("training_type").notNull().default(""),
  trainingDate: date("training_date").notNull(),
  startTime: text("start_time").notNull().default(""),
  endTime: text("end_time").notNull().default(""),
  venue: text("venue").notNull(),
  projectDepartment: text("project_department").notNull().default(""),
  trainer: text("trainer").notNull().default(""),
  organizer: text("organizer").notNull().default(""),
  description: text("description").notNull().default(""),
  status: text("status").notNull().default("Planned"),
  plannedParticipants: integer("planned_participants"),
  remarks: text("remarks").notNull().default(""),
  version: integer("version").notNull().default(1),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: integer("created_by")
    .notNull()
    .references(() => usersTable.id),
  updatedBy: integer("updated_by")
    .notNull()
    .references(() => usersTable.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const hseTrainingAuditTable = pgTable("hse_training_audit", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id")
    .notNull()
    .references(() => hseTrainingSessionsTable.id),
  actorId: integer("actor_id")
    .notNull()
    .references(() => usersTable.id),
  action: text("action").notNull(),
  before: jsonb("before"),
  after: jsonb("after").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
