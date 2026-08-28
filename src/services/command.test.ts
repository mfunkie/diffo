import { expect, test } from "bun:test";

import { runCommand } from "./command";

test("the command runner passes arguments as argv", async () => {
  const result = await runCommand(process.execPath, [
    "-e",
    "console.log(process.argv.at(-1))",
    "two; still an argument",
  ]);

  expect(result.code).toBe(0);
  expect(result.stdout.trim()).toBe("two; still an argument");
});

test("the command runner sends standard input", async () => {
  const result = await runCommand(process.execPath, [
    "-e",
    "const chunks = []; for await (const chunk of Bun.stdin.stream()) chunks.push(chunk); console.log(new TextDecoder().decode(Bun.concatArrayBuffers(chunks)))",
  ], { stdin: "review payload" });

  expect(result.code).toBe(0);
  expect(result.stdout.trim()).toBe("review payload");
});
