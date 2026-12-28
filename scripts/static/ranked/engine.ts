// Ranked search with the original API's exact results, served from the prebuilt index.bin. No imports from the platform:
// give it the index bytes built by buildIndex().
import { parseLimit, parseOffset, parseSearchType } from "@/lib/api/params";
import {
  COURSE_BOOST,
  DEGREE_BOOST,
  DOC_MASK,
  FIELD_TIER,
  MAGIC,
  SECTIONS,
  Section,
  Strings,
  T,
  TIER_SCORE,
  VERSION,
} from "./format";
import { Generations } from "./generations";
import { MAX_WORD, TextIndex, WordScores } from "./text-index";

export interface SearchOptions {
  q?: string;
  type?: "all" | "courses" | "degrees";
  department?: string;
  branch?: string;
  tag?: string;
  limit?: number;
  offset?: number;
}
import type { SearchResult as Course } from "@/lib/courses";
export interface Degree {
  slug: string;
  title: string;
  department: string;
}
export interface Page<X> {
  data: X[];
  total: number;
  query: string | null;
}
export interface SearchResult {
  type: "all" | "courses" | "degrees";
  query: string | null;
  courses: Page<Course>;
  degrees: Page<Degree>;
}

/** Cache limits. Two generations are kept, so the worst case is twice these numbers. */
export interface Limits {
  entries: number;
  bytes: number;
  keyLength: number;
}
const DEFAULT_LIMITS: Limits = { entries: 256, bytes: 4 << 20, keyLength: 256 };
const PAGES_PER_QUERY = 8,
  SENTINEL = "\u0000";
const lower = (x?: string[]) => x?.join(SENTINEL).toLowerCase() ?? "";

interface Pick {
  docs: Uint16Array;
  count: number;
  total: number;
}
interface CachedPage {
  type: SearchResult["type"];
  department?: string;
  branch?: string;
  tag?: string;
  limit: number;
  offset: number;
  items: { courses: Course[]; degrees: Degree[] } | null;
  body: Uint8Array<ArrayBuffer> | null;
  courses: Pick;
  degrees: Pick;
  cached: boolean;
}
interface Entry {
  pages: CachedPage[];
  next: number;
  last: CachedPage | null;
  order: Uint16Array | null;
  uses: number;
  patience: number;
}

const compactText = (s: string) => s.replace(/[^a-z0-9]/gi, "").toLowerCase();
export const normalize = (s: string | undefined) => s?.trim().toLowerCase() ?? "";
export const SEPARATOR = /[\n\r\p{Z}\p{P}]+/u;
// SEPARATOR's ASCII members, written out so that startup does not compile a Unicode regular expression. Covered by the search tests.
export const ASCII_SEPARATORS = "\n\r !\"#%&'()*,-./:;?@[\\]_{}";
/** 1 = separator, 2 = letter or digit, 0 = other. */
const ASCII = new Uint8Array(128);
for (let i = 48; i < 123; i++) if (i < 58 || i > 96 || (i > 64 && i < 91)) ASCII[i] = 2;
for (let i = 0; i < ASCII_SEPARATORS.length; i++) ASCII[ASCII_SEPARATORS.charCodeAt(i)] = 1;
const NONE: Pick = { docs: new Uint16Array(0), count: 0, total: 0 };
const encoder = new TextEncoder();

export class RankedSearch {
  readonly size: number;
  private readonly bytes: Uint8Array;
  private readonly courseOff: Uint32Array;
  private readonly degreeOff: Uint32Array;
  private readonly courseAt: number;
  private readonly degreeAt: number;
  private readonly index: TextIndex;
  private readonly degreeIndex: TextIndex;
  private readonly s: Strings;
  private readonly titles: string[];
  private readonly codes: string[];
  private readonly compact: string[];
  private readonly group: Uint8Array;
  private readonly tagId: Uint8Array;
  private readonly titleFirst: Uint16Array;
  private readonly titlePerm: Uint16Array;
  private readonly compactTerm: Uint16Array;
  private readonly compactPerm: Uint16Array;
  private readonly letterTier: Uint8Array;
  private readonly codeOf = new Uint8Array(256);
  private readonly rareCodes = new Map<string, number>();
  private readonly courses: (Course | undefined)[];
  private readonly degrees: Degree[];
  private readonly degreeText: {
    slug: string;
    slugCompact: string;
    title: string;
    department: string;
  }[];
  private readonly syllabus: (string | undefined)[];
  private readonly references: (string | undefined)[];
  private readonly decoder = new TextDecoder();
  private readonly everyCourse: Uint16Array;
  private readonly everyDegree: Uint16Array;

  // Scratch, reused by every query: a query runs to completion without yielding.
  private readonly tier: Uint8Array;
  private readonly field: Uint8Array;
  private readonly found: Uint16Array;
  private readonly terms: Uint16Array;
  private readonly docs: Uint16Array;
  private readonly score: Float64Array;
  private words: WordScores[] = [];
  private degreeWords: WordScores[] = [];
  private readonly mask2: Uint8Array;
  private readonly unread: Uint16Array;
  private readonly base: Float64Array;
  private readonly bound: Float64Array;
  private pending = 0;
  private readonly slugFirst: Set<string>;
  private readonly combined: WordScores;
  private readonly degreeCombined: WordScores;
  private readonly maxCode: number;
  private readonly maxCompact: number;
  private readonly maxSlug: number;

  private readonly limits: Limits;
  private readonly entries: Generations<Entry>;
  private readonly raw: Generations<Uint8Array<ArrayBuffer>>;
  /** Containment tiers of short fragments ("co", "ing") that sit in thousands of places. 1.2 KB each. */
  private readonly rows = new Generations<Uint8Array>(128, Infinity);
  private readonly masks = new Generations<Uint8Array>(64, 1 << 20);
  private unnamed: Entry | null = null;

