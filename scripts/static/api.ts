import { GET as discovery } from "@/app/api/v1/route";
import { GET as departments } from "@/app/api/v1/departments/route";
import { GET as department } from "@/app/api/v1/departments/[slug]/route";
import { GET as degree } from "@/app/api/v1/degrees/[slug]/route";
import { GET as course } from "@/app/api/v1/courses/[code]/route";
import { apiError, apiSuccess, optionsResponse, CORS_HEADERS } from "@/lib/api/response";
import { parseLimit, parseOffset } from "@/lib/api/params";
import type { RankedSearch } from "./ranked/engine";

function listing(engine: RankedSearch, type: "courses" | "degrees", params: URLSearchParams) {
  const limit = parseLimit(params.get("limit"));
  const offset = parseOffset(params.get("offset"));
  const page = engine.search({
    type,
    q: params.get("q") ?? undefined,
    limit,
    offset,
    branch: params.get("branch") ?? undefined,
    department: params.get("department") ?? undefined,
    tag: params.get("tag") ?? undefined,
  })[type];
  return apiSuccess(page.data, {
    total: page.total,
    query: page.query,
    count: page.data.length,
    limit,
    offset,
  });
}

async function route(engine: RankedSearch, request: Request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const match = /^\/api\/v1(?:\/(courses|degrees|departments|search)(?:\/([^/]+))?)?\/?$/.exec(
    path,
  );
  if (!match || (match[1] === "search" && match[2])) return apiError("Not found", "not_found", 404);
  if (path.endsWith("/")) {
    url.pathname = path.slice(0, -1);
    return Response.redirect(url.href, 308);
  }
  if (request.method === "OPTIONS") return optionsResponse();
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { ...CORS_HEADERS, Allow: "GET, HEAD, OPTIONS" },
    });
  }
  if (match[2]) {
    try {
      // The router decodes the path once before the existing detail handlers run.
      const slug = decodeURIComponent(match[2]);
      const params = Promise.resolve({ slug, code: slug });
      if (match[1] === "courses") return await course(request, { params });
      if (match[1] === "degrees") return await degree(request, { params });
      return await department(request, { params });
    } catch (error) {
      if (error instanceof URIError) return apiError("Malformed path", "bad_request", 400);
      throw error;
    }
  }
  switch (match[1]) {
    case "search":
      return new Response(engine.bodyFor(url.search.slice(1)), {
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    case "courses":
    case "degrees":
      return listing(engine, match[1], url.searchParams);
    case "departments":
      return departments();
    default:
      return discovery();
  }
}

export async function handleApi(engine: RankedSearch, request: Request) {
  const result = await route(engine, request);
  return request.method === "HEAD" ? new Response(null, result) : result;
}
