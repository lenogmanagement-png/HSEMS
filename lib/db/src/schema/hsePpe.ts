import {
  check,
  index,
  pgTable,
  bigint,
  uuid,
  serial,
  text,
  integer,
  numeric,
  date,
  boolean,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { hseManpowerTable } from "./hseManpower";
import { hseManpowerDatabaseTable } from "./hseManpowerDatabase";
import { hseLocationsTable } from "./hseReference";

/**
 * PPE catalogue — one row per item type, with the levels that drive the
 * reorder alerts. Cost is per unit, so spend is derived rather than typed in.
 */
export const hsePpeItemsTable = pgTable("hse_ppe_items", {
  id: serial("id").primaryKey(),
  /**
   * The full item as it reads on a shelf label — "Coverall — Dark Green (XL)".
   * Unique, and still the thing every other table points at by id.
   *
   * The three columns below break that same name into its parts so the
   * catalogue can be grouped and filtered by them (all helmets, every XL).
   * They are additive and nullable: items registered before them keep working
   * and simply have no breakdown. `name` stays the source of truth for
   * display — deriving it from the parts would rewrite existing labels.
   */
  name: text("name").notNull().unique(),
  /** e.g. Safety Helmet, Coverall, Hand Glove, Respirator. */
  category: text("category"),
  /** The variant within the category — a colour, or a glove/respirator type. */
  variant: text("variant"),
  /** Where the item is sized: XS–5XL for coveralls, M/L/XL for gloves. */
  size: text("size"),
  /**
   * Whether the item is expected back. "returnable" is durable PPE — a
   * helmet, a coverall, a full-leather glove — that a person holds and hands
   * in; "consumable" is issued and gone, like an ear plug or an N95.
   *
   * Its own column rather than a value folded into `category`, which names
   * the PPE type (Safety Helmet, Coverall) and is what the catalogue groups
   * by. The two answer different questions and an item needs both.
   *
   * Nullable, and null means unclassified: items registered before this
   * existed keep working and are simply not yet sorted. Defaulting them to
   * either value would assert something nobody actually said.
   */
  itemClass: text("item_class"), // "consumable" | "returnable" | null
  unit: text("unit").notNull().default("pcs"), // pcs | pairs | box
  /** Below this, the item is critical. */
  minStock: integer("min_stock").notNull().default(0),
  /** At or below this, it should be reordered — always >= minStock. */
  reorderLevel: integer("reorder_level").notNull().default(0),
  unitCost: numeric("unit_cost", { precision: 12, scale: 2 }),
  sortOrder: integer("sort_order").notNull().default(0),
  active: integer("active").notNull().default(1),
  stockRevision: bigint("stock_revision", { mode: "number" }).notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Stock coming in. Deliberately a movement log rather than a running total:
 * on-hand is derived as received minus issued, so the number on screen can
 * always be traced to the receipts and issuances that produced it, and no
 * edit can leave a stored total disagreeing with its own history.
 *
 * This is how the source report's figures actually reconcile — every item
 * there satisfies stock = received - used, so the totals were already a
 * derivation and are modelled as one here.
 */
export const hsePpeReceiptsTable = pgTable("hse_ppe_receipts", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id")
    .notNull()
    .references(() => hsePpeItemsTable.id, { onDelete: "cascade" }),
  locationId: integer("location_id").references(() => hseLocationsTable.id, {
    onDelete: "set null",
  }),
  receivedDate: date("received_date"),
  quantity: integer("quantity").notNull(),
  /** Actual paid cost where it differs from the catalogue unit cost. */
  totalCost: numeric("total_cost", { precision: 12, scale: 2 }),
  supplier: text("supplier"),
  remark: text("remark"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Stock going out, as a holding record: who has which item, since when, and
 * what condition it is in now. One row per person-item holding.
 *
 * `employeeId` links to the HRMS employee master where the person is known
 * there; `holderName` is kept alongside because PPE is issued to site crew who
 * may not be on the payroll. Same additive pattern as the other cross-module
 * links — prefer the joined employee where set, fall back to the text.
 */
export const hsePpeIssuanceTable = pgTable("hse_ppe_issuance", {
  id: serial("id").primaryKey(),
  /**
   * Groups the rows that were handed over together in one loan — a helmet, a
   * coverall and a pair of gloves signed for at the same counter by the same
   * person.
   *
   * Still one row per item, because that is the grain everything downstream
   * works at: a coverall comes back while the helmet stays out, each with its
   * own condition, and stock is derived per item. A single row carrying a list
   * of items could not record either. The batch is therefore a label over the
   * rows rather than a table of its own — nothing to keep in step, and the
   * register can group by it to show the loan as one entry.
   *
   * Nullable, and null means a standalone single-item loan: every holding
   * issued before this existed keeps working untouched.
   */
  batchId: text("batch_id"),
  qrRequestId: uuid("qr_request_id"),
  issuanceReference: text("issuance_reference"),
  issuanceMethod: text("issuance_method").notNull().default("manual"),
  manpowerId: integer("manpower_id").references(() => hseManpowerTable.id, { onDelete: "restrict" }),
  manpowerDatabaseId: integer("manpower_database_id").references(() => hseManpowerDatabaseTable.id, { onDelete: "restrict" }),
  issuedAt: timestamp("issued_at", { withTimezone: true }),
  confirmedBy: integer("confirmed_by"),
  /**
   * Set when this holding was passed on from another one: the id of the
   * issuance it came out of. Null means the item came from the store.
   *
   * A delegation is a change of custody, not a new issue — the supervisor who
   * signed for ten pairs of gloves hands two to a crew member, and the store
   * has not moved. Modelled as another issuance row so the delegate is a
   * holder like any other (they return it, its condition is theirs, the
   * verification view finds them) with the link back saying where it came
   * from. Self-referencing by id and untyped as an FK, the same shape as
   * `contracts.parent_contract_id`.
   *
   * The one thing it must not do is count as stock going out twice, so the
   * on-hand derivation ignores rows that have this set — see the stock query.
   */
  delegatedFromId: integer("delegated_from_id"), // null = issued from the store
  itemId: integer("item_id")
    .notNull()
    .references(() => hsePpeItemsTable.id, { onDelete: "cascade" }),
  locationId: integer("location_id").references(() => hseLocationsTable.id, {
    onDelete: "set null",
  }),
  // Was a foreign key to ODOS's employees table; HSEMS holds no employee
  // records, so this is kept only as the ODOS id for reference.
  employeeId: integer("employee_id"),
  holderName: text("holder_name").notNull(),
  /**
   * Who the PPE went to, beyond the name. The register is signed for and has
   * to identify a person months later — most holders are site crew with no
   * account and no employee record, so these are plain text rather than a
   * link to anything.
   */
  nric: text("nric"),
  phone: text("phone"),
  /**
   * The contract or external project the holder is working under, held as the
   * CTR number / project reference — the same value `hse_manpower`'s
   * contract_attached_to stores, and picked from the same list.
   */
  contractAttachedTo: text("contract_attached_to"),
  /** The storekeeper who handed it over. */
  issuedBy: text("issued_by"),
  role: text("role"),
  brand: text("brand"),
  size: text("size"),
  issuedDate: date("issued_date"),
  quantity: integer("quantity").notNull().default(1),
  /** Good | Fair | Poor — drives the replacement-due view. */
  condition: text("condition"),
  remark: text("remark"),

  /**
   * Return of the issued PPE.
   *
   * A returned holding is kept, not deleted: the register is the record that
   * the person had the item, and for how long. `returned` is what the list
   * filters on; the date and condition are what the return is actually worth
   * recording for — an item back in poor condition is the signal to replace
   * it rather than reissue it.
   *
   * Returning does not put the item back into on-hand stock. On-hand is
   * received minus issued, and used PPE coming back is not new stock — if
   * that is wanted it belongs as its own movement, not as a silent effect of
   * ticking a box.
   */
  returned: boolean("returned").notNull().default(false),
  returnedDate: date("returned_date"),
  /** Condition it came back in — the same Good | Fair | Poor scale. */
  returnCondition: text("return_condition"),
  returnRemark: text("return_remark"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** The units stock is counted in. */
export const PPE_UNITS = ["pcs", "pair", "box"] as const;
/** Whether the item is expected back — see the note on hsePpeItemsTable. */
export const PPE_ITEM_CLASSES = ["consumable", "returnable"] as const;
/** The condition scale, on issue and on return. */
export const PPE_CONDITIONS = ["Good", "Fair", "Poor"] as const;

export const insertHsePpeItemSchema = createInsertSchema(hsePpeItemsTable).omit({ stockRevision: true });
export const insertHsePpeReceiptSchema = createInsertSchema(hsePpeReceiptsTable);
export const insertHsePpeIssuanceSchema = createInsertSchema(hsePpeIssuanceTable).omit({
  qrRequestId: true, issuanceReference: true, issuanceMethod: true,
  manpowerId: true, manpowerDatabaseId: true, issuedAt: true, confirmedBy: true,
});

export type HsePpeItem = typeof hsePpeItemsTable.$inferSelect;
export type HsePpeReceipt = typeof hsePpeReceiptsTable.$inferSelect;
export type HsePpeIssuance = typeof hsePpeIssuanceTable.$inferSelect;

/** Append-only corrections. Database constraints/triggers are installed by migration 016. */
export const hsePpeAdjustmentsTable = pgTable("hse_ppe_adjustments", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id").notNull().references(() => hsePpeItemsTable.id, { onDelete: "restrict" }),
  locationId: integer("location_id").references(() => hseLocationsTable.id, { onDelete: "restrict" }),
  previousQuantity: integer("previous_quantity").notNull(),
  newQuantity: integer("new_quantity").notNull(),
  difference: integer("difference").notNull(),
  reason: text("reason").notNull(),
  adjustedBy: integer("adjusted_by").notNull(),
  adjustedByName: text("adjusted_by_name").notNull(),
  adjustedAt: timestamp("adjusted_at", { withTimezone: true }).notNull().defaultNow(),
  requestId: uuid("request_id").notNull().unique(),
  expectedRevision: text("expected_revision").notNull(),
}, table => [
  check("ppe_adjustment_quantities", sql`${table.newQuantity} >= 0 AND ${table.difference} <> 0 AND ${table.difference} = ${table.newQuantity} - ${table.previousQuantity}`),
  check("ppe_adjustment_reason", sql`length(trim(${table.reason})) BETWEEN 1 AND 500`),
  index("hse_ppe_adjustments_item_idx").on(table.itemId, table.adjustedAt),
]);
