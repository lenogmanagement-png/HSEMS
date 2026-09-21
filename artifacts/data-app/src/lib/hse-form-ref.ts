/**
 * Reference numbers for the controlled HSE forms.
 *
 * Format: `<form code>-YYMM_XXX` — two-digit year, two-digit month, an
 * underscore, then a three-digit running number. The year and month come from the record's own
 * date (the meeting date, the inspection date), not from today, so a form
 * filled in late still carries the number of the month it belongs to.
 *
 * XXX is the record's id. That makes the number stable and unique for the
 * life of the record — it can never be reassigned or collide — but it does
 * not restart at 001 each month, because the id is a single sequence across
 * the whole table. If the numbering has to restart monthly it would need to
 * be allocated and stored at creation time rather than derived here.
 */

export const HSE_FORM_CODES = {
  toolbox: "LENOG-ISO-HSE-F02",
  ppeInspection: "LENOG-ISO-HSE-F28",
  siteInspection: "LENOG-ISO-HSE-F05",
  scheduledWaste: "LENOG-ISO-HSE-F09",
  /** HSE meeting minutes — the Open Action Item meeting report. */
  meeting: "LENOG-ISO-HSE-F03",
  // Scheduled Waste module forms. PROVISIONAL numbers — not yet assigned in
  // the controlled document register; replace with the real codes once they
  // are. Each record's reference number derives from these.
  swLogbook: "LENOG-ISO-HSE-SW01",
  swInspection: "LENOG-ISO-HSE-SW02",
  swIncident: "LENOG-ISO-HSE-SW03",
  swAction: "LENOG-ISO-HSE-SW04",
} as const;

/**
 * `date` is an ISO date string (YYYY-MM-DD). A missing or unparseable date
 * falls back to today's year and month rather than producing a broken number.
 */
export function hseFormRefNo(code: string, date: string | null | undefined, id: number): string {
  const match = /^(\d{4})-(\d{2})/.exec(date ?? "");
  let yy: string;
  let mm: string;
  if (match) {
    yy = match[1].slice(2);
    mm = match[2];
  } else {
    const now = new Date();
    yy = String(now.getFullYear()).slice(2);
    mm = String(now.getMonth() + 1).padStart(2, "0");
  }
  return `${code}-${yy}${mm}_${String(id).padStart(3, "0")}`;
}
