import { assert, assertEquals, assertStringIncludes } from "./asserts.ts";
import { Pty } from "../server/pty.ts";

async function drain(pty: Pty): Promise<string> {
  const dec = new TextDecoder();
  let out = "";
  while (true) {
    const chunk = await pty.read();
    if (chunk === null) break;
    out += dec.decode(chunk);
  }
  return out;
}

Deno.test("pty: child runs on a real tty with requested size and cwd", async () => {
  const pty = Pty.spawn({ argv: ["sh", "-c", "tty; stty size; pwd"], cwd: "/tmp", cols: 111, rows: 33 });
  const out = await drain(pty);
  assertStringIncludes(out, "/dev/");
  assertStringIncludes(out, "33 111");
  assertStringIncludes(out, "/tmp");
  assertEquals(await pty.exited, { code: 0, signal: null });
});

Deno.test("pty: exit code propagates", async () => {
  const pty = Pty.spawn({ argv: ["sh", "-c", "exit 3"], cwd: "/tmp" });
  await drain(pty);
  assertEquals(await pty.exited, { code: 3, signal: null });
});

Deno.test("pty: env overrides reach the child", async () => {
  const pty = Pty.spawn({ argv: ["sh", "-c", "echo $DIFFO_TEST_VAR $TERM"], cwd: "/tmp", env: { DIFFO_TEST_VAR: "hello" } });
  const out = await drain(pty);
  assertStringIncludes(out, "hello xterm-256color");
  await pty.exited;
});

Deno.test("pty: ^C delivers SIGINT via the controlling terminal", async () => {
  const pty = Pty.spawn({ argv: ["cat"], cwd: "/tmp" });
  await pty.write(new TextEncoder().encode("ping\r"));
  const echoed = await pty.read();
  assert(echoed !== null);
  await pty.write(new Uint8Array([0x03])); // ^C
  await drain(pty);
  assertEquals(await pty.exited, { code: null, signal: 2 });
});

Deno.test("pty: resize propagates to the child", async () => {
  const pty = Pty.spawn({ argv: ["sh", "-c", "stty size; sleep 1; stty size"], cwd: "/tmp", cols: 80, rows: 24 });
  setTimeout(() => pty.resize(200, 50), 300);
  const out = await drain(pty);
  assertStringIncludes(out, "24 80");
  assertStringIncludes(out, "50 200");
  await pty.exited;
});

Deno.test("pty: kill terminates the child", async () => {
  const pty = Pty.spawn({ argv: ["sleep", "30"], cwd: "/tmp" });
  setTimeout(() => pty.kill(15), 100);
  await drain(pty);
  const exit = await pty.exited;
  assertEquals(exit.signal, 15);
});
