// Build-time CSS work: purge to what a set of pages can match, shorten specificity sentinels, map class strings to tokens.
// Rules are only removed, or have their selectors rewritten one for one. They are never reordered.
import { parse, type Root, type Container, type Declaration } from "postcss";

export interface Usage {
  classes: Set<string>;
  strings: Set<string>;
  tags: Set<string>;
  attrs: Set<string>;
}
/** Elements the page scripts create, or are likely to. Kept in the reset although no static page may hold them. */
export const SCRIPTED_TAGS = [
  "a",
  "b",
  "button",
  "code",
  "em",
  "input",
  "kbd",
  "li",
  "mark",
  "ol",
  "p",
  "small",
  "span",
  "strong",
  "ul",
];
/** Attributes the browser or a script toggles at run time. */
export const SCRIPTED_ATTRS = ["open", "hidden"];
/** Classes a script puts on elements. `dark` is the theme switch: no static page carries it. */
export const SCRIPTED_CLASSES = ["dark"];

const val = (v: string) =>
  v
    .replace(
      new RegExp(`(${QUOTED})|\\s*,\\s*|\\s+`, "g"),
      (m, text) => text ?? (m.includes(",") ? "," : " "),
    )
    .trim();
const sel = (s: string) =>
  s
    .replace(
      new RegExp(`(${QUOTED})|\\s*([>,])\\s*|\\s+`, "g"),
      (_, text, sign) => text ?? sign ?? " ",
    )
    .trim();
const same = (a: any, b: any) =>
  a?.type === "atrule" &&
  b?.type === "atrule" &&
  a.name === b.name &&
  a.params === b.params &&
  (a.name === "media" || a.name === "supports");
