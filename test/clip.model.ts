// A one-piece wooden spring clip after Keith Olive's shop sketch, built the way the sketch says to make them:
// two 3/4" × 3/4" × 8-1/2" sticks (each glued up from three 1/4" strips) with a 1/8" filler glued between
// them at one end (the closed end), then the pattern traced on the side of that blank and bandsawn out.
//
// The model follows those steps. The blank is three boxes (stick, filler, stick); the pattern is one closed
// outline on the side (XZ) plane; each piece is the blank cut back to the pattern (extrude · intersect). Every
// point of the pattern is an expression of the parameters, which are in inches like the sketch: drag `length`,
// `root` or `tip` and the pattern, the three parts and the shop drawing follow.
//
// Frame: x along the clip from its closed end (0) to the tips (L); y across the 3/4" width, centred; z across
// the two legs, centred on the filler. Model space is millimetres, so every expression ends in `*IN`.
import type { CadSession } from "../src/core/command/session";
import { GeometryCache } from "../src/core/features";
import { placeComponentSketches } from "../src/core/recompute";
import { resolveParameters } from "../src/core/parameters";
import { drawingModel } from "../src/core/drawings";
import type { Vec3 } from "../src/math/vec";

/** The sketch's sizes, in inches. `root` is the 5/16" it marks on a leg at the filler. */
export const CLIP = {
  length: 8.5, width: 0.75, stock: 0.75,
  root: 0.3125, waist: 0.22, tip: 0.44, tipFlat: 0.125,
  gap: 0.125, fillerLength: 1.625,
};

async function dis(s: CadSession, type: string, params: Record<string, unknown>): Promise<string[]> {
  const r = await s.dispatch(type, params);
  if (!r.ok) throw new Error(`${type}: ${r.error}`);
  return r.createdIds ?? [];
}

export interface ClipIds { legs: [string, string]; filler: string; bodies: { upper: string; lower: string; filler: string }; pattern: string }

