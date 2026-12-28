// Runs the real vis-network (same data, options, randomSeed) without a browser, on a minimal DOM stand-in.
// Prints positions after stabilisation (at200) and after some more ticks (final), from a child process, so the stand-in
// globals never leak into the site build.
//   bun scripts/static/map/vis-layout.ts <graph.json> [extra ticks]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Graph } from "./graph.ts";
const courses = fileURLToPath(new URL("../../../package.json", import.meta.url)),
  at = (p: string) => pathToFileURL(createRequire(courses).resolve(p)).href;
const ctx: any = new Proxy(
  { measureText: (s: string) => ({ width: s.length * 7.2 }) },
  { get: (t: any, k) => t[k] ?? (() => ctx), set: () => true },
);
class El {
  style: any = {};
  childNodes: any[] = [];
  parentNode: any;
  clientWidth = 1280;
  clientHeight = 800;
  width = 0;
  height = 0;
  classList = { add() {}, remove() {} };
  addEventListener() {}
  removeEventListener() {}
  setAttribute() {}
  focus() {}
  getContext() {
    return ctx;
  }
  hasChildNodes() {
    return this.childNodes.length > 0;
  }
  get firstChild() {
    return this.childNodes[0];
  }
  appendChild(e: any) {
    this.childNodes.push(e);
    e.parentNode = this;
    return e;
  }
  removeChild(e: any) {
    this.childNodes = this.childNodes.filter((c) => c !== e);
    return e;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1280, height: 800 };
  }
}
const g = globalThis,
  frames: (() => void)[] = [];
Object.assign(g, {
  window: g,
  self: g,
  document: {
    createElement: () => new El(),
    body: new El(),
    documentElement: new El(),
    addEventListener() {},
    removeEventListener() {},
  },
  Element: El,
  HTMLElement: El,
  addEventListener() {},
  removeEventListener() {},
  devicePixelRatio: 1,
  requestAnimationFrame: (f: () => void) => frames.push(f),
  cancelAnimationFrame() {},
});
console.info = () => {}; // vis-network reports that improvedLayout gives up on this graph; the original page logs the same
const { Network } = await import(at("vis-network")),
  { DataSet } = await import(at("vis-data"));
const VIS_NODE_GLYPH = "shape" as const;
const options = {
  nodes: { [VIS_NODE_GLYPH]: "dot", scaling: { min: 10, max: 30 } },
  edges: {
    width: 1,
    smooth: { enabled: true, type: "continuous", roundness: 0.5 },
    color: { inherit: false, opacity: 0.15 },
  },
  physics: {
    enabled: true,
    solver: "forceAtlas2Based",
    forceAtlas2Based: {
      gravitationalConstant: -50,
      centralGravity: 0.01,
      springLength: 100,
      springConstant: 0.02,
      damping: 0.4,
      avoidOverlap: 0.5,
    },
    stabilization: { enabled: true, iterations: 200, updateInterval: 25, fit: true },
    maxVelocity: 50,
    minVelocity: 0.1,
  },
  layout: { improvedLayout: true, randomSeed: 42 },
};
const graph: Graph = JSON.parse(readFileSync(process.argv[2], "utf8")),
  extra = Number(process.argv[3] ?? 0);
const nodes = new DataSet(
    graph.nodes.map((n, id) => ({
      id,
      label: n.label,
      size: n.size,
      [VIS_NODE_GLYPH]: n.kind === 2 ? "diamond" : "dot",
    })),
  ),
  edges = new DataSet(graph.edges.map((e, i) => ({ id: i, from: e.from, to: e.to })));
const net: any = new Network(new El(), { nodes, edges }, options),
  pos = () =>
    net.body.nodeIndices.flatMap((i: number) => [net.body.nodes[i].x, net.body.nodes[i].y]); // getPositions() rounds
await new Promise<void>((done) => net.once("stabilizationIterationsDone", done));
const P = net.physics,
  at200 = pos(),
  ticks200 = P.stabilizationIterations,
  velocity: number[] = [];
for (const v of Object.values<{ x: number; y: number }>(P.physicsBody.velocities))
  velocity.push(v.x, v.y);
const box = [1e9, 1e9, -1e9, -1e9];
for (const i of net.body.nodeIndices) {
  const b = net.body.nodes[i][VIS_NODE_GLYPH].boundingBox;
  box[0] = Math.min(box[0], b.left);
  box[1] = Math.min(box[1], b.top);
  box[2] = Math.max(box[2], b.right);
  box[3] = Math.max(box[3], b.bottom);
}
let t = 0;
const start = performance.now();
P.adaptiveTimestep = false; // as startSimulation() leaves it
for (; t < extra && !P.stabilized; t++) P.physicsTick();
process.stdout.write(
  JSON.stringify({
    at200,
    velocity,
    box,
    final: pos(),
    ticks200,
    extra: t,
    msPerTick: t ? (performance.now() - start) / t : 0,
  }),
  () => process.exit(0),
);
