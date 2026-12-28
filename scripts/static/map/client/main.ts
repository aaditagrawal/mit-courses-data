// The map page: view, pointer, keyboard and hover behaviour of NetworkGraph.tsx + vis-network, on our own renderer.
import { getCourseLink } from "@/lib/utils";
import { DATA, LATE } from "virtual:map";
import { create2D } from "./canvas2d";
import { decode } from "./decode";
import { createHits } from "./hit";
import type { createLate } from "./late";
import type { Renderer, View } from "./types";
const $ = (q: string) => document.querySelector<HTMLElement>(q)!,
  holder = $("#map"),
  frame = $("#view"),
  s = decode(DATA),
  hits = createHits(s),
  { n, m, x, y, state, hot } = s;
let canvas = frame.querySelector("canvas")!,
  renderer: Renderer = create2D(canvas, s),
  late: Promise<ReturnType<typeof createLate>> | undefined,
  titles: ReturnType<typeof createLate> | undefined;
const v: View = { k: 1, x: 0, y: 0, w: 0, h: 0, dpr: 1 };
let queued = false,
  zooming = 0,
  dragging = false,
  sim: ReturnType<ReturnType<typeof createLate>["physics"]> | undefined,
  live = false,
  calm = 0;
const selected = new Uint8Array(n),
  chosen = new Uint8Array(m);
let hoverNode = -1,
  hoverEdge = -1,
  hoverKept = -1,
  tries = 0;

// --- frames -------------------------------------------------------------------------------------------------------
// The first frame is Canvas 2D: it needs no graphics context set-up and no shader compiler. WebGL is prepared after that
// frame and takes over at the next redraw, so the swap itself is never seen. Without hardware WebGL, Canvas 2D stays.
let next: { canvas: HTMLCanvasElement; renderer: Renderer } | undefined;
const fit = (c: HTMLCanvasElement) => {
  c.width = Math.round(v.w * v.dpr);
  c.height = Math.round(v.h * v.dpr);
};
const swap = (c: HTMLCanvasElement, r: Renderer) => {
  fit(c);
  canvas.replaceWith(c);
  canvas = c;
  renderer = r;
};
const draw = () => {
  if (next) {
    swap(next.canvas, next.renderer);
    next = undefined;
  }
  renderer.draw(v, dragging || !!zooming, !!zooming || dragging || live);
};
const request = () => {
  if (!queued) {
    queued = true;
    requestAnimationFrame(tick);
  }
};
const keys = new Set<string>();
function tick() {
  queued = false;
  for (const k of keys) {
    if (k === "u") v.y += 10;
    else if (k === "d") v.y -= 10;
    else if (k === "l") v.x += 10;
    else if (k === "r") v.x -= 10;
    else zoom(v.k * (k === "+" ? 1.02 : 1 / 1.02), v.w / 2, v.h / 2);
  }
  if (live) step();
  if (keys.size || live) request();
  draw();
}
// The original keeps simulating for ever and never comes to rest. Here it runs while a node is held, then for
// SETTLE more ticks, the last FADE of them at falling speed.
const SETTLE = 600,
  FADE = 120;
let double = false;
function step() {
  const once = () => {
      if (!calm) return;
      const f = drag.nodes?.length ? 1 : Math.min(1, --calm / FADE);
      if (sim!.tick(f) < 0.1) calm = 0;
    },
    t = performance.now();
  once();
  if (double || performance.now() - t < 6.67) {
    double = true;
    once();
  }
  hits.moved();
  renderer.nodes();
  if (!calm) {
    live = false;
    request();
  }
}
async function simulate() {
  calm = SETTLE + FADE;
  const l = sim ? undefined : await more().catch(() => undefined),
    q = (sim ??= l?.physics());
  if (!q) return;
  q.fixed.fill(0);
  for (const d of drag.nodes ?? []) q.fixed[d.i] = 1;
  if (!live) {
    live = true;
    double = false;
    q.vx.fill(0);
    q.vy.fill(0);
  }
  request();
}

