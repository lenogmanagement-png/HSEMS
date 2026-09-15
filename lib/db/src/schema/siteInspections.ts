import {
  pgTable,
  serial,
  integer,
  text,
  date,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { inspectionScheduleTable } from "./inspectionSchedule";
import { optionalDateInput } from "./fields";

/**
 * The site inspection form, hanging off an inspection_schedule row whose
 * inspectionType is "Site Inspection".
 *
 * Two independent parts, which is why they are two tables:
 *
 *  - the **checklist** is about the worksite, so there is one set of answers
 *    per inspection. (Contrast the PPE form, where the same checklist is
 *    answered once per person and therefore needs a manpower table between.)
 *  - the **audit findings** are a variable-length list of issues raised during
 *    the visit, each with its own location, date, corrective action, owner and
 *    status — a small case record rather than a checklist answer.
 *
 * Item keys live client-side in
 * artifacts/data-app/src/lib/site-inspection-checklist.ts and are stored as
 * plain text here, append-only by convention, for the same reason as the PPE
 * checklist: an old record must keep the answers it was given rather than
 * being invalidated by a later revision of the form.
 */

export const SITE_FINDING_STATUSES = ["open", "closed"] as const;

export const siteInspectionItemsTable = pgTable(
  "site_inspection_items",
  {
    id: serial("id").primaryKey(),
    inspectionId: integer("inspection_id")
      .notNull()
      .references(() => inspectionScheduleTable.id, { onDelete: "cascade" }),

    itemKey: text("item_key").notNull(),
    compliance: text("compliance").notNull(), // "yes" | "no" | "na"
    remark: text("remark"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    oneAnswerPerItem: unique().on(table.inspectionId, table.itemKey),
  }),
);

export const siteInspectionFindingsTable = pgTable(
  "site_inspection_findings",
  {
    id: serial("id").primaryKey(),
    inspectionId: integer("inspection_id")
      .notNull()
      .references(() => inspectionScheduleTable.id, { onDelete: "cascade" }),

    /** Order the findings were raised in — the report prints them in pairs. */
    sortOrder: integer("sort_order").notNull().default(0),

    location: text("location"),
    findingDate: date("finding_date"),
    finding: text("finding").notNull(),
    issuedBy: text("issued_by"),
    correctiveAction: text("corrective_action"),
    actionParty: text("action_party"),
    status: text("status").notNull().default("open"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
);

/**
 * Pictures attached to a finding. `kind` says which half of the finding they
 * evidence — the problem or the fix — because the form gives each its own
 * pair of slots and they must not be shown together. Two per kind is enforced
 * in the route against what is already stored, not just per request.
 */
export const SITE_PHOTO_KINDS = ["finding", "corrective"] as const;

export const siteInspectionFindingPhotosTable = pgTable(
  "site_inspection_finding_photos",
  {
    id: serial("id").primaryKey(),
    findingId: integer("finding_id")
      .notNull()
      .references(() => siteInspectionFindingsTable.id, { onDelete: "cascade" }),

    kind: text("kind").notNull(), // "finding" | "corrective"
    fileName: text("file_name").notNull(),
    originalName: text("original_name"),
    mimeType: text("mime_type"),
    fileSize: integer("file_size"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

export const insertSiteInspectionItemSchema = createInsertSchema(
  siteInspectionItemsTable,
)
  .omit({ id: true, createdAt: true })
  .extend({ compliance: z.enum(["yes", "no", "na"]) });

export const insertSiteInspectionFindingSchema = createInsertSchema(
  siteInspectionFindingsTable,
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    finding: z.string().min(1, "Each finding needs a description"),
    status: z.enum(SITE_FINDING_STATUSES),
    // A finding raised without a date — see optionalDateInput.
    findingDate: optionalDateInput,
  });

export type SiteInspectionItem = typeof siteInspectionItemsTable.$inferSelect;
export type SiteInspectionFinding =
  typeof siteInspectionFindingsTable.$inferSelect;
export type SiteInspectionFindingPhoto =
  typeof siteInspectionFindingPhotosTable.$inferSelect;
