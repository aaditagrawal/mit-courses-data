// Layout of index.bin, shared by the generator (build.ts) and the reader (engine.ts).
// Little endian, every section 8-byte aligned. Header: magic, version, course count, section count, then (offset, bytes) pairs.
export const MAGIC = 0x4d495453,
  VERSION = 2;
export const DOC_BITS = 11,
  DOC_MASK = (1 << DOC_BITS) - 1,
  TF_OVERFLOW = 31;
export const SECTIONS = [
  "strings", // JSON: alphabet, departments, branches, tag lists, titles, codes, degrees
  "courseJson",
  "courseOff",
  "degreeJson",
  "degreeOff",
  "group",
  "tagId",
  "titleFirst",
  "titlePerm",
  "compactTerm",
  "compactPerm",
  "letterTier",
  "cTermCodes",
  "cTermLen",
  "cTermFields",
  "cDf",
  "cPostings",
  "cOverflow",
  "cGramCount",
  "cFieldLen",
  "cAvg",
  "dTermCodes",
  "dTermLen",
  "dTermFields",
  "dDf",
  "dPostings",
  "dOverflow",
  "dGramCount",
  "dFieldLen",
  "dAvg",
] as const;
export type Section = (typeof SECTIONS)[number];
/** Containment tiers, stored as small codes. Index into TIER_SCORE. */
export const T = {
  none: 0,
  reference: 1,
  syllabus: 2,
  tag: 3,
  department: 4,
  title: 5,
  code: 6,
  titlePrefix: 7,
  titleExact: 8,
  codePrefix: 9,
  codeExact: 10,
};
export const TIER_SCORE = [0, 250, 1000, 5000, 10000, 20000, 30000, 40000, 60000, 80000, 100000];
// course index fields: code, codeCompact, title, department, branchFile, tags, syllabus, references
export const FIELD_TIER = [
  T.code,
  T.code,
  T.title,
  T.department,
  T.none,
  T.tag,
  T.syllabus,
  T.reference,
];
export const COURSE_BOOST = [12, 12, 7, 3, 2, 3, 1, 0.5];
export const DEGREE_BOOST = [5, 5, 8, 3];
export interface Strings {
  alphabet: string;
  /** One per (department, branchFile) pair, lowercased. */
  departments: string[];
  branches: string[];
  /** Sentinel-joined, lowercased. */
  tags: string[];
  titles: string;
  codes: string;
  compact: string;
  degrees: { slug: string; title: string; department: string }[];
}
