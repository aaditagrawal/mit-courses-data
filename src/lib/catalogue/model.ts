import type { SearchResult } from "@/lib/courses";
import type { DegreeData } from "@/lib/degrees";
import type { Department } from "@/lib/types";
import type { GeneralSearchOptions, GeneralSearchResult } from "./search";

export type DepartmentSummary = { slug: string; name: string; courseCount: number };
export interface Catalogue {
  search(options: GeneralSearchOptions, signal?: AbortSignal): Promise<GeneralSearchResult>;
  course(code: string, signal?: AbortSignal): Promise<SearchResult | undefined>;
  degree(slug: string, signal?: AbortSignal): Promise<DegreeData | null>;
  departments(signal?: AbortSignal): Promise<DepartmentSummary[]>;
  department(slug: string, signal?: AbortSignal): Promise<(Department & { slug: string }) | null>;
}

export const courseKey = (code: string) => code.replace(/\s+/g, "").toUpperCase();
export const matchesSlug = (slug: string, input: string) =>
  slug.toLowerCase() === input.trim().toLowerCase();
