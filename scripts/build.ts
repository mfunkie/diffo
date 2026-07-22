// Build the browser bundle and stage runtime assets into web/dist/.
// Run via `deno task build` (also invoked by the dev/desktop/test tasks).

const root = new URL("..", import.meta.url);
const dist = new URL("web/dist/", root);

await Deno.mkdir(dist, { recursive: true });

// 1. Bundle the frontend (esbuild-based `deno bundle`, npm deps included).
const bundle = new Deno.Command(Deno.execPath(), {
  args: [
    "bundle",
    "--platform",
    "browser",
    "--minify",
    "-o",
    new URL("app.js", dist).pathname,
    new URL("web/main.tsx", root).pathname,
  ],
  cwd: root.pathname,
  stdout: "inherit",
  stderr: "inherit",
}).outputSync();
if (!bundle.success) {
  console.error("deno bundle failed");
  Deno.exit(1);
}

// 2. Stage the ghostty-web wasm next to the bundle (its loader fetches
// ./ghostty-vt.wasm or /ghostty-vt.wasm relative to the page).
const wasmSrc = import.meta.resolve("ghostty-web/ghostty-vt.wasm");
await Deno.copyFile(new URL(wasmSrc), new URL("ghostty-vt.wasm", dist));

console.log("build complete: web/dist/app.js + ghostty-vt.wasm");
