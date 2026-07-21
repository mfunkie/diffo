// Shared fake backend for tests and for `deno task dev:fixture` (try the UI
// with sample data, no gh auth needed).

import { GhClient, ReviewSubmission } from "../server/gh.ts";
import { DiffoConfig } from "../server/config.ts";

export const SAMPLE_DIFF = `diff --git a/hello.txt b/hello.txt
index e69de29..4b5fa63 100644
--- a/hello.txt
+++ b/hello.txt
@@ -0,0 +1,2 @@
+hello
+world
diff --git a/src/greet.ts b/src/greet.ts
index 1111111..2222222 100644
--- a/src/greet.ts
+++ b/src/greet.ts
@@ -1,8 +1,10 @@
 // greeting module
-// TODO clean me up!!! this comment is bad and wrong
-// more stale notes here
+/** Greet a user by name. */
 export function greet(name: string) {
-  console.log("hi " + name)
+  console.log(\`hi \${name}\`);
+}
+
+export function farewell(name: string) {
+  console.log(\`bye \${name}\`);
 }
 // trailing note
`;

export function fakeGh(reviews: Array<{ number: number; review: ReviewSubmission }> = []): GhClient {
  return {
    // deno-lint-ignore require-await
    async listPrs() {
      return [
        {
          number: 1,
          title: "Test PR: greet improvements",
          author: { login: "octocat" },
          isDraft: false,
          reviewDecision: "",
          headRefName: "feat/greet",
          updatedAt: new Date(0).toISOString(),
          url: "https://example.invalid/pr/1",
        },
      ];
    },
    // deno-lint-ignore require-await
    async viewPr() {
      return {
        number: 1,
        title: "Test PR: greet improvements",
        headRefName: "feat/greet",
        headRefOid: "abc123",
        additions: 8,
        deletions: 4,
        changedFiles: 2,
      };
    },
    // deno-lint-ignore require-await
    async prDiff() {
      return SAMPLE_DIFF;
    },
    // deno-lint-ignore require-await
    async submitReview(_ref, number, review) {
      reviews.push({ number, review });
      return { id: 99 };
    },
    // deno-lint-ignore require-await
    async checkoutPr() {
      return "ok";
    },
    // deno-lint-ignore require-await
    async authStatus() {
      return "fixture mode (no gh)";
    },
  };
}

/** Create a stub `claude` binary that prints its prompt argument. */
export async function makeClaudeStub(): Promise<{ dir: string; bin: string }> {
  const dir = await Deno.makeTempDir();
  const bin = `${dir}/claude`;
  await Deno.writeTextFile(bin, `#!/bin/sh\necho "CLAUDE-STUB PROMPT:[$1]"\necho "NO_FLICKER=[$CLAUDE_CODE_NO_FLICKER]"\npwd\n`);
  await Deno.chmod(bin, 0o755);
  return { dir, bin };
}

export function fixtureConfig(overrides: Partial<DiffoConfig> = {}): DiffoConfig {
  return {
    workdir: Deno.cwd(),
    defaultRepo: "acme/api",
    ghBin: "gh",
    claudeBin: "claude",
    claudeArgs: [],
    shell: "/bin/sh",
    claudeNoFlicker: true,
    ...overrides,
  };
}
