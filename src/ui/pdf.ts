// PDFs of drawing sheets: each SVG rasterised at print resolution and wrapped in
// a minimal PDF (a page per sheet, one JPEG image filling it). No library: the
// PDF is a handful of objects and a cross-reference table.

/** A4 landscape in PDF points (1/72 in). The sheet's viewBox is A4 landscape too. */
export const A4_LANDSCAPE = { w: 841.89, h: 595.28 };

/** One page of a PDF: a JPEG (`pxW`×`pxH`) shown edge to edge on a page `pageW`×`pageH` pt. */
export interface PdfPage { jpeg: Uint8Array; pxW: number; pxH: number; pageW: number; pageH: number }

/** The PDF bytes of `pages`, each a JPEG filling its own page (pages may differ in size). */
export function pdfWithImages(pages: PdfPage[], title = "Drawing"): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let at = 0;
  const put = (b: Uint8Array | string) => { const u = typeof b === "string" ? enc.encode(b) : b; chunks.push(u); at += u.length; };
  const obj = (n: number, body: string | (() => void)) => { offsets[n] = at; put(`${n} 0 obj\n`); if (typeof body === "string") put(body); else body(); put("\nendobj\n"); };
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, "?");
  // objects: 1 catalog, 2 pages, then per page its page, image and content; the info last
  const first = (i: number) => 3 + i * 3, info = 3 + pages.length * 3;
  put("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${first(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  pages.forEach((pg, i) => {
    const n = first(i), W = pg.pageW.toFixed(2), H = pg.pageH.toFixed(2);
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    obj(n + 1, () => { put(`<< /Type /XObject /Subtype /Image /Width ${pg.pxW} /Height ${pg.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>\nstream\n`); put(pg.jpeg); put("\nendstream"); });
    obj(n + 2, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  obj(info, `<< /Title (${esc(title)}) /Producer (VibeCAD) >>`);
  const xref = at;
  put(`xref\n0 ${info + 1}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  put(`trailer\n<< /Size ${info + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(at);
  let k = 0;
  for (const c of chunks) { out.set(c, k); k += c.length; }
  return out;
}

/** The PDF bytes of one page `pageW`×`pageH` pt showing a JPEG (`pxW`×`pxH`) edge to edge. */
export function pdfWithImage(jpeg: Uint8Array, pxW: number, pxH: number, pageW = A4_LANDSCAPE.w, pageH = A4_LANDSCAPE.h, title = "Drawing"): Uint8Array {
  return pdfWithImages([{ jpeg, pxW, pxH, pageW, pageH }], title);
}

/** Rasterise an SVG onto a white `pxW`×`pxH` canvas and return it as a JPEG. Browser only. */
async function svgJpeg(svg: string, pxW: number, pxH: number): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "sync";
    await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(new Error("the sheet would not render")); img.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = pxW; canvas.height = pxH;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, pxW, pxH);
    g.drawImage(img, 0, 0, pxW, pxH);
    const jpeg = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("could not encode the sheet"))), "image/jpeg", 0.92));
    return new Uint8Array(await jpeg.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Rasterise a drawing sheet (SVG) at `dpi` on A4 landscape and return it as a PDF blob. Browser only. */
export async function sheetPdf(svg: string, title: string, dpi = 300): Promise<Blob> {
  const pxW = Math.round((A4_LANDSCAPE.w / 72) * dpi), pxH = Math.round((A4_LANDSCAPE.h / 72) * dpi);
  const bytes = pdfWithImages([{ jpeg: await svgJpeg(svg, pxW, pxH), pxW, pxH, pageW: A4_LANDSCAPE.w, pageH: A4_LANDSCAPE.h }], title);
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
}

/** A PDF of several sheets, each an SVG `w`×`h` mm printed at that size (a full-size pattern's pages: the
 *  page is exactly the paper, so printing at 100 % keeps the scale). Browser only. */
export async function pagesPdf(pages: { svg: string; w: number; h: number }[], title: string, dpi = 300): Promise<Blob> {
  const out: PdfPage[] = [];
  for (const p of pages) {
    const pxW = Math.round((p.w / 25.4) * dpi), pxH = Math.round((p.h / 25.4) * dpi);
    out.push({ jpeg: await svgJpeg(p.svg, pxW, pxH), pxW, pxH, pageW: (p.w / 25.4) * 72, pageH: (p.h / 25.4) * 72 });
  }
  return new Blob([pdfWithImages(out, title) as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
}

/** Save a blob as a file. */
export function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
