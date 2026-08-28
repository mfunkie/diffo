import { describe, expect, test } from "bun:test";
import { buildClaudeArgv, composePrompt, wrapBracketedPaste } from "./claude";

describe("Claude prompt data", () => {
  test("includes the selected file and pull request", () => {
    expect(composePrompt({
      instruction: "Review this change",
      selection: {
        path: "src/app.ts",
        startLine: 12,
        endLine: 14,
        side: "additions",
        text: "const value = true;",
      },
      pr: {
        number: 42,
        title: "Add the value",
        headRefName: "value",
        repo: "acme/diffo",
      },
    })).toContain("src/app.ts, lines 12-14 of the new (PR) version");
  });

  test("passes a submitted prompt as a direct argument", () => {
    expect(buildClaudeArgv("claude", ["--model", "sonnet"], "Review it"))
      .toEqual([
        "claude",
        "--model",
        "sonnet",
        "Review it",
      ]);
  });

  test("keeps a prefill prompt out of the command", () => {
    expect(
      buildClaudeArgv("claude", ["--model", "sonnet"], "Review it", "prefill"),
    ).toEqual([
      "claude",
      "--model",
      "sonnet",
    ]);
  });

  test("uses bracketed paste for a prefill prompt", () => {
    expect(new TextDecoder().decode(wrapBracketedPaste("Review it"))).toBe(
      "\x1b[200~Review it\x1b[201~",
    );
  });
});
