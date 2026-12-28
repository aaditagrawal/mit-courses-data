// Substring search over the distinct normalised fields. Return courses first, then degrees in catalogue order.
// prepare(): joins the normalised fields once. Enough for an exact indexOf scan.
// builder(): path-compressed suffix trie over those fields, first 30 items stored per node.
const MAX = 30;
const norm = (s) => s.toLowerCase().replace(/\s+/g, "");

/** @returns state usable by hits() straight away */
export function prepare(data) {
  const items = [...data.courses, ...data.degrees],
    seen = new Map(),
    raw = [],
    owners = [],
    start = [1];
  // Fields in order of their first owner. Everything below relies on that to stop early.
  // Codes are unique as they are. Titles and departments repeat, so each distinct string is normalised once.
  for (let id = 0; id < items.length; id++) {
    const x = items[id];
    raw.push(x.code || x.slug);
    owners.push([id]);
    for (const s of [x.title, x.department]) {
      const own = seen.get(s);
      if (!own) {
        const o = [id];
        seen.set(s, o);
        raw.push(s);
        owners.push(o);
      } else if (own.length < MAX && own[own.length - 1] !== id) own.push(id);
    }
  }
  if (!raw.length) {
    raw.push("");
    owners.push([]);
  }
  // Between fields goes a control character that is not in the data, so no key can match across two of them.
  for (let code = 1; code < 32; code++) {
    const sep = String.fromCharCode(code),
      text = sep + norm(raw.join(sep)) + sep;
    start.length = 1;
    for (let p = 0; (p = text.indexOf(sep, p + 1)) > 0;) start.push(p + 1);
    if (start.length === raw.length + 1) return { items, text, sep, start, owners, trie: null };
  }
  throw Error("no free separator");
}

const top = new Uint32Array(MAX);
let have = 0;
// Keep the 30 smallest distinct ids, ascending. False: this field and all later ones start too high to matter.
function add(own) {
  if (have === MAX && own[0] > top[MAX - 1]) return false;
  for (let k = 0; k < own.length; k++) {
    const id = own[k];
    let j = have;
    while (j && top[j - 1] > id) j--;
    if (j && top[j - 1] === id) continue;
    if (j === MAX) break;
    if (have < MAX) have++;
    for (let z = have - 1; z > j; z--) top[z] = top[z - 1];
    top[j] = id;
  }
  return true;
}

function scan(S, q) {
  const key = norm(q),
    { text, start, owners, items } = S,
    out = [];
  have = 0;
  if (key && !key.includes(S.sep))
    for (let f = 0, p = text.indexOf(key); p >= 0; p = text.indexOf(key, start[f])) {
      while (start[f + 1] <= p) f++;
      if (!add(owners[f++])) break;
    }
  for (let k = 0; k < have; k++) out.push(items[top[k]]);
  return out;
}

/**
 * Builder for the trie: call the returned function until it returns true. One call handles one first character, so
 * no slice is long. hits() is exact at every point. (Plain functions, not a generator: V8 compiles their loops sooner.)
 * All numbers end up in one Int32Array D, all bytes in one Uint8Array B:
 *   D: lists of one character | first two characters -> ref | nodes [depth, position, children, list] | slots [ref, owner] | list per position
 *   B: ASCII -> symbol (0 not in the text, 255 white space) | the text as symbols
 * ref: 0 none, ~position for a suffix that occurs once, else index of a node in D. list: offset * 32 + length into pool.
 */