  constructor(buffer: ArrayBuffer, limits: Partial<Limits> = {}) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.entries = new Generations(this.limits.entries, this.limits.bytes, weigh);
    this.raw = new Generations(this.limits.entries, this.limits.bytes, (b) => b.length);
    const head = new Uint32Array(buffer, 0, 4 + SECTIONS.length * 2);
    if (head[0] !== MAGIC || head[1] !== VERSION || head[3] !== SECTIONS.length)
      throw new Error("index.bin does not match this engine; run build.ts");
    const N = (this.size = head[2]);
    const at = (s: Section) => head[4 + SECTIONS.indexOf(s) * 2],
      len = (s: Section) => head[5 + SECTIONS.indexOf(s) * 2];
    const u8 = (s: Section) => new Uint8Array(buffer, at(s), len(s)),
      u16 = (s: Section) => new Uint16Array(buffer, at(s), len(s) >> 1);
    const u32 = (s: Section) => new Uint32Array(buffer, at(s), len(s) >> 2),
      f64 = (s: Section) => new Float64Array(buffer, at(s), len(s) >> 3);
    this.bytes = new Uint8Array(buffer);
    this.courseOff = u32("courseOff");
    this.degreeOff = u32("degreeOff");
    this.courseAt = at("courseJson");
    this.degreeAt = at("degreeJson");
    this.index = new TextIndex({
      codes: u8("cTermCodes"),
      lens: u8("cTermLen"),
      masks: u8("cTermFields"),
      df: u16("cDf"),
      post: u16("cPostings"),
      overflow: u32("cOverflow"),
      gramCount: u16("cGramCount"),
      fieldLen: u16("cFieldLen"),
      avg: f64("cAvg"),
      boost: COURSE_BOOST,
      docs: N,
    });
    const s: Strings = (this.s = JSON.parse(this.decoder.decode(u8("strings"))));
    const M = s.degrees.length;
    this.degreeIndex = new TextIndex({
      codes: u8("dTermCodes"),
      lens: u8("dTermLen"),
      masks: u8("dTermFields"),
      df: u16("dDf"),
      post: u16("dPostings"),
      overflow: u32("dOverflow"),
      gramCount: u16("dGramCount"),
      fieldLen: u16("dFieldLen"),
      avg: f64("dAvg"),
      boost: DEGREE_BOOST,
      docs: M,
    });
    this.titles = s.titles.split("\n");
    this.codes = s.codes.split("\n");
    this.compact = s.compact.split("\n");
    this.group = u8("group");
    this.tagId = u8("tagId");
    this.titleFirst = u16("titleFirst");
    this.titlePerm = u16("titlePerm");
    this.compactTerm = u16("compactTerm");
    this.compactPerm = u16("compactPerm");
    this.letterTier = u8("letterTier");
    this.codeOf.fill(255);
    for (let i = 0; i < s.alphabet.length; i++) {
      const c = s.alphabet.charCodeAt(i);
      if (c < 256) this.codeOf[c] = i + 1;
      else this.rareCodes.set(s.alphabet[i], i + 1);
    }
    this.degrees = s.degrees;
    this.degreeText = s.degrees.map((d) => ({
      slug: normalize(d.slug),
      slugCompact: compactText(d.slug),
      title: normalize(d.title),
      department: normalize(d.department),
    }));
    this.courses = Array.from({ length: N }, () => undefined);
    this.syllabus = Array.from({ length: N }, () => undefined);
    this.references = Array.from({ length: N }, () => undefined);
    this.tier = new Uint8Array(N);
    this.field = new Uint8Array(N);
    this.found = new Uint16Array(N);
    this.docs = new Uint16Array(N);
    this.score = new Float64Array(N);
    this.terms = new Uint16Array(this.index.terms * 2 + 64);
    this.unread = new Uint16Array(N);
    this.base = new Float64Array(N);
    this.bound = new Float64Array(N);
    this.slugFirst = new Set(this.degreeText.map((d) => d.slugCompact[0]));
    this.mask2 = new Uint8Array(N);
    this.combined = this.index.newScores();
    this.degreeCombined = this.degreeIndex.newScores();
    this.maxCode = Math.max(...this.codes.map((c) => c.length));
    this.maxCompact = Math.max(...this.compact.map((c) => c.length));
    this.maxSlug = Math.max(...this.degreeText.map((d) => d.slugCompact.length));
    this.everyCourse = count(N);
    this.everyDegree = count(M);
  }

  /* ---------------------------------------------------------------- public */

  search(o: SearchOptions): SearchResult {
    const page = this.page(o),
      query = o.q ?? null,
      items = (page.items ??= this.materialise(page));
    // Fresh containers every time, as the original returns, so a caller may change them. The items are shared, as there.
    return {
      type: page.type,
      query,
      courses: { data: items.courses.slice(), total: page.courses.total, query },
      degrees: { data: items.degrees.slice(), total: page.degrees.total, query },
    };
  }

  /** The complete /api/v1/search response body as UTF-8 JSON. Shared with the cache: do not write to it. */
  body(o: SearchOptions): Uint8Array<ArrayBuffer> {
    const page = this.page(o);
    if (page.body) return page.body;
    const body = this.serialise(page, o.q ?? null);
    if (page.cached) this.entries.charge(body.length);
    return (page.body = body);
  }

  /** Same, from the raw query string ("q=...&limit=..."), with the route's parameter rules. */
  bodyFor(queryString: string): Uint8Array<ArrayBuffer> {
    const hit = this.raw.get(queryString);
    if (hit) return hit;
    // URLSearchParams drops one leading question mark, so it gets its own: in "/search??q=a" the key is "?q"
    const p = new URLSearchParams("?" + queryString),
      type = p.get("type");
    const body = this.body({
      q: p.get("q") ?? undefined,
      type: parseSearchType(type),
      department: p.get("department") ?? undefined,
      branch: p.get("branch") ?? undefined,
      tag: p.get("tag") ?? undefined,
      limit: parseLimit(p.get("limit")),
      offset: parseOffset(p.get("offset")),
    });
    if (queryString.length <= this.limits.keyLength) this.raw.set(queryString, body, body.length);
    return body;
  }

  /** Drops answers only. Filters, common words and parsed courses stay: the state of a busy process that gets a new query. */
  forgetAnswers(): void {
    this.entries.clear();
    this.raw.clear();
    this.unnamed = null;
  }
  /** Drops everything derived from earlier queries, except parsed courses. */
  clear(): void {
    this.forgetAnswers();
    this.masks.clear();
    this.rows.clear();
    this.index.forgetHot();
    for (const x of [...this.words, ...this.degreeWords]) wipe(x);
  }
  /** The query without anything but letters and digits, or '~' when it is longer than any code or slug. */
  private compactOf(query: string, words: Words): string {
    if (!words.alnum) return compactText(query);
    if (words.whole) return query;
    let n = 0;
    for (const w of words.text) n += w.length;
    return n > this.maxCompact && n > this.maxSlug ? "~" : words.text.join("");
  }
  private reset(): void {
    this.clear();
    this.words = [];
    this.degreeWords = [];
    wipe(this.combined);
    wipe(this.degreeCombined);
    this.combined.score.fill(0);
    this.degreeCombined.score.fill(0);
    this.tier.fill(0);
    this.field.fill(0);
    this.mask2.fill(0);
  }
  get cachedQueries(): number {
    return this.entries.size;
  }

  course(i: number): Course {
    return (this.courses[i] ??= this.parse(i));
  }
  private parse(i: number): Course {
    return JSON.parse(
      this.decoder.decode(
        this.bytes.subarray(
          this.courseAt + this.courseOff[i],
          this.courseAt + this.courseOff[i + 1],
        ),
      ),
    );
  }

  /* ---------------------------------------------------------- pages and cache */

  private page(o: SearchOptions): CachedPage {
    const { q, department, branch, tag } = o,
      type = o.type ?? "all",
      limit = o.limit ?? 50,
      offset = o.offset ?? 0;
    let entry = q == null ? this.unnamed : this.entries.get(q);
    if (entry) {
      const p = entry.last;
      if (
        p &&
        p.limit === limit &&
        p.offset === offset &&
        p.type === type &&
        p.department === department &&
        p.branch === branch &&
        p.tag === tag
      )
        return p;
      for (const x of entry.pages)
        if (
          x.limit === limit &&
          x.offset === offset &&
          x.type === type &&
          x.department === department &&
          x.branch === branch &&
          x.tag === tag
        )
          return (entry.last = x);
    } else {
      entry = { pages: [], next: 0, last: null, order: null, uses: 0, patience: 1 };
      if (q == null) this.unnamed = entry;
      else if (q.length <= this.limits.keyLength) this.entries.set(q, entry, 200);
    }
    const query = normalize(q ?? undefined);
    const parsed = parseWords(query);
    parsed.compact = this.compactOf(query, parsed);
    let courses = NONE,
      degrees = NONE;
    try {
      if (type !== "degrees")
        courses = this.pickCourses(query, parsed, department, branch, tag, limit, offset, entry);
      if (type !== "courses") degrees = this.pickDegrees(query, parsed, limit, offset);
    } catch (error) {
      this.reset();
      throw error;
    } // half-used scratch space would spoil every later query
    const cached =
      (department?.length ?? 0) + (branch?.length ?? 0) + (tag?.length ?? 0) + type.length <=
      this.limits.keyLength;
    const page: CachedPage = {
      type,
      department,
      branch,
      tag,
      limit,
      offset,
      items: null,
      body: null,
      courses,
      degrees,
      cached,
    };
    if (cached) {
      if (entry.pages.length < PAGES_PER_QUERY) entry.pages.push(page);
      else {
        entry.pages[entry.next] = page;
        entry.next = (entry.next + 1) % PAGES_PER_QUERY;
      }
      entry.last = page;
      this.entries.charge(300 + 10 * courses.count);
    }
    return page;
  }

  private materialise(page: CachedPage) {
    const courses: Course[] = [],
      degrees: Degree[] = [],
      c = page.courses,
      d = page.degrees;
    for (let i = 0; i < c.count; i++) {
      const x = c.docs[i];
      if (x === MISSING) courses.length++;
      else courses.push(this.courses[x] ?? this.course(x));
    }
    for (let i = 0; i < d.count; i++) degrees.push(this.degrees[d.docs[i]]);
    return { courses, degrees };
  }

  private serialise(page: CachedPage, query: string | null): Uint8Array<ArrayBuffer> {
    const c = page.courses,
      d = page.degrees,
      { bytes, courseOff, degreeOff, courseAt, degreeAt } = this;
    const echo = JSON.stringify(query),
      type = JSON.stringify(page.type);
    const a = '{"data":{"type":' + type + ',"query":' + echo + ',"courses":{"data":[';
    const b = '],"total":' + c.total + ',"query":' + echo + '},"degrees":{"data":[';
    const z =
      '],"total":' +
      d.total +
      ',"query":' +
      echo +
      '}},"meta":{"count":' +
      (c.count + d.count) +
      ',"coursesTotal":' +
      c.total +
      ',"degreesTotal":' +
      d.total +
      "}}";
    let size = Math.max(0, c.count - 1) + Math.max(0, d.count - 1);
    for (let i = 0; i < c.count; i++) {
      const x = c.docs[i];
      size += x === MISSING ? 4 : courseOff[x + 1] - courseOff[x];
    }
    for (let i = 0; i < d.count; i++) {
      const x = d.docs[i];
      size += degreeOff[x + 1] - degreeOff[x];
    }
    const plain = isAscii(echo) && isAscii(type),
      ea = plain ? null : encoder.encode(a),
      eb = plain ? null : encoder.encode(b),
      ez = plain ? null : encoder.encode(z);
    const out = new Uint8Array(size + (ea ?? a).length + (eb ?? b).length + (ez ?? z).length);
    let at = ea ? (out.set(ea), ea.length) : putAscii(out, 0, a);
    for (let i = 0; i < c.count; i++) {
      if (i) out[at++] = 44;
      const x = c.docs[i];
      if (x === MISSING) {
        at = putAscii(out, at, "null");
        continue;
      }
      const from = courseAt + courseOff[x],
        to = courseAt + courseOff[x + 1];
      out.set(bytes.subarray(from, to), at);
      at += to - from;
    }
    if (eb) {
      out.set(eb, at);
      at += eb.length;
    } else at = putAscii(out, at, b);
    for (let i = 0; i < d.count; i++) {
      if (i) out[at++] = 44;
      const x = d.docs[i],
        from = degreeAt + degreeOff[x],
        to = degreeAt + degreeOff[x + 1];
      out.set(bytes.subarray(from, to), at);
      at += to - from;
    }
    if (ez) out.set(ez, at);
    else putAscii(out, at, z);
    return out;
  }

  /* ------------------------------------------------------------------ filters */

  /** 1 per course that passes, or null when nothing is filtered. */
  private filterMask(
    department: string | undefined,
    branch: string | undefined,
    tag: string | undefined,
  ): Uint8Array | null {
    const dep = normalize(department),
      br = normalize(branch),
      tg = normalize(tag);
    if (dep === "" && br === "" && tg === "") return null;
    const key = dep.length + " " + br.length + " " + dep + br + tg,
      hit = this.masks.get(key);
    if (hit) return hit;
    const { group, tagId, size } = this,
      { departments, branches, tags } = this.s;
    const groups = departments.map(
      (d, i) =>
        (br === "" || branches[i] === br) &&
        (dep === "" || d.includes(dep) || branches[i].includes(dep)),
    );
    const lists = tags.map(
      (t) =>
        tg === "" ||
        (tg.includes(SENTINEL) ? t.split(SENTINEL).some((x) => x.includes(tg)) : t.includes(tg)),
    );
    const mask = new Uint8Array(size);
    for (let i = 0; i < size; i++) if (groups[group[i]] && lists[tagId[i]]) mask[i] = 1;
    if (key.length <= this.limits.keyLength) this.masks.set(key, mask, size);
    return mask;
  }

  /* ------------------------------------------------------------------ courses */

  private pickCourses(
    query: string,
    words: Words,
    department: string | undefined,
    branch: string | undefined,
    tag: string | undefined,
    limit: number,
    offset: number,
    entry: Entry,
  ): Pick {
    const mask = this.filterMask(department, branch, tag),
      { size } = this;
    if (!isPlain(limit) || !isPlain(offset)) return this.pickOdd(query, words, mask, limit, offset);
    let order: Uint16Array | null = entry.order;
    if (query === "") {
      if (!mask) {
        const docs = this.everyCourse.subarray(offset, offset + limit);
        return { docs, count: docs.length, total: size };
      }
      order = this.everyCourse;
    } else if (!order) {
      // Asked again with another page or filter: rank everything once and keep the order. When that means reading many
      // syllabi, wait until it has paid off.
      if (entry.uses++ < entry.patience) {
        const total = this.scoreCourses(query, words, mask, offset + limit),
          end = Math.min(total, offset + limit);
        if (this.pending > 64) entry.patience = 4;
        if (offset >= end) return { docs: NONE.docs, count: 0, total };
        return { docs: this.docs.slice(offset, end), count: end - offset, total };
      }
      const total = this.scoreCourses(query, words, null, size);
      order = entry.order = this.docs.slice(0, total);
      this.entries.charge(order.byteLength);
    }
    if (!mask) {
      const docs = order.subarray(offset, offset + limit);
      return { docs, count: docs.length, total: order.length };
    }
    const docs = new Uint16Array(Math.min(limit, order.length));
    let total = 0,
      count = 0;
    for (let i = 0; i < order.length; i++) {
      const d = order[i];
      if (mask[d]) {
        if (total >= offset && count < limit) docs[count++] = d;
        total++;
      }
    }
    return { docs, count, total };
  }

  /** Negative, fractional or non-finite paging, unreachable through the route: follow the original's loops literally. */
  private pickOdd(
    query: string,
    words: Words,
    mask: Uint8Array | null,
    limit: number,
    offset: number,
  ): Pick {
    let order: Uint16Array;
    if (query === "") {
      if (!mask) {
        const docs = this.everyCourse.slice(offset, offset + limit);
        return { docs, count: docs.length, total: this.size };
      }
      order = this.everyCourse.filter((d) => mask[d] === 1);
    } else {
      const total = this.scoreCourses(query, words, mask, this.size);
      order = this.docs.slice(0, total);
      const need = Math.min(total, offset + limit);
      if (need <= 0) return { docs: NONE.docs, count: 0, total };
      if (total > need * 4) {
        const docs = slicePage(order.subarray(0, need), limit, offset);
        return { docs, count: docs.length, total };
      }
    }
    const docs = slicePage(order, limit, offset);
    return { docs, count: docs.length, total: order.length };
  }

  /**
   * Scores every course for the query, keeps those above zero that pass `mask`, and returns how many there are.
   * docs/score[0..min(need, total)) hold the best of them in rank order.
   */
  private scoreCourses(query: string, words: Words, mask: Uint8Array | null, need: number): number {
    const { tier, found, docs, score, size, field } = this;
    const ranked = this.rankWords(this.index, words, this.words, this.combined),
      r = ranked.score,
      { list } = ranked;
    let n = 0,
      waiting = 0;
    this.pending = 0;
    const compactQuery = words.compact;
    if (compactQuery === "") {
      // Every code starts with the empty string, so the original gives every course the code-prefix tier.
      for (let d = 0; d < size; d++)
        if (!mask || mask[d]) {
          docs[n] = d;
          score[n++] = TIER_SCORE[T.codePrefix] + r[d];
        }
      r.fill(0);
    } else {
      const letter = words.whole && query.length === 1 ? this.letterCode(query) : 0;
      let count = 0,
        row: Uint8Array | undefined;
      if (letter) {
        const at = (letter - 1) * size,
          { letterTier } = this;
        for (let d = 0; d < size; d++) {
          const t = letterTier[at + d];
          if (t) {
            tier[d] = t;
            found[count++] = d;
          }
        }
      } else if (words.whole && (row = this.rows.get(query)))
        for (let d = 0; d < size; d++) {
          const t = row[d];
          if (t) {
            tier[d] = t;
            found[count++] = d;
          }
        }
      else if (words.whole) count = this.markWord(query);
      else count = this.markPhrase(query, words, r, mask);
      if (words.whole)
        count = this.markPrefixes(
          words.alnum,
          words.lo[0],
          words.hi[0],
          words.exact[0],
          query.length,
          count,
        );
      if (!words.alnum || !words.whole) count = this.markCompact(compactQuery, query, count);
      for (let i = 0; i < count; i++) {
        const d = found[i],
          x = r[d];
        r[d] = 0;
        if (!mask || mask[d]) {
          docs[n] = d;
          score[n++] = TIER_SCORE[tier[d]] + x;
        }
        tier[d] = 0;
      }
      const { unread, base, bound, pending } = this;
      for (let i = 0; i < pending; i++) {
        const d = unread[i],
          x = r[d];
        if (x === 0) {
          field[d] = 0;
          continue;
        } // a code tier settled it
        r[d] = 0;
        base[d] = x;
        bound[d] = TIER_SCORE[field[d] & 64 ? T.syllabus : T.reference] + x;
        unread[waiting++] = d;
      }
      for (let i = 0, end = ranked.count; i < end; i++) {
        const d = list[i],
          x = r[d];
        if (x !== 0) {
          r[d] = 0;
          if (!mask || mask[d]) {
            docs[n] = d;
            score[n++] = x;
          }
        }
      }
    }
    this.clearWords(words, this.words, this.combined);
    const total = n + waiting,
      sorted = Math.min(need, n);
    sortTop(docs, score, n, sorted);
    if (waiting) this.settle(query, waiting, sorted, Math.min(need, total));
    return total;
  }

  /**
   * Courses that may contain the phrase in their syllabus or references, and are ranked either way. Reads their text best
   * case first, and stops once nobody left could still reach the page.
   */
  private settle(query: string, waiting: number, have: number, need: number): void {
    const { unread, bound, base, field, docs, score } = this;
    const above = (a: number, b: number) => bound[a] > bound[b] || (bound[a] === bound[b] && a < b);
    const sink = (i: number) => {
      const d = unread[i];
      for (;;) {
        let k = 2 * i + 1;
        if (k >= waiting) break;
        if (k + 1 < waiting && above(unread[k + 1], unread[k])) k++;
        if (!above(unread[k], d)) break;
        unread[i] = unread[k];
        i = k;
      }
      unread[i] = d;
    };
    for (let i = (waiting >> 1) - 1; i >= 0; i--) sink(i);
    while (waiting > 0) {
      const d = unread[0];
      if (
        have === need &&
        (need === 0 ||
          bound[d] < score[need - 1] ||
          (bound[d] === score[need - 1] && d > docs[need - 1]))
      )
        break;
      let x = base[d];
      if (field[d] & 64) {
        if (this.syllabusOf(d).includes(query)) x = TIER_SCORE[T.syllabus] + x;
        else if (field[d] & 128) {
          field[d] = 128;
          bound[d] = TIER_SCORE[T.reference] + x;
          sink(0);
          continue;
        }
      } else if (this.referencesOf(d).includes(query)) x = TIER_SCORE[T.reference] + x;
      field[d] = 0;
      unread[0] = unread[--waiting];
      if (waiting) sink(0);
      if (have === need) {
        if (x < score[need - 1] || (x === score[need - 1] && d > docs[need - 1])) continue;
      } else have++;
      let i = have - 1;
      while (i > 0 && (score[i - 1] < x || (score[i - 1] === x && docs[i - 1] > d))) {
        score[i] = score[i - 1];
        docs[i] = docs[i - 1];
        i--;
      }
      score[i] = x;
      docs[i] = d;
    }
    for (let i = 0; i < waiting; i++) field[unread[i]] = 0;
  }

  /** Tiers for a query that is one word: a field contains it exactly when one of the field's words does. */
  private markWord(query: string): number {
    const { index, tier, found, terms } = this,
      { groupAt, groupField, postAt, post } = index;
    if (query.length > index.maxLen) return 0;
    // rankWords loaded this word last
    const many = index.containing(terms);
    let count = 0,
      visited = 0;
    for (let k = 0; k < many; k++) {
      const t = terms[k];
      for (let g = groupAt[t], ge = groupAt[t + 1]; g < ge; g++) {
        const x = FIELD_TIER[groupField[g]];
        if (!x) continue;
        visited += postAt[g + 1] - postAt[g];
        for (let i = postAt[g], e = postAt[g + 1]; i < e; i++) {
          const d = post[i] & DOC_MASK,
            old = tier[d];
          if (old < x) {
            if (old === 0) found[count++] = d;
            tier[d] = x;
          }
        }
      }
    }
    if (visited > 2000) this.rows.set(query, tier.slice(), 0);
    return count;
  }

  private raise(d: number, x: number, count: number): number {
    const old = this.tier[d];
    if (old < x) {
      this.tier[d] = x;
      if (old === 0) this.found[count++] = d;
    }
    return count;
  }

  /** Raises courses whose code or title starts with (or is) a one-word query, given its range of prefix terms. */
  private markPrefixes(
    alnum: boolean,
    lo: number,
    hi: number,
    exact: number,
    n: number,
    count: number,
  ): number {
    if (lo > hi) return count;
    const { titleFirst, titlePerm, titles } = this;
    for (
      let i = lowerBound(titleFirst, titlePerm, lo);
      i < titlePerm.length && titleFirst[titlePerm[i]] <= hi;
      i++
    ) {
      const d = titlePerm[i];
      count = this.raise(d, titles[d].length === n ? T.titleExact : T.titlePrefix, count);
    }
    return alnum ? this.markCodes(lo, hi, exact, count) : count;
  }

  private markCodes(lo: number, hi: number, exact: number, count: number): number {
    const { compactTerm, compactPerm } = this;
    for (
      let i = lowerBound(compactTerm, compactPerm, lo);
      i < compactPerm.length && compactTerm[compactPerm[i]] <= hi;
      i++
    ) {
      const d = compactPerm[i];
      count = this.raise(d, compactTerm[d] === exact ? T.codeExact : T.codePrefix, count);
    }
    return count;
  }

  /** The code tiers for a query whose compact form differs from the query itself. */
  private markCompact(compactQuery: string, query: string, count: number): number {
    const { index, codes, compact, terms, found, tier } = this,
      n = compactQuery.length;
    for (let i = 0; i < count; i++) {
      const d = found[i];
      if (tier[d] === T.code && codes[d].startsWith(query))
        tier[d] = codes[d] === query ? T.codeExact : T.codePrefix;
    }
    if (n > this.maxCompact || compactQuery === "~") return count;
    this.write(index, compactQuery);
    index.load(n);
    if (n === 1) {
      for (let d = 0; d < this.size; d++)
        if (compact[d].includes(compactQuery)) count = this.raise(d, T.code, count);
    } else {
      const many = index.containing(terms),
        { masks, groupAt, groupField, postAt, post } = index;
      for (let k = 0; k < many; k++)
        if (masks[terms[k]] & 2)
          for (let g = groupAt[terms[k]]; g < groupAt[terms[k] + 1]; g++)
            if (groupField[g] === 1)
              for (let i = postAt[g]; i < postAt[g + 1]; i++)
                count = this.raise(post[i] & DOC_MASK, T.code, count);
    }
    return index.lo <= index.hi ? this.markCodes(index.lo, index.hi, index.exact, count) : count;
  }

  /**
   * Tiers for a query with separators. Between separators it needs whole words, at its open ends a word's tail or head.
   * The rarest of those narrows the courses and fields; the text itself decides.
   */
  private markPhrase(
    query: string,
    words: Words,
    r: Float64Array,
    mask: Uint8Array | null,
  ): number {
    const { index, field, mask2, found, tier, terms, size } = this,
      { groupAt, postAt } = index,
      W = words.text.length;
    if (query.includes(SENTINEL)) return 0;
    const picks: { lo: number; hi: number; cost: number }[] = [];
    for (let i = 0; i < W; i++) {
      const open = i === 0 && !words.before,
        last = i === W - 1 && !words.after,
        u = words.id[i];
      if (open) continue;
      const lo = last ? words.lo[u] : words.exact[u],
        hi = last ? words.hi[u] : words.exact[u];
      if (lo < 0 || lo > hi) return 0;
      picks.push({ lo, hi, cost: postAt[groupAt[hi + 1]] - postAt[groupAt[lo]] });
    }
    if (picks.length > 1) picks.sort((a, b) => a.cost - b.cost);
    let count = 0;
    if (picks.length) count = this.markFields(picks[0].lo, picks[0].hi, field, found, 0);
    else if (words.text[0].length === 1)
      for (; count < size; count++) {
        field[count] = 255;
        found[count] = count;
      }
    if (!words.before && words.text[0].length > 1 && (picks.length === 0 || count > 4)) {
      // the first word may be the end of a longer one: its terms are scattered, not a run of ids
      const tails = this.findTails(words.text[0]),
        first = picks.length === 0;
      for (let i = 0; i < tails; i++)
        count = this.markFields(
          terms[i],
          terms[i],
          first ? field : mask2,
          first ? found : null,
          count,
        );
      if (!first) count = this.intersect(count);
    }
    for (let k = 1; k < picks.length && count > 4 && picks[k].cost < count * 100; k++) {
      this.markFields(picks[k].lo, picks[k].hi, mask2, null, 0);
      count = this.intersect(count);
    }
    const { unread } = this;
    let w = 0,
      late = 0;
    for (let i = 0; i < count; i++) {
      const d = found[i],
        bits = field[d];
      if (mask && !mask[d]) {
        field[d] = 0;
        continue;
      }
      const x = bits & 47 ? this.verify(d, bits, query) : 0;
      if (x) {
        field[d] = 0;
        tier[d] = x;
        found[w++] = d;
        continue;
      }
      if (r[d] !== 0) {
        field[d] = bits & 192;
        if (field[d]) unread[late++] = d;
        continue;
      }
      // Not ranked: whether it counts at all depends on the text.
      field[d] = 0;
      const y =
        bits & 64 && this.syllabusOf(d).includes(query)
          ? T.syllabus
          : bits & 128 && this.referencesOf(d).includes(query)
            ? T.reference
            : 0;
      if (y) {
        tier[d] = y;
        found[w++] = d;
      }
    }
    this.pending = late;
    return w;
  }

  /** Keeps the courses that also have a field in common with mask2, and clears it. */
  private intersect(count: number): number {
    const { field, mask2, found } = this;
    let n = 0;
    for (let i = 0; i < count; i++) {
      const d = found[i];
      field[d] &= mask2[d];
      if (field[d]) found[n++] = d;
    }
    mask2.fill(0);
    return n;
  }

  /** Terms ending in `word` (2+ characters), into this.terms. */
  private findTails(word: string): number {
    const { index, terms } = this,
      n = word.length;
    if (n > index.maxLen) return 0;
    this.write(index, word);
    index.load(n);
    const many = index.containing(terms),
      { off, lens, codes, q } = index;
    let w = 0;
    for (let k = 0; k < many; k++) {
      const t = terms[k],
        end = off[t] + lens[t];
      let j = 1;
      while (j <= n && codes[end - n + j - 1] === q[j]) j++;
      if (j > n) terms[w++] = t;
    }
    return w;
  }

  private markFields(
    lo: number,
    hi: number,
    out: Uint8Array,
    list: Uint16Array | null,
    count: number,
  ): number {
    const { groupAt, groupField, postAt, post } = this.index;
    for (let g = groupAt[lo], ge = groupAt[hi + 1]; g < ge; g++) {
      const bit = 1 << groupField[g];
      for (let i = postAt[g], e = postAt[g + 1]; i < e; i++) {
        const d = post[i] & DOC_MASK;
        if (list !== null && out[d] === 0) list[count++] = d;
        out[d] |= bit;
      }
    }
    return count;
  }

  /** The tiers that can be checked against short text. */
  private verify(d: number, fields: number, query: string): number {
    const title = this.titles[d],
      at = fields & 4 ? title.indexOf(query) : -1;
    if (at === 0) return title.length === query.length ? T.titleExact : T.titlePrefix;
    if (fields & 1 && query.length <= this.maxCode && this.codes[d].includes(query)) return T.code;
    if (at > 0) return T.title;
    if (fields & 8 && this.s.departments[this.group[d]].includes(query)) return T.department;
    if (fields & 32 && this.s.tags[this.tagId[d]].includes(query)) return T.tag;
    return 0;
  }

  private syllabusOf(d: number): string {
    return this.syllabus[d] ?? this.readText(d, this.syllabus);
  }
  private referencesOf(d: number): string {
    return this.references[d] ?? this.readText(d, this.references);
  }
  /** Lowers both long texts from the index bytes, not from this.courses: callers hold those objects and may have changed them. */
  private readText(d: number, from: (string | undefined)[]): string {
    const c = this.parse(d);
    this.courses[d] ??= c;
    this.syllabus[d] = lower(c.syllabus);
    this.references[d] = lower(c.references);
    return from[d]!;
  }

  /* ------------------------------------------------------------------ words */

  /** 1-based position in the alphabet, 0 when no indexed text has this character. */
  private letterCode(letter: string): number {
    const c = letter.charCodeAt(0),
      k = c < 256 ? this.codeOf[c] : (this.rareCodes.get(letter) ?? 255);
    return k === 255 ? 0 : k;
  }

  private write(index: TextIndex, word: string): void {
    const { q } = index,
      { codeOf } = this;
    for (let i = 0; i < word.length; i++) {
      const c = word.charCodeAt(i);
      q[i + 1] = c < 256 ? codeOf[c] : (this.rareCodes.get(word[i]) ?? 255);
    }
  }

  private rankWord(index: TextIndex, word: string, out: WordScores): void {
    wipe(out);
    out.lo = 1;
    out.hi = 0;
    out.exact = -1;
    out.word = word;
    if (word.length > index.maxLen + 2 || word.length > MAX_WORD) return;
    this.write(index, word);
    index.load(word.length);
    index.rankCached(word, out);
    out.lo = index.lo;
    out.hi = index.hi;
    out.exact = index.exact;
  }

  /**
   * rankWords for very long queries, in constant memory: one running sum per course instead of one vector per word. The
   * sums are the same, because a word that misses a course adds nothing to it.
   */
  private rankMany(
    index: TextIndex,
    words: Words,
    pool: WordScores[],
    combined: WordScores,
  ): WordScores {
    const { distinct, id } = words,
      { score, list } = combined,
      one = (pool[0] ??= index.newScores()),
      hits = new Uint32Array(score.length);
    let next = 0,
      count = 0,
      all = 0;
    for (const u of id) {
      if (one.word !== distinct[u]) this.rankWord(index, distinct[u], one);
      const first = u === next;
      if (first) {
        next++;
        words.lo[u] = one.lo;
        words.hi[u] = one.hi;
        words.exact[u] = one.exact;
      }
      for (let i = 0; i < one.count; i++) {
        const d = one.list[i];
        if (hits[d] === 0) list[count++] = d;
        score[d] += one.score[d];
        if (first && ++hits[d] === distinct.length) all++;
      }
    }
    let kept = 0;
    for (let i = 0; i < count; i++) {
      const d = list[i];
      if (all && hits[d] < distinct.length) score[d] = 0;
      else {
        score[d] *= hits[d];
        list[kept++] = d;
      }
    }
    combined.count = kept;
    return combined;
  }

  /** Scores every distinct word, then combines them: all words, or failing that any word. Fills words.lo/hi/exact. */
  private rankWords(
    index: TextIndex,
    words: Words,
    pool: WordScores[],
    combined: WordScores,
  ): WordScores {
    const { distinct, id } = words,
      U = distinct.length,
      W = id.length;
    if (U === 0) return combined;
    if (U > KEPT_WORDS) return this.rankMany(index, words, pool, combined);
    let least = 0;
    for (let u = 0; u < U; u++) {
      const out = (pool[u] ??= index.newScores()),
        word = distinct[u];
      // While someone types, all words but the last stay the same and keep their slot.
      if (out.word !== word || W === 1) this.rankWord(index, word, out);
      words.lo[u] = out.lo;
      words.hi[u] = out.hi;
      words.exact[u] = out.exact;
      if (out.count < pool[least].count) least = u;
    }
    if (W === 1) return pool[0];
    const driver = pool[least],
      { score, list } = combined;
    let count = 0;
    all: for (let i = 0; i < driver.count; i++) {
      const d = driver.list[i];
      let sum = 0;
      for (let w = 0; w < W; w++) {
        const x = pool[id[w]].score[d];
        if (x === 0) continue all;
        sum += x;
      }
      score[d] = sum * U;
      list[count++] = d;
    }
    if (count === 0)
      for (let u = 0; u < U; u++)
        for (let i = 0; i < pool[u].count; i++) {
          const d = pool[u].list[i];
          if (score[d] !== 0) continue;
          let sum = 0,
            hits = 0;
          for (let w = 0; w < W; w++) sum += pool[id[w]].score[d];
          for (let v = 0; v < U; v++) if (pool[v].score[d] !== 0) hits++;
          score[d] = sum * hits;
          list[count++] = d;
        }
    combined.count = count;
    return combined;
  }

  /** Resets what the last query used. Slots of a multi-word query keep their word for the next one. */
  private clearWords(words: Words, pool: WordScores[], combined: WordScores): void {
    if (words.id.length === 1) wipe(pool[0]);
    else wipe(combined);
  }

  /* ------------------------------------------------------------------ degrees */

  /** False when no degree can match directly, judged by the words the query needs. Allowed to be wrong the other way. */
  private degreeMayContain(words: Words, compactQuery: string): boolean {
    if (compactQuery === "" || this.slugFirst.has(compactQuery[0])) return true;
    if (words.whole)
      return (
        words.text[0].length === 1 ||
        (words.text[0].length <= this.degreeIndex.maxLen &&
          this.degreeIndex.containing(this.terms) > 0)
      );
    for (let i = 0; i < words.id.length; i++) {
      const open = i === 0 && !words.before,
        last = i === words.id.length - 1 && !words.after,
        u = words.id[i];
      if (!open && (last ? words.lo[u] > words.hi[u] : words.exact[u] < 0)) return false;
    }
    return true;
  }

  private pickDegrees(query: string, words: Words, limit: number, offset: number): Pick {
    if (query === "") {
      const docs = this.everyDegree.slice(offset, offset + limit);
      return { docs, count: docs.length, total: this.everyDegree.length };
    }
    const { degreeText, docs, score } = this,
      compactQuery = words.compact;
    const r = this.rankWords(this.degreeIndex, words, this.degreeWords, this.degreeCombined).score;
    let n = 0;
    const direct = this.degreeMayContain(words, compactQuery);
    for (let i = 0; i < degreeText.length; i++) {
      const e = degreeText[i];
      let x = 0;
      if (!direct) {
      } else if (e.slug === query || e.slugCompact === compactQuery) x = 80000;
      else if (e.title === query) x = 60000;
      else if (e.slug.startsWith(query) || e.slugCompact.startsWith(compactQuery)) x = 40000;
      else if (e.title.startsWith(query)) x = 30000;
      else if (e.title.includes(query)) x = 20000;
      else if (e.department.includes(query)) x = 10000;
      x += r[i];
      if (x > 0) {
        docs[n] = i;
        score[n++] = x;
      }
    }
    this.clearWords(words, this.degreeWords, this.degreeCombined);
    sortTop(docs, score, n, n);
    const picked = docs.subarray(0, n).slice(offset, offset + limit);
    return { docs: picked, count: picked.length, total: n };
  }
}

