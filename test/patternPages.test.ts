// The full-size (1 : 1) pattern (core/patternPages.ts): one sheet when the outline fits, else overlapping
// sheets with registration marks shared across each overlap; rulers on every sheet to check the print's scale.
// And the units a drawing is written in.
import { describe, it, expect } from "vitest";
import { PAPERS, PATTERN, patternLayout, patternPages, paperFor, sheetPages } from "../src/core/patternPages";
import { dimensionText, inchText, lengthText, type Seg } from "../src/core/drawingAnnotations";
import { pdfWithImages } from "../src/ui/pdf";
import { realSession } from "./helpers";

/** A w × h rectangle from the origin, as view lines. */
const rect = (w: number, h: number): Seg[] => [[[0, 0], [w, 0]], [[w, 0], [w, h]], [[w, h], [0, h]], [[0, h], [0, 0]]];
/** The outline's lines on a sheet, as [x1, y1, x2, y2] in sheet mm. */
const outline = (svg: string) => [...svg.slice(svg.indexOf('class="outline"')).split("</g>")[0].matchAll(/x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"/g)].map((m) => m.slice(1).map(Number));
const reticleAt = (svg: string, label: string) => { const m = svg.match(new RegExp(`data-reticle="${label}"[^>]*><circle cx="([\\d.-]+)" cy="([\\d.-]+)"`))!; return [Number(m[1]), Number(m[2])]; };

describe("drawing units", () => {
  it("writes inches as a shop reads them: fractions to 1/64 where they are one, else decimals", () => {
    expect(inchText(215.9)).toBe("8 1/2");
    expect(inchText(7.9375)).toBe("5/16");
    expect(inchText(41.275)).toBe("1 5/8");
    expect(inchText(25.4)).toBe("1");
    expect(inchText(0)).toBe("0");
    expect(inchText(0.396875)).toBe("1/64");
    expect(inchText(5.588)).toBe("0.22");    // not a 64th: decimals
    expect(inchText(215.885)).toBe("8 1/2"); // within a thousandth (a tessellated outline's extent)
    expect(inchText(-12.7)).toBe("-1/2");
  });
  it("writes a dimension in either system; an angle is the same in both", () => {
    expect(dimensionText("horizontal", 215.9)).toBe("215.9");
    expect(dimensionText("horizontal", 215.9, "", "in")).toBe("8 1/2");
    expect(dimensionText("radius", 9.525, "", "in")).toBe("R3/8");
    expect(dimensionText("diameter", 31.75, "4×", "in")).toBe("4×Ø1 1/4");
    expect(dimensionText("angle", 28.13, "", "in")).toBe("28.1°");
    expect(lengthText(124.23)).toBe("124.2");
    expect(paperFor("in")).toBe("letter");
    expect(paperFor("mm")).toBe("a4");
  });
  it("rounds to what the drawing asks: inches to the nearest 1/n as fractions, mm to an increment", async () => {
    const { roundText } = await import("../src/core/drawingAnnotations");
    expect(inchText(5.588, 64)).toBe("7/32");     // 0.22 in
    expect(inchText(11.176, 64)).toBe("7/16");    // 0.44
    expect(inchText(25.527, 64)).toBe("1");       // 1.005
    expect(inchText(215.767, 64)).toBe("8 1/2");
    expect(inchText(5.588, 16)).toBe("1/4");
    expect(inchText(0.1, 64)).toBe("0");
    expect(lengthText(5.588, "in", { in: 64 })).toBe("7/32");
    expect(lengthText(5.588, "in", { mm: 0.5 })).toBe("0.22");   // the mm rounding doesn't touch inches
    expect(lengthText(41.275, "mm", { mm: 0.5 })).toBe("41.5");
    expect(lengthText(41.275, "mm", { mm: 1 })).toBe("41");
    expect(lengthText(41.275, "mm", { in: 64 })).toBe("41.3");
    expect(dimensionText("radius", 9.4, "", "in", { in: 8 })).toBe("R3/8");
    expect(dimensionText("angle", 28.13, "", "in", { in: 64 })).toBe("28.1°");
    expect(roundText("in", { in: 64 })).toBe("1/64 in");
    expect(roundText("mm", { in: 64 })).toBeUndefined();
    const s = realSession();
    await s.dispatch("drawing.publish", { title: "Clip", units: "in", round: { in: 64 } });
    expect(s.doc.drawing).toEqual({ title: "Clip", units: "in", round: { in: 64 } });
    expect((await s.dispatch("drawing.publish", { round: { in: 7 } })).ok).toBe(false);
  });
  it("is published with the drawing: drawing.publish { units }", async () => {
    const s = realSession();
    await s.dispatch("drawing.publish", { title: "Clip", units: "in" });
    expect(s.doc.drawing).toEqual({ title: "Clip", units: "in" });
    await s.dispatch("drawing.publish", { title: "Clip", units: "in", designer: " Keith Olive " });
    expect(s.doc.drawing).toEqual({ title: "Clip", units: "in", designer: "Keith Olive" }); // who designed it
    await s.dispatch("drawing.publish", { title: "Clip", units: "mm" });
    expect(s.doc.drawing).toEqual({ title: "Clip" });
    expect((await s.dispatch("drawing.publish", { units: "furlongs" })).ok).toBe(false);
  });
});

describe("the full-size pattern", () => {
  it("puts an outline that fits on one sheet, turned to suit it, at true size, with rulers to check", () => {
    const wide = patternPages(rect(216, 25), { title: "Clip", units: "in", label: "Front" });
    expect(wide).toMatchObject({ paper: "letter", landscape: true, cols: 1, rows: 1, pageW: 279.4, pageH: 215.9 });
    expect(wide.pages).toHaveLength(1);
    const svg = wide.pages[0].svg;
    expect(svg).toContain('width="279.4mm" height="215.9mm" viewBox="0 0 279.4 215.9"'); // a user unit is a millimetre
    expect(svg).toContain("Clip · Front view · full size 1 : 1");
    expect(svg).toContain("One sheet");
    expect(patternPages(rect(216, 25), { title: "Clip", designer: "Keith <Olive>" }).pages[0].svg).toContain("Clip · full size 1 : 1 · designed by Keith &lt;Olive&gt;");
    expect(svg).toContain("100 mm");
    expect(svg).toContain("3 in");
    expect(svg).not.toContain("data-reticle");
    // the outline's bottom edge is 216 mm long on the sheet
    const bottom = outline(svg).find(([x1, y1, x2, y2]) => y1 === y2 && Math.abs(x2 - x1) > 100)!;
    expect(Math.abs(bottom[2] - bottom[0])).toBeCloseTo(216, 2);
    // the rulers are their stated lengths in sheet mm
    const rulers = [...svg.matchAll(/class="ruler"[^>]*><line x1="([\d.]+)" y1="[\d.]+" x2="([\d.]+)"/g)].map((m) => Number(m[2]) - Number(m[1]));
    expect(rulers[0]).toBeCloseTo(100, 2);
    expect(rulers[1]).toBeCloseTo(76.2, 2);
    expect(patternPages(rect(60, 230), { units: "mm" })).toMatchObject({ paper: "a4", landscape: false, cols: 1, rows: 1 });
  });

  it("tiles a larger outline over overlapping sheets, in the orientation that takes fewer", () => {
    const L = patternLayout(600, 150, "letter");
    expect(L).toMatchObject({ landscape: true, cols: 3, rows: 1 });
    expect(patternLayout(150, 600, "letter")).toMatchObject({ landscape: false, cols: 1, rows: 3 });
    expect(patternLayout(500, 400, "a4").cols * patternLayout(500, 400, "a4").rows).toBeLessThanOrEqual(6);
    // the sheets cover the outline and its margin, each sharing the overlap with the next
    const cover = L.cols * (L.tileW - PATTERN.overlap) + PATTERN.overlap;
    expect(cover).toBeGreaterThanOrEqual(600 + 2 * PATTERN.pad);
    expect(L.tileW).toBeCloseTo(PAPERS.letter.h - 2 * PATTERN.margin, 6);
  });

  it("prints each registration mark on both sheets of an overlap, at the same place on the outline", () => {
    const set = patternPages(rect(600, 150), { title: "Long", units: "mm", paper: "letter" });
    expect(set.pages).toHaveLength(3);
    expect(set.reticles).toEqual([{ label: "A", sheets: [1, 2] }, { label: "B", sheets: [2, 3] }]);
    expect(set.pages[1].svg).toContain("Sheet 2 of 3 (row 1, column 2)");
    expect(set.pages[1].svg.match(/class="map map-here"/g)).toHaveLength(1);
    expect(set.pages[1].svg.match(/class="overlap"/g)).toHaveLength(2); // a neighbour either side
    // mark A sits one step further left on sheet 2 than on sheet 1: laid over each other, the outline continues
    const step = set.tileW - PATTERN.overlap;
    const a1 = reticleAt(set.pages[0].svg, "A"), a2 = reticleAt(set.pages[1].svg, "A");
    expect(a1[0] - a2[0]).toBeCloseTo(step, 2);
    expect(a1[1]).toBeCloseTo(a2[1], 2);
    // and so does the outline: its bottom edge is cut at each sheet's window, the pieces adding to its length
    // less what the overlaps print twice
    const spans = set.pages.map((p) => outline(p.svg).filter(([, y1, , y2]) => y1 === y2).map(([x1, , x2]) => [Math.min(x1, x2), Math.max(x1, x2)])[0]);
    const win = (i: number) => [PATTERN.margin, PATTERN.margin + set.tileW].map((x) => x + i * step);
    const onGrid = spans.map(([a, b], i) => [Math.max(a, PATTERN.margin) + i * step, Math.min(b, PATTERN.margin + set.tileW) + i * step]);
    expect(onGrid[2][1] - onGrid[0][0]).toBeCloseTo(600, 2);
    expect(onGrid[0][1]).toBeCloseTo(win(0)[1], 2); // runs to the edge of sheet 1's window
  });

  it("tiles both ways, with a mark at each four-sheet corner", () => {
    const set = patternPages(rect(500, 400), { units: "mm", paper: "a4" });
    expect(set.cols).toBeGreaterThan(1);
    expect(set.rows).toBeGreaterThan(1);
    expect(set.pages).toHaveLength(set.cols * set.rows);
    expect(set.reticles.some((r) => r.sheets.length === 4)).toBe(true);
    expect(set.reticles.every((r) => r.sheets.length >= 2)).toBe(true);
    expect(new Set(set.reticles.map((r) => r.label)).size).toBe(set.reticles.length);
  });

  it("tiles a whole drawing sheet the same way: each sheet a window onto it, at the sheet's own scale", () => {
    // a drawing 400 × 300 mm whose viewBox is in paper units, 2 to the mm
    const sheet = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" font-family="Arial"><rect id="content" width="800" height="600"/></svg>`;
    const set = sheetPages(sheet, 400, 300, { title: "Bench", units: "mm", paper: "a4" });
    expect(set).toMatchObject({ width: 400, height: 300, cols: 2, rows: 2 });
    expect(set.pages[0].svg).toContain("Bench · full-size drawing, views 1 : 1");
    expect(set.pages[0].svg).toContain("drawing 400 × 300 mm");
    const win = (svg: string) => { const m = svg.match(/class="sheet-window" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" viewBox="([\d.\- ]+)"/)!; return { w: Number(m[3]), h: Number(m[4]), box: m[5].split(" ").map(Number) }; };
    const a = win(set.pages[0].svg), b = win(set.pages[1].svg);
    expect(a.box[2] / a.w).toBeCloseTo(2, 6);                // two sheet units to the printed mm: true size
    expect(a.box[3] / a.h).toBeCloseTo(2, 6);
    expect(b.box[0] - a.box[0]).toBeCloseTo((set.tileW - PATTERN.overlap) * 2, 2); // the next window, one step along
    expect(set.pages.every((p) => p.svg.includes('id="content"'))).toBe(true);
    expect(set.reticles.some((r) => r.sheets.length === 4)).toBe(true);
  });

  it("goes into one PDF, a page per sheet at the paper's size", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
    const pdf = new TextDecoder("latin1").decode(pdfWithImages([
      { jpeg, pxW: 3300, pxH: 2550, pageW: 792, pageH: 612 }, { jpeg, pxW: 3300, pxH: 2550, pageW: 792, pageH: 612 },
    ], "Pattern"));
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("/Kids [3 0 R 6 0 R]");
    expect(pdf.match(/\/MediaBox \[0 0 792\.00 612\.00\]/g)).toHaveLength(2);
    // every object is where the cross-reference table says
    const xref = Number(pdf.match(/startxref\n(\d+)/)![1]);
    const rows = pdf.slice(xref).split("\n").slice(3, 3 + 9).map((r) => Number(r.slice(0, 10)));
    rows.forEach((at, i) => expect(pdf.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });
});
