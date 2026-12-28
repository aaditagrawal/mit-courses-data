import { createRequire } from "node:module";
import { mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getGraphData } from "@/lib/graph";
import { buildGraph } from "./map/graph";
import { layout } from "./map/layout";
import { pack } from "./map/pack";

// Compile the same StyleX module and JSX as the Next site, replacing the router,
// graph and interactive widgets with their non-hydrating counterparts.
export async function templates() {
  const load = createRequire(import.meta.url);
  const babel = load("@babel/core");
  const plugin = load("@stylexjs/babel-plugin");
  const filename = resolve("src/styles/site.stylex.js");
  const rules = babel.transformSync(readFileSync(filename, "utf8"), {
    filename,
    babelrc: false,
    configFile: false,
    plugins: [[plugin, { ...load("../../stylex.config.cjs"), dev: false }]],
  });
  const css = plugin.processStylexRules(rules.metadata.stylex, false);
  const compiled = await Bun.build({
    target: "bun",
    format: "esm",
    entrypoints: [resolve(import.meta.dir, "render.tsx")],
    external: [
      "@stylexjs/stylex",
      "lucide-react",
      "react",
      "react-dom",
      "clsx",
      "@radix-ui/react-slot",
      "next-themes",
    ],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [
      {
        name: "static-renderer",
        setup(b) {
          b.onResolve(
            {
              filter:
                /^(?:next\/(?:link|navigation)|@\/components\/(?:CommandMenu|ExploreGraph)|@radix-ui\/react-collapsible)$/,
            },
            () => ({ path: resolve(import.meta.dir, "adapters.tsx") }),
          );
          b.onLoad({ filter: /site\.stylex\.js$/ }, () => ({ contents: rules.code, loader: "js" }));
        },
      },
    ],
  });
  if (!compiled.success) throw new AggregateError(compiled.logs);
  const file = resolve(".wrangler", "render-" + process.pid + ".mjs");
  mkdirSync(".wrangler", { recursive: true });
  await Bun.write(file, compiled.outputs[0]);
  try {
    const renderer: typeof import("./render") = await import(pathToFileURL(file).href);
    return { render: renderer.render, css };
  } finally {
    unlinkSync(file);
  }
}

export async function bundle(
  entry: string,
  constants: Record<string, string | ReturnType<typeof pack>> = {},
) {
  const result = await Bun.build({
    entrypoints: [resolve(import.meta.dir, entry)],
    minify: true,
    target: "browser",
    format: "esm",
    plugins: [
      {
        name: "build-data",
        setup(b) {
          b.onResolve({ filter: /^virtual:/ }, (args) => ({
            path: args.path,
            namespace: "constants",
          }));
          b.onLoad({ filter: /.*/, namespace: "constants" }, () => ({
            contents: Object.entries(constants)
              .map(([key, value]) => "export const " + key + "=" + JSON.stringify(value))
              .join("\n"),
            loader: "js",
          }));
        },
      },
    ],
  });
  if (!result.success) throw new AggregateError(result.logs);
  return (await result.outputs[0].text()).trim();
}

const line = (str: string) => str.replace(/\r\n?|\n/g, "\r");
export async function graphScript(asset: (name: string, body: string) => string) {
  const data = getGraphData(),
    graph = buildGraph(data);
  const packed = pack(data, graph, layout(graph));
  const departments = [...new Set(data.courses.map((course) => course.department || "Unknown"))];
  const late = asset(
    "map-late.js",
    await bundle("map/client/late.ts", {
      TITLES: data.courses.map((c) => line(c.title)).join("\n"),
      DEPT: packed.dept,
      DEPARTMENTS: departments.map(line).join("\n"),
      DEGREES: data.degrees
        .filter((d) => d.courses.length)
        .map((d) => line(d.title))
        .join("\n"),
    }),
  );
  return bundle("map/client/main.ts", { DATA: packed, LATE: late });
}
