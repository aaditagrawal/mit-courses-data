import { getCourseLink } from "@/lib/utils";
import type { CourseSummary, SearchResult } from "@/lib/courses";
import type { DegreeSummary } from "@/lib/degrees";
import { attachWebMCP } from "@/lib/catalogue/webmcp";
import { attachGuide } from "@/lib/catalogue/guide";
import { INDEX, RANKER, DIRECTORY } from "virtual:catalogue";
import { staticCatalogue } from "./data";
import { open, hits } from "./search/core.js";
import { unpack } from "./search/payload.js";

const catalogue = staticCatalogue(INDEX, RANKER, DIRECTORY);
const dialog = document.querySelector<HTMLDialogElement>("#palette")!;
const input = dialog.querySelector("input")!;
const list = dialog.querySelector<HTMLElement>("#matches")!;
const progress = dialog.querySelector<HTMLElement>("#progress")!;
const trigger = document.querySelector<HTMLButtonElement>("[data-open-search]");
const previewCount = 40;
type Course = CourseSummary & { snippet?: string };
interface Results {
  courses: Course[];
  degrees: DegreeSummary[];
}
interface Suggestions {
  index: ReturnType<typeof open>;
  preview: Results;
}
const cache = new Map<string, Results>();
let local: Suggestions | undefined, loading: Promise<void> | undefined;
let active: HTMLAnchorElement | undefined;
let moved = false;
let pending: AbortController | undefined;
const options: HTMLAnchorElement[] = [];
const pools = {
  courses: document.getElementById("courses")!,
  degrees: document.getElementById("degrees")!,
};

