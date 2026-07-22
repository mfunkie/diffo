// Main diff view: @pierre/diffs' React CodeView plus the floating selection
// bar that feeds selected lines to Claude or a PR review comment.

// @ts-types="@types/react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type CodeViewLineSelection,
  type FileDiffMetadata,
  parsePatchFiles,
} from "@pierre/diffs";
import { CodeView, type CodeViewHandle } from "@pierre/diffs/react";
import {
  api,
  type DiffStyle,
  type LoadedDiff,
  type PrDetail,
  type SessionInfo,
} from "../api.ts";
import { FileTreePanel } from "./FileTreePanel.tsx";

interface DiffPaneProps {
  diff: LoadedDiff | null;
  loading: boolean;
  diffStyle: DiffStyle;
  pr: PrDetail | null;
  repo: string;
  toast(message: string, isError?: boolean): void;
  onOpenSession(info: SessionInfo): void;
}

function selectionSummary(sel: CodeViewLineSelection): string {
  const { start, end, side } = sel.range;
  const which = side === "deletions" ? "old" : "new";
  const lines = start === end ? `L${start}` : `L${start}-${end}`;
  return `${sel.id}:${lines} (${which})`;
}

export function DiffPane(
  { diff, loading, diffStyle, pr, repo, toast, onOpenSession }: DiffPaneProps,
) {
  const codeViewRef = useRef<CodeViewHandle<undefined>>(null);
  const [selection, setSelection] = useState<CodeViewLineSelection | null>(
    null,
  );
  const [instruction, setInstruction] = useState("");

  const files: FileDiffMetadata[] = useMemo(
    () => diff ? parsePatchFiles(diff.text).flatMap((p) => p.files) : [],
    [diff],
  );
  const items = useMemo(
    () =>
      files.map((fileDiff) => ({
        type: "diff" as const,
        id: fileDiff.name,
        fileDiff,
      })),
    [files],
  );
  const options = useMemo(() => ({
    theme: { dark: "pierre-dark", light: "pierre-light" } as const,
    themeType: "dark" as const,
    diffStyle,
    stickyHeaders: true,
    enableLineSelection: true,
    // Surface renderer errors instead of failing silently.
    disableErrorHandling: new URLSearchParams(location.search).has("debug"),
  }), [diffStyle]);

  // A new diff invalidates any line selection from the previous one.
  useEffect(() => {
    setSelection(null);
  }, [diff?.id]);

  const onSelectedLinesChange = useCallback(
    (sel: CodeViewLineSelection | null) => {
      // Option changes (e.g. unified↔split) can re-fire this with a degenerate
      // selection; only a real line range counts.
      if (
        sel &&
        !(sel.range && Number.isInteger(sel.range.start) &&
          Number.isInteger(sel.range.end))
      ) sel = null;
      setSelection(sel);
    },
    [],
  );

  // Pop focus into the instruction input whenever a selection lands.
  const instructionRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selection) instructionRef.current?.focus();
  }, [selection]);

  const clearSelection = () => {
    codeViewRef.current?.clearSelectedLines();
    setSelection(null);
  };

  const scrollToFile = useCallback((path: string) => {
    codeViewRef.current?.scrollTo({ type: "item", id: path, align: "start" });
  }, []);

  const askClaude = async (mode: "submit" | "prefill") => {
    const trimmed = instruction.trim();
    if (!trimmed) return toast("Type an instruction for Claude first.", true);

    // Prefer the structured line selection; fall back to plain instruction.
    const textSelection = getSelection()?.toString() ?? "";
    const payload: Record<string, unknown> = { instruction: trimmed, mode };
    if (selection) {
      payload.selection = {
        path: selection.id,
        startLine: selection.range.start,
        endLine: selection.range.end,
        side: selection.range.side ?? "additions",
        ...(textSelection.trim() ? { text: textSelection } : {}),
      };
    }
    if (pr) {
      payload.pr = {
        number: pr.number,
        title: pr.title,
        headRefName: pr.headRefName,
        repo,
      };
    }
    try {
      const info = await api<SessionInfo>("/api/sessions/claude", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      setInstruction("");
      onOpenSession(info);
    } catch (err) {
      toast(`Failed to launch Claude: ${(err as Error).message}`, true);
    }
  };

  const addLineComment = async () => {
    if (!pr || !selection) return;
    const { id, range } = selection;
    const commentBody = prompt(
      `Comment on ${selectionSummary(selection)}:`,
      "",
    );
    if (!commentBody || commentBody.trim() === "") return;
    const side = range.side === "deletions" ? "LEFT" : "RIGHT";
    try {
      await api(
        `/api/pr/${pr.number}/review?repo=${encodeURIComponent(repo)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            event: "COMMENT",
            body: "",
            comments: [{
              path: id,
              line: range.end,
              side,
              ...(range.start !== range.end
                ? { start_line: range.start, start_side: side }
                : {}),
              body: commentBody,
            }],
          }),
        },
      );
      toast("Line comment posted.");
    } catch (err) {
      toast(`Comment failed: ${(err as Error).message}`, true);
    }
  };

  return (
    <>
      {files.length > 0 && (
        <FileTreePanel
          key={diff?.id}
          files={files}
          onSelectFile={scrollToFile}
        />
      )}
      <section id="diff-wrap">
        {loading
          ? <div className="diff-container diff-loading">Loading diff…</div>
          : (
            <CodeView
              ref={codeViewRef}
              items={items}
              options={options}
              onSelectedLinesChange={onSelectedLinesChange}
              className="diff-container"
            />
          )}
        {selection && (
          <div id="selection-bar">
            <span id="selection-label">{selectionSummary(selection)}</span>
            <input
              id="instruction"
              ref={instructionRef}
              type="text"
              placeholder='Tell Claude what to do, e.g. "clean up these comments"'
              value={instruction}
              onChange={(e) => setInstruction(e.currentTarget.value)}
              onKeyDown={(e) => {
                // Enter submits immediately; Shift+Enter opens for review first.
                if (e.key === "Enter") {
                  askClaude(e.shiftKey ? "prefill" : "submit");
                }
              }}
            />
            <button
              type="button"
              title="Start Claude Code with the prompt already submitted"
              onClick={() => askClaude("submit")}
            >
              Ask Claude
            </button>
            <button
              type="button"
              className="ghost"
              title="Open Claude Code with the prompt typed but not submitted, so you can edit it first"
              onClick={() => askClaude("prefill")}
            >
              Open in Claude
            </button>
            {pr && (
              <button type="button" className="ghost" onClick={addLineComment}>
                Add review comment
              </button>
            )}
            <button type="button" className="ghost" onClick={clearSelection}>
              ✕
            </button>
          </div>
        )}
      </section>
    </>
  );
}
