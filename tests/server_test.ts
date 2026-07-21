// End-to-end test of the HTTP + WS server with a fake gh backend and a stub
// claude binary — exercises the same paths the UI uses, including a live
// WebSocket terminal round-trip through the real PTY.

import { assert, assertEquals, assertStringIncludes } from "./asserts.ts";
import { makeHandler } from "../server/router.ts";
import { SessionRegistry } from "../server/sessions.ts";
import { ReviewSubmission } from "../server/gh.ts";
import { fakeGh, fixtureConfig, makeClaudeStub } from "./fixtures.ts";

async function withServer(fn: (base: string, reviews: Array<{ number: number; review: ReviewSubmission }>) => Promise<void>) {
  // Stub `claude`: proves the prompt reaches the child verbatim through the PTY.
  const stub = await makeClaudeStub();
  const stubDir = stub.dir;
  const config = fixtureConfig({ workdir: stubDir, claudeBin: stub.bin });
  const reviews: Array<{ number: number; review: ReviewSubmission }> = [];
  const sessions = new SessionRegistry();
  const handler = makeHandler({ config, gh: fakeGh(reviews), sessions });
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, handler);
  const base = `http://127.0.0.1:${(server.addr as Deno.NetAddr).port}`;
  try {
    await fn(base, reviews);
  } finally {
    sessions.disposeAll();
    await server.shutdown();
    await Deno.remove(stubDir, { recursive: true });
  }
}

Deno.test("server: config, prs, diff endpoints", async () => {
  await withServer(async (base) => {
    const config = await (await fetch(`${base}/api/config`)).json();
    assertEquals(config.defaultRepo, "acme/api");

    const prs = await (await fetch(`${base}/api/prs?repo=acme/api`)).json();
    assertEquals(prs[0].number, 1);

    const diff = await (await fetch(`${base}/api/pr/1/diff?repo=acme/api`)).text();
    assertStringIncludes(diff, "+hello");

    const missingRepo = await fetch(`${base}/api/prs`);
    assertEquals(missingRepo.status, 400);
    await missingRepo.body?.cancel();
  });
});

Deno.test("server: review submission round-trip", async () => {
  await withServer(async (base, reviews) => {
    const res = await fetch(`${base}/api/pr/1/review?repo=acme/api`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        event: "COMMENT",
        body: "",
        comments: [{ path: "hello.txt", line: 2, side: "RIGHT", body: "nice" }],
      }),
    });
    assertEquals(res.status, 200);
    await res.body?.cancel();
    assertEquals(reviews.length, 1);
    assertEquals(reviews[0].review.comments[0].path, "hello.txt");
  });
});

Deno.test("server: claude session launches with composed prompt over a real PTY", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/sessions/claude`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        instruction: "clean up these comments",
        selection: { path: "hello.txt", startLine: 1, endLine: 2, side: "additions" },
        pr: { number: 1, title: "Test PR", repo: "acme/api" },
      }),
    });
    assertEquals(res.status, 200);
    const info = await res.json();
    assertStringIncludes(info.prompt, "clean up these comments");
    assertStringIncludes(info.prompt, "hello.txt, lines 1-2");

    // Attach over WebSocket and collect output from the stub.
    const ws = new WebSocket(`${base.replace("http", "ws")}/pty/${info.id}`);
    ws.binaryType = "arraybuffer";
    const output = await new Promise<string>((resolve, reject) => {
      let out = "";
      const timeout = setTimeout(() => reject(new Error(`timeout; got: ${out}`)), 10000);
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") {
          const msg = JSON.parse(ev.data);
          if (msg.t === "exit") {
            clearTimeout(timeout);
            resolve(out);
          }
          return;
        }
        out += new TextDecoder().decode(new Uint8Array(ev.data as ArrayBuffer));
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("ws error"));
      };
    });
    ws.close();
    assertStringIncludes(output, "CLAUDE-STUB PROMPT:[clean up these comments");
    assertStringIncludes(output, "hello.txt, lines 1-2");
  });
});

Deno.test("server: interactive shell session over WebSocket", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/sessions/shell`, { method: "POST" });
    const info = await res.json();
    assert(info.live);

    const ws = new WebSocket(`${base.replace("http", "ws")}/pty/${info.id}`);
    ws.binaryType = "arraybuffer";
    const sawMarker = await new Promise<boolean>((resolve, reject) => {
      let out = "";
      const timeout = setTimeout(() => reject(new Error(`timeout; got: ${out}`)), 10000);
      ws.onopen = () => {
        ws.send(JSON.stringify({ t: "resize", cols: 120, rows: 30 }));
        ws.send(JSON.stringify({ t: "stdin", data: "echo diffo-$((20+22))\n" }));
      };
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") return;
        out += new TextDecoder().decode(new Uint8Array(ev.data as ArrayBuffer));
        if (out.includes("diffo-42")) {
          clearTimeout(timeout);
          resolve(true);
        }
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("ws error"));
      };
    });
    ws.close();
    assert(sawMarker);

    // Session should be listed, then killable.
    const list = await (await fetch(`${base}/api/sessions`)).json();
    assertEquals(list.length, 1);
    const kill = await fetch(`${base}/api/sessions/${info.id}/kill`, { method: "POST" });
    assertEquals(kill.status, 200);
    await kill.body?.cancel();
  });
});

Deno.test("server: static index and bundle are served", async () => {
  await withServer(async (base) => {
    const index = await (await fetch(`${base}/`)).text();
    assertStringIncludes(index, "diffo");
    const wasm = await fetch(`${base}/ghostty-vt.wasm`);
    assertEquals(wasm.status, 200);
    assertEquals(wasm.headers.get("content-type"), "application/wasm");
    await wasm.body?.cancel();
    const traversal = await fetch(`${base}/../deno.json`);
    assert(traversal.status === 404 || traversal.status === 400);
    await traversal.body?.cancel();
  });
});
