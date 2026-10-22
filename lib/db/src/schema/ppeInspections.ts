import {
  pgTable,
  serial,
  integer,
  text,
  timestamp,
  unique,
  primaryKey,
  uuid,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { inspectionScheduleTable } from "./inspectionSchedule";

/**
 * The PPE inspection checklist, hanging off an inspection_schedule row whose
 * inspectionType is "PPE Inspection".
 *
 * One inspection covers many people and each person is checked against the
 * same list of items, so this is two tables rather than a JSON blob: the
 * per-item answers are what anyone reporting on PPE compliance wants to
 * count, and counting inside jsonb is miserable.
 *
 * The item list itself lives client-side, in
 * artifacts/data-app/src/lib/ppe-checklist.ts. `itemKey` is stored as plain
 * text and is not validated against it on the server: the checklist is a form
 * definition that will be revised, and an old record must keep the answers it
 * was actually given rather than being invalidated by a later edit to the
 * form. Keys are therefore append-only by convention — rename one and you
 * orphan the answers filed under it.
 */

export const PPE_COMPLIANCE = ["yes", "no", "na"] as const;

export const ppeInspectionManpowerTable = pgTable("ppe_inspection_manpower", {
  id: serial("id").primaryKey(),
  inspectionId: integer("inspection_id")
    .notNull()
    .references(() => inspectionScheduleTable.id, { onDelete: "cascade" }),

  name: text("name").notNull(),
  nric: text("nric").notNull(),
  /**
   * Asked for by the "Employee details" block on LENOG-ISO-HSE-F28, which
   * prints Name, IC and Position together. Nullable and additive: the people
   * recorded before the form asked for it simply print a blank cell, which is
   * what the paper form would have looked like anyway.
   */
  position: text("position"),
  /** Order the people were checked in, so the form reads back as it was filled. */
  sortOrder: integer("sort_order").notNull().default(0),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const ppeInspectionItemsTable = pgTable(
  "ppe_inspection_items",
  {
    id: serial("id").primaryKey(),
    manpowerId: integer("manpower_id")
      .notNull()
      .references(() => ppeInspectionManpowerTable.id, { onDelete: "cascade" }),

    itemKey: text("item_key").notNull(),
    compliance: text("compliance").notNull(), // "yes" | "no" | "na"
    // Null on existing answers: retain the original Yes=compliant interpretation.
    evaluationVersion: integer("evaluation_version"),
    remark: text("remark"),

    /**
     * The snapshot taken when an item is not compliant. Held on the item row
     * rather than in a photos table because the rule is one snap per item —
     * expressing that structurally means it cannot be broken by a second
     * upload, which a separate table would have to police in code.
     */
    photoFileName: text("photo_file_name"),
    photoOriginalName: text("photo_original_name"),
    photoMimeType: text("photo_mime_type"),
    photoFileSize: integer("photo_file_size"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    oneAnswerPerItem: unique().on(table.manpowerId, table.itemKey),
  }),
);

export const insertPpeInspectionManpowerSchema = createInsertSchema(
  ppeInspectionManpowerTable,
)
  .omit({ id: true, createdAt: true })
  .extend({
    name: z.string().min(1, "Name is required"),
    nric: z.string().min(1, "NRIC is required"),
  });

export const insertPpeInspectionItemSchema = createInsertSchema(
  ppeInspectionItemsTable,
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    compliance: z.enum(PPE_COMPLIANCE),
  });

export type PpeInspectionManpower =
  typeof ppeInspectionManpowerTable.$inferSelect;
export type PpeInspectionItem = typeof ppeInspectionItemsTable.$inferSelect;

/** Durable, actor-scoped PPE retry receipts; contains no response/manpower copy. */
export const ppeInspectionSubmissionsTable = pgTable("ppe_inspection_submissions", {
  actorId: integer("actor_id").notNull(),
  submissionId: uuid("submission_id").notNull(),
  payloadHash: text("payload_hash").notNull(),
  inspectionId: integer("inspection_id").notNull()
    .references(() => inspectionScheduleTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.actorId, table.submissionId] })]);
