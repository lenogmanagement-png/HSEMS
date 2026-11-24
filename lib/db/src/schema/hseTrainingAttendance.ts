import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  timestamp,
  jsonb,
  unique,
  index,
} from "drizzle-orm/pg-core";
import { hseTrainingSessionsTable } from "./hseTraining";
import { hseManpowerDatabaseTable } from "./hseManpowerDatabase";
import { usersTable } from "./users";

export const hseTrainingRegistrationTable = pgTable(
  "hse_training_registration",
  {
    sessionId: uuid("session_id")
      .primaryKey()
      .references(() => hseTrainingSessionsTable.id),
    token: text("token").notNull().unique(),
    attendanceOpen: boolean("attendance_open").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);
export const hseTrainingAttendanceTable = pgTable(
  "hse_training_attendance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => hseTrainingSessionsTable.id),
    name: text("name").notNull(),
    identification: text("identification").notNull(),
    company: text("company").notNull(),
    position: text("position").notNull().default(""),
    participantType: text("participant_type").notNull(),
    status: text("status").notNull().default("Present"),
    source: text("source").notNull(),
    manpowerId: integer("manpower_id").references(
      () => hseManpowerDatabaseTable.id,
      { onDelete: "set null" },
    ),
    registeredAt: timestamp("registered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("hse_training_attendance_identity_unique").on(
      t.sessionId,
      t.identification,
    ),
    index("hse_training_attendance_session_idx").on(t.sessionId),
  ],
);
export const hseTrainingAttendanceAuditTable = pgTable(
  "hse_training_attendance_audit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => hseTrainingSessionsTable.id),
    attendanceId: uuid("attendance_id").references(
      () => hseTrainingAttendanceTable.id,
    ),
    actorId: integer("actor_id").references(() => usersTable.id),
    action: text("action").notNull(),
    before: jsonb("before"),
    after: jsonb("after").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);
export const hseTrainingAttendanceRateLimitsTable = pgTable(
  "hse_training_attendance_rate_limits",
  {
    key: text("key").primaryKey(),
    attempts: integer("attempts").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("hse_training_attendance_rate_expiry_idx").on(t.expiresAt)],
);

export const hseTrainingAttendanceImportPreviewsTable = pgTable(
  "hse_training_attendance_import_previews",
  {
    proofHash: text("proof_hash").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => hseTrainingSessionsTable.id),
    actorId: integer("actor_id")
      .notNull()
      .references(() => usersTable.id),
    fileHash: text("file_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '15 minutes'`),
  },
  (t) => [index("hse_training_import_preview_expiry_idx").on(t.expiresAt)],
);