export function builder(S) {
  const { text, owners, items } = S,
    L = text.length,
    X = new Uint8Array(L),
    sym = new Map([[S.sep.charCodeAt(0), 0]]),
    group = new Int32Array(258);
  const read = () => {
    const seen = new Uint16Array(65536),
      gap = S.sep.charCodeAt(0);
    for (let i = 0; i < L; i++) {
      const c = text.charCodeAt(i);
      if (c !== gap && !seen[c]) sym.set(c, (seen[c] = sym.size));
      group[1 + (X[i] = seen[c])]++;
    }
  };
  read();
  const W = sym.size;
  if (W > 254) return () => true; // too many distinct characters for one byte: the scan stays
  const P = new Int32Array(L),
    Q = new Int32Array(L),
    N = new Int32Array(L * 4 + 4);
  let n = 0,
    nodes = 1,
    T = new Int32Array(1 << 15),
    O = new Int32Array(1 << 15),
    free = W;
  let table = new Int32Array(1 << 14),
    lists = 0;
  const pool = [],
    F = new Uint32Array(L),
    own = [],
    one = new Int32Array(W),
    two = new Int32Array(W * W),
    count = new Int32Array(W + 1),
    kids = [],
    ids = [];
  const find = () => {
    // open addressing: slot of the list equal to top[0..have), or of a free place
    let h = have;
    for (let k = 0; k < have; k++) h = Math.imul(h ^ top[k], 0x9e3779b1) ^ (h >>> 15);
    for (h ^= h >>> 16; ; h++) {
      const r = table[(h &= table.length - 1)],
        at = r >>> 5;
      if (!r) return h;
      if ((r & 31) === have) {
        let k = 0;
        while (k < have && ids[at + k] === top[k]) k++;
        if (k === have) return h;
      }
    }
  };
  const save = () => {
    const h = find();
    if (table[h]) return table[h];
    const r = (table[h] = pool.length * 32 + have);
    for (let k = 0; k < have; k++) {
      ids.push(top[k]);
      pool.push(items[top[k]]);
    }
    if (++lists * 2 > table.length) {
      const t = table;
      table = new Int32Array(t.length * 2);
      for (const row of t)
        if (row) {
          let slot = (have = row & 31);
          for (let k = 0; k < have; k++)
            slot = Math.imul(slot ^ ids[(row >>> 5) + k], 0x9e3779b1) ^ (slot >>> 15);
          for (slot ^= slot >>> 16; table[(slot &= table.length - 1)]; slot++);
          table[slot] = row;
        }
    }
    return r;
  };
  const list = (lo, hi) => {
    have = 0;
    for (let k = lo, last = -1; k < hi; k++) {
      const f = F[P[k]];
      if (f !== last && !add(owners[(last = f)])) break;
    }
    return save();
  };
  // All suffixes grouped by first character, in field order within a group.
  const suffixes = () => {
    group[1] = 0;
    for (let k = 1; k <= W; k++) group[k] += group[k - 1];
    n = group[W];
    for (let p = 1, f = 0; p < L; p++) {
      F[p] = f;
      if (X[p]) P[group[X[p]]++] = p;
      else f++;
    }
  };
  const single = () => {
    for (const o of owners) {
      have = 0;
      add(o);
      own.push(save());
    }
  };
  // Stable, so every bucket stays in field order.
  const split = (lo, hi, d) => {
    if (hi - lo < 24) {
      for (let i = lo + 1; i < hi; i++) {
        const p = P[i],
          s = X[p + d];
        let j = i;
        while (j > lo && X[P[j - 1] + d] > s) {
          P[j] = P[j - 1];
          j--;
        }
        P[j] = p;
      }
      return;
    }
    count.fill(0);
    for (let i = lo; i < hi; i++) count[X[P[i] + d] + 1]++;
    for (let s = 1; s <= W; s++) count[s] += count[s - 1];
    for (let i = lo; i < hi; i++) {
      const p = P[i];
      Q[count[X[p + d]]++] = p;
    }
    for (let i = lo, j = 0; i < hi; i++) P[i] = Q[j++];
  };
  // Put one node's children into the shared table where all their slots are free.
  const place = (from, at) => {
    const low = kids[from];
    while (T[free]) free++;
    for (let p = free, tries = 0; ; p++) {
      if (T[p]) continue;
      const base = p - low;
      if (base + W > T.length) {
        const t = T,
          o = O;
        T = new Int32Array(t.length * 2);
        T.set(t);
        O = new Int32Array(T.length);
        O.set(o);
      }
      let k = from + 2;
      while (k < kids.length && !T[base + kids[k]]) k += 2;
      if (k < kids.length) {
        if (++tries > 6) {
          free = p;
          tries = 0;
        }
        continue;
      }
      for (k = from; k < kids.length; k += 2) {
        T[base + kids[k]] = kids[k + 1];
        O[base + kids[k]] = at;
      }
      kids.length = from;
      return base;
    }
  };
  const node = (lo, hi, d) => {
    const first = P[lo];
    if (hi - lo === 1) return ~first;
    same: for (let s; (s = X[first + d]); d++)
      for (let i = lo + 1; i < hi; i++) if (X[P[i] + d] !== s) break same;
    const at = nodes++ * 4,
      from = kids.length;
    N[at] = d;
    N[at + 1] = first;
    N[at + 3] = list(lo, hi);
    split(lo, hi, d);
    while (lo < hi && !X[P[lo] + d]) lo++;
    while (lo < hi) {
      const s = X[P[lo] + d];
      let e = lo + 1;
      while (e < hi && X[P[e] + d] === s) e++;
      const r = node(lo, e, d + 1);
      kids.push(s, r);
      lo = e;
    }
    if (kids.length > from) N[at + 2] = place(from, at);
    return at;
  };
  const letter = (lo) => {
    const a = X[P[lo]];
    let e = lo + 1;
    while (e < n && X[P[e]] === a) e++;
    one[a] = list(lo, e);
    split(lo, e, 1);
    while (lo < e && !X[P[lo] + 1]) lo++;
    while (lo < e) {
      const b = X[P[lo] + 1];
      let g = lo + 1;
      while (g < e && X[P[g] + 1] === b) g++;
      two[a * W + b] = node(lo, g, 2);
      lo = g;
    }
    return e;
  };
  // Lay it out. Child rows overlap, so each slot names the node it belongs to.
  let D,
    oN,
    oT,
    oL,
    end = 0;
  const ref = (r) => (r > 0 ? r + oN : r);
  const layout = () => {
    end = T.length;
    while (end && !T[end - 1]) end--;
    oN = W + W * W;
    oT = oN + nodes * 4;
    oL = oT + (end + W) * 2;
    D = new Int32Array(oL + L);
    D.set(one);
    for (let i = 0; i < W * W; i++) D[W + i] = ref(two[i]);
    for (let i = 4; i < nodes * 4; i += 4) {
      const at = oN + i;
      D[at] = N[i];
      D[at + 1] = N[i + 1] + 128;
      D[at + 2] = oT + N[i + 2] * 2;
      D[at + 3] = N[i + 3];
    }
  };
  const finish = () => {
    for (let i = 0; i < end; i++)
      if (T[i]) {
        D[oT + i * 2] = ref(T[i]);
        D[oT + i * 2 + 1] = oN + O[i];
      }
    for (let p = 1; p < L; p++) D[oL + p] = own[F[p]];
    const B = new Uint8Array(128 + L);
    for (let c = 0; c < 128; c++) {
      const s = String.fromCharCode(c);
      B[c] = /\s/.test(s) ? 255 : sym.get(s.toLowerCase().charCodeAt(0)) || 0;
    }
    B.set(X, 128);
    S.trie = { D, B, pool, sym, W, oL };
    S.text = S.start = S.owners = null; // only scan() needed them
  };
  const todo = [suffixes, single];
  let at = 0;
  return () => {
    if (todo.length) todo.shift()();
    else if (at < n) {
      // node() goes one call deeper per repeated character: a field like 'aaaa...' (thousands) can use up the stack. The scan stays.
      try {
        at = letter(at);
      } catch (e) {
        if (e instanceof RangeError) return true;
        throw e;
      }
      if (at === n) todo.push(layout, finish);
    } else return true;
    return !!S.trie;
  };
}
/** Builds the trie in one go. */
export function index(S) {
  if (!S.trie) {
    const step = builder(S);
    while (!step());
  }
  return S;
}