// Keep the existing preview, local and full-text results in one list. Nodes that
// stay in place are reused even when a later response supplies better snippets.
function showGroup(kind: keyof Results, items: (Course | DegreeSummary)[]) {
  const group = pools[kind],
    template = group.querySelector("template")!;
  group.hidden = !items.length;
  const links = group.getElementsByTagName("a");
  let i = 0;
  for (const item of items) {
    if (!links[i]) group.append(template.content.cloneNode(true));
    const link = links[i++];
    const degree = "slug" in item;
    const href = degree ? "/degree/" + encodeURIComponent(item.slug) : getCourseLink(item.code);
    const text = degree ? item.department : (item.snippet ?? item.department);
    if (
      link.getAttribute("href") !== href ||
      link.dataset.key !== (degree ? item.slug : item.code)
    ) {
      link.href = href;
      link.dataset.key = degree ? item.slug : item.code;
      link.id = kind + "-" + i;
      link.querySelector("[data-title]")!.textContent = item.title;
      if (!degree) {
        link.querySelector("[data-code]")!.textContent = item.code;
        const department = link.querySelector<HTMLElement>("[data-dept]")!;
        department.textContent = item.department
          .split(" ")
          .map((w) => w[0])
          .join("");
        department.hidden = !item.department;
      }
    }
    const detail = link.querySelector("[data-snippet]")!;
    if (detail.textContent !== text) detail.textContent = text;
    options.push(link);
  }
  while (links.length > i) links[links.length - 1].remove();
}
function select(next?: HTMLAnchorElement, scroll = false) {
  if (active === next) return;
  if (active) {
    active.dataset.selected = "false";
    active.setAttribute("aria-selected", "false");
  }
  active = next;
  if (next) {
    next.dataset.selected = "true";
    next.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", next.id);
    if (scroll) next.scrollIntoView({ block: "nearest" });
  } else input.removeAttribute("aria-activedescendant");
}
function show(result: Results, message: string, keep = false) {
  const selected = keep && moved ? active?.dataset.key : undefined;
  options.length = 0;
  showGroup("degrees", result.degrees.slice(0, 10));
  showGroup("courses", result.courses.slice(0, previewCount));
  progress.hidden = !!options.length;
  progress.textContent = message;
  select(options.find((row) => row.dataset.key === selected) ?? options[0], !!selected);
  if (!selected) list.scrollTop = 0;
}
function matches(q: string): Results {
  if (!local) return { courses: [], degrees: [] };
  if (!q) return local.preview;
  const rows: (Course | DegreeSummary)[] = hits(local.index, q);
  const result: Results = { courses: [], degrees: [] };
  for (const row of rows) {
    if ("slug" in row) result.degrees.push(row);
    else result.courses.push(row);
  }
  return result;
}
function warm() {
  if (loading) return;
  loading = fetch(dialog.dataset.index!)
    .then(async (response) => {
      if (!response.ok) throw new Error("Search index unavailable");
      const data: Results = unpack(await response.json());
      const courses = data.courses.slice();
      const take = Math.min(previewCount, courses.length);
      for (let i = 0; i < take; i++) {
        const j = i + Math.floor(Math.random() * (courses.length - i));
        [courses[i], courses[j]] = [courses[j], courses[i]];
      }
      local = {
        index: open(data),
        preview: { courses: courses.slice(0, take), degrees: data.degrees.slice(0, 10) },
      };
      const q = input.value.trim();
      if (dialog.open && !cache.has(q)) show(matches(q), "Searching...");
    })
    .catch(() => {
      loading = undefined;
      if (dialog.open && !input.value.trim())
        progress.textContent = "Type to search courses and degrees.";
    });
}
function withSnippet(course: SearchResult, query: string): Course {
  const text = course.syllabus?.find((line) => line.toLowerCase().includes(query));
  const at = text?.toLowerCase().indexOf(query) ?? -1;
  const snippet = text
    ? "..." + text.substring(Math.max(0, at - 20), at + query.length + 50) + "..."
    : course.department;
  return { code: course.code, title: course.title, department: course.department, snippet };
}
async function rank(q: string, signal: AbortSignal) {
  try {
    const data = await catalogue.search({ q, type: "all", limit: previewCount }, signal);
    if (signal.aborted || input.value.trim() !== q || !dialog.open) return;
    const query = q.toLowerCase();
    const result = {
      degrees: data.degrees.data,
      courses: data.courses.data.map((c) => withSnippet(c, query)),
    };
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(q, result);
    show(result, "No results found.", true);
  } catch {
    if (!signal.aborted) show(matches(q), "Full-text search is unavailable. Try again.", true);
  }
}
function cancel() {
  pending?.abort();
}
function update() {
  cancel();
  moved = false;
  const q = input.value.trim(),
    cached = cache.get(q);
  show(cached ?? matches(q), cached ? "No results found." : "Searching...");
  if (!q || cached) return;
  const controller = (pending = new AbortController());
  void rank(q, controller.signal);
}
function toggle() {
  if (dialog.open) {
    dialog.close();
    return;
  }
  dialog.showModal();
  input.focus();
  input.select();
  warm();
  update();
}
trigger?.addEventListener("pointerenter", warm);
trigger?.addEventListener("focus", warm);
trigger?.addEventListener("click", toggle);
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !e.isComposing) {
    e.preventDefault();
    if (!e.repeat) toggle();
  }
});
dialog.querySelector("button")!.addEventListener("click", () => dialog.close());
dialog.addEventListener("close", cancel);
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});
input.addEventListener("input", update);
input.addEventListener("keydown", (e) => {
  if (e.isComposing || !active) return;
  if (e.key === "Enter") {
    e.preventDefault();
    active.click();
  }
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    const i = options.indexOf(active) + (e.key === "ArrowUp" ? -1 : 1);
    if (options[i]) {
      moved = true;
      select(options[i], true);
    }
  }
});
list.addEventListener("pointermove", (event) => {
  if (event.target instanceof Element) {
    const option = event.target.closest("a");
    if (option) {
      moved = true;
      select(option);
    }
  }
});
list.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("a")) dialog.close();
});
for (const details of document.querySelectorAll("details")) {
  details.addEventListener("toggle", () => {
    details.dataset.state = details.open ? "open" : "closed";
  });
}

attachWebMCP(catalogue);
if (document.getElementById("webmcp-guide")) attachGuide(catalogue);
