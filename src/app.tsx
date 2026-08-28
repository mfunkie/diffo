import React, { useEffect, useMemo, useRef, useState } from "react";
import type { DiffoRuntime } from "./runtime";
import { parsePatchFiles, patchForFile } from "./patch";
import { loadSettings, saveSettings } from "./settings";
import { colors, column, font, row } from "./theme";
import type {
  LocalDiffKind,
  LocalRepoInfo,
  PrDetail,
  PrListItem,
  ReviewEvent,
  SelectedLine,
  SourceMode,
} from "./types";
import { TerminalPanel, type TerminalPanelHandle } from "./components/terminal";
import { Button, EmptyState, Label, Rule, TextInput } from "./components/ui";

const nativeTheme = {
  appearance: "dark",
  bg: colors.window,
  border: colors.border,
  text: colors.text,
  textMuted: colors.textMuted,
  accent: colors.accent,
  diffAdd: "#173824",
  diffDel: "#442421",
  diffHunkBg: "#1c2940",
  fontSans: font.sans,
  fontMono: font.mono,
  metrics: {
    diffTextSize: 12,
    diffLineHeight: 21,
    diffFileHeaderHeight: 36,
    diffHunkHeaderHeight: 27,
    diffGutterWidth: 46,
  },
} as const;

type ComposerMode = ReviewEvent | "LINE_COMMENT";

