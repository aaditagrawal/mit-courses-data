// MiniSearch's ranking over flat arrays. One instance per collection (courses, degrees).
//
// Terms are numbered in the original radix tree's depth-first order. That order is the contract: the original adds up a
// document's score as exact term, then prefix matches in reverse tree order, then fuzzy matches in tree order, and
// floating-point addition is not associative. Every loop below keeps that order, so scores are bit-identical.
import { Generations } from "./generations";
import { DOC_BITS, DOC_MASK, TF_OVERFLOW } from "./format";

const CLASSES = 38; // 0 = word boundary, 1-36 = 0-9a-z, 37 = every other symbol
const KEYS = CLASSES ** 3,
  SLICE = 512;
const K = 1.2,
  B = 0.7,
  D = 0.5,
  K1 = K + 1;
export const MAX_WORD = 257; // the longest term the binary index can hold (8 bit) plus two edits
const HOT_WORDS = 128,
  HOT_DOCS = 300;
const LETTER = Uint32Array.from({ length: 38 }, (_, c) =>
  c > 36 ? 1 << 26 : c > 10 ? 1 << (c - 11) : 1 << (26 + (c % 6)),
);

export interface TextIndexData {
  codes: Uint8Array;
  lens: Uint8Array;
  masks: Uint8Array;
  df: Uint16Array;
  post: Uint16Array;
  overflow: Uint32Array;
  gramCount: Uint16Array;
  fieldLen: Uint16Array;
  avg: Float64Array;
  boost: number[];
  docs: number;
}
/** Ranked scores of one query word, with its exact term and range of prefix terms: `score` is dense, `list[0..count)` names its non-zero entries. */
export interface WordScores {
  score: Float64Array;
  list: Uint16Array;
  count: number;
  word: string;
  lo: number;
  hi: number;
  exact: number;
}

interface Cursor {
  code: number;
  group: number;
  post: number;
  term: number;
  previous: number;
}

function layOut(
  from: number,
  to: number,
  c: Cursor,
  lens: Uint8Array,
  masks: Uint8Array,
  df: Uint16Array,
  off: Uint32Array,
  groupAt: Uint32Array,
  groupField: Uint8Array,
  postAt: Uint32Array,
): void {
  let { code, group, post } = c;
  for (let t = from; t < to; t++) {
    off[t] = code;
    code += lens[t] + 1;
    groupAt[t] = group;
    for (let m = masks[t], f = 0; m; m >>= 1, f++)
      if (m & 1) {
        groupField[group] = f;
        postAt[group] = post;
        post += df[group++];
      }
  }
  c.code = code;
  c.group = group;
  c.post = post;
}

/** Range of term ids per first character. Returns the longest term's length. */
function firsts(
  from: number,
  to: number,
  codes: Uint8Array,
  off: Uint32Array,
  lens: Uint8Array,
  lo: Int32Array,
  hi: Int32Array,
): number {
  let longest = 0;
  for (let t = from; t < to; t++) {
    const c = codes[off[t]];
    if (lo[c] > hi[c]) lo[c] = t;
    hi[c] = t;
    if (lens[t] > longest) longest = lens[t];
  }
  return longest;
}

function starts(
  from: number,
  to: number,
  counts: Uint16Array,
  at: Uint32Array,
  sum: number,
): number {
  for (let i = from; i < to; i++) {
    at[i] = sum;
    sum += counts[i];
  }
  return sum;
}

function normalise(
  from: number,
  to: number,
  fieldLen: Uint16Array,
  average: number,
  norm: Float64Array,
  once: Float64Array,
): void {
  for (let i = from; i < to; i++) {
    const x = K * (1 - B + (B * fieldLen[i]) / average);
    norm[i] = x;
    once[i] = D + (1 * K1) / (1 + x);
  }
}

/** Files the trigram centred on each position in from..to-1 under its key, for the term it lies in. */
function fillGrams(
  from: number,
  to: number,
  c: Cursor,
  codes: Uint8Array,
  at: Uint32Array,
  out: Uint16Array,
  letters: Uint32Array,
): void {
  let a = c.previous,
    t = c.term,
    b = codes[from] < 37 ? codes[from] : 37;
  for (let i = from; i < to; i++) {
    const x = codes[i + 1],
      next = x < 37 ? x : 37;
    if (b) {
      out[at[(a * CLASSES + b) * CLASSES + next]++] = t;
      letters[t] |= LETTER[b];
    } else t++;
    a = b;
    b = next;
  }
  c.previous = a;
  c.term = t;
}

