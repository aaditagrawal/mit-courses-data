import type { Scene } from "./types";
export interface Packed {
  labels: string;
  dept: string;
  pal: string;
  pos: string;
  deg: string;
  degrees: string;
  fit: number[];
}
const v = (s: string, i: number) => {
  const c = s.charCodeAt(i);
  return c - (c > 92 ? 36 : 35);
};
/** Rebuilds nodes and edges in NetworkGraph.tsx order. Hub edges follow from the code prefixes, so they are not shipped. */
export function decode(p: Packed): Scene {
  const label = p.labels.split("\n"),
    c = label.length,
    from: number[] = [],
    to: number[] = [],
    kind: number[] = [],
    pal: number[] = [],
    size: number[] = [],
    hubs = new Map<string, number[]>();
  for (let i = 0; i < p.pal.length; i += 6) pal.push(parseInt(p.pal.substr(i, 6), 16));
  const rgb: number[] = [];
  for (let i = 0; i < c; i++) {
    const s = label[i],
      pre = s.split(/\s+/)[0],
      g = hubs.get(pre);
    let h = 2166136261;
    for (let j = 0; j < s.length; j++) h = Math.imul(h ^ s.charCodeAt(j), 16777619);
    size.push(15 + (((h >>> 0) % 1024) / 1024) * 10);
    kind.push(0);
    rgb.push(pal[v(p.dept, i)]);
    if (g) g.push(i);
    else hubs.set(pre, [i]);
  }
  for (const [pre, at] of hubs) {
    for (const i of at) {
      from.push(i);
      to.push(label.length);
    }
    label.push(pre);
    size.push(25 + Math.min(at.length, 20));
    kind.push(1);
    rgb.push(rgb[at[0]]);
  }
  const names = p.degrees.split("\n");
  if (p.deg)
    p.deg.split(" ").forEach((s, d) => {
      let i = -1,
        count = 0;
      for (let j = 0; j < s.length; j++) {
        const g = v(s, j);
        i += g || 90;
        if (g) {
          from.push(i);
          to.push(label.length);
          count++;
        }
      }
      label.push(names[d]);
      size.push(20 + Math.min(count / 2, 15));
      kind.push(2);
      rgb.push(pal[pal.length - names.length + d]);
    });
  const n = label.length,
    m = from.length,
    x = new Float64Array(n),
    y = new Float64Array(n),
    at = (i: number) => v(p.pos, i) * 91 + v(p.pos, i + 2 * n) - 4096;
  for (let i = 0; i < n; i++) {
    x[i] = at(i);
    y[i] = at(i + n);
  }
  return {
    n,
    m,
    x,
    y,
    r: Float32Array.from(size),
    kind: Uint8Array.from(kind),
    rgb: Uint32Array.from(rgb),
    from: Uint16Array.from(from),
    to: Uint16Array.from(to),
    label,
    state: new Uint8Array(n),
    hot: new Uint8Array(m),
  };
}
