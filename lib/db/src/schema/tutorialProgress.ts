import { integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * The HSEMS tutorial's only saved data: one row per person per lesson they
 * finished. Lessons themselves run on dummy data in the browser and never
 * write a business record. Created by startup migration 026.
 */
export const tutorialProgressTable = pgTable(
  "tutorial_progress",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    lessonId: text("lesson_id").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.lessonId], name: "tutorial_progress_pkey" })],
);

export type TutorialProgress = typeof tutorialProgressTable.$inferSelect;
