// A one-piece wooden spring clip from a shop sketch (test/clip.model.ts): two laminated sticks and a filler, glued up and
// bandsawn to a pattern. Builds the bundled example and checks it against the sketch's sizes.
//   BUILD_CLIP=/abs/out npx vitest run test/clip.build.test.ts
import { describe, it, beforeAll, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { realSession, expectCommittedExample } from "./helpers";
import { initKernel } from "../src/core/occ/kernel";
import { serializeDocument } from "../src/core/persistence";
import { collideFeatures, evaluateFeatures, GeometryCache } from "../src/core/features";
import { placeComponentSketches } from "../src/core/recompute";
import { resolveParameters } from "../src/core/parameters";
import { cutList, drawingModel, drawingSheet, fullSizeDrawing, fullSizePattern } from "../src/core/drawings";
import { buildClip, annotateClip, CLIP } from "./clip.model";
import type { CadSession } from "../src/core/command/session";

const OUT = process.env.BUILD_CLIP || "";
const wasm = readFileSync(fileURLToPath(new URL("../node_modules/replicad-opencascadejs/dist/replicad_single.wasm", import.meta.url)));
const cache = new GeometryCache();
const IN = 25.4;

function built(s: CadSession) {
  const scope = resolveParameters(s.doc.parameters).scope;
  placeComponentSketches(s.doc, scope);
  return { scope, solids: evaluateFeatures(s.doc, scope, cache) };
}

describe("wooden clip (laminated sticks + filler, sawn to a pattern)", () => {
  beforeAll(async () => { await initKernel({ wasmBinary: wasm }); }, 60000);

  it("builds to the sketch's sizes, dimensions its drawing, and follows its sliders", async () => {
    const s = realSession();
    const ids = await buildClip(s);
    await s.recompute();
    await annotateClip(s, ids, cache);
    if (OUT) writeFileSync(`${OUT}/clip.vibecad.json`, serializeDocument(s.doc));
    expectCommittedExample(s, "clip");
    for (const k of Object.values(s.doc.sketches)) expect(k.status.fullyConstrained, k.name).toBe(true);

    const { scope, solids } = built(s);
    const A = solids[ids.bodies.upper], B = solids[ids.bodies.lower], F = solids[ids.bodies.filler];
    for (const b of [A, B, F]) { expect(b.error).toBeUndefined(); expect(b.mesh).toBeTruthy(); }
    // 8-1/2 long, 3/4 wide; the filler 1/8 × 3/4 × 1-5/8, the legs lying on it
    expect(A.bounds!.max.x).toBeCloseTo(CLIP.length * IN, 3);
    expect(A.bounds!.max.y - A.bounds!.min.y).toBeCloseTo(CLIP.width * IN, 3);
    expect(F.bounds!.max.x - F.bounds!.min.x).toBeCloseTo(CLIP.fillerLength * IN, 3);
    expect(F.bounds!.max.z - F.bounds!.min.z).toBeCloseTo(CLIP.gap * IN, 3);
    expect(A.bounds!.min.z).toBeCloseTo(CLIP.gap * IN / 2, 3);
    expect(A.bounds!.max.z - A.bounds!.min.z).toBeCloseTo(CLIP.tip * IN, 3); // the tip is its highest point
    // the two legs are mirror images
    expect(B.volume!).toBeCloseTo(A.volume!, 2);
    expect(B.bounds!.min.z).toBeCloseTo(-A.bounds!.max.z, 4);
    // glued, not overlapping
    expect(collideFeatures(s.doc, scope).overlaps.filter((c) => c.volume > 1e-3)).toEqual([]);
    expect(cutList(s.doc, scope, solids).map((r) => `${r.qty} ${r.part} ${r.material}`)).toEqual(["2 Side piece Walnut", "1 Filler Maple"]);

    // the drawing: width; closed-end detail (filler from the round's centre, leg 5/16, filler 1/8, 3/4 across,
    // R 3/8); tip detail (waist, its distance from the end, the sweep's start, the tip's rise, its flat)
    // It is published in inches, as the sketch is; the same sheet can be asked for in millimetres.
    const drawn = (units?: string) => {
      const b = built(s);
      const { svg, sheet } = drawingSheet(s.doc, b.scope, { title: "Wooden clip", ...(units ? { units } : {}) }, b.solids, drawingModel(s.doc, b.scope, cache));
      return { svg, values: sheet.dimensions.map((d) => d.broken ?? d.text) };
    };
    const at0 = drawn();
    // every length to the nearest 1/64 in (drawing.publish { round }): the waist 0.22 reads 7/32, the tip 0.44 7/16
    expect(at0.values).toEqual(["3/4", "1 1/4", "5/16", "1/8", "3/4", "R3/8", "7/32", "1 1/4", "5/8", "7/16", "1/8"]);
    expect(at0.svg).toContain("units in, to the nearest 1/64 in");
    expect(at0.svg).toContain(">8 1/2<");                 // the overall length, drawn by the sheet
    expect(at0.svg).toContain("units in");
    expect(at0.svg).toContain("Designed by Keith Olive"); // the designer, in the title block
    expect(at0.svg).toContain("this bar is 2 in when printed at 100 % on A4");
    expect(at0.svg).toContain("DETAIL A (2×)");
    expect(at0.svg).toContain("DETAIL B (2×)");
    const mm = drawn("mm");
    expect(mm.values).toEqual(["19", "31.8", "7.9", "3.2", "19.1", "R9.5", "5.6", "31.8", "15.7", "11.2", "3.2"]);
    expect(mm.svg).toContain(">215.9<");
    expect(mm.svg).toContain("this bar is 50 mm");
    if (OUT) { writeFileSync(`${OUT}/clip.drawing.svg`, at0.svg); writeFileSync(`${OUT}/clip.drawing.mm.svg`, mm.svg); }

    // the full-size pattern: the side (front) view, which fits one landscape Letter sheet at 1 : 1
    const pattern = fullSizePattern(s.doc, scope, {}, solids);
    expect(pattern.view).toBe("front");
    expect(pattern).toMatchObject({ paper: "letter", landscape: true, cols: 1, rows: 1 });
    expect(pattern.width).toBeCloseTo(215.9, 1);
    expect(pattern.pages[0].svg).toContain('width="279.4mm" height="215.9mm"');
    expect(pattern.pages[0].svg).toContain("outline 8 1/2 × 1 in");
    expect(pattern.pages[0].svg).toContain("full size 1 : 1 · designed by Keith Olive");
    if (OUT) pattern.pages.forEach((pg, i) => writeFileSync(`${OUT}/clip.pattern.${i + 1}.svg`, pg.svg));
    // the whole drawing at full size: its views at 1 : 1 with the dimensions, details (2 : 1) and cut list, over
    // as many Letter sheets as that takes, joined at registration marks
    const b0 = built(s);
    const whole = fullSizeDrawing(s.doc, b0.scope, {}, b0.solids, drawingModel(s.doc, b0.scope, cache));
    expect(whole.pages.length).toBeGreaterThan(1);
    expect(whole.pages.length).toBe(whole.cols * whole.rows);
    expect(whole.reticles.length).toBeGreaterThan(0);
    expect(whole.pages[0].svg).toContain("Wooden clip · full-size drawing, views 1 : 1 · designed by Keith Olive");
    expect(whole.pages[0].svg).toContain("scale 1 : 1 (full size)");
    expect(whole.pages[0].svg).toContain("DETAIL A (2×)");
    // the front view is 8 1/2 in across on the drawing: its overall dimension's line is 215.9 mm of sheet
    const full = drawingSheet(s.doc, b0.scope, { title: "Wooden clip", fullSize: true }, b0.solids, drawingModel(s.doc, b0.scope, cache));
    const frontView = full.sheet.views.find((v) => v.id === "front")!;
    expect(frontView.scale).toBeCloseTo(1120 / 297, 3);
    expect(full.sheet.views.find((v) => v.kind === "detail")!.scale).toBeCloseTo(2 * 1120 / 297, 3);
    if (OUT) whole.pages.forEach((pg, i) => writeFileSync(`${OUT}/clip.whole.${i + 1}.svg`, pg.svg));
    // a 12 in pair is longer than a sheet: two sheets, with registration marks in their overlap
    await s.dispatch("parameter.set", { name: "length", expression: "12" }); await s.recompute();
    const long = fullSizePattern(s.doc, built(s).scope, {}, built(s).solids);
    expect(long).toMatchObject({ cols: 2, rows: 1 });
    expect(long.reticles).toEqual([{ label: "A", sheets: [1, 2] }]);
    if (OUT) long.pages.forEach((pg, i) => writeFileSync(`${OUT}/clip12.pattern.${i + 1}.svg`, pg.svg));
    await s.dispatch("parameter.set", { name: "length", expression: String(CLIP.length) }); await s.recompute();

    // sliders: a longer pair with stouter legs, and the drawing reads the new sizes
    const set = async (name: string, v: number) => { await s.dispatch("parameter.set", { name, expression: String(v) }); await s.recompute(); };
    await set("length", 10); await set("root", 0.5); await set("gap", 0.25);
    const b1 = built(s).solids;
    expect(b1[ids.bodies.upper].bounds!.max.x).toBeCloseTo(254, 3);
    expect(b1[ids.bodies.upper].volume!).toBeGreaterThan(A.volume! * 1.3);
    expect(b1[ids.bodies.filler].bounds!.max.z).toBeCloseTo(0.125 * IN, 3);
    expect(drawn().values.slice(0, 6)).toEqual(["3/4", "1", "1/2", "1/4", "1 1/4", "R5/8"]);

    // the stouter variant in the photographs
    await set("length", 8.5); await set("root", CLIP.root); await set("gap", CLIP.gap);
    await s.setActiveConfiguration("As photographed");
    const b2 = built(s).solids;
    expect(b2[ids.bodies.upper].error).toBeUndefined();
    expect(b2[ids.bodies.upper].bounds!.max.z).toBeCloseTo((0.62 + 0.0625) * IN, 3);
  });
});
