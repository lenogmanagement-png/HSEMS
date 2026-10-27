import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import PizZip from "pizzip";
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import { PDFDocument } from "pdf-lib";
import { TemplateUnavailable, type TemplateBundle } from "./release-letter-pdf";
import type { ReleaseLetterDocument } from "./release-letter-document";
import type { ReleaseSignature } from "./release-letter-signatures";

const run = promisify(execFile);
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const elements = (e: Element, local: string) => Array.from(e.getElementsByTagNameNS(W, local));
const text = (e: Element) => elements(e, "t").map(t => t.textContent).join("");
const children = (e: Element, local: string) => Array.from(e.childNodes).filter((n): n is Element => n.nodeType === 1 && n.localName === local);
function setText(e: Element, value: string) {
  const nodes = elements(e, "t");
  if (nodes.length) { nodes[0].textContent = value; nodes[0].setAttribute("xml:space", "preserve"); nodes.slice(1).forEach(n => { n.textContent = ""; }); }
  else {
    const doc = e.ownerDocument!; const r = doc.createElementNS(W, "w:r"); const t = doc.createElementNS(W, "w:t");
    // Blank cells and signature paragraphs carry the original character style in pPr/rPr.
    const style = elements(e, "rPr")[0]; if (style) r.appendChild(style.cloneNode(true));
    t.textContent = value; r.appendChild(t); e.appendChild(r);
  }
}
export async function checkConverter() {
  try { await run("lenog-release-libreoffice", ["--version"], { timeout: 15000 }); }
  catch { throw new TemplateUnavailable("PDF conversion requires the Release Letter LibreOffice wrapper. Rebuild the deployment with replit.nix; for Development, run scripts/setup-release-letter-converter.sh. LIBREOFFICE_BIN can select an installed LibreOffice executable within the wrapper."); }
  try {
    for (const [style, expectedFace] of [["Regular", "TimesNewRomanPSMT"], ["Bold", "TimesNewRomanPS-BoldMT"], ["Italic", "TimesNewRomanPS-ItalicMT"], ["Bold Italic", "TimesNewRomanPS-BoldItalicMT"]]) {
      const { stdout } = await run(process.env.RELEASE_LETTER_FC_MATCH_BIN || "lenog-release-fc-match", ["-f", "%{family}|%{postscriptname}", `Times New Roman:style=${style}`], { timeout: 10000 });
      const [family, face] = stdout.trim().split("|");
      if (!family.split(",").map(s => s.trim()).includes("Times New Roman") || face !== expectedFace) throw new Error();
    }
  } catch { throw new TemplateUnavailable("The official letters require Times New Roman. Rebuild the deployment with the Release Letter converter dependency in replit.nix; for Development, run scripts/setup-release-letter-converter.sh. PDF generation is blocked to prevent font substitution."); }
}
export function prepareDocx(original: Buffer, type: 1 | 2): Buffer {
  try {
    const zip = new PizZip(original); const source = zip.file("word/document.xml")?.asText();
    if (!source) throw new Error("No Word document");
    const doc = new DOMParser().parseFromString(source, "application/xml");
    const body = doc.getElementsByTagNameNS(W, "body")[0]; const paragraphs = children(body, "p");
    const find = (prefix: string) => { const p = paragraphs.find(p => text(p).startsWith(prefix)); if (!p) throw new Error(`Missing ${prefix}`); return p; };
    // Only variable portions change. All other package entries, including images,
    // letterhead relationships, theme, styles and margins, remain byte-identical.
    setText(find("Our ref:"), "Our ref: {reference}");
    setText(find("Date:"), "Date: {letterDate}");
    const effective = find("We refer to");
    if (!text(effective).endsWith("Effective date on ")) throw new Error("Effective-date wording changed");
    setText(effective, text(effective) + "{effectiveDate}");
    const validity = find("This letter is valid for a period of");
    if (text(validity) !== "This letter is valid for a period of one (1) month from the date of issuance.") throw new Error("Validity wording changed");
    setText(validity, "This letter is valid for a period of {effectivePeriod} from {effectiveDate}, expiring on {validityExpiry}.");
    const signature = find("___________________"); const index = paragraphs.indexOf(signature);
    if (text(paragraphs[index + 1]) || text(paragraphs[index + 2]) || text(paragraphs[index + 3]) !== "Lenog Sdn. Bhd.") throw new Error("Signature arrangement changed");
    setText(paragraphs[index + 1], "{approverName}"); setText(paragraphs[index + 2], "{approverPosition}");
    const table = children(body, "tbl")[0]; const rows = children(table, "tr");
    if (rows.length !== (type === 1 ? 2 : 3) || children(rows[1], "tc").length !== 4 || text(rows[0]) !== "NoNameNRICPosition") throw new Error("Manpower table changed");
    children(rows[1], "tc").forEach((cell, i) => setText(elements(cell, "p")[0], ["{number}", "{fullName}", "{icNumber}", "{position}"][i]));
    rows.slice(2).forEach(row => table.removeChild(row));
    zip.file("word/document.xml", new XMLSerializer().serializeToString(doc));
    return zip.generate({ type: "nodebuffer" });
  } catch (error) { throw new TemplateUnavailable(`The official ${type === 1 ? "single" : "multiple"}-manpower.docx layout could not be mapped safely: ${(error as Error).message}`); }
}
export async function docxBundle(directory: string, type: 1 | 2): Promise<TemplateBundle> {
  const name = type === 1 ? "single-manpower.docx" : "multiple-manpower.docx";
  let original: Buffer;
  try { original = await fs.readFile(path.join(directory, name)); }
  catch {
    try { if (type !== 2) throw new Error(); original = await fs.readFile(path.join(directory, "mulitple-manpower.docx")); }
    catch { throw new TemplateUnavailable(`Official templates required; missing file: ${name} in ${directory}. Upload the original LENOG DOCX; no replacement letter will be generated.`); }
  }
  const hash = createHash("sha256").update(original).digest("hex");
  return { pdf: prepareDocx(original, type), snapshot: { format: "docx-v1", version: `docx-v1-${hash}`, pdfFile: name, sha256: hash, fields: [], mainPageCount: 0, verifiedBy: "LENOG project original; structural mapping v1", verifiedAt: "2026-10-16", referencePrefix: "", sequenceMode: "continuous" } };
}
export async function renderDocx(bundle: TemplateBundle, document: ReleaseLetterDocument, reference: string | null, signature?: ReleaseSignature) {
  await checkConverter();
  const zip = new PizZip(bundle.pdf); const doc = new DOMParser().parseFromString(zip.file("word/document.xml")!.asText(), "application/xml");
  const date = (s: string) => s.split("-").reverse().join("/");
  const values: Record<string, string> = { reference: reference || document.runningNumber || "Not issued", letterDate: date(document.letterDate), effectiveDate: date(document.effectiveDate), effectivePeriod: `${document.effectivePeriodDays} calendar ${document.effectivePeriodDays === 1 ? "day" : "days"}`, validityExpiry: date(document.validityExpiry), approverName: document.approverName, approverPosition: document.approverPosition };
  const body = doc.getElementsByTagNameNS(W, "body")[0]; const table = children(body, "tbl")[0]; const prototype = children(table, "tr")[1];
  for (const [index, person] of document.manpower.entries()) {
    const row = prototype.cloneNode(true) as Element;
    const rowValues = { number: String(index + 1), ...person };
    elements(row, "t").forEach(t => { t.textContent = (t.textContent || "").replace(/\{(number|fullName|icNumber|position)\}/g, (_, k) => String(rowValues[k as keyof typeof rowValues])); });
    // Rows grow with wrapped names; keep each worker together and repeat headers.
    elements(row, "trHeight").forEach(h => h.parentNode!.removeChild(h));
    let rowProps = children(row, "trPr")[0];
    if (!rowProps) { rowProps = doc.createElementNS(W, "w:trPr"); row.insertBefore(rowProps, row.firstChild); }
    rowProps.appendChild(doc.createElementNS(W, "w:cantSplit"));
    table.insertBefore(row, prototype);
  }
  table.removeChild(prototype);
  const paragraphs = children(body, "p");
  const signatureStart = paragraphs.findIndex(p => text(p) === "Yours faithfully,");
  const signatureEnd = paragraphs.findIndex(p => text(p) === "Lenog Sdn. Bhd.");
  for (let i = signatureStart; i >= 0 && i < signatureEnd; i++) {
    let pPr = children(paragraphs[i], "pPr")[0];
    if (!pPr) { pPr = doc.createElementNS(W, "w:pPr"); paragraphs[i].insertBefore(pPr, paragraphs[i].firstChild); }
    pPr.appendChild(doc.createElementNS(W, "w:keepNext"));
  }
  const header = children(table, "tr")[0]; let props = children(header, "trPr")[0];
  if (!props) { props = doc.createElementNS(W, "w:trPr"); header.insertBefore(props, header.firstChild); }
  props.appendChild(doc.createElementNS(W, "w:tblHeader"));
  paragraphs.forEach(p => elements(p, "t").forEach(t => { t.textContent = (t.textContent || "").replace(/\{(\w+)\}/g, (token, key) => key in values ? values[key] : token); }));
  if (signature) {
    const line = paragraphs.find(p => text(p).startsWith("___________________"));
    if (!line || signatureStart < 0 || signatureEnd < 0) throw new TemplateUnavailable("Signature section could not be mapped safely. Return this unissued letter to Draft and approve with the current template.");
    // Float in the original two blank paragraphs above the signature line.
    // The anchor adds no line height, so all existing text positions are preserved.
    const scale = Math.min(140 / signature.width, 32 / signature.height);
    const cx = Math.round(signature.width * scale * 12700); const cy = Math.round(signature.height * scale * 12700);
    const relationNS = "http://schemas.openxmlformats.org/package/2006/relationships";
    const rels = new DOMParser().parseFromString(zip.file("word/_rels/document.xml.rels")!.asText(), "application/xml");
    const ids = new Set(Array.from(rels.getElementsByTagName("Relationship")).map(r => r.getAttribute("Id")));
    let id = "rIdReleaseSignature"; while (ids.has(id)) id += "X";
    const relationship = rels.createElementNS(relationNS, "Relationship");
    relationship.setAttribute("Id", id); relationship.setAttribute("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image");
    relationship.setAttribute("Target", "media/lenog-release-signature.jpg"); rels.documentElement!.appendChild(relationship);
    zip.file("word/_rels/document.xml.rels", new XMLSerializer().serializeToString(rels));
    zip.file("word/media/lenog-release-signature.jpg", signature.bytes);
    const types = new DOMParser().parseFromString(zip.file("[Content_Types].xml")!.asText(), "application/xml");
    const override = types.createElementNS("http://schemas.openxmlformats.org/package/2006/content-types", "Override");
    override.setAttribute("PartName", "/word/media/lenog-release-signature.jpg"); override.setAttribute("ContentType", "image/jpeg"); types.documentElement!.appendChild(override);
    zip.file("[Content_Types].xml", new XMLSerializer().serializeToString(types));
    const drawingIds = Array.from(doc.getElementsByTagNameNS("http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing", "docPr")).map(e => Number(e.getAttribute("id")) || 0);
    const drawingId = Math.max(0, ...drawingIds) + 1;
    const drawing = new DOMParser().parseFromString(`<w:r xmlns:w="${W}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>-${cy}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${drawingId}" name="Authorized Release Letter signature"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Authorized signature"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`, "application/xml");
    line.appendChild(doc.importNode(drawing.documentElement!, true));
  }
  zip.file("word/document.xml", new XMLSerializer().serializeToString(doc));
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "lenog-release-"));
  try {
    await fs.chmod(temporary, 0o700);
    const input = path.join(temporary, "letter.docx"); await fs.writeFile(input, zip.generate({ type: "nodebuffer" }), { mode: 0o600 });
    await run("lenog-release-libreoffice", [`-env:UserInstallation=${pathToFileURL(path.join(temporary, "profile")).href}`, "--headless", "--convert-to", "pdf:writer_pdf_Export", "--outdir", temporary, input], { timeout: 120000, maxBuffer: 1024 * 1024 });
    const bytes = await fs.readFile(path.join(temporary, "letter.pdf")); const pdf = await PDFDocument.load(bytes);
    if (!pdf.getPageCount() || pdf.getPages().some(p => Math.abs(p.getWidth() - 595.28) > 3 || Math.abs(p.getHeight() - 841.89) > 3)) throw new Error("Conversion did not produce portrait A4 pages");
    return bytes;
  } catch { throw new TemplateUnavailable("The official DOCX could not be converted to an A4 PDF. Check LibreOffice Writer and the template formatting; no replacement letter was generated."); }
  finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
