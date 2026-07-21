/// <reference path="./types/desktop.d.ts" />
// diffo — PR reviewer with Pierre diffs, gh, and Claude Code in a ghostty terminal.
//
// Runs identically two ways (the handler is the same either way):
//   deno task dev      — plain Deno.serve; open the printed URL in a browser
//   deno task desktop  — `deno desktop` wraps the same server in a native window

import { loadConfig } from "./server/config.ts";
import { makeGhClient, makeGhRunner } from "./server/gh.ts";
import { SessionRegistry } from "./server/sessions.ts";
import { makeHandler } from "./server/router.ts";

const config = loadConfig();
const gh = makeGhClient(makeGhRunner(config.ghBin));
const sessions = new SessionRegistry();
const handler = makeHandler({ config, gh, sessions });

// Under `deno desktop`, DENO_SERVE_ADDRESS makes Deno.serve bind the port the
// webview will navigate to; under `deno run` we pick our own.
const desktopAddr = Deno.env.get("DENO_SERVE_ADDRESS");
const server = desktopAddr
  ? Deno.serve(handler)
  : Deno.serve({
    hostname: "127.0.0.1",
    port: Number(Deno.env.get("DIFFO_PORT") ?? 0),
    onListen({ hostname, port }) {
      console.log(`diffo running: http://${hostname}:${port}`);
      console.log(`  workdir: ${config.workdir}`);
      console.log(`  repo:    ${config.defaultRepo ?? "(pick one in the UI or set DIFFO_REPO)"}`);
    },
  }, handler);

// Feature-detect the `deno desktop` runtime and adopt the startup window.
const BrowserWindow = (Deno as unknown as { BrowserWindow?: DiffoBrowserWindowConstructor }).BrowserWindow;
if (BrowserWindow) {
  const win = new BrowserWindow({ title: "diffo", width: 1440, height: 940 });
  win.addEventListener("close", () => {
    sessions.disposeAll();
    Deno.exit(0);
  });
}

const shutdown = () => {
  sessions.disposeAll();
  server.shutdown();
  Deno.exit(0);
};
try {
  Deno.addSignalListener("SIGINT", shutdown);
  Deno.addSignalListener("SIGTERM", shutdown);
} catch {
  // signal listeners unavailable on some platforms/modes; fine
}
