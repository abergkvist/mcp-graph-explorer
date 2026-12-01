// Builds the published package: one bundle with the normalizer inside, plus the built view.
import { chmodSync, copyFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

process.chdir(new URL(".", import.meta.url).pathname);
const { dependencies, optionalDependencies } = JSON.parse(await readFile("package.json", "utf8"));

rmSync("dist", { recursive: true, force: true });
await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: Object.keys({ ...dependencies, ...optionalDependencies }), // also covers their subpaths
});
chmodSync("dist/index.js", 0o755);

// A missing file throws: better no package than one without its view.
copyFileSync("../view/dist/index.html", "dist/view.html");
copyFileSync("../view/dist/licenses.md", "dist/view-licenses.md");
copyFileSync("../../data/trains.rl", "dist/example.rl");
copyFileSync("../../README.md", "README.md");
copyFileSync("../../LICENSE", "LICENSE");
