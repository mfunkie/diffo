import { assert, assertEquals, assertStringIncludes } from "./asserts.ts";
import { buildClaudeArgv, composePrompt } from "../server/claude.ts";

Deno.test("composePrompt: instruction only", () => {
  const p = composePrompt({ instruction: "clean up these comments" });
  assertEquals(p, "clean up these comments");
});

Deno.test("composePrompt: full selection context", () => {
  const p = composePrompt({
    instruction: "clean up these comments",
    selection: { path: "src/api/handlers.py", startLine: 120, endLine: 145, side: "additions", text: "# TODO wat" },
    pr: { number: 42, title: "Add handlers", headRefName: "feat/handlers", repo: "acme/api" },
  });
  assertStringIncludes(p, "clean up these comments");
  assertStringIncludes(p, "src/api/handlers.py, lines 120-145 of the new (PR) version");
  assertStringIncludes(p, "# TODO wat");
  assertStringIncludes(p, 'PR #42, "Add handlers", branch feat/handlers, repo acme/api');
  assertStringIncludes(p, "apply any edits there");
});

Deno.test("composePrompt: deletions side and single line", () => {
  const p = composePrompt({
    instruction: "why was this removed?",
    selection: { path: "a.ts", startLine: 7, endLine: 7, side: "deletions" },
  });
  assertStringIncludes(p, "line 7 of the old (pre-PR) version");
});

Deno.test("buildClaudeArgv: prompt is a single argv element, no shell involved", () => {
  const evil = `"; rm -rf / #'$(boom)`;
  const argv = buildClaudeArgv("claude", ["--permission-mode", "acceptEdits"], evil);
  assertEquals(argv, ["claude", "--permission-mode", "acceptEdits", evil]);
  assert(argv[argv.length - 1] === evil, "prompt must be passed through verbatim");
});
