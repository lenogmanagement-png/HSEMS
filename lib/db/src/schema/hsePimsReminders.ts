import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, pgTable, serial, text, timestamp, unique } from "drizzle-orm/pg-core";

export const hsePimsReminderSettingsTable = pgTable("hse_pims_reminder_settings", {
  id: integer("id").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
}, t => [check("hse_pims_reminder_settings_id_check", sql`${t.id} = 1`)]);

export const hsePimsReminderRecipientsTable = pgTable("hse_pims_reminder_recipients", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  phone: text("phone").notNull().unique("hse_pims_reminder_recipients_phone_key"),
  wantsWhatsApp: boolean("wants_whatsapp").notNull().default(false),
  whatsappOptedInAt: timestamp("whatsapp_opted_in_at", { withTimezone: true }),
});

export const hsePimsReminderHistoryTable = pgTable("hse_pims_reminder_history", {
  id: serial("id").primaryKey(),
  manpowerId: integer("manpower_id").notNull(),
  employeeName: text("employee_name").notNull(),
  expiryDate: date("expiry_date").notNull(),
  recipientId: integer("recipient_id").notNull(),
  recipientName: text("recipient_name").notNull(),
  recipientPhone: text("recipient_phone").notNull(),
  milestone: integer("milestone").notNull(),
  status: text("status", { enum: ["pending", "successful", "failed"] }).notNull().default("pending"),
  providerMessageId: text("provider_message_id").unique("hse_pims_reminder_history_provider_message_id_key"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  foreignKey({
    name: "hse_pims_reminder_history_recipient_id_fkey", columns: [t.recipientId],
    foreignColumns: [hsePimsReminderRecipientsTable.id],
  }),
  check("hse_pims_reminder_history_milestone_check", sql`${t.milestone} IN (30, 14, 7, 0)`),
  check("hse_pims_reminder_history_status_check", sql`${t.status} IN ('pending', 'successful', 'failed')`),
  unique("hse_pims_reminder_history_manpower_id_expiry_date_recipient_key").on(t.manpowerId, t.expiryDate, t.recipientId, t.milestone),
  index("pims_reminder_history_status_idx").on(t.status, t.updatedAt.desc(), t.id.desc()),
]);
