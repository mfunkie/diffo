export interface PrListItem {
  number: number;
  title: string;
  author?: { login?: string };
  isDraft: boolean;
  reviewDecision: string;
  headRefName: string;
  updatedAt: string;
  url: string;
}

export interface PrDetail extends PrListItem {
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  body?: string;
}

export interface LocalRepoInfo {
  root: string;
  branch: string;
  dirtyFiles: number;
}

export interface SessionInfo {
  id: string;
  title: string;
  live: boolean;
}

export interface SelectedLine {
  path: string;
  line: number;
  side: "additions" | "deletions";
  text?: string;
}

export type SourceMode = "pr" | "local";
export type LocalDiffKind = "worktree" | "staged" | "ref";
export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";
