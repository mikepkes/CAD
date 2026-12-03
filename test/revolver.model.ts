// A revolver-style cigarette holder: a six-chamber cylinder on a tray, turned one chamber per press of a
// button, the cigarette that comes to the front rising as it arrives. Five printed parts, no hardware:
//
//   Frame     the tray, a split snap post the cylinder turns on, a rail that keeps the button's bar straight,
//             a rib the return spring bears on, and a pocket for the stop pawl
//   Stop pawl a one-way pawl (a root block, a flexing arm, a tooth) that keeps the cylinder from turning
//             back: dropped into its pocket, with a post behind it so it can't be over-bent
//   Button    a bar through the tray wall; a thin pawl arm with a hook that pulls a peg round as the bar is
//             pushed (in tension, so it can't buckle away), and a leaf spring that returns the bar
//   Deck      a plate over the mechanism that the cigarettes stand on, with a ramped bump at the front: the
//             cylinder carries each cigarette up it, so the one at the front stands 6 mm proud of the rest
//   Cylinder  six open-bottomed chambers and flutes, a channel underneath that clears the bump, and a hub
//             down through the deck with six pegs: the ratchet. Snapped on last, it holds the deck and the
//             button in
//
// One press: the hook takes up 1.5 mm of slack, then carries its peg from 120° before bottom centre to 60°
// after it: a chord of the peg circle, so 6.2 mm of travel is exactly 60°. Meanwhile the next peg lifts the stop
// pawl and passes under it; at 60° the stop drops in behind. On the way back the hook's sloped back rides
// over the following peg (the arm bends 1.6 mm) and drops in behind that, and the stop holds the cylinder.
//
// The flexing members are drawn bent: their sketch points are expressions of the pose (`t`, in presses), each
// along the end-loaded cantilever's shape 1.5u² − 0.5u³, by a deflection worked out from the peg they ride over
// (the piecewise-linear `PAWL_RIDE` / `STOP_RIDE`, each an upper envelope of the exact clearance; `CIG_RIDE` is
// the same for a cigarette's foot on the bump). So the
// collision sweep in test/revolver.build.test.ts checks the real motion, flexing included.
//
// Frame: the cylinder's axis is Z through the origin; the button slides along +X; z = 0 is the table.
import type { CadSession } from "../src/core/command/session";

/** Sizes, mm. */
export const R = {
  // cylinder
  body: 18.5, chamberCircle: 12, chamber: 8.6, length: 72, flute: 5, fluteCircle: 21, fluteLen: 46,
  hub: 5, pegCircle: 6.2, peg: 1.2, web: 1.6, bore: 3.75, counterbore: 5.2, channel: [7.9, 16.1],
  // heights
  floor: 3, mechTop: 8.6, deckZ: 9, deckT: 1.6, bodyZ: 11, wallTop: 13, tallTop: 12.5, ledgeZ: 25.4,
  // tray (outer), wall
  x0: -34, x1: 37, y: 25, wall: 2.4, corner: 6,
  // post
  post: 3.5, barb: 4.1, postTop: 29.5, slot: 2,
  // deck: where it ends, its hole for the hub, and the bump (half-length, half-plateau, across, height)
  deckX: 18.8, deckHole: 7.7, bump: 6.3, plateau: 1.5, bumpY: [8.6, 14.6], rise: 6,
  // button
  travel: 7.7, slack: 1.5, hookX: -5.85, barY0: -14.3, barY1: -10.5, armTop: -7.9, armT: 0.8, hookTop: -5.25, armRoot: 19.6,
  blockX: 23.6, leafTipY: 18.5, leafEndY: 21.1, leafT: 0.9,
  // preload: how far each spring is already bent when assembled and at rest (so it always pushes home)
  leafPre: 2.5, hookPre: 0.8, stopPre: 0.8,
  // the rail under the bar: its centre line, width and height
  railY: -12.4, railW: 1.2, railH: 1.2,
  // stop pawl
  stopFace: -1.6, stopArmY: 7.9, stopT: 1, stopRoot: -27, stopBottom: 5.2,
  // cigarette (king size)
  cig: 7.8, cigLen: 84, filter: 22,
};
/** How far the button's hook must be pushed down (mm) as it rides back over a peg, by where its face is
 *  (x in the button's frame + travel = the world): an upper envelope of the exact clearance, 0.2 mm kept. */
