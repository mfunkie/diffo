// GitHub backend, entirely via the `gh` CLI. Supports github.com and GitHub
// Enterprise Server through host-qualified repo refs ("ghe.corp.example/org/repo"):
// every gh pr subcommand accepts -R [HOST/]OWNER/REPO and resolves the stored
// per-host credentials automatically (`gh auth login --hostname <host>`).

export interface RepoRef {
  host: string | null;
  owner: string;
  repo: string;
}

export class GhError extends Error {
  constructor(message: string, readonly code: number, readonly stderr: string) {
    super(message);
    this.name = "GhError";
  }
}

/** Parse "owner/repo" or "host/owner/repo" (also tolerates a full https URL). */
export function parseRepoRef(input: string): RepoRef {
  let s = input.trim();
  s = s.replace(/^https?:\/\//, "").replace(/\.git$/, "").replace(/\/+$/, "");
  const parts = s.split("/").filter(Boolean);
  if (parts.length === 2) return { host: null, owner: parts[0], repo: parts[1] };
  if (parts.length >= 3) {
    // host/owner/repo (a full URL like github.com/owner/repo/pull/1 also lands here)
    const host = parts[0] === "github.com" ? null : parts[0];
    return { host, owner: parts[1], repo: parts[2] };
  }
  throw new Error(`Cannot parse repo ref: ${JSON.stringify(input)}`);
}

export function repoFlagValue(ref: RepoRef): string {
  return `${ref.host ? ref.host + "/" : ""}${ref.owner}/${ref.repo}`;
}

/** Env hygiene for running gh from a GUI/server context. */
export function ghEnv(): Record<string, string> {
  return {
    GH_PROMPT_DISABLED: "1",
    GH_PAGER: "cat",
    PAGER: "cat",
    NO_COLOR: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
  };
}

export interface GhRunner {
  run(args: string[], opts?: { stdin?: string; cwd?: string }): Promise<{ stdout: string; stderr: string; code: number }>;
}

export function makeGhRunner(ghBin: string): GhRunner {
  return {
    async run(args, opts = {}) {
      const cmd = new Deno.Command(ghBin, {
        args,
        cwd: opts.cwd,
        env: ghEnv(),
        stdin: opts.stdin !== undefined ? "piped" : "null",
        stdout: "piped",
        stderr: "piped",
      });
      const child = cmd.spawn();
      if (opts.stdin !== undefined) {
        const w = child.stdin.getWriter();
        await w.write(new TextEncoder().encode(opts.stdin));
        await w.close();
      }
      const out = await child.output();
      return {
        stdout: new TextDecoder().decode(out.stdout),
        stderr: new TextDecoder().decode(out.stderr),
        code: out.code,
      };
    },
  };
}

async function runOrThrow(gh: GhRunner, args: string[], opts?: { stdin?: string; cwd?: string }): Promise<string> {
  const r = await gh.run(args, opts);
  if (r.code !== 0) {
    throw new GhError(`gh ${args.slice(0, 3).join(" ")} failed (${r.code}): ${r.stderr.trim().slice(0, 500)}`, r.code, r.stderr);
  }
  return r.stdout;
}

export const PR_LIST_FIELDS = [
  "number",
  "title",
  "author",
  "state",
  "isDraft",
  "updatedAt",
  "headRefName",
  "reviewDecision",
  "url",
] as const;

export const PR_VIEW_FIELDS = [
  ...PR_LIST_FIELDS,
  "body",
  "baseRefName",
  "headRefOid",
  "additions",
  "deletions",
  "changedFiles",
  "mergeable",
  "mergeStateStatus",
  "statusCheckRollup",
  "latestReviews",
] as const;

export function listPrsArgs(ref: RepoRef, state = "open"): string[] {
  return [
    "pr",
    "list",
    "-R",
    repoFlagValue(ref),
    "--state",
    state,
    "--limit",
    "50",
    "--json",
    PR_LIST_FIELDS.join(","),
  ];
}

export function viewPrArgs(ref: RepoRef, number: number): string[] {
  return ["pr", "view", String(number), "-R", repoFlagValue(ref), "--json", PR_VIEW_FIELDS.join(",")];
}

export function prDiffArgs(ref: RepoRef, number: number): string[] {
  return ["pr", "diff", String(number), "-R", repoFlagValue(ref)];
}

export interface ReviewComment {
  path: string;
  /** End line of the range (GitHub's `line`). */
  line: number;
  /** RIGHT = new version (additions/context), LEFT = old version (deletions). */
  side: "LEFT" | "RIGHT";
  body: string;
  start_line?: number;
  start_side?: "LEFT" | "RIGHT";
}

export interface ReviewSubmission {
  event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT";
  body: string;
  comments: ReviewComment[];
}

/** Build the `gh api` invocation for a review with optional line comments.
 * Returns args plus the JSON body to feed via stdin (`--input -`). */
export function reviewApiArgs(
  ref: RepoRef,
  number: number,
  headSha: string,
  review: ReviewSubmission,
): { args: string[]; input: string } {
  const args: string[] = ["api", "--method", "POST"];
  if (ref.host) args.push("--hostname", ref.host);
  args.push(`repos/${ref.owner}/${ref.repo}/pulls/${number}/reviews`, "--input", "-");
  const payload: Record<string, unknown> = {
    commit_id: headSha,
    body: review.body,
    event: review.event,
  };
  if (review.comments.length > 0) {
    payload.comments = review.comments.map((c) => {
      const out: Record<string, unknown> = { path: c.path, line: c.line, side: c.side, body: c.body };
      if (c.start_line !== undefined && c.start_line !== c.line) {
        out.start_line = c.start_line;
        out.start_side = c.start_side ?? c.side;
      }
      return out;
    });
  }
  return { args, input: JSON.stringify(payload) };
}

export interface GhClient {
  listPrs(ref: RepoRef, state?: string): Promise<unknown[]>;
  viewPr(ref: RepoRef, number: number): Promise<Record<string, unknown>>;
  prDiff(ref: RepoRef, number: number): Promise<string>;
  submitReview(ref: RepoRef, number: number, review: ReviewSubmission): Promise<unknown>;
  checkoutPr(ref: RepoRef, number: number, cwd: string): Promise<string>;
  authStatus(): Promise<string>;
}

export function makeGhClient(gh: GhRunner): GhClient {
  return {
    async listPrs(ref, state = "open") {
      return JSON.parse(await runOrThrow(gh, listPrsArgs(ref, state)));
    },
    async viewPr(ref, number) {
      return JSON.parse(await runOrThrow(gh, viewPrArgs(ref, number)));
    },
    prDiff(ref, number) {
      return runOrThrow(gh, prDiffArgs(ref, number));
    },
    async submitReview(ref, number, review) {
      const pr = await this.viewPr(ref, number);
      const headSha = pr.headRefOid as string;
      if (!headSha) throw new Error("Could not resolve PR head SHA");
      const { args, input } = reviewApiArgs(ref, number, headSha, review);
      return JSON.parse(await runOrThrow(gh, args, { stdin: input }));
    },
    async checkoutPr(ref, number, cwd) {
      return await runOrThrow(gh, ["pr", "checkout", String(number), "-R", repoFlagValue(ref)], { cwd });
    },
    authStatus() {
      // `gh auth status` exits non-zero when any host is unauthenticated; we
      // still want the text, so run without throwing.
      return gh.run(["auth", "status"]).then((r) => (r.stdout + r.stderr).trim());
    },
  };
}