// --- view ---------------------------------------------------------------------------------------------------------
function zoom(k: number, px: number, py: number) {
  const f = k / v.k,
    cx = X(drag.sx),
    cy = Y(drag.sy); // the held point stays the same place on the map
  v.x = (1 - f) * px + v.x * f;
  v.y = (1 - f) * py + v.y * f;
  v.k = k;
  clearTimeout(zooming);
  zooming = window.setTimeout(() => {
    zooming = 0;
    request();
  }, 250);
  if (drag.on) {
    drag.x = v.x - drag.vx;
    drag.y = v.y - drag.vy;
    if (drag.nodes || drag.box) {
      drag.sx = cx * k + v.x;
      drag.sy = cy * k + v.y;
    }
  }
  request();
}
function resize() {
  const dpr = devicePixelRatio || 1,
    w = frame.clientWidth,
    h = frame.clientHeight,
    W = Math.round(w * dpr),
    H = Math.round(h * dpr);
  if (!w || !h || (canvas.width === W && canvas.height === H && v.w)) return;
  if (v.w) {
    const a = w / v.w,
      b = h / v.h,
      f = a !== 1 && b !== 1 ? (a + b) / 2 : a !== 1 ? a : b;
    v.x = w / 2 - (v.w / 2 - v.x) * f;
    v.y = h / 2 - (v.h / 2 - v.y) * f;
    v.k *= f;
  } // Canvas._setCameraState
  else {
    const [a, b, c, d] = DATA.fit;
    v.k = Math.min(1, w / ((c - a) * 1.1), h / ((d - b) * 1.1));
    v.x = w / 2 - ((a + c) / 2) * v.k;
    v.y = h / 2 - ((b + d) / 2) * v.k;
  }
  v.w = w;
  v.h = h;
  v.dpr = dpr;
  fit(canvas);
  draw();
}

// --- hover, selection, tooltip ------------------------------------------------------------------------------------
const X = (px: number) => (px - v.x) / v.k,
  Y = (py: number) => (py - v.y) / v.k,
  nodeAt = (px: number, py: number) => hits.node(X(px), Y(py));
function marks() {
  for (let i = 0; i < n; i++) state[i] = selected[i] | (i === hoverNode ? 2 : 0);
  for (let e = 0; e < m; e++)
    hot[e] =
      chosen[e] ||
      e === hoverEdge ||
      (hoverNode >= 0 && (s.from[e] === hoverNode || s.to[e] === hoverNode))
        ? 255
        : 0;
  renderer.nodes();
  renderer.edges();
  request();
}
function hover(px: number, py: number) {
  const node = nodeAt(px, py),
    edge = node < 0 ? hits.edge(X(px), Y(py), live) : -1;
  if (node === hoverNode && edge === hoverEdge) return;
  if (hoverNode >= 0 && node !== hoverNode) holder.style.cursor = "grab";
  if (node >= 0 && node !== hoverNode) holder.style.cursor = "pointer";
  hoverNode = node;
  hoverEdge = edge;
  marks();
}
const choose = (i: number) => {
    selected[i] = 1;
    for (let e = 0; e < m; e++) if (s.from[e] === i || s.to[e] === i) chosen[e] = 1;
  },
  clear = () => {
    selected.fill(0);
    chosen.fill(0);
  };
function click(px: number, py: number) {
  const i = nodeAt(px, py),
    e = i < 0 ? hits.edge(X(px), Y(py), live) : -1;
  clear();
  if (i >= 0) choose(i);
  else if (e >= 0) chosen[e] = 1;
  marks();
  if (i >= 0 && !s.kind[i]) location.assign(getCourseLink(s.label[i]));
}
let tip: HTMLElement | undefined,
  tipNode = -1,
  timer = 0;
