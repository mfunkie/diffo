// Launch the compiled diffo.app. macOS `open` only focuses an already-running
// instance, so a stale process from a previous build is killed first — without
// this, `deno task desktop` would rebuild the bundle but keep showing old code.

const appDir = new URL("../diffo.app", import.meta.url).pathname;
const exePath = `${appDir}/Contents/MacOS/laufey_webview`;

async function run(cmd: string, ...args: string[]): Promise<number> {
  const out = await new Deno.Command(cmd, { args, stdout: "inherit", stderr: "inherit" })
    .output();
  return out.code;
}

const killed = await run("pkill", "-f", exePath) === 0;
if (killed) {
  // Let the old instance tear down before relaunching.
  await new Promise((resolve) => setTimeout(resolve, 500));
}

Deno.exit(await run("open", appDir));
