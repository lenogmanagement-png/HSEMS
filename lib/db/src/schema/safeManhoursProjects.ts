import {
  pgTable,
  serial,
  integer,
  text,
  boolean,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { hseLocationsTable } from "./hseReference";
import { z } from "zod/v4";

/**
 * A row of the Safe Manhours grid.
 *
 * Two things share this table, because to the grid they are the same thing —
 * a line you enter manhours against:
 *
 *  - `contractId` set  → the row mirrors a master contract from Contract
 *    Management. The contract's own name, term and cancellation still come
 *    from `contracts`; this row only carries the HSE-side annotations, so
 *    nothing here can contradict the Operation module's record of the
 *    contract. One row per contract, enforced by the unique below.
 *  - `contractId` null → an **External Project Register** entry: work with no
 *    Contract Management record (HQ, shared facilities, client projects run
 *    outside Operation's contracts). Inside HSE these behave as parent
 *    contracts of their own — they appear on this grid and in Manpower Entry
 *    Monitoring's contract picker — which is why they carry the same
 *    identifying fields a master contract does (plant, client, reference,
 *    contract term) rather than a bare name. `name` is the Project
 *    Description, and is required in that case.
 *
 *    Registering and editing one is restricted to HSE super admins; the
 *    annotation fields below stay open to anyone holding the module, because
 *    they are grid working notes rather than the project's identity. Both
 *    gates live in routes/hseExternalProjects.ts and routes/safeManhours.ts.
 *
 *    They live here rather than in a table of their own so that a registered
 *    project is a grid line by construction: `safe_manhours.project_id`
 *    already keys entries to these rows, and the grid, the backlog dialog and
 *    the import all address a row as `p<id>` today. A separate table would
 *    have meant a third kind of key through all of that for no gain.
 *
 * projectStatus is deliberately separate from `contracts.cancelled`: this is
 * HSE's view of whether the work is running, and is editable only by an HSE
 * super admin (enforced in routes/safeManhours.ts). Postgres allows many
 * NULLs in a unique index, so the unique constrains linked rows only and
 * leaves HSE-added rows free to repeat.
 */

export const SAFE_MANHOURS_PROJECT_STATUSES = [
  "ongoing",
  "onhold",
  "cancelled",
  "completed",
] as const;

export const safeManhoursProjectsTable = pgTable(
  "safe_manhours_projects",
  {
    id: serial("id").primaryKey(),

    contractId: integer("contract_id"),
    /** Project Description on the register; the row's title on the grid. */
    name: text("name"),

    // Register identity — External Project Register entries only, and the
    // reason they can stand in for a master contract inside HSE. All nullable
    // at the database level: the required-ness belongs to the register form
    // (see insertExternalProjectSchema), not to rows that only ever carry
    // annotations for a Contract Management contract.
    plant: text("plant"),
    client: text("client"),
    /** The client's own reference for the project — its CTR-number equivalent. */
    projectReference: text("project_reference"),
    contractStartDate: text("contract_start_date"),
    contractEndDate: text("contract_end_date"),

    /**
     * Taken off the Safe Manhours grid.
     *
     * HSE cannot delete a Contract Management contract — it is Operation's
     * record — but the grid is HSE's own working list, and a contract nobody
     * here reports hours against is noise on it. Hiding is the delete for
     * those rows: the contract is untouched, and the row can be restored.
     *
     * Register entries are deleted outright instead (they are HSE's own
     * records), so this is only ever set on a row with a `contractId`.
     * Hiding is refused while manhours are recorded against the row — losing
     * safety statistics is not a side effect of tidying a list.
     */
    hidden: boolean("hidden").notNull().default(false),

    /**
     * The site this contract/project is at, from the HSE Location Register.
     *
     * Additive and nullable beside the free-text `location` below, which is
     * what the grid captured before the register existed: rows keyed in then
     * keep reading exactly as they did, and reads prefer this link where it
     * is set. It is also what "Active Sites" counts — distinct sites across
     * the rows that are still running — so the same site attached to five
     * live contracts is one site, not five.
     */
    locationId: integer("location_id").references(() => hseLocationsTable.id, {
      onDelete: "set null",
    }),
    location: text("location"),
    subLocation: text("sub_location"),
    projectStatus: text("project_status").notNull().default("ongoing"),
    remark: text("remark"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    oneRowPerContract: unique().on(table.contractId),
  }),
);

export const insertSafeManhoursProjectSchema = createInsertSchema(
  safeManhoursProjectsTable,
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    projectStatus: z.enum(SAFE_MANHOURS_PROJECT_STATUSES).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.contractId == null && !val.name?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["name"],
        message: "Name is required for a contract not linked to Contract Management",
      });
    }
  });

/**
 * Registering an external project, as opposed to annotating a grid row.
 *
 * Every identifying field is required here even though the columns are
 * nullable — a register entry with no client or no term cannot stand in for a
 * contract in the places that consume it. `contractId` is never accepted: a
 * row that mirrors a Contract Management contract is not a register entry.
 */
export const insertExternalProjectSchema = z.object({
  name: z.string().trim().min(1, "Project description is required"),
  plant: z.string().trim().min(1, "Plant is required"),
  client: z.string().trim().min(1, "Client is required"),
  projectReference: z.string().trim().min(1, "Project reference is required"),
  contractStartDate: z.string().trim().min(1, "Contract start date is required"),
  contractEndDate: z.string().trim().min(1, "Contract end date is required"),
  projectStatus: z.enum(SAFE_MANHOURS_PROJECT_STATUSES).optional(),
  location: z.string().trim().nullish(),
  subLocation: z.string().trim().nullish(),
  remark: z.string().trim().nullish(),
});

export type InsertExternalProject = z.infer<typeof insertExternalProjectSchema>;

export type InsertSafeManhoursProject = z.infer<
  typeof insertSafeManhoursProjectSchema
>;
export type SafeManhoursProject =
  typeof safeManhoursProjectsTable.$inferSelect;
