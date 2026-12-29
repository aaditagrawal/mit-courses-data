// The map page: view, pointer, keyboard and hover behaviour of NetworkGraph.tsx + vis-network, on our own renderer.
import { getCourseLink } from "@/lib/utils";
import { DATA, LATE } from "virtual:map";
import { create2D } from "./canvas2d";
import { decode } from "./decode";
import { createHits } from "./hit";
import type { createLate } from "./late";
import { createSimulation } from "./simulation";
import type { Renderer, View } from "./types";
const $ = (q: string) => document.querySelector<HTMLElement>(q)!,
  holder = $("#map"),
  frame = $("#view"),
  s = decode(DATA),
  hits = createHits(s),
  sim = createSimulation(s),
  reduced = matchMedia("(prefers-reduced-motion: reduce)"),
  { n, m, x, y, state, hot } = s;
let canvas = frame.querySelector("canvas")!,
  renderer: Renderer = create2D(canvas, s),
  late: Promise<ReturnType<typeof createLate>> | undefined,
  titles: ReturnType<typeof createLate> | undefined;
const isDark = () => document.documentElement.classList.contains("dark");
const v: View = { k: 1, x: 0, y: 0, w: 0, h: 0, dpr: 1, dark: isDark() };
let queued = false,
  zooming = 0,
  lastStep: number | undefined;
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
  const navigating = !drag.nodes && (!!zooming || (drag.on && !drag.box));
  renderer.draw(v, navigating, navigating || lastStep !== undefined);
};
function moved() {
  hits.moved();
  renderer.nodes();
}
const request = () => {
  if (!queued) {
    queued = true;
    requestAnimationFrame((now) => {
      queued = false;
      if (lastStep !== undefined) {
        const active = sim.step(now - lastStep);
        lastStep = active ? now : undefined;
        moved();
        if (active) request();
      }
      draw();
    });
  }
};
function wake() {
  lastStep ??= performance.now();
  request();
}

// --- view ---------------------------------------------------------------------------------------------------------
const [left, top, right, bottom] = DATA.fit;
const fitScale = (w: number, h: number) =>
  Math.min(1, w / ((right - left) * 1.1), h / ((bottom - top) * 1.1));