export const PAWL_RIDE: [number, number][] = [[-4.55, 0], [-4.4, 1.57], [-1.9, 1.57], [0.15, 0]];
/** How far the stop pawl is lifted (mm) by the peg passing under it, by how far the cylinder has advanced (°). */
export const STOP_RIDE: [number, number][] = [[8.5, 0], [32, 2.4], [36, 2.42], [41, 2.42], [48, 2.15], [52, 1.82], [56, 1.3], [58.5, 0.68], [58.95, 0]];
/** The stop pawl's root block (x0, x1, y0, y1): against the end wall, the arm leaving its +X face. */
export const STOP_BLOCK = [-31.4, -27, 4, 14];
/** How high a cigarette's foot stands on the deck's bump (mm), by how far round from the front its chamber is (°):
 *  its edge meets the ramp 55° out and it is right up 26° out. */
export const CIG_RIDE: [number, number][] = [[0, 6.05], [26.5, 6.05], [50, 1.15], [55, 0]];

const n = (v: number) => String(Number(v.toPrecision(10)));
/** A piecewise-linear function of `x` through `knots` (flat outside them), as an expression. */
export function ride(x: string, knots: [number, number][]): string {
  const terms: string[] = [n(knots[0][1])];
  let slope = 0;
  for (let i = 0; i < knots.length; i++) {
    const next = i + 1 < knots.length ? (knots[i + 1][1] - knots[i][1]) / (knots[i + 1][0] - knots[i][0]) : 0;
    if (Math.abs(next - slope) > 1e-12) terms.push(`${n(next - slope)}*max(0, ${x} - ${n(knots[i][0])})`);
    slope = next;
  }
  return terms.join(" + ");
}
/** The end-loaded cantilever's deflection at u of its length (1 at the load), as a share of the end's. */
const bend = (u: number) => (u <= 0 ? 0 : u <= 1 ? 1.5 * u * u - 0.5 * u * u * u : 1 + 1.5 * (u - 1));

async function dis(s: CadSession, type: string, params: Record<string, unknown>): Promise<string[]> {
  const r = await s.dispatch(type, params);
  if (!r.ok) throw new Error(`${type}: ${r.error}`);
  return r.createdIds ?? [];
}
type X = number | string;
type Op = "new" | "join" | "cut";

export interface RevolverIds { frame: string; cylinder: string; button: string; deck: string; stop: string; bodies: { frame: string; cylinder: string; button: string; deck: string; stop: string } }

