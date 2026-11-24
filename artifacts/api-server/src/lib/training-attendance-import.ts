import { createHash, randomBytes } from "node:crypto";
import * as XLSX from "xlsx";
import PizZip from "pizzip";
import {
  trainingAttendeeInputSchema,
  TRAINING_ATTENDANCE_STATUSES,
} from "@workspace/db/hse-training";
import { AttendanceError } from "./hse-training-attendance";

export const IMPORT_COLUMNS = [
  "Full Name",
  "NRIC / Passport",
  "Company",
  "Position",
  "Participant Type",
  "Attendance Status",
];
export const fileDigest = (file: Buffer) =>
  createHash("sha256").update(file).digest("hex");
export const newImportProof = () => randomBytes(32).toString("hex");
export function parseAttendanceFile(buffer: Buffer, filename: string) {
  if (!buffer.length || buffer.length > 2 * 1024 * 1024)
    throw new AttendanceError(400, "Upload a non-empty file up to 2 MB.");
  const excel = /\.xlsx$/i.test(filename);
  if (!excel && !/\.csv$/i.test(filename))
    throw new AttendanceError(
      400,
      "Only .xlsx and .csv attendance files are permitted.",
    );
  let workbook: XLSX.WorkBook;
  try {
    if (excel) {
      if (buffer.readUInt16LE(0) !== 0x4b50) throw new Error();
      const zip = new PizZip(buffer);
      let expanded = 0;
      for (const entry of Object.values(zip.files)) {
        expanded +=
          (entry as unknown as { _data?: { uncompressedSize?: number } })._data
            ?.uncompressedSize || 0;
      }
      if (
        expanded > 12 * 1024 * 1024 ||
        !zip.file("xl/workbook.xml") ||
        Object.keys(zip.files).some((n) => /vbaProject|externalLinks/i.test(n))
      )
        throw new Error();
      workbook = XLSX.read(buffer, {
        type: "buffer",
        cellFormula: true,
        sheetRows: 1003,
      });
    } else {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw new Error();
      workbook = XLSX.read(text, {
        type: "string",
        raw: true,
        sheetRows: 1003,
      });
    }
  } catch {
    throw new AttendanceError(
      400,
      "Unable to read this file. Use the CSV or Excel template (no macros or external links).",
    );
  }
  if (workbook.SheetNames.length !== 1)
    throw new AttendanceError(
      400,
      "Use a workbook containing one attendance worksheet.",
    );
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
  if (range.e.r > 1000 || range.e.c > 5 || range.s.r !== 0 || range.s.c !== 0)
    throw new AttendanceError(
      400,
      "Use the six template columns and at most 1,000 participant rows.",
    );
  const headers = IMPORT_COLUMNS.map((_, c) =>
    String(sheet[XLSX.utils.encode_cell({ r: 0, c })]?.v ?? "").trim(),
  );
  if (headers.some((h, i) => h !== IMPORT_COLUMNS[i]))
    throw new AttendanceError(
      400,
      `Required columns in order: ${IMPORT_COLUMNS.join(", ")}.`,
    );
  const seen = new Set<string>();
  const rows = [];
  for (let r = 1; r <= range.e.r; r++) {
    const cells = IMPORT_COLUMNS.map(
      (_, c) => sheet[XLSX.utils.encode_cell({ r, c })],
    );
    const values = cells.map((c) => String(c?.v ?? "").trim());
    if (values.every((v) => !v) && !cells.some((c) => c?.f)) continue;
    const [name, identification, company, position, participantType, status] =
      values;
    const parsed = trainingAttendeeInputSchema.safeParse({
      name,
      identification,
      company,
      position,
      participantType,
    });
    let error =
      cells.some((c) => c?.f) || values.some((v) => /^[=+\-@]/.test(v))
        ? "Formulas and formula-like values are not permitted."
        : "";
    if (!error && !parsed.success)
      error = parsed.error.issues
        .map((i) => `${String(i.path[0])}: ${i.message}`)
        .join("; ");
    if (
      !error &&
      !TRAINING_ATTENDANCE_STATUSES.includes(
        status as (typeof TRAINING_ATTENDANCE_STATUSES)[number],
      )
    )
      error =
        "Attendance Status must be Present, Absent, Pending or Cancelled.";
    const participant = parsed.success ? parsed.data : null;
    const duplicate = !!participant && seen.has(participant.identification);
    if (participant && !error) seen.add(participant.identification);
    rows.push({
      row: r + 1,
      participant,
      name,
      status: status as (typeof TRAINING_ATTENDANCE_STATUSES)[number],
      state: error
        ? ("invalid" as const)
        : duplicate
          ? ("duplicate" as const)
          : ("valid" as const),
      message:
        error ||
        (duplicate ? "Repeated participant in this file." : "Ready to import."),
    });
  }
  if (!rows.length)
    throw new AttendanceError(400, "The file has no participant records.");
  return rows;
}