const place = (px: number, py: number) => {
  const t = tip!,
    w = t.offsetWidth - 2,
    h = t.offsetHeight - 2,
    W = frame.clientWidth,
    H = frame.clientHeight,
    left = Math.trunc(px + 3),
    top = Math.trunc(py - 5);
  t.style.left = Math.max(5, Math.min(left, W - w - 5)) + "px";
  t.style.top = Math.max(5, Math.min(top - h, H - h - 5)) + "px";
  t.style.visibility = "visible";
};
async function showTip(px: number, py: number) {
  timer = 0;
  const i = hits.node(X(px), Y(py), 0);
  if (i < 0) return;
  const at = ++hoverKept;
  const l = (titles ??= await more().catch(() => undefined));
  if (!l || at !== hoverKept) return;
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "vis-tooltip";
    frame.append(tip);
  }
  tipNode = i;
  tip.innerText = l.title(i);
  place(px, py);
}
function move(px: number, py: number) {
  if (tipNode >= 0) {
    const d = Math.abs(X(px) - x[tipNode]) < s.r[tipNode] + 1;
    if (!d || nodeAt(px, py) !== tipNode) {
      tipNode = -1;
      tip!.style.cssText = "left:0;top:0";
    } else place(px, py);
  }
  frame.focus({ preventScroll: true });
  if (tipNode < 0) {
    clearTimeout(timer);
    hoverKept++;
    if (!drag.on) timer = window.setTimeout(showTip, 100, px, py);
  }
  hover(px, py);
}

// --- pointers: thresholds and timings of hammer.js as vis-network sets it up ------------------------------------------
interface Held {
  i: number;
  x: number;
  y: number;
}
interface Drag {
  on: boolean;
  sx: number;
  sy: number;
  vx: number;
  vy: number;
  x: number;
  y: number;
  nodes?: Held[];
  box?: HTMLElement;
}
const down = new Map<number, [number, number]>(),
  drag: Drag = { on: false, sx: 0, sy: 0, vx: 0, vy: 0, x: 0, y: 0 };
let pinch: { d: number; k: number } | undefined,
  spent = false,
  press = 0,
  since = 0;