export function App({ runtime }: { runtime: DiffoRuntime }) {
  const [source, setSource] = useState<SourceMode>("pr");
  const [repo, setRepo] = useState("");
  const [activeRepo, setActiveRepo] = useState("");
  const [workdir, setWorkdir] = useState("");
  const [localInfo, setLocalInfo] = useState<LocalRepoInfo | null>(null);
  const [localRef, setLocalRef] = useState("main");
  const [prs, setPrs] = useState<PrListItem[]>([]);
  const [pr, setPr] = useState<PrDetail | null>(null);
  const [patch, setPatch] = useState("");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedLine, setSelectedLine] = useState<SelectedLine | null>(null);
  const [instruction, setInstruction] = useState("");
  const [status, setStatus] = useState("Starting the native client…");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [composer, setComposer] = useState<ComposerMode | null>(null);
  const [reviewBody, setReviewBody] = useState("");
  const terminal = useRef<TerminalPanelHandle>(null);
  const operationActive = useRef(false);

  const files = useMemo(() => parsePatchFiles(patch), [patch]);
  const visiblePatch = useMemo(() => patchForFile(patch, selectedFile), [
    patch,
    selectedFile,
  ]);

  const setLoadedPatch = (value: string) => {
    const nextFiles = parsePatchFiles(value);
    setPatch(value);
    setSelectedFile(nextFiles[0]?.path ?? null);
    setSelectedLine(null);
  };

  const perform = async (label: string, task: () => Promise<void>) => {
    if (operationActive.current) return;
    operationActive.current = true;
    setBusy(true);
    setError(null);
    setStatus(label);
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus("The operation failed.");
    } finally {
      operationActive.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    void perform("Loading the app configuration…", async () => {
      const config = await runtime.getConfig();
      setWorkdir(config.workdir);
      setRepo(config.defaultRepo ?? "");
      setActiveRepo(config.defaultRepo ?? "");
      setStatus("Ready");
      const saved = await loadSettings();
      if (saved.workdir && saved.workdir !== config.workdir) {
        try {
          const result = await runtime.setWorkdir(saved.workdir);
          setWorkdir(result.workdir);
          setLocalInfo(result.repo);
        } catch {
          // Keep the runtime default when the saved directory no longer exists.
        }
      }
      if (config.defaultRepo) {
        const list = await runtime.listPrs(config.defaultRepo);
        setPrs(list);
        setStatus(`${list.length} open pull requests`);
      }
    });
  }, [runtime]);

  const loadPrs = () =>
    perform("Loading pull requests…", async () => {
      const normalizedRepo = repo.trim();
      if (!normalizedRepo) throw new Error("Enter a repository first.");
      const list = await runtime.listPrs(normalizedRepo);
      setRepo(normalizedRepo);
      setActiveRepo(normalizedRepo);
      setPrs(list);
      setPr(null);
      setPatch("");
      setStatus(`${list.length} open pull requests`);
    });

  const openPr = (item: PrListItem) =>
    perform(`Loading pull request #${item.number}…`, async () => {
      const [detail, diff] = await Promise.all([
        runtime.getPr(activeRepo, item.number),
        runtime.getPrDiff(activeRepo, item.number),
      ]);
      setPr(detail);
      setLoadedPatch(diff);
      setStatus(`Loaded pull request #${item.number}`);
    });

  const saveWorkdir = () =>
    perform("Updating the repository directory…", async () => {
      const result = await runtime.setWorkdir(workdir);
      setWorkdir(result.workdir);
      setLocalInfo(result.repo);
      await saveSettings({ workdir: result.workdir });
      setStatus(
        result.repo
          ? `${result.repo.branch} · ${result.repo.dirtyFiles} changed files`
          : "The directory is not a Git repository.",
      );
    });

  const loadLocal = (kind: LocalDiffKind) =>
    perform("Loading the local diff…", async () => {
      if (kind === "ref" && !localRef.trim()) {
        throw new Error("Enter a Git reference first.");
      }
      const [info, diff] = await Promise.all([
        runtime.getLocalInfo(),
        runtime.getLocalDiff(kind, localRef),
      ]);
      setWorkdir(info.workdir);
      setLocalInfo(info.repo);
      setPr(null);
      setLoadedPatch(diff);
      const label = kind === "worktree"
        ? "worktree against HEAD"
        : kind === "staged"
        ? "staged changes"
        : `changes against ${localRef}`;
      setStatus(diff.trim() ? `Loaded ${label}` : `No ${label}`);
    });

  const selectDiffLine = (
    event: { oldLine?: number; newLine?: number; value?: string },
  ) => {
    if (!selectedFile) return;
    const oldLine = Number(event.oldLine ?? 0);
    const newLine = Number(event.newLine ?? 0);
    const side = newLine > 0 ? "additions" : "deletions";
    const line = newLine > 0 ? newLine : oldLine;
    if (line > 0) {
      setSelectedLine({
        path: selectedFile,
        line,
        side,
        text: event.value,
      });
    }
  };

  const askClaude = (mode: "submit" | "prefill") =>
    perform("Starting Claude Code…", async () => {
      if (!instruction.trim()) throw new Error("Enter an instruction first.");
      const payload: Record<string, unknown> = {
        instruction: instruction.trim(),
        mode,
      };
      if (selectedLine) {
        payload.selection = {
          path: selectedLine.path,
          startLine: selectedLine.line,
          endLine: selectedLine.line,
          side: selectedLine.side,
          ...(selectedLine.text ? { text: selectedLine.text } : {}),
        };
      }
      if (pr) {
        payload.pr = {
          number: pr.number,
          title: pr.title,
          headRefName: pr.headRefName,
          repo: activeRepo,
        };
      }
      await terminal.current?.createClaude(payload);
      setInstruction("");
      setStatus("Claude Code started");
    });

  const submitComposer = () =>
    perform("Submitting the review…", async () => {
      if (!composer || !pr) return;
      if (composer !== "APPROVE" && !reviewBody.trim()) {
        throw new Error("Enter a review comment first.");
      }
      if (composer === "LINE_COMMENT") {
        if (!selectedLine) throw new Error("Select a diff line first.");
        const side = selectedLine.side === "deletions" ? "LEFT" : "RIGHT";
        await runtime.submitReview(activeRepo, pr.number, "COMMENT", "", [{
          path: selectedLine.path,
          line: selectedLine.line,
          side,
          body: reviewBody.trim(),
        }]);
      } else {
        await runtime.submitReview(
          activeRepo,
          pr.number,
          composer,
          reviewBody.trim(),
        );
      }
      setComposer(null);
      setReviewBody("");
      setStatus("The review was submitted.");
    });

  const openComposer = (mode: ComposerMode) => {
    setReviewBody("");
    setComposer(mode);
  };

  const changeSource = (mode: SourceMode) => {
    if (mode === source) return;
    setSource(mode);
    setPr(null);
    setPatch("");
    setSelectedFile(null);
    setSelectedLine(null);
    setError(null);
    setStatus(mode === "pr" ? "Select a pull request." : "Load a local diff.");
  };

  const title = source === "pr" && pr
    ? `#${pr.number} ${pr.title}  ·  +${pr.additions}  −${pr.deletions}  ·  ${pr.changedFiles} files`
    : source === "local" && localInfo
    ? `${localInfo.branch}  ·  ${localInfo.dirtyFiles} changed files`
    : "Select a pull request or a local diff";

  return (
    <div
      style={{
        ...column,
        width: "100%",
        height: "100%",
        backgroundColor: colors.window,
        color: colors.text,
      }}
    >
      <div
        style={{
          ...row,
          height: 56,
          flexShrink: 0,
          gap: 8,
          paddingLeft: 82,
          paddingRight: 12,
          backgroundColor: colors.panel,
          borderWidth: 1,
          borderColor: colors.border,
          userSelect: "none",
        }}
      >
        <text
          style={{
            color: colors.text,
            fontFamily: font.sans,
            fontSize: 17,
            fontWeight: "700",
          }}
        >
          diffo
        </text>
        <Button
          testId="source-pr"
          selected={source === "pr"}
          tone="quiet"
          onClick={() => changeSource("pr")}
        >
          Pull requests
        </Button>
        <Button
          testId="source-local"
          selected={source === "local"}
          tone="quiet"
          onClick={() => changeSource("local")}
        >
          Local
        </Button>
        {source === "pr" && (
          <>
            <TextInput
              value={repo}
              onChange={setRepo}
              onSubmit={loadPrs}
              placeholder="owner/repo or host/owner/repo"
              style={{ maxWidth: 320 }}
            />
            <Button tone="primary" onClick={loadPrs}>Load</Button>
          </>
        )}
        <div style={{ flexGrow: 1, minWidth: 10 }} />
        {source === "pr" && pr && (
          <>
            <Button
              onClick={() =>
                perform("Checking out the pull request…", async () => {
                  await runtime.checkoutPr(activeRepo, pr.number);
                  setStatus(`Checked out pull request #${pr.number}`);
                })}
            >
              Checkout
            </Button>
            <Button onClick={() => openComposer("COMMENT")}>Comment</Button>
            <Button
              tone="danger"
              onClick={() => openComposer("REQUEST_CHANGES")}
            >
              Request changes
            </Button>
            <Button tone="success" onClick={() => openComposer("APPROVE")}>
              Approve
            </Button>
          </>
        )}
      </div>

      <div
        style={{
          ...row,
          height: 28,
          flexShrink: 0,
          paddingLeft: 12,
          paddingRight: 12,
          gap: 8,
          backgroundColor: error ? colors.dangerMuted : colors.panelRaised,
        }}
      >
        <Label
          muted={!error}
          style={{ color: error ? colors.danger : undefined }}
        >
          {busy ? "●  " : ""}
          {error ?? status}
        </Label>
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "row",
          flexGrow: 1,
          minHeight: 0,
        }}
      >
        <div
          style={{
            ...column,
            width: 270,
            flexShrink: 0,
            backgroundColor: colors.panel,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          {source === "pr"
            ? (
              prs.length
                ? (
                  <virtual-list
                    estimatedItemHeight={76}
                    style={{ flexGrow: 1, minHeight: 0 }}
                  >
                    {prs.map((item) => (
                      <React.Fragment key={item.number}>
                        <div
                          onClick={() => openPr(item)}
                          style={{
                            ...column,
                            gap: 5,
                            padding: 12,
                            borderWidth: 1,
                            borderColor: pr?.number === item.number
                              ? colors.accent
                              : colors.border,
                            backgroundColor: pr?.number === item.number
                              ? colors.accentMuted
                              : colors.panel,
                            cursor: "pointer",
                            hover: { backgroundColor: colors.panelRaised },
                          }}
                        >
                          <div style={{ ...row, gap: 7 }}>
                            <Label
                              style={{
                                color: colors.accent,
                                fontWeight: "600",
                              }}
                            >
                              #{item.number}
                            </Label>
                            <Label
                              style={{
                                flexGrow: 1,
                                fontWeight: "600",
                                lineClamp: 2,
                              }}
                            >
                              {item.title}
                            </Label>
                          </div>
                          <Label muted>
                            {item.author?.login ?? "unknown"} ·{" "}
                            {item.headRefName}
                            {item.isDraft ? " · draft" : ""}
                          </Label>
                          {item.reviewDecision && (
                            <Label
                              muted
                              style={{
                                color: item.reviewDecision === "APPROVED"
                                  ? colors.success
                                  : item.reviewDecision === "CHANGES_REQUESTED"
                                  ? colors.danger
                                  : colors.textMuted,
                              }}
                            >
                              {item.reviewDecision.toLowerCase().replaceAll(
                                "_",
                                " ",
                              )}
                            </Label>
                          )}
                        </div>
                      </React.Fragment>
                    ))}
                  </virtual-list>
                )
                : (
                  <EmptyState
                    title="No pull requests"
                    detail="Enter a repository and load its open pull requests."
                  />
                )
            )
            : (
              <div style={{ ...column, gap: 10, padding: 12 }}>
                <Label muted>Repository directory</Label>
                <TextInput
                  testId="workdir"
                  value={workdir}
                  onChange={setWorkdir}
                  onSubmit={saveWorkdir}
                  placeholder="/path/to/repository"
                />
                <Button testId="set-workdir" onClick={saveWorkdir}>
                  Set directory
                </Button>
                {localInfo && (
                  <Label muted>
                    {localInfo.branch} · {localInfo.dirtyFiles} changed files
                  </Label>
                )}
                <Rule />
                <Button
                  testId="local-worktree"
                  onClick={() => loadLocal("worktree")}
                >
                  Working tree against HEAD
                </Button>
                <Button onClick={() => loadLocal("staged")}>
                  Staged changes
                </Button>
                <TextInput
                  value={localRef}
                  onChange={setLocalRef}
                  onSubmit={() => loadLocal("ref")}
                  placeholder="main, HEAD~3, or v1.2..HEAD"
                />
                <Button onClick={() => loadLocal("ref")}>
                  Compare with reference
                </Button>
              </div>
            )}
        </div>

        <div
          style={{
            ...column,
            width: 230,
            flexShrink: 0,
            backgroundColor: "#13151a",
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <div
            style={{
              ...row,
              height: 38,
              flexShrink: 0,
              paddingLeft: 12,
              paddingRight: 12,
            }}
          >
            <Label style={{ fontWeight: "600" }}>Files</Label>
            <div style={{ flexGrow: 1 }} />
            <Label muted>{files.length}</Label>
          </div>
          <Rule />
          {files.length
            ? (
              <virtual-list
                estimatedItemHeight={35}
                style={{ flexGrow: 1, minHeight: 0 }}
              >
                {files.map((file) => (
                  <React.Fragment key={file.path}>
                    <div
                      onClick={() => {
                        setSelectedFile(file.path);
                        setSelectedLine(null);
                      }}
                      style={{
                        paddingTop: 9,
                        paddingBottom: 9,
                        paddingLeft: 12,
                        paddingRight: 10,
                        backgroundColor: selectedFile === file.path
                          ? colors.accentMuted
                          : "#00000000",
                        cursor: "pointer",
                        hover: { backgroundColor: colors.panelRaised },
                      }}
                    >
                      <Label
                        style={{
                          color: selectedFile === file.path
                            ? colors.accent
                            : colors.text,
                          whiteSpace: "nowrap",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {file.path}
                      </Label>
                    </div>
                  </React.Fragment>
                ))}
              </virtual-list>
            )
            : (
              <EmptyState
                title="No files"
                detail="Load a diff to show its files."
              />
            )}
        </div>

        <div
          style={{
            ...column,
            flexGrow: 1,
            minWidth: 0,
            backgroundColor: colors.window,
          }}
        >
          <div
            style={{
              ...row,
              height: 42,
              flexShrink: 0,
              paddingLeft: 12,
              paddingRight: 12,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Label
              style={{
                fontWeight: "600",
                whiteSpace: "nowrap",
                textOverflow: "ellipsis",
              }}
            >
              {title}
            </Label>
          </div>
          {visiblePatch.trim()
            ? (
              <React.Fragment key={selectedFile ?? "diff"}>
                <diff
                  patch={visiblePatch}
                  wordDiff
                  scroll
                  theme={nativeTheme}
                  onLineClick={selectDiffLine}
                  style={{
                    flexGrow: 1,
                    minHeight: 0,
                    backgroundColor: colors.window,
                  }}
                />
              </React.Fragment>
            )
            : (
              <EmptyState
                title="No diff loaded"
                detail="Select a pull request or load a local diff."
              />
            )}

          {selectedLine && (
            <div
              style={{
                ...row,
                minHeight: 50,
                flexShrink: 0,
                gap: 8,
                padding: 8,
                backgroundColor: colors.panel,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Label muted style={{ whiteSpace: "nowrap" }}>
                {selectedLine.path}:{selectedLine.line}
              </Label>
              <TextInput
                value={instruction}
                onChange={setInstruction}
                onSubmit={() => askClaude("submit")}
                placeholder="Tell Claude what to change"
              />
              <Button tone="primary" onClick={() => askClaude("submit")}>
                Ask Claude
              </Button>
              <Button onClick={() => askClaude("prefill")}>
                Open in Claude
              </Button>
              {pr && (
                <Button onClick={() => openComposer("LINE_COMMENT")}>
                  Add comment
                </Button>
              )}
              <Button tone="quiet" onClick={() => setSelectedLine(null)}>
                Clear
              </Button>
            </div>
          )}
        </div>
      </div>

      <TerminalPanel ref={terminal} runtime={runtime} />

      {composer && (
        <div
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#00000099",
            pointerEvents: "auto",
          }}
        >
          <div
            style={{
              ...column,
              width: 520,
              gap: 12,
              padding: 18,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.panelRaised,
            }}
          >
            <Label style={{ fontSize: 16, fontWeight: "700" }}>
              {composer === "APPROVE"
                ? "Approve pull request"
                : composer === "REQUEST_CHANGES"
                ? "Request changes"
                : composer === "LINE_COMMENT"
                ? "Add line comment"
                : "Add review comment"}
            </Label>
            {composer === "LINE_COMMENT" && selectedLine && (
              <Label muted>{selectedLine.path}:{selectedLine.line}</Label>
            )}
            <textarea
              autoFocus
              value={reviewBody}
              placeholder={composer === "APPROVE"
                ? "Optional approval comment"
                : "Review comment"}
              minRows={5}
              maxRows={12}
              onChange={(event) => setReviewBody(String(event.value ?? ""))}
              style={{
                minHeight: 130,
                padding: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.input,
                color: colors.text,
                fontFamily: font.sans,
                fontSize: 13,
              }}
            />
            <div style={{ ...row, justifyContent: "flex-end", gap: 8 }}>
              <Button onClick={() => setComposer(null)}>Cancel</Button>
              <Button
                tone={composer === "APPROVE"
                  ? "success"
                  : composer === "REQUEST_CHANGES"
                  ? "danger"
                  : "primary"}
                onClick={submitComposer}
              >
                Submit
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
