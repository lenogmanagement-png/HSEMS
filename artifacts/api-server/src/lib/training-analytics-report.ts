import * as XLSX from "xlsx";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { TrainingAnalytics } from "@workspace/db/hse-training-analytics";

export const REPORT_RULES = [
  "Cohort: all non-archived sessions on their current scheduled date matching every active filter; cancelled sessions remain in the denominator.",
  "Completion rate = completed / cohort sessions x 100. Planned monthly bars represent this cohort, including completed and cancelled sessions.",
  "Attendance: latest status per normalized identity per session; Present only; cancelled sessions excluded. Planned participants are estimates.",
  "Training hours: recorded end minus start for completed sessions. Missing or invalid duration makes the total Not Available.",
  "Actual man-hours require each confirmed participant attended duration; the current attendance system does not collect this field.",
  "Zero attendance means no confirmed records, not proof of zero participation. Sessions without attendance records are flagged.",
  "Overdue: current scheduled date before today (UTC), still Planned or Scheduled. Rescheduling uses the updated date.",
  "No participant identifiers or participant-level details are included in this management report.",
];
export function reportSections(
  data: TrainingAnalytics,
): { name: string; rows: (string | number)[][] }[] {
  const value = (v: unknown): string | number =>
    v === null || v === undefined
      ? "Not Available"
      : typeof v === "number"
        ? v
        : String(v);
  const rows = (items: object[]) =>
    items.length
      ? [
          Object.keys(items[0]),
          ...items.map((r) => Object.values(r).map(value)),
        ]
      : [["No records match the selected filters."]];
  return [
    {
      name: "Summary",
      rows: [
        ["LENOG", "HSE Training Analytics Report"],
        [
          "Reporting period",
          `${data.filters.year}${data.filters.month ? `-${String(data.filters.month).padStart(2, "0")}` : " (January - December)"}`,
        ],
        ...Object.entries(data.filters).map(([k, v]) => [k, value(v)]),
        ["As of (UTC)", data.asOf],
        ...Object.entries(data.kpis).map(([k, v]) => [k, value(v)]),
        ...Object.entries(data.quality).map(([k, v]) => [k, value(v)]),
        ...REPORT_RULES.map((rule) => ["Calculation rule", rule]),
      ],
    },
    { name: "Categories", rows: rows(data.categories) },
    { name: "Monthly statistics", rows: rows(data.monthly) },
    { name: "Projects", rows: rows(data.projectsBreakdown) },
    { name: "Completion status", rows: rows(data.statuses) },
    { name: "Top topics", rows: rows(data.topics) },
    {
      name: "Training records",
      rows: rows(data.records.map(({ id: _, ...r }) => r)),
    },
  ];
}
export function trainingExcel(data: TrainingAnalytics): Buffer {
  const book = XLSX.utils.book_new();
  for (const section of reportSections(data)) {
    const sheet = XLSX.utils.aoa_to_sheet(section.rows);
    sheet["!cols"] = Array.from(
      { length: Math.max(...section.rows.map((r) => r.length)) },
      () => ({ wch: 26 }),
    );
    XLSX.utils.book_append_sheet(book, sheet, section.name);
  }
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}
export async function trainingPdf(
  data: TrainingAnalytics,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("LENOG HSE Training Analytics Report");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  let page = pdf.addPage([842, 595]),
    y = 555;
  // Standard PDF font supports Latin-1; retain a visible replacement for unsupported glyphs.
  const safe = (s: string) => s.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
  const line = (s: string, heading = false) => {
    if (y < 45) {
      page = pdf.addPage([842, 595]);
      y = 555;
    }
    page.drawText(safe(s), {
      x: 32,
      y,
      size: heading ? 13 : 9,
      font,
      color: heading ? rgb(0.012, 0.443, 0.353) : rgb(0.12, 0.15, 0.14),
    });
    y -= heading ? 22 : 14;
  };
  const wrap = (s: string) => {
    let part = "";
    for (let word of safe(s).split(" ")) {
      if (part && font.widthOfTextAtSize(`${part} ${word}`, 9) > 770) {
        line(part);
        part = "";
      }
      while (font.widthOfTextAtSize(word, 9) > 770) {
        let length = word.length;
        while (font.widthOfTextAtSize(word.slice(0, length), 9) > 770) length--;
        line(word.slice(0, length));
        word = word.slice(length);
      }
      part += (part ? " " : "") + word;
    }
    if (part) line(part);
  };
  for (const section of reportSections(data)) {
    line(section.name, true);
    if (section.name === "Training records") {
      for (const r of data.records) {
        wrap(
          `${r.reference} | ${r.date} | ${r.title} | ${r.category} | ${r.project} | ${r.status}`,
        );
        wrap(
          `Confirmed attendances: ${r.confirmedAttendances} | Estimated participants: ${r.plannedParticipants ?? "Not Available"} | Training hours: ${r.trainingHours ?? "Not Available"} | Actual man-hours: ${r.manHours ?? "Not Available"}`,
        );
      }
      if (!data.records.length) wrap("No records match the selected filters.");
    } else for (const row of section.rows) wrap(row.join(" | "));
    y -= 10;
  }
  const pages = pdf.getPages();
  pages.forEach((p, i) =>
    p.drawText(`LENOG | HSE Training Analytics | ${i + 1} / ${pages.length}`, {
      x: 32,
      y: 20,
      font,
      size: 8,
    }),
  );
  return pdf.save();
}
