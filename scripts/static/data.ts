import { matchesSlug, type Catalogue, type DepartmentSummary } from "@/lib/catalogue/model";
import type { DegreeData } from "@/lib/degrees";
import type { Department } from "@/lib/types";

export interface Directory {
  degrees: { slug: string; file: string }[];
  departments: (DepartmentSummary & { file: string })[];
}

async function asset(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Could not load the catalogue. Please retry.");
  return response;
}

// A search and a tool invocation may share an in-flight load. Cancelling one
// consumer must not poison the next one, or discard another consumer's results.
function lazy<T>(read: () => Promise<T>) {
  let loading: Promise<T> | undefined;
  return async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const result = await (loading ??= read().catch((error) => {
      loading = undefined;
      throw error;
    }));
    signal?.throwIfAborted();
    return result;
  };
}

export function staticCatalogue(index: string, module: string, manifest: string): Catalogue {
  const directory = lazy<Directory>(async () => (await asset(manifest)).json());
  let retries = 0;
  const engine = lazy(async () => {
    // No input text is sent to the network. The two URLs are immutable build
    // outputs. Retry a failed module fetch under a fresh module-map key.
    const [library, buffer] = await Promise.all([
      import(module + (retries ? "?retry=" + retries : "")).catch((error) => {
        retries++;
        throw error;
      }),
      asset(index).then(async (response) => {
        if (!response.body) throw new Error("The catalogue is empty.");
        const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
        return new Response(stream).arrayBuffer();
      }),
    ]);
    const { RankedSearch }: typeof import("./ranked/engine") = library;
    return new RankedSearch(buffer);
  });
  return {
    async search(options, signal) {
      return (await engine(signal)).search(options);
    },
    async course(code, signal) {
      return (await engine(signal)).findCourse(code);
    },
    async degree(slug, signal) {
      const entry = (await directory(signal)).degrees.find((d) => matchesSlug(d.slug, slug));
      if (!entry) return null;
      const plan: DegreeData = await (await asset(entry.file, signal)).json();
      return plan;
    },
    async departments(signal) {
      return (await directory(signal)).departments.map(({ slug, name, courseCount }) => ({
        slug,
        name,
        courseCount,
      }));
    },
    async department(slug, signal) {
      const entry = (await directory(signal)).departments.find((d) => matchesSlug(d.slug, slug));
      if (!entry) return null;
      const detail: Department = await (await asset(entry.file, signal)).json();
      return { slug: entry.slug, ...detail };
    },
  };
}
