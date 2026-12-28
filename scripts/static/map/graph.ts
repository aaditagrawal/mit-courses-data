// Nodes and edges exactly as NetworkGraph.tsx builds them (same order, ids, colours, sizes, tooltips).
import type { MapData } from "@/lib/graph";
export interface GNode {
  label: string;
  title: string;
  color: string;
  size: number;
  kind: 0 | 1 | 2;
  code?: string;
}
export interface GEdge {
  from: number;
  to: number;
  color: string;
  opacity: number;
}
export interface Graph {
  nodes: GNode[];
  edges: GEdge[];
  courses: number;
}
export function stableUnit(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1024) / 1024;
}
/** kind: 0 course, 1 prefix hub, 2 degree. */
export function buildGraph({ courses, degrees }: MapData): Graph {
  const depts = [...new Set(courses.map((c) => c.department || "Unknown"))],
    colors = new Map(depts.map((d, i) => [d, `hsl(${(i * 360) / depts.length}, 70%, 55%)`]));
  const nodes: GNode[] = courses.map((c) => {
      const d = c.department || "Unknown";
      return {
        label: c.code,
        title: `${c.title}\n${d}`,
        color: colors.get(d)!,
        size: 15 + stableUnit(c.code) * 10,
        kind: 0 as const,
        code: c.code,
      };
    }),
    edges: GEdge[] = [];
  const groups = new Map<string, { at: number[]; department: string }>();
  courses.forEach((c, i) => {
    const p = c.code.split(/\s+/)[0],
      g = groups.get(p);
    if (g) g.at.push(i);
    else groups.set(p, { at: [i], department: c.department || "Unknown" });
  });
  for (const [prefix, g] of groups) {
    const color = colors.get(g.department)!,
      id = nodes.length;
    nodes.push({
      label: prefix,
      title: `${prefix} courses (${g.at.length})`,
      color,
      size: 25 + Math.min(g.at.length, 20),
      kind: 1,
    });
    for (const i of g.at) edges.push({ from: i, to: id, color, opacity: 0.25 });
  }
  const index = new Map(courses.map((c, i) => [c.code, i]));
  degrees.forEach((d, k) => {
    const color = `hsl(${(k * 360) / degrees.length}, 60%, 45%)`,
      at = d.courses.map((c) => index.get(c)).filter((i) => i !== undefined),
      id = nodes.length;
    if (!at.length) return;
    nodes.push({
      label: d.slug.replace("btech-", "").toUpperCase(),
      title: `${d.title}\n${at.length} courses`,
      color,
      size: 20 + Math.min(at.length / 2, 15),
      kind: 2,
    });
    for (const i of at) edges.push({ from: i, to: id, color, opacity: 0.15 });
  });
  return { nodes, edges, courses: courses.length };
}
