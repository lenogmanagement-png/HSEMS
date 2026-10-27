import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DOMParser } from "@xmldom/xmldom";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { TemplateUnavailable } from "./release-letter-pdf";
import type { ReleaseLetterDocument } from "./release-letter-document";
import type { ReleaseSignature } from "./release-letter-signatures";

const run = promisify(execFile);
const normalize = (value: string) => value.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
export async function checkRevisionConverter() {
  try { await run("lenog-release-pdftotext", ["-v"], { timeout: 10000 }); }
  catch { throw new TemplateUnavailable("Signed revisions require the private Release Letter PDF text locator. Rebuild with replit.nix; in Development run scripts/setup-release-letter-converter.sh. Original PDFs remain available."); }
}

// Overlay the retained PDF itself: no template regeneration, date recalculation,
// font substitution, roster lookup or historical document edits.
export async function renderSignedRevision(original: Buffer, document: ReleaseLetterDocument, signature: ReleaseSignature, revision: number, timestamp: Date) {
  await checkRevisionConverter();
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "lenog-release-revision-"));
  try {
    await fs.chmod(temporary, 0o700);
    const input = path.join(temporary, "original.pdf");
    await fs.writeFile(input, original, { mode: 0o600 });
    const { stdout } = await run("lenog-release-pdftotext", ["-bbox-layout", input, "-"], { timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
    const xml = new DOMParser().parseFromString(stdout, "application/xml");
    const pdf = await PDFDocument.load(original);
    const pages = Array.from(xml.getElementsByTagName("page"));
    const candidates: { page: number; x: number; top: number; bottom: number }[] = [];
    pages.forEach((page, pageIndex) => {
      const lines = Array.from(page.getElementsByTagName("line")).map(line => ({
        text: normalize(Array.from(line.getElementsByTagName("word")).map(w => w.textContent).join(" ")),
        x: Number(line.getAttribute("xMin")), right: Number(line.getAttribute("xMax")),
        top: Number(line.getAttribute("yMin")), bottom: Number(line.getAttribute("yMax")),
      })).sort((a, b) => a.top - b.top || a.x - b.x);
      for (let i = 0; i < lines.length; i++) for (let length = 1; length <= 3; length++) {
        if (normalize(lines.slice(i, i + length).map(l => l.text).join(" ")) !== normalize(document.approverName)) continue;
        const faithfully = lines.slice(0, i).filter(l => /^Yours faithfully,?$/.test(l.text)).at(-1);
        const designation = [1, 2, 3].some(n => normalize(lines.slice(i + length, i + length + n).map(l => l.text).join(" ")) === normalize(document.approverPosition));
        if (!faithfully || !designation || lines[i].top - faithfully.bottom > 150) continue;
        const between = lines.slice(0, i).filter(l => l.top > faithfully.bottom && l.bottom < lines[i].top);
        const rule = between.find(l => /^_+$/.test(l.text));
        const bottom = (rule?.top ?? lines[i].top - 8) - 3;
        const top = Math.max(faithfully.bottom + 4, bottom - 32);
        if (bottom - top < 16 || between.some(l => !/^_+$/.test(l.text) && l.bottom > top && l.top < bottom)) continue;
        const outputPage = pdf.getPage(pageIndex);
        if (Math.abs(outputPage.getWidth() - Number(page.getAttribute("width"))) > 1 || Math.abs(outputPage.getHeight() - Number(page.getAttribute("height"))) > 1 || outputPage.getRotation().angle !== 0) continue;
        candidates.push({ page: pageIndex, x: lines[i].x, top, bottom });
      }
    });
    if (candidates.length !== 1) throw new TemplateUnavailable("The original PDF signature section could not be located unambiguously using its saved signatory name and designation. No revision was created; the original remains unchanged.");
    const target = candidates[0]; const page = pdf.getPage(target.page);
    const scale = Math.min(140 / signature.width, (target.bottom - target.top) / signature.height);
    const width = signature.width * scale; const height = signature.height * scale;
    if (target.x < 0 || target.x + width > page.getWidth()) throw new TemplateUnavailable("The original signature section has insufficient room. No revision was created.");
    const embedded = await pdf.embedJpg(signature.bytes);
    page.drawImage(embedded, { x: target.x, y: page.getHeight() - target.bottom, width, height });
    const label = `SIGNED REVISION ${revision} | ${timestamp.toISOString()} | Original reference and dates retained`;
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (const p of pdf.getPages()) p.drawText(label, { x: (p.getWidth() - font.widthOfTextAtSize(label, 7)) / 2, y: p.getHeight() - 14, size: 7, font, color: rgb(.35, .35, .35) });
    return { bytes: Buffer.from(await pdf.save()), placement: { ...target, width, height } };
  } catch (error) {
    if (error instanceof TemplateUnavailable) throw error;
    throw new TemplateUnavailable("The original issued PDF could not be safely read for a signed revision. No revision was created; the original remains unchanged.");
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