const local = (e: MouseEvent): [number, number] => {
  const b = frame.getBoundingClientRect();
  return [e.clientX - b.left, e.clientY - b.top];
};
const finger = (e: PointerEvent): [number, number] => {
  const b = frame.getBoundingClientRect();
  return [Math.round(e.clientX) - b.left, Math.round(e.clientY) - b.top];
}; // hammer.js rounds
const spread = () => {
  const [a, b] = [...down.values()];
  return {
    d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1,
    x: Math.round((a[0] + b[0]) / 2),
    y: Math.round((a[1] + b[1]) / 2),
  };
};
function start(e: PointerEvent) {
  if (e.pointerType !== "touch" && e.button) return;
  const p = finger(e);
  down.set(e.pointerId, p);
  clearTimeout(press);
  if (down.size === 2) {
    if (drag.on) end(p);
    spent = true;
    pinch = { d: spread().d, k: v.k };
    return;
  }
  if (down.size > 2) return;
  spent = false;
  [drag.sx, drag.sy] = p;
  since = e.timeStamp;
  press = window.setTimeout(() => {
    if (!drag.on && !spent) {
      since = -1e9;
      click(...p);
    }
  }, 251); // a drag may still follow, a second click may not
}
function shift(e: PointerEvent) {
  if (!down.has(e.pointerId)) return;
  const p = finger(e);
  down.set(e.pointerId, p);
  if (pinch && down.size === 2) {
    const q = spread();
    zoom(Math.max(1e-5, Math.min(10, (pinch.k * q.d) / pinch.d)), q.x, q.y);
    return;
  }
  if (!drag.on) {
    if (spent || Math.hypot(p[0] - drag.sx, p[1] - drag.sy) <= 5) return;
    begin(e.shiftKey, p);
  }
  if (drag.box) {
    const [a, b] = [drag.sx, drag.sy];
    drag.box.style.cssText = `left:${Math.min(a, p[0])}px;top:${Math.min(b, p[1])}px;width:${Math.abs(a - p[0])}px;height:${Math.abs(b - p[1])}px`;
  } else if (drag.nodes) {
    for (const d of drag.nodes) {
      x[d.i] = d.x + (p[0] - drag.sx) / v.k;
      y[d.i] = d.y + (p[1] - drag.sy) / v.k;
    }
    hits.moved();
    renderer.nodes();
    if (sim && !live) void simulate();
    request();
  } else {
    v.x = drag.x + p[0] - drag.sx;
    v.y = drag.y + p[1] - drag.sy;
    drag.vx = p[0] - drag.sx;
    drag.vy = p[1] - drag.sy;
    request();
  }
}
function begin(box: boolean, p: [number, number]) {
  clearTimeout(press);
  drag.on = true;
  drag.x = v.x;
  drag.y = v.y;
  drag.vx = drag.vy = 0;
  const i = nodeAt(drag.sx, drag.sy);
  if (box) {
    [drag.sx, drag.sy] = p;
    drag.box = document.createElement("div");
    drag.box.className = "box";
    frame.append(drag.box);
    return;
  }
  if (i >= 0) {
    if (!selected[i]) {
      clear();
      choose(i);
      marks();
    }
    drag.nodes = [];
    selected.forEach((on, j) => {
      if (on) drag.nodes!.push({ i: j, x: x[j], y: y[j] });
    });
    void simulate();
  }
  dragging = true;
  holder.style.cursor = "grabbing";
}
function end(p: [number, number]) {
  if (drag.box) {
    const a = X(Math.min(p[0], drag.sx)),
      b = X(Math.max(p[0], drag.sx)),
      c = Y(Math.min(p[1], drag.sy)),
      d = Y(Math.max(p[1], drag.sy));
    for (let i = 0; i < n; i++) if (x[i] >= a && x[i] <= b && y[i] >= c && y[i] <= d) choose(i);
    drag.box.remove();
    marks();
  }
  drag.on = dragging = false;
  drag.box = undefined;
  holder.style.cursor = "grab";
  if (drag.nodes) {
    drag.nodes = undefined;
    void simulate();
  }
  request();
}
function stop(e: PointerEvent) {
  if (!down.has(e.pointerId)) return;
  const p = finger(e);
  down.delete(e.pointerId);
  clearTimeout(press);
  if (pinch) {
    if (down.size < 2) pinch = undefined;
    return;
  }
  if (drag.on) end(p);
  else if (!spent && e.type === "pointerup" && e.timeStamp - since < 250) click(...p);
}
frame.addEventListener("pointerdown", start);
addEventListener("pointermove", shift);
addEventListener("pointerup", stop);
addEventListener("pointercancel", stop);
frame.addEventListener("mousemove", (e) => move(...local(e)));
frame.addEventListener(
  "wheel",
  (e) => {
    if (e.deltaY) zoom(Math.max(1e-5, Math.min(10, v.k * (e.deltaY < 0 ? 1.1 : 0.9))), ...local(e));
    e.preventDefault();
  },
  { passive: false },
);
const KEYS = new Map([
  [37, "l"],
  [38, "u"],
  [39, "r"],
  [40, "d"],
  [187, "+"],
  [107, "+"],
  [221, "+"],
  [33, "+"],
  [189, "-"],
  [109, "-"],
  [219, "-"],
  [34, "-"],
]);
frame.addEventListener("keydown", (e) => {
  const k = KEYS.get(e.keyCode);
  if (k) {
    e.preventDefault();
    if (!e.shiftKey) {
      keys.add(k);
      request();
    }
  }
});
frame.addEventListener("keyup", (e) => {
  const k = KEYS.get(e.keyCode);
  if (k) {
    e.preventDefault();
    keys.delete(k);
  }
});
frame.addEventListener("blur", () => keys.clear());

// --- start --------------------------------------------------------------------------------------------------------
const more = () =>
  (late ??= import(LATE + (tries ? "?" + tries : "")).then(
    (q) => q.createLate(s),
    (e) => {
      late = undefined;
      tries++;
      throw e;
    },
  )); // a failed module address is never fetched again
async function upgrade() {
  const l = await more().catch(() => undefined);
  if (!l) return;
  const c = document.createElement("canvas"),
    r = l.webgl(c);
  await document.fonts.load("12px Commit Mono").catch(() => {});
  if (!r) {
    renderer.nodes();
    request();
    return;
  }
  c.addEventListener("webglcontextlost", () => {
    const p = document.createElement("canvas");
    next = undefined;
    swap(p, create2D(p, s));
    request();
  });
  next = { canvas: c, renderer: r };
  if (v.k > 0.28) request();
}
resize();
new ResizeObserver(resize).observe(frame);
addEventListener("resize", resize);
requestAnimationFrame(() => {
  const c = new MessageChannel();
  c.port1.addEventListener(
    "message",
    () => {
      c.port1.close();
      c.port2.close();
      performance.mark("map-ready");
      (self.requestIdleCallback ?? setTimeout)(() => void upgrade());
    },
    { once: true },
  );
  c.port1.start();
  c.port2.postMessage(0);
});
