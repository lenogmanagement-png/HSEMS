import {
  parseDate,
  parseYesNo,
  type ImportColumn,
} from "@/components/hse-import-dialog";
import type { UserRole } from "@/lib/auth-api";

/**
 * Column specs for the five HSE record modules' spreadsheet imports.
 *
 * Kept together rather than beside each page so the templates stay
 * consistent with one another — same date handling, same required-field
 * marking, same ordering convention (identifying fields first, since the
 * dialog previews the first four columns and labels failures by the first).
 */

/**
 * Who may import. Deliberately narrower than who may create records by hand:
 * a bad import writes hundreds of rows in one click, so it stops at the two
 * super admin roles — the same pair that may delete a UAUC report.
 */
export function canImportHse(role: UserRole | undefined): boolean {
  return role === "super_admin" || role === "hse_super_admin";
}

/**
 * "UA" / "UC" as the form offers them, but also the spelled-out versions
 * people type into a spreadsheet. Anything unrecognised becomes null rather
 * than a guess — the server then rejects the row, which is the right outcome
 * for a required field nobody can read.
 */
const parseObservationType = (v: string): string | null => {
  const s = v.trim().toLowerCase();
  if (!s) return null;
  if (s === "ua" || s.includes("act")) return "unsafe_act";
  if (s === "uc" || s.includes("condition")) return "unsafe_condition";
  return null;
};

export const UAUC_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "observationDate",
    label: "Observation Date*",
    example: "2026-08-01",
    required: true,
    parse: parseDate,
  },
  { key: "company", label: "Company*", example: "Lenog", required: true },
  { key: "reporter", label: "Reporter*", example: "Ahmad", required: true },
  {
    key: "location",
    label: "Location*",
    example: "PCMSB Plant 1",
    required: true,
  },
  {
    key: "subLocation",
    label: "Sub Location",
    example: "Level 3 walkway",
  },
  {
    key: "activityDuringObservation",
    label: "Activity During Observation*",
    example: "Scaffolding erection",
    required: true,
  },
  {
    key: "observation",
    label: "Observation*",
    example: "Worker not wearing full body harness",
    required: true,
  },
  {
    key: "classification",
    label: "Type of Observation (UA/UC)*",
    example: "UA",
    required: true,
    parse: parseObservationType,
  },
  {
    key: "caseSpecific",
    label: "Case Specific",
    example: "Working at Height",
  },
  { key: "gaps", label: "Gaps", example: "HARNESS" },
  {
    key: "stopWork",
    label: "Stop Work (Yes/No)",
    example: "No",
    parse: parseYesNo,
  },
  {
    key: "correctiveActionImmediate",
    label: "Corrective Action",
    example: "Briefed and harness issued",
  },
  { key: "status", label: "Status (open/closed)", example: "open" },
  {
    key: "dateReportClosed",
    label: "Date Report Closed",
    example: "",
    parse: parseDate,
  },
];

export const INCIDENT_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "incidentDate",
    label: "Incident Date*",
    example: "2026-08-01",
    required: true,
    parse: parseDate,
  },
  {
    key: "incidentType",
    label: "Incident Type*",
    example: "Near Miss",
    required: true,
  },
  {
    key: "location",
    label: "Location*",
    example: "PCMSB Plant 1",
    required: true,
  },
  {
    key: "description",
    label: "Description*",
    example: "Dropped object from height",
    required: true,
  },
  { key: "severity", label: "Severity (low/medium/high)", example: "low" },
  { key: "referenceNo", label: "Reference No", example: "INC-2026-001" },
  { key: "projectName", label: "Project Name", example: "PCMSB Turnaround 2026" },
  { key: "incidentTime", label: "Time", example: "0930" },
  {
    key: "personnelInvolved",
    label: "Personnel Involved",
    example: "Ahmad bin Ali",
  },
  {
    key: "activityPerformed",
    label: "Activity / Task Being Performed",
    example: "Scaffolding dismantling",
  },
  {
    key: "propertyInvolved",
    label: "Property/Equipment/Tools/Asset Involved",
    example: "",
  },
  { key: "injuries", label: "Any Injuries (state where)", example: "" },
  { key: "investigator", label: "Investigator", example: "Suriati" },
  {
    key: "immediateAction",
    label: "Immediate Action",
    example: "Area cordoned off",
  },
  {
    key: "correctiveAction",
    label: "Corrective Action",
    example: "Barricade extended",
  },
  {
    key: "preventiveAction",
    label: "Preventive Action",
    example: "Added to pre-job briefing",
  },
  { key: "status", label: "Status (open/closed)", example: "open" },
];

export const WEEKLY_ACTIVITY_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "activityDate",
    label: "Activity Date*",
    example: "2026-08-01",
    required: true,
    parse: parseDate,
  },
  {
    key: "activity",
    label: "Activity*",
    example: "Monthly HSE walkabout",
    required: true,
  },
  { key: "activityTime", label: "Time", example: "0800" },
  { key: "personInCharge", label: "Person In Charge", example: "Ahmad" },
  { key: "location", label: "Location", example: "PCMSB Plant 1" },
];

