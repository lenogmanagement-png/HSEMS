import {
  pgTable,
  integer,
  text,
  boolean,
  timestamp,
  uuid,
  serial,
  primaryKey,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { hsePpeItemsTable } from "./hsePpe";
import { hseManpowerTable } from "./hseManpower";
import { hseManpowerDatabaseTable } from "./hseManpowerDatabase";
export const hsePpeQrConfigTable = pgTable(
  "hse_ppe_qr_config",
  {
    id: integer("id").primaryKey(),
    token: text("token").notNull().unique(),
    active: boolean("active").notNull().default(false),
    publicUrl: text("public_url"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    updatedBy: integer("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [check("ppe_qr_single_config", sql`${t.id}=1`)],
);
export const hsePpeQrRequestsTable = pgTable(
  "hse_ppe_qr_requests",
  {
    id: uuid("id").primaryKey(),
    reference: text("reference").notNull().unique(),
    submissionId: uuid("submission_id").notNull().unique(),
    payloadHash: text("payload_hash").notNull(),
    workerName: text("worker_name").notNull(),
    identityEncrypted: text("identity_encrypted").notNull(),
    phoneEncrypted: text("phone_encrypted").notNull(),
    contractValue: text("contract_value").notNull(),
    contractLabel: text("contract_label").notNull(),
    contractSource: text("contract_source").notNull(),
    contractSourceId: integer("contract_source_id").notNull(),
    manpowerId: integer("manpower_id").references(() => hseManpowerTable.id, {
      onDelete: "restrict",
    }),
    manpowerDatabaseId: integer("manpower_database_id").references(
      () => hseManpowerDatabaseTable.id,
      { onDelete: "restrict" },
    ),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedBy: integer("confirmed_by"),
    confirmedByName: text("confirmed_by_name"),
    decisionReason: text("decision_reason"),
  },
  (t) => [
    check(
      "ppe_qr_request_status",
      sql`${t.status} IN ('pending','issued','rejected','cancelled')`,
    ),
    index("hse_ppe_qr_request_created_idx").on(t.createdAt),
    index("hse_ppe_qr_request_payload_idx").on(t.payloadHash, t.createdAt),
  ],
);
export const hsePpeQrLinesTable = pgTable(
  "hse_ppe_qr_lines",
  {
    requestId: uuid("request_id")
      .notNull()
      .references(() => hsePpeQrRequestsTable.id, { onDelete: "restrict" }),
    itemId: integer("item_id")
      .notNull()
      .references(() => hsePpeItemsTable.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.requestId, t.itemId] }),
    check("ppe_qr_line_quantity", sql`${t.quantity} BETWEEN 1 AND 1000`),
  ],
);
export const hsePpeQrAuditTable = pgTable("hse_ppe_qr_audit", {
  id: serial("id").primaryKey(),
  requestId: uuid("request_id").references(() => hsePpeQrRequestsTable.id, {
    onDelete: "restrict",
  }),
  action: text("action").notNull(),
  actorId: integer("actor_id"),
  actorName: text("actor_name"),
  detail: text("detail"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const hsePpeQrRateLimitsTable = pgTable("hse_ppe_qr_rate_limits", {
  key: text("key").primaryKey(),
  attempts: integer("attempts").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
