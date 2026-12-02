import { z } from "zod";
import type { ExpiryStatus } from "./hse-api";

const malaysiaDate = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit",
});

export function malaysiaDateISO(now = new Date()): string {
  const parts = malaysiaDate.formatToParts(now);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)!.value).join("-");
}

export function displayDate(date: string): string {
  return date.split("-").reverse().join("/");
}

export function parsePimsDate(input: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input.trim());
  if (!match || match[3] === "0000") return null;
  const date = `${match[3]}-${match[2]}-${match[1]}`;
  return z.string().date().safeParse(date).success ? date : null;
}

export function getOgspExpiryStatus(expiry: string | null, today: string): ExpiryStatus {
  if (!expiry) return "not_applicable";
  if (today > expiry) return "expired";
  const warningStart = new Date(`${expiry}T00:00:00Z`);
  const day = warningStart.getUTCDate();
  // Subtract from the expiry date and clamp to the last day of the target month.
  warningStart.setUTCDate(1);
  warningStart.setUTCMonth(warningStart.getUTCMonth() - 3);
  const endOfMonth = new Date(warningStart);
  endOfMonth.setUTCMonth(endOfMonth.getUTCMonth() + 1, 0);
  warningStart.setUTCDate(Math.min(day, endOfMonth.getUTCDate()));
  return today >= warningStart.toISOString().slice(0, 10) ? "expiring_soon" : "valid";
}

export function getPimsExpiryStatus(expiry: string | null, today: string): ExpiryStatus {
  if (!expiry) return "not_applicable";
  if (expiry < today) return "expired";
  const remaining = Date.parse(expiry) - Date.parse(today);
  return remaining <= 30 * 86400000 ? "expiring_soon" : "valid";
}