/* -------------------------------------------------------------------- helpers */

const KEPT_WORDS = 24;
/** What page() and body() charged for a cached query. */
const weigh = (e: Entry) =>
  e.pages.reduce(
    (n, p) => n + 300 + 10 * p.courses.count + (p.body?.length ?? 0),
    200 + (e.order?.byteLength ?? 0),
  );
/** Empties a slot, or forgets that it holds a word. */
function wipe(x: WordScores): void {
  if (x.count > 200) x.score.fill(0);
  else for (let i = 0; i < x.count; i++) x.score[x.list[i]] = 0;
  x.count = 0;
  x.word = "";
}

const MISSING = 65535; // stands for the `undefined` items the original returns for negative or fractional offsets
const count = (n: number) => {
  const a = new Uint16Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
};
const isPlain = (x: number) => Number.isSafeInteger(x) && x >= 0;

function slicePage(order: Uint16Array, limit: number, offset: number): Uint16Array {
  const out: number[] = [];
  for (let i = offset; i < order.length && out.length < limit; i++) out.push(order[i] ?? MISSING);
  return Uint16Array.from(out);
}

interface Words {
  text: string[];
  distinct: string[];
  id: number[];
  /** A separator precedes the first word / follows the last one. */
  before: boolean;
  after: boolean;
  /** The query is exactly one word. */
  whole: boolean;
  /** Only ASCII letters, digits and separators. */
  alnum: boolean;
  /** See compactOf. */
  compact: string;
  lo: number[];
  hi: number[];
  exact: number[];
}