export class TextIndex {
  readonly terms: number;
  readonly off: Uint32Array;
  readonly groupAt: Uint32Array;
  readonly groupField: Uint8Array;
  readonly postAt: Uint32Array;
  readonly gramAt: Uint32Array;
  readonly gramTerms: Uint16Array;
  readonly firstLo = new Int32Array(256).fill(1);
  readonly firstHi = new Int32Array(256).fill(0);
  readonly maxLen: number;
  readonly post: Uint16Array;
  readonly codes: Uint8Array;
  readonly lens: Uint8Array;
  readonly masks: Uint8Array;
  private readonly idf: Float64Array;
  private readonly norm: Float64Array;
  private readonly once: Float64Array;
  private readonly boost: Float64Array;
  private readonly docs: number;
  /** Which letters a term has (digits share the top 6 bits): a cheap way to reject fuzzy candidates. */
  private readonly letters: Uint32Array;
  private readonly hot = new Generations<{ score: Float64Array; list: Uint16Array }>(
    HOT_WORDS,
    Infinity,
  );
  private readonly overflow = new Map<number, number>();
  /** Boundary-framed codes of the current word: q[0] = 0, q[1..n], q[n+1] = 0. */
  readonly q = new Uint8Array(MAX_WORD + 2);
  n = 0;
  /** Terms starting with the current word are exactly the ids lo..hi. */
  lo = 1;
  hi = 0;
  exact = -1;
  private readonly keys = new Int32Array(MAX_WORD + 2);
  private readonly cost = new Int32Array(MAX_WORD + 2);
  private fuzzyTerm = new Uint16Array(256);
  private fuzzyDist = new Uint8Array(256);
  private fuzzyCount = 0;

  constructor(d: TextIndexData) {
    const { codes, lens, masks, df, fieldLen, avg, docs } = d,
      terms = (this.terms = lens.length);
    this.codes = codes;
    this.lens = lens;
    this.masks = masks;
    this.post = d.post;
    this.docs = docs;
    this.boost = Float64Array.from(d.boost);
    for (let i = 0; i < d.overflow.length; i += 2)
      this.overflow.set(d.overflow[i], d.overflow[i + 1]);

    // The setup loops are small functions called in slices: a cold engine compiles those long before it would finish
    // optimising one long loop inside a constructor.
    const at: Cursor = { code: 1, group: 0, post: 0, term: 0, previous: 0 };
    const off = (this.off = new Uint32Array(terms)),
      groupAt = (this.groupAt = new Uint32Array(terms + 1));
    const groupField = (this.groupField = new Uint8Array(df.length)),
      postAt = (this.postAt = new Uint32Array(df.length + 1));
    for (let t = 0; t < terms; t += SLICE)
      layOut(t, Math.min(t + SLICE, terms), at, lens, masks, df, off, groupAt, groupField, postAt);
    groupAt[terms] = at.group;
    postAt[at.group] = at.post;
    let maxLen = 0;
    for (let t = 0; t < terms; t += SLICE)
      maxLen = Math.max(
        maxLen,
        firsts(t, Math.min(t + SLICE, terms), codes, off, lens, this.firstLo, this.firstHi),
      );
    this.maxLen = maxLen;

    // Trigrams of boundary-framed terms. Keys sort by (first, second, third), so all terms containing "xy" are one slice.
    const gramAt = (this.gramAt = new Uint32Array(KEYS + 1)),
      last = codes.length - 2;
    let sum = 0;
    for (let i = 0; i < KEYS; i += SLICE)
      sum = starts(i, Math.min(i + SLICE, KEYS), d.gramCount, gramAt, sum);
    const gramTerms = (this.gramTerms = new Uint16Array(sum)),
      letters = (this.letters = new Uint32Array(terms));
    at.previous = 0;
    at.term = 0;
    // Filling moves every start forward to its end; the copyWithin shifts them back without a second table.
    for (let i = 1; i <= last; i += SLICE)
      fillGrams(i, Math.min(i + SLICE, last + 1), at, codes, gramAt, gramTerms, letters);
    gramAt.copyWithin(1, 0, KEYS);
    gramAt[0] = 0;

    // Score parts in the original's evaluation order. Math.log runs here, in the serving engine, as it does there.
    const idf = (this.idf = new Float64Array(docs + 1));
    for (let m = 0; m <= docs; m++) idf[m] = Math.log(1 + (docs - m + 0.5) / (m + 0.5));
    const norm = (this.norm = new Float64Array(fieldLen.length)),
      once = (this.once = new Float64Array(fieldLen.length));
    for (let i = 0; i < fieldLen.length; i += docs)
      normalise(i, i + docs, fieldLen, avg[i / docs], norm, once);
  }

