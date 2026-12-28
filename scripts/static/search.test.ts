import { expect, test } from "bun:test";
import { generalSearch, type GeneralSearchOptions } from "@/lib/catalogue/search";
import { getAllCourseSummaries } from "@/lib/courses";
import { getAllDegreeSummaries } from "@/lib/degrees";
import { buildIndex } from "./ranked/build";
import { RankedSearch } from "./ranked/engine";
import { hits, index, prepare } from "./search/core.js";
import { pack, unpack } from "./search/payload.js";

const data = { courses: getAllCourseSummaries(), degrees: getAllDegreeSummaries() };
const engine = new RankedSearch(buildIndex().buffer);
const queries = [
  "",
  " ",
  "x",
  "A",
  "B.Tech",
  "IIE 4301",
  "  MA T2122 ",
  "project-work",
  "thermodynmics",
  "CPS",
  "4292",
  "software",
  "++",
  "?q=test",
  "\0",
  "UNLIKELY-MISS-9234",
  "数学",
  "  signal processing  ",
  "-",
  "Mathematics & Computing",
  "optical fibers",
  "Computer science",
  "artificial intelligence",
  "engineering",
  "AI",
  "btech-cse",
  "health",
  "engineering math",
  "elective",
  "ll a",
  "a".repeat(300),
];
for (const { code, title } of data.courses.filter((_, i) => i % 19 === 0))
  queries.push(code.replace(" ", ""), title.slice(0, 8));

test("compact browser data and the background trie preserve substring matches in catalogue order", () => {
  const payload = unpack(JSON.parse(pack(data)));
  expect(payload).toEqual(data);
  const scan = prepare(payload),
    trie = index(prepare(payload));
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  const all = [...data.courses, ...data.degrees];
  for (const q of queries) {
    const word = normalize(q);
    const expected = word
      ? all
          .filter((row) =>
            ["slug" in row ? row.slug : row.code, row.title, row.department].some((field) =>
              normalize(field).includes(word),
            ),
          )
          .slice(0, 30)
      : [];
    expect(hits(scan, q)).toEqual(expected);
    expect(hits(trie, q)).toEqual(expected);
  }
});
test("local ranking matches the reference for filtered, fuzzy, paged and repeated searches", () => {
  const filters: GeneralSearchOptions[] = [
    {},
    { department: "computer" },
    { tag: "core", branch: "cps" },
    { type: "courses" },
    { type: "degrees" },
    { offset: 3, limit: 7 },
    { limit: 1 },
    { limit: 100, offset: 1000 },
    { tag: "elective" },
    { branch: "Math" },
    { department: "chem", offset: 2, limit: 3 },
  ];
  for (const [i, q] of [undefined, ...queries].entries()) {
    for (const type of ["all", "courses", "degrees"] as const) {
      const options = { type, q, ...filters[i % filters.length] };
      const expected = generalSearch(options);
      expect(engine.search(options)).toEqual(expected);
      expect(engine.search(options)).toEqual(expected);
    }
  }
}, 30000);
