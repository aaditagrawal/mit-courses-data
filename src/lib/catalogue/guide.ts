import type { Catalogue } from "./model";
import { tools, runTool, type ToolInput } from "./tools";

export function guideMarkdown(origin: string) {
  const lines = [
    "# MIT Manipal Courses · WebMCP",
    "",
    "Open " +
      origin +
      " in a browser with WebMCP support. The page registers these read-only tools. Use the codes and slugs returned by search for detail lookups.",
    "",
  ];
  for (const tool of tools) {
    lines.push("## " + tool.name, "", tool.description, "");
    for (const [name, field] of Object.entries(tool.inputSchema.properties)) {
      lines.push(
        "- " +
          name +
          " (" +
          field.type +
          (tool.inputSchema.required.includes(name) ? ", required" : "") +
          ") " +
          field.description,
      );
    }
    lines.push(
      "",
      "Example input",
      "",
      "~~~json",
      JSON.stringify(tool.example, null, 2),
      "~~~",
      "",
      "Returns " + tool.outputSchema.required.join(", ") + ".",
      "",
    );
  }
  return lines.join("\n");
}

function browserStatus() {
  switch (document.documentElement.dataset.webmcp) {
    case "ready":
      return "WebMCP is ready in this tab.";
    case "unavailable":
      return "WebMCP is unavailable in this browser. The examples below still work.";
    case "incomplete":
      return "Some tools couldn’t register. You can still run the examples below.";
    default:
      return "Checking browser support…";
  }
}

export function attachGuide(catalogue: Catalogue) {
  const root = document.getElementById("webmcp-guide");
  if (!root) return;
  const controller = new AbortController();
  const { signal } = controller;
  const status = root.querySelector<HTMLElement>("[data-support]")!;
  const update = () => {
    status.textContent = browserStatus();
  };
  update();
  document.addEventListener("webmcp-status", update, { signal });
  const copy = root.querySelector<HTMLButtonElement>("[data-copy-docs]")!;
  const label = copy.querySelector("span")!;
  const fallback = root.querySelector<HTMLTextAreaElement>("[data-markdown]")!;
  let timer = 0;
  copy.addEventListener(
    "click",
    async () => {
      const text = guideMarkdown(location.origin);
      try {
        await navigator.clipboard.writeText(text);
        label.textContent = "Copied";
        fallback.hidden = true;
      } catch {
        fallback.hidden = false;
        fallback.value = text;
        fallback.select();
        label.textContent = "Markdown selected";
      }
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        label.textContent = "Copy as Markdown";
      }, 1800);
    },
    { signal },
  );

  for (const tool of tools) {
    const form = root.querySelector<HTMLFormElement>('[data-tool="' + tool.name + '"]')!;
    const input = form.querySelector("textarea")!;
    const submit = form.querySelector("button")!;
    const result = form.querySelector("pre")!;
    const feedback = form.querySelector<HTMLElement>("output")!;
    const hide = form.querySelector<HTMLButtonElement>("[data-hide]")!;
    hide.addEventListener(
      "click",
      () => {
        result.hidden = hide.hidden = true;
        feedback.textContent = "";
        submit.focus();
      },
      { signal },
    );
    form.addEventListener(
      "submit",
      async (event) => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        result.hidden = hide.hidden = true;
        feedback.textContent = "Reading catalogue…";
        try {
          const args: ToolInput = JSON.parse(input.value);
          const answer = await runTool(tool, args, catalogue, location.origin, signal);
          result.textContent = JSON.stringify(answer, null, 2);
          result.hidden = hide.hidden = false;
          result.scrollTop = 0;
          feedback.textContent = "Result";
        } catch (error) {
          feedback.textContent =
            error instanceof SyntaxError
              ? "Enter a valid JSON object."
              : error instanceof Error
                ? error.message
                : "Could not read the catalogue.";
        } finally {
          submit.disabled = false;
        }
      },
      { signal },
    );
  }
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}