function center(w: number, h: number) {
  v.k = fitScale(w, h);
  v.x = w / 2 - ((left + right) / 2) * v.k;
  v.y = h / 2 - ((top + bottom) / 2) * v.k;
}
function zoom(k: number, px: number, py: number) {
  hideTip();
  k = Math.max(fitScale(v.w, v.h) * 0.4, Math.min(10, k));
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
  if (!w || !h || (canvas.width === W && canvas.height === H && w === v.w && h === v.h)) return;
  if (v.w) {
    hideTip();
    const f = fitScale(w, h) / fitScale(v.w, v.h);
    v.x = w / 2 - (v.w / 2 - v.x) * f;
    v.y = h / 2 - (v.h / 2 - v.y) * f;
    v.k *= f;
  } else center(w, h);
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
    edge = node < 0 && lastStep === undefined ? hits.edge(X(px), Y(py)) : -1;
  if (node === hoverNode && edge === hoverEdge) return;
  if (!drag.on) holder.style.cursor = node >= 0 ? "pointer" : "grab";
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
function click(i: number, px: number, py: number) {
  const e = i < 0 ? hits.edge(X(px), Y(py)) : -1;
  clear();
  if (i >= 0) choose(i);
  else if (e >= 0) chosen[e] = 1;
  marks();
  if (i >= 0 && !s.kind[i]) location.assign(getCourseLink(s.label[i]));
}
let tip: HTMLElement | undefined,
  tipNode = -1,
  timer = 0;
function hideTip() {
  clearTimeout(timer);
  hoverKept++;
  if (tip) tip.style.visibility = "hidden";
  tipNode = -1;
}
const place = (px: number, py: number) => {
  const t = tip!,
    w = t.offsetWidth,
    h = t.offsetHeight,
    W = frame.clientWidth,
    H = frame.clientHeight,
    tx = Math.trunc(px + 10),
    ty = Math.trunc(py > h + 20 ? py - h - 14 : py + 14);
  t.style.left = Math.max(5, Math.min(tx, W - w - 5)) + "px";
  t.style.top = Math.max(5, Math.min(ty, H - h - 5)) + "px";
  t.style.visibility = "visible";
};
async function showTip(px: number, py: number, i = nodeAt(px, py)) {
  timer = 0;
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
  if (down.size) return;
  if (tipNode >= 0) {
    if (nodeAt(px, py) !== tipNode) hideTip();
    else place(px, py);
  }
  if (tipNode < 0) {
    clearTimeout(timer);
    hoverKept++;
    timer = window.setTimeout(showTip, 100, px, py);
  }
  hover(px, py);
}

// --- pointers -----------------------------------------------------------------------------------------------------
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
type Point = [number, number];
const down = new Map<number, Point>(),
  drag: Drag = { on: false, sx: 0, sy: 0, vx: 0, vy: 0, x: 0, y: 0 };
let pinch: ReturnType<typeof spread> | undefined,
  spent = false,
  press = 0,
  since = 0,
  pressedNode = -1;
const local = (e: MouseEvent): Point => {
  const b = frame.getBoundingClientRect();
  return [e.clientX - b.left, e.clientY - b.top];
};
function spread() {
  const [a, b] = [...down.values()];
  return {
    d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1,
    x: (a[0] + b[0]) / 2,
    y: (a[1] + b[1]) / 2,
  };
}
function start(e: PointerEvent) {
  if (e.button) return;
  const p = local(e);
  // Capture on the frame. Its canvas may be replaced when WebGL becomes ready.
  frame.setPointerCapture(e.pointerId);
  frame.focus({ preventScroll: true });
  down.set(e.pointerId, p);
  hideTip();
  clearTimeout(press);
  if (down.size > 1) {
    if (drag.on) end(p, e.timeStamp, true);
    spent = true;
    pinch = spread();
    return;
  }
  spent = false;
  [drag.sx, drag.sy] = p;
  since = e.timeStamp;
  // Pick once at press time, even if the graph is still settling.
  pressedNode = nodeAt(...p);
  if (e.pointerType === "touch" && pressedNode < 0)
    pressedNode = hits.nearest(X(p[0]), Y(p[1]), 8 / v.k);
  if (pressedNode >= 0) press = window.setTimeout(showTip, 350, ...p, pressedNode);
}
function shift(e: PointerEvent) {
  if (!down.has(e.pointerId)) return;
  const p = local(e);
  down.set(e.pointerId, p);
  if (pinch && down.size === 2) {
    const q = spread();
    zoom((v.k * q.d) / pinch.d, pinch.x, pinch.y);
    v.x += q.x - pinch.x;
    v.y += q.y - pinch.y;
    pinch = q;
    return;
  }
  if (!drag.on) {
    if (spent || Math.hypot(p[0] - drag.sx, p[1] - drag.sy) <= 5) return;
    begin(e.shiftKey);
  }
  if (drag.box) {
    const [a, b] = [drag.sx, drag.sy];
    drag.box.style.cssText = `left:${Math.min(a, p[0])}px;top:${Math.min(b, p[1])}px;width:${Math.abs(a - p[0])}px;height:${Math.abs(b - p[1])}px`;
  } else if (drag.nodes) {
    const dx = (p[0] - drag.sx) / v.k,
      dy = (p[1] - drag.sy) / v.k;
    for (const d of drag.nodes) {
      x[d.i] = d.x + dx;
      y[d.i] = d.y + dy;
    }
    moved();
    if (!reduced.matches) {
      sim.move(dx, dy, e.timeStamp);
      wake();
    } else request();
  } else {
    drag.vx = p[0] - drag.sx;
    drag.vy = p[1] - drag.sy;
    v.x = drag.x + drag.vx;
    v.y = drag.y + drag.vy;
    request();
  }
}
function begin(box: boolean) {
  clearTimeout(press);
  hideTip();
  drag.on = true;
  drag.x = v.x;
  drag.y = v.y;
  drag.vx = drag.vy = 0;
  if (box) {
    drag.box = document.createElement("div");
    drag.box.className = "box";
    frame.append(drag.box);
    return;
  }
  if (pressedNode >= 0) {
    if (!selected[pressedNode]) {
      clear();
      choose(pressedNode);
      marks();
    }
    drag.nodes = [];
    selected.forEach((on, j) => {
      if (on) drag.nodes!.push({ i: j, x: x[j], y: y[j] });
    });
    if (!reduced.matches) sim.hold(drag.nodes, since);
  }
  holder.style.cursor = "grabbing";
}
function end(p: Point, time: number, cancelled = false) {
  if (drag.box) {
    if (!cancelled) {
      const a = X(Math.min(p[0], drag.sx)),
        b = X(Math.max(p[0], drag.sx)),
        c = Y(Math.min(p[1], drag.sy)),
        d = Y(Math.max(p[1], drag.sy));
      for (let i = 0; i < n; i++) if (x[i] >= a && x[i] <= b && y[i] >= c && y[i] <= d) choose(i);
      marks();
    }
    drag.box.remove();
  }
  const settling = drag.nodes && !reduced.matches;
  if (settling) {
    sim.release(time, cancelled);
    wake();
  }
  drag.on = false;
  drag.box = undefined;
  drag.nodes = undefined;
  // The released node is leaving the pointer. Don't keep showing its
  // hover state until the next mouse motion.
  if (settling) leave();
  else holder.style.cursor = nodeAt(...p) >= 0 ? "pointer" : "grab";
  request();
}
function stop(e: PointerEvent) {
  if (!down.delete(e.pointerId)) return;
  const p = local(e),
    cancelled = e.type !== "pointerup";
  clearTimeout(press);
  if (cancelled) hideTip();
  if (pinch) {
    pinch = down.size >= 2 ? spread() : undefined;
    return;
  }
  if (drag.on) end(p, e.timeStamp, cancelled);
  else if (
    !spent &&
    !cancelled &&
    e.timeStamp - since < 350 &&
    Math.hypot(p[0] - drag.sx, p[1] - drag.sy) <= 5
  )
    click(pressedNode, ...p);
}
function leave() {
  hideTip();
  if (!drag.on) holder.style.cursor = "grab";
  if (hoverEdge >= 0 || hoverNode >= 0) {
    hoverEdge = hoverNode = -1;
    marks();
  }
}
function cancel() {
  clearTimeout(press);
  if (drag.on) end([drag.sx, drag.sy], performance.now(), true);
  down.clear();
  pinch = undefined;
  leave();
}
function reset() {
  cancel();
  clearTimeout(zooming);
  zooming = 0;
  lastStep = undefined;
  sim.reset();
  moved();
  clear();
  center(v.w, v.h);
  marks();
}
frame.addEventListener("pointerdown", start);
frame.addEventListener("pointermove", (e) => {
  if (down.size) shift(e);
  else if (e.pointerType !== "touch") move(...local(e));
});
frame.addEventListener("pointerup", stop);
frame.addEventListener("pointercancel", stop);
frame.addEventListener("lostpointercapture", stop);
frame.addEventListener("pointerleave", (e) => {
  if (e.pointerType !== "touch") leave();
});
addEventListener("blur", cancel);
reduced.addEventListener("change", () => {
  cancel();
  lastStep = undefined;
  sim.reset();
  moved();
  request();
});
frame.addEventListener(
  "wheel",
  (e) => {
    if (e.deltaY) zoom(v.k * (e.deltaY < 0 ? 1.1 : 0.9), ...local(e));
    e.preventDefault();
  },
  { passive: false },
);
const scale = (factor: number) => zoom(v.k * factor, v.w / 2, v.h / 2);
$("#graph-in").addEventListener("click", () => scale(1.5));
$("#graph-out").addEventListener("click", () => scale(1 / 1.5));
$("#graph-fit").addEventListener("click", reset);
frame.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "ArrowUp") v.y += 10;
  else if (e.key === "ArrowDown") v.y -= 10;
  else if (e.key === "ArrowLeft") v.x += 10;
  else if (e.key === "ArrowRight") v.x -= 10;
  else if (["+", "=", "]", "PageUp"].includes(e.key)) scale(1.1);
  else if (["-", "[", "PageDown"].includes(e.key)) scale(1 / 1.1);
  else if (e.key === "Home") reset();
  else if (e.key === "Escape") cancel();
  else return;
  e.preventDefault();
  hideTip();
  request();
});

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
new MutationObserver(() => {
  v.dark = isDark();
  request();
}).observe(document.documentElement, { attributeFilter: ["class"] });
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
      if (!reduced.matches && !down.size && !zooming && !since) {
        sim.start();
        wake();
      }
      (self.requestIdleCallback ?? setTimeout)(() => void upgrade());
    },
    { once: true },
  );
  c.port1.start();
  c.port2.postMessage(0);
});
