// Local-codebase mode: diff a git checkout on disk (working tree, staged, or
// against a ref) and review it with the same UI + Claude flow as PRs.

export type LocalDiffSpec =
  | { kind: "worktree" } // everything vs HEAD (staged + unstaged)
  | { kind: "staged" }
  | { kind: "ref"; ref: string }; // merge-base diff: ref...HEAD plus working tree

export class LocalGitError extends Error {
  constructor(message: string, readonly stderr = "") {
    super(message);
    this.name = "LocalGitError";
  }
}

/** Refs come from the UI; they're passed as argv (no shell), so the only real
 * hazard is option injection. Allow ordinary ref syntax, nothing dash-led. */
export function validateRef(ref: string): string {
  const r = ref.trim();
  if (!r) throw new LocalGitError("empty ref");
  if (r.startsWith("-")) throw new LocalGitError(`invalid ref: ${r}`);
  if (!/^[\w./@^~{}-]+(\.\.\.?[\w./@^~{}-]+)?$/.test(r)) throw new LocalGitError(`invalid ref: ${r}`);
  return r;
}

export function diffArgs(spec: LocalDiffSpec): string[] {
  // --no-ext-diff/--no-color: stable patch output for the renderer.
  const base = ["diff", "--no-ext-diff", "--no-color"];
  switch (spec.kind) {
    case "worktree":
      return [...base, "HEAD"];
    case "staged":
      return [...base, "--staged"];
    case "ref": {
      const ref = validateRef(spec.ref);
      // three-dot when the user gave a single ref: changes since merge-base,
      // which is what "diff vs main" means for review purposes.
      return [...base, ref.includes("..") ? ref : `${ref}...HEAD`];
    }
  }
}

export interface GitRunner {
  run(args: string[], cwd: string): Promise<{ stdout: string; stderr: string; code: number }>;
}

export function makeGitRunner(gitBin = "git"): GitRunner {
  return {
    async run(args, cwd) {
      const out = await new Deno.Command(gitBin, {
        args,
        cwd,
        env: { GIT_OPTIONAL_LOCKS: "0" },
        stdout: "piped",
        stderr: "piped",
      }).output();
      return {
        stdout: new TextDecoder().decode(out.stdout),
        stderr: new TextDecoder().decode(out.stderr),
        code: out.code,
      };
    },
  };
}

async function runOrThrow(git: GitRunner, args: string[], cwd: string): Promise<string> {
  let r;
  try {
    r = await git.run(args, cwd);
  } catch (err) {
    throw new LocalGitError(`git failed to run in ${cwd}: ${err instanceof Error ? err.message : err}`);
  }
  if (r.code !== 0) throw new LocalGitError(`git ${args[0]} failed: ${r.stderr.trim().slice(0, 400)}`, r.stderr);
  return r.stdout;
}

export interface LocalRepoInfo {
  root: string;
  branch: string;
  dirtyFiles: number;
}

export interface LocalGit {
  /** Throws LocalGitError if dir is not inside a git work tree. */
  info(dir: string): Promise<LocalRepoInfo>;
  diff(dir: string, spec: LocalDiffSpec): Promise<string>;
}

export function makeLocalGit(git: GitRunner = makeGitRunner()): LocalGit {
  return {
    async info(dir) {
      const root = (await runOrThrow(git, ["rev-parse", "--show-toplevel"], dir)).trim();
      const branch = (await runOrThrow(git, ["rev-parse", "--abbrev-ref", "HEAD"], dir)).trim();
      const status = await runOrThrow(git, ["status", "--porcelain"], dir);
      const dirtyFiles = status.split("\n").filter(Boolean).length;
      return { root, branch, dirtyFiles };
    },
    diff(dir, spec) {
      return runOrThrow(git, diffArgs(spec), dir);
    },
  };
}
