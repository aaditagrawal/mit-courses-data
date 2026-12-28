import { expect, test } from "bun:test";
import { registerTools, type ToolHost } from "@/lib/catalogue/webmcp";
import { tools, runTool, type ToolInput, type Tool } from "@/lib/catalogue/tools";
import { nextCatalogue } from "@/lib/catalogue/next";
import { guideMarkdown } from "@/lib/catalogue/guide";
import { getDepartmentSummaries, getDepartmentBySlug, generalSearch } from "@/lib/catalogue/search";
import { getCourseByCode } from "@/lib/courses";
import { getDegreeData } from "@/lib/degrees";

const origin = "https://catalogue.example";
const find = (name: Tool["name"]) => tools.find((tool) => tool.name === name)!;
const call = (name: Tool["name"], input: ToolInput) =>
  runTool(find(name), input, nextCatalogue, origin);
type Registered = Parameters<ToolHost["registerTool"]>[0];

test("the two browser registration surfaces advertise the same read-only, executable tools", async () => {
  for (const manager of [false, true]) {
    const registered = new Map<string, Registered>();
    const host: ToolHost = {
      registerTool(tool, { signal }) {
        registered.set(tool.name, tool);
        signal.addEventListener("abort", () => registered.delete(tool.name), { once: true });
      },
    };
    const controller = new AbortController();
    const results = await registerTools(host, nextCatalogue, origin, controller.signal, manager);
    expect(registered.size).toBe(5);
    expect(results.every((result) => result.status === "fulfilled")).toBe(true);
    const guide = guideMarkdown(origin);
    for (const spec of tools) {
      const tool = registered.get(spec.name)!;
      const description = tool.naturalLanguageProperties ?? tool;
      expect(!!tool.naturalLanguageProperties).toBe(manager);
      if ("annotations" in tool) expect(tool.annotations.readOnlyHint).toBe(true);
      else expect(tool.naturalLanguageProperties.annotations.effectHint).toBe("none");
      expect(description.inputSchema).toEqual(spec.inputSchema);
      expect(guide).toContain(spec.name);
      expect(guide).toContain(JSON.stringify(spec.example, null, 2));
      const answer = await tool.execute(spec.example);
      for (const field of spec.outputSchema.required) expect(answer).toHaveProperty(field);
      expect(JSON.parse(JSON.stringify(answer))).toEqual(answer);
    }
    controller.abort();
    expect(registered.size).toBe(0);
  }
});

test("catalogue tools retain browse, filters, paging, references, plans, and special links", async () => {
  expect(await call("list_departments", {})).toEqual({ departments: getDepartmentSummaries() });
  const math = getDepartmentBySlug("Math")!;
  const page = await call("get_department", { slug: "math", limit: 3, offset: 1 });
  expect(page).toMatchObject({
    slug: "Math",
    total: math.courses.length,
    name: math.name,
    offset: 1,
    limit: 3,
    courses: math.courses.slice(1, 4),
  });
  expect(await call("get_degree", { slug: "BTECH-CSE" })).toEqual({
    slug: "btech-cse",
    ...getDegreeData("btech-cse")!,
    url: origin + "/degree/btech-cse",
  });
  expect(await call("get_course", { code: " iie4301 " })).toEqual({
    ...getCourseByCode("IIE 4301")!,
    url: origin + "/course/IIE%204301",
  });
  expect(await call("get_course", { code: "MIE 4191" })).toHaveProperty(
    "url",
    origin + "/mini-projects",
  );
  const options = { tag: "core", branch: "cps", limit: 3, offset: 1 };
  const reference = generalSearch({ ...options, type: "courses" });
  expect(reference.courses.data.length).toBe(3);
  const hit = await call("search_catalogue", { ...options, type: "courses" });
  expect(hit).toMatchObject({
    coursesTotal: reference.courses.total,
    degreesTotal: 0,
    courses: reference.courses.data.map(({ code, title }) => ({ code, title })),
  });
  expect(await call("search_catalogue", { query: "thermodynmics", limit: 1 })).toMatchObject({
    courses: [{ title: expect.stringContaining("THERMODYNAMICS") }],
  });
  expect(await call("search_catalogue", { type: "degrees", offset: 10 })).toMatchObject({
    courses: [],
    degreesTotal: 17,
  });
});

test("invalid input, missing records and cancelled calls do not produce misleading matches", async () => {
  for (const input of [
    { limit: 0 },
    { offset: -1 },
    { limit: 1.2 },
    { limit: 101 },
    { query: "a".repeat(257) },
    { slug: "unused" },
    JSON.parse('{"query":false}'),
    JSON.parse('{"__proto__":1}'),
    JSON.parse('{"type":"programmes"}'),
    [],
    null,
  ]) {
    await expect(call("search_catalogue", input)).rejects.toThrow(TypeError);
  }
  await expect(call("get_course", {})).rejects.toThrow("Missing code");
  await expect(call("get_course", { code: "   " })).rejects.toThrow("Invalid code");
  await expect(call("get_course", { code: "MAT" })).rejects.toThrow("not found");
  await expect(call("get_department", { slug: "../cps" })).rejects.toThrow("not found");
  await expect(call("get_degree", { slug: "toString" })).rejects.toThrow("not found");
  await expect(
    runTool(find("get_degree"), { slug: "btech-cse" }, nextCatalogue, origin, AbortSignal.abort()),
  ).rejects.toThrow();
});

test("one unavailable tool does not take down the other registrations", async () => {
  const controller = new AbortController();
  const host: ToolHost = {
    registerTool(tool) {
      if (tool.name === "get_course") throw new Error("Duplicate registration");
    },
  };
  const results = await registerTools(host, nextCatalogue, origin, controller.signal);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(4);
  controller.abort();
});
