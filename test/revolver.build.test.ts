// The revolver cigarette holder (test/revolver.model.ts): builds the bundled example, checks its motion (one
// chamber per press, nothing passing through anything else with the pawls flexing), and writes the print files.
//   BUILD_REVOLVER=/abs/out npx vitest run test/revolver.build.test.ts
import { describe, it, beforeAll, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { realSession, expectCommittedExample, forkSession } from "./helpers";
import { initKernel, blobOfShape, boundsOfShape, rotateShape, translateShape } from "../src/core/occ/kernel";
import { serializeDocument } from "../src/core/persistence";
import { collideFeatures, evaluateBodies, evaluateFeatures } from "../src/core/features";
import { placeComponentSketches, resolveComponentWorld } from "../src/core/recompute";
import { resolveParameters } from "../src/core/parameters";
import { evaluateIntents } from "../src/model/concepts/intents";
import { buildRevolver, ride, PAWL_RIDE, STOP_RIDE, R, type RevolverIds } from "./revolver.model";
import { evaluate } from "../src/math/expr";
import type { CadSession } from "../src/core/command/session";

const OUT = process.env.BUILD_REVOLVER || "";
const wasm = readFileSync(fileURLToPath(new URL("../node_modules/replicad-opencascadejs/dist/replicad_single.wasm", import.meta.url)));

/** Pose `s` at press `t` (with the pawl's own flex, or `dp` forced) and return the scope it resolved to. */
async function pose(s: CadSession, t: number) {
  await s.dispatch("parameter.set", { name: "t", expression: String(t) });
  await s.recompute();
  const scope = resolveParameters(s.doc.parameters).scope;
  placeComponentSketches(s.doc, scope);
  return scope;
}
/** How far round (°, 0–360) the cylinder is. */
function turned(s: CadSession, ids: RevolverIds, scope: Record<string, number>) {
  const T = resolveComponentWorld(s.doc, scope).get(ids.cylinder)!;
  return (((Math.atan2(T.x.y, T.x.x) * 180) / Math.PI) + 360) % 360;
}

describe("revolver cigarette holder", () => {
  let s: CadSession, ids: RevolverIds;
  beforeAll(async () => {
    await initKernel({ wasmBinary: wasm });
    s = realSession();
    ids = await buildRevolver(s);
    await s.recompute();
  }, 120000);

  it("builds the committed example: five parts to print, and the cigarettes they hold", async () => {
    // as generated, before any test poses it (a pose is a parameter.set step, which would be saved with it)
    const scope = resolveParameters(s.doc.parameters).scope;
    placeComponentSketches(s.doc, scope);
    expect(s.doc.operations.some((o) => o.type === "parameter.set")).toBe(false);
    if (OUT) writeFileSync(`${OUT}/revolver.vibecad.json`, serializeDocument(s.doc));
        expectCommittedExample(s, "revolver");
    for (const k of Object.values(s.doc.sketches)) expect(k.status.conflicting, k.name).toBe(false);
    const solids = Object.values(evaluateFeatures(s.doc, scope)).filter((b) => b.mesh);
    expect(solids.map((b) => b.name).slice(0, 5).sort()).toEqual(["Button bar", "Cylinder body", "Deck", "Stop pawl", "Tray"]);
    expect(solids.map((b) => b.name).slice(5)).toEqual([...Array.from({ length: 6 }, (_, k) => [`Cigarette ${k + 1}`, `Filter tip ${k + 1}`]).flat()]);
    for (const b of solids) expect(b.error, b.name).toBeUndefined();
    // assembled and at rest, nothing overlaps (the cigarettes stand in their chambers)
    expect(collideFeatures(s.doc, scope).overlaps).toEqual([]);
    // each flexing member stays within PLA's 2 % (the return spring is the one that works hardest)
    const checks = evaluateIntents(s.doc).results;
    expect(checks.map((r) => r.ok)).toEqual([true, true, true]);
    // measured from each spring's free shape: its preload and its working deflection together
    expect(checks.map((r) => +r.lhs.toFixed(2))).toEqual([1.41, 0.44, 0.75]);
  });

  it("turns one chamber per press, and holds it while the button comes back", async () => {
    expect(turned(s, ids, await pose(s, 0))).toBeCloseTo(0, 6);
    const half = await pose(s, 0.5);                       // pressed right in
    expect(half.travel).toBeCloseTo(R.travel, 9);
    expect(turned(s, ids, half)).toBeCloseTo(60, 6);
    expect(turned(s, ids, await pose(s, 0.75))).toBeCloseTo(60, 6); // coming back: the stop holds it
    for (const n of [1, 2, 5]) expect(turned(s, ids, await pose(s, n))).toBeCloseTo(60 * n, 6);
    expect(turned(s, ids, await pose(s, 6))).toBeCloseTo(0, 6);     // six presses: once round
    // the first 1.5 mm is slack (room for the hook to drop in behind its peg): the cylinder hasn't moved
    const slack = await pose(s, 0.04);
    expect(slack.travel).toBeCloseTo(0.616, 9);
    expect(turned(s, ids, slack)).toBeCloseTo(0, 6);
    // the pawls flex only when they must: the hook on the way back, the stop on the way in
    expect((await pose(s, 0.25)).dp).toBe(0);
    expect((await pose(s, 0.25)).ds).toBeGreaterThan(1);
    expect((await pose(s, 0.65)).dp).toBeGreaterThan(0.3);    // part-way up the peg
    expect((await pose(s, 0.8)).dp).toBeCloseTo(1.57, 9);     // right under it
    expect((await pose(s, 0.8)).ds).toBeCloseTo(0, 6);
    expect(Math.max(...Array.from({ length: 101 }, (_, k) => evaluate(ride("x", PAWL_RIDE), { x: -8 + k * 0.12 })))).toBeCloseTo(1.57, 9);
    expect(Math.max(...Array.from({ length: 121 }, (_, k) => evaluate(ride("x", STOP_RIDE), { x: k * 0.5 })))).toBeCloseTo(2.42, 6);
  });

  it("raises the cigarette that comes to the front, as the same press turns it there", async () => {
    /** How high each cigarette's foot is above the deck. */
    const feet = (scope: Record<string, number>) => {
      const world = resolveComponentWorld(s.doc, scope);
      return Array.from({ length: 6 }, (_, k) => +world.get(Object.values(s.doc.components).find((c) => c.name === `Cigarette ${k + 1}`)!.id)!.origin.z.toFixed(2) + 0);
    };
    // at rest the one at the front (chamber 2, at +Y) stands 6 mm up on the bump; the rest are down on the deck
    expect(feet(await pose(s, 0))).toEqual([0, 6.05, 0, 0, 0, 0]);
    // half-way through the turn the one leaving is on its way down and the one coming is on its way up
    const mid = feet(await pose(s, 0.3));
    expect(mid[1]).toBeGreaterThan(1); expect(mid[1]).toBeLessThan(6);
    expect(mid[0]).toBeGreaterThan(1); expect(mid[0]).toBeLessThan(6);
    expect(mid.slice(2)).toEqual([0, 0, 0, 0]);
    // pressed home: the next one (chamber 1) is at the front and right up; it stays up as the button returns
    expect(feet(await pose(s, 0.5))).toEqual([6.05, 0, 0, 0, 0, 0]);
    expect(feet(await pose(s, 1))).toEqual([6.05, 0, 0, 0, 0, 0]);
    expect(feet(await pose(s, 2))).toEqual([0, 0, 0, 0, 0, 6.05]);
  });

  it("stays clear of itself through a whole press, the pawls flexing over the pegs", async () => {
    const hits: string[] = [];
    for (let k = 0; k <= 25; k++) {
      const t = k / 25, scope = await pose(s, t); // (the pose first: it replaces s.doc)
      const c = collideFeatures(s.doc, scope);
      expect(c.buildError, `t = ${t}`).toBeUndefined();
      for (const o of c.overlaps) if (o.volume > 0.005) hits.push(`t = ${t} (in ${(scope.travel as number).toFixed(2)}, turned ${(scope.adv as number).toFixed(1)}, hook ${(scope.dp as number).toFixed(2)}, stop ${(scope.ds as number).toFixed(2)}): ${o.a} × ${o.b} ${o.volume.toFixed(3)} mm³`);
    }
    expect(hits).toEqual([]);
    // and the check is live: a hook that didn't flex would go through the peg it rides back over
    const rigid = await forkSession(s);
    await rigid.dispatch("parameter.set", { name: "dp", expression: "0" });
    const sc = await pose(rigid, 0.8);
    const through = collideFeatures(rigid.doc, sc).overlaps;
    expect(through.map((o) => `${o.a} × ${o.b}`)).toEqual(["Cylinder body × Button bar"]);
    expect(through[0].volume).toBeGreaterThan(1);
  }, 300000);

  it("keeps the button's bar straight: a rail on the tray floor in a groove under the bar, through the whole stroke", async () => {
    // pushed sideways by more than the groove's 0.2 mm of clearance, the bar would be in the rail: at rest and pressed
    for (const t of [0, 0.5]) for (const dy of [-0.5, 0.5]) {
      const f = await forkSession(s);
      const slide = Object.values(f.doc.joints ?? {}).find((j) => j.name === "Button in the tray")!;
      const edit = f.timeline.find((o) => o.type === "joint.create" && o.createdIds?.includes(slide.id))!;
      expect((await f.editOperation(edit.opId, { ...edit.params, baseOrigin: { x: 0, y: dy, z: 0 } })).ok).toBe(true);
      const scope = await pose(f, t);
      const hit = collideFeatures(f.doc, scope).overlaps.filter((o) => o.a === "Tray" && o.b === "Button bar");
      expect(hit.length, `t ${t}, pushed ${dy}`).toBe(1);
      expect(hit[0].volume).toBeGreaterThan(5); // along most of the rail, not a corner
    }
  }, 120000);

  it("stops at the end of the stroke, and its springs are loaded at rest", async () => {
    const world = (scope: Record<string, number>) => resolveComponentWorld(s.doc, scope).get(ids.button)!.origin.x;
    // right in, the thumb pad is on the tray's end wall: the stroke ends at `travel`, not past it
    const scope = await pose(s, 0.5);
    expect(world(scope)).toBeCloseTo(R.travel, 9);
    const pad = Object.values(evaluateFeatures(s.doc, scope)).find((b) => b.name === "Button bar")!.bounds!.min.x + 1.8;
    expect(pad).toBeCloseTo(R.x0, 6);
    // at rest the return spring is already bent against its rib, and each pawl arm is sprung against its seat:
    // printed (free), the spring is straight and the arms stand 0.8 mm past where their seats hold them
    const rest = await pose(s, 0);
    expect(rest.leafBack).toBe(R.leafPre);
    const free = await forkSession(s);
    await free.dispatch("parameter.set", { name: "free", expression: "1" });
    const f = await pose(free, 0);
    expect([f.leafBack, f.dpd, f.dsd]).toEqual([0, -R.hookPre, -R.stopPre]);
    // (free, the arms are through their seats, and the stop's tooth is into the hub: that overlap is the preload)
    const sprung = collideFeatures(free.doc, f).overlaps.map((o) => `${o.a} × ${o.b}`).sort();
    expect(sprung).toEqual(["Stop pawl × Cylinder body", "Tray × Button bar", "Tray × Stop pawl"]);
  }, 120000);

  it("writes the print files: each part alone, as it goes on the bed, its springs unloaded", async () => {
    await pose(s, 0);
    const free = await forkSession(s);
    await free.dispatch("parameter.set", { name: "free", expression: "1" });
    const scope = await pose(free, 0);
    const { bodies } = evaluateBodies(free.doc, scope);
    try {
      const byName = (n: string) => bodies.find((b) => b.name === n)!.shape;
      // the cylinder goes muzzle down, so its ratchet is on top; the rest print as they sit
      const flipped = rotateShape(byName("Cylinder body"), 180, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
      const plates = { frame: byName("Tray"), button: byName("Button bar"), "stop-pawl": byName("Stop pawl"), deck: byName("Deck"), cylinder: flipped };
      const sizes: Record<string, number[]> = {};
      for (const [name, shape] of Object.entries(plates)) {
        const b = boundsOfShape(shape);
        const onBed = translateShape(shape, { x: -(b.min.x + b.max.x) / 2, y: -(b.min.y + b.max.y) / 2, z: -b.min.z });
        const bb = boundsOfShape(onBed);
        sizes[name] = [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z].map((v) => +v.toFixed(1));
        expect(bb.min.z).toBeCloseTo(0, 6);
        if (OUT) writeFileSync(`${OUT}/revolver-${name}.stl`, Buffer.from(await blobOfShape(onBed, "stl").arrayBuffer()));
        onBed.delete();
      }
      flipped.delete();
      expect(sizes).toEqual({ frame: [71, 50, 29.5], button: [67.1, 38.4, 9.5], "stop-pawl": [34, 10, 5.6], deck: [50.1, 44.6, 7.6], cylinder: [37, 37, 80] });
    } finally { for (const b of bodies) b.shape.delete(); }
  });
});