export function parseWords(q: string): Words {
  const text: string[] = [];
  let start = -1,
    alnum = true,
    ascii = true;
  for (let i = 0; i < q.length; i++) {
    const c = q.charCodeAt(i);
    if (c > 127) {
      ascii = false;
      break;
    }
    const k = ASCII[c];
    if (k === 1) {
      if (start >= 0) {
        text.push(q.slice(start, i));
        start = -1;
      }
    } else {
      if (start < 0) start = i;
      if (k === 0) alnum = false;
    }
  }
  let before: boolean, after: boolean;
  if (ascii) {
    if (start >= 0) text.push(start === 0 ? q : q.slice(start));
    before = q !== "" && ASCII[q.charCodeAt(0)] === 1;
    after = q !== "" && ASCII[q.charCodeAt(q.length - 1)] === 1;
  } else {
    alnum = false;
    text.length = 0;
    const parts = q.split(SEPARATOR);
    before = parts[0] === "";
    after = parts[parts.length - 1] === "";
    for (const p of parts) if (p) text.push(p);
  }
  let distinct = text,
    id = ONE;
  if (text.length !== 1) {
    distinct = [];
    id = [];
    const seen = text.length > 8 ? new Map<string, number>() : null;
    for (const w of text) {
      let u = seen ? (seen.get(w) ?? -1) : distinct.indexOf(w);
      if (u < 0) {
        u = distinct.length;
        distinct.push(w);
        seen?.set(w, u);
      }
      id.push(u);
    }
  }
  return {
    text,
    distinct,
    id,
    before,
    after,
    whole: text.length === 1 && !before && !after,
    alnum,
    compact: "",
    lo: [],
    hi: [],
    exact: [],
  };
}
const ONE = [0];

