import { CommandRunner, makeCommandRunner } from "./command";

export type LocalDiffSpec =
  | { kind: "worktree" }
  | { kind: "staged" }
  | { kind: "ref"; ref: string };

export class LocalGitError extends Error {
  constructor(message: string, readonly stderr = "") {
    super(message);
    this.name = "LocalGitError";
  }
}

/** Validate a ref before it enters a git argv array. */
export function validateRef(ref: string): string {
  const value = ref.trim();
  if (!value) throw new LocalGitError("empty ref");
  if (value.startsWith("-")) throw new LocalGitError(`invalid ref: ${value}`);
  if (!/^[\w./@^~{}-]+(\.\.\.?[\w./@^~{}-]+)?$/.test(value)) {
    throw new LocalGitError(`invalid ref: ${value}`);
  }
  return value;
}

export function diffArgs(spec: LocalDiffSpec): string[] {
  const base = ["diff", "--no-ext-diff", "--no-color"];
  switch (spec.kind) {
    case "worktree":
      return [...base, "HEAD"];
    case "staged":
      return [...base, "--staged"];
    case "ref": {
      const ref = validateRef(spec.ref);
      return [...base, ref.includes("..") ? ref : `${ref}...HEAD`];
    }
  }
}

export interface GitRunner {
  run(args: string[], cwd: string): Promise<{
    stdout: string;
    stderr: string;
    code: number;
  }>;
}

export function makeGitRunner(
  gitBin = "git",
  commands: CommandRunner = makeCommandRunner(),
): GitRunner {
  return {
    run(args, cwd) {
      return commands.run(gitBin, args, {
        cwd,
        env: { GIT_OPTIONAL_LOCKS: "0" },
      });
    },
  };
}

async function runOrThrow(
  git: GitRunner,
  args: string[],
  cwd: string,
): Promise<string> {
  let result;
  try {
    result = await git.run(args, cwd);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new LocalGitError(`git failed to run in ${cwd}: ${detail}`);
  }
  if (result.code !== 0) {
    throw new LocalGitError(
      `git ${args[0]} failed: ${result.stderr.trim().slice(0, 400)}`,
      result.stderr,
    );
  }
  return result.stdout;
}

export interface LocalRepoInfo {
  root: string;
  branch: string;
  dirtyFiles: number;
}

export interface LocalGit {
  info(dir: string): Promise<LocalRepoInfo>;
  diff(dir: string, spec: LocalDiffSpec): Promise<string>;
}

export function makeLocalGit(git: GitRunner = makeGitRunner()): LocalGit {
  return {
    async info(dir) {
      const root =
        (await runOrThrow(git, ["rev-parse", "--show-toplevel"], dir)).trim();
      const branch =
        (await runOrThrow(git, ["rev-parse", "--abbrev-ref", "HEAD"], dir))
          .trim();
      const status = await runOrThrow(git, ["status", "--porcelain"], dir);
      const dirtyFiles = status.split("\n").filter(Boolean).length;
      return { root, branch, dirtyFiles };
    },
    diff(dir, spec) {
      return runOrThrow(git, diffArgs(spec), dir);
    },
  };
}
