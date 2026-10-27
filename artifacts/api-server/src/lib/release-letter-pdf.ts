import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { PDFDocument, StandardFonts, rgb, degrees } from "pdf-lib";
import { z } from "zod/v4";
import { ARTIFACT_ROOT } from "./paths";
import { checkConverter, docxBundle, renderDocx } from "./release-letter-docx";
import type { ReleaseLetterDocument } from "./release-letter-document";
import type { ReleaseSignature } from "./release-letter-signatures";

const field = z.object({ key: z.enum(["reference", "letterDate", "effectiveDate", "effectivePeriod", "validityExpiry", "fullName", "icNumber", "position", "approverName", "approverPosition"]), page: z.number().int().min(0), x: z.number().min(0), y: z.number().min(0), width: z.number().positive(), fontSize: z.number().min(8).max(16).default(11) });
const personnel = z.object({ page: z.number().int().min(0), y: z.number().min(0), rowHeight: z.number().min(16), capacity: z.number().int().min(1).max(50), columns: z.array(z.object({ key: z.enum(["number", "fullName", "icNumber", "position"]), x: z.number().min(0), width: z.number().positive() })).min(4).max(4) });
const template = z.object({ version: z.string().min(1), pdfFile: z.string().min(1), sha256: z.string().regex(/^[a-f0-9]{64}$/), fields: z.array(field), personnel: personnel.optional(), continuation: z.object({ pdfFile: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/), fields: z.array(field), personnel }).optional() });
const manifestSchema = z.object({
  verifiedBy: z.string().trim().min(1), verifiedAt: z.string().min(1),
  referencePrefix: z.string().regex(/^[A-Z0-9][A-Z0-9/-]{2,79}$/),
  sequenceMode: z.enum(["continuous", "monthly"]),
  effectivePeriodConvention: z.literal("inclusive_calendar_days"),
  templates: z.object({ "1": template, "2": template }),
});
export type TemplateSnapshot = z.infer<typeof template> & { format?: "docx-v1"; mainPageCount: number; continuationPage?: number; verifiedBy: string; verifiedAt: string; referencePrefix: string; sequenceMode: "continuous" | "monthly" };
export type TemplateBundle = { snapshot: TemplateSnapshot; pdf: Buffer };
export interface TemplateProvider {
  config(): Promise<{ ready: boolean; blockers: string[]; requiresRunningNumber?: boolean; referencePrefix?: string; sequenceMode?: string }>;
  get(type: 1 | 2): Promise<TemplateBundle>;
}
export class TemplateUnavailable extends Error {}

export const DRAFT_LABEL = "DRAFT – NOT FOR OFFICIAL USE";

async function markPdf(pdf: PDFDocument, value: string) {
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const page of pdf.getPages()) {
    if (value === DRAFT_LABEL) {
      // Use only the top margin; preserve the letterhead and all body content.
      const size = 8;
      page.drawText(value, { x: (page.getWidth() - font.widthOfTextAtSize(value, size)) / 2, y: page.getHeight() - 14, size, font, color: rgb(.35, .35, .35) });
    } else {
      // Voided letters must remain unmistakable, including stored issued PDFs.
      page.drawText(value, { x: 80, y: 390, size: 38, font, color: rgb(.7, .1, .1), opacity: .35, rotate: degrees(30) });
    }
  }
}

export class OfficialTemplateProvider implements TemplateProvider {
  constructor(private directory = path.resolve(ARTIFACT_ROOT, "../../server/templates/release-letters")) {}
  private async legacy() { return fs.access(path.join(this.directory, "manifest.json")).then(() => true, () => false); }
  private async read() {
    try { return manifestSchema.parse(JSON.parse(await fs.readFile(path.join(this.directory, "manifest.json"), "utf8"))); }
    catch { throw new TemplateUnavailable("Original Release Letter Templates 1 and 2, the official reference code, and a verified template manifest are required."); }
  }
  private async file(name: string, hash: string) {
    const resolved = path.resolve(this.directory, name);
    if (!resolved.startsWith(path.resolve(this.directory) + path.sep)) throw new TemplateUnavailable("Template path is invalid");
    const data = await fs.readFile(resolved);
    if (createHash("sha256").update(data).digest("hex") !== hash) throw new TemplateUnavailable("An official template has changed since verification");
    return data;
  }
  async config() {
    try {
      if (!await this.legacy()) {
        await this.get(1); await this.get(2); await checkConverter();
        return { ready: true, blockers: [], requiresRunningNumber: true };
      }
      const m = await this.read();
      await this.get(1); await this.get(2);
      return { ready: true, blockers: [], referencePrefix: m.referencePrefix, sequenceMode: m.sequenceMode };
    } catch (error) { return { ready: false, blockers: [(error as Error).message] }; }
  }
  async get(type: 1 | 2): Promise<TemplateBundle> {
    if (!await this.legacy()) return docxBundle(this.directory, type);
    const m = await this.read(); const t = m.templates[String(type) as "1" | "2"];
    const required = ["reference", "letterDate", "effectiveDate", "effectivePeriod", "validityExpiry", "approverName", "approverPosition", ...(type === 1 ? ["fullName", "icNumber", "position"] : [])];
    if (required.some(key => !t.fields.some(f => f.key === key))) throw new TemplateUnavailable("The verified template must map every required letter field separately");
    const combined = await PDFDocument.load(await this.file(t.pdfFile, t.sha256));
    const mainPageCount = combined.getPageCount();
    const snapshot: TemplateSnapshot = { ...t, mainPageCount, verifiedBy: m.verifiedBy, verifiedAt: m.verifiedAt, referencePrefix: m.referencePrefix, sequenceMode: m.sequenceMode };
    if (type === 2 && !t.personnel) throw new TemplateUnavailable("Template 2 needs the verified numbered personnel table mapping");
    if (t.personnel && new Set(t.personnel.columns.map(c => c.key)).size !== 4) throw new TemplateUnavailable("The personnel table needs number, full name, IC and position columns");
    if (t.fields.some(f => f.page >= mainPageCount) || (t.personnel && t.personnel.page >= mainPageCount)) throw new TemplateUnavailable("A template mapping names a missing page");
    if (t.continuation && new Set(t.continuation.personnel.columns.map(c => c.key)).size !== 4) throw new TemplateUnavailable("The continuation page needs all four personnel columns");
    if (t.continuation) {
      const extra = await PDFDocument.load(await this.file(t.continuation.pdfFile, t.continuation.sha256));
      if (extra.getPageCount() !== 1) throw new TemplateUnavailable("The official continuation template must have one page");
      const [page] = await combined.copyPages(extra, [0]);
      snapshot.continuationPage = combined.getPageCount(); combined.addPage(page);
    }
    for (const page of combined.getPages()) {
      const { width, height } = page.getSize();
      if (Math.abs(width - 595.28) > 3 || Math.abs(height - 841.89) > 3) throw new TemplateUnavailable("Official templates must use portrait A4 pages");
    }
    return { snapshot, pdf: Buffer.from(await combined.save()) };
  }
}