function lowerBound(key: Uint16Array, perm: Uint16Array, x: number): number {
  let lo = 0,
    hi = perm.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (key[perm[m]] < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** Puts the `need` best of docs/score[0..n) first, ordered by score descending, then document ascending. */
function sortTop(docs: Uint16Array, score: Float64Array, n: number, need: number): void {
  if (need < n) {
    let lo = 0,
      hi = n - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (before(docs, score, m, lo)) swap(docs, score, m, lo);
      if (before(docs, score, hi, lo)) swap(docs, score, hi, lo);
      if (before(docs, score, hi, m)) swap(docs, score, hi, m);
      const ps = score[m],
        pd = docs[m];
      let i = lo,
        j = hi;
      while (i <= j) {
        while (score[i] > ps || (score[i] === ps && docs[i] < pd)) i++;
        while (score[j] < ps || (score[j] === ps && docs[j] > pd)) j--;
        if (i <= j) {
          swap(docs, score, i, j);
          i++;
          j--;
        }
      }
      if (need <= j) hi = j;
      else if (need >= i) lo = i;
      else break;
    }
  }
  sortRange(docs, score, 0, need - 1);
}
function sortRange(docs: Uint16Array, score: Float64Array, lo: number, hi: number): void {
  while (hi - lo > 16) {
    const m = (lo + hi) >> 1;
    if (before(docs, score, m, lo)) swap(docs, score, m, lo);
    if (before(docs, score, hi, lo)) swap(docs, score, hi, lo);
    if (before(docs, score, hi, m)) swap(docs, score, hi, m);
    const ps = score[m],
      pd = docs[m];
    let i = lo,
      j = hi;
    while (i <= j) {
      while (score[i] > ps || (score[i] === ps && docs[i] < pd)) i++;
      while (score[j] < ps || (score[j] === ps && docs[j] > pd)) j--;
      if (i <= j) {
        swap(docs, score, i, j);
        i++;
        j--;
      }
    }
    if (j - lo < hi - i) {
      sortRange(docs, score, lo, j);
      lo = i;
    } else {
      sortRange(docs, score, i, hi);
      hi = j;
    }
  }
  for (let i = lo + 1; i <= hi; i++) {
    const s = score[i],
      d = docs[i];
    let j = i - 1;
    while (j >= lo && (score[j] < s || (score[j] === s && docs[j] > d))) {
      score[j + 1] = score[j];
      docs[j + 1] = docs[j];
      j--;
    }
    score[j + 1] = s;
    docs[j + 1] = d;
  }
}
const before = (docs: Uint16Array, score: Float64Array, a: number, b: number) =>
  score[a] > score[b] || (score[a] === score[b] && docs[a] < docs[b]);
function swap(docs: Uint16Array, score: Float64Array, a: number, b: number): void {
  const s = score[a],
    d = docs[a];
  score[a] = score[b];
  docs[a] = docs[b];
  score[b] = s;
  docs[b] = d;
}

function isAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return false;
  return true;
}
function putAscii(out: Uint8Array, at: number, s: string): number {
  for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  return at + s.length;
}
