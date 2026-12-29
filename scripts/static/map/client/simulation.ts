import type { Scene } from "./types";

// The build already solved the global layout. Use each edge's vector in that
// layout as its rest vector, so picking up a hub moves its cluster without
// continuously rearranging the map. Distances are in map units, time in seconds.
const HZ = 120,
  TETHER = 90,
  SPRING = 165,
  DAMPING = 15,
  MAX_PULL = 900;

export function createSimulation({ n, m, x, y, r, from, to, kind }: Scene) {
  const homeX = x.slice(),
    homeY = y.slice(),
    vx = new Float64Array(n),
    vy = new Float64Array(n),
    fx = new Float64Array(n),
    fy = new Float64Array(n),
    dx = new Float64Array(n),
    dy = new Float64Array(n),
    pinned = new Uint8Array(n),
    degree = new Uint16Array(n),
    mass = new Float64Array(n);
  for (let e = 0; e < m; e++) {
    degree[from[e]]++;
    degree[to[e]]++;
  }
  // Treat the hand as a stronger attachment than a free link. A single
  // grabbed course still pulls a hub with a hundred incident edges.
  function weigh() {
    mass.set(degree);
    for (let e = 0; e < m; e++) {
      const i = from[e],
        j = to[e];
      if (pinned[j]) mass[i] += degree[i] / 4;
      if (pinned[i]) mass[j] += degree[j] / 4;
    }
  }
  weigh();

  // One cell spans the largest possible contact (2 × 45 + 10). Wrap the
  // bucket indices, not the distance test, to keep memory fixed at any zoom.
  const heads = new Int32Array(64 * 64),
    next = new Int32Array(n);
  function repel() {
    heads.fill(-1);
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(x[i] / 100),
        cy = Math.floor(y[i] / 100);
      for (let b = cy - 1; b <= cy + 1; b++) {
        for (let a = cx - 1; a <= cx + 1; a++) {
          for (let j = heads[(b & 63) * 64 + (a & 63)]; j >= 0; j = next[j]) {
            const u = x[i] - x[j],
              v = y[i] - y[j],
              gap = r[i] + r[j] + 10,
              d2 = u * u + v * v;
            if (d2 >= gap * gap) continue;
            const d = Math.sqrt(d2),
              push = 1100 * (gap - d);
            const px = d ? (u * push) / d : push,
              py = d ? (v * push) / d : 0;
            fx[i] += px;
            fy[i] += py;
            fx[j] -= px;
            fy[j] -= py;
          }
        }
      }
      const bucket = (cy & 63) * 64 + (cx & 63);
      next[i] = heads[bucket];
      heads[bucket] = i;
    }
  }

  function tick() {
    for (let i = 0; i < n; i++) {
      const u = x[i] - homeX[i],
        v = y[i] - homeY[i];
      // A long swipe at minimum zoom can move a node millions of units.
      // Bound what it transmits to its neighbors, never its pointer position.
      const length2 = u * u + v * v;
      const k = length2 > MAX_PULL ** 2 ? MAX_PULL / Math.sqrt(length2) : 1;
      dx[i] = u * k;
      dy[i] = v * k;
      fx[i] = -TETHER * u;
      fy[i] = -TETHER * v;
    }
    for (let e = 0; e < m; e++) {
      const i = from[e],
        j = to[e],
        u = dx[j] - dx[i],
        v = dy[j] - dy[i],
        a = (SPRING * (1 + (pinned[j] * degree[i]) / 4)) / mass[i],
        b = (SPRING * (1 + (pinned[i] * degree[j]) / 4)) / mass[j];
      fx[i] += u * a;
      fy[i] += v * a;
      fx[j] -= u * b;
      fy[j] -= v * b;
    }
    repel();
    let activity = 0;
    for (let i = 0; i < n; i++) {
      if (pinned[i]) continue;
      vx[i] += (fx[i] - DAMPING * vx[i]) / HZ;
      vy[i] += (fy[i] - DAMPING * vy[i]) / HZ;
      x[i] += vx[i] / HZ;
      y[i] += vy[i] / HZ;
      // Checking both velocity and force avoids sleeping at a turning point.
      activity = Math.max(
        activity,
        vx[i] ** 2 + vy[i] ** 2 + (fx[i] ** 2 + fy[i] ** 2) / (TETHER + SPRING),
      );
    }
    return activity;
  }

  let held: readonly { i: number }[] = [],
    lastX = 0,
    lastY = 0,
    lastTime = 0,
    throwX = 0,
    throwY = 0,
    budget = 0,
    fraction = 0;
  function reset() {
    x.set(homeX);
    y.set(homeY);
    vx.fill(0);
    vy.fill(0);
    pinned.fill(0);
    held = [];
    budget = fraction = 0;
    weigh();
  }
  return {
    start() {
      for (let i = 0; i < n; i++) {
        if (!kind[i]) continue;
        const speed = 1800 / Math.max(500, Math.hypot(homeX[i], homeY[i]));
        vx[i] = homeX[i] * speed;
        vy[i] = homeY[i] * speed;
      }
      budget = HZ;
    },
    hold(nodes: readonly { i: number }[], timeMs = -Infinity) {
      pinned.fill(0);
      held = nodes;
      for (const { i } of held) {
        pinned[i] = 1;
        vx[i] = vy[i] = 0;
      }
      weigh();
      lastX = lastY = throwX = throwY = 0;
      lastTime = timeMs;
      budget = HZ;
    },
    // The pointer handler writes x/y directly. Estimate the hand's velocity
    // from successive world-space offsets, independent of display frame rate.
    move(offsetX: number, offsetY: number, timeMs: number) {
      const u = offsetX - lastX,
        v = offsetY - lastY;
      const rate = Math.min(1000 / Math.max(8, timeMs - lastTime), 4000 / Math.hypot(u, v));
      throwX = u * rate;
      throwY = v * rate;
      lastX = offsetX;
      lastY = offsetY;
      lastTime = timeMs;
      budget = HZ;
    },
    release(timeMs: number, cancelled = false) {
      const coast = cancelled ? 0 : Math.max(0, 1 - Math.max(0, timeMs - lastTime) / 80);
      for (const { i } of held) {
        pinned[i] = 0;
        vx[i] = throwX * coast;
        vy[i] = throwY * coast;
      }
      held = [];
      weigh();
      budget = HZ * 1.5;
    },
    // Fixed substeps keep damping independent of refresh rate. Discard time
    // from suspended tabs instead of trying to catch up in a single frame.
    step(elapsedMs: number) {
      if (!budget) return false;
      fraction += (Math.min(50, Math.max(0, elapsedMs)) * HZ) / 1000;
      while (fraction >= 1) {
        fraction--;
        if (tick() < 1 || --budget === 0) {
          if (!held.length) reset();
          else budget = fraction = 0;
          return false;
        }
      }
      return true;
    },
    reset,
  };
}
