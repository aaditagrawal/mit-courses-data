import { beforeAll, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { getAllCourses, getAllCourseSummaries } from "@/lib/courses";
import { getAllDegreeSummaries } from "@/lib/degrees";
import { unpack } from "./search/payload.js";
import { RankedSearch } from "./ranked/engine";

const root = "out/public";
const read = (file: string) => readFileSync(root + "/" + file, "utf8");
const catalog = getAllCourses(),
  degrees = getAllDegreeSummaries();

beforeAll(async () => {
  const build = Bun.spawn(["bun", "run", "workers:build"], {
    stdout: "inherit",
    stderr: "inherit",
  });
  expect(await build.exited).toBe(0);
}, 120000);

test("every catalogue record is rendered and every internal document or asset link resolves", () => {
  const files = new Set(new Bun.Glob("**/*").scanSync({ cwd: root, onlyFiles: true }));
  const html = Array.from(files).filter((f) => f.endsWith(".html"));
  const expected = [
    "index",
    "degree",
    "explore",
    "api-docs",
    "mini-projects",
    "project-work",
    "project-work-honours",
    "404",
    "course/404",
    ...catalog.map((c) => "course/" + c.code),
    ...degrees.map((d) => "degree/" + d.slug),
  ];
  expect(html.toSorted()).toEqual(expected.map((name) => name + ".html").toSorted());
  const missing = new Set<string>();
  const referenced = new Set<string>();
  for (const file of html) {
    const content = read(file);
    expect(content).toContain('id="palette"');
    expect(content).toContain("data-toggle-theme");
    expect(content).toContain("<h1");
    expect(content).not.toContain("/_next/");
    for (const [, href] of content.matchAll(/(?:href|src|data-index)="(\/[^"]*)"/g)) {
      const path = decodeURIComponent(href.split(/[?#]/)[0].slice(1));
      if (path.startsWith("api/")) continue;
      if (!path || files.has(path + ".html")) continue;
      referenced.add(path);
      if (!files.has(path)) missing.add(file + " -> " + path);
    }
    for (const [, asset] of content.matchAll(/(assets\/[a-z0-9-]+\.[\da-f]+\.\w+)/g))
      referenced.add(asset);
  }
  expect([...missing]).toEqual([]);
  for (const asset of referenced) expect(files.has(asset)).toBe(true);
  // A stale fingerprint keeps an old asset in visitors' caches. Test the body
  // and its presence in the page, independent of how many digits the name has.
  for (const name of readdirSync(root + "/assets")) {
    const file = "assets/" + name;
    expect(referenced.has(file)).toBe(true);
    expect(BigInt("0x" + name.split(".")[1])).toBe(
      BigInt(Bun.hash(readFileSync(root + "/" + file))),
    );
  }
  expect(read("explore.html")).toContain("<canvas");
  expect(read("explore.html")).toContain("map-ready");
  expect(read("explore.html")).not.toContain("vis-network/standalone");
  expect(read("course/404.html")).toContain("Subject Data Not Properly Published");
  expect(read("404.html")).toContain("Page Not Found");
  expect(read("api-docs.html")).toContain("Copy as Markdown");
  expect(files.has("index.bin")).toBe(false);
}, 20000);

test("the static site and both search indexes share the canonical records", async () => {
  const home = read("index.html");
  const index = home.match(/data-index="\/([^"]+)"/)![1];
  expect(unpack(JSON.parse(read(index)))).toEqual({ courses: getAllCourseSummaries(), degrees });
  const engine = new RankedSearch(await Bun.file("out/index.bin").arrayBuffer());
  expect(engine.size).toBe(catalog.length);
  for (const [i, course] of catalog.entries()) {
    expect(engine.course(i)).toEqual(course);
    const html = read("course/" + course.code + ".html");
    expect(html).toContain(course.code);
    expect(html).not.toContain("noindex");
    expect(html).toContain(
      "https://courses.coolstuff.work/course/" + encodeURIComponent(course.code),
    );
    expect(html).toContain(Bun.escapeHTML(course.title));
  }
  for (const degree of degrees) {
    expect(read("degree/" + degree.slug + ".html")).toContain(Bun.escapeHTML(degree.title));
  }
}, 20000);
