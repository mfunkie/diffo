import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { makeCommandRunner } from "./command";
import { diffArgs, makeLocalGit, validateRef } from "./local";

describe("local diff arguments", () => {
  test("accepts normal refs and ranges", () => {
    for (
      const ref of [
        "main",
        "origin/main",
        "v1.2.3",
        "HEAD~2",
        "feat/x",
        "main...HEAD",
        "a..b",
        "@{upstream}",
      ]
    ) {
      expect(validateRef(ref)).toBe(ref);
    }
  });

  test("rejects options and invalid ref text", () => {
    for (
      const ref of [
        "-Rf",
        "--output=/tmp/x",
        "",
        "  ",
        "a b",
        "x;rm",
        "$(boom)",
      ]
    ) {
      expect(() => validateRef(ref)).toThrow();
    }
  });

  test("creates worktree, staged, and merge-base diff arguments", () => {
    expect(diffArgs({ kind: "worktree" }).at(-1)).toBe("HEAD");
    expect(diffArgs({ kind: "staged" }).at(-1)).toBe("--staged");
    expect(diffArgs({ kind: "ref", ref: "main" }).at(-1)).toBe("main...HEAD");
    expect(diffArgs({ kind: "ref", ref: "a..b" }).at(-1)).toBe("a..b");
  });
});

async function runGit(dir: string, ...args: string[]): Promise<void> {
  const result = await makeCommandRunner().run("git", args, { cwd: dir });
  if (result.code !== 0) throw new Error(`git ${args[0]}: ${result.stderr}`);
}

async function makeTempRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "diffo-local-"));
  await runGit(dir, "init", "-q", "-b", "main");
  await runGit(dir, "config", "user.email", "t@t.local");
  await runGit(dir, "config", "user.name", "t");
  await Bun.write(join(dir, "app.ts"), "export const x = 1;\n");
  await runGit(dir, "add", ".");
  await runGit(dir, "commit", "-qm", "init");
  return dir;
}

test("local git returns repository data and all diff modes", async () => {
  const dir = await makeTempRepo();
  try {
    const local = makeLocalGit();
    expect(await local.info(dir)).toMatchObject({
      branch: "main",
      dirtyFiles: 0,
    });

    await Bun.write(join(dir, "app.ts"), "export const x = 2;\n");
    await expect(local.diff(dir, { kind: "worktree" })).resolves.toContain(
      "+export const x = 2;",
    );
    await expect(local.diff(dir, { kind: "staged" })).resolves.toBe("");

    await runGit(dir, "add", ".");
    await expect(local.diff(dir, { kind: "staged" })).resolves.toContain(
      "+export const x = 2;",
    );

    await runGit(dir, "commit", "-qm", "bump");
    await runGit(dir, "checkout", "-qb", "feature");
    await Bun.write(join(dir, "feat.ts"), "export const feat = true;\n");
    await runGit(dir, "add", ".");
    await runGit(dir, "commit", "-qm", "add feat");

    await expect(local.diff(dir, { kind: "ref", ref: "main" })).resolves
      .toContain("feat.ts");
    await expect(local.info(dir)).resolves.toMatchObject({ branch: "feature" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("local git rejects a directory outside a repository", async () => {
  const dir = await mkdtemp(join(tmpdir(), "diffo-not-repo-"));
  try {
    await expect(makeLocalGit().info(dir)).rejects.toThrow(
      "git rev-parse failed",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
