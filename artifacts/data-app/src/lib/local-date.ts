/**
 * Calendar date (YYYY-MM-DD) in the browser's own timezone.
 *
 * Use this instead of `date.toISOString().slice(0, 10)`, which reads the date
 * in UTC. In Malaysia (UTC+8) that returns yesterday for anything between
 * midnight and 8am, and turns a local midnight into the previous day at any
 * hour, so a form "defaulting to today" was silently dated a day early.
 */
export function localDateKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
