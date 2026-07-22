// Top-level component: owns app state (repo, PR, diff, sessions) and wires
// the panels together. Rendering is React throughout; @pierre/diffs and
// @pierre/trees are used via their first-class React bindings.

// @ts-types="@types/react"
import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type DiffStyle,
  type LoadedDiff,
  type PrDetail,
  type PrListItem,
  type SessionInfo,
  type SourceMode,
} from "./api.ts";
import { TopBar } from "./components/TopBar.tsx";
import { type PrListState, Sidebar } from "./components/Sidebar.tsx";
import { DiffPane } from "./components/DiffPane.tsx";
import { TerminalPanel } from "./components/TerminalPanel.tsx";
import { Toast, useToast } from "./components/Toast.tsx";

export function App() {
  const { toast, toastState } = useToast();

  // ---- source / PR list ----
  const [repoInput, setRepoInput] = useState("");
  const [repo, setRepo] = useState("");
  const [source, setSourceState] = useState<SourceMode>("pr");
  const [prList, setPrList] = useState<PrListState>({ status: "idle" });
  const [activePr, setActivePr] = useState<PrDetail | null>(null);

  // ---- diff pane ----
  const [diff, setDiff] = useState<LoadedDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [paneTitle, setPaneTitle] = useState("");
  const [diffStyle, setDiffStyleState] = useState<DiffStyle>(
    () =>
      localStorage.getItem("diffo-diff-style") === "split"
        ? "split"
        : "unified",
  );
  const diffIdRef = useRef(0);

  // ---- local codebase mode ----
  const [workdirInput, setWorkdirInput] = useState("");
  const [localInfo, setLocalInfo] = useState("");

  // ---- terminal sessions ----
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const setDiffStyle = useCallback((style: DiffStyle) => {
    setDiffStyleState(style);
    localStorage.setItem("diffo-diff-style", style);
  }, []);

  const openSession = useCallback((info: SessionInfo) => {
    setSessions((prev) =>
      prev.some((s) => s.id === info.id) ? prev : [...prev, info]
    );
    setActiveSessionId(info.id);
  }, []);

  const closeSession = useCallback((id: string) => {
    fetch(`/api/sessions/${id}`, { method: "DELETE" }).catch(() => {});
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      setActiveSessionId((active) =>
        active === id ? (next.at(-1)?.id ?? null) : active
      );
      return next;
    });
  }, []);

  const newShell = useCallback(async () => {
    try {
      openSession(
        await api<SessionInfo>("/api/sessions/shell", { method: "POST" }),
      );
    } catch (err) {
      toast(`Failed to start shell: ${(err as Error).message}`, true);
    }
  }, [openSession, toast]);

  const newClaude = useCallback(async () => {
    try {
      openSession(
        await api<SessionInfo>("/api/sessions/claude", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
      );
    } catch (err) {
      toast(`Failed to start Claude: ${(err as Error).message}`, true);
    }
  }, [openSession, toast]);

  // ---- PR list / detail ----

  const loadPrs = useCallback(async (repoRef: string) => {
    const trimmed = repoRef.trim();
    if (!trimmed) {
      return toast(
        "Enter a repo first (owner/repo or ghe.host/owner/repo)",
        true,
      );
    }
    setRepo(trimmed);
    setPrList({ status: "loading" });
    try {
      const items = await api<PrListItem[]>(
        `/api/prs?repo=${encodeURIComponent(trimmed)}`,
      );
      setPrList({ status: "ready", items });
    } catch (err) {
      setPrList({ status: "error", message: (err as Error).message });
    }
  }, [toast]);

  const openPr = useCallback(async (number: number) => {
    setDiffLoading(true);
    try {
      const [detail, diffText] = await Promise.all([
        api<PrDetail>(`/api/pr/${number}?repo=${encodeURIComponent(repo)}`),
        api<string>(`/api/pr/${number}/diff?repo=${encodeURIComponent(repo)}`),
      ]);
      setActivePr(detail);
      setPaneTitle(
        `#${number} ${detail.title} · +${detail.additions} −${detail.deletions} · ${detail.changedFiles} files`,
      );
      setDiff({ id: ++diffIdRef.current, text: diffText, label: `#${number}` });
    } catch (err) {
      setDiff(null);
      toast(`Failed to open PR #${number}: ${(err as Error).message}`, true);
    } finally {
      setDiffLoading(false);
    }
  }, [repo, toast]);

  // ---- local codebase mode ----

  const refreshLocalInfo = useCallback(async () => {
    try {
      const data = await api<
        { workdir: string; repo: { branch: string; dirtyFiles: number } }
      >("/api/local/info");
      setWorkdirInput(data.workdir);
      setLocalInfo(
        `on ${data.repo.branch} · ${data.repo.dirtyFiles} changed file${
          data.repo.dirtyFiles === 1 ? "" : "s"
        }`,
      );
    } catch (err) {
      setLocalInfo(`not a git repo: ${(err as Error).message}`);
    }
  }, []);

  const setSource = useCallback((mode: SourceMode) => {
    setSourceState(mode);
    if (mode === "local") refreshLocalInfo();
  }, [refreshLocalInfo]);

  const applyWorkdir = useCallback(async (dir: string) => {
    if (!dir.trim()) return;
    try {
      const data = await api<
        { workdir: string; repo: { branch: string } | null }
      >("/api/workdir", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dir: dir.trim() }),
      });
      localStorage.setItem("diffo-workdir", data.workdir);
      toast(
        `Working directory: ${data.workdir}${
          data.repo ? ` (${data.repo.branch})` : " — not a git repo"
        }`,
      );
      await refreshLocalInfo();
    } catch (err) {
      toast(`Failed to set directory: ${(err as Error).message}`, true);
    }
  }, [refreshLocalInfo, toast]);

  const openLocalDiff = useCallback(
    async (kind: "worktree" | "staged" | "ref", ref?: string) => {
      const label = kind === "worktree"
        ? "working tree vs HEAD"
        : kind === "staged"
        ? "staged changes"
        : `vs ${ref}`;
      // Local mode has no PR: the PR-only review actions disappear with it.
      setActivePr(null);
      setDiffLoading(true);
      try {
        const params = new URLSearchParams({ kind });
        if (ref) params.set("ref", ref);
        const diffText = await api<string>(`/api/local/diff?${params}`);
        if (!diffText.trim()) {
          setDiff(null);
          setPaneTitle(`local: ${label} — no changes`);
          toast("No changes in that diff.");
          return;
        }
        setPaneTitle(`local: ${label}`);
        setDiff({ id: ++diffIdRef.current, text: diffText, label });
      } catch (err) {
        setDiff(null);
        toast(`Failed to load local diff: ${(err as Error).message}`, true);
      } finally {
        setDiffLoading(false);
      }
    },
    [toast],
  );

  // ---- reviews ----

  const submitReview = useCallback(
    async (event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT") => {
      if (!activePr) return;
      const body = prompt(
        event === "APPROVE"
          ? "Approval comment (optional):"
          : "Review comment:",
        "",
      );
      if (body === null) return;
      if (event !== "APPROVE" && body.trim() === "") {
        return toast(
          "A comment body is required.",
          true,
        );
      }
      try {
        await api(
          `/api/pr/${activePr.number}/review?repo=${encodeURIComponent(repo)}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ event, body, comments: [] }),
          },
        );
        toast(`Review submitted: ${event.toLowerCase().replace("_", " ")}`);
      } catch (err) {
        toast(`Review failed: ${(err as Error).message}`, true);
      }
    },
    [activePr, repo, toast],
  );

  const checkoutPr = useCallback(async () => {
    if (!activePr) return;
    try {
      await api(
        `/api/pr/${activePr.number}/checkout?repo=${encodeURIComponent(repo)}`,
        { method: "POST" },
      );
      toast(`Checked out ${activePr.headRefName} in the working directory.`);
    } catch (err) {
      toast(`Checkout failed: ${(err as Error).message}`, true);
    }
  }, [activePr, repo, toast]);

  // ---- startup ----

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const config = await api<{ defaultRepo: string | null; workdir: string }>(
        "/api/config",
      );
      if (cancelled) return;
      setWorkdirInput(config.workdir);
      if (config.defaultRepo) {
        setRepoInput(config.defaultRepo);
        loadPrs(config.defaultRepo);
      }

      // Restore a previously chosen working directory (server default may differ).
      const savedWorkdir = localStorage.getItem("diffo-workdir");
      if (savedWorkdir && savedWorkdir !== config.workdir) {
        api("/api/workdir", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ dir: savedWorkdir }),
        }).then(() => {
          if (!cancelled) setWorkdirInput(savedWorkdir);
        }).catch(() => localStorage.removeItem("diffo-workdir"));
      }

      // Re-attach to sessions that already exist (e.g. after a page reload).
      try {
        const existing = await api<SessionInfo[]>("/api/sessions");
        if (cancelled) return;
        for (const info of existing) if (info.live) openSession(info);
      } catch { /* fine on first load */ }
    })().catch((err) =>
      toast(`Startup failed: ${(err as Error).message}`, true)
    );
    return () => {
      cancelled = true;
    };
    // Run once on mount; the callbacks it uses are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <TopBar
        repoInput={repoInput}
        onRepoInputChange={setRepoInput}
        onLoadPrs={() => loadPrs(repoInput)}
        paneTitle={paneTitle}
        showDiffToggle={diff !== null}
        diffStyle={diffStyle}
        onDiffStyleChange={setDiffStyle}
        pr={activePr}
        onCheckout={checkoutPr}
        onReview={submitReview}
      />
      <div id="main">
        <Sidebar
          source={source}
          onSourceChange={setSource}
          prList={prList}
          activePrNumber={activePr?.number ?? null}
          onOpenPr={openPr}
          workdirInput={workdirInput}
          onWorkdirInputChange={setWorkdirInput}
          onApplyWorkdir={() => applyWorkdir(workdirInput)}
          localInfo={localInfo}
          onOpenLocalDiff={openLocalDiff}
          toast={toast}
        />
        <DiffPane
          diff={diff}
          loading={diffLoading}
          diffStyle={diffStyle}
          pr={activePr}
          repo={repo}
          toast={toast}
          onOpenSession={openSession}
        />
      </div>
      <TerminalPanel
        sessions={sessions}
        activeId={activeSessionId}
        onActivate={setActiveSessionId}
        onClose={closeSession}
        onNewShell={newShell}
        onNewClaude={newClaude}
      />
      <Toast state={toastState} />
    </>
  );
}
