import { parseLimit, parseOffset, parseSearchType } from "../src/lib/api/params.ts";

type PageInput = null | "" | "bad" | "-1" | "0" | "1" | "2.5" | "100" | "101";

let limit = 50;
let offset = 0;
let type = "all";

export function setLimit(value: PageInput) {
  limit = parseLimit(value);
}

export function setOffset(value: PageInput) {
  offset = parseOffset(value);
}

export function filter(value: null | "all" | "courses" | "degrees" | "bad") {
  type = parseSearchType(value);
}

export const boundedPage = () =>
  Number.isInteger(limit) && limit >= 1 && limit <= 100 && Number.isInteger(offset) && offset >= 0;
export const knownType = () => type === "all" || type === "courses" || type === "degrees";
