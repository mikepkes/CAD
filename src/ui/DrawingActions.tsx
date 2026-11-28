// What a shop drawing offers besides the sheet, shared by the editor's drawing
// dialog and the viewer's Plans page: the units it is written in (US inches or
// metric), and its downloads — the sheet as a PDF or SVG, the full-size (1 : 1)
// pattern as a PDF tiled over Letter or A4, and the cut list as CSV.

import { useState } from "react";
import { useStore } from "../model/store";
import { Button, Pills } from "./kit/primitives";
import type { CutPart } from "../core/drawings";
import { lengthText, type DrawingRound, type DrawingUnits } from "../core/drawingAnnotations";
import { PAPERS, paperFor, type PaperId } from "../core/patternPages";
import { pagesPdf, saveBlob, sheetPdf } from "./pdf";

/** The cut list as CSV (one row per distinct part), in millimetres or decimal inches. */
export function cutListCsv(parts: CutPart[], units: DrawingUnits = "mm"): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const n = (mm: number) => (units === "in" ? +(mm / 25.4).toFixed(4) : Math.round(mm * 10) / 10);
  return [`part,qty,material,thickness_${units},width_${units},length_${units}`, ...parts.map((p) => [q(p.part), p.qty, q(p.material), n(p.thickness), n(p.width), n(p.length)].join(","))].join("\n") + "\n";
}

/** A cut-list size as the sheet writes it: "100 × 100 × 750", "1/8 × 3/4 × 1 5/8". */
export const partSize = (p: CutPart, units: DrawingUnits = "mm", round?: DrawingRound) => `${lengthText(p.thickness, units, round)} × ${lengthText(p.width, units, round)} × ${lengthText(p.length, units, round)}`;

/** A file name from a drawing's title. */
export const drawingFile = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "drawing";

const saveText = (name: string, text: string, type: string) => saveBlob(name, new Blob([text], { type }));

/** US or metric: the drawing is redrawn in the one chosen. */
export function UnitsToggle(p: { units: DrawingUnits }) {
  const setUnits = useStore((s) => s.setDrawingUnits);
  return (
    <Pills ariaLabel="Drawing units" value={p.units} onChange={setUnits} options={[
      { key: "in", label: "US (in)", title: "Dimensions and the cut list in inches, as fractions to 1/64" },
      { key: "mm", label: "Metric (mm)", title: "Dimensions and the cut list in millimetres" },
    ]} />
  );
}

/** The drawing's downloads. Each is a button named for what it saves; the toast (a live region) says when it has. */
export function DrawingDownloads(p: { svg: string; title: string; parts: CutPart[]; units: DrawingUnits }) {
  const [busy, setBusy] = useState<"pdf" | "pattern" | "whole" | null>(null);
  const [paper, setPaper] = useState<PaperId | null>(null); // null: the units' own (Letter for inches, A4 for mm)
  const sheets = paper ?? paperFor(p.units);
  const file = drawingFile(p.title);
  const said = (text: string) => useStore.setState({ toast: { kind: "info", text } });
  const failed = (what: string) => (e: unknown) => useStore.setState({ toast: { kind: "error", text: `${what} failed: ${(e as Error).message}` } });

  const pdf = () => {
    setBusy("pdf");
    sheetPdf(p.svg, p.title)
      .then((b) => { saveBlob(`${file}.pdf`, b); said(`Saved ${file}.pdf`); })
      .catch(failed("PDF"))
      .finally(() => setBusy(null));
  };
  /** The full-size pattern (one view's outline), or with `whole` the whole drawing at full size. */
  const pattern = (whole = false) => {
    setBusy(whole ? "whole" : "pattern");
    useStore.getState().drawingPattern(whole ? { paper: sheets, whole } : { paper: sheets })
      .then(async (set) => {
        const name = `${file}-full-size-${whole ? "drawing-" : ""}${sheets}.pdf`;
        saveBlob(name, await pagesPdf(set.pages, `${p.title}: full-size ${whole ? "drawing" : "pattern"}`));
        const n = set.pages.length;
        said(n > 1 ? `Saved ${name}: ${n} sheets (${set.cols} across, ${set.rows} down) to join at the lettered marks. Print at 100 %.` : `Saved ${name}: one sheet. Print at 100 % and check its rulers.`);
      })
      .catch(failed("Pattern"))
      .finally(() => setBusy(null));
  };

  return (
    <span className="drawing-downloads" role="group" aria-label="Download the drawing">
      <Button size="sm" accent disabled={!!busy} onClick={pdf} title="The sheet as a one-page PDF (A4 landscape)">{busy === "pdf" ? "Making PDF…" : "Download PDF"}</Button>
      <span className="drawing-pattern">
        <Button size="sm" disabled={!!busy} onClick={() => pattern()} title="The largest view at true size, to print, cut out and trace. Tiled over several sheets with registration marks when it is larger than one; every sheet carries rulers to check the print's scale.">{busy === "pattern" ? "Making pattern…" : "Full-size pattern (PDF)"}</Button>
        <Button size="sm" disabled={!!busy} onClick={() => pattern(true)} title="This whole drawing with its views at 1 : 1: dimensions, details and the cut list included. Tiled over as many sheets as it takes, with registration marks to join them and rulers to check the print's scale.">{busy === "whole" ? "Making drawing…" : "Full-size drawing (PDF)"}</Button>
        <select className="k-select drawing-paper-size" aria-label="Paper for the full-size pattern" value={sheets} onChange={(e) => setPaper(e.target.value as PaperId)}>
          {(Object.keys(PAPERS) as PaperId[]).map((k) => <option key={k} value={k}>{PAPERS[k].name}</option>)}
        </select>
      </span>
      <Button size="sm" onClick={() => saveText(`${file}.svg`, p.svg, "image/svg+xml")}>Download SVG</Button>
      <Button size="sm" onClick={() => saveText(`${file}-cut-list.csv`, cutListCsv(p.parts, p.units), "text/csv")}>Cut list (CSV)</Button>
    </span>
  );
}

/** The cut list as a table, in the drawing's units. */
export function CutListTable(p: { parts: CutPart[]; units: DrawingUnits; round?: DrawingRound }) {
  return (
    <table>
      <caption className="sr-only">Cut list: each part, how many, and its finished size</caption>
      <thead><tr><th scope="col">Part</th><th scope="col">Qty</th><th scope="col">T × W × L ({p.units})</th></tr></thead>
      <tbody>
        {p.parts.map((row, i) => (
          // the same part and material can come twice in different sizes (two Pins): the row's place keeps keys unique
          <tr key={`${i}:${row.part}:${row.material}`}><td>{row.part}<span className="k-dim"> · {row.material}</span></td><td>{row.qty}</td><td className="k-mono">{partSize(row, p.units, p.round)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}
