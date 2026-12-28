// The Worker build needs only static assets and the ranked index. A repeat
// invocation can skip importing React, Babel, and the graph simulator entirely.
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const stamp = ".wrangler/static-build.json";
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    return entry.isDirectory() ? files(file) : [file];
  });
}
function fingerprint(paths: string[]) {
  const digest = new Bun.CryptoHasher("sha256");
  for (const file of paths.toSorted()) {
    const data = readFileSync(file);
    digest.update(file + "\0" + data.length + "\0");
    digest.update(data);
  }
  return digest.digest("hex");
}
const inputs = () =>
  fingerprint([
    "package.json",
    "bun.lock",
    "tsconfig.json",
    "stylex.config.cjs",
    ...["src", "scripts/static", "branch-json", "degree-json", "public"].flatMap(files),
  ]);
const outputs = () => fingerprint(["out/index.bin", ...files("out/public")]);
const source = inputs();
function current() {
  if (process.argv.includes("--force") || !existsSync(stamp)) return false;
  try {
    const saved = JSON.parse(readFileSync(stamp, "utf8"));
    return saved.runtime === Bun.version && saved.source === source && saved.output === outputs();
  } catch {
    return false;
  }
}
if (current()) console.log("Static pages and search index are up to date.");
else {
  await import("./generate");
  if (inputs() !== source)
    throw Error("Source files changed during the build. Run workers:build again.");
  const temp = stamp + "." + process.pid;
  writeFileSync(temp, JSON.stringify({ runtime: Bun.version, source, output: outputs() }));
  renameSync(temp, stamp);
}
