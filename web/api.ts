// Shared fetch helper and API types for the React frontend.

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const text = await res.text();
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const parsed = JSON.parse(text);
      msg = parsed.error ?? msg;
      if (parsed.stderr) msg += `\n${parsed.stderr}`;
    } catch { /* not json */ }
    throw new Error(msg);
  }
  return (res.headers.get("content-type")?.includes("json")
    ? JSON.parse(text)
    : text) as T;
}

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
}

export interface SessionInfo {
  id: string;
  title: string;
  live: boolean;
}

export type DiffStyle = "unified" | "split";
export type SourceMode = "pr" | "local";

/** The diff currently shown in the main pane. `id` keys remount-per-diff
 * components (like the file tree, whose model is built once per mount). */
export interface LoadedDiff {
  id: number;
  text: string;
  label: string;
}
