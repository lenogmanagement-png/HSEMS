import { z } from "zod/v4";

/**
 * A nullable `date` column that is filled in by an HTML `<input type="date">`.
 *
 * Every form in the app holds its fields as strings and sends `""` for a date
 * the user never filled in. `createInsertSchema` types such a column as
 * `z.string().nullable()`, which accepts `""` happily — and Postgres then
 * rejects the write with `invalid input syntax for type date: ""`. The route
 * never sees a validation failure, so an ordinary save came back as a 500 and
 * the user saw nothing but "failed to save".
 *
 * An empty date input means "no date", so it is normalised to null here —
 * once, at the schema, rather than in every form and every route that writes
 * one of these columns.
 */
export const optionalDateInput = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v) => (typeof v === "string" && v.trim() === "" ? null : v));
