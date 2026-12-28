import { expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { GET as getCourses } from "@/app/api/v1/courses/route";
import { GET as getDegrees } from "@/app/api/v1/degrees/route";
import { GET as getSearch } from "@/app/api/v1/search/route";
import { getAllCourseSummaries } from "@/lib/courses";
import { getAllDegreeSummaries } from "@/lib/degrees";
import { handleApi } from "./api";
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
test("ranked search and paginated lists agree byte for byte with the Next API on fresh and cached queries", async () => {
  const filters = [
    "",
    "&department=computer",
    "&tag=core&branch=cps",
    "&type=courses",
    "&type=degrees",
    "&offset=3&limit=7",
    "&limit=1.5&offset=-3",
    "&limit=900&offset=1000",
    "&tag=elective",
    "&type=unknown",
  ];
  for (const [resource, get] of [
    ["search", getSearch],
    ["courses", getCourses],
    ["degrees", getDegrees],
  ] as const) {
    const cases = [
      "",
      "?offset=0",
      "?q=&limit=1",
      "??q=test",
      "?q=CS&q=EE&limit=bad",
      "?q=project&offset=3.5",
      "?q=10%25",
      "?q=%F0%9F%91%80",
    ];
    for (const [i, q] of queries.entries())
      cases.push("?q=" + encodeURIComponent(q) + filters[i % filters.length]);
    for (const params of cases) {
      const req = new NextRequest("https://example.org/api/v1/" + resource + params);
      const expected = await (await get(req)).text();
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await handleApi(engine, req);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe(expected);
      }
    }
  }
}, 30000);
test("discovery, detail handlers, not-found responses, CORS, HEAD and redirects", async () => {
  for (const path of [
    "",
    "/search",
    "/courses",
    "/degrees",
    "/departments",
    "/courses/MAT%202122",
    "/courses/MAT%25202122",
    "/degrees/btech-cse",
    "/departments/cps",
  ]) {
    const req = (method: string) =>
      handleApi(engine, new Request("https://example.org/api/v1" + path, { method }));
    const get = await req("GET");
    expect(get.status).toBe(200);
    expect(get.headers.get("access-control-allow-origin")).toBe("*");
    expect((await get.json()).data).toBeDefined();
    const head = await req("HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect((await req("OPTIONS")).status).toBe(204);
    expect((await req("POST")).status).toBe(405);
  }
  for (const path of [
    "courses/missing",
    "degrees/missing",
    "departments/missing",
    "search/extra",
    "extra",
  ]) {
    const res = await handleApi(engine, new Request("https://example.org/api/v1/" + path));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
  }
  const redir = await handleApi(engine, new Request("https://example.org/api/v1/courses/?limit=1"));
  expect(redir.status).toBe(308);
  expect(redir.headers.get("location")).toBe("https://example.org/api/v1/courses?limit=1");
  expect(
    (await handleApi(engine, new Request("https://example.org/api/v1/courses/%ZZ"))).status,
  ).toBe(400);
});
