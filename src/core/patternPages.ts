// A full-size (1 : 1) pattern of one view, to print, cut out and trace onto stock:
// the view's outline at true size on US Letter or A4, with rulers on every sheet to
// check the printer didn't scale it. A view larger than one sheet is tiled over
// several, overlapping, with matching registration marks in the overlaps (the same
// lettered reticle prints on both sheets: lay one over the other until they agree)
// and a small map of where each sheet goes.
//
// Pure: view segments in, one SVG per sheet out, each in millimetres (its width and
// height attributes are the paper's), so it prints at size from any SVG renderer.
import { lengthText, type DrawingRound, type DrawingUnits, type P2, type Seg } from "./drawingAnnotations";

export type PaperId = "letter" | "a4";
/** Paper sizes, portrait, in mm. */
export const PAPERS: Record<PaperId, { w: number; h: number; name: string }> = {
  letter: { w: 215.9, h: 279.4, name: "US Letter" },
  a4: { w: 210, h: 297, name: "A4" },
};
/** The paper a drawing in `units` is most likely printed on. */
export const paperFor = (units: DrawingUnits): PaperId => (units === "in" ? "letter" : "a4");

/** Sheet furniture, mm: the unprinted margin, the strips above and below the pattern, how much neighbouring
 *  sheets share, and the clear space kept round the outline. */
export const PATTERN = { margin: 10, header: 14, footer: 17, overlap: 15, pad: 4 };