const fams = (r: any): Set<string> | null => {
  if (r.type !== "rule") return null;
  const f = new Set<string>();
  for (const d of r.nodes) {
    if (d.type !== "decl") return null;
    f.add(d.prop === "all" ? "*" : family(d.prop));
  }
  return f;
};
const body = (r: any) => r.nodes.map(String).join(";");
export function usage(
  pages: Iterable<string>,
  extra: { tags?: string[]; attrs?: string[]; classes?: string[] } = {},
): Usage {
  const u: Usage = {
    classes: new Set([...SCRIPTED_CLASSES, ...(extra.classes ?? [])]),
    strings: new Set(),
    tags: new Set([...SCRIPTED_TAGS, ...(extra.tags ?? [])]),
    attrs: new Set([...SCRIPTED_ATTRS, ...(extra.attrs ?? [])]),
  };
  for (const a of extra.attrs ?? []) if (!a.includes("=")) u.attrs.add(a + "=*"); // named alone: any value
  const seen = new Set<string>(); // whole start tags: React escapes '>' in attribute values, and most tags repeat
  for (const h of pages) for (const m of h.match(/<[a-z][^>]*>/gi) ?? []) seen.add(m);
  for (const t of seen) {
    const m = t.match(/^<([a-z][a-z0-9]*)([\s\S]*?)\/?>$/i);
    if (!m) continue;
    u.tags.add(m[1].toLowerCase());
    for (const a of m[2].matchAll(/\s([^\s=>/"]+)(?:="([^"]*)")?/g)) {
      const name = a[1].toLowerCase();
      u.attrs.add(name);
      if (name === "class") {
        u.strings.add(a[2]);
        for (const c of a[2].split(/\s+/)) if (c) u.classes.add(c);
      } else if (name.startsWith("data-") || name === "type") u.attrs.add(name + "=" + a[2]);
    }
  }
  return u;
}

/** Drops balanced `:not(...)` groups: what is inside must NOT match, so it never makes a selector impossible. */
function withoutNot(s: string) {
  for (let i; (i = s.indexOf(":not(")) >= 0;) {
    let d = 0,
      j = i + 4;
    for (; j < s.length; j++) {
      if (s[j] === "(") d++;
      else if (s[j] === ")" && --d === 0) break;
    }
    s = s.slice(0, i) + s.slice(j + 1);
  }
  return s;
}
// Shadow parts that only exist inside input types and elements the pages do not have.
const PART_NEEDS: [RegExp, (u: Usage) => boolean][] = [
  [
    /::-webkit-(date|calendar)/,
    (u) =>
      ["date", "time", "datetime-local", "month", "week"].some((t) => u.attrs.has("type=" + t)),
  ],
  [/::file-selector-button/, (u) => u.attrs.has("type=file")],
  [/::-webkit-(inner|outer)-spin-button/, (u) => u.attrs.has("type=number")],
  [/:-moz-ui-invalid/, (u) => u.attrs.has("required") || u.attrs.has("pattern")],
];
/** An attribute selector, or a quoted string: nothing inside is a class, tag or combinator. */
const QUOTED = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/.source,
  ATTR = `\\[(?:${QUOTED}|[^\\]"'])*\\]`,
  CLASS = /\.(-?(?:[A-Za-z_\u0080-\uffff]|\\.)(?:[\w\u0080-\uffff-]|\\.)*)/.source;
const nameOf = (c: string) => {
  if (/\\[0-9a-f\n]/i.test(c)) throw Error("Unsupported escape in class selector: " + c);
  return c.replace(/\\(.)/g, "$1");
};
/** False only when the selector cannot match anything in the pages, in any state. When in doubt, true. */
export function canMatch(selector: string, u: Usage): boolean {
  const s = withoutNot(selector);
  for (const [re, ok] of PART_NEEDS) if (re.test(s) && !ok(u)) return false;
  // Alternatives, and arguments that are not selectors (:nth-child(odd), :lang(en)): keep rather than reason about them.
  if (/:(?:is|where)\([^)]*,|:(?!(?:is|where|has)\()[\w-]+\(/.test(s)) return true;
  const bare = s.replace(new RegExp(ATTR, "g"), (a) => {
    const m = a.match(/^\[([\w-]+)(?:([*^$~|]?)=["']?([^"'\]]*)["']?)?\]$/);
    return !m
      ? ""
      : m[1] === "class"
        ? ""
        : u.attrs.has(m[1]) &&
            (m[3] === undefined ||
              m[2] ||
              !m[1].startsWith("data-") ||
              u.attrs.has(m[1] + "=" + m[3]) ||
              u.attrs.has(m[1] + "=*"))
          ? ""
          : ".\u0000missing";
  });
  if (bare.includes("\u0000")) return false;
  for (const m of bare.matchAll(new RegExp(CLASS, "g")))
    if (!u.classes.has(nameOf(m[1]))) return false;
  for (const m of bare
    .replace(new RegExp(CLASS, "g"), " ")
    .replace(/::?[\w-]+/g, "")
    .matchAll(/(?<![\w-])([a-z][a-z0-9]*)(?![\w-])/gi))
    if (!u.tags.has(m[1].toLowerCase()) && m[1] !== "html" && m[1] !== "body") return false;
  return true;
}

const VAR = /var\(\s*(--[\w-]+)/g;
export interface PurgeOptions {
  keepTokens?: boolean;
}
/**
 * keepTokens (default true) keeps every design token in :root/.dark, also ones no kept rule reads.
 * Unread private `--tw-*` plumbing goes either way: nothing can observe it.
 */
export function purge(css: string, u: Usage, inlineReads = "", opt: PurgeOptions = {}) {
  const root = parse(css),
    keepTokens = opt.keepTokens ?? true;
  root.walkComments((c) => {
    c.remove();
  });
  root.walkRules((r) => {
    if (r.parent?.type === "atrule" && r.parent.name.endsWith("keyframes")) return;
    const keep = r.selectors.filter((s) => canMatch(s, u));
    if (!keep.length) r.remove();
    else if (keep.length !== r.selectors.length) r.selectors = keep;
  });
  // Fixpoint: a private variable nobody reads, or a keyframe nobody names, goes; that can free others.
  for (let changed = true; changed;) {
    changed = false;
    const read = new Set<string>([...inlineReads.matchAll(VAR)].map((m) => m[1]));
    let anim = "";
    root.walkDecls((d) => {
      for (const m of d.value.matchAll(VAR)) read.add(m[1]);
      if (/^(-webkit-)?animation(-name)?$/.test(d.prop) || d.prop.startsWith("--"))
        anim += " " + d.value;
    });
    const token = (d: Declaration) =>
      keepTokens &&
      !d.prop.startsWith("--tw-") &&
      /^(:root(,\s*:host)?|\.dark)$/.test(d.parent?.type === "rule" ? d.parent.selector : "");
    root.walkDecls(/^--/, (d) => {
      if (!read.has(d.prop) && !token(d)) {
        d.remove();
        changed = true;
      }
    });
    root.walkAtRules((a) => {
      if (a.name === "property" && !read.has(a.params)) {
        a.remove();
        changed = true;
      } else if (
        a.name === "keyframes" &&
        !new RegExp("(^|\\s)" + a.params + "(\\s|$|,)").test(anim)
      ) {
        a.remove();
        changed = true;
      }
    });
    const empty = (c: Container) => {
      c.each((n) => {
        if ("nodes" in n && n.nodes) {
          empty(n);
          if (!n.nodes.length && (n.type !== "atrule" || n.name !== "layer")) {
            n.remove();
            changed = true;
          }
        }
      });
    };
    empty(root);
  }
  return root;
}

/** `:not(#\#)` repeated n times only adds specificity (n,0,0). One `:not()` holding n ids adds the same. */
export function shortSentinels(selector: string) {
  return selector.replace(/(?::not\(#\\#\))+/g, (m) => ":not(" + "#_".repeat(m.length / 9) + ")");
}

export function minify(root: Root): string {
  const out = (n: any): string => {
    if (n.type === "decl")
      return (
        n.prop +
        ":" +
        (n.prop.startsWith("--") ? n.value.trim() : val(n.value)) +
        (n.important ? "!important" : "")
      );
    if (n.type === "rule") return sel(n.selector) + "{" + n.nodes.map(out).join(";") + "}";
    if (n.type === "atrule")
      return (
        "@" +
        n.name +
        (n.params ? " " + n.params : "") +
        (n.nodes
          ? "{" +
            n.nodes
              .map(
                (c: any, i: number) =>
                  out(c) + (c.type === "decl" && i < n.nodes.length - 1 ? ";" : ""),
              )
              .join("") +
            "}"
          : ";")
      );
    return "";
  };
  return root.nodes.map(out).join("");
}

/** Short, stable class tokens: a, b, ... z, aa, ... never two that differ only by case. */
export function tokenName(i: number): string {
  let s = "";
  i++;
  while (i > 0) {
    i--;
    s = String.fromCharCode(97 + (i % 26)) + s;
    i = Math.floor(i / 26);
  }
  return s;
}

/** Rewrites each class to `:is(tokens of every class string that holds it)`. Same matches, same specificity, same order. */
export function mapClasses(
  root: Root,
  strings: string[],
  token: (s: string) => string,
  keep: ReadonlySet<string>,
) {
  const cache = new Map<string, string[]>();
  const holders = (c: string) => {
    let t = cache.get(c);
    if (!t)
      cache.set(
        c,
        (t = strings.filter((s) => s.split(/\s+/).includes(c)).map((s) => "." + token(s))),
      );
    return t;
  };
  root.walkRules((r) => {
    if (r.parent?.type === "atrule" && r.parent.name.endsWith("keyframes")) return;
    r.selectors = r.selectors.map((s) =>
      s.replace(new RegExp(`(${ATTR})|${CLASS}`, "g"), (all, attr, cls) => {
        if (attr) {
          const part = attr.match(/^\[class\*=["']?([\w-]+)["']?\]$/)?.[1];
          if (!part) {
            if (/^\[\s*class\s*[~|^$*]?=/i.test(attr))
              throw Error("Class names are rewritten, so this selector cannot be kept: " + s);
            return all;
          }
          const t = strings
            .filter((x) => x.split(/\s+/).some((c) => !keep.has(c) && c.includes(part)))
            .map((x) => "." + token(x))
            .concat([...keep].filter((c) => c.includes(part)).map((c) => "." + c));
          return t.length ? ":is(" + t.join(",") + ")" : ".none-";
        }
        if (keep.has((cls = nameOf(cls)))) return all;
        const t = holders(cls);
        return t.length === 0 ? ".none-" : t.length === 1 ? t[0] : ":is(" + t.join(",") + ")";
      }),
    );
  });
}

const FAMILY = new Map(
  Object.entries({
    top: "inset",
    left: "inset",
    right: "inset",
    bottom: "inset",
    row: "gap",
    column: "gap",
    columns: "gap",
    rule: "gap",
    logical: "size",
    place: "align",
    justify: "align",
    line: "font",
    letter: "font",
    white: "text",
    min: "size",
    max: "size",
    width: "size",
    height: "size",
    block: "size",
    inline: "size",
  }),
);
export const family = (p: string) => {
  if (p.startsWith("--")) return p;
  const s = p
    .replace(/^-(webkit|moz|ms)-/, "")
    .replace(/^grid-(?=(?:row-|column-)?gap$)|^(?:page|column)-(?=break-)/, "")
    .replace(/^word-wrap$/, "overflow")
    .split("-")[0]; /* old names of the same property */
  return FAMILY.get(s) ?? s;
};
/**
 * Joins a later rule into an earlier one with the same selector (or adjacent rules with the same body), only when no
 * rule in between sets a property of the same family. The cascade result is therefore the same for every element.
 */
export function mergeRules(root: Container) {
  root.each((n) => {
    if (n.type === "atrule" && n.nodes && !/keyframes|property|font-face/.test(n.name)) {
      while (same(n, n.next())) {
        const x = n.next();
        if (x?.type !== "atrule") break;
        n.append(...x.nodes!.map((c) => c.clone()));
        x.remove();
      }
      mergeRules(n);
    }
  });
  for (let i = 0; i < root.nodes!.length; i++) {
    const base = root.nodes![i];
    if (base.type !== "rule" || !fams(base)) continue;
    const between = new Set<string>();
    for (let j = i + 1; j < root.nodes!.length; j++) {
      const r = root.nodes![j],
        f = fams(r);
      if (r.type !== "rule" || !f || between.has("*") || f.has("*")) break; // at-rules are barriers
      if (r.selector === base.selector && ![...f].some((x) => between.has(x))) {
        base.append(...r.nodes!.map((c) => c.clone()));
        r.remove();
        j--;
        continue;
      }
      for (const x of f) between.add(x);
    }
  }
  root.each((n) => {
    if (n.type !== "rule" || /::?-/.test(n.selector)) return;
    for (
      let x: any;
      (x = n.next()) && x.type === "rule" && !/::?-/.test(x.selector) && body(x) === body(n);
    ) {
      n.selector += "," + x.selector;
      x.remove();
    }
  });
}
