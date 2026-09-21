import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  date,
  jsonb,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * The Scheduled Waste (SW) module's registers, under the Environmental
 * Quality (Scheduled Wastes) Regulations 2005.
 *
 * `hse_scheduled_waste` (hseScheduledWaste.ts) is the older printable
 * disposal form and is untouched. These tables are what the SW dashboard is
 * computed from — each dashboard item reads from exactly one of them:
 *
 *   inventory    — quantity on hand, 180-day age, generation trend, disposal
 *                  status, eSWIS, consignment notes, cost, reduction
 *   inspections  — container & label compliance (storage checklist)
 *   contractors  — licensed transporter / receiving facility validity
 *   personnel    — SW handler training, competent person (CePSWaM)
 *   incidents    — spills, leakage, improper segregation, damaged drums
 *   actions      — corrective actions and DOE findings / commitments
 *
 * Status words the dashboard shows (Overdue, Expiring…) are derived from the
 * dates here at read time, never stored, so they cannot go stale.
 */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

const OMIT_SERVER = { id: true, createdAt: true, updatedAt: true } as const;

/* ── Licensed contractors & facilities ─────────────────────────────────── */

export const SW_CONTRACTOR_ROLES = ["transporter", "receiver", "both"] as const;

export const hseSwContractorsTable = pgTable("hse_sw_contractors", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  /** transporter | receiver (recovery/disposal facility) | both */
  role: text("role").notNull().default("transporter"),
  licenceNo: text("licence_no"),
  licenceExpiry: date("licence_expiry"),
  /** SW codes the licence covers, as written on it — "SW305, SW306, SW410". */
  swCodesCovered: text("sw_codes_covered"),
  contactPerson: text("contact_person"),
  phone: text("phone"),
  remark: text("remark"),
  ...timestamps,
});

export const insertHseSwContractorSchema = createInsertSchema(
  hseSwContractorsTable,
)
  .omit(OMIT_SERVER)
  .extend({
    name: z.string().trim().min(1, "Name is required"),
    role: z.enum(SW_CONTRACTOR_ROLES),
  });
export type HseSwContractor = typeof hseSwContractorsTable.$inferSelect;

/* ── Inventory logbook ─────────────────────────────────────────────────── */

/**
 * in_storage → awaiting_collection → in_transit (collected, CN open) →
 * completed (received by the facility, CN closed).
 */
export const SW_INVENTORY_STATUSES = [
  "in_storage",
  "awaiting_collection",
  "in_transit",
  "completed",
] as const;

/**
 * One container or batch of one SW code, from first generation to the
 * facility's receipt. A row, not a ledger of movements: the regulations
 * track each batch's age from its first generation date, and its quantity is
 * what goes on the consignment note.
 */
export const hseSwInventoryTable = pgTable("hse_sw_inventory", {
  id: serial("id").primaryKey(),
  /** e.g. "SW305" — the First Schedule code. */
  swCode: text("sw_code").notNull(),
  wasteName: text("waste_name").notNull(),
  sourceProcess: text("source_process"),
  /** Container / batch identifier as labelled on the drum or bag. */
  containerRef: text("container_ref"),
  containerType: text("container_type"),
  containerCount: integer("container_count"),
  /**
   * Always kilograms, so on-hand totals and the 20 MT limit are a plain sum.
   * `numeric` so declared quantities do not drift through float rounding.
   */
  quantityKg: numeric("quantity_kg", { precision: 12, scale: 2 }).notNull(),
  /** First generation date — starts the 180-day storage clock. */
  generationDate: date("generation_date").notNull(),
  storageLocation: text("storage_location"),
  status: text("status").notNull().default("in_storage"),
  /** eSWIS inventory notification made. Null = not yet notified. */
  eswisNotifiedDate: date("eswis_notified_date"),
  collectionDate: date("collection_date"),
  transporterId: integer("transporter_id").references(
    () => hseSwContractorsTable.id,
    { onDelete: "set null" },
  ),
  receiverId: integer("receiver_id").references(
    () => hseSwContractorsTable.id,
    { onDelete: "set null" },
  ),
  consignmentNoteNo: text("consignment_note_no"),
  /** Receiver's copy returned — the consignment note is closed. */
  cnClosedDate: date("cn_closed_date"),
  /** Total RM for collection, transport and recovery/disposal of this batch. */
  disposalCostRm: numeric("disposal_cost_rm", { precision: 12, scale: 2 }),
  remark: text("remark"),
  ...timestamps,
});

export const insertHseSwInventorySchema = createInsertSchema(
  hseSwInventoryTable,
)
  .omit(OMIT_SERVER)
  .extend({
    swCode: z.string().trim().min(1, "SW code is required"),
    wasteName: z.string().trim().min(1, "Waste description is required"),
    quantityKg: z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,2})?$/, "Quantity must be a number in kg"),
    generationDate: z.string().min(1, "First generation date is required"),
    status: z.enum(SW_INVENTORY_STATUSES),
  });
export type HseSwInventory = typeof hseSwInventoryTable.$inferSelect;