export interface PatternOptions { title?: string; units?: DrawingUnits; paper?: PaperId; /** The view's name, for the heading. */ label?: string; /** Who designed it, credited on every sheet. */ designer?: string; /** What the stated size is rounded to. */ round?: DrawingRound }
export interface PatternPage { svg: string; /** The sheet, mm. */ w: number; h: number; row: number; col: number }
export interface PatternLayout {
  paper: PaperId; landscape: boolean; cols: number; rows: number;
  /** The sheet, mm, as oriented. */
  pageW: number; pageH: number;
  /** The window of a sheet the pattern prints in, mm. */
  tileW: number; tileH: number;
}
export interface PatternSet extends PatternLayout {
  /** The outline's own size, mm. */
  width: number; height: number;
  pages: PatternPage[];
  /** The registration marks, by letter, with the sheets (1-based) each prints on. */
  reticles: { label: string; sheets: number[] }[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
/** How many windows `tile` long, sharing `overlap`, cover `size`. */
const tilesFor = (size: number, tile: number, overlap: number) => (size <= tile + 1e-9 ? 1 : Math.ceil((size - overlap) / (tile - overlap) - 1e-9));

/** How a `w` × `h` mm outline goes on `paper`: the orientation that takes fewer sheets (landscape for a wide
 *  outline when both take the same), and how many across and down. */
export function patternLayout(w: number, h: number, paper: PaperId = "a4", pad = PATTERN.pad): PatternLayout {
  const P = PAPERS[paper], { margin, header, footer, overlap } = PATTERN;
  const fit = (landscape: boolean): PatternLayout => {
    const pageW = landscape ? P.h : P.w, pageH = landscape ? P.w : P.h;
    const tileW = pageW - 2 * margin, tileH = pageH - 2 * margin - header - footer;
    return { paper, landscape, pageW, pageH, tileW, tileH, cols: tilesFor(w + 2 * pad, tileW, overlap), rows: tilesFor(h + 2 * pad, tileH, overlap) };
  };
  const a = fit(w >= h), b = fit(w < h);
  return b.cols * b.rows < a.cols * a.rows ? b : a;
}

/** A registration mark: a ring and cross hairs with its letter, centred at (x, y) mm. */
function reticleSvg(x: number, y: number, label: string): string {
  const R = 3, L = 5.5;
  return `<g class="reticle" data-reticle="${esc(label)}" stroke="#111" stroke-width="0.2" fill="none">` +
    `<circle cx="${r2(x)}" cy="${r2(y)}" r="${R}"/><circle cx="${r2(x)}" cy="${r2(y)}" r="0.9"/>` +
    `<line x1="${r2(x - L)}" y1="${r2(y)}" x2="${r2(x + L)}" y2="${r2(y)}"/><line x1="${r2(x)}" y1="${r2(y - L)}" x2="${r2(x)}" y2="${r2(y + L)}"/>` +
    `<text x="${r2(x + R + 0.8)}" y="${r2(y - R + 0.4)}" font-size="2.8" fill="#111" stroke="none" font-weight="bold">${esc(label)}</text></g>`;
}

/** A ruler `n` units of `unit` mm long from (x, y), ticked `sub` times a unit and numbered (each unit counting
 *  `per`), with its length said above its end. */
function rulerSvg(x: number, y: number, unit: number, n: number, sub: number, name: string, per = 1): string {
  const out = [`<g class="ruler" stroke="#111" stroke-width="0.2">`, `<line x1="${r2(x)}" y1="${r2(y)}" x2="${r2(x + unit * n)}" y2="${r2(y)}"/>`];
  for (let i = 0; i <= n * sub; i++) {
    const tx = r2(x + (unit * i) / sub), whole = i % sub === 0, half = sub % 2 === 0 && i % (sub / 2) === 0;
    out.push(`<line x1="${tx}" y1="${r2(y - (whole ? 3.2 : half ? 2.2 : 1.3))}" x2="${tx}" y2="${r2(y)}"/>`);
    if (whole && (n <= 5 || (i / sub) % 5 === 0)) out.push(`<text x="${tx}" y="${r2(y + 3)}" font-size="2.4" text-anchor="middle" fill="#111" stroke="none">${(i / sub) * per}</text>`);
  }
  out.push(`<text x="${r2(x + unit * n)}" y="${r2(y - 4.2)}" font-size="2.8" text-anchor="end" fill="#111" stroke="none">${esc(name)}</text>`, `</g>`);
  return out.join("");
}

/** What a set of sheets shows, drawn a window at a time: `draw` returns the SVG for the window whose top-left is
 *  (x0, y0) on the joined grid (mm, y down), placed with its top-left at (wx, wy) on the sheet; (ox, oy) is where
 *  the content's own top-left sits on the grid. */
interface Tiled {
  width: number; height: number; pad: number;
  /** After the title in the heading ("Front view · full size 1 : 1"), and what the size is of ("outline"). */
  heading: string; sized: string;
  draw: (w: { n: number; x0: number; y0: number; wx: number; wy: number; ox: number; oy: number; tileW: number; tileH: number }) => string;
}

/** Sheets of `paper` covering `t`, at true size: one when it fits, else overlapping ones with registration marks
 *  in the overlaps, each with its heading, the map of the sheets and the print-check rulers. */
function tilePages(t: Tiled, opts: PatternOptions): PatternSet {
  const units = opts.units === "in" ? "in" : "mm", title = opts.title ?? "Pattern", { width, height } = t;
  const L = patternLayout(width, height, opts.paper ?? paperFor(units), t.pad);
  const { margin, header, overlap } = PATTERN, { cols, rows, tileW, tileH, pageW, pageH } = L;
  const stepX = tileW - overlap, stepY = tileH - overlap;
  // the grid the sheets make once joined, with the content centred in it
  const gridW = cols > 1 ? cols * stepX + overlap : tileW, gridH = rows > 1 ? rows * stepY + overlap : tileH;
  const ox = (gridW - width) / 2, oy = (gridH - height) / 2;

  // registration marks: in each overlap between columns, at every row's middle and at the rows' overlaps
  // (those print on four sheets); and in each overlap between rows, at every column's middle
  const marks: { x: number; y: number }[] = [];
  for (let c = 1; c < cols; c++) {
    const x = c * stepX + overlap / 2;
    for (let r = 0; r < rows; r++) marks.push({ x, y: r * stepY + tileH / 2 });
    for (let r = 1; r < rows; r++) marks.push({ x, y: r * stepY + overlap / 2 });
  }
  for (let r = 1; r < rows; r++) for (let c = 0; c < cols; c++) marks.push({ x: c * stepX + tileW / 2, y: r * stepY + overlap / 2 });
  const letter = (i: number) => (i < 26 ? "" : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));
  const reticles = marks.map((m, i) => ({ ...m, label: letter(i), sheets: [] as number[] }));

  const count = cols * rows, pages: PatternPage[] = [];
  const size = `${lengthText(width, units, opts.round)} × ${lengthText(height, units, opts.round)} ${units}`;
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const n = row * cols + col + 1, x0 = col * stepX, y0 = row * stepY, wx = margin, wy = margin + header;
    const X = (gx: number) => r2(wx + gx - x0), Y = (gy: number) => r2(wy + gy - y0);
    const o: string[] = [];
    o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${r2(pageW)}mm" height="${r2(pageH)}mm" viewBox="0 0 ${r2(pageW)} ${r2(pageH)}" font-family="Helvetica,Arial,sans-serif">`);
    o.push(`<rect x="0" y="0" width="${r2(pageW)}" height="${r2(pageH)}" fill="#ffffff"/>`);
    // heading: what it is, which sheet, and the map of the sheets
    const where = count > 1 ? `Sheet ${n} of ${count} (row ${row + 1}, column ${col + 1})` : "One sheet";
    o.push(`<text x="${margin}" y="${margin + 4.5}" font-size="4.2" font-weight="bold" fill="#111">${esc(title)} · ${esc(t.heading)}${opts.designer ? ` · designed by ${esc(opts.designer)}` : ""}</text>`);
    o.push(`<text x="${margin}" y="${margin + 10}" font-size="2.9" fill="#444">${where} · ${esc(t.sized)} ${esc(size)} · print at 100 % (“Actual size”), not “Fit to page”</text>`);
    if (count > 1) {
      const cw = 5, ch = 3.6, mx = pageW - margin - cols * cw, my = margin;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) o.push(`<rect class="map${r === row && c === col ? " map-here" : ""}" x="${r2(mx + c * cw)}" y="${r2(my + r * ch)}" width="${cw}" height="${ch}" fill="${r === row && c === col ? "#111" : "#fff"}" stroke="#111" stroke-width="0.2"/>`);
    }
    // the window, and where the neighbouring sheets' windows end inside it
    o.push(`<rect x="${wx}" y="${wy}" width="${r2(tileW)}" height="${r2(tileH)}" fill="none" stroke="#999" stroke-width="0.15"/>`);
    o.push(t.draw({ n, x0, y0, wx, wy, ox, oy, tileW, tileH }));
    const dash = (x1: number, y1: number, x2: number, y2: number) => o.push(`<line class="overlap" x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(x2)}" y2="${r2(y2)}" stroke="#999" stroke-width="0.15" stroke-dasharray="2 1.5"/>`);
    if (col > 0) dash(wx + overlap, wy, wx + overlap, wy + tileH);
    if (col < cols - 1) dash(wx + tileW - overlap, wy, wx + tileW - overlap, wy + tileH);
    if (row > 0) dash(wx, wy + overlap, wx + tileW, wy + overlap);
    if (row < rows - 1) dash(wx, wy + tileH - overlap, wx + tileW, wy + tileH - overlap);
    for (const m of reticles) {
      if (m.x < x0 - 1e-6 || m.x > x0 + tileW + 1e-6 || m.y < y0 - 1e-6 || m.y > y0 + tileH + 1e-6) continue;
      m.sheets.push(n);
      o.push(reticleSvg(X(m.x), Y(m.y), m.label));
    }
    // the print check: two rulers under the window, one in each system
    const ry = wy + tileH + 6.5;
    o.push(`<g class="print-check">`);
    o.push(rulerSvg(wx, ry, 10, 10, 2, "100 mm", 10));
    o.push(rulerSvg(wx + 112, ry, 25.4, 3, 4, "3 in"));
    o.push(`<text x="${wx}" y="${r2(ry + 8.2)}" font-size="2.9" fill="#444">Print check: measure the rulers. If they are not 100 mm and 3 in, the printer scaled the page: print again at 100 %.${count > 1 ? " Join sheets by laying each lettered mark over its twin." : ""}</text>`);
    o.push(`</g>`, `</svg>`);
    pages.push({ svg: o.join("\n"), w: pageW, h: pageH, row, col });
  }
  return { ...L, width, height, pages, reticles: reticles.map(({ label, sheets }) => ({ label, sheets })) };
}

