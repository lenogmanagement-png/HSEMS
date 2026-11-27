import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  numeric,
  uniqueIndex,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
const metadata = () => ({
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
export const hseMatrixCategories = pgTable(
  "hse_matrix_job_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    ...metadata(),
  },
  (t) => [
    uniqueIndex("hse_matrix_category_name_unique")
      .on(sql`lower(btrim(${t.name}))`)
      .where(sql`${t.archivedAt} IS NULL`),
    check(
      "hse_matrix_category_name_check",
      sql`length(btrim(${t.name})) BETWEEN 1 AND 160`,
    ),
  ],
);
export const hseMatrixPositions = pgTable(
  "hse_matrix_positions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => hseMatrixCategories.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    ...metadata(),
  },
  (t) => [
    uniqueIndex("hse_matrix_position_name_unique")
      .on(t.categoryId, sql`lower(btrim(${t.name}))`)
      .where(sql`${t.archivedAt} IS NULL`),
    check(
      "hse_matrix_position_name_check",
      sql`length(btrim(${t.name})) BETWEEN 1 AND 160`,
    ),
  ],
);
export const hseMatrixTrainingTypes = pgTable(
  "hse_matrix_training_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    category: text("category").notNull().default(""),
    frequencyValue: numeric("frequency_value"),
    frequencyUnit: text("frequency_unit"),
    remarks: text("remarks").notNull().default(""),
    ...metadata(),
  },
  (t) => [
    uniqueIndex("hse_matrix_training_name_unique")
      .on(sql`lower(btrim(${t.name}))`)
      .where(sql`${t.archivedAt} IS NULL`),
    check(
      "hse_matrix_training_name_check",
      sql`length(btrim(${t.name})) BETWEEN 1 AND 160`,
    ),
    check(
      "hse_matrix_frequency_unit_check",
      sql`${t.frequencyUnit} IN ('no_expiry','months','years')`,
    ),
    check(
      "hse_matrix_frequency_complete_check",
      // Preserve the CASE rule without CASE: Publish's introspection currently
      // serializes that form as a malformed nested CHECK clause.
      sql`((${t.frequencyUnit} IS NULL OR ${t.frequencyUnit}='no_expiry') AND ${t.frequencyValue} IS NULL) OR (${t.frequencyUnit} IS NOT NULL AND ${t.frequencyUnit}<>'no_expiry' AND ${t.frequencyValue} IS NOT NULL AND ${t.frequencyValue}>0 AND ${t.frequencyValue}<=1000000)`,
    ),
  ],
);
export const hseMatrixRequirements = pgTable(
  "hse_matrix_requirements",
  {
    positionId: uuid("position_id")
      .notNull()
      .references(() => hseMatrixPositions.id, { onDelete: "restrict" }),
    trainingTypeId: uuid("training_type_id")
      .notNull()
      .references(() => hseMatrixTrainingTypes.id, { onDelete: "restrict" }),
    updatedBy: integer("updated_by")
      .notNull()
      .references(() => usersTable.id),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.positionId, t.trainingTypeId] })],
);
