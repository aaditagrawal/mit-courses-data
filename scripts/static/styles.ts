import { mapClasses, mergeRules, minify, purge, shortSentinels, tokenName, usage } from "./css";

const dynamicClasses = new Set(["dark", "light", "vis-network", "vis-tooltip", "box"]);
// Each group gets exactly the CSS its pages and interactive states can use.
// Inline the compressed selectors so a first visit needs no other stylesheet.
export function stylePages(
  pages: Map<string, string>,
  css: string,
  common: string,
  extra: Record<string, string>,
) {
  const groups = new Map<string, Map<string, string>>();
  for (const [file, html] of pages) {
    const kind = file.endsWith("/404.html") ? "404.html" : file.split("/")[0];
    let group = groups.get(kind);
    if (!group) {
      group = new Map();
      groups.set(kind, group);
    }
    group.set(file, html);
  }
  for (const [name, group] of groups) {
    const u = usage(group.values(), {
      classes: [...dynamicClasses],
      attrs: ["data-selected", "data-state"],
    });
    const strings = Array.from(u.strings).toSorted();
    const names = new Map<string, string>();
    let i = 0;
    for (const s of strings) {
      let token = tokenName(i++);
      while (dynamicClasses.has(token)) token = tokenName(i++);
      names.set(s, token);
    }
    const root = purge(css, u);
    root.walkRules((rule) => {
      rule.selector = shortSentinels(rule.selector);
    });
    mapClasses(root, strings, (s) => names.get(s)!, dynamicClasses);
    mergeRules(root);
    const sheet = minify(root) + common + (extra[name] ?? "");
    if (/<\/style/i.test(sheet)) throw Error("Unsafe stylesheet");
    for (const [file, html] of group) {
      const text = html.replace(/ class="([^"]*)"/g, (_, value: string) => {
        const token = names.get(value);
        if (!token) throw Error("Unknown class in " + file);
        return (
          ' class="' +
          [token, ...value.split(/\s+/).filter((s) => dynamicClasses.has(s))].join(" ") +
          '"'
        );
      });
      pages.set(
        file,
        text.replace("</head>", () => "<style>" + sheet + "</style></head>"),
      );
    }
  }
}
