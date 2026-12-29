// Canvas 2D renderer: the first frame everywhere, and every frame where WebGL2 has no hardware behind it. Same drawing calls as vis-network, minus the repeated work:
// shadows come from a small sprite cache, cut where the shadow falls below half a colour step (blurring 1,217 shapes per frame
// is what makes the original slow in software). While a pan hides the edges, whole-pixel steps move the last frame and draw only
// the strips it uncovers; letting go repaints everything.
import { FACE, fontSize, labelAlpha, type Renderer, type Scene, type View } from "./types";
const css = (c: number, a = 1) => `rgba(${c >> 16},${(c >> 8) & 255},${c & 255},${a})`,
  SHADOW = [
    [10, 0.3, 3],
    [15, 0.4, 5],
    [12, 0.4, 4],
  ];
const path = (c: CanvasRenderingContext2D, k: number, X: number, Y: number, R: number) => {
  c.beginPath();
  if (k < 2) c.arc(X, Y, R, 0, 7);
  else {
    c.moveTo(X, Y + R);
    c.lineTo(X + R, Y);
    c.lineTo(X, Y - R);
    c.lineTo(X - R, Y);
  }
  c.closePath();
};
export function create2D(canvas: HTMLCanvasElement, s: Scene): Renderer {
  const ctx = canvas.getContext("2d")!,
    { n, m, x, y, r, kind } = s,
    fill = Array.from(s.rgb, (c) => css(c)),
    highlight = Array.from(s.rgb, (c) => css(c, 0.8)),
    sprites = new Map<number, HTMLCanvasElement>();
  let area = 0;
  const shadow = (k: number, R: number) => {
    const q = Math.round(R * 4),
      key = q * 4 + k;
    let c = sprites.get(key);
    if (!c) {
      if (area > 16e6) {
        for (const sprite of sprites.values()) sprite.width = 0;
        sprites.clear();
        area = 0;
      }
      const [blur, a, dy] = SHADOW[k],
        z = blur / 2,
        h = Math.ceil(
          q / 4 +
            dy +
            1 +
            z * Math.sqrt(2 * Math.log(Math.max(2, 510 * a * Math.min(1, (q * q) / 32 / z / z)))),
        );
      c = document.createElement("canvas");
      c.width = c.height = 2 * h;
      area += 4 * h * h;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.shadowColor = `rgba(0,0,0,${a})`;
      g.shadowBlur = blur;
      g.shadowOffsetX = 4 * h;
      g.shadowOffsetY = dy;
      path(g, k, -3 * h, h, q / 4);
      g.fill();
      sprites.set(key, c);
    }
    return c;
  };
  let last = "",
    lx = 0,
    ly = 0,
    stale = 0,
    again: (() => void) | undefined;
  canvas.addEventListener("contextrestored", () => {
    last = "";
    again?.();
  });
  return {
    nodes() {
      stale++;
    },
    edges() {
      stale++;
    },
    draw(v: View, hideEdges) {
      const S = v.k * v.dpr,
        X = v.x * v.dpr,
        Y = v.y * v.dpr,
        W = canvas.width,
        H = canvas.height,
        key = [S, W, H, hideEdges, v.dark, stale].join(),
        dx = Math.round(X - lx),
        dy = Math.round(Y - ly),
        moved =
          hideEdges &&
          key === last &&
          Math.abs(X - lx - dx) < 1e-6 &&
          Math.abs(Y - ly - dy) < 1e-6 &&
          Math.abs(dx) < W &&
          Math.abs(dy) < H;
      again = () => this.draw(v, hideEdges, false);
      last = key;
      lx = X;
      ly = Y;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (!moved) {
        paint(v, hideEdges, 0, 0, W, H);
        return;
      }
      if (!dx && !dy) return;
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(canvas, dx, dy);
      ctx.globalCompositeOperation = "source-over";
      if (dx) paint(v, hideEdges, dx > 0 ? 0 : W + dx, 0, Math.abs(dx), H);
      if (dy) paint(v, hideEdges, 0, dy > 0 ? 0 : H + dy, W, Math.abs(dy));
    },
  };
  function paint(
    v: View,
    hideEdges: boolean,
    l: number,
    topEdge: number,
    w: number,
    height: number,
  ) {
    const S = v.k * v.dpr,
      X = v.x * v.dpr,
      Y = v.y * v.dpr;
    ctx.save();
    ctx.beginPath();
    ctx.rect(l, topEdge, w, height);
    ctx.clip();
    ctx.clearRect(l, topEdge, w, height);
    if (!hideEdges) {
      ctx.setTransform(S, 0, 0, S, X, Y);
      const thin = Math.max(1, 0.3 / v.k),
        wide = Math.max(2.5, 0.9 / v.k);
      ctx.lineWidth = thin;
      let previous = "";
      for (let i = 0; i < m; i++) {
        const a = s.from[i],
          b = s.to[i],
          ax = x[a],
          ay = y[a],
          bx = x[b],
          by = y[b],
          dx = Math.abs(ax - bx),
          dy = Math.abs(ay - by),
          half = 0.5 * Math.max(dx, dy),
          h = s.hot[i],
          c = h ? highlight[b] : fill[b];
        if (c !== previous) {
          ctx.strokeStyle = previous = c;
          ctx.lineWidth = h ? wide : thin;
        }
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(
          ax + (ax > bx ? -1 : 1) * Math.min(half, dx),
          ay + (ay >= by ? -1 : 1) * Math.min(half, dy),
          bx,
          by,
        );
        ctx.stroke();
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    const order: number[] = [],
      seen: number[] = [],
      top: number[][] = [[], [], []];
    for (let i = 0; i < n; i++) {
      const t = s.state[i];
      (t & 2 ? top[2] : t ? top[1] : order).push(i);
    }
    order.push(...top[1], ...top[2]);
    for (const i of order) {
      const k = kind[i],
        R = r[i] * S,
        px = x[i] * S + X,
        py = y[i] * S + Y,
        f = s.state[i],
        g = R + 30 + 40 * S;
      if (px + g < l || py + g < topEdge || px - g > l + w || py - g > topEdge + height) continue;
      seen.push(i);
      const c = shadow(k, R);
      ctx.drawImage(c, px - c.width / 2, py - c.height / 2);
      path(ctx, k, px, py, R);
      ctx.fillStyle = fill[i];
      ctx.fill();
      const b = Math.min(2 * R, (k ? (f & 1 ? 4 : 2) : f & 1 ? 2 : 0) * v.dpr);
      if (b) {
        ctx.lineWidth = b;
        ctx.strokeStyle = f ? "#fff" : k < 2 ? "rgba(255,255,255,.3)" : "rgba(255,255,255,.5)";
        ctx.stroke();
      }
    }
    ctx.textBaseline = "hanging";
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.strokeStyle = v.dark ? "rgba(0,0,0,.5)" : "rgba(255,255,255,.8)";
    ctx.setTransform(S, 0, 0, S, X, Y);
    ctx.lineWidth = 2;
    for (const i of seen) {
      const f = fontSize(kind[i]),
        a = labelAlpha(f, v.k);
      if (a < 0) continue;
      const labelY = y[i] + r[i] + f / 2 + 4;
      ctx.font = (s.state[i] ? "bold " : "") + f + FACE;
      if (!kind[i]) ctx.strokeText(s.label[i], x[i], labelY);
      ctx.fillStyle = v.dark ? `rgba(255,255,255,${a})` : `rgba(15,15,15,${a})`;
      ctx.fillText(s.label[i], x[i], labelY);
    }
    ctx.restore();
  }
}
