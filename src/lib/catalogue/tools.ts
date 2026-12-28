import { getCourseLink } from "@/lib/utils";
import type { Course } from "@/lib/types";
import type { Catalogue } from "./model";

const string = { type: "string" };
const integer = { type: "integer" };
const object = { type: "object" };
const text = (description: string, maxLength = 80) => ({
  type: "string" as const,
  description,
  maxLength,
});
const page = {
  limit: {
    type: "integer" as const,
    description: "Results per group. Defaults to 10.",
    minimum: 1,
    maximum: 100,
  },
  offset: {
    type: "integer" as const,
    description: "Number to skip in each group.",
    minimum: 0,
    maximum: 1_000_000,
  },
};
const courseList = {
  type: "array",
  items: {
    type: "object",
    properties: { code: string, title: string, url: string },
    required: ["code", "title", "url"],
  },
};
const degreeList = {
  type: "array",
  items: {
    type: "object",
    properties: { slug: string, title: string, department: string, url: string },
    required: ["slug", "title", "url"],
  },
};
type Field = (ReturnType<typeof text> & { enum?: string[] }) | typeof page.limit;
interface OutputField {
  type: string;
  items?: { type: string; properties: Record<string, { type: string }>; required: string[] };
}

export interface ToolInput {
  query?: string;
  type?: "all" | "courses" | "degrees";
  code?: string;
  slug?: string;
  branch?: string;
  department?: string;
  tag?: string;
  offset?: number;
  limit?: number;
}

// The browser, the guide, and its runnable examples all use these definitions.
function defineTool<const Name extends string>(
  name: Name,
  description: string,
  properties: Record<string, Field>,
  required: string[],
  example: ToolInput,
  output: Record<string, OutputField>,
) {
  const inputSchema = { type: "object", properties, required, additionalProperties: false };
  const outputSchema = { type: "object", properties: output, required: Object.keys(output) };
  return { name, description, inputSchema, outputSchema, example };
}
export const tools = [
  defineTool(
    "search_catalogue",
    "Search MIT Manipal courses and degree plans by code, title, or syllabus. Omit the query to browse.",
    {
      query: text("Words, course code, or programme title.", 256),
      type: {
        ...text("Which results to return. Defaults to all."),
        enum: ["all", "courses", "degrees"],
      },
      department: text("Filter courses by department name or slug."),
      branch: text("Filter courses by department slug from list_departments."),
      tag: text("Filter courses by tag, such as core or elective."),
      ...page,
    },
    [],
    { query: "machine learning", limit: 3 },
    {
      courses: courseList,
      degrees: degreeList,
      coursesTotal: integer,
      degreesTotal: integer,
      limit: integer,
      offset: integer,
    },
  ),
  defineTool(
    "get_course",
    "Read a course's credits, syllabus, references, and source notes when available.",
    {
      code: text("Course code from search_catalogue, such as MAT 2122."),
    },
    ["code"],
    { code: "MAT 2122" },
    { code: string, title: string, department: string, url: string },
  ),
  defineTool(
    "get_degree",
    "Read a full degree plan, including semesters, credit requirements, and elective pools.",
    {
      slug: text("Programme slug from search_catalogue, such as btech-cse."),
    },
    ["slug"],
    { slug: "btech-cse" },
    { slug: string, degree_metadata: object, structure: object, url: string },
  ),
  defineTool(
    "list_departments",
    "List departments with their slugs and published course counts.",
    {},
    [],
    {},
    {
      departments: {
        type: "array",
        items: {
          type: "object",
          properties: { slug: string, name: string, courseCount: integer },
          required: ["slug", "name", "courseCount"],
        },
      },
    },
  ),
  defineTool(
    "get_department",
    "Read a department's published course records, including department-specific variants.",
    {
      slug: text("Department slug from list_departments, such as cps."),
      ...page,
    },
    ["slug"],
    { slug: "cps", limit: 2 },
    {
      slug: string,
      name: string,
      courses: courseList,
      total: integer,
      limit: integer,
      offset: integer,
    },
  ),
];
export type Tool = (typeof tools)[number];

function validate(tool: Tool, args: ToolInput) {
  const { required, properties } = tool.inputSchema;
  if (!args || Array.isArray(args) || Object(args) !== args)
    throw new TypeError("Pass a JSON object.");
  for (const key of required) {
    if (!Object.hasOwn(args, key)) throw new TypeError("Missing " + key + ".");
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key)) throw new TypeError("Unexpected parameter " + key + ".");
    const field = properties[key];
    if (field.type === "integer") {
      if (!Number.isSafeInteger(value) || value < field.minimum || value > field.maximum)
        throw new TypeError(
          key + " must be an integer from " + field.minimum + " to " + field.maximum + ".",
        );
    } else {
      if (
        value !== String(value) ||
        value.length > field.maxLength ||
        (required.includes(key) && !value.trim())
      )
        throw new TypeError("Invalid " + key + ". " + field.description);
      if (field.enum && !field.enum.includes(value))
        throw new TypeError("Choose " + field.enum.join(", ") + ".");
    }
  }
}

export async function runTool(
  tool: Tool,
  input: ToolInput,
  catalogue: Catalogue,
  origin: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  validate(tool, input);
  const { limit = 10, offset = 0 } = input;
  const url = (code: string) => origin + getCourseLink(code);
  const courseLink = (course: Course) => ({ ...course, url: url(course.code) });
  const slug = input.slug?.trim() ?? "";
  switch (tool.name) {
    case "search_catalogue": {
      const { query, type, branch, tag } = input;
      const { courses, degrees } = await catalogue.search(
        { q: query?.trim(), type, department: input.department, branch, tag, limit, offset },
        signal,
      );
      return {
        courses: courses.data.map(({ code, title, department, branchFile, credits, tags }) => ({
          code,
          title,
          department,
          branch: branchFile,
          credits,
          tags,
          url: url(code),
        })),
        degrees: degrees.data.map((d) => ({
          ...d,
          url: origin + "/degree/" + encodeURIComponent(d.slug),
        })),
        coursesTotal: courses.total,
        degreesTotal: degrees.total,
        limit,
        offset,
      };
    }
    case "get_course": {
      const course = await catalogue.course(input.code!, signal);
      if (!course) throw new Error("Course not found. Use search_catalogue to check its code.");
      return { ...course, url: url(course.code) };
    }
    case "get_degree": {
      const degree = await catalogue.degree(slug, signal);
      if (!degree) throw new Error("Degree not found. Use search_catalogue to check its slug.");
      return {
        slug: slug.toLowerCase(),
        ...degree,
        url: origin + "/degree/" + encodeURIComponent(slug.toLowerCase()),
      };
    }
    case "list_departments":
      return { departments: await catalogue.departments(signal) };
    case "get_department": {
      const department = await catalogue.department(slug, signal);
      if (!department)
        throw new Error("Department not found. Use list_departments to check its slug.");
      const { name, courses } = department;
      return {
        slug: department.slug,
        name,
        total: courses.length,
        limit,
        offset,
        courses: courses.slice(offset, offset + limit).map(courseLink),
      };
    }
  }
}