  newScores(): WordScores {
    return {
      score: new Float64Array(this.docs),
      list: new Uint16Array(this.docs),
      count: 0,
      word: "",
      lo: 1,
      hi: 0,
      exact: -1,
    };
  }

  /** Loads a word of 1..MAX_WORD codes that the caller has written to q[1..n], and finds its exact and prefix terms. */
  load(n: number): void {
    const { q, codes, off, lens, gramAt, gramTerms } = this;
    q[n + 1] = 0;
    this.n = n;
    this.lo = 1;
    this.hi = 0;
    this.exact = -1;
    if (n > this.maxLen) return;
    if (n === 1) {
      this.lo = this.firstLo[q[1]];
      this.hi = this.firstHi[q[1]];
      const k = this.key(0, q[1], 0);
      if (k >= 0)
        for (let i = gramAt[k]; i < gramAt[k + 1]; i++)
          if (codes[off[gramTerms[i]]] === q[1]) this.exact = gramTerms[i];
      return;
    }
    let best = -1,
      least = 1 << 30;
    for (let i = 0; i < n - 1; i++) {
      const k = this.key(q[i], q[i + 1], q[i + 2]);
      if (k < 0) return;
      const c = gramAt[k + 1] - gramAt[k];
      if (c < least) {
        least = c;
        best = k;
      }
    }
    let lo = -1,
      hi = -2;
    for (let i = gramAt[best], end = gramAt[best + 1]; i < end; i++) {
      const t = gramTerms[i],
        o = off[t] - 1;
      let j = 1;
      while (j <= n && codes[o + j] === q[j]) j++;
      if (j > n) {
        if (lo < 0) lo = t;
        hi = t;
        if (lens[t] === n) this.exact = t;
      }
    }
    if (lo >= 0) {
      this.lo = lo;
      this.hi = hi;
    }
  }

  private key(a: number, b: number, c: number): number {
    if (a === 255 || b === 255 || c === 255) return -1;
    return ((a < 37 ? a : 37) * CLASSES + (b < 37 ? b : 37)) * CLASSES + (c < 37 ? c : 37);
  }

  /** Every term containing the loaded word (2+ characters). May repeat a term. Returns the count written to `out`. */
  containing(out: Uint16Array): number {
    const { q, n, codes, off, lens, gramAt, gramTerms } = this;
    if (n > this.maxLen) return 0;
    let from = 0,
      to = 0,
      sure = false;
    if (n === 2) {
      if (q[1] === 255 || q[2] === 255) return 0;
      from = gramAt[this.key(q[1], q[2], 0)];
      to = gramAt[this.key(q[1], q[2], 37) + 1];
      sure = q[1] < 37 && q[2] < 37;
      if (sure) {
        let w = 0;
        for (let i = from; i < to; i++) out[w++] = gramTerms[i];
        return w;
      }
    } else {
      let least = 1 << 30;
      for (let i = 1; i < n - 1; i++) {
        const k = this.key(q[i], q[i + 1], q[i + 2]);
        if (k < 0) return 0;
        const c = gramAt[k + 1] - gramAt[k];
        if (c < least) {
          least = c;
          from = gramAt[k];
          to = gramAt[k + 1];
        }
      }
    }
    let w = 0;
    const first = q[1];
    for (let i = from; i < to; i++) {
      const t = gramTerms[i],
        stop = off[t] + lens[t] - n;
      for (let o = off[t]; o <= stop; o++)
        if (codes[o] === first) {
          let j = 1;
          while (j < n && codes[o + j] === q[j + 1]) j++;
          if (j === n) {
            out[w++] = t;
            break;
          }
        }
    }
    return w;
  }