/**
 * A briefing covers several topics and several people, and a spreadsheet cell
 * holds one value — so both are entered as one cell each and split here.
 * Semicolons rather than commas because company names contain commas
 * ("Sdn Bhd, Berhad") and a Malaysian name occasionally does too.
 */
const parseList = (v: string): string[] =>
  v
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Participants, as "Name | NRIC | Position | Company", one person per
 * semicolon. Everything after the name is optional and may simply be left
 * off — the common case when backfilling an old paper sheet is a bare list of
 * names, and the server accepts a participant with nothing but one.
 */
const parseParticipants = (v: string) =>
  parseList(v).map((entry) => {
    const [name, nric, position, company] = entry.split("|").map((f) => f.trim());
    return {
      name,
      nric: nric || null,
      position: position || null,
      company: company || null,
    };
  });

/**
 * One row per meeting. Imports go through the manual-entry endpoint, so a
 * backfilled briefing lands closed to QR sign-in exactly as a hand-typed one
 * does.
 */
export const TOOLBOX_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "meetingDate",
    label: "Meeting Date*",
    example: "2026-08-01",
    required: true,
    parse: parseDate,
  },
  {
    key: "topics",
    label: "Topics* (separate with ;)",
    example: "Working at height; Hot work permit",
    required: true,
    parse: parseList,
  },
  { key: "location", label: "Location", example: "PCMSB Plant 1" },
  { key: "subLocation", label: "Sub Location", example: "Workshop" },
  { key: "meetingTime", label: "Time", example: "0700" },
  { key: "ledBy", label: "Led By", example: "Ahmad" },
  { key: "wlWs", label: "WL / WS", example: "Rahim" },
  { key: "title", label: "Title", example: "Daily Attendance Form / TBM" },
  {
    key: "otherTopics",
    label: "Other Topics",
    example: "Reminder on muster point change",
  },
  {
    key: "attendees",
    label: "Participants (Name | NRIC | Position | Company; …)",
    example:
      "Ahmad Bin Ali | 900101-10-1234 | Welder | Lenog; Siti Nurhaliza",
    parse: parseParticipants,
  },
];

export const INSPECTION_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "inspectionDate",
    label: "Inspection Date*",
    example: "2026-08-01",
    required: true,
    parse: parseDate,
  },
  {
    key: "workActivity",
    label: "Work Activity*",
    example: "Hot work at Unit 3",
    required: true,
  },
  {
    key: "finding",
    label: "Finding*",
    example: "Fire extinguisher not inspected",
    required: true,
  },
  {
    key: "result",
    label: "Result*",
    example: "Non-compliance",
    required: true,
  },
  {
    key: "inspectionType",
    label: "Inspection Type*",
    example: "Site Inspection",
    required: true,
  },
  { key: "type", label: "Type (routine/adhoc)", example: "routine" },
  { key: "location", label: "Location", example: "PCMSB Plant 1" },
  { key: "subLocation", label: "Sub Location", example: "U-500 F-551" },
  { key: "inspectedBy", label: "Inspected By", example: "Ahmad" },
  {
    key: "correctiveActionImmediate",
    label: "Corrective Action",
    example: "Extinguisher replaced",
  },
  {
    key: "correctiveActionDueDate",
    label: "Corrective Action Due",
    example: "",
    parse: parseDate,
  },
  {
    key: "preventiveAction",
    label: "Preventive Action",
    example: "Added to monthly check",
  },
  {
    key: "preventiveActionDueDate",
    label: "Preventive Action Due",
    example: "",
    parse: parseDate,
  },
];

/**
 * Accepts the labels people actually type — "Working at Height", "WAH",
 * "Confined Space" — and falls back to plant entry, the specification that
 * demands no specialty certificate and so can never fail validation on a
 * field the importer never asked about.
 */
const parseSpecification = (v: string): string => {
  const s = v.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s.startsWith("w") && s.includes("h")) return "wah";
  if (s.includes("confined")) return "confined_space";
  if (s === "all") return "all";
  return "plant_entry";
};

