import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  date,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Scheduled waste disposal record.
 *
 * "Scheduled waste" is the regulated category under the Environmental Quality
 * (Scheduled Wastes) Regulations — used oil, contaminated rags, spent solvent
 * — which cannot simply be thrown away: a disposal is applied for, collected
 * by a licensed contractor, and has to be evidenced. This is the site's own
 * record of that, and it prints as a controlled form the same way the toolbox
 * meeting does.
 *
 * The record is a small workflow rather than a single event, which is why
 * `status` exists: an application is raised, the waste is received into the
 * store, it is scheduled for collection, and eventually it is disposed of.
 * Each of those is the same row moving forward, not a new row.
 */
export const hseScheduledWasteTable = pgTable("hse_scheduled_waste", {
  id: serial("id").primaryKey(),

  /**
   * The date the disposal happens — or is planned to. Kept as a real date
   * rather than free text because every listing is sorted and filtered by it,
   * and the reference number derives its year and month from it.
   */
  disposalDate: date("disposal_date").notNull(),

  /** Who raised the disposal. Free text: applicants include contractors. */
  applicantName: text("applicant_name").notNull(),

  /** What is being disposed of — "Used hydraulic oil, drummed". */
  description: text("description").notNull(),

  /**
   * How much, split into a figure and its unit.
   *
   * Two columns rather than one "500 kg" string: the figure has to be
   * summable for a monthly return to the regulator, and a single text field
   * makes that impossible without parsing whatever people typed. `numeric`
   * rather than a float — quantities are declared to a decimal place and must
   * not drift through binary rounding.
   */
  amount: numeric("amount", { precision: 12, scale: 2 }),
  amountUnit: text("amount_unit"),

  /** The person receiving the waste — store keeper, or the licensed collector. */
  receivingPic: text("receiving_pic"),

  /** received | scheduled | disposed — see `SCHEDULED_WASTE_STATUSES`. */
  status: text("status").notNull().default("scheduled"),

  remark: text("remark"),

  /**
   * Overridden reference number. Null means the derived one is used — the
   * same arrangement as `hse_toolbox_meetings.ref_no`, and only an HSE super
   * admin can set it.
   */
  refNo: text("ref_no"),

  /**
   * The signature assigned to this record, snapshotted at signing time rather
   * than joined live onto `users`.
   *
   * Same rule as `jct_signatures`: a signed form must keep saying what it said
   * when it was signed. If the signer is later promoted, or leaves, the record
   * of who signed this disposal and in what capacity does not change with
   * them. The image itself is served from `/api/signatures/user/:id/file`,
   * which is why only the id is needed to render it.
   */
  signedByUserId: integer("signed_by_user_id"),
  signedByName: text("signed_by_name"),
  signedByPosition: text("signed_by_position"),
  signedAt: timestamp("signed_at", { withTimezone: true }),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/**
 * Stored lowercase; the display labels live in the frontend, same convention
 * as `RECRUITMENT_STATUSES`.
 *
 * Listed in workflow order rather than alphabetically — the waste is received
 * into the store, scheduled for a licensed collector, then disposed of — so a
 * dropdown built from this list reads as the sequence it is.
 */
export const SCHEDULED_WASTE_STATUSES = [
  "received",
  "scheduled",
  "disposed",
] as const;
export type ScheduledWasteStatus = (typeof SCHEDULED_WASTE_STATUSES)[number];

/** Units the site actually declares waste in. */
export const SCHEDULED_WASTE_UNITS = [
  "kg",
  "tonne",
  "litre",
  "drum",
  "unit",
] as const;

export const insertHseScheduledWasteSchema = createInsertSchema(
  hseScheduledWasteTable,
)
  .omit({
    id: true,
    // Signing has its own endpoint — a record must not be able to claim a
    // signature by putting a name in the edit form.
    signedByUserId: true,
    signedByName: true,
    signedByPosition: true,
    signedAt: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    disposalDate: z.string().min(1, "Date of disposal is required"),
    applicantName: z.string().trim().min(1, "Applicant name is required"),
    description: z.string().trim().min(1, "Description is required"),
    status: z.enum(SCHEDULED_WASTE_STATUSES),
  })
  .partial({
    amount: true,
    amountUnit: true,
    receivingPic: true,
    remark: true,
    refNo: true,
  });

export type HseScheduledWaste = typeof hseScheduledWasteTable.$inferSelect;
export type InsertHseScheduledWaste = z.infer<
  typeof insertHseScheduledWasteSchema
>;

/**
 * Photographs of the waste, as evidence of what was handed over.
 *
 * Its own table rather than a column on the record for the same reason the
 * toolbox photos are: there are several per disposal, and the file metadata
 * (name on disk, original name, size) belongs with each one.
 */
export const hseScheduledWastePhotosTable = pgTable(
  "hse_scheduled_waste_photos",
  {
    id: serial("id").primaryKey(),
    wasteId: integer("waste_id")
      .notNull()
      .references(() => hseScheduledWasteTable.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    originalName: text("original_name").notNull(),
    mimeType: text("mime_type"),
    fileSize: integer("file_size"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

export type HseScheduledWastePhoto =
  typeof hseScheduledWastePhotosTable.$inferSelect;
