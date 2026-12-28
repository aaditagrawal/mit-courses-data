import type { Packed } from "./client/decode";
import type { MapData } from "@/lib/graph";
import type { Graph } from "./graph";
import type { Layout } from "./layout";
/** hsl() to the 8-bit sRGB the browser paints. */
export function hex(hsl: string) {
  const [h, s, l] = hsl.match(/[\d.]+/g)!.map(Number),
    a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  return [0, 8, 4]
    .map((n) => {
      const k = (n + h / 30) % 12;
      return Math.round((l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("");
}
const ch = (v: number) => {
  if (v < 0 || v > 90) throw Error("digit " + v);
  return String.fromCharCode(v + (v > 56 ? 36 : 35));
};
export function pack(data: MapData, graph: Graph, at: Layout): Packed {
  const { courses, degrees } = data,
    depts = [...new Set(courses.map((c) => c.department || "Unknown"))],
    n = graph.nodes.length,
    live = degrees.filter((d) => d.courses.length),
    hubs = graph.nodes.filter((q) => q.kind === 1).length,
    first = courses.length + hubs;
  if (depts.length > 91 || courses.some((c) => c.code.includes("\n")))
    throw Error("map format: too many departments or a line break in a code");
  if (graph.edges.length * 9 > 65535 || n > 65535)
    throw Error("map format: too many edges for the 16-bit hit grid");
  const deptColor = depts.map(
      (d) => graph.nodes[courses.findIndex((c) => (c.department || "Unknown") === d)].color,
    ),
    digits = [...at.x, ...at.y].map((v) => {
      const q = Math.round(v) + 4096;
      if (q < 0 || q >= 8281) throw Error("map format: coordinate out of range " + v);
      return q;
    });
  const lists = live.map((_, d) =>
    graph.edges.filter((e) => e.to === first + d).map((e) => e.from),
  );
  return {
    labels: courses.map((c) => c.code).join("\n"),
    dept: courses.map((c) => ch(depts.indexOf(c.department || "Unknown"))).join(""),
    pal: [...deptColor, ...graph.nodes.slice(first).map((q) => q.color)].map(hex).join(""),
    pos: digits.map((q) => ch((q / 91) | 0)).join("") + digits.map((q) => ch(q % 91)).join(""),
    degrees: graph.nodes
      .slice(first, n)
      .map((q) => q.label)
      .join("\n"),
    deg: lists
      .map((l) => {
        let last = -1,
          s = "";
        for (const i of l.toSorted((a, b) => a - b)) {
          let g = i - last;
          for (; g > 90; g -= 90) s += ch(0);
          s += ch(g);
          last = i;
        }
        return s;
      })
      .join(" "),
    fit: at.box.map((v) => Math.round(v)),
  };
}