export async function buildClip(s: CadSession): Promise<ClipIds> {
  const P = (name: string, expression: string | number, more: Record<string, unknown> = {}) => dis(s, "parameter.add", { name, expression: String(expression), ...more });
  await P("IN", 25.4, { hidden: true, description: "Millimetres per inch: the sizes below are in inches." });
  await P("length", CLIP.length, { min: 6, max: 12, step: 0.125, label: "Length", unit: "in", description: "Overall length of the clip (and of the two sticks)." });
  await P("width", CLIP.width, { min: 0.5, max: 1.25, step: 0.0625, label: "Width", unit: "in", description: "Width of the sticks and the filler." });
  await P("stock", CLIP.stock, { min: 0.5, max: 1, step: 0.0625, label: "Stick thickness", unit: "in", description: "Thickness of each laminated stick before it is sawn: three 1/4 in strips make 3/4 in." });
  await P("root", CLIP.root, { min: 0.25, max: 0.625, step: 0.03125, label: "Leg at the filler", unit: "in", description: "Thickness of each leg where it is glued to the filler." });
  await P("waist", CLIP.waist, { min: 0.12, max: 0.5, step: 0.01, label: "Leg at its thinnest", unit: "in", description: "Thickness of each leg just behind the tip: thinner springs more easily." });
  await P("tip", CLIP.tip, { min: 0.25, max: 0.75, step: 0.01, label: "Tip height", unit: "in", description: "How far the upswept tip rises from the leg's inside face." });
  await P("gap", CLIP.gap, { min: 0.0625, max: 0.375, step: 0.03125, label: "Filler thickness", unit: "in", description: "Thickness of the filler: the gap between the legs at rest." });
  await P("fillerLength", CLIP.fillerLength, { min: 1, max: 3, step: 0.125, label: "Filler length", unit: "in", description: "Length of the filler, the glued end of the clip." });
  await P("tipFlat", CLIP.tipFlat, { hidden: true, description: "Width of the flat on the end of each tip (in)." });
  // derived, in millimetres
  await P("L", "length*IN", { hidden: true });
  await P("g", "gap*IN/2", { hidden: true, description: "Half the gap: a leg's inside face." });
  await P("h", "min(root, stock)*IN + g", { hidden: true, description: "A leg's outside face at the filler; also the radius of the rounded end." });
  await P("hw", "min(waist, root, stock)*IN + g", { hidden: true, description: "The outside face at the leg's thinnest." });
  await P("ht", "min(max(tip, waist), stock)*IN + g", { hidden: true, description: "The top of the tip." });
  await P("zi", "ht - tipFlat*IN", { hidden: true, description: "The inside corner of the tip's flat." });
  await P("xw", "L - 1.25*IN", { hidden: true, description: "Where the leg is thinnest." });
  await P("xt", "L - 0.62*IN", { hidden: true, description: "Where the inside face starts to sweep up into the tip." });

  // ---- the glued-up blank: stick, filler, stick -----------------------------------------
  const part = async (name: string, z0: string, z1: string, x1: string) => {
    const cmp = (await dis(s, "component.create", { name }))[0];
    const sk = (await dis(s, "sketch.create", { plane: "XZ", component: cmp, name: `${name} blank` }))[0];
    const ids: string[] = [];
    for (const [x, y] of [["0", z0], [x1, z0], [x1, z1], ["0", z1]]) ids.push((await dis(s, "sketch.addPoint", { sketch: sk, x, y }))[0]);
    for (let i = 0; i < 4; i++) await dis(s, "sketch.addLine", { sketch: sk, start: { ref: ids[i] }, end: { ref: ids[(i + 1) % 4] } });
    const body = (await dis(s, "feature.extrude", { sketch: sk, distance: "width*IN", symmetric: true, name }))[0];
    return { cmp, body };
  };
  const upper = await part("Side piece A", "g", "g + stock*IN", "L");
  const lower = await part("Side piece B", "-g - stock*IN", "-g", "L");
  const filler = await part("Filler", "-g", "g", "fillerLength*IN");

  // ---- wood ------------------------------------------------------------------------------
  // The grain runs the length of each leg (the viewport lays it along a body's longest side), as it must for a
  // leg to spring without snapping. These are small sticks, so the rings are fine and nearly straight
  // (ringScale, grainWaver), and the colours are a step lighter than the species' own so the figure reads on a
  // screen. `wood` picks the legs' species; the filler is the contrasting one.
  const fine = { ringScale: 2.4, grainWaver: 0.22, poreStrength: 0 };
  const walnut = (await dis(s, "material.create", { name: "Walnut", kind: "wood", species: "walnut", color: "#94705a", grainContrast: 0.3, ...fine }))[0];
  const cherry = (await dis(s, "material.create", { name: "Cherry", kind: "wood", species: "cherry", color: "#c08a66", grainContrast: 0.3, ...fine }))[0];
  const maple = (await dis(s, "material.create", { name: "Maple", kind: "wood", species: "hard-maple", ...fine }))[0];
  await P("wood", 0, { options: ["Walnut", "Cherry", "Maple"], label: "Wood", description: "The legs' wood. The filler is maple, or walnut between maple legs." });
  for (const leg of [upper.cmp, lower.cmp]) await dis(s, "material.assign", { materials: [walnut, cherry, maple], by: "wood", component: leg });
  await dis(s, "material.assign", { materials: [maple, maple, walnut], by: "wood", component: filler.cmp });

  // ---- the pattern, traced on the side of the blank ---------------------------------------
  // One closed outline: the rounded end, a leg's outside face thinning to the waist and sweeping up into the
  // tip, the tip's flat, its inside curve back down to the leg's straight inside face, across the gap, and the
  // same again mirrored. Between the tips it follows the gap, where there is no wood to cut.
  const pattern = (await dis(s, "sketch.create", { plane: "XZ", name: "Bandsaw pattern" }))[0];
  const pt = async (x: string, y: string) => (await dis(s, "sketch.addPoint", { sketch: pattern, x, y }))[0];
  const line = (a: string, b: string) => dis(s, "sketch.addLine", { sketch: pattern, start: { ref: a }, end: { ref: b } });
  const spline = (ids: string[]) => dis(s, "sketch.addSpline", { sketch: pattern, points: ids.map((ref) => ({ ref })) });
  const half = async (sg: "" | "-") => {
    const z = (e: string) => `${sg}(${e})`;
    const start = await pt("h", z("h"));                       // the rounded end runs out here
    const outer = [start,
      await pt("h + 0.6*IN", z("h")),
      await pt("L*0.6", z("h - (h - hw)*0.62")),
      await pt("xw", z("hw")),
      await pt("L", z("ht"))];
    const inner = [await pt("L", z("zi")),
      await pt("L - 0.18*IN", z("g + (zi - g)*0.5")),
      await pt("L - 0.4*IN", z("g + (zi - g)*0.12")),
      await pt("xt", z("g"))];
    await spline(outer);
    await line(outer[outer.length - 1], inner[0]);             // the flat on the end of the tip
    await spline(inner);
    return { start, end: inner[inner.length - 1] };
  };
  const top = await half(""), bottom = await half("-");
  await line(top.end, bottom.end);                             // across the gap, behind the tips
  // the rounded end: a half circle between the legs' outside faces
  const centre = await pt("h", "0");
  await dis(s, "sketch.addArc", { sketch: pattern, center: { ref: centre }, start: { ref: top.start }, end: { ref: bottom.start }, ccw: true });

  // ---- bandsaw: each piece of the blank, cut back to the pattern ------------------------------
  for (const [p, name] of [[upper, "Side piece A"], [lower, "Side piece B"], [filler, "Filler"]] as const) {
    await dis(s, "feature.extrude", { sketch: pattern, distance: "width*IN + 2", symmetric: true, operation: "intersect", body: p.body, name: `Saw ${name} to the pattern` });
  }

  // the sample in the photographs is stouter than the sketch's 5/16 in: nearer 9/16 in at the filler
  await dis(s, "configuration.create", { name: "As photographed", values: { root: "0.5625", waist: "0.4", tip: "0.62" } });

  // the blank and pattern sketches are construction: out of sight in the viewer
  const hid = await s.setVisibility(Object.keys(s.doc.sketches), false);
  if (!hid.ok) throw new Error(`hide sketches: ${hid.error}`);

  // in inches, every length to the nearest 1/64, as a shop rule reads
  await dis(s, "drawing.publish", { title: "Wooden clip", units: "in", round: { in: 64 }, designer: "Keith Olive" });
  await dis(s, "document.describe", { title: "Wooden clip", description: "A one-piece spring clip: two laminated sticks with a filler glued between them at one end, bandsawn to a pattern. The legs spring apart to slip over what it holds. Sizes are in inches. Set them, then open the plans." });
  return { legs: [upper.cmp, lower.cmp], filler: filler.cmp, bodies: { upper: upper.body, lower: lower.body, filler: filler.body }, pattern };
}

