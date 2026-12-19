import { readFileSync } from "node:fs";

// TLA-ts skips async exports. Keep the synchronous part of GET verbatim and
// fail generation if the handler no longer starts with its only await.
function handler(resource: string, param: string) {
  const file = `src/app/api/v1/${resource}/[${param}]/route.ts`;
  const source = readFileSync(file, "utf8");
  const match = source.match(
    /^export async function GET\(.*\) \{\s*const \{ (\w+) \} = await params;([\s\S]*?)^\}/m,
  );
  if (!match || match[1] !== param || /\bawait\b/.test(match[2])) {
    throw new Error(`Review the await boundary in ${file}`);
  }
  return `// ${file} after await params\nfunction ${resource}(${param}: string) {${match[2]}}`;
}

console.log(`
${handler("courses", "code")}
${handler("degrees", "slug")}
${handler("departments", "slug")}

// Only membership and status affect this property. The route tests exercise
// the same identifiers against the complete catalogue and JSON responses.
function getCourseByCode(id: string) { return id === "IIE 4333" ? { code: id } : undefined; }
function getDegreeData(id: string) { return id === "btech-cse" ? {} : null; }
function getDepartmentBySlug(id: string) { return id === "iie" ? { courses: [] } : null; }
function apiSuccess(data: object, meta?: object) { return 200; }
function apiError(message: string, code: string, status: number) { return status; }

let path = "";
let parameter = "";
let status = 0;

export function receive(url:
  | "/api/v1/courses/IIE%204333" | "/api/v1/courses/missing" | "/api/v1/courses/%25" | "/api/v1/courses/IIE%25204333"
  | "/api/v1/degrees/btech-cse" | "/api/v1/degrees/missing" | "/api/v1/degrees/%25" | "/api/v1/degrees/%2562tech-cse"
  | "/api/v1/departments/iie" | "/api/v1/departments/missing" | "/api/v1/departments/%25" | "/api/v1/departments/%2569ie"
) {
  if (status === 0 && path !== "") return;
  path = url;
  parameter = decodeURIComponent(url.split("/")[4]);
  status = 0;
}

export function resolve() {
  if (path === "" || status !== 0) return;
  try {
    if (path.startsWith("/api/v1/courses/")) status = courses(parameter);
    else if (path.startsWith("/api/v1/degrees/")) status = degrees(parameter);
    else status = departments(parameter);
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    status = 500;
  }
}

export function lookupStatus() {
  const known = path === "/api/v1/courses/IIE%204333" ||
    path === "/api/v1/degrees/btech-cse" || path === "/api/v1/departments/iie";
  return status === 0 || status === (known ? 200 : 404);
}
`);
