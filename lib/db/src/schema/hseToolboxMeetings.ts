import {
  pgTable,
  serial,
  text,
  integer,
  date,
  boolean,
  jsonb,
  timestamp,
  unique,
  customType,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { MANPOWER_TYPES } from "../toolbox-categories";
export { MANPOWER_TYPES, type ManpowerType } from "../toolbox-categories";

/**
 * Toolbox meeting — the short safety briefing held before work starts.
 *
 * Date, time and location are recorded as the crew states them, so time and
 * location are free text: "0700", "7.15am after muster", "Jetty 3 walkway"
 * are all real answers, and forcing them into structured fields would lose
 * information rather than gain it. The date is a real date because it is what
 * every report is filtered and sorted by.
 */
export const hseToolboxMeetingsTable = pgTable("hse_toolbox_meetings", {
  id: serial("id").primaryKey(),
  meetingDate: date("meeting_date").notNull(),
  meetingTime: text("meeting_time"),
  location: text("location"),
  /**
   * The area within the location — "Workshop" under "PCMSB Plant 1". Kept as
   * its own column rather than folded into `location` so the two can be
   * filtered on separately later; the printed form shows them joined, since
   * the controlled document has a single Location cell.
   */
  subLocation: text("sub_location"),
  /**
   * The form's Title cell. The paper version prints a fixed "Daily Attendance
   * Form / TBM", which is the default here, but it is editable because not
   * every briefing is the daily one.
   */
  title: text("title"),
  /**
   * A briefing normally covers several points, so this is a list rather than
   * a single string — the alternative was asking people to cram three topics
   * into one field with commas, which then cannot be listed or counted.
   *
   * Modelled as jsonb rather than a child table for the same reason
   * `contracts.contractOwners` is: the items are plain strings that are only
   * ever read and written with their parent, and never queried on their own.
   */
  topics: jsonb("topics").$type<string[]>().notNull().default([]),
  ledBy: text("led_by"),
  /** "WL/WS" on the paper form — the work leader or work supervisor on duty. */
  wlWs: text("wl_ws"),

  /**
   * The briefing checklist from page 3 of LENOG-ISO-HSE-F02, stored as the
   * list of ticked items keyed "Section::Item".
   *
   * Keyed by section as well as label because the paper form repeats labels
   * across sections — "Others" appears four times and "Gloves & hearing
   * Protection" twice — so the label alone cannot identify a tick. Stored as
   * the ticked subset rather than a map of every item so that adding a line
   * to the printed checklist later doesn't have to backfill existing rows.
   */
  checklist: jsonb("checklist").$type<string[]>().notNull().default([]),
  /** The "Other Topics" free-text block at the foot of page 3. */
  otherTopics: text("other_topics"),

  /**
   * What the attendance QR code points at. Unguessable and per-meeting: it is
   * the only thing standing between a public form and anyone on the internet,
   * since the people signing in are site crew who have no account here.
   * Generated server-side, never chosen.
   */
  /**
   * Overridden reference number. Null means the derived one is used — same
   * arrangement as inspection_schedule.ref_no, and only an HSE super admin
   * can set it.
   */
  refNo: text("ref_no"),

  attendanceToken: text("attendance_token").notNull().unique(),
  /**
   * Whether the QR still accepts sign-ins. Closing it is what stops names
   * being added to a meeting that finished hours ago; the token stays valid
   * for reading so an already-open page shows why it stopped working.
   */
  attendanceOpen: boolean("attendance_open").notNull().default(true),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertHseToolboxMeetingSchema = createInsertSchema(
  hseToolboxMeetingsTable,
)
  .omit({
    id: true,
    // Server-generated — a caller must never get to choose either.
    attendanceToken: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    // Blank rows are dropped before this runs, so an empty list means the
    // form was submitted with nothing filled in.
    topics: z
      .array(z.string().trim().min(1))
      .min(1, "At least one topic is required"),
    meetingDate: z.string().min(1, "Date is required"),
  });

export type HseToolboxMeeting = typeof hseToolboxMeetingsTable.$inferSelect;

/**
 * One row per person who scanned the QR and signed in. Written by the public
 * attendance endpoint, which is why nothing here references a user account —
 * attendees are site crew, contractors included, most of whom have no login.
 *
 * The NRIC is unique per meeting so a double scan corrects the existing row
 * instead of listing someone twice.
 */
export const hseToolboxAttendeesTable = pgTable(
  "hse_toolbox_attendees",
  {
    id: serial("id").primaryKey(),
    meetingId: integer("meeting_id")
      .notNull()
      .references(() => hseToolboxMeetingsTable.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nric: text("nric").notNull(),
    position: text("position"),
    company: text("company"),
    /** Attendee category. Keep the existing column and legacy default intact. */
    manpowerType: text("manpower_type").notNull().default("contract"),
    registeredAt: timestamp("registered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    oneSignInPerPersonPerMeeting: unique(
      "hse_toolbox_attendees_meeting_nric_key",
    ).on(table.meetingId, table.nric),
  }),
);

export const insertHseToolboxAttendeeSchema = createInsertSchema(
  hseToolboxAttendeesTable,
)
  .omit({ id: true, registeredAt: true })
  .extend({
    name: z.string().trim().min(1, "Name is required"),
    nric: z.string().trim().min(1, "NRIC is required"),
    manpowerType: z.enum(MANPOWER_TYPES),
  });

/**
 * A participant typed in by hand — either onto a meeting that already exists,
 * or as part of backfilling a briefing held before this system did.
 *
 * NRIC is optional here and required on the QR form, because the two capture
 * different things: someone signing in has their IC in their pocket, while a
 * paper attendance sheet from two years ago may only have a name. The route
 * fills the gap with a placeholder, since the column is NOT NULL and unique
 * per meeting.
 */
export const manualHseToolboxAttendeeSchema = z.object({
  name: z.string().trim().min(1, "Name is required"),
  nric: z.string().trim().nullish(),
  position: z.string().trim().nullish(),
  company: z.string().trim().nullish(),
  manpowerType: z.enum(MANPOWER_TYPES).default("contract"),
});

export type ManualHseToolboxAttendee = z.infer<
  typeof manualHseToolboxAttendeeSchema
>;

export type HseToolboxAttendee = typeof hseToolboxAttendeesTable.$inferSelect;

/** Photographs taken during the briefing, as evidence it took place. */
export const hseToolboxPhotosTable = pgTable("hse_toolbox_photos", {
  id: serial("id").primaryKey(),
  meetingId: integer("meeting_id")
    .notNull()
    .references(() => hseToolboxMeetingsTable.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  originalName: text("original_name").notNull(),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type HseToolboxPhoto = typeof hseToolboxPhotosTable.$inferSelect;

// Keep binary content out of meeting list responses and existing photo metadata.
const photoBinary = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const hseToolboxPhotoFilesTable = pgTable("hse_toolbox_photo_files", {
  photoId: integer("photo_id").primaryKey()
    .references(() => hseToolboxPhotosTable.id, { onDelete: "cascade" }),
  content: photoBinary("content").notNull(),
});