  /**
   * Terms within `max` edits of the loaded word that do not start with it, ascending, into fuzzyTerm/fuzzyDist.
   * With at most `max` edits, one of `max + 1` disjoint pieces of the framed word survives intact in the term, so the
   * term lists of the `max + 1` rarest disjoint trigrams hold every answer.
   */
  private findFuzzy(max: number): void {
    const { q, n, gramAt, gramTerms, keys, cost, off, lens } = this,
      lo = this.lo,
      hi = this.hi;
    this.fuzzyCount = 0;
    if (n > this.maxLen + max) return;
    for (let i = 0; i < n; i++) {
      const k = (keys[i] = this.key(q[i], q[i + 1], q[i + 2]));
      cost[i] = k < 0 ? 0 : gramAt[k + 1] - gramAt[k];
    }
    const { letters } = this;
    let mine = 0;
    for (let i = 1; i <= n; i++) if (q[i] !== 255) mine |= LETTER[q[i] < 37 ? q[i] : 37];
    let g0 = 0,
      g1 = 3,
      g2 = -1,
      best = 1 << 30;
    if (max === 1) {
      let m = 0;
      for (let j = 3; j < n; j++) {
        if (cost[j - 3] < cost[m]) m = j - 3;
        const c = cost[m] + cost[j];
        if (c < best) {
          best = c;
          g0 = m;
          g1 = j;
        }
      }
    } else {
      // m = cheapest first gram, (p0, p1) = cheapest first two, each ending before the next gram starts
      let m = 0,
        p0 = 0,
        p1 = 3,
        pair = 1 << 30;
      for (let j = 6; j < n; j++) {
        if (cost[j - 6] < cost[m]) m = j - 6;
        const c2 = cost[m] + cost[j - 3];
        if (c2 < pair) {
          pair = c2;
          p0 = m;
          p1 = j - 3;
        }
        const c3 = pair + cost[j];
        if (c3 < best) {
          best = c3;
          g0 = p0;
          g1 = p1;
          g2 = j;
        }
      }
    }
    for (let round = 0; round <= max; round++) {
      const k = keys[round === 0 ? g0 : round === 1 ? g1 : g2];
      if (k < 0) continue;
      for (let i = gramAt[k], end = gramAt[k + 1]; i < end; i++) {
        const t = gramTerms[i],
          theirs = letters[t];
        // one edit adds at most one letter to either side
        let extra = theirs & ~mine,
          lost = mine & ~theirs;
        extra &= extra - 1;
        lost &= lost - 1;
        if (max === 2) {
          extra &= extra - 1;
          lost &= lost - 1;
        }
        if ((extra | lost) !== 0) continue;
        const diff = lens[t] - n;
        if (diff > max || diff < -max || (t >= lo && t <= hi)) continue;
        const dist = this.distance(off[t], lens[t], max);
        if (dist <= max) this.addFuzzy(t, dist);
      }
    }
  }

  private addFuzzy(t: number, dist: number): void {
    let i = this.fuzzyCount,
      a = this.fuzzyTerm,
      b = this.fuzzyDist;
    while (i > 0 && a[i - 1] > t) i--;
    if (i > 0 && a[i - 1] === t) return;
    if (this.fuzzyCount === a.length) {
      const a2 = (this.fuzzyTerm = new Uint16Array(a.length * 2)),
        b2 = (this.fuzzyDist = new Uint8Array(a.length * 2));
      a2.set(a);
      b2.set(b);
      a = a2;
      b = b2;
    }
    for (let j = this.fuzzyCount; j > i; j--) {
      a[j] = a[j - 1];
      b[j] = b[j - 1];
    }
    a[i] = t;
    b[i] = dist;
    this.fuzzyCount++;
  }

