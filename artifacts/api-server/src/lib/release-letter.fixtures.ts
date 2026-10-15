import { PDFDocument, StandardFonts } from "pdf-lib";
import type { TemplateBundle, TemplateProvider } from "./release-letter-pdf";

// These are clearly labelled test fixtures, never installed as official templates.
export async function fixture(type: 1 | 2): Promise<TemplateBundle> {
  const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < (type === 2 ? 2 : 1); i++) pdf.addPage([595.28, 841.89]).drawText("TEST ONLY - NOT AN OFFICIAL LENOG TEMPLATE", { x: 20, y: 820, size: 10, font });
  const fields: TemplateBundle["snapshot"]["fields"] = [
    { key: "reference", page: 0, x: 40, y: 770, width: 500, fontSize: 11 },
    { key: "letterDate", page: 0, x: 40, y: 745, width: 200, fontSize: 11 },
    { key: "effectiveDate", page: 0, x: 40, y: 720, width: 200, fontSize: 11 },
    { key: "effectivePeriod", page: 0, x: 40, y: 695, width: 200, fontSize: 11 },
    { key: "approverName", page: 0, x: 40, y: 170, width: 500, fontSize: 11 },
    { key: "approverPosition", page: 0, x: 40, y: 145, width: 500, fontSize: 11 },
    { key: "validityExpiry", page: 0, x: 40, y: 670, width: 200, fontSize: 11 },
  ];
  const personnel: NonNullable<TemplateBundle["snapshot"]["personnel"]> = { page: 0, y: 600, rowHeight: 25, capacity: 2, columns: [{ key: "number", x: 40, width: 30 }, { key: "fullName", x: 80, width: 190 }, { key: "icNumber", x: 280, width: 110 }, { key: "position", x: 400, width: 150 }] };
  if (type === 1) for (const [i, key] of (["fullName", "icNumber", "position"] as const).entries()) fields.push({ key, page: 0, x: 40, y: 600 - i * 30, width: 500, fontSize: 11 });
  return { pdf: Buffer.from(await pdf.save()), snapshot: { version: `test-${type}`, pdfFile: "test-only.pdf", sha256: "0".repeat(64), fields, ...(type === 2 ? { personnel, continuationPage: 1, continuation: { pdfFile: "test-only-continuation.pdf", sha256: "0".repeat(64), fields: [], personnel } } : {}), mainPageCount: 1, verifiedBy: "TEST FIXTURE", verifiedAt: "2026-10-15", referencePrefix: "TEST-ONLY", sequenceMode: "continuous" } };
}
export const fixtures: TemplateProvider = { config: async () => ({ ready: true, blockers: [], referencePrefix: "TEST-ONLY", sequenceMode: "continuous" }), get: fixture };

