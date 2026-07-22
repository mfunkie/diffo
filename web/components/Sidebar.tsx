// Left column: source tabs (PRs vs local), the PR list, and the local-diff panel.

// @ts-types="@types/react"
import { useState } from "react";
import type { PrListItem, SourceMode } from "../api.ts";

export type PrListState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: PrListItem[] };

interface SidebarProps {
  source: SourceMode;
  onSourceChange(mode: SourceMode): void;
  prList: PrListState;
  activePrNumber: number | null;
  onOpenPr(number: number): void;
  workdirInput: string;
  onWorkdirInputChange(value: string): void;
  onApplyWorkdir(): void;
  localInfo: string;
  onOpenLocalDiff(kind: "worktree" | "staged" | "ref", ref?: string): void;
  toast(message: string, isError?: boolean): void;
}

function PrList({ state, activePrNumber, onOpenPr }: {
  state: PrListState;
  activePrNumber: number | null;
  onOpenPr(number: number): void;
}) {
  if (state.status === "idle") {
    return (
      <div id="pr-list" className="empty">
        Enter a repo above and press Load PRs.
        <br />
        <br />
        Auth comes from <code>gh auth login</code> (add <code>--hostname</code>
        {" "}
        for GitHub Enterprise).
      </div>
    );
  }
  if (state.status === "loading") return <div id="pr-list">Loading…</div>;
  if (state.status === "error") {
    return (
      <div id="pr-list" className="empty">
        Failed to list PRs: {state.message}
      </div>
    );
  }
  if (state.items.length === 0) {
    return <div id="pr-list" className="empty">No open PRs.</div>;
  }
  return (
    <div id="pr-list">
      {state.items.map((pr) => (
        <button
          type="button"
          key={pr.number}
          className={`pr-item${pr.number === activePrNumber ? " active" : ""}`}
          onClick={() => onOpenPr(pr.number)}
        >
          <span className="num">#{pr.number}</span>
          <span className="t">{pr.title}</span>
          <span className="meta">
            {pr.isDraft && (
              <>
                <span className="draft">draft</span> ·{" "}
              </>
            )}
            {pr.author?.login ?? ""} · {pr.headRefName}
            {pr.reviewDecision === "APPROVED" && (
              <>
                {" "}· <span className="approved">approved</span>
              </>
            )}
            {pr.reviewDecision === "CHANGES_REQUESTED" && (
              <>
                {" "}· <span className="draft">changes requested</span>
              </>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

export function Sidebar(
  {
    source,
    onSourceChange,
    prList,
    activePrNumber,
    onOpenPr,
    workdirInput,
    onWorkdirInputChange,
    onApplyWorkdir,
    localInfo,
    onOpenLocalDiff,
    toast,
  }: SidebarProps,
) {
  const [refInput, setRefInput] = useState("");

  const openVsRef = () => {
    const ref = refInput.trim();
    if (!ref) return toast("Enter a ref to diff against (e.g. main).", true);
    onOpenLocalDiff("ref", ref);
  };

  return (
    <aside id="sidebar">
      <div id="source-tabs">
        <button
          type="button"
          className={`src-tab${source === "pr" ? " active" : ""}`}
          onClick={() => onSourceChange("pr")}
        >
          Pull requests
        </button>
        <button
          type="button"
          className={`src-tab${source === "local" ? " active" : ""}`}
          onClick={() => onSourceChange("local")}
        >
          Local
        </button>
      </div>
      {source === "pr" && (
        <PrList
          state={prList}
          activePrNumber={activePrNumber}
          onOpenPr={onOpenPr}
        />
      )}
      {source === "local" && (
        <div id="local-panel">
          <label className="field-label" htmlFor="workdir-input">
            Repository directory
          </label>
          <div className="field-row">
            <input
              id="workdir-input"
              type="text"
              spellCheck={false}
              placeholder="/path/to/repo"
              value={workdirInput}
              onChange={(e) => onWorkdirInputChange(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onApplyWorkdir();
              }}
            />
            <button type="button" onClick={onApplyWorkdir}>Set</button>
          </div>
          <div className="hint">{localInfo}</div>
          <div className="local-actions">
            <button
              type="button"
              className="local-diff"
              onClick={() => onOpenLocalDiff("worktree")}
            >
              Working tree vs HEAD
            </button>
            <button
              type="button"
              className="local-diff"
              onClick={() => onOpenLocalDiff("staged")}
            >
              Staged changes
            </button>
            <div className="field-row">
              <input
                type="text"
                spellCheck={false}
                placeholder="main, v1.2..HEAD, …"
                value={refInput}
                onChange={(e) => setRefInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") openVsRef();
                }}
              />
              <button
                type="button"
                title="Diff HEAD against the merge-base with this ref"
                onClick={openVsRef}
              >
                vs ref
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