// Walks q once. m: characters matched, p: where they stand in the text, d: how far the text alone decides, r: node.
function look(t, q, normal) {
  const { D, B, W } = t;
  let m = 0,
    a = 0,
    p = 0,
    d = 0,
    r = 0;
  for (let i = 0; i < q.length; i++) {
    const c = q.charCodeAt(i);
    let s;
    if (c > 127) {
      if (!normal) return look(t, norm(q), true); // the real toLowerCase and \s decide outside ASCII
      s = t.sym.get(c);
    } else if ((s = B[c]) === 255) continue;
    if (!s) return 0;
    if (m >= 2 && m < d) {
      if (B[p + m++] !== s) return 0;
      continue;
    }
    if (!m) {
      a = s;
      m = 1;
      continue;
    }
    if (m > 1) {
      const x = D[r + 2] + s * 2;
      if (D[x + 1] !== r) return 0;
      r = D[x];
    } else if (!(r = D[W + a * W + s])) return 0;
    if (r < 0) {
      p = 128 + ~r;
      d = 1e9;
    } else {
      d = D[r];
      p = D[r + 1];
    }
    m++;
  }
  return m < 2 ? m && D[a] : r < 0 ? D[t.oL + ~r] : D[r + 3];
}

/** Fresh array of the caller's own item objects. */
export function hits(S, q) {
  const t = S.trie;
  if (!t) return scan(S, q);
  const r = look(t, q),
    at = r >>> 5;
  return t.pool.slice(at, at + (r & 31));
}

const later = (f) => (globalThis.requestIdleCallback || setTimeout)(f);
/** Start with direct matches, then build the trie in idle slices. */
export function open(data) {
  const S = prepare(data);
  let step;
  const next = (idle) => {
    step ??= builder(S);
    // Up to the idle time offered, or 5 ms where there is only setTimeout (Safari, servers).
    const end = performance.now() + (idle?.timeRemaining ? idle.timeRemaining() - 2 : 5);
    do if (step()) return;
    while (performance.now() < end);
    later(next);
  };
  later(next);
  return S;
}
