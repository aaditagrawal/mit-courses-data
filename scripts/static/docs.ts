import { getApiDocsMarkdown } from "@/lib/api/docs";
const copy = document.querySelector<HTMLButtonElement>("[data-copy-docs]")!;
const base = document.querySelector<HTMLElement>("[data-api-base]")!;
base.textContent = location.origin;
for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-api-example]")) {
  link.href = location.origin + link.dataset.apiExample;
  link.textContent = link.href;
}
const label = copy.lastChild!;
const original = label.textContent;
let reset = 0;
copy.addEventListener("click", async () => {
  const docs = getApiDocsMarkdown(location.origin);
  try {
    await navigator.clipboard.writeText(docs);
    label.textContent = "Copied";
  } catch {
    // Still let people select the Markdown if clipboard access is blocked.
    let area = document.querySelector<HTMLTextAreaElement>("#api-markdown");
    if (!area) {
      area = document.createElement("textarea");
      area.id = "api-markdown";
      area.readOnly = true;
      area.rows = 8;
      area.style.width = "100%";
      area.setAttribute("aria-label", "API documentation as Markdown");
      copy.parentElement!.after(area);
    }
    area.value = docs;
    area.select();
    label.textContent = "Markdown selected";
  }
  clearTimeout(reset);
  reset = window.setTimeout(() => {
    label.textContent = original;
  }, 2000);
});
