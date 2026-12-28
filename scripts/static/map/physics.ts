// vis-network's forceAtlas2Based step (PhysicsEngine, ForceAtlas2BasedRepulsionSolver, SpringSolver) on flat arrays.
// Same operations in the same order, so results match vis-network bit for bit.
// Options baked in from NetworkGraph.tsx: gravitational -50, central 0.01, spring 0.02 at 100 * 1.5 (static curves have no
// via node), damping 0.4, avoidOverlap 0.5, theta 0.5, timestep 0.5, max velocity 50, min velocity 0.1.
const clamp = (v: number) => (v > 50 ? 50 : v < -50 ? -50 : v);
export function createPhysics(
  n: number,
  x: Float64Array,
  y: Float64Array,
  size: ArrayLike<number>,
  from: ArrayLike<number>,
  to: ArrayLike<number>,
) {
  const vx = new Float64Array(n),
    vy = new Float64Array(n),
    fx = new Float64Array(n),
    fy = new Float64Array(n),
    deg = new Float64Array(n).fill(1),
    fixed = new Uint8Array(n),
    m = from.length;
  for (let i = 0; i < m; i++) {
    deg[from[i]]++;
    deg[to[i]]++;
  }
  // Quadtree cells. kid: first of four children (NW, NE, SW, SE). body: -2 empty, -1 split, else the node it holds.
  let cap = 0,
    kid!: Int32Array,
    body!: Int32Array,
    c!: Float64Array,
    used = 0;
  const grow = (k: number) => {
    const a = kid,
      b = body,
      d = c;
    cap = k;
    kid = new Int32Array(k);
    body = new Int32Array(k);
    c = new Float64Array(k * 5);
    if (a) {
      kid.set(a);
      body.set(b);
      c.set(d);
    }
  };
  grow(n * 8);
  const split = (p: number) => {
    // c: mass-centre x, y, mass, minX, minY; cell size is tracked by depth
    if (used + 4 > cap) grow(cap * 2);
    kid[p] = used;
    body[p] = -1;
    used += 4;
  };
  const place = (i: number, half: number) => {
    const X = x[i],
      Y = y[i];
    let p = 0;
    for (;;) {
      let o = p * 5;
      const mass = c[o + 2],
        inv = 1 / (mass + 1);
      c[o] = (c[o] * mass + X) * inv;
      c[o + 1] = (c[o + 1] * mass + Y) * inv;
      c[o + 2] = mass + 1;
      const q = kid[p] + (c[o + 3] + half > X ? 0 : 1) + (c[o + 4] + half > Y ? 0 : 2),
        b = body[q];
      if (b === -2) {
        body[q] = i;
        o = q * 5;
        c[o] = X;
        c[o + 1] = Y;
        c[o + 2] = 1;
        return;
      }
      half *= 0.5;
      if (b >= 0) {
        if (x[b] === X && y[b] === Y) {
          x[i] += Math.random();
          y[i] += Math.random();
          return;
        }
        split(q);
        open(q, half);
        o = q * 5;
        const h = kid[q] + (c[o + 3] + half > x[b] ? 0 : 1) + (c[o + 4] + half > y[b] ? 0 : 2),
          k = h * 5;
        c[o] = x[b];
        c[o + 1] = y[b];
        c[o + 2] = 1;
        body[h] = b;
        c[k] = x[b];
        c[k + 1] = y[b];
        c[k + 2] = 1;
      }
      p = q;
    }
  };
  const open = (p: number, half: number) => {
    const X = c[p * 5 + 3],
      Y = c[p * 5 + 4];
    for (let k = 0; k < 4; k++) {
      const q = kid[p] + k,
        o = q * 5;
      body[q] = -2;
      c[o] = c[o + 1] = c[o + 2] = 0;
      c[o + 3] = k & 1 ? X + half : X;
      c[o + 4] = k & 2 ? Y + half : Y;
    }
  };
  const stack = new Int32Array(4096),
    inv = new Float64Array(4096);
  const forces = () => {
    let ax = x[0],
      bx = ax,
      ay = y[0],
      by = ay;
    for (let i = 0; i < n; i++) {
      const X = x[i],
        Y = y[i],
        g = 0.01 * deg[i];
      if (X || Y) {
        fx[i] = -X * g;
        fy[i] = -Y * g;
      }
      if (X < ax) ax = X;
      if (X > bx) bx = X;
      if (Y < ay) ay = Y;
      if (Y > by) by = Y;
    }
    const diff = Math.abs(bx - ax) - Math.abs(by - ay);
    if (diff > 0) {
      ay -= 0.5 * diff;
      by += 0.5 * diff;
    } else {
      ax += 0.5 * diff;
      bx -= 0.5 * diff;
    }
    const root = Math.max(1e-5, Math.abs(bx - ax)),
      half = 0.5 * root;
    used = 1;
    c[0] = c[1] = c[2] = 0;
    c[3] = 0.5 * (ax + bx) - half;
    c[4] = 0.5 * (ay + by) - half;
    split(0);
    open(0, half);
    for (let i = 0; i < n; i++) place(i, half);
    const calc = 2 * (1 / root);
    for (let i = 0; i < n; i++) {
      const X = x[i],
        Y = y[i],
        r = size[i],
        near = 0.1 + 0.5 * r,
        d = deg[i];
      let sx = fx[i],
        sy = fy[i],
        top = 0;
      for (let k = 3; k >= 0; k--) {
        stack[top] = kid[0] + k;
        inv[top++] = calc;
      }
      while (top) {
        const q = stack[--top],
          b = body[q],
          s = inv[top];
        if (b === -2) continue;
        const o = q * 5;
        let dx = c[o] - X,
          dist = 0;
        const dy = c[o + 1] - Y;
        dist = Math.sqrt(dx * dx + dy * dy);
        if (dist * s <= 2) {
          if (b === -1) {
            const f = kid[q];
            for (let k = 3; k >= 0; k--) {
              stack[top] = f + k;
              inv[top++] = 2 * s;
            }
            continue;
          }
          if (b === i) continue;
        }
        if (dist === 0) dx = dist = 0.1 * Math.random();
        dist = Math.max(near, dist - r);
        const g = (-50 * c[o + 2] * d) / (dist * dist);
        sx += dx * g;
        sy += dy * g;
      }
      fx[i] = sx;
      fy[i] = sy;
    }
    for (let e = 0; e < m; e++) {
      const a = from[e],
        b = to[e],
        dx = x[a] - x[b],
        dy = y[a] - y[b],
        dist = Math.max(Math.sqrt(dx * dx + dy * dy), 0.01),
        s = (0.02 * (150 - dist)) / dist,
        X = dx * s,
        Y = dy * s;
      fx[a] += X;
      fy[a] += Y;
      fx[b] -= X;
      fy[b] -= Y;
    }
  };
  /** One vis-network physicsTick() after stabilisation; k below 1 shortens the step (not in vis-network). Returns the fastest node's velocity; below 0.1 vis-network stops. */
  const tick = (k = 1) => {
    forces();
    let max = 0;
    for (let i = 0; i < n; i++) {
      if (fixed[i]) {
        vx[i] = vy[i] = 0;
        continue;
      }
      const a = clamp(vx[i] + (fx[i] - 0.4 * vx[i]) * 0.5),
        b = clamp(vy[i] + (fy[i] - 0.4 * vy[i]) * 0.5);
      vx[i] = a;
      vy[i] = b;
      x[i] += a * 0.5 * k;
      y[i] += b * 0.5 * k;
      const v = a * a + b * b;
      if (v > max) max = v;
    }
    return Math.sqrt(max);
  };
  return { tick, fixed, vx, vy };
}
