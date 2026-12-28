// Generates index.bin from the original data. The inverted index comes out of a real MiniSearch instance, so term order
// (which decides floating-point accumulation order), frequencies, field lengths and averages are the original's own.
import MiniSearch from "minisearch";
import { getAllCourses } from "@/lib/courses";
import { getAllDegreeSummaries } from "@/lib/degrees";
import {
  SENTINEL,
  compactSearchText,
  courseDocumentId,
  normalizeSearchText,
} from "@/lib/api/corpus";
import {
  DOC_BITS,
  DOC_MASK,
  FIELD_TIER,
  MAGIC,
  SECTIONS,
  Section,
  Strings,
  TF_OVERFLOW,
  VERSION,
} from "./format";

const need = (ok: boolean, why: string) => {
  if (!ok) throw new Error("index build: " + why);
};
const treeFor = (index: any) => index._index;
const id = (m: Map<string, number>, k: string) => {
  if (!m.has(k)) m.set(k, m.size);
  return m.get(k)!;
};
const split = (s: string) => s.split(/[\n\r\p{Z}\p{P}]+/u);
const align = (x: number) => (x + 7) & ~7;
export function buildIndex() {
  const courses = getAllCourses(),
    degrees = getAllDegreeSummaries(),
    N = courses.length;
  need(N <= DOC_MASK, `at most ${DOC_MASK} courses fit in ${DOC_BITS} bits`);
  need(
    new Set(courses.map((c) => courseDocumentId(c.code))).size === N,
    "course ids must be unique",
  );

  const courseFields = [
    "code",
    "codeCompact",
    "title",
    "department",
    "branchFile",
    "tags",
    "syllabus",
    "references",
  ];
  const degreeFields = ["slug", "slugCompact", "title", "department"];
  const courseIndex = new MiniSearch<any>({ fields: courseFields, storeFields: ["id"] });
  courseIndex.addAll(
    courses.map((c) => ({
      id: courseDocumentId(c.code),
      code: c.code,
      codeCompact: compactSearchText(c.code),
      title: c.title,
      department: c.department,
      branchFile: c.branchFile,
      tags: c.tags?.join(" ") ?? "",
      syllabus: c.syllabus?.join(" ") ?? "",
      references: c.references?.join(" ") ?? "",
    })),
  );
  const degreeIndex = new MiniSearch<any>({ fields: degreeFields, storeFields: ["id"] });
  degreeIndex.addAll(
    degrees.map((d) => ({
      id: `degree:${d.slug}`,
      slug: d.slug,
      slugCompact: compactSearchText(d.slug),
      title: d.title,
      department: d.department,
    })),
  );

  type Tree = Map<string, any>;
  /** Depth-first in Map key order: the order fuzzySearch reports. TreeIterator (prefix matches) walks the exact reverse. */
  function terms(tree: Tree, prefix = "", out: [string, Map<number, Map<number, number>>][] = []) {
    for (const [k, v] of tree) {
      if (k === "") out.push([prefix, v]);
      else terms(v, prefix + k, out);
    }
    return out;
  }
  // MiniSearch exposes these maps only on its instance, not on its public type.
  // Check the iteration order and dimensions before emitting a new index.
  const cTerms = terms(treeFor(courseIndex)._tree),
    dTerms = terms(treeFor(degreeIndex)._tree);
  need(cTerms.length < 65536, "term ids are 16 bit");
  need(
    [...treeFor(courseIndex)]
      .map(([t]: any) => t)
      .toReversed()
      .join("\n") === cTerms.map((t) => t[0]).join("\n"),
    "prefix order must be the reverse of fuzzy order",
  );

  const alnum = "0123456789abcdefghijklmnopqrstuvwxyz";
  const others = [...new Set([...cTerms, ...dTerms].flatMap(([t]) => t.split("")))]
    .filter((c) => !alnum.includes(c))
    .toSorted();
  const alphabet = alnum + others.join("");
  need(alphabet.length < 250, "alphabet is 8 bit");

  const u8 = (a: ArrayLike<number>) => {
    need(
      Array.from(a).every((x) => x >= 0 && x < 256),
      "u8 range",
    );
    return Uint8Array.from(a);
  };
  const u16 = (a: ArrayLike<number>) => {
    need(
      Array.from(a).every((x) => x >= 0 && x < 65536),
      "u16 range",
    );
    return Uint16Array.from(a);
  };
  const enc = new TextEncoder();
  function fragments<T>(items: T[]) {
    const parts = items.map((x) => enc.encode(JSON.stringify(x))),
      off = [0];
    for (const p of parts) off.push(off.at(-1)! + p.length);
    return { json: Buffer.concat(parts), off: Uint32Array.from(off) };
  }
  /** Separator-framed term codes, a field mask per term, one document frequency per set bit, then doc | (tf-1) << 11. */
  function pack(list: typeof cTerms, fields: number, docs: number, index: any) {
    const codes = [0],
      lens: number[] = [],
      masks: number[] = [],
      df: number[] = [],
      post: number[] = [],
      overflow: number[] = [];
    for (const [term, data] of list) {
      for (let i = 0; i < term.length; i++) codes.push(alphabet.indexOf(term[i]) + 1);
      codes.push(0);
      lens.push(term.length);
      let mask = 0;
      for (let f = 0; f < fields; f++) {
        const freqs = data.get(f);
        if (!freqs) continue;
        mask |= 1 << f;
        df.push(freqs.size);
        let last = -1;
        for (const [doc, tf] of freqs) {
          need(doc > last, "postings must be in document order");
          last = doc;
          if (tf > TF_OVERFLOW) overflow.push(post.length, tf);
          post.push(doc | (Math.min(tf - 1, TF_OVERFLOW) << DOC_BITS));
        }
      }
      masks.push(mask);
    }
    const len: number[] = [];
    for (let f = 0; f < fields; f++)
      for (let d = 0; d < docs; d++) len.push(index._fieldLength.get(d)[f]);
    need(index._documentCount === docs, "document count");
    // How many positions fall under each trigram key of text-index.ts: 38 classes, everything beyond 0-9a-z in the last one.
    const grams = new Uint32Array(38 ** 3),
      k = codes.map((x) => Math.min(x, 37));
    for (let i = 1; i < k.length - 1; i++)
      if (k[i]) grams[(k[i - 1] * 38 + k[i]) * 38 + k[i + 1]]++;
    return {
      grams: u16(grams),
      codes: u8(codes),
      lens: u8(lens),
      masks: u8(masks),
      df: u16(df),
      post: u16(post),
      overflow: Uint32Array.from(overflow),
      len: u16(len),
      avg: Float64Array.from(index._avgFieldLength),
    };
  }
  const c = pack(cTerms, 8, N, courseIndex),
    d = pack(dTerms, 4, degrees.length, degreeIndex);

  const pairs = new Map<string, number>(),
    tagLists = new Map<string, number>();
  const group = courses.map((x) =>
    id(pairs, normalizeSearchText(x.department) + "\n" + x.branchFile.toLowerCase()),
  );
  const tagId = courses.map((x) => id(tagLists, x.tags?.join(SENTINEL).toLowerCase() ?? ""));
  const titles = courses.map((x) => normalizeSearchText(x.title)),
    codes = courses.map((x) => normalizeSearchText(x.code)),
    compact = courses.map((x) => compactSearchText(x.code));
  for (const s of [...titles, ...codes]) need(!s.includes("\n"), "newline in a title or code");
  need(compact.every(Boolean), "every code needs an alphanumeric character");

  const termId = new Map(cTerms.map(([t], i) => [t, i]));
  // 65535: the title starts with punctuation, so no single word can be a prefix of it
  const titleFirst = titles.map((t) => {
    const w = split(t)[0];
    return w === "" ? 65535 : termId.get(w)!;
  });
  const compactTerm = compact.map((x) => termId.get(x)!);
  const perm = (key: number[]) =>
    courses.map((_, i) => i).toSorted((a, b) => key[a] - key[b] || a - b);

  // Single characters sit in up to half of all postings, so their containment tiers are precomputed.
  const letterTier = new Uint8Array(alphabet.length * N);
  for (const [t, data] of cTerms)
    for (const letter of new Set(t))
      for (const [f, docs] of data)
        for (const doc of docs.keys()) {
          const at = alphabet.indexOf(letter) * N + doc;
          if (letterTier[at] < FIELD_TIER[f]) letterTier[at] = FIELD_TIER[f];
        }

  const pairKeys = [...pairs.keys()].map((k) => k.split("\n"));
  const strings: Strings = {
    alphabet,
    departments: pairKeys.map((p) => p[0]),
    branches: pairKeys.map((p) => p[1]),
    tags: [...tagLists.keys()],
    titles: titles.join("\n"),
    codes: codes.join("\n"),
    compact: compact.join("\n"),
    degrees,
  };
  const cj = fragments(courses),
    dj = fragments(degrees);
  const sections = {
    strings: enc.encode(JSON.stringify(strings)),
    courseJson: cj.json,
    courseOff: cj.off,
    degreeJson: dj.json,
    degreeOff: dj.off,
    group: u8(group),
    tagId: u8(tagId),
    titleFirst: u16(titleFirst),
    titlePerm: u16(perm(titleFirst)),
    compactTerm: u16(compactTerm),
    compactPerm: u16(perm(compactTerm)),
    letterTier,
    cTermCodes: c.codes,
    cTermLen: c.lens,
    cTermFields: c.masks,
    cDf: c.df,
    cPostings: c.post,
    cOverflow: c.overflow,
    cGramCount: c.grams,
    cFieldLen: c.len,
    cAvg: c.avg,
    dTermCodes: d.codes,
    dTermLen: d.lens,
    dTermFields: d.masks,
    dDf: d.df,
    dPostings: d.post,
    dOverflow: d.overflow,
    dGramCount: d.grams,
    dFieldLen: d.len,
    dAvg: d.avg,
  } satisfies Record<Section, ArrayBufferView>;
  const headBytes = 16 + SECTIONS.length * 8;
  let at = align(headBytes);
  const head = [MAGIC, VERSION, N, SECTIONS.length];
  for (const s of SECTIONS) {
    head.push(at, sections[s].byteLength);
    at = align(at + sections[s].byteLength);
  }
  const out = new Uint8Array(at);
  out.set(new Uint8Array(Uint32Array.from(head).buffer));
  SECTIONS.forEach((s, i) => {
    const v = sections[s];
    out.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), head[4 + i * 2]);
  });
  return out;
}