/* ── Storage inspection checklist ──────────────────────────────────────── */

export const SW_CHECK_RESULTS = ["yes", "no", "na"] as const;

/**
 * One inspection of the SW store. The checklist questions live in the
 * frontend (`SW_CHECKLIST`); each answer is stored against the question's
 * key, so rewording a question does not orphan past answers.
 */
export const hseSwInspectionsTable = pgTable("hse_sw_inspections", {
  id: serial("id").primaryKey(),
  inspectionDate: date("inspection_date").notNull(),
  storageLocation: text("storage_location"),
  inspectorName: text("inspector_name").notNull(),
  items: jsonb("items")
    .$type<{ key: string; result: "yes" | "no" | "na"; remark?: string }[]>()
    .notNull()
    .default([]),
  findings: text("findings"),
  remark: text("remark"),
  ...timestamps,
});

export const insertHseSwInspectionSchema = createInsertSchema(
  hseSwInspectionsTable,
)
  .omit(OMIT_SERVER)
  .extend({
    inspectionDate: z.string().min(1, "Inspection date is required"),
    inspectorName: z.string().trim().min(1, "Inspector is required"),
    items: z.array(
      z.object({
        key: z.string().min(1),
        result: z.enum(SW_CHECK_RESULTS),
        remark: z.string().optional(),
      }),
    ),
  });
export type HseSwInspection = typeof hseSwInspectionsTable.$inferSelect;

/* ── Training & competent person ───────────────────────────────────────── */

export const SW_PERSONNEL_ROLES = ["handler", "competent_person"] as const;

export const hseSwPersonnelTable = pgTable("hse_sw_personnel", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  position: text("position"),
  /** handler (needs SW training) | competent_person (CePSWaM) */
  role: text("role").notNull().default("handler"),
  trainingDate: date("training_date"),
  /** Refresher due. Past this, the person counts as overdue. */
  refresherDue: date("refresher_due"),
  certificateNo: text("certificate_no"),
  certificateExpiry: date("certificate_expiry"),
  remark: text("remark"),
  ...timestamps,
});

export const insertHseSwPersonnelSchema = createInsertSchema(
  hseSwPersonnelTable,
)
  .omit(OMIT_SERVER)
  .extend({
    name: z.string().trim().min(1, "Name is required"),
    role: z.enum(SW_PERSONNEL_ROLES),
  });
export type HseSwPersonnel = typeof hseSwPersonnelTable.$inferSelect;

/* ── Spill / environmental incidents ───────────────────────────────────── */

export const SW_INCIDENT_TYPES = [
  "spill",
  "leakage",
  "improper_segregation",
  "damaged_container",
  "other",
] as const;
export const SW_OPEN_CLOSED = ["open", "closed"] as const;

export const hseSwIncidentsTable = pgTable("hse_sw_incidents", {
  id: serial("id").primaryKey(),
  incidentDate: date("incident_date").notNull(),
  type: text("type").notNull(),
  location: text("location"),
  swCode: text("sw_code"),
  quantityKg: numeric("quantity_kg", { precision: 12, scale: 2 }),
  description: text("description").notNull(),
  actionTaken: text("action_taken"),
  reportedBy: text("reported_by"),
  status: text("status").notNull().default("open"),
  ...timestamps,
});

export const insertHseSwIncidentSchema = createInsertSchema(
  hseSwIncidentsTable,
)
  .omit(OMIT_SERVER)
  .extend({
    incidentDate: z.string().min(1, "Date is required"),
    type: z.enum(SW_INCIDENT_TYPES),
    description: z.string().trim().min(1, "Description is required"),
    status: z.enum(SW_OPEN_CLOSED),
  });
export type HseSwIncident = typeof hseSwIncidentsTable.$inferSelect;

/* ── Corrective & DOE actions ──────────────────────────────────────────── */

/**
 * Where the action came from. The `doe_*` sources are what the DOE
 * Compliance tracker counts; the rest are internal corrective actions.
 */
export const SW_ACTION_SOURCES = [
  "inspection",
  "internal_audit",
  "incident",
  "doe_visit",
  "doe_letter",
  "doe_submission",
  "doe_commitment",
  "other",
] as const;

export const hseSwActionsTable = pgTable("hse_sw_actions", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  /** DOE letter / report reference, audit number, etc. */
  reference: text("reference"),
  raisedDate: date("raised_date").notNull(),
  finding: text("finding").notNull(),
  action: text("action"),
  pic: text("pic"),
  dueDate: date("due_date"),
  /** Set when done. Open/Due/Overdue are derived from dueDate otherwise. */
  closedDate: date("closed_date"),
  remark: text("remark"),
  ...timestamps,
});

export const insertHseSwActionSchema = createInsertSchema(hseSwActionsTable)
  .omit(OMIT_SERVER)
  .extend({
    source: z.enum(SW_ACTION_SOURCES),
    raisedDate: z.string().min(1, "Date raised is required"),
    finding: z.string().trim().min(1, "Finding is required"),
  });
export type HseSwAction = typeof hseSwActionsTable.$inferSelect;
