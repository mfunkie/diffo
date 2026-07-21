// Run the full app against the fake gh backend with a stub claude binary:
//   deno task dev:fixture
// Useful for trying the UI (diff rendering, selection, terminals) with no
// gh auth and without launching real Claude sessions.

import { makeHandler } from "../server/router.ts";
import { SessionRegistry } from "../server/sessions.ts";
import { fakeGh, fixtureConfig, makeClaudeStub } from "./fixtures.ts";

const stub = await makeClaudeStub();
const useRealClaude = Deno.env.get("DIFFO_FIXTURE_REAL_CLAUDE") === "1";
const config = fixtureConfig(useRealClaude ? {} : { claudeBin: stub.bin, workdir: stub.dir });
const sessions = new SessionRegistry();
const handler = makeHandler({ config, gh: fakeGh(), sessions });

Deno.serve({
  hostname: "127.0.0.1",
  port: Number(Deno.env.get("DIFFO_PORT") ?? 0),
  onListen({ hostname, port }) {
    console.log(`diffo (fixture mode): http://${hostname}:${port}`);
  },
}, handler);