/** The shop drawing's dimensions, at the sketch's sizes: the ones the sketch gives (8-1/2 overall is drawn by the
 *  sheet itself; the 5/16 leg, the 1/8 × 1-5/8 filler, the 3/4 width) and the ones the pattern needs (the rounded
 *  end, the waist, the tip), on two enlarged details so they have room. Each measures the model by the names of
 *  its edges and corners, looked up here by where they are. */
export async function annotateClip(s: CadSession, ids: ClipIds, cache?: GeometryCache): Promise<{ closed: string; tip: string }> {
  const scope = resolveParameters(s.doc.parameters).scope;
  placeComponentSketches(s.doc, scope);
  const model = drawingModel(s.doc, scope, cache);
  const v = (n: string) => scope[n] as number;
  const L = v("L"), g = v("g"), h = v("h"), hw = v("hw"), ht = v("ht"), zi = v("zi"), xw = v("xw"), xt = v("xt");
  const y = -v("width") * v("IN") / 2, fl = v("fillerLength") * v("IN"); // the near (front) face
  const near = (p: Vec3, q: Vec3) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 0.05;
  const P = (x: number, yy: number, z: number): Vec3 => ({ x, y: yy, z });
  const body = (id: string) => model.bodies.find((b) => b.id === id)!;
  const corner = (id: string, p: Vec3) => {
    const c = body(id).vertices.find((x) => near(x.at, p));
    if (!c) throw new Error(`no corner of ${id} at ${JSON.stringify(p)}`);
    return { body: id, vertex: c.name };
  };
  /** A straight edge by its two ends. */
  const edge = (id: string, a: Vec3, b: Vec3) => {
    const e = body(id).edges.find((x) => x.type === "line" && ((near(x.pts[0], a) && near(x.pts[1], b)) || (near(x.pts[0], b) && near(x.pts[1], a))));
    if (!e) throw new Error(`no edge of ${id} from ${JSON.stringify(a)} to ${JSON.stringify(b)}`);
    return { body: id, edge: e.name };
  };
  const arc = (id: string, c: Vec3, r: number) => {
    const e = body(id).edges.find((x) => x.circle && near(x.circle.center, c) && Math.abs(x.circle.radius - r) < 0.01);
    if (!e) throw new Error(`no arc of ${id} about ${JSON.stringify(c)}`);
    return { body: id, edge: e.name };
  };
  const dim = (view: string, kind: string, refs: unknown[], offset: { u: number; v: number }) => dis(s, "drawing.addDimension", { view, kind, refs, offset });
  const { upper: A, lower: B, filler: F } = ids.bodies;
  // where the rounded end meets a leg's inside face (and the filler's)
  const x0 = h - Math.sqrt(h * h - g * g);

  // top view: the width
  await dim("top", "vertical", [corner(A, P(L, y, ht)), corner(A, P(L, -y, ht))], { u: 14, v: 0 });

  // detail of the closed end
  const [closed] = await dis(s, "drawing.addDetail", { base: "front", center: { u: fl / 2 + 2, v: 0 }, radius: fl / 2 + 6, scale: 2 });
  // the filler's end from the centre of the rounded end (its radius further on is the filler's full length)
  await dim(closed, "horizontal", [arc(A, P(h, y, 0), h), edge(F, P(fl, y, -g), P(fl, y, g))], { u: 0, v: -(h + 9) });
  await dim(closed, "vertical", [corner(A, P(h, y, h)), corner(A, P(x0, y, g))], { u: 14, v: 0 });        // a leg at the filler
  await dim(closed, "vertical", [corner(F, P(fl, y, g)), corner(F, P(fl, y, -g))], { u: 5, v: 0 });        // the filler's thickness
  await dim(closed, "vertical", [corner(A, P(h, y, h)), corner(B, P(h, y, -h))], { u: -(h + 5), v: 0 });   // across the closed end
  await dim(closed, "radius", [arc(A, P(h, y, 0), h)], { u: -6, v: h + 6 });

  // detail of the tips
  const [tip] = await dis(s, "drawing.addDetail", { base: "front", center: { u: L - 19, v: 0 }, radius: 25, scale: 2 });
  await dim(tip, "vertical", [corner(A, P(xw, y, hw)), corner(A, P(xt, y, g))], { u: -(xt - xw) / 2 - 5, v: 0 }); // the waist
  await dim(tip, "horizontal", [corner(A, P(xw, y, hw)), edge(A, P(L, y, zi), P(L, y, ht))], { u: 0, v: 13 });
  await dim(tip, "horizontal", [corner(B, P(xt, y, -g)), edge(B, P(L, y, -zi), P(L, y, -ht))], { u: 0, v: -(ht + 5) });
  await dim(tip, "vertical", [corner(A, P(L, y, ht)), corner(A, P(xt, y, g))], { u: (L - xt) / 2 + 6, v: 0 });   // the tip's rise
  await dim(tip, "vertical", [corner(B, P(L, y, -zi)), corner(B, P(L, y, -ht))], { u: 6, v: 0 });               // its flat
  return { closed, tip };
}
