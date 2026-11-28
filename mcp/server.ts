// MCP server exposing the VibeCAD core to an LLM/agent.
//
// Every registry command becomes a tool; plus timeline/undo/query tools. After
// any mutation the response carries the solver diagnosis (DoF, fully
// constrained, conflicts) so the agent gets immediate, structured feedback and
// can self-correct — the same incremental over-constraint signal the UI uses.
//
// The core is renderer-agnostic and runs headless here (PlaneGCS via WASM), so
// an agent can build and edit CNC/3D-print-ready models with no browser.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema,
  ReadResourceRequestSchema, SubscribeRequestSchema, UnsubscribeRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { CadSession, DispatchResult } from "../src/core/command/session";
import { createDefaultRegistry } from "../src/core/command/builtins";
import { CadDocument, createDocument } from "../src/core/document";
import { PlaneGCSSolver, PlaneGCSOptions } from "../src/core/solver/planegcs";
import { Evaluations } from "../src/core/recompute";
import { JSONSchema } from "../src/core/command/types";
import { initKernel, isKernelReady } from "../src/core/occ/kernel";
import { evaluateFeatures, exportFeatureBlob } from "../src/core/features";
import { resolveParameters } from "../src/core/parameters";
import { pickFace } from "../src/core/geometry/pick";
import { resolveSketchPlane } from "../src/geometry/plane";
import { describeFeature } from "../src/model/agent";
import {
  AssistService, renameViaEdit, assistInboxTool, resolveAssistTool, ASSIST_INBOX_URI,
  GET_ASSIST_INBOX_DESCRIPTION, GET_ASSIST_INBOX_SCHEMA, RESOLVE_ASSIST_DESCRIPTION, RESOLVE_ASSIST_SCHEMA,
} from "../src/model/assist";
import { describeIntent, evaluateIntents, intentsUseMetrics } from "../src/model/concepts/intents";
import { InlineGeometryBackend } from "../src/core/geometry/backend";
import { isolationList } from "../src/core/visibility";
import { importRequests } from "../src/core/importers";
import { groupCutList, cutListCsv } from "../src/core/weldment";
import { flatPatternSvg, flatPatternDxf, sheetSummary } from "../src/core/sheet";
import type { Vec3 } from "../src/math/vec";

/** Topology / distance queries share the backend's assembly-aware evaluation (the kernel is loaded by ensureKernel). */
const geometry = new InlineGeometryBackend();

let kernelInit: Promise<void> | null = null;
async function ensureKernel(): Promise<void> {
  if (!kernelInit) {
    const require = createRequire(import.meta.url);
    const wasmPath = require.resolve("replicad-opencascadejs/wasm");
    kernelInit = initKernel({ wasmBinary: readFileSync(wasmPath) });
  }
  await kernelInit;
}

const COMMAND_PREFIX_SEP = "__"; // "sketch.addLine" <-> "sketch__addLine"
const toToolName = (cmd: string) => cmd.replace(/\./g, COMMAND_PREFIX_SEP);
const fromToolName = (name: string) => name.replace(new RegExp(COMMAND_PREFIX_SEP, "g"), ".");

interface ToolDef {
  name: string;
  description: string;
  inputSchema: JSONSchema;
  annotations?: ToolAnnotations;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

/** MCP tool annotations (hints a client uses to decide what needs confirmation). */
interface ToolAnnotations { title?: string; readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean }
const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const EDIT: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const DESTRUCTIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
/** Meta tools by how they touch the document (registry commands carry their own flag). */
const META_ANNOTATIONS: Record<string, ToolAnnotations> = {
  get_document: READ_ONLY, get_assist_inbox: READ_ONLY, resolve_assist: EDIT, describe_sketch: READ_ONLY, surface_analysis: READ_ONLY, cut_list: READ_ONLY, flat_pattern: READ_ONLY, list_timeline: READ_ONLY, get_solids: READ_ONLY, measure: READ_ONLY, body_topology: READ_ONLY, shop_drawing: READ_ONLY,
  export_model: READ_ONLY, export_document: READ_ONLY,
  delete_operation: DESTRUCTIVE, import_document: DESTRUCTIVE, batch: DESTRUCTIVE,
};
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const rounded = <T>(v: T): T => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "number" ? round6(x) : x)));

