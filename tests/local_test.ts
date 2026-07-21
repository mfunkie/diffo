import { assert, assertEquals, assertStringIncludes, assertThrows } from "./asserts.ts";
import { diffArgs, makeLocalGit, validateRef } from "../server/local.ts";

Deno.test("validateRef: accepts ordinary refs and ranges", () => {
  for (const ref of ["main", "origin/main", "v1.2.3", "HEAD~2", "feat/x", "main...HEAD", "a..b", "@{upstream}"]) {
    assertEquals(validateRef(ref), ref);
  }
});

Deno.test("validateRef: rejects option injection and garbage", () => {
  for (const ref of ["-Rf", "--output=/tmp/x", "", "  ", "a b", "x;rm", "$(boom)"]) {
    assertThrows(() => validateRef(ref));
  }
});

Deno.test("diffArgs: worktree, staged, and merge-base ref forms", () => {
  assertEquals(diffArgs({ kind: "worktree" }).slice(-1), ["HEAD"]);
  assertEquals(diffArgs({ kind: "staged" }).slice(-1), ["--staged"]);
  assertEquals(diffArgs({ kind: "ref", ref: "main" }).slice(-1), ["main...HEAD"]);
  assertEquals(diffArgs({ kind: "ref", ref: "a..b" }).slice(-1), ["a..b"]);
});

async function makeTempRepo(): Promise<string> {
  const dir = await Deno.makeTempDir();
  const git = async (...args: string[]) => {
    const out = await new Deno.Command("git", { args, cwd: dir, stdout: "null", stderr: "piped" }).output();
    if (out.code !== 0) throw new Error(`git ${args[0]}: ${new TextDecoder().decode(out.stderr)}`);
  };
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "t@t.local");
  await git("config", "user.name", "t");
  await Deno.writeTextFile(`${dir}/app.ts`, "export const x = 1;\n");
  await git("add", ".");
  await git("commit", "-qm", "init");
  return dir;
}

Deno.test("local git: info and worktree/staged/ref diffs on a real repo", async () => {
  const dir = await makeTempRepo();
  try {
    const local = makeLocalGit();

    const info = await local.info(dir);
    assertEquals(info.branch, "main");
    assertEquals(info.dirtyFiles, 0);

    // Unstaged edit → worktree diff sees it, staged diff doesn't.
    await Deno.writeTextFile(`${dir}/app.ts`, "export const x = 2;\n");
    assertStringIncludes(await local.diff(dir, { kind: "worktree" }), "+export const x = 2;");
    assertEquals((await local.diff(dir, { kind: "staged" })).trim(), "");

    // Stage it → staged diff sees it now.
    await new Deno.Command("git", { args: ["add", "."], cwd: dir }).output();
    assertStringIncludes(await local.diff(dir, { kind: "staged" }), "+export const x = 2;");

    // Branch with a commit → merge-base diff vs main.
    const git = (...args: string[]) => new Deno.Command("git", { args, cwd: dir, stdout: "null" }).output();
    await git("commit", "-qm", "bump");
    await git("checkout", "-qb", "feature");
    await Deno.writeTextFile(`${dir}/feat.ts`, "export const feat = true;\n");
    await git("add", ".");
    await git("commit", "-qm", "add feat");
    const refDiff = await local.diff(dir, { kind: "ref", ref: "main" });
    assertStringIncludes(refDiff, "feat.ts");
    assertStringIncludes(refDiff, "+export const feat = true;");

    const info2 = await local.info(dir);
    assertEquals(info2.branch, "feature");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("local git: info throws outside a git repo", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const local = makeLocalGit();
    let threw = false;
    try {
      await local.info(dir);
    } catch {
      threw = true;
    }
    assert(threw, "expected info() to throw for a non-repo directory");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