  /**
   * Edit distance to the term at `o`, exact up to `max` (1 or 2), above it any larger number. After stripping the common
   * ends, two edits have to be the first and the last step of the alignment, so the middle must match unchanged.
   */
  private distance(o: number, m: number, max: number): number {
    const { q, codes } = this;
    let a = 1,
      ae = this.n,
      b = o,
      be = o + m - 1;
    while (a <= ae && b <= be && q[a] === codes[b]) {
      a++;
      b++;
    }
    while (a <= ae && b <= be && q[ae] === codes[be]) {
      ae--;
      be--;
    }
    const la = ae - a + 1,
      lb = be - b + 1;
    if (la <= 0 || lb <= 0) return la > lb ? la : lb;
    if (la === 1 && lb === 1) return 1;
    if (max < 2) return 3;
    const diff = lb - la;
    if (diff === 0)
      return this.same(a + 1, b + 1, la - 2) ||
        this.same(a + 1, b, la - 1) ||
        this.same(a, b + 1, la - 1)
        ? 2
        : 3;
    if (diff === 1) return this.same(a, b + 1, la - 1) || this.same(a + 1, b + 1, la - 1) ? 2 : 3;
    if (diff === -1) return this.same(a + 1, b, lb - 1) || this.same(a + 1, b + 1, lb - 1) ? 2 : 3;
    if (diff === 2) return this.same(a, b + 1, la) ? 2 : 3;
    if (diff === -2) return this.same(a + 1, b, lb) ? 2 : 3;
    return 3;
  }

  private same(i: number, j: number, len: number): boolean {
    const { q, codes } = this;
    while (len > 0 && q[i] === codes[j]) {
      i++;
      j++;
      len--;
    }
    return len <= 0;
  }

  /** rank(), remembering the sums of words that touch many courses. Bounded: HOT_WORDS * 2 vectors of 11.5 KB. */
  rankCached(word: string, out: WordScores): void {
    const kept = this.hot.get(word);
    if (kept) {
      out.score.set(kept.score);
      out.list.set(kept.list);
      out.count = kept.list.length;
      return;
    }
    this.rank(out);
    if (out.count > HOT_DOCS)
      this.hot.set(word, { score: out.score.slice(), list: out.list.slice(0, out.count) }, 0);
  }
  forgetHot(): void {
    this.hot.clear();
  }

  /** Scores the loaded word: exact, prefix (weight 0.8) and fuzzy (weight 0.25) matches. */
  rank(out: WordScores): void {
    const { n, lo, hi, exact, lens } = this;
    if (exact >= 0) this.add(exact, 1, out);
    for (let t = hi; t >= lo; t--) {
      const len = lens[t],
        extra = len - n;
      if (extra) this.add(t, (0.8 * len) / (len + 0.3 * extra), out);
    }
    const max = n < 4 ? 0 : Math.min(2, Math.round(n * 0.2));
    if (!max) return;
    this.findFuzzy(max);
    const { fuzzyTerm, fuzzyDist } = this;
    for (let i = 0; i < this.fuzzyCount; i++) {
      const t = fuzzyTerm[i],
        len = lens[t];
      this.add(t, (0.25 * len) / (len + fuzzyDist[i]), out);
    }
  }

  private add(t: number, weight: number, out: WordScores): void {
    const { post, postAt, groupField, norm, once, docs } = this,
      { score, list } = out;
    let count = out.count;
    for (let g = this.groupAt[t], ge = this.groupAt[t + 1]; g < ge; g++) {
      const f = groupField[g],
        base = f * docs,
        s = postAt[g],
        e = postAt[g + 1],
        w = weight * this.boost[f],
        idf = this.idf[e - s];
      for (let i = s; i < e; i++) {
        const p = post[i],
          d = p & DOC_MASK;
        let raw: number;
        if (p === d) raw = idf * once[base + d];
        else {
          const c = p >> DOC_BITS,
            tf = c < TF_OVERFLOW ? c + 1 : (this.overflow.get(i) ?? TF_OVERFLOW + 1);
          raw = idf * (D + (tf * K1) / (tf + norm[base + d]));
        }
        const old = score[d];
        if (old === 0) list[count++] = d;
        score[d] = old + w * raw;
      }
    }
    out.count = count;
  }
}
