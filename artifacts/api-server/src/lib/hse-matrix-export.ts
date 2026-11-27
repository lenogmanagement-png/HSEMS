import PizZip from "pizzip";
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";

/** Add presentation and frozen panes to our generated XLSX using existing dependencies.
 * SheetJS CE writes the cell data; the workbook's standard OOXML carries formatting.
 */
export function formatMatrixWorkbook(buffer: Buffer): Buffer {
  const zip = new PizZip(buffer);
  const parse = (name: string) =>
    new DOMParser().parseFromString(
      zip.file(name)!.asText(),
      "application/xml",
    );
  const styles = parse("xl/styles.xml");
  const append = (
    parent: Element,
    name: string,
    attributes: Record<string, string> = {},
  ) => {
    const element = parent.ownerDocument!.createElementNS(
      parent.namespaceURI,
      name,
    );
    for (const [key, value] of Object.entries(attributes))
      element.setAttribute(key, value);
    parent.appendChild(element);
    return element;
  };
  const fonts = styles.getElementsByTagName("fonts")[0];
  const fills = styles.getElementsByTagName("fills")[0];
  const xfs = styles.getElementsByTagName("cellXfs")[0];
  const addFont = (color: string, bold: boolean) => {
    const id = fonts.getElementsByTagName("font").length;
    const font = append(fonts, "font");
    append(font, "sz", { val: "11" });
    append(font, "name", { val: "Calibri" });
    append(font, "color", { rgb: color });
    if (bold) append(font, "b");
    return String(id);
  };
  const addFill = (color: string) => {
    const id = fills.getElementsByTagName("fill").length;
    const pattern = append(append(fills, "fill"), "patternFill", {
      patternType: "solid",
    });
    append(pattern, "fgColor", { rgb: color });
    append(pattern, "bgColor", { indexed: "64" });
    return String(id);
  };
  const whiteBold = addFont("FFFFFFFF", true);
  const greenBold = addFont("FF03715A", true);
  const normal = addFont("FF172B25", false);
  const green = addFill("FF03715A"),
    pale = addFill("FFE8F4EF"),
    white = addFill("FFFFFFFF"),
    stripe = addFill("FFF3F6F5");
  const addStyle = (fontId: string, fillId: string, horizontal: string) => {
    const id = xfs.getElementsByTagName("xf").length;
    const xf = append(xfs, "xf", {
      numFmtId: "0",
      fontId,
      fillId,
      borderId: "0",
      xfId: "0",
      applyFont: "1",
      applyFill: "1",
      applyAlignment: "1",
    });
    append(xf, "alignment", { horizontal, vertical: "center", wrapText: "1" });
    return String(id);
  };
  const header = addStyle(whiteBold, green, "center");
  const frequency = addStyle(greenBold, pale, "center");
  const body = [
    addStyle(normal, white, "left"),
    addStyle(normal, stripe, "left"),
  ];
  const required = [
    addStyle(greenBold, white, "center"),
    addStyle(greenBold, stripe, "center"),
  ];
  for (const [parent, child] of [
    [fonts, "font"],
    [fills, "fill"],
    [xfs, "xf"],
  ] as const)
    parent.setAttribute(
      "count",
      String(parent.getElementsByTagName(child).length),
    );
  const sheet = parse("xl/worksheets/sheet1.xml");
  const cells = sheet.getElementsByTagName("c");
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const row = Number(cell.getAttribute("r")!.replace(/[A-Z]/g, ""));
    const text = cell.textContent;
    cell.setAttribute(
      "s",
      row <= 2
        ? header
        : row === 3
          ? frequency
          : text === "X"
            ? required[row % 2]
            : body[row % 2],
    );
  }
  let views = sheet.getElementsByTagName("sheetViews")[0];
  if (!views) {
    views = sheet.createElementNS(
      sheet.documentElement!.namespaceURI,
      "sheetViews",
    );
    sheet.documentElement!.insertBefore(
      views,
      sheet.getElementsByTagName("sheetFormatPr")[0] ||
        sheet.getElementsByTagName("cols")[0] ||
        sheet.getElementsByTagName("sheetData")[0],
    );
  }
  let view = views.getElementsByTagName("sheetView")[0];
  if (!view) view = append(views, "sheetView", { workbookViewId: "0" });
  const pane = sheet.createElementNS(view.namespaceURI, "pane");
  for (const [key, value] of Object.entries({
    xSplit: "2",
    ySplit: "3",
    topLeftCell: "C4",
    activePane: "bottomRight",
    state: "frozen",
  }))
    pane.setAttribute(key, value);
  view.insertBefore(pane, view.firstChild);
  const serializer = new XMLSerializer();
  zip.file("xl/styles.xml", serializer.serializeToString(styles));
  zip.file("xl/worksheets/sheet1.xml", serializer.serializeToString(sheet));
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}
