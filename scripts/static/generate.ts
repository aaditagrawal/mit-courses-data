// Build the complete public tree in a private directory before swapping.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getAllCourseSummaries } from "@/lib/courses";
import { getAllDegreeSummaries, getDegreeData } from "@/lib/degrees";
import { getDepartmentBySlug, getDepartmentSummaries } from "@/lib/catalogue/search";
import type { Directory } from "./data";
import { buildIndex } from "./ranked/build";
import { pack } from "./search/payload.js";
import { templates, bundle, graphScript } from "./compile";
import { stylePages } from "./styles";

const root = resolve("out");
const read = (file: string) => readFileSync(file, "utf8");
const hashed = (body: string | Uint8Array) => Bun.hash(body).toString(16).padStart(16, "0");
function inline(code: string) {
  // In particular, a title containing markup must never close a script.
  const safe = code.replace(/<(?=\/?script|!--)/gi, "\\x3C");
  if (/<\/script|<!--/i.test(safe)) throw Error("Unsafe inline script");
  return safe;
}
async function build(stage: string) {
  const output = join(stage, "public");
  mkdirSync(output);
  cpSync("public", output, { recursive: true });
  const put = (file: string, body: string | Uint8Array) => {
    const dest = join(output, file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body);
  };
  const asset = (name: string, body: string | Uint8Array) => {
    const file = "assets/" + name.replace(".", "." + hashed(body) + ".");
    put(file, body);
    return "/" + file;
  };
  const { render, css } = await templates();
  const mono = asset(
    "commit-mono.woff2",
    readFileSync("node_modules/@fontsource/commit-mono/files/commit-mono-latin-400-normal.woff2"),
  );
  const sans = asset(
    "instrument-sans.woff2",
    readFileSync("scripts/static/fonts/instrument-sans-latin.woff2"),
  );
  const extended = asset(
    "instrument-sans-ext.woff2",
    readFileSync("scripts/static/fonts/instrument-sans-latin-ext.woff2"),
  );
  put("vis-network-license.txt", read("node_modules/vis-network/LICENSE-MIT"));
  put("instrument-sans-license.txt", read("scripts/static/fonts/OFL.txt"));
  const fonts = `@font-face{font-family:"Instrument Sans";font-style:normal;font-weight:400 700;font-display:swap;src:url(${extended}) format("woff2");unicode-range:U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+304,U+308,U+329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF}@font-face{font-family:"Instrument Sans";font-style:normal;font-weight:400 700;font-display:swap;src:url(${sans}) format("woff2");unicode-range:U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}@font-face{font-family:"Commit Mono";font-weight:400;font-display:swap;src:url(${mono}) format("woff2")}`;
  const icon = readFileSync("src/app/favicon.ico");
  put("favicon.ico", icon);
  const courses = getAllCourseSummaries(),
    degrees = getAllDegreeSummaries();
  const search = asset("search.json", pack({ courses, degrees }));
  const directory: Directory = {
    degrees: degrees.map(({ slug }) => ({
      slug,
      file: asset("plan-" + slug + ".json", JSON.stringify(getDegreeData(slug))),
    })),
    departments: getDepartmentSummaries().map(({ name, slug, courseCount }) => ({
      name,
      slug,
      courseCount,
      file: asset(
        "department-" + slug.toLowerCase() + ".json",
        JSON.stringify(getDepartmentBySlug(slug)),
      ),
    })),
  };
  const [theme, ranker] = await Promise.all([bundle("theme.ts"), bundle("ranked/engine.ts")]);
  const client = await bundle("client.ts", {
    INDEX: asset("catalogue.gz", Bun.gzipSync(buildIndex(), { level: 9 })),
    RANKER: asset("ranker.js", ranker),
    DIRECTORY: asset("directory.json", JSON.stringify(directory)),
  });
  const script = asset("site.js", client);
  const pages = await render(search, "/favicon.ico?v=" + hashed(icon), sans, script);
  const map = await graphScript(asset);
  const source = [read("src/app/reset.css"), read("src/styles/selectors.css"), css].join("\n");
  stylePages(pages, source, fonts + read("scripts/static/site.css"), {
    "explore.html": read("scripts/static/map/style.css") + read("src/styles/graph-controls.css"),
    "webmcp.html": read("src/styles/webmcp.css"),
  });
  // Prefetch static documents only on deliberate pointer or touch intent.
  const prefetch = JSON.stringify({
    prefetch: [
      {
        where: {
          or: [
            "/",
            "/course/*",
            "/degree",
            "/degree/*",
            "/mini-projects",
            "/project-work",
            "/project-work-honours",
            "/explore",
            "/webmcp",
          ].map((href_matches) => ({ href_matches })),
        },
        eagerness: "moderate",
      },
    ],
  });
  const start =
    "<script>" +
    inline(theme) +
    '</script><script type="speculationrules">' +
    prefetch +
    "</script>";
  for (const [file, html] of pages) {
    let text = html.replace("<style>", () => start + "<style>");
    if (file === "explore.html")
      text = text.replace(
        "</body>",
        () => '<script type="module">' + inline(map) + "</script></body>",
      );
    put(file, text);
  }
  // Existing Next clients may still send RSC:1 to the homepage. The domain
  // rewrite delivers HTML here, causing a full navigation to the current site.
  put("index.rsc", read(join(output, "index.html")));
  put(
    "_headers",
    `/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
/favicon.ico
  ! Cache-Control
  Cache-Control: public, max-age=86400
/index.rsc
  ! Content-Type
  Content-Type: text/html; charset=utf-8
/*
  X-Content-Type-Options: nosniff
`,
  );
  put("_redirects", "/api-docs /webmcp 301\n/api-docs/ /webmcp 301\n");
  console.log(
    `Built ${pages.size} static pages including ${courses.length} courses and ${degrees.length} degrees.`,
  );
}

mkdirSync(root, { recursive: true });
const stage = mkdtempSync(join(root, ".build-"));
try {
  await build(stage);
  const target = join(root, "public"),
    previous = join(stage, "previous");
  if (existsSync(target)) renameSync(target, previous);
  try {
    renameSync(join(stage, "public"), target);
  } catch (error) {
    if (existsSync(target)) renameSync(target, join(stage, "public"));
    if (existsSync(previous)) renameSync(previous, target);
    throw error;
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