export async function renderReleaseLetter(bundle: TemplateBundle, document: ReleaseLetterDocument, reference: string | null, watermark?: string, signature?: ReleaseSignature): Promise<Buffer> {
  if (signature && watermark) throw new TemplateUnavailable("Unissued and watermarked letters cannot receive a handwritten signature.");
  if (bundle.snapshot.format === "docx-v1") {
    const bytes = await renderDocx(bundle, document, reference, signature);
    return watermark ? watermarkIssuedPdf(bytes, watermark) : bytes;
  }
  if (signature) throw new TemplateUnavailable("Handwritten signatures require the official Word template signature section.");
  for (const key of ["approverName", "approverPosition"] as const) {
    if (document[key] && !bundle.snapshot.fields.some(f => f.key === key)) {
      throw new TemplateUnavailable("The approved template needs an approver name and position mapping in its signature section. Return the letter to Draft and approve it with the updated template.");
    }
  }
  const original = await PDFDocument.load(bundle.pdf);
  const output = await PDFDocument.create();
  for (const page of await output.copyPages(original, Array.from({ length: bundle.snapshot.mainPageCount }, (_, i) => i))) output.addPage(page);
  const font = await output.embedFont(StandardFonts.Helvetica);
  const text = (pageIndex: number, value: string, x: number, y: number, width: number, preferred = 11) => {
    const page = output.getPage(pageIndex);
    if (!page || x + width > page.getWidth() || y < 10 || y > page.getHeight()) throw new TemplateUnavailable("Template field falls outside its page");
    let size = preferred;
    try { while (size > 7 && font.widthOfTextAtSize(value, size) > width) size -= .25; }
    catch { throw new TemplateUnavailable("A name contains characters unsupported by the configured official template font"); }
    if (font.widthOfTextAtSize(value, size) > width) throw new TemplateUnavailable("Personnel text is too long for the official template; review its approved layout");
    page.drawText(value, { x, y, size, font, color: rgb(0, 0, 0) });
  };
  const date = (s: string) => s.split("-").reverse().join("/");
  const person = document.manpower[0];
  const values: Record<string, string> = { reference: reference ?? "Not issued", approverName: document.approverName ?? "", approverPosition: document.approverPosition ?? "", letterDate: date(document.letterDate), effectiveDate: date(document.effectiveDate), effectivePeriod: `${document.effectivePeriodDays} calendar days`, validityExpiry: date(document.validityExpiry), fullName: person.fullName, icNumber: person.icNumber, position: person.position };
  const fields = (items: z.infer<typeof field>[], overridePage?: number) => items.forEach(f => text(overridePage ?? f.page, values[f.key], f.x, f.y, f.width, f.fontSize));
  fields(bundle.snapshot.fields);
  if (document.template === 2) {
    let remaining = [...document.manpower]; let offset = 0; let region = bundle.snapshot.personnel!;
    let pageIndex = region.page;
    while (remaining.length) {
      const rows = remaining.splice(0, region.capacity);
      rows.forEach((person, i) => region.columns.forEach(column => text(pageIndex, column.key === "number" ? String(offset + i + 1) : person[column.key], column.x, region.y - i * region.rowHeight, column.width)));
      offset += rows.length;
      if (remaining.length) {
        if (bundle.snapshot.continuationPage == null || !bundle.snapshot.continuation) throw new TemplateUnavailable("An original continuation page is required for this number of personnel");
        const [page] = await output.copyPages(original, [bundle.snapshot.continuationPage]);
        output.addPage(page); pageIndex = output.getPageCount() - 1;
        region = bundle.snapshot.continuation.personnel; fields(bundle.snapshot.continuation.fields, pageIndex);
      }
    }
  }
  if (watermark) await markPdf(output, watermark);
  output.setTitle(reference ? `LENOG Release Letter ${reference}` : "LENOG Release Letter — Not issued");
  return Buffer.from(await output.save());
}

export async function watermarkIssuedPdf(bytes: Buffer, value: string) {
  const pdf = await PDFDocument.load(bytes);
  await markPdf(pdf, value);
  return Buffer.from(await pdf.save());
}
