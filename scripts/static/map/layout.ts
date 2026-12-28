// Final positions: vis-network's own 200 stabilisation iterations, then the ticks it keeps running afterwards.
// The continuation uses physics.ts, but only after it reproduced vis-network's next ticks bit for bit.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Graph } from "./graph";
import { createPhysics } from "./physics";
/** After about this many ticks the clusters have formed and only a slow endless creep is left. */
export const SETTLED_TICKS = 1500;
const PROBE = 10,
  here = import.meta.dir;
export interface Layout {
  x: number[];
  y: number[];
  box: number[];
  ticks: number;
}
export function layout(
  graph: Graph,
  {
    ticks = SETTLED_TICKS,
    cacheDir = join(here, "../../../.wrangler/layout-cache"),
  }: { ticks?: number; cacheDir?: string | null } = {},
): Layout {
  if (!graph.nodes.length) return { x: [], y: [], box: [0, 0, 0, 0], ticks: 0 };
  const slim = JSON.stringify({
    nodes: graph.nodes.map(({ label, size, kind }) => ({ label, size, kind })),
    edges: graph.edges.map(({ from, to }) => ({ from, to })),
  });
  const source =
    ["vis-layout.ts", "physics.ts", "layout.ts"]
      .map((f) => readFileSync(join(here, f), "utf8"))
      .join("") +
    readFileSync(join(here, "../../../node_modules/vis-network/package.json"), "utf8");
  const file = cacheDir && join(cacheDir, Bun.hash(slim + source + ticks).toString(16) + ".json");
  if (file && existsSync(file))
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {} // cut short: compute it again
  if (cacheDir) mkdirSync(cacheDir, { recursive: true });
  const tmp = mkdtempSync(join(cacheDir ? cacheDir : join(here, ".."), ".tmp-"));
  let vis: any;
  try {
    writeFileSync(join(tmp, "graph.json"), slim);
    const p = Bun.spawnSync(
      [process.execPath, join(here, "vis-layout.ts"), join(tmp, "graph.json"), String(PROBE)],
      { stdout: "pipe", stderr: "pipe", maxBuffer: 1 << 26 },
    );
    if (p.exitCode) throw Error("vis-network layout failed: " + p.stderr.toString());
    vis = JSON.parse(p.stdout.toString());
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const n = graph.nodes.length,
    x = Float64Array.from({ length: n }, (_, i) => vis.at200[2 * i]),
    y = Float64Array.from({ length: n }, (_, i) => vis.at200[2 * i + 1]),
    p = createPhysics(
      n,
      x,
      y,
      graph.nodes.map((q) => q.size),
      graph.edges.map((e) => e.from),
      graph.edges.map((e) => e.to),
    );
  for (let i = 0; i < n; i++) {
    p.vx[i] = vis.velocity[2 * i];
    p.vy[i] = vis.velocity[2 * i + 1];
  }
  // A small map comes to rest; vis-network takes back the last step and stops, and so do we. vis.extra is how many of the PROBE ticks it still ran.
  let t = 0,
    rest = vis.extra < 1;
  const probe = Math.min(PROBE, vis.extra);
  while (t < ticks && !rest) {
    const px = x.slice(),
      py = y.slice();
    rest = p.tick() < 0.1;
    if (rest) {
      x.set(px);
      y.set(py);
    }
    if (++t === probe)
      for (let i = 0; i < n; i++)
        if (x[i] !== vis.final[2 * i] || y[i] !== vis.final[2 * i + 1])
          throw Error(`physics.ts no longer matches vis-network at node ${i}`);
  }
  if (t < probe) throw Error("src/physics.ts came to rest before vis-network");
  const out = { x: [...x], y: [...y], box: vis.box, ticks: t };
  if (file) {
    mkdirSync(cacheDir!, { recursive: true });
    writeFileSync(file + "." + process.pid, JSON.stringify(out));
    renameSync(file + "." + process.pid, file);
  }
  return out;
}
