// Fetched after the first frame: the WebGL renderer, tooltip text and the force simulation that answers a node drag.
import { DEPARTMENTS, DEPT, DEGREES, TITLES } from "virtual:late";
import { createPhysics } from "../physics";
import { createGL } from "./gl";
import type { Scene } from "./types";
const lines = (t: string) => t.split("\n").map((q) => q.replaceAll("\r", "\n"));
export function createLate(s: Scene) {
  const titles = lines(TITLES),
    departments = lines(DEPARTMENTS),
    degrees = lines(DEGREES),
    first = s.n - degrees.length;
  return {
    title(i: number) {
      if (i < titles.length) {
        const c = DEPT.charCodeAt(i);
        return titles[i] + "\n" + departments[c - (c > 92 ? 36 : 35)];
      }
      let count = 0;
      for (let e = 0; e < s.m; e++) if (s.to[e] === i) count++;
      return s.kind[i] < 2
        ? `${s.label[i]} courses (${count})`
        : `${degrees[i - first]}\n${count} courses`;
    },
    webgl: (c: HTMLCanvasElement) => createGL(c, s),
    physics: () => createPhysics(s.n, s.x, s.y, s.r, s.from, s.to),
  };
}
