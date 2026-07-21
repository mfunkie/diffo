// End-to-end test of the HTTP + WS server with a fake gh backend and a stub
// claude binary — exercises the same paths the UI uses, including a live
// WebSocket terminal round-trip through the real PTY.

import { assert, assertEquals, assertStringIncludes } from "./asserts.ts";
import { makeHandler } from "../server/router.ts";
import { SessionRegistry } from "../server/sessions.ts";
import { ReviewSubmission } from "../server/gh.ts";
import { fakeGh, fixtureConfig, makeClaudeStub } from "./fixtures.ts";

import { DiffoConfig } from "../server/config.ts";

async function withServer(
  fn: (base: string, reviews: Array<{ number: number; review: ReviewSubmission }>) => Promise<void>,
  configOverrides: Partial<DiffoConfig> = {},
) {
  // Stub `claude`: proves the prompt reaches the child verbatim through the PTY.
  const stub = await makeClaudeStub();
  const stubDir = stub.dir;
  const config = fixtureConfig({ workdir: stubDir, claudeBin: stub.bin, ...configOverrides });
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

Deno.test("server: prefill mode types the prompt without submitting", async () => {
  // `cat` stands in for claude: the pty echoes typed input, so the prefill
  // (bracketed-paste-wrapped prompt) shows up as output while the process
  // stays alive waiting for the user's Enter.
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/sessions/claude`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        instruction: "clean up these comments",
        mode: "prefill",
        selection: { path: "hello.txt", startLine: 1, endLine: 2, side: "additions" },
      }),
    });
    assertEquals(res.status, 200);
    const info = await res.json();
    assertEquals(info.mode, "prefill");

    const ws = new WebSocket(`${base.replace("http", "ws")}/pty/${info.id}`);
    ws.binaryType = "arraybuffer";
    const output = await new Promise<string>((resolve, reject) => {
      let out = "";
      const timeout = setTimeout(() => reject(new Error(`timeout; got: ${out}`)), 10000);
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") return;
        out += new TextDecoder().decode(new Uint8Array(ev.data as ArrayBuffer));
        // Wait until the paste-start marker and the tail of the prompt have
        // been echoed. (The final ESC[201~ has no trailing newline, so `cat`
        // on a canonical-mode tty never flushes it back — only the tty's
        // ECHOCTL echo shows it, as ^[ rather than a real ESC byte.)
        if (out.includes("[200~") && out.includes("apply any edits there")) {
          clearTimeout(timeout);
          resolve(out);
        }
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("ws error"));
      };
    });
    ws.close();
    assertStringIncludes(output, "[200~");
    assertStringIncludes(output, "[201~");
    assertStringIncludes(output, "clean up these comments");
    assertStringIncludes(output, "hello.txt, lines 1-2");

    // Not submitted: the process is still running, waiting for the user.
    const list = await (await fetch(`${base}/api/sessions`)).json();
    assert(list.find((s: { id: string }) => s.id === info.id).live, "session must still be live");
  }, { claudeBin: "cat" });
});

Deno.test("server: bare claude session (no instruction) launches interactively", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/sessions/claude`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assertEquals(res.status, 200);
    const info = await res.json();
    assertEquals(info.title, "claude");
    assertEquals(info.prompt, "");
    assert(info.live);
    const kill = await fetch(`${base}/api/sessions/${info.id}/kill`, { method: "POST" });
    await kill.body?.cancel();
  }, { claudeBin: "cat" });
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

Deno.test("server: claude sessions get CLAUDE_CODE_NO_FLICKER by default", async () => {
  // The stub prints its env marker; assert the alt-screen flag reached the child.
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/sessions/claude`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ instruction: "hi" }),
    });
    const info = await res.json();
    const ws = new WebSocket(`${base.replace("http", "ws")}/pty/${info.id}`);
    ws.binaryType = "arraybuffer";
    const output = await new Promise<string>((resolve, reject) => {
      let out = "";
      const timeout = setTimeout(() => reject(new Error(`timeout; got: ${out}`)), 10000);
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") {
          clearTimeout(timeout);
          resolve(out);
          return;
        }
        out += new TextDecoder().decode(new Uint8Array(ev.data as ArrayBuffer));
      };
    });
    ws.close();
    assertStringIncludes(output, "NO_FLICKER=[1]");
  });
});

Deno.test("server: workdir switch and local diff endpoints", async () => {
  // A real temp git repo with an unstaged edit.
  const repo = await Deno.makeTempDir();
  const git = async (...args: string[]) => {
    await new Deno.Command("git", { args, cwd: repo, stdout: "null", stderr: "null" }).output();
  };
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "t@t.local");
  await git("config", "user.name", "t");
  await Deno.writeTextFile(`${repo}/f.txt`, "one\n");
  await git("add", ".");
  await git("commit", "-qm", "init");
  await Deno.writeTextFile(`${repo}/f.txt`, "one\ntwo\n");

  try {
    await withServer(async (base) => {
      // Point the server at the repo.
      const set = await fetch(`${base}/api/workdir`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dir: repo }),
      });
      assertEquals(set.status, 200);
      const setBody = await set.json();
      assertEquals(setBody.repo.branch, "main");

      const info = await (await fetch(`${base}/api/local/info`)).json();
      assertEquals(info.repo.dirtyFiles, 1);

      const diff = await (await fetch(`${base}/api/local/diff?kind=worktree`)).text();
      assertStringIncludes(diff, "+two");

      // Shell sessions follow the new workdir.
      const shell = await (await fetch(`${base}/api/sessions/shell`, { method: "POST" })).json();
      assertStringIncludes(JSON.stringify(shell), "cwd");

      // Bad refs are rejected, not executed.
      const bad = await fetch(`${base}/api/local/diff?kind=ref&ref=--output=/tmp/x`);
      assertEquals(bad.status, 400);
      await bad.body?.cancel();

      const missing = await fetch(`${base}/api/workdir`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dir: "/definitely/not/a/dir" }),
      });
      assertEquals(missing.status, 400);
      await missing.body?.cancel();
    });
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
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
