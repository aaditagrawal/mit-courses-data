// Uniform grid over the map. Rules are vis-network's: nodes are hit by bounding square, the last drawn one wins; an edge
// is hit when its nearest of nine chords is under 10 units away, the first nearest wins.
import type { Scene } from "./types";
export function edgeDistance(s: Scene, i: number, X: number, Y: number) {
  const a = s.from[i],
    b = s.to[i],
    ax = s.x[a],
    ay = s.y[a],
    bx = s.x[b],
    by = s.y[b],
    dx = Math.abs(ax - bx),
    dy = Math.abs(ay - by),
    h = 0.5 * Math.max(dx, dy),
    vx = ax + (ax > bx ? -1 : 1) * Math.min(h, dx),
    vy = ay + (ay >= by ? -1 : 1) * Math.min(h, dy);
  let best = 1e18,
    lx = ax,
    ly = ay;
  for (let k = 1; k < 10; k++) {
    const t = 0.1 * k,
      p = (1 - t) * (1 - t),
      q = 2 * t * (1 - t),
      w = t * t,
      x = p * ax + q * vx + w * bx,
      y = p * ay + q * vy + w * by,
      ex = x - lx,
      ey = y - ly;
    let u = ((X - lx) * ex + (Y - ly) * ey) / (ex * ex + ey * ey);
    u = u > 1 ? 1 : u < 0 ? 0 : u;
    const gx = lx + u * ex - X,
      gy = ly + u * ey - Y,
      d = gx * gx + gy * gy;
    if (d < best) best = d;
    lx = x;
    ly = y;
  }
  return Math.sqrt(best);
}
export function createHits(s: Scene) {
  const { n, m, x, y, r } = s;
  let C = 64,
    gx = 0,
    gy = 0,
    cols = 0,
    rows = 0,
    ns: Uint32Array = new Uint32Array(1),
    nl: Uint16Array = new Uint16Array(0),
    es = ns,
    el = nl,
    nodesReady = false,
    edgesReady = false,
    ends: Float64Array | undefined;
  /** Two passes over the boxes: count per cell, then fill, so ids stay in ascending order inside a cell. */
  const pack = (
    count: number,
    box: (i: number, put: (a: number, b: number, c: number, d: number) => void) => void,
  ): [Uint32Array, Uint16Array] => {
    const start = new Uint32Array(cols * rows + 1),
      mark = new Int32Array(cols * rows).fill(-1);
    let list = new Uint16Array(0),
      id = 0,
      fill = false;
    const put = (a: number, b: number, c: number, d: number) => {
      const x1 = Math.min(cols - 1, ((c - gx) / C) | 0),
        y1 = Math.min(rows - 1, ((d - gy) / C) | 0);
      for (let v = Math.max(0, ((b - gy) / C) | 0); v <= y1; v++)
        for (let u = Math.max(0, ((a - gx) / C) | 0); u <= x1; u++) {
          const q = v * cols + u;
          if (mark[q] === id) continue;
          mark[q] = id;
          if (fill) list[start[q]++] = id;
          else start[q + 1]++;
        }
    };
    for (; id < count; id++) box(id, put);
    for (let q = 0; q < cols * rows; q++) start[q + 1] += start[q];
    list = new Uint16Array(start[cols * rows]);
    fill = true;
    mark.fill(-1);
    for (id = 0; id < count; id++) box(id, put);
    start.copyWithin(1, 0);
    start[0] = 0;
    return [start, list];
  };
  // A node dragged far away on a zoomed-out map would stretch the grid without bound, so the cells grow with it.
  const frame = () => {
    let a = 1e9,
      b = 1e9,
      c = -1e9,
      d = -1e9;
    for (let i = 0; i < n; i++) {
      a = Math.min(a, x[i]);
      b = Math.min(b, y[i]);
      c = Math.max(c, x[i]);
      d = Math.max(d, y[i]);
    }
    const w = c - a + 128,
      h = d - b + 128;
    gx = a - 64;
    gy = b - 64;
    C = Math.max(64, Math.sqrt(w * h) / 256, Math.max(w, h) / 1024);
    cols = Math.ceil(w / C);
    rows = Math.ceil(h / C);
  };
  const buildNodes = () => {
    frame();
    [ns, nl] = pack(n, (i, put) =>
      put(x[i] - r[i] - 1, y[i] - r[i] - 1, x[i] + r[i] + 1, y[i] + r[i] + 1),
    );
    nodesReady = true;
  };
  // Edges are indexed by chord (id = edge * 9 + chord), so a lookup tests only the chords near the pointer. Chord ends are kept
  // in full precision. Chord ids are 16 bit; pack.ts refuses a map with more than 7,281 edges. Ids ascend inside a cell, so the first of two equally near edges still wins.
  const buildEdges = () => {
    ends ??= new Float64Array(m * 20);
    for (let i = 0; i < m; i++) {
      const a = s.from[i],
        b = s.to[i],
        ax = x[a],
        ay = y[a],
        bx = x[b],
        by = y[b],
        dx = Math.abs(ax - bx),
        dy = Math.abs(ay - by),
        h = 0.5 * Math.max(dx, dy),
        vx = ax + (ax > bx ? -1 : 1) * Math.min(h, dx),
        vy = ay + (ay >= by ? -1 : 1) * Math.min(h, dy);
      ends[i * 20] = ax;
      ends[i * 20 + 1] = ay;
      for (let k = 1; k < 10; k++) {
        const t = 0.1 * k,
          p = (1 - t) * (1 - t),
          q = 2 * t * (1 - t),
          w = t * t;
        ends[i * 20 + 2 * k] = p * ax + q * vx + w * bx;
        ends[i * 20 + 2 * k + 1] = p * ay + q * vy + w * by;
      }
    }
    const E = ends;
    [es, el] = pack(m * 9, (id, put) => {
      const o = id * 2 + ((id / 9) | 0) * 2,
        a = E[o],
        b = E[o + 1],
        c = E[o + 2],
        d = E[o + 3];
      put(Math.min(a, c) - 10, Math.min(b, d) - 10, Math.max(a, c) + 10, Math.max(b, d) + 10);
    });
    edgesReady = true;
  };
  const cell = (X: number, Y: number) => {
    const u = Math.floor((X - gx) / C),
      v = Math.floor((Y - gy) / C);
    return u < 0 || v < 0 || u >= cols || v >= rows ? -1 : v * cols + u;
  };
  // Match vis-network's pointer box (one unit wider, one unit shorter).
  const contains = (i: number, X: number, Y: number) =>
    Math.abs(X - x[i]) < r[i] + 1 && Math.abs(Y - y[i]) < r[i] - 1;
  return {
    moved() {
      nodesReady = edgesReady = false;
    },
    // Use only on a missed touch press. On a phone some course dots
    // are smaller than a fingertip, even with the whole graph in view.
    nearest(X: number, Y: number, radius: number) {
      let best = radius * radius,
        hit = -1;
      for (let i = 0; i < n; i++) {
        const distance = (X - x[i]) ** 2 + (Y - y[i]) ** 2;
        if (distance < best) {
          best = distance;
          hit = i;
        }
      }
      return hit;
    },
    node(X: number, Y: number, moving = false) {
      // During simulation there's only one pointer to check per frame.
      // Scan back-to-front instead of allocating a grid that's immediately stale.
      if (moving) {
        for (let i = n - 1; i >= 0; i--) if (contains(i, X, Y)) return i;
        return -1;
      }
      if (!nodesReady) buildNodes();
      const q = cell(X, Y);
      if (q >= 0)
        for (let k = ns[q + 1] - 1, e = ns[q]; k >= e; k--) if (contains(nl[k], X, Y)) return nl[k];
      return -1;
    },
    edge(X: number, Y: number) {
      let hit = -1;
      if (!nodesReady) buildNodes();
      if (!edgesReady) buildEdges();
      const q = cell(X, Y),
        E = ends!;
      let best = 100;
      if (q >= 0)
        for (let k = es[q], e = es[q + 1]; k < e; k++) {
          const id = el[k],
            i = (id / 9) | 0,
            o = 2 * (id + i),
            lx = E[o],
            ly = E[o + 1],
            ex = E[o + 2] - lx,
            ey = E[o + 3] - ly;
          let u = ((X - lx) * ex + (Y - ly) * ey) / (ex * ex + ey * ey);
          u = u > 1 ? 1 : u < 0 ? 0 : u;
          const dx = lx + u * ex - X,
            dy = ly + u * ey - Y,
            d = dx * dx + dy * dy;
          if (d < best) {
            best = d;
            hit = i;
          }
        }
      return hit;
    },
    size: () => ({
      nodeBytes: ns.byteLength + nl.byteLength,
      edgeBytes: es.byteLength + el.byteLength + (ends?.byteLength ?? 0),
      cells: cols * rows,
    }),
  };
}