export async function buildRevolver(s: CadSession): Promise<RevolverIds> {
  const P = (name: string, expression: X, more: Record<string, unknown> = {}) => dis(s, "parameter.add", { name, expression: String(expression), ...more });
  // ---- what a person sets -------------------------------------------------------------------
  await P("t", 0, { min: 0, max: 6, step: 0.01, label: "Presses", description: "Press and release the button: each whole number is one press, and one chamber round." });
  await P("chamber", R.chamber, { min: 8, max: 9.4, step: 0.1, label: "Chamber bore", unit: "mm", description: "Diameter of each chamber: 8.6 suits a king-size cigarette (7.8 mm) with room to drop in." });
  await P("length", R.length, { min: 60, max: 90, step: 1, label: "Cylinder length", unit: "mm", description: "Length of the cylinder, and of its chambers. A king-size cigarette is 84 mm." });
  await P("leafT", R.leafT, { min: 0.8, max: 1.2, step: 0.1, label: "Return spring thickness", unit: "mm", description: "Thicker returns the button harder and strains the spring more." });
  // ---- the pose, from t ---------------------------------------------------------------------
  const H = { hidden: true };
  await P("S", R.travel, { ...H, description: "The button's travel." });
  await P("f", "t - floor(t)", { ...H, description: "How far through the current press and release (0 to 1)." });
  await P("push", "min(1, 2*f)", H);
  await P("ret", "max(0, 2*f - 1)", H);
  await P("travel", "S*(push - ret)", { ...H, description: "How far in the button is." });
  await P("free", 0, { ...H, boolean: true, description: "1 draws the springs as they are printed, unloaded: the return spring straight, the two pawl arms sprung past their seats. 0 is assembled." });
  // the hook's face has carried its peg's centre to x = hookX + S*push + peg (+ 0.05 so they never quite
  // touch): on the peg circle that is asin(x / pegCircle) past bottom centre, from −30° to +30°
  await P("adv", `max(0, min(60, 30 + deg(asin(max(-0.5, min(0.5, (${n(R.hookX + R.peg + 0.05)} + S*push)/${R.pegCircle}))))))`, { ...H, description: "How far the cylinder has turned this press (°)." });
  await P("dp", `min(1, ret*1000) * (${ride(`(${R.hookX} + travel)`, PAWL_RIDE)})`, { ...H, description: "The hook's deflection as it rides back over a peg." });
  await P("ds", ride("adv", STOP_RIDE), { ...H, description: "The stop pawl's lift as a peg passes under it." });
  // as drawn: from the assembled, seated shape; or, free, sprung past the seat by the preload
  await P("dpd", `dp - ${R.hookPre}*free`, H);
  await P("dsd", `ds - ${R.stopPre}*free`, H);
  await P("leafBack", `travel + ${R.leafPre}*(1 - free)`, { ...H, description: "How far the return spring's tip is held back from its root." });
  // peak strains of the three flexing members (end-loaded cantilevers: 1.5·δ·t / L²)
  const footTop = R.barY0 + 1.5; // the return spring is fixed up to here
  const leafL = R.leafTipY - footTop, armL = R.armRoot - R.hookX, stopL = R.stopFace - R.stopRoot;
  const pawlPeak = Math.max(...PAWL_RIDE.map((k) => k[1])), stopPeak = Math.max(...STOP_RIDE.map((k) => k[1]));
  await P("leafStrain", `1.5*(S + ${R.leafPre})*leafT/${n(leafL * leafL)}`, H);
  await P("pawlStrain", n((1.5 * (pawlPeak + R.hookPre) * R.armT) / (armL * armL)), H);
  await P("stopStrain", n((1.5 * (stopPeak + R.stopPre) * R.stopT) / (stopL * stopL)), H);

  // ---- materials: PLA, printed flat -------------------------------------------------------------
  const pla = (name: string, color: string, finish = "matte") => dis(s, "material.create", { name, kind: "printed", color, finish, layerHeight: 0.2, printAxis: "z", youngsModulus: 3000, allowableStrain: 0.02, layerFactor: 0.5 });
  const [steel] = await pla("PLA, gunmetal", "#8b939e", "silk"), [black] = await pla("PLA, black", "#3a3e45"), [red] = await pla("PLA, red", "#c8452f");
  const part = async (name: string, material: string, parent?: string) => {
    const c = (await dis(s, "component.create", { name, ...(parent ? { parent } : {}) }))[0];
    await dis(s, "material.assign", { component: c, material });
    return c;
  };
  const [amber] = await pla("PLA, amber", "#d99a2b");
  const frame = await part("Frame", black), button = await part("Button", red), stop = await part("Stop pawl", amber), deck = await part("Deck", black), cylinder = await part("Cylinder", steel);

  // ---- drawing helpers: a profile on the table plane, raised from z0 by h -------------------------------
  const base: Record<string, string> = {};
  const raise = async (comp: string, sketch: string, name: string, z0: X, h: X, op: Op) => {
    const [f] = await dis(s, "feature.extrude", { sketch, distance: String(h), startOffset: String(z0), operation: op, ...(op !== "new" ? { body: base[comp] } : {}), name });
    if (op === "new") base[comp] = f;
    return f;
  };
  const poly = async (comp: string, name: string, pts: [X, X][], z0: X, h: X, op: Op) => {
    const [sk] = await dis(s, "sketch.create", { plane: "XY", component: comp, name });
    const ids: string[] = [];
    for (const [x, y] of pts) ids.push((await dis(s, "sketch.addPoint", { sketch: sk, x: String(x), y: String(y) }))[0]);
    for (let i = 0; i < ids.length; i++) await dis(s, "sketch.addLine", { sketch: sk, start: { ref: ids[i] }, end: { ref: ids[(i + 1) % ids.length] } });
    return raise(comp, sk, name, z0, h, op);
  };
  const box = (comp: string, name: string, x0: number, y0: number, x1: number, y1: number, z0: X, h: X, op: Op) => poly(comp, name, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, h, op);
  const rounded = async (comp: string, name: string, x0: number, y0: number, x1: number, y1: number, r: number, z0: X, h: X, op: Op) => {
    const [sk] = await dis(s, "sketch.create", { plane: "XY", component: comp, name });
    await dis(s, "sketch.addRectangle", { sketch: sk, corner: { x: x0, y: y0 }, opposite: { x: x1, y: y1 }, cornerRadius: r });
    return raise(comp, sk, name, z0, h, op);
  };
  /** Circles of radius `r` (or of a diameter expression) at `at`. */
  const discs = async (comp: string, name: string, at: [number, number][], r: number, z0: X, h: X, op: Op, diameter?: string) => {
    const [sk] = await dis(s, "sketch.create", { plane: "XY", component: comp, name });
    for (const [x, y] of at) {
      const [c] = await dis(s, "sketch.addCircle", { sketch: sk, center: { x: String(x), y: String(y) }, radius: r });
      if (!diameter) await dis(s, "sketch.addDimension", { sketch: sk, type: "radius", circle: c, expression: String(r) });
      if (diameter) await dis(s, "sketch.addDimension", { sketch: sk, type: "diameter", circle: c, expression: diameter });
    }
    return raise(comp, sk, name, z0, h, op);
  };
  const ring = (radius: number, first: number) => Array.from({ length: 6 }, (_, k): [number, number] => {
    const a = ((first + 60 * k) * Math.PI) / 180;
    return [+(radius * Math.cos(a)).toFixed(6), +(radius * Math.sin(a)).toFixed(6)];
  });

  // ---- Frame ----------------------------------------------------------------------------------
  const xi0 = R.x0 + R.wall, xi1 = R.x1 - R.wall, yi = R.y - R.wall; // the cavity
  await rounded(frame, "Tray", R.x0, -R.y, R.x1, R.y, R.corner, 0, R.wallTop, "new");
  await rounded(frame, "Tray cavity", xi0, -yi, xi1, yi, R.corner - R.wall, R.floor, R.wallTop, "cut");
  // an open-topped notch in the end wall: the button's bar drops into it
  await box(frame, "Button notch", R.x0 - 0.5, R.barY0 - 0.4, xi0 + 0.6, R.barY1 + 0.4, R.floor, R.wallTop, "cut");
  // the post: a pin with a barbed, split top that the cylinder snaps over
  {
    const [sk] = await dis(s, "sketch.create", { plane: "XZ", component: frame, name: "Post profile" });
    await dis(s, "sketch.addPolyline", { sketch: sk, closed: true, points: [[0, R.floor - 0.5], [R.post, R.floor - 0.5], [R.post, R.ledgeZ - 0.15], [R.barb, R.ledgeZ + 0.5], [R.post - 0.6, R.postTop], [0, R.postTop]].map(([x, y]) => ({ x, y })) });
    await dis(s, "feature.revolve", { sketch: sk, axis: { p1: { x: 0, y: 0 }, p2: { x: 0, y: 1 } }, operation: "join", body: base[frame], name: "Snap post" });
  }
  await box(frame, "Post slot", -6, -R.slot / 2, 6, R.slot / 2, 9, R.postTop, "cut");
  // the rib the return spring bears on, with a rounded nose
  // (the rib stands `leafPre` inside where the straight spring's tip would be: the spring is bent at rest)
  const ribX = R.blockX - R.leafPre + 0.15 + 1;
  await box(frame, "Spring rib", ribX - 1, R.leafTipY, ribX + 1, yi + 0.3, R.floor - 0.2, R.tallTop - R.floor + 0.2, "join");
  await discs(frame, "Spring rib nose", [[ribX, R.leafTipY]], 1, R.floor - 0.2, R.tallTop - R.floor + 0.2, "join");
  // the stop pawl's seat: a pocket against the end wall that its root block drops into (a fence each side, a
  // keeper either side of the arm), and a post behind the arm's tip that stops it being bent past its working lift
  {
    const [bx0, bx1, by0, by1] = STOP_BLOCK, f = 1.2, z = R.floor - 0.2, h = R.mechTop - R.floor + 0.2;
    await box(frame, "Stop pawl fence, back", xi0 - 0.3, by1 + 0.2, bx1 + 0.2 + f, by1 + 0.2 + f, z, h, "join");
    await box(frame, "Stop pawl fence, front", xi0 - 0.3, by0 - 0.2 - f, bx1 + 0.2 + f, by0 - 0.2, z, h, "join");
    await box(frame, "Stop pawl keeper, back", bx1 + 0.2, R.stopArmY + R.stopT + 1.7, bx1 + 0.2 + f, by1 + 0.3, z, h, "join");
    await box(frame, "Stop pawl keeper, front", bx1 + 0.2, by0 - 0.3, bx1 + 0.2 + f, R.stopArmY - 1.7, z, h, "join");
    const limit = R.stopArmY + R.stopT + Math.max(...STOP_RIDE.map((k) => k[1])) + 0.6;
    await box(frame, "Stop pawl limit", R.stopFace - 2.4, limit, R.stopFace + 1.6, limit + 1.6, z, h, "join");
    // seats: a post each pawl arm is sprung against, so its tooth sits at a set depth whatever the print's sag
    // or creep. The stop pawl's is under its arm; the button's hook arm slides under its own.
    await box(frame, "Stop pawl seat", -9, R.stopArmY - 1.2, -7, R.stopArmY - 0.02, z, h, "join");
    await box(frame, "Hook seat", 5.5, R.armTop + 0.02, 7.5, R.armTop + 1.2, z, h, "join");
  }
  // a rail along the floor that a groove under the button's bar rides on: it keeps the bar straight (the notch
  // alone would let the far end swing, and the return spring pushes well off the bar's line)
  await box(frame, "Button rail", xi0 - 0.3, R.railY - R.railW / 2, xi1 - 4.6, R.railY + R.railW / 2, R.floor - 0.2, R.railH + 0.2, "join");
  // a ledge along each side wall for the deck to lie on, with a stop at its end to keep the deck from sliding
  for (const sy of [-1, 1]) {
    const [ya, yb] = sy < 0 ? [-yi - 0.3, -yi + 1.2] : [yi - 1.2, yi + 0.3];
    await box(frame, `Deck ledge ${sy < 0 ? "front" : "back"}`, xi0 - 0.3, ya, R.deckX + 1.6, yb, R.floor - 0.2, R.deckZ - R.floor + 0.2, "join");
    await box(frame, `Deck stop ${sy < 0 ? "front" : "back"}`, R.deckX + 0.1, ya, R.deckX + 1.6, yb, R.deckZ - 0.2, R.deckT + 0.2, "join");
  }
  // ---- Stop pawl: a part of its own, printed flat ----------------------------------------------------
  // A root block that drops into the frame's pocket (the deck holds it down), an arm, and a tooth that drops
  // behind a peg. On its own it prints flat on the bed at full height, with no gap to bridge under the arm,
  // and can be replaced, or printed in something tougher than the frame.
  await box(stop, "Stop pawl", STOP_BLOCK[0], STOP_BLOCK[2], STOP_BLOCK[1], STOP_BLOCK[3], R.floor, R.mechTop - R.floor, "new");
  {
    const xs = [R.stopRoot - 0.5, R.stopRoot, ...Array.from({ length: 8 }, (_, k) => R.stopRoot + ((k + 1) / 8) * stopL)];
    const lift = (x: number) => `${n(bend((x - R.stopRoot) / stopL))}*dsd`;
    const under: [X, X][] = xs.map((x) => [x, `${R.stopArmY} + ${lift(x)}`]);
    const over: [X, X][] = [...xs].reverse().map((x) => [x, `${R.stopArmY + R.stopT} + ${lift(x)}`]);
    const tooth: [X, X][] = [[R.stopFace, `${R.stopBottom} + dsd`], [R.stopFace + 0.7, `${R.stopBottom} + dsd`], [R.stopFace + 4.2, `${R.stopArmY} + dsd`], [R.stopFace + 4.2, `${R.stopArmY + R.stopT} + dsd`]];
    await poly(stop, "Stop pawl arm", [...under, ...tooth, ...over], R.floor, R.mechTop - R.floor, "join");
  }


  // ---- Cylinder ---------------------------------------------------------------------------------
  await discs(cylinder, "Cylinder body", [[0, 0]], R.body, R.bodyZ, "length", "new");
  await discs(cylinder, "Hub", [[0, 0]], R.hub, R.floor, R.bodyZ - R.floor + 0.3, "join");
  // the ratchet, under the deck: six pegs at 60°, each on a web from the hub. At rest one sits 120° before
  // bottom centre.
  const pegH = R.mechTop + 0.2 - (R.floor + 0.5);
  await discs(cylinder, "Ratchet pegs", ring(R.pegCircle, -120), R.peg, R.floor + 0.5, pegH, "join");
  {
    const [sk] = await dis(s, "sketch.create", { plane: "XY", component: cylinder, name: "Peg webs" });
    for (let k = 0; k < 6; k++) {
      const a = ((-120 + 60 * k) * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a), w = R.web / 2;
      const at = (r: number, side: number) => ({ x: +(r * c - side * w * sn).toFixed(6), y: +(r * sn + side * w * c).toFixed(6) });
      await dis(s, "sketch.addPolyline", { sketch: sk, closed: true, points: [at(R.hub - 1, -1), at(R.pegCircle, -1), at(R.pegCircle, 1), at(R.hub - 1, 1)] });
    }
    await raise(cylinder, sk, "Peg webs", R.floor + 0.5, pegH, "join");
  }
  await discs(cylinder, "Post bore", [[0, 0]], R.bore, R.floor - 0.5, R.ledgeZ - R.floor + 0.5, "cut");
  await discs(cylinder, "Centre bore", [[0, 0]], R.counterbore, R.ledgeZ, "length", "cut");
  // the chambers go right through: a cigarette stands on the deck. A channel round the underside lets the
  // deck's bump pass (the walls between the chambers start above it).
  await discs(cylinder, "Chambers", ring(R.chamberCircle, 30), R.chamber / 2, R.bodyZ - 0.5, "length + 1", "cut", "chamber");
  {
    const [sk] = await dis(s, "sketch.create", { plane: "XY", component: cylinder, name: "Bump channel" });
    for (const r of R.channel) {
      const [c] = await dis(s, "sketch.addCircle", { sketch: sk, center: { x: "0", y: "0" }, radius: r });
      await dis(s, "sketch.addDimension", { sketch: sk, type: "radius", circle: c, expression: String(r) });
    }
    await dis(s, "feature.extrude", { sketch: sk, distance: String(R.rise + 0.8), startOffset: String(R.bodyZ - 0.2), operation: "cut", body: base[cylinder], region: { x: (R.channel[0] + R.channel[1]) / 2, y: 0 }, name: "Bump channel" });
  }
  await discs(cylinder, "Flutes", ring(R.fluteCircle, 0), R.flute, `${R.bodyZ} + length - ${R.fluteLen}`, R.fluteLen + 1, "cut");

  // ---- Deck ------------------------------------------------------------------------------------
  // a plate on the tray's ledges, short of the return spring, cut away round the hub
  {
    const x0 = xi0 + 0.3, x1 = R.deckX, y = yi - 0.3, c = 4;
    await poly(deck, "Deck", [[x0 + c, -y], [x1, -y], [x1, y], [x0 + c, y], [x0, y - c], [x0, -y + c]], R.deckZ, R.deckT, "new");
    await discs(deck, "Hub opening", [[0, 0]], R.deckHole, R.deckZ - 0.5, R.deckT + 1, "cut");
    // the bump, at the front (+Y): a ramp up from each side to a short flat. The cylinder turns anticlockwise
    // from above, so a cigarette comes at it from +X. (An XZ sketch extrudes toward −Y: it starts at the far side.)
    const top = R.deckZ + R.deckT;
    const [sk] = await dis(s, "sketch.create", { plane: "XZ", component: deck, name: "Bump profile" });
    await dis(s, "sketch.addPolyline", { sketch: sk, closed: true, points: [[-R.bump, top - 0.2], [-R.bump, top], [-R.plateau, top + R.rise], [R.plateau, top + R.rise], [R.bump, top], [R.bump, top - 0.2]].map(([x, y]) => ({ x, y })) });
    await dis(s, "feature.extrude", { sketch: sk, distance: String(R.bumpY[1] - R.bumpY[0]), startOffset: String(-R.bumpY[1]), operation: "join", body: base[deck], name: "Bump" });
  }

  // ---- Button -----------------------------------------------------------------------------------
  const mech = R.mechTop - R.floor, tall = R.tallTop - R.floor;
  // the thumb pad meets the tray's end wall when the button is right in: the end of the stroke, exactly `travel`
  const padX = R.x0 - R.travel;
  await box(button, "Button bar", padX - 1.8, R.barY0, R.armRoot, R.barY1, R.floor, mech, "new");
  await box(button, "Thumb pad", padX - 1.8, R.barY0 - 3, padX, R.barY1 + 3, R.floor, tall, "join");
  // out, the button stops on the end wall beside its notch
  await box(button, "Rest stop", xi0, R.barY1 - 0.5, xi0 + 3.6, R.barY1 + 3.5, R.floor, mech, "join");
  await box(button, "Spring block", R.armRoot - 0.5, R.barY0, R.blockX - 1.8, R.barY1, R.floor, tall, "join");
  await box(button, "Spring foot", R.blockX - 2, R.barY0, R.blockX, footTop, R.floor, tall, "join");
  await box(button, "Pawl riser", R.armRoot, R.barY1 - 0.5, R.armRoot + 2, R.armTop, R.floor, mech, "join");
  // the return spring: a leaf up from a foot at the block's corner (clear of the block, for length), its tip on
  // the frame's rib, which holds it bent `leafPre` at rest so it pushes the button right home. In the button's frame its root
  // moves with the button and its tip stays put, so the tip is `travel` behind.
  {
    const ys = [R.barY0, footTop, ...Array.from({ length: 8 }, (_, k) => footTop + ((k + 1) / 8) * leafL), R.leafEndY];
    const back = (y: number) => `${n(bend((y - footTop) / leafL))}*leafBack`;
    const right: [X, X][] = ys.map((y) => [`${R.blockX} - ${back(y)}`, y]);
    const left: [X, X][] = [...ys].reverse().map((y) => [`${R.blockX} - leafT - ${back(y)}`, y]);
    await poly(button, "Return spring", [...right, ...left], R.floor, tall, "join");
  }
  // the pawl: a thin arm back from the riser, under the ratchet, to a hook with a square face and a sloped back
  {
    const xs = [R.armRoot + 0.5, R.armRoot, ...Array.from({ length: 8 }, (_, k) => R.armRoot - ((k + 1) / 8) * armL)];
    const drop = (x: number) => `${n(bend((R.armRoot - x) / armL))}*dpd`;
    const top: [X, X][] = xs.map((x) => [x, `${R.armTop} - ${drop(x)}`]);
    const hook: [X, X][] = [[R.hookX, `${R.hookTop} - dpd`], [R.hookX - 0.7, `${R.hookTop} - dpd`], [R.hookX - 4.2, `${R.armTop} - dpd`], [R.hookX - 4.2, `${R.armTop - R.armT} - dpd`]];
    const under: [X, X][] = [...xs].reverse().map((x) => [x, `${R.armTop - R.armT} - ${drop(x)}`]);
    await poly(button, "Pawl", [...top, ...hook, ...under], R.floor, mech, "join");
  }

  // the groove under the bar, end to end, for the tray's rail (0.2 mm clear each side and above)
  await box(button, "Rail groove", -48, R.railY - R.railW / 2 - 0.2, R.blockX + 0.5, R.railY + R.railW / 2 + 0.2, R.floor - 0.5, R.railH + 0.7, "cut");

  // ---- cigarettes: reference parts in the chambers, turning with the cylinder -----------------------
  const [paper] = await dis(s, "material.create", { name: "Cigarette paper", kind: "painted", color: "#f1eee6", roughness: 0.9 });
  const [cork] = await dis(s, "material.create", { name: "Filter tip", kind: "painted", color: "#c58a4a", roughness: 0.9 });
  const o = { x: 0, y: 0, z: 0 };
  const z0 = R.deckZ + R.deckT;
  for (let k = 0; k < 6; k++) {
    // each is carried round by the cylinder and stands on the deck: on the bump, by how far its chamber is from
    // the front (acos(cos) folds the angle into 0…180° either side of it)
    const at = [ring(R.chamberCircle, 30)[k]], from = 60 * k - 60;
    const stick = await part(`Cigarette ${k + 1}`, paper, cylinder), tip = await part(`Filter tip ${k + 1}`, cork, stick);
    await discs(stick, `Cigarette ${k + 1}`, at, R.cig / 2, z0, R.cigLen - R.filter, "new");
    await discs(tip, `Filter tip ${k + 1}`, at, R.cig / 2, z0 + R.cigLen - R.filter, R.filter, "new");
    await dis(s, "component.setReference", { component: stick, show: "solid" });
    await dis(s, "joint.create", { kind: "slider", base: cylinder, moved: stick, baseOrigin: o, movedOrigin: o, axis: { x: 0, y: 0, z: 1 }, value: ride(`deg(acos(cos(rad(60*floor(t) + adv + ${from}))))`, CIG_RIDE), name: `Cigarette ${k + 1} on the deck` });
  }

  // ---- how it moves ------------------------------------------------------------------------------
  await dis(s, "joint.create", { kind: "revolute", moved: cylinder, baseOrigin: o, movedOrigin: o, axis: { x: 0, y: 0, z: 1 }, value: "60*floor(t) + adv", name: "Cylinder on its post" });
  await dis(s, "joint.create", { kind: "slider", moved: button, baseOrigin: o, movedOrigin: o, axis: { x: 1, y: 0, z: 0 }, value: "S*(push - ret)", name: "Button in the tray" });

  // ---- checks the design must keep passing: each flexing member within PLA's strain limit --------------
  await dis(s, "intent.add", { label: "Return spring strain", lhs: "leafStrain*100", op: "<=", rhs: "2", unit: "%" });
  await dis(s, "intent.add", { label: "Pawl arm strain", lhs: "pawlStrain*100", op: "<=", rhs: "2", unit: "%" });
  await dis(s, "intent.add", { label: "Stop pawl strain", lhs: "stopStrain*100", op: "<=", rhs: "2", unit: "%" });

  await dis(s, "document.describe", { title: "Revolver cigarette holder", description: "A six-chamber cylinder that turns one chamber per press of the button, lifting the cigarette that comes to the front. Five PLA parts that drop and snap together: no hardware. Drag Presses to work it." });
  return { frame, cylinder, button, deck, stop, bodies: { frame: base[frame], cylinder: base[cylinder], button: base[button], deck: base[deck], stop: base[stop] } };
}
