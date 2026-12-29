import { beforeAll, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { getAllCourses, getAllCourseSummaries } from "@/lib/courses";
import { getDegreeData, getAllDegreeSummaries } from "@/lib/degrees";
import type { Directory } from "./data";
import { getDepartmentBySlug, getDepartmentSummaries } from "@/lib/catalogue/search";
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
    "webmcp",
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
    expect(content.match(/<button\b[^>]*\bdata-toggle-theme=/g)).toHaveLength(1);
    expect(content).toContain("<h1");
    if (file !== "webmcp.html") expect(content).not.toContain("#webmcp-guide");
    expect(content).not.toContain("/_next/");
    expect(content).not.toMatch(
      /@(?:view-transition|keyframes)\b|(?:[;{]|^)\s*(?:transition|animation)(?:-[a-z-]+)?:/,
    );
    for (const [, href] of content.matchAll(/(?:href|src|data-index)="(\/[^"]*)"/g)) {
      const path = decodeURIComponent(href.split(/[?#]/)[0].slice(1));
      expect(path.startsWith("api/")).toBe(false);
      if (!path || files.has(path + ".html")) continue;
      referenced.add(path);
      if (!files.has(path)) missing.add(file + " -> " + path);
    }
    for (const [, asset] of content.matchAll(/(assets\/[a-z0-9-]+\.[\da-f]+\.\w+)/g))
      referenced.add(asset);
  }
  expect([...missing]).toEqual([]);
  // Follow the script and directory references, including lazy catalogue assets.
  for (const asset of referenced) {
    expect(files.has(asset)).toBe(true);
    if (asset.endsWith(".js") || asset.startsWith("assets/directory.")) {
      const text = read(asset);
      expect(text).not.toContain("/api/v1");
      for (const [, child] of text.matchAll(/(assets\/[a-z0-9-]+\.[\da-f]+\.\w+)/g))
        referenced.add(child);
    }
  }
  // A stale fingerprint keeps an old asset in visitors' caches. Test the body
  // and its presence in the page, independent of how many digits the name has.
  for (const name of readdirSync(root + "/assets")) {
    const file = "assets/" + name;
    expect(referenced.has(file)).toBe(true);
    expect(BigInt("0x" + name.split(".")[1])).toBe(
      BigInt(Bun.hash(readFileSync(root + "/" + file))),
    );
  }
  const map = read("explore.html");
  expect(map).toContain("<canvas");
  expect(map).toContain("map-ready");
  expect(map).not.toContain("vis-network/standalone");
  expect(map).toContain("prefers-reduced-motion");
  for (const id of ["graph-out", "graph-in", "graph-fit"]) {
    expect(map).toMatch(new RegExp(`<button[^>]*id="${id}"[^>]*aria-label="[^"]+"`));
  }
  expect(read("index.html")).not.toContain("graph-controls");
  expect(read("course/404.html")).toContain("Subject Data Not Properly Published");
  expect(read("404.html")).toContain("Page Not Found");
  expect(read("webmcp.html")).toContain("Copy as Markdown");
  expect(read("_redirects")).toContain("/api-docs /webmcp 301");
  expect([...files].some((file) => file.startsWith("api/"))).toBe(false);
  expect(read("index.html")).toContain('href="/webmcp"');
  expect(read("index.html")).not.toContain("/api-docs");
}, 20000);

test("the static site and both search indexes share the canonical records", async () => {
  const home = read("index.html");
  const index = home.match(/data-index="\/([^"]+)"/)![1];
  expect(unpack(JSON.parse(read(index)))).toEqual({ courses: getAllCourseSummaries(), degrees });
  const assets = readdirSync(root + "/assets");
  const directory: Directory = JSON.parse(
    read("assets/" + assets.find((f) => f.startsWith("directory."))),
  );
  expect(
    directory.departments.map(({ slug, name, courseCount }) => ({ slug, name, courseCount })),
  ).toEqual(getDepartmentSummaries());
  for (const { slug, file } of directory.departments)
    expect(JSON.parse(read(file))).toEqual(getDepartmentBySlug(slug));
  expect(directory.degrees.map((d) => d.slug)).toEqual(degrees.map((d) => d.slug));
  for (const { slug, file } of directory.degrees)
    expect(JSON.parse(read(file))).toEqual(getDegreeData(slug));
  const compressed = readFileSync(
    root + "/assets/" + assets.find((f) => f.startsWith("catalogue.")),
  );
  const engine = new RankedSearch(Bun.gunzipSync(compressed).slice().buffer);
  expect(engine.size).toBe(catalog.length);
  for (const [i, course] of catalog.entries()) {
    expect(engine.course(i)).toEqual(course);
    expect(engine.findCourse(course.code.toLowerCase().replaceAll(" ", ""))).toEqual(course);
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
