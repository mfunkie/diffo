import { CommandRunner, makeCommandRunner } from "./command";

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

/** Parse "owner/repo" or "host/owner/repo". Full HTTPS URLs also work. */
export function parseRepoRef(input: string): RepoRef {
  let value = input.trim();
  value = value.replace(/^https?:\/\//, "").replace(/\.git$/, "").replace(
    /\/+$/,
    "",
  );
  const parts = value.split("/").filter(Boolean);
  if (parts.length === 2) {
    return { host: null, owner: parts[0], repo: parts[1] };
  }
  if (parts.length >= 3) {
    return {
      host: parts[0] === "github.com" ? null : parts[0],
      owner: parts[1],
      repo: parts[2],
    };
  }
  throw new Error(`Cannot parse repo ref: ${JSON.stringify(input)}`);
}

export function repoFlagValue(ref: RepoRef): string {
  return `${ref.host ? `${ref.host}/` : ""}${ref.owner}/${ref.repo}`;
}

/** Environment values that make gh deterministic in a desktop process. */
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
  run(args: string[], options?: { stdin?: string; cwd?: string }): Promise<{
    stdout: string;
    stderr: string;
    code: number;
  }>;
}

export function makeGhRunner(
  ghBin = "gh",
  commands: CommandRunner = makeCommandRunner(),
): GhRunner {
  return {
    run(args, options = {}) {
      return commands.run(ghBin, args, {
        cwd: options.cwd,
        stdin: options.stdin,
        env: ghEnv(),
      });
    },
  };
}

async function runOrThrow(
  gh: GhRunner,
  args: string[],
  options?: { stdin?: string; cwd?: string },
): Promise<string> {
  const result = await gh.run(args, options);
  if (result.code !== 0) {
    throw new GhError(
      `gh ${args.slice(0, 3).join(" ")} failed (${result.code}): ${
        result.stderr.trim().slice(0, 500)
      }`,
      result.code,
      result.stderr,
    );
  }
  return result.stdout;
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
  return [
    "pr",
    "view",
    String(number),
    "-R",
    repoFlagValue(ref),
    "--json",
    PR_VIEW_FIELDS.join(","),
  ];
}

export function prDiffArgs(ref: RepoRef, number: number): string[] {
  return ["pr", "diff", String(number), "-R", repoFlagValue(ref)];
}

export interface ReviewComment {
  path: string;
  line: number;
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

export function reviewApiArgs(
  ref: RepoRef,
  number: number,
  headSha: string,
  review: ReviewSubmission,
): { args: string[]; input: string } {
  const args = ["api", "--method", "POST"];
  if (ref.host) args.push("--hostname", ref.host);
  args.push(
    `repos/${ref.owner}/${ref.repo}/pulls/${number}/reviews`,
    "--input",
    "-",
  );

  const payload: Record<string, unknown> = {
    commit_id: headSha,
    body: review.body,
    event: review.event,
  };
  if (review.comments.length > 0) {
    payload.comments = review.comments.map((comment) => {
      const item: Record<string, unknown> = {
        path: comment.path,
        line: comment.line,
        side: comment.side,
        body: comment.body,
      };
      if (
        comment.start_line !== undefined && comment.start_line !== comment.line
      ) {
        item.start_line = comment.start_line;
        item.start_side = comment.start_side ?? comment.side;
      }
      return item;
    });
  }
  return { args, input: JSON.stringify(payload) };
}

export interface GhClient {
  listPrs(ref: RepoRef, state?: string): Promise<unknown[]>;
  viewPr(ref: RepoRef, number: number): Promise<Record<string, unknown>>;
  prDiff(ref: RepoRef, number: number): Promise<string>;
  submitReview(
    ref: RepoRef,
    number: number,
    review: ReviewSubmission,
  ): Promise<unknown>;
  checkoutPr(ref: RepoRef, number: number, cwd: string): Promise<string>;
  authStatus(): Promise<string>;
}

export function makeGhClient(gh: GhRunner): GhClient {
  return {
    async listPrs(ref, state = "open") {
      return JSON.parse(
        await runOrThrow(gh, listPrsArgs(ref, state)),
      ) as unknown[];
    },
    async viewPr(ref, number) {
      return JSON.parse(
        await runOrThrow(gh, viewPrArgs(ref, number)),
      ) as Record<string, unknown>;
    },
    prDiff(ref, number) {
      return runOrThrow(gh, prDiffArgs(ref, number));
    },
    async submitReview(ref, number, review) {
      const pullRequest = await this.viewPr(ref, number);
      const headSha = pullRequest.headRefOid;
      if (typeof headSha !== "string" || !headSha) {
        throw new Error("Could not resolve PR head SHA");
      }
      const { args, input } = reviewApiArgs(ref, number, headSha, review);
      return JSON.parse(await runOrThrow(gh, args, { stdin: input }));
    },
    checkoutPr(ref, number, cwd) {
      return runOrThrow(gh, [
        "pr",
        "checkout",
        String(number),
        "-R",
        repoFlagValue(ref),
      ], { cwd });
    },
    async authStatus() {
      const result = await gh.run(["auth", "status"]);
      return `${result.stdout}${result.stderr}`.trim();
    },
  };
}
