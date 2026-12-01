import { describe, it, expect } from "vitest";
import { sheetLayout, type PrinterPaper } from "../print-preview";

// A4 with 4.2 mm margins all round, as many laser drivers report it.
const a4: PrinterPaper = {
  portrait:  { widthMm: 210, heightMm: 297, printable: [4.2, 4.2, 201.6, 288.6] },
  landscape: { widthMm: 297, heightMm: 210, printable: [4.2, 4.2, 288.6, 201.6] },
};
const A4_PT = { w: 595.28, h: 841.89 };

describe("sheetLayout (what the print preview draws, as print_pages prints it)", () => {
  it("puts a portrait page on a portrait sheet, a landscape page on a landscape one", () => {
    expect(sheetLayout(A4_PT, a4, "fit", false).sheet).toEqual({ w: 210, h: 297 });
    expect(sheetLayout({ w: 841.89, h: 595.28 }, a4, "fit", false).sheet).toEqual({ w: 297, h: 210 });
  });

  it("fits the page inside the printable area, centred, keeping its proportions", () => {
    const l = sheetLayout(A4_PT, a4, "fit", false);
    // 201.6 / 210 < 288.6 / 297: bound by the width
    expect(l.page.w).toBeCloseTo(201.6);
    expect(l.page.w / l.page.h).toBeCloseTo(A4_PT.w / A4_PT.h);
    expect(l.page.x + l.page.w / 2).toBeCloseTo(4.2 + 201.6 / 2);
    expect(l.page.y + l.page.h / 2).toBeCloseTo(4.2 + 288.6 / 2);
    expect(l.clip).toEqual({ x: 4.2, y: 4.2, w: 201.6, h: 288.6 });
  });

  it("at actual size, keeps the page's real size and crops it to the printable area", () => {
    const l = sheetLayout(A4_PT, a4, "actual", false);
    expect(l.page.w).toBeCloseTo(210, 0);
    expect(l.page.h).toBeCloseTo(297, 0);
    expect(l.page.x + l.page.w / 2).toBeCloseTo(4.2 + 201.6 / 2);
    expect(l.clip).toEqual({ x: 4.2, y: 4.2, w: 201.6, h: 288.6 }); // the edges beyond are not printed
    const small = sheetLayout({ w: 288, h: 216 }, a4, "actual", false); // 4 × 3 in
    expect(small.page.w).toBeCloseTo(101.6);
    expect(small.page.h).toBeCloseTo(76.2);
  });

  it("for a PDF printer, shows the page itself: copied unchanged", () => {
    const l = sheetLayout({ w: 841.89, h: 595.28 }, a4, "fit", true);
    expect(l.sheet.w).toBeCloseTo(297, 0);
    expect(l.sheet.h).toBeCloseTo(210, 0);
    expect(l.page).toEqual({ x: 0, y: 0, w: l.sheet.w, h: l.sheet.h });
    expect(l.clip).toBeNull();
  });

  it("without the printer's paper, falls back to A4 without margins", () => {
    const l = sheetLayout(A4_PT, null, "fit", false);
    expect(l.sheet).toEqual({ w: 210, h: 297 });
    expect(l.clip).toEqual({ x: 0, y: 0, w: 210, h: 297 });
  });
});
