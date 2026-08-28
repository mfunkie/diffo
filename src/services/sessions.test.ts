import { afterEach, describe, expect, test } from "bun:test";
import { SessionRegistry, type TerminalSession } from "./sessions";

const registries: SessionRegistry[] = [];

afterEach(() => {
  for (const registry of registries.splice(0)) registry.dispose();
});

function registry(): SessionRegistry {
  const value = new SessionRegistry({
    shell: process.execPath,
    claudeBin: process.execPath,
  });
  registries.push(value);
  return value;
}

function readUntil(session: TerminalSession, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = "";
    let unsubscribe: (() => void) | undefined;
    let complete = false;
    const finish = (task: () => void) => {
      if (complete) return;
      complete = true;
      clearTimeout(timeout);
      unsubscribe?.();
      task();
    };
    const timeout = setTimeout(() => {
      finish(() => reject(new Error(`The terminal did not write ${text}.`)));
    }, 5_000);
    unsubscribe = session.onData((chunk) => {
      output += new TextDecoder().decode(chunk);
      if (output.includes(text)) {
        finish(() => resolve(output));
      }
    });
    if (complete) unsubscribe();
  });
}

function waitForExit(
  session: TerminalSession,
): Promise<{ code: number | null; signal: number | null }> {
  return new Promise((resolve) => session.onExit(resolve));
}

describe.skipIf(process.platform === "win32")("Bun terminal sessions", () => {
  test("spawns a direct command and sends terminal input", async () => {
    const sessions = registry();
    const session = sessions.create("input test", {
      argv: [
        process.execPath,
        "-e",
        "process.stdin.setEncoding('utf8'); process.stdout.write('READY\\n'); process.stdin.once('data', data => { process.stdout.write('GOT:' + data); process.exit(0); });",
      ],
      cwd: process.cwd(),
    });

    await readUntil(session, "READY");
    const exit = waitForExit(session);
    expect(session.write("hello\r")).toBeTrue();
    expect(await readUntil(session, "GOT:hello")).toContain("GOT:hello");
    expect((await exit).code).toBe(0);
  });

  test("replays output and lists then removes sessions", async () => {
    const sessions = registry();
    const session = sessions.create("replay test", {
      argv: [process.execPath, "-e", "process.stdout.write('REPLAY\\n')"],
      cwd: process.cwd(),
    });

    expect(await readUntil(session, "REPLAY")).toContain("REPLAY");
    expect(sessions.list()).toHaveLength(1);
    expect(sessions.list()[0]?.argv).toEqual(session.argv);
    expect(sessions.remove(session.id)).toBeTrue();
    expect(sessions.get(session.id)).toBeUndefined();
  });

  test("sends initial input after the terminal becomes ready", async () => {
    const sessions = registry();
    const session = sessions.create("initial input test", {
      argv: [
        process.execPath,
        "-e",
        "process.stdin.setRawMode(true); process.stdin.resume(); process.stdout.write('READY\\n'); process.stdin.once('data', data => { process.stdout.write('INPUT:' + data); process.exit(0); });",
      ],
      cwd: process.cwd(),
      initialInput: new TextEncoder().encode("prefill"),
    });

    expect(await readUntil(session, "INPUT:prefill")).toContain(
      "INPUT:prefill",
    );
  });

  test("builds Claude sessions with direct argv data", () => {
    const sessions = registry();
    const session = sessions.createClaude({
      cwd: process.cwd(),
      instruction: "Review the current line",
      mode: "submit",
      selection: {
        path: "src/app.ts",
        startLine: 8,
        endLine: 8,
        side: "additions",
      },
    });

    expect(session.argv.at(-1)).toContain("Review the current line");
    expect(session.argv).not.toContain("/bin/sh");
  });
});