/** The sheets of a full-size pattern of `segs` (a view's lines, mm, u right / v up). */
export function patternPages(segs: Seg[], opts: PatternOptions = {}): PatternSet {
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [a, b] of segs) for (const p of [a, b]) { minU = Math.min(minU, p[0]); maxU = Math.max(maxU, p[0]); minV = Math.min(minV, p[1]); maxV = Math.max(maxV, p[1]); }
  if (!Number.isFinite(minU)) { minU = maxU = minV = maxV = 0; }
  return tilePages({
    width: maxU - minU, height: maxV - minV, pad: PATTERN.pad,
    heading: `${opts.label ? `${opts.label} view · ` : ""}full size 1 : 1`, sized: "outline",
    // the outline, clipped to the window
    draw: ({ n, x0, y0, wx, wy, ox, oy, tileW, tileH }) => {
      const G = (p: P2): P2 => [ox - minU + p[0], oy + maxV - p[1]];
      const o = [`<clipPath id="win${n}"><rect x="${wx}" y="${wy}" width="${r2(tileW)}" height="${r2(tileH)}"/></clipPath>`,
        `<g class="outline" clip-path="url(#win${n})" stroke="#111" stroke-width="0.3" stroke-linecap="round">`];
      for (const sg of segs) {
        const a = G(sg[0]), b = G(sg[1]);
        if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x0 + tileW || Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y0 + tileH) continue;
        o.push(`<line x1="${r2(wx + a[0] - x0)}" y1="${r2(wy + a[1] - y0)}" x2="${r2(wx + b[0] - x0)}" y2="${r2(wy + b[1] - y0)}"/>`);
      }
      o.push(`</g>`);
      return o.join("\n");
    },
  }, opts);
}

