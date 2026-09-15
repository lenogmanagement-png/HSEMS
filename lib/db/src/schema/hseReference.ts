import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

/**
 * HSE reference data — the site and project lookups every HSE record hangs off.
 *
 * These exist because the HSE dashboard's whole model is year × location:
 * manhours, incident rates, UAUC observations and audit closure are all
 * reported per site, and a TRCF computed against the wrong site's manhours is
 * worse than no TRCF at all.
 *
 * Before this, location was free text on each HSE table (`uauc_reports.location`,
 * `incident_register.location`, and so on) and `safe_manhours` had no location
 * at all. Free text is exactly how one site ends up recorded three ways and its
 * numbers split across all three — the same trap `contractAttachedTo` fell into.
 * Those text columns are deliberately left in place: the new `location_id`
 * columns are nullable and additive, so nothing existing breaks and rows can be
 * matched up over time rather than in one migration.
 */
export const hseLocationsTable = pgTable("hse_locations", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  /** Short form for axis labels, where the full site name will not fit. */
  code: text("code"),
  sortOrder: integer("sort_order").notNull().default(0),
  active: integer("active").notNull().default(1),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Projects sit under a location — the dashboard's project filter only offers
 * the projects belonging to the selected site, so this is a real parent/child
 * relationship rather than two independent lists.
 */
export const hseProjectsTable = pgTable("hse_projects", {
  id: serial("id").primaryKey(),
  locationId: integer("location_id")
    .notNull()
    .references(() => hseLocationsTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  active: integer("active").notNull().default(1),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertHseLocationSchema = createInsertSchema(hseLocationsTable);
export const insertHseProjectSchema = createInsertSchema(hseProjectsTable);

export type HseLocation = typeof hseLocationsTable.$inferSelect;
export type HseProject = typeof hseProjectsTable.$inferSelect;
