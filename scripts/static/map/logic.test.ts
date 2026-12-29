import { expect, test } from "bun:test";
import { getGraphData } from "@/lib/graph";
import { buildGraph } from "./graph";
import { layout } from "./layout";
import { pack, hex } from "./pack";
import { decode } from "./client/decode";
import { createHits, edgeDistance } from "./client/hit";
import { createPhysics } from "./physics";

const data = getGraphData(),
  graph = buildGraph(data),
  at = layout(graph);
const scene = () => decode(pack(data, graph, at));
test("the shipped graph decodes to the original nodes, edges, sizes, and colours", () => {
  const s = scene();
  expect(s.n).toBe(graph.nodes.length);
  expect(s.m).toBe(graph.edges.length);
  expect(s.label).toEqual(graph.nodes.map((q) => q.label));
  expect([...s.kind]).toEqual(graph.nodes.map((q) => q.kind));
  graph.nodes.forEach((q, i) => {
    expect(s.r[i]).toBe(Math.fround(q.size));
    expect(s.rgb[i]).toBe(parseInt(hex(q.color), 16));
    expect(Math.abs(s.x[i] - at.x[i])).toBeLessThanOrEqual(0.5);
    expect(Math.abs(s.y[i] - at.y[i])).toBeLessThanOrEqual(0.5);
  });
  const key = (f: number, t: number) => t * 65536 + f;
  expect([...s.from].map((f, i) => key(f, s.to[i])).toSorted((a, b) => a - b)).toEqual(
    graph.edges.map((e) => key(e.from, e.to)).toSorted((a, b) => a - b),
  );
});
test("the hit grid agrees with a full scan before and after movement", () => {
  const s = scene(),
    grid = createHits(s);
  for (let pass = 0; pass < 2; pass++) {
    if (pass) {
      for (let i = 0; i < s.n; i++) s.x[i] += i % 97;
      grid.moved();
    }
    for (let i = 0; i < s.n; i += 3) {
      const x = s.x[i] + (i % 39) - 20,
        y = s.y[i] + (i % 33) - 17;
      let node = -1;
      for (let j = 0; j < s.n; j++) {
        if (Math.abs(s.x[j] - x) < s.r[j] + 1 && Math.abs(s.y[j] - y) < s.r[j] - 1) node = j;
      }
      expect(grid.node(x, y)).toBe(node);
      expect(grid.node(x, y, true)).toBe(node);
      let edge = -1,
        dist = 10;
      for (let j = 0; j < s.m; j++) {
        const d = edgeDistance(s, j, x, y);
        if (d < dist) {
          dist = d;
          edge = j;
        }
      }
      expect(grid.edge(x, y)).toBe(edge);
    }
  }
});
test("a stationary pointer follows the current course during movement and after settling", () => {
  const s = scene(),
    hits = createHits(s);
  s.x[0] = s.y[0] = s.y[1] = 10000;
  s.x[1] = 10500;
  expect(hits.node(10000, 10000)).toBe(0);
  s.x[0] = 9500;
  hits.moved();
  expect(hits.node(10000, 10000, true)).toBe(-1);
  s.x[1] = 10000;
  hits.moved();
  expect(hits.node(10000, 10000, true)).toBe(1);
  expect(hits.node(10000, 10000)).toBe(1);
});
test("touch selection picks the closest current node and leaves empty space for panning", () => {
  const s = scene();
  const grid = createHits(s);
  // Separate two targets from the rest of the catalogue at a representative phone scale.
  const scale = 0.08;
  s.x[0] = 10000;
  s.x[1] = s.x[0] + 10 / scale;
  s.y[0] = s.y[1] = 10000;
  expect(grid.nearest(s.x[0] + 4 / scale, s.y[0], 8 / scale)).toBe(0);
  expect(grid.nearest(s.x[0] + 6 / scale, s.y[0], 8 / scale)).toBe(1);
  expect(grid.nearest(s.x[0] - 9 / scale, s.y[0], 8 / scale)).toBe(-1);
  s.x[0] += 1000;
  grid.moved();
  expect(grid.nearest(10000, s.y[0], 8 / scale)).toBe(-1);
});
test("the build-time layout solver respects fixed nodes", () => {
  const s = scene(),
    p = createPhysics(s.n, s.x, s.y, s.r, s.from, s.to);
  const hub = s.kind.indexOf(1),
    near = s.from[s.to.indexOf(hub)],
    before = s.x[near];
  p.fixed[hub] = 1;
  s.x[hub] += 900;
  const held = s.x[hub];
  for (let i = 0; i < 60; i++) p.tick();
  expect(s.x[hub]).toBe(held);
  expect(s.x[near] - before).toBeGreaterThan(100);
});
