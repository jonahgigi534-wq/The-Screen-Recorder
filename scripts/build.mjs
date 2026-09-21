// Builds main, preload and all renderer entry points with esbuild,
// then copies static HTML/CSS into dist. Fast enough to run on every `npm run dev`.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = {
  bundle: true,
  sourcemap: false,
  minify: false,
  logLevel: "silent",
  target: "es2022",
};

// Main + preload run in Node/Electron context.
await build({
  ...common,
  entryPoints: [path.join(root, "src/main/main.ts")],
  outfile: path.join(dist, "main/main.js"),
  platform: "node",
  format: "cjs",
  external: ["electron", "ffmpeg-static"],
});

await build({
  ...common,
  entryPoints: [path.join(root, "src/preload/preload.ts")],
  outfile: path.join(dist, "preload/preload.js"),
  platform: "node",
  format: "cjs",
  external: ["electron"],
});

// Renderer entry points (browser context, plain IIFE loaded by each page).
const renderers = ["launcher", "controlbar", "bubble", "region", "countdown"];
for (const name of renderers) {
  const srcDir = path.join(root, "src/renderer", name);
  const outDir = path.join(dist, "renderer", name);
  await build({
    ...common,
    entryPoints: [path.join(srcDir, `${name}.ts`)],
    outfile: path.join(outDir, `${name}.js`),
    platform: "browser",
    format: "iife",
  });
  for (const f of ["index.html", `${name}.css`]) {
    const src = path.join(srcDir, f);
    if (existsSync(src)) cpSync(src, path.join(outDir, f));
  }
}

console.log("build ok -> dist/");