export const HSE_MANPOWER_IMPORT_COLUMNS: readonly ImportColumn[] = [
  { key: "name", label: "Full Name*", example: "Ahmad bin Ali", required: true },
  { key: "nric", label: "NRIC*", example: "880101-12-5501", required: true },
  { key: "phone", label: "Phone*", example: "012-3456789", required: true },
  { key: "position", label: "Position*", example: "Scaffolder", required: true },
  {
    key: "specification",
    label: "Specification*",
    example: "Plant Entry",
    required: true,
    parse: parseSpecification,
  },
  {
    // The CTR number, matching what the picker stores. The register displays
    // the contract's description against it, so importing a description here
    // instead means the value has nothing to resolve against and shows as
    // typed — usable, but it will not group or filter with the rest.
    key: "contractAttachedTo",
    label: "Contract Attached To (CTR number)",
    example: "CTR-00024937",
  },
  // The five PIMS inputs. Blank is allowed at import — the record simply
  // reads as Incomplete until the certificate is filled in — but the
  // specialty dates below are enforced by the server for their spec.
  { key: "ogspValidity", label: "OGSP Validity", example: "2027-01-31", parse: parseDate },
  { key: "cidbValidity", label: "CIDB Validity", example: "2027-01-31", parse: parseDate },
  { key: "medicalValidity", label: "Medical Validity", example: "2027-01-31", parse: parseDate },
  { key: "eVettingValidity", label: "E-Vetting Validity", example: "2027-01-31", parse: parseDate },
  { key: "safetyBriefingValidity", label: "Safety Briefing Validity", example: "2027-01-31", parse: parseDate },
  { key: "wahValidity", label: "WAH Validity", example: "", parse: parseDate },
  { key: "confinedSpaceValidity", label: "Confined Space Validity", example: "", parse: parseDate },
  { key: "shocValidity", label: "SHOC Validity", example: "", parse: parseDate },
  { key: "workLeaderValidity", label: "Work Leader Validity", example: "", parse: parseDate },
  { key: "receivingAuthorityValidity", label: "Receiving Authority Validity", example: "", parse: parseDate },
];

export const BOC_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "bocDate",
    label: "BOC Date*",
    example: "2026-08-01",
    required: true,
    parse: parseDate,
  },
  {
    key: "workerName",
    label: "Worker Name*",
    example: "Ahmad bin Ali",
    required: true,
  },
  {
    key: "workerIc",
    label: "Worker IC*",
    example: "880101-12-5501",
    required: true,
  },
  { key: "area", label: "Area*", example: "Plant 1", required: true },
  { key: "unit", label: "Unit*", example: "Unit 3", required: true },
  {
    key: "location",
    label: "Location*",
    example: "Compressor deck",
    required: true,
  },
  { key: "bocTime", label: "BOC Time*", example: "0900", required: true },
  {
    key: "behaviour",
    label: "Behaviour*",
    example: "Safe — correct PPE worn",
    required: true,
  },
  {
    key: "category",
    label: "Category*",
    example: "PPE",
    required: true,
  },
  { key: "rate", label: "Rate (Low/Moderate/Minor/Major)", example: "Low" },
  { key: "findings", label: "Findings", example: "Harness not clipped" },
  {
    key: "action",
    label: "Action (PCM to worker)",
    example: "Briefed and corrected on the spot",
  },
];

/* ── Safe manhours ────────────────────────────────────────────────────── */

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/**
 * A month number from whatever the sheet calls it — "3", "Mar", "March",
 * "MAC" (the Malay abbreviation). Returns null rather than guessing, which the
 * required-field check then reports against the row.
 */
export const parseMonth = (v: string): number | null => {
  const raw = v.trim().toLowerCase();
  if (!raw) return null;
  if (/^\d{1,2}$/.test(raw)) {
    const n = Number(raw);
    return n >= 1 && n <= 12 ? n : null;
  }
  // Malay abbreviations that do not share a prefix with the English name.
  if (raw.startsWith("ogo")) return 8;
  if (raw.startsWith("mac")) return 3;
  if (raw.startsWith("dis")) return 12;
  const i = MONTH_NAMES.findIndex((m) => m.startsWith(raw.slice(0, 3)));
  return i === -1 ? null : i + 1;
};

/**
 * The stored workforce value. "Internal" is what the grid labels `full_time`
 * — the stored value predates the label — so the sheet's own word is accepted
 * either way round.
 */
export const parseWorkforceType = (v: string): string | null => {
  const raw = v.trim().toLowerCase().replace(/[\s_-]/g, "");
  if (!raw) return null;
  if (raw.startsWith("intern") || raw.startsWith("fulltime") || raw === "fte")
    return "full_time";
  if (raw.startsWith("contract")) return "contract";
  if (raw.startsWith("free")) return "freelance";
  return null;
};

/**
 * Safe manhours, one row per contract / month / workforce type — the shape the
 * figures are stored in, rather than the 12-column grid they are displayed in.
 *
 * A wide sheet with a column per month would be closer to the printed return,
 * but it cannot carry the workforce split without becoming 36 columns, and a
 * long sheet is what a spreadsheet can actually be filtered and totalled in.
 *
 * The endpoint behind this is an upsert on (contract, year, month, workforce),
 * so re-importing a corrected file overwrites those figures rather than
 * doubling them.
 */
export const SAFE_MANHOURS_IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: "contract",
    label: "Contract (CTR number or name)*",
    example: "CTR-00024937",
    required: true,
  },
  { key: "year", label: "Year*", example: "2024", required: true },
  {
    key: "month",
    label: "Month*",
    example: "Mar",
    required: true,
    parse: parseMonth,
  },
  {
    key: "workforceType",
    label: "Workforce (Internal/Contract/Freelance)*",
    example: "Contract",
    required: true,
    parse: parseWorkforceType,
  },
  { key: "manhours", label: "Manhours*", example: "1840", required: true },
];