/** The sheets of a whole drawing at full size: `svg` is a drawing sheet `w` × `h` mm as it prints (its viewBox in
 *  any units), shown a window at a time. The drawing's own views, dimensions, details and cut list all come at
 *  the size they were drawn, so a sheet drawn with its views at 1 : 1 prints them at 1 : 1. */
export function sheetPages(svg: string, w: number, h: number, opts: PatternOptions = {}): PatternSet {
  const open = svg.match(/^<svg\b[^>]*>/)?.[0] ?? "", box = open.match(/viewBox="([\d.\-e\s]+)"/)?.[1].trim().split(/\s+/).map(Number) ?? [0, 0, w, h];
  const inner = svg.slice(open.length).replace(/<\/svg>\s*$/, ""), k = box[2] / w; // the sheet's units per mm
  return tilePages({
    width: w, height: h, pad: 0, heading: "full-size drawing, views 1 : 1", sized: "drawing",
    draw: ({ x0, y0, wx, wy, ox, oy, tileW, tileH }) =>
      `<svg class="sheet-window" x="${wx}" y="${wy}" width="${r2(tileW)}" height="${r2(tileH)}" viewBox="${r2(box[0] + (x0 - ox) * k)} ${r2(box[1] + (y0 - oy) * k)} ${r2(tileW * k)} ${r2(tileH * k)}" preserveAspectRatio="xMinYMin meet" overflow="hidden" font-family="Helvetica,Arial,sans-serif">${inner}</svg>`,
  }, opts);
}