export function createCadMcpServer(opts: PlaneGCSOptions = {}) {
  const registry = createDefaultRegistry();
  const solver = new PlaneGCSSolver(opts);
  let session = new CadSession(createDocument(), registry, solver);

  const server = new Server(
    { name: "vibecad", version: "0.1.0" },
    { capabilities: { tools: {}, resources: { subscribe: true, listChanged: false } } }
  );

  // Organizational assist over this session: sketches and features left with default names wait in an
  // inbox (get_assist_inbox / the vibecad://assist/inbox resource) for the agent to name (resolve_assist).
  // Headless, a sketch counts as finished once a feature reads it or a newer sketch starts.
  const assist = new AssistService({
    doc: () => session.doc,
    rename: (target, name) => renameViaEdit(session.doc, target, name, (opId, params) => session.editOperation(opId, params), () => session.doc),
    status: () => ({ enabled: true, agent: false }),
  });
  const observeAssist = () => assist.observe({ scope: session, doc: session.doc });
  observeAssist();
  const subscribed = new Set<string>();
  let inboxQueued = false;
  assist.subscribe(() => {
    if (!subscribed.has(ASSIST_INBOX_URI) || inboxQueued) return;
    inboxQueued = true;
    queueMicrotask(() => { inboxQueued = false; void server.sendResourceUpdated({ uri: ASSIST_INBOX_URI }).catch(() => { /* not connected */ }); });
  });

  // ---- response shaping ----
  const diagnoseAll = (evals: Evaluations) =>
    Object.values(evals).map((e) => ({
      sketch: e.sketchId,
      dof: e.diagnosis.dof,
      fullyConstrained: e.diagnosis.fullyConstrained,
      conflicting: e.diagnosis.conflicting,
      redundant: e.diagnosis.redundant,
      status: e.message,
    }));

  const shapeDispatch = (r: DispatchResult) => ({
    ok: r.ok,
    opId: r.opId,
    createdIds: r.createdIds,
    error: r.error,
    conflicting: r.conflicting,
    message: r.message,
    sketches: diagnoseAll(r.evaluations),
  });

  // The intents' pass/fail: metrics (mass, bounds) need the solids, which are only built when an intent reads one
  // (and are unknown, so that intent is "unchecked", while the kernel is not ready).
  const intentsSummary = () => {
    const intents = session.doc.intents ?? [];
    if (!intents.length) return [];
    const solids = !intentsUseMetrics(intents) ? {} : isKernelReady() ? evaluateFeatures(session.doc, resolveParameters(session.doc.parameters).scope) : undefined;
    return evaluateIntents(session.doc, solids).results.map(describeIntent);
  };

  const documentSummary = () => ({
    units: session.doc.units,
    intents: intentsSummary(),
    parameters: session.doc.parameters.map((p) => ({ name: p.name, expr: p.expr, value: p.value, error: p.error, ...(p.label ? { label: p.label } : {}), ...(p.unit ? { unit: p.unit } : {}), ...(p.description ? { description: p.description } : {}), ...(p.configuredBy ? { configuredBy: p.configuredBy, baseExpr: p.baseExpr } : {}) })),
    ...(session.doc.about ? { about: session.doc.about } : {}), // the title and intro (document.describe)
    configurations: session.doc.configurations.map((c) => ({ id: c.id, name: c.name, values: c.values, suppress: c.suppress, warnings: c.warnings })),
    activeConfiguration: session.doc.configurations.find((c) => c.id === session.doc.activeConfiguration)?.name ?? null,
    hidden: session.doc.hidden ?? [],
    sketches: Object.values(session.doc.sketches).map((s) => ({
      id: s.id,
      name: s.name,
      plane: s.planeId,
      entities: Object.keys(s.entities).length,
      constraints: Object.keys(s.constraints).length,
      dof: s.status.dof,
      fullyConstrained: s.status.fullyConstrained,
      status: s.status.message,
    })),
    features: Object.values(session.doc.features).map((f) => describeFeature(f)),
    timeline: session.timeline.map((o, i) => ({
      index: i,
      opId: o.opId,
      type: o.type,
      active: i < session.rollbackIndex && !o.suppressed,
      suppressed: !!o.suppressed,
      error: o.error,
    })),
    rollbackIndex: session.rollbackIndex,
  });

  const describeSketch = (sketchId: string) => {
    const s = session.doc.sketches[sketchId];
    if (!s) return { error: `No sketch "${sketchId}"` };
    const e = session.evaluations[sketchId];
    return {
      id: s.id,
      name: s.name,
      plane: s.planeId,
      diagnosis: e
        ? { dof: e.diagnosis.dof, fullyConstrained: e.diagnosis.fullyConstrained, conflicting: e.diagnosis.conflicting, redundant: e.diagnosis.redundant }
        : undefined,
      entities: Object.values(s.entities).map((ent) =>
        ent.kind === "point"
          ? { id: ent.id, kind: "point", x: round(ent.x), y: round(ent.y), fixed: !!ent.fixed }
          : ent.kind === "line"
            ? { id: ent.id, kind: "line", p1: ent.p1, p2: ent.p2 }
            : ent.kind === "circle"
              ? { id: ent.id, kind: "circle", center: ent.center, r: round(ent.r) }
              : ent.kind === "arc"
                ? { id: ent.id, kind: "arc", center: ent.center, start: ent.p1, end: ent.p2, r: round(ent.r) }
                : ent.kind === "spline"
                  ? { id: ent.id, kind: "spline", points: ent.points }
                  : { id: ent.id, kind: "ellipse", center: ent.center, rx: round(ent.rx), ry: round(ent.ry), rotation: round(ent.rotation) }
      ),
      constraints: Object.values(s.constraints).map((c) => ({ ...c })),
    };
  };

  // ---- tool set: registry commands + meta tools ----
  const tools: ToolDef[] = [];

  for (const def of registry.list()) {
    const mcp = registry.toMcpTools().find((t) => t.name === def.type)!;
    tools.push({
      name: toToolName(def.type),
      description: mcp.description,
      inputSchema: mcp.inputSchema,
      annotations: { ...(mcp.destructive ? DESTRUCTIVE : EDIT), title: mcp.title },
      handler: async (args) => shapeDispatch(await session.dispatch(def.type, args)),
    });
  }

  const metaTools: ToolDef[] = [
    {
      name: "get_document",
      description: "Return a summary of the whole document: parameters, design intents (each pass/fail), sketches (with DoF/constraint status), and the operation timeline.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => documentSummary(),
    },
    {
      name: "describe_sketch",
      description: "Return a sketch in full: every entity with solved coordinates, every constraint, and the DoF/conflict diagnosis. Use this to reason about what to constrain next.",
      inputSchema: { type: "object", required: ["sketch"], properties: { sketch: { type: "string" } } },
      handler: async (a) => describeSketch(String(a.sketch)),
    },
    {
      name: "list_timeline",
      description: "List the parametric timeline (the ordered operation recipe) with each operation's status and whether it is active/suppressed/errored.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => documentSummary().timeline,
    },
    {
      name: "edit_operation",
      description: "Edit an earlier operation's params by opId; the model replays and downstream operations update. Undoable.",
      inputSchema: {
        type: "object",
        required: ["opId", "params"],
        properties: { opId: { type: "string" }, params: { type: "object" } },
      },
      handler: async (a) => shapeDispatch(await session.editOperation(String(a.opId), a.params as Record<string, unknown>)),
    },
    {
      name: "suppress_operation",
      description: "Suppress or unsuppress an operation (skipped during replay). Undoable.",
      inputSchema: {
        type: "object",
        required: ["opId", "suppressed"],
        properties: { opId: { type: "string" }, suppressed: { type: "boolean" } },
      },
      handler: async (a) => shapeDispatch(await session.setSuppressed(String(a.opId), Boolean(a.suppressed))),
    },
    {
      name: "delete_operation",
      description: "Delete an operation from the timeline. Downstream operations that referenced it will report an error.",
      inputSchema: { type: "object", required: ["opId"], properties: { opId: { type: "string" } } },
      handler: async (a) => shapeDispatch(await session.deleteOperation(String(a.opId))),
    },
    {
      name: "move_rollback",
      description: "Move the rollback bar: operations at index >= `index` become inactive (rolled back). Undoable.",
      inputSchema: { type: "object", required: ["index"], properties: { index: { type: "integer", minimum: 0 } } },
      handler: async (a) => shapeDispatch(await session.moveRollback(Number(a.index))),
    },
    {
      name: "undo",
      description: "Undo the last edit transaction.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => ({ ok: session.undo(), sketches: diagnoseAll(session.evaluations) }),
    },
    {
      name: "redo",
      description: "Redo the last undone edit transaction.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => ({ ok: session.redo(), sketches: diagnoseAll(session.evaluations) }),
    },
    {
      name: "get_solids",
      description: "Evaluate the 3D features with the OpenCASCADE kernel and return a summary per feature: bodies (triangle count, world bounds, volume) and modifier status, with any error or warning (e.g. a cut that removed nothing).",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        await ensureKernel();
        const scope = resolveParameters(session.doc.parameters).scope;
        const solids = evaluateFeatures(session.doc, scope);
        return {
          kernelReady: isKernelReady(),
          solids: Object.values(solids).map((s) => ({ featureId: s.featureId, name: s.name, sketch: s.sketchId, distance: s.distance, triangles: s.mesh?.triangleCount, bounds: s.bounds, volume: s.volume, area: s.area, centroid: s.centroid, error: s.error, warning: s.warning })),
        };
      },
    },
    {
      name: "sketch_on_face",
      description: "Start a sketch on a planar body face: by its topological `face` name from body_topology (e.g. \"extrude3:end\"; preferred — the sketch then follows that face through upstream edits), or the face nearest a world `point` {x,y,z}. Returns the sketch id, origin id, the face name and the sketch's world frame (origin, u, v, normal): extrude direction \"reverse\" goes into the body, extent \"throughAll\" cuts all the way through.",
      inputSchema: {
        type: "object",
        properties: {
          face: { type: "string", description: "Topological face name (from body_topology)." },
          point: { type: "object", required: ["x", "y", "z"], properties: { x: { type: "number" }, y: { type: "number" }, z: { type: "number" } } },
          name: { type: "string" },
        },
      },
      handler: async (a) => {
        await ensureKernel();
        const point = a.point as { x: number; y: number; z: number } | undefined;
        let at: { origin: Vec3; normal: Vec3; point: Vec3; featureId: string; distance: number; name?: string };
        if (a.face) {
          const hits = (await geometry.topology(session.doc, { edges: false })).flatMap((b) => b.faces.filter((f) => f.name === a.face && f.type === "PLANE").map((f) => ({ b, f })));
          if (!hits.length) return { ok: false, error: `no planar face named "${a.face}" — list names with body_topology` };
          const d2 = (c: Vec3) => (point ? (c.x - point.x) ** 2 + (c.y - point.y) ** 2 + (c.z - point.z) ** 2 : 0);
          const { b, f } = hits.reduce((m, h) => (d2(h.f.center) < d2(m.f.center) ? h : m));
          const off = f.center.x * f.normal.x + f.center.y * f.normal.y + f.center.z * f.normal.z;
          at = { origin: { x: f.normal.x * off, y: f.normal.y * off, z: f.normal.z * off }, normal: f.normal, point: f.center, featureId: b.id, distance: 0, name: String(a.face) };
        } else {
          if (!point) return { ok: false, error: "give a face name or a world point" };
          const scope = resolveParameters(session.doc.parameters).scope;
          const solids = evaluateFeatures(session.doc, scope);
          const meshes = Object.values(solids).filter((s) => s.mesh).map((s) => ({ featureId: s.featureId, mesh: s.mesh! }));
          const hit = pickFace(meshes, point);
          if (!hit) return { ok: false, error: "no body face found — build a solid first" };
          at = { origin: hit.origin, normal: hit.normal, point: hit.point, featureId: hit.featureId, distance: hit.distance, name: hit.faceName };
        }
        const r = await session.dispatch("sketch.create", { planeDef: { origin: at.origin, normal: at.normal }, faceRef: { normal: at.normal, point: at.point, ...(at.name ? { name: at.name } : {}) }, ...(a.name ? { name: a.name } : {}) });
        if (!r.ok) return { ok: false, error: r.error };
        const wp = resolveSketchPlane(session.doc.sketches[r.createdIds[0]]);
        return { ok: true, sketchId: r.createdIds[0], originId: r.createdIds[1], featureId: at.featureId, face: at.name, distanceToFace: at.distance, frame: { origin: wp.origin, u: wp.u, v: wp.v, normal: wp.normal } };
      },
    },
    {
      name: "measure",
      description: "Exact (B-rep, not mesh) mass properties of the bodies: volume (mm³), surface area (mm²), centroid and world bounds — every body, or one (`body`: the id of the feature that created it). With `between: [bodyA, bodyB]`, also their minimum distance (0 when they touch or overlap).",
      inputSchema: { type: "object", properties: { body: { type: "string" }, between: { type: "array", items: { type: "string" } } } },
      handler: async (a) => {
        await ensureKernel();
        const bodies = await geometry.topology(session.doc, { bodyId: a.body as string | undefined, faces: false, edges: false });
        if (a.body && !bodies.length) return { ok: false, error: `no body "${a.body}"` };
        const out: Record<string, unknown> = { ok: true, bodies: bodies.map((b) => rounded({ id: b.id, name: b.name, volume: b.volume, area: b.area, centroid: b.centroid, bounds: b.bounds })) };
        const between = a.between as string[] | undefined;
        if (between) {
          if (between.length !== 2) return { ok: false, error: "`between` takes exactly two body ids" };
          out.distance = round6(await geometry.distance(session.doc, between[0], between[1]));
        }
        return out;
      },
    },
    {
      name: "body_topology",
      description: "The faces and edges of each body (or one: `body`), with stable topological names. A face is named by the feature that made it — \"extrude3:end\", \"extrude3:side:line7\" (the sketch line that swept it), \"prim2:+X\", \"hole9:bore\", \"fillet6:blend(…)\" — and keeps that name through later features. Each edge is named by the two faces it separates (\"A|B\"). Use face names with sketch_on_face and edge names in a fillet/chamfer `edges: { names: [...] }` selector.",
      inputSchema: { type: "object", properties: { body: { type: "string" }, faces: { type: "boolean" }, edges: { type: "boolean" } } },
      handler: async (a) => {
        await ensureKernel();
        const bodies = await geometry.topology(session.doc, { bodyId: a.body as string | undefined, faces: a.faces !== false, edges: a.edges !== false });
        if (a.body && !bodies.length) return { ok: false, error: `no body "${a.body}"` };
        return { ok: true, bodies: bodies.map((b) => rounded({
          id: b.id, name: b.name, volume: b.volume, area: b.area, centroid: b.centroid,
          faces: b.faces.map((f) => ({ name: f.name, type: f.type.toLowerCase(), area: f.area, center: f.center, normal: f.normal, point: f.point })),
          edges: b.edges.map((e) => ({ name: e.name, type: e.type.toLowerCase(), length: e.length, mid: e.mid })),
        })) };
      },
    },
    {
      name: "export_model",
      description: "Export a solid feature to STL (3D print) or STEP (CAD/CNC). Returns base64-encoded file bytes. If featureId is omitted, the first feature is used. `configuration` (a name or id from the configuration table) exports that variant without switching to it.",
      inputSchema: {
        type: "object",
        required: ["format"],
        properties: { format: { type: "string", enum: ["stl", "step"] }, featureId: { type: "string" }, configuration: { type: "string" } },
      },
      handler: async (a) => {
        await ensureKernel();
        const doc = a.configuration ? await session.previewConfiguration(String(a.configuration)) : session.doc;
        const scope = resolveParameters(doc.parameters).scope;
        const fid = (a.featureId as string) || Object.keys(doc.features)[0];
        if (!fid) return { ok: false, error: "No feature to export — run feature.extrude first." };
        const blob = exportFeatureBlob(doc, scope, fid, a.format as "stl" | "step");
        if (!blob) return { ok: false, error: "Export failed (no closed profile?)." };
        const buf = Buffer.from(await blob.arrayBuffer());
        return { ok: true, featureId: fid, format: a.format, bytes: buf.length, base64: buf.toString("base64") };
      },
    },
    {
      name: "import_file",
      description: "Import a CAD file from disk as bodies: STEP (.step/.stp), BREP (.brep/.brp), STL (.stl, sewn into a faceted solid) or a FreeCAD document (.FCStd — each visible solid becomes a body). The file's contents are stored in the document. Several bodies import as one step: all or none.",
      inputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } },
      handler: async (a) => {
        let reqs;
        try { reqs = await importRequests(String(a.path ?? ""), new Uint8Array(readFileSync(String(a.path)))); }
        catch (e) { return { ok: false, error: (e as Error).message }; }
        const start = { session, state: session.checkpoint() };
        const ids: string[] = [];
        for (const r of reqs) {
          const res = await session.dispatch("feature.import", { data: r.data, format: r.format, name: r.name });
          if (!res.ok) { session = start.session; session.rollback(start.state); return { ok: false, error: `${r.name}: ${res.error}` }; }
          ids.push(res.createdIds[0]);
        }
        return { ok: true, bodies: ids };
      },
    },
    {
      name: "set_configuration",
      description: "Make a configuration (a row of the configuration table, by name or id) active, or pass null for the timeline's own values. Its cells then override those parameters and its suppressed features are skipped everywhere. Undoable; not a timeline step.",
      inputSchema: { type: "object", required: ["configuration"], properties: { configuration: { type: ["string", "null"] } } },
      handler: async (a) => shapeDispatch(await session.setActiveConfiguration(a.configuration == null ? null : String(a.configuration))),
    },
    {
      name: "set_visibility",
      description: "Show or hide bodies (by the id of the feature that created them), sketches, components (hides everything inside) or datum planes. Display only: hidden bodies still take part in booleans, measure, collisions and export. Undoable.",
      inputSchema: { type: "object", required: ["ids", "visible"], properties: { ids: { type: "array", items: { type: "string" } }, visible: { type: "boolean" } } },
      handler: async (a) => {
        const r = await session.setVisibility((a.ids as string[]) ?? [], a.visible !== false);
        return r.ok ? { ok: true, hidden: session.doc.hidden ?? [] } : { ok: false, error: r.error };
      },
    },
    {
      name: "isolate",
      description: "Show only the given bodies / sketches / components (everything inside a kept component stays visible), hiding the rest; `ids: null` shows everything. Undoable.",
      inputSchema: { type: "object", required: ["ids"], properties: { ids: { type: ["array", "null"], items: { type: "string" } } } },
      handler: async (a) => {
        let list: string[] = [];
        if (a.ids) {
          await ensureKernel();
          const bodies = Object.values(evaluateFeatures(session.doc, resolveParameters(session.doc.parameters).scope)).filter((b) => b.mesh);
          try { list = isolationList(session.doc, bodies, a.ids as string[]); } catch (e) { return { ok: false, error: (e as Error).message }; }
        }
        const r = await session.setHidden(list);
        return r.ok ? { ok: true, hidden: session.doc.hidden ?? [] } : { ok: false, error: r.error };
      },
    },
    {
      name: "surface_analysis",
      description: "Surface quality of each body (or one: `body`), from the exact B-rep. Gives principal-curvature ranges (1/mm, convex positive) and the continuity of every edge between two faces: G0 = a crease, G1 = tangent but the curvature jumps (e.g. where a fillet meets a flat face), G2 = curvature-continuous. Each edge comes by name with its normal angle (°) and curvature jump.",
      inputSchema: { type: "object", properties: { body: { type: "string" } } },
      handler: async (a) => {
        await ensureKernel();
        const bodies = await geometry.analyze(session.doc, { bodyId: a.body as string | undefined });
        if (a.body && !bodies.length) return { ok: false, error: `no body "${a.body}"` };
        return { ok: true, bodies: bodies.map((b) => rounded({
          id: b.featureId, name: b.name, curvature: b.stats,
          continuity: { G0: b.edges.filter((e) => e.continuity === "G0").length, G1: b.edges.filter((e) => e.continuity === "G1").length, G2: b.edges.filter((e) => e.continuity === "G2").length },
          edges: b.edges,
        })) };
      },
    },
    {
      name: "cut_list",
      description: "The weldment cut list: every structural member grouped by profile, cut length (mm, to 0.1) and end-cut angles (0° = square), with quantities. Also returned as CSV text.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        await ensureKernel();
        const solids = evaluateFeatures(session.doc, resolveParameters(session.doc.parameters).scope);
        const rows = groupCutList(Object.values(solids).filter((b) => b.member).map((b) => ({ body: b.featureId, ...b.member! })));
        return { ok: true, rows, csv: cutListCsv(rows) };
      },
    },
    {
      name: "shop_drawing",
      description:
        "The shop drawing as it stands: its views (front, top, right, and any section or detail views, with their ids), each placed dimension's value and text, or why it is broken (its geometry gone), and the sections and details. " +
        "With `view`, also what can be dimensioned there: the model's edges and corners by topological name, each with where it sits in that view (view mm: u right, v up; a straight edge as its two ends, a circle as its centre and radius) — `near` {u,v} lists the closest first (default 40 of them). " +
        "Pass those refs to drawing.addDimension. `svg` true returns the sheet's SVG too. `units` mm or in writes the sheet (and the dimensions' text) in millimetres or inches; the default is the drawing's own (drawing.publish). " +
        "`pattern` also returns the full-size (1 : 1) pattern of a view (default the largest) for printing on `paper` letter or a4: how many sheets across and down, the registration marks shared by overlapping sheets and, with `svg`, each sheet's SVG (in mm: print at 100 %).",
      inputSchema: {
        type: "object",
        properties: {
          view: { type: "string", description: "front, top, right, or a section or detail id: list what can be picked there." },
          near: { type: "object", properties: { u: { type: "number" }, v: { type: "number" } }, description: "List the refs nearest this view point first." },
          limit: { type: "number", description: "How many refs (default 40)." },
          svg: { type: "boolean" },
          units: { type: "string", enum: ["mm", "in"], description: "Write lengths in millimetres or inches (default the drawing's own)." },
          pattern: { type: "object", description: "Also make the full-size pattern.", properties: { view: { type: "string", enum: ["front", "top", "right"] }, paper: { type: "string", enum: ["letter", "a4"] }, whole: { type: "boolean", description: "The whole drawing at full size (views at 1 : 1 with their dimensions, details and the cut list), tiled the same way, instead of one view's outline." } } },
        },
      },
      handler: async (args: { view?: string; near?: { u: number; v: number }; limit?: number; svg?: boolean; units?: string; pattern?: { view?: string; paper?: string; whole?: boolean } }) => {
        await ensureKernel();
        const doc = session.doc;
        const d = await geometry.drawing(doc, { title: doc.drawing?.title ?? "Shop drawing", units: args.units, ...(args.pattern ? { pattern: args.pattern } : {}) });
        const r1 = (v: number) => Math.round(v * 10) / 10;
        const out: Record<string, unknown> = {
          ok: true,
          units: d.units,
          ...(d.designer ? { designer: d.designer } : {}),
          ...(d.round ? { round: d.round } : {}),
          views: d.sheet.views.map((v) => ({ id: v.id, label: v.label, kind: v.kind, ...(v.base ? { base: v.base } : {}), scale: round6(v.scale) })),
          dimensions: d.sheet.dimensions,
          sections: doc.drafting?.sections ?? [],
          details: doc.drafting?.details ?? [],
        };
        if (args.view) {
          const picks = d.sheet.picks[args.view];
          if (!picks) return { ok: false, error: `no view "${args.view}" (${d.sheet.views.map((v) => v.id).join(", ")})` };
          const where = (f: (typeof picks)[number]["f"]) => f.kind === "point" ? { point: f.p.map(r1) } : f.kind === "segment" ? { from: f.a.map(r1), to: f.b.map(r1) }
            : f.circle ? { centre: f.circle.c.map(r1), radius: r1(f.circle.r), ...(f.circle.faceOn ? {} : { seenEdgeOn: true }) } : { curveFrom: f.pts[0].map(r1), curveTo: f.pts[f.pts.length - 1].map(r1) };
          const at = args.near;
          const dist = (f: (typeof picks)[number]["f"]) => {
            if (!at) return 0;
            const pts = f.kind === "point" ? [f.p] : f.kind === "segment" ? [f.a, f.b, [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2]] : f.circle ? [f.circle.c] : f.pts;
            return Math.min(...pts.map((p) => Math.hypot(p[0] - at.u, p[1] - at.v)));
          };
          // nearest first; at the same distance a corner before the edges that end there
          const list = picks.map((p) => ({ ref: p.ref, ...where(p.f), d: dist(p.f) + ("vertex" in p.ref ? 0 : 1e-9) })).sort((a, b) => a.d - b.d).slice(0, args.limit ?? 40);
          out.refs = list.map(({ d: _d, ...rest }) => rest);
          out.refCount = picks.length;
        }
        if (args.svg) out.svg = d.svg;
        if (d.pattern) {
          const { pages, ...layout } = d.pattern;
          out.pattern = { ...rounded(layout), sheets: pages.map((p, i) => ({ sheet: i + 1, row: p.row + 1, column: p.col + 1, ...(args.svg ? { svg: p.svg } : {}) })) };
        }
        return out;
      },
    },
    {
      name: "flat_pattern",
      description: "Sheet-metal / paper flat patterns: each sheet body's (or just `body`'s) thickness, K-factor, flat size, folds (degrees: + up / valley, − down / mountain; radius; bend allowance; solved crease angles included) and blank edge names (for feature.flange). `format` svg or dxf also returns that file's text.",
      inputSchema: { type: "object", properties: { body: { type: "string" }, format: { type: "string", enum: ["svg", "dxf"] } } },
      handler: async (args: { body?: string; format?: "svg" | "dxf" }) => {
        await ensureKernel();
        const solids = evaluateFeatures(session.doc, resolveParameters(session.doc.parameters).scope);
        const list = Object.values(solids).filter((b) => b.sheet && (!args.body || b.featureId === args.body));
        if (!list.length) return { ok: false, error: args.body ? `"${args.body}" isn't a sheet-metal body` : "there are no sheet-metal bodies" };
        const out: Record<string, unknown> = { ok: true, sheets: list.map((b) => sheetSummary(b.featureId, b.name, b.sheet!)) };
        if (args.format) {
          if (list.length > 1) return { ok: false, error: "name the `body` whose flat pattern to write" };
          out.content = args.format === "svg" ? flatPatternSvg(list[0].sheet!.flat) : flatPatternDxf(list[0].sheet!.flat);
        }
        return out;
      },
    },
    {
      name: "export_document",
      description: "Return the full document as JSON (the canonical recipe). Save this to persist or hand to the browser app.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => ({ document: session.doc }),
    },
    {
      name: "import_document",
      description: "Load a document from JSON (replaces the current one) and recompute it.",
      inputSchema: { type: "object", required: ["document"], properties: { document: { type: "object" } } },
      handler: async (a) => {
        session = new CadSession(a.document as unknown as CadDocument, registry, solver);
        const evals = await session.recompute();
        return { ok: true, sketches: diagnoseAll(evals) };
      },
    },
  ];
  tools.push(...metaTools);
  tools.push(
    { name: "get_assist_inbox", description: GET_ASSIST_INBOX_DESCRIPTION, inputSchema: GET_ASSIST_INBOX_SCHEMA as JSONSchema, handler: async (a) => assistInboxTool(a, assist) },
    { name: "resolve_assist", description: RESOLVE_ASSIST_DESCRIPTION, inputSchema: RESOLVE_ASSIST_SCHEMA as JSONSchema, handler: async (a) => resolveAssistTool(a, "external", assist) },
  );
  tools.push({
    name: "batch",
    description: "Run several tool calls in order as one transaction: `steps` is a list of {tool, arguments}. By default (`atomic: true`) the first failing step rolls the document (and its undo history) back to before the batch; `atomic: false` keeps the steps that succeeded. Returns each step's result and time in ms, which step failed, and whether it rolled back.",
    inputSchema: {
      type: "object",
      required: ["steps"],
      properties: {
        steps: { type: "array", items: { type: "object", required: ["tool"], properties: { tool: { type: "string" }, arguments: { type: "object" } } } },
        atomic: { type: "boolean", description: "Roll everything back if a step fails (default true)." },
      },
    },
    handler: async (a) => {
      const steps = (Array.isArray(a.steps) ? a.steps : []) as { tool?: string; arguments?: Record<string, unknown> }[];
      const atomic = a.atomic !== false;
      const start = { session, state: session.checkpoint() };
      const results: { step: number; tool: string; ok: boolean; ms: number; result?: unknown }[] = [];
      const failAt = (i: number) => {
        if (atomic) { session = start.session; session.rollback(start.state); }
        return { ok: false, failedStep: i, rolledBack: atomic, results };
      };
      for (let i = 0; i < steps.length; i++) {
        const name = String(steps[i]?.tool ?? "");
        const tool = name === "batch" ? undefined : byName.get(name);
        if (!tool) { results.push({ step: i, tool: name, ok: false, ms: 0, result: { error: `Unknown tool "${name}"` } }); return failAt(i); }
        const t0 = performance.now();
        let result: unknown;
        try { result = await tool.handler(steps[i].arguments ?? {}); }
        catch (e) { result = { ok: false, error: (e as Error).message }; }
        const ok = !(typeof result === "object" && result !== null && (result as { ok?: boolean }).ok === false);
        results.push({ step: i, tool: name, ok, ms: Math.round(performance.now() - t0), result });
        if (!ok) return failAt(i);
      }
      return { ok: true, results };
    },
  });
  for (const t of tools) t.annotations ??= META_ANNOTATIONS[t.name] ?? EDIT;

  const byName = new Map(tools.map((t) => [t.name, t]));

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })),
  }));

  const RESOURCES = [{
    uri: ASSIST_INBOX_URI, name: "assist-inbox", title: "Organizational assist inbox", mimeType: "application/json",
    description: "Sketches and features still carrying default names, with the context to name them; answer with resolve_assist. Subscribe to hear when it changes.",
  }];
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: RESOURCES }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: [] }));
  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    if (req.params.uri !== ASSIST_INBOX_URI) throw new Error(`Resource not found: ${req.params.uri}`);
    return { contents: [{ uri: ASSIST_INBOX_URI, mimeType: "application/json", text: JSON.stringify(assistInboxTool({}, assist)) }] };
  });
  server.setRequestHandler(SubscribeRequestSchema, async (req) => {
    if (req.params.uri !== ASSIST_INBOX_URI) throw new Error(`Resource not found: ${req.params.uri}`);
    subscribed.add(req.params.uri);
    return {};
  });
  server.setRequestHandler(UnsubscribeRequestSchema, async (req) => { subscribed.delete(req.params.uri); return {}; });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = byName.get(req.params.name);
    if (!tool) {
      return { content: [{ type: "text", text: `Unknown tool "${req.params.name}"` }], isError: true };
    }
    try {
      const result = await tool.handler(req.params.arguments ?? {}).finally(observeAssist);
      const isError = typeof result === "object" && result !== null && (result as { ok?: boolean }).ok === false;
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError };
    } catch (err) {
      return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
    }
  });

  return { server, getSession: () => session, assist, registry, commandToolNames: registry.list().map((d) => toToolName(d.type)), fromToolName };
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
