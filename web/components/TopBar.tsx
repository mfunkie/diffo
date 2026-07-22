// Header: repo picker, current diff title, layout toggle, and PR review actions.

import type { DiffStyle, PrDetail } from "../api.ts";

interface TopBarProps {
  repoInput: string;
  onRepoInputChange(value: string): void;
  onLoadPrs(): void;
  paneTitle: string;
  showDiffToggle: boolean;
  diffStyle: DiffStyle;
  onDiffStyleChange(style: DiffStyle): void;
  pr: PrDetail | null;
  onCheckout(): void;
  onReview(event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT"): void;
}

export function TopBar(
  {
    repoInput,
    onRepoInputChange,
    onLoadPrs,
    paneTitle,
    showDiffToggle,
    diffStyle,
    onDiffStyleChange,
    pr,
    onCheckout,
    onReview,
  }: TopBarProps,
) {
  return (
    <header id="topbar">
      <span id="logo">diffo</span>
      <input
        id="repo-input"
        type="text"
        placeholder="owner/repo or ghe.host/owner/repo"
        spellCheck={false}
        value={repoInput}
        onChange={(e) => onRepoInputChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onLoadPrs();
        }}
      />
      <button type="button" onClick={onLoadPrs}>Load PRs</button>
      <span id="pr-title">{paneTitle}</span>
      <span className="spacer" />
      {showDiffToggle && (
        <div id="diff-style-toggle" role="group" aria-label="Diff layout">
          <button
            type="button"
            className={`ghost seg${diffStyle === "unified" ? " active" : ""}`}
            onClick={() =>
              onDiffStyleChange("unified")}
          >
            Unified
          </button>
          <button
            type="button"
            className={`ghost seg${diffStyle === "split" ? " active" : ""}`}
            onClick={() =>
              onDiffStyleChange("split")}
          >
            Split
          </button>
        </div>
      )}
      {pr && (
        <>
          <button type="button" className="ghost" onClick={onCheckout}>
            Checkout branch
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => onReview("COMMENT")}
          >
            Comment
          </button>
          <button
            type="button"
            className="warn"
            onClick={() => onReview("REQUEST_CHANGES")}
          >
            Request changes
          </button>
          <button
            type="button"
            className="ok"
            onClick={() => onReview("APPROVE")}
          >
            Approve
          </button>
        </>
      )}
    </header>
  );
}
