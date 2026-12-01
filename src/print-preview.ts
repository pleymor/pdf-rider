// Print preview: where each page lands on its sheet, the way print_pages
// (src-tauri/src/commands/print.rs) prints it. Millimetres, origin at the
// sheet's top-left corner.

export interface PaperSheet {
  widthMm: number;
  heightMm: number;
  /** Printable area: [x, y, width, height]. */
  printable: [number, number, number, number];
}

/** The printer's paper in both orientations (`printer_paper`). */
export interface PrinterPaper { portrait: PaperSheet; landscape: PaperSheet }

export interface Rect { x: number; y: number; w: number; h: number }

export interface SheetLayout {
  sheet: { w: number; h: number };
  /** Where the whole page image goes (it may extend past `clip`). */
  page: Rect;
  /** What the printer can print; null for a PDF printer (the page is copied as is). */
  clip: Rect | null;
}

const MM_PER_PT = 25.4 / 72;

/** A "print to PDF" printer: the app copies the pages into a new PDF instead of printing them. */
export function isPdfPrinter(name: string): boolean {
  return /print to pdf|pdf/i.test(name);
}
const A4: PrinterPaper = {
  portrait:  { widthMm: 210, heightMm: 297, printable: [0, 0, 210, 297] },
  landscape: { widthMm: 297, heightMm: 210, printable: [0, 0, 297, 210] },
};

/**
 * Layout of a page of `pagePt` (points, after rotation) on its sheet.
 * - A real printer: the sheet takes the page's orientation; "fit" scales the
 *   page into the printable area, "actual" keeps its real size and crops it.
 * - A PDF printer (`pdfCopy`): the page is copied unchanged, so the sheet is
 *   the page itself.
 */
export function sheetLayout(pagePt: { w: number; h: number }, paper: PrinterPaper | null, fit: "fit" | "actual", pdfCopy: boolean): SheetLayout {
  const pw = pagePt.w * MM_PER_PT, ph = pagePt.h * MM_PER_PT;
  if (pdfCopy) return { sheet: { w: pw, h: ph }, page: { x: 0, y: 0, w: pw, h: ph }, clip: null };

  const s = (paper ?? A4)[pagePt.w > pagePt.h ? "landscape" : "portrait"];
  const [cx, cy, cw, ch] = s.printable;
  const clip = { x: cx, y: cy, w: cw, h: ch };
  let w = pw, h = ph;
  if (fit === "fit") {
    const k = Math.min(cw / pw, ch / ph);
    w = pw * k; h = ph * k;
  }
  return {
    sheet: { w: s.widthMm, h: s.heightMm },
    page: { x: cx + (cw - w) / 2, y: cy + (ch - h) / 2, w, h },
    clip,
  };
}
