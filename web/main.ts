// diffo frontend. Bundled with `deno bundle --platform browser` (see
// scripts/build.ts); served by server/router.ts to both the browser
// (`deno task dev`) and the `deno desktop` webview.

import {
  CodeView,
  type CodeViewLineSelection,
  type FileDiffMetadata,
  parsePatchFiles,
} from "@pierre/diffs";
import { FileTree, type GitStatus, type GitStatusEntry } from "@pierre/trees";
import { FitAddon, init as initGhostty, Terminal } from "ghostty-web";

// ---------- tiny DOM/fetch helpers ----------

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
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

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(message: string, isError = false) {
  const t = el<HTMLDivElement>("toast");
  t.textContent = message;
  t.classList.toggle("error", isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 8000 : 4000);
}

// ---------- state ----------

interface PrListItem {
  number: number;
  title: string;
  author?: { login?: string };
  isDraft: boolean;
  reviewDecision: string;
  headRefName: string;
  updatedAt: string;
  url: string;
}

interface PrDetail extends PrListItem {
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
}

type DiffStyle = "unified" | "split";
type SourceMode = "pr" | "local";

const state = {
  repo: "",
  prs: [] as PrListItem[],
  pr: null as PrDetail | null,
  selection: null as CodeViewLineSelection | null,
  codeView: null as CodeView | null,
  fileTree: null as FileTree | null,
  diffStyle:
    (localStorage.getItem("diffo-diff-style") === "split"
      ? "split"
      : "unified") as DiffStyle,
  source: "pr" as SourceMode,
  localLabel: "",
};

// ---------- diff pane ----------

function selectionSummary(sel: CodeViewLineSelection): string {
  const { start, end, side } = sel.range;
  const which = side === "deletions" ? "old" : "new";
  const lines = start === end ? `L${start}` : `L${start}-${end}`;
  return `${sel.id}:${lines} (${which})`;
}

function onSelectionChange(sel: CodeViewLineSelection | null) {
  // Option changes (e.g. unified↔split) can re-fire this with a degenerate
  // selection; only a real line range counts.
  if (
    sel &&
    !(sel.range && Number.isInteger(sel.range.start) &&
      Number.isInteger(sel.range.end))
  ) sel = null;
  state.selection = sel;
  const bar = el<HTMLDivElement>("selection-bar");
  if (!sel) {
    bar.hidden = true;
    return;
  }
  el<HTMLSpanElement>("selection-label").textContent = selectionSummary(sel);
  bar.hidden = false;
  el<HTMLInputElement>("instruction").focus();
}

// ---------- system appearance (macOS light/dark) ----------

const lightScheme = matchMedia("(prefers-color-scheme: light)");

function themeType(): "light" | "dark" {
  return lightScheme.matches ? "light" : "dark";
}

function terminalTheme() {
  return lightScheme.matches
    ? {
      background: "#ffffff",
      foreground: "#37393f",
      cursor: "#007aff",
      cursorAccent: "#ffffff",
      selectionBackground: "#b8d9ff",
      black: "#000000",
      red: "#d12b24",
      green: "#248a3d",
      yellow: "#ad8a00",
      blue: "#007aff",
      magenta: "#a550a7",
      cyan: "#008b94",
      white: "#bfc2c9",
      brightBlack: "#8e8e93",
      brightRed: "#ff3b30",
      brightGreen: "#28cd41",
      brightYellow: "#d8a200",
      brightBlue: "#3395ff",
      brightMagenta: "#cd5ce0",
      brightCyan: "#5ac8fa",
      brightWhite: "#ffffff",
    }
    : {
      background: "#111216",
      foreground: "#d8dde6",
      cursor: "#8ab4ff",
      cursorAccent: "#111216",
      selectionBackground: "#31456b",
      black: "#3a3f4b",
      red: "#ff5f57",
      green: "#32d74b",
      yellow: "#ffd60a",
      blue: "#409cff",
      magenta: "#bf5af2",
      cyan: "#64d2ff",
      white: "#d8dde6",
      brightBlack: "#5d6570",
      brightRed: "#ff6e67",
      brightGreen: "#5be36e",
      brightYellow: "#ffe14d",
      brightBlue: "#6fb3ff",
      brightMagenta: "#d78bff",
      brightCyan: "#8ce8ff",
      brightWhite: "#ffffff",
    };
}

function codeViewOptions() {
  return {
    theme: { dark: "pierre-dark", light: "pierre-light" } as const,
    themeType: themeType(),
    diffStyle: state.diffStyle,
    stickyHeaders: true,
    enableLineSelection: true,
    onSelectedLinesChange: onSelectionChange,
    // Surface renderer errors instead of failing silently.
    disableErrorHandling: new URLSearchParams(location.search).has("debug"),
  };
}

// ---------- file tree column (@pierre/trees, same authors as @pierre/diffs) ----------

function gitStatusFor(file: FileDiffMetadata): GitStatus {
  switch (file.type) {
    case "new":
      return "added";
    case "deleted":
      return "deleted";
    case "rename-pure":
    case "rename-changed":
      return "renamed";
    default:
      return "modified";
  }
}

function clearFileTree() {
  state.fileTree?.cleanUp();
  state.fileTree = null;
  el<HTMLDivElement>("file-tree").replaceChildren();
  el<HTMLElement>("file-tree-panel").hidden = true;
}

function renderFileTree(files: FileDiffMetadata[]) {
  clearFileTree();
  if (files.length === 0) return;

  const filePaths = new Set(files.map((f) => f.name));
  const gitStatus: GitStatusEntry[] = files.map((f) => ({
    path: f.name,
    status: gitStatusFor(f),
  }));
  const tree = new FileTree({
    paths: [...filePaths],
    initialExpansion: "open",
    flattenEmptyDirectories: true,
    gitStatus,
    onSelectionChange: (selected) => {
      // Directories only toggle expansion; jump the diff for real files.
      const path = selected.find((p) => filePaths.has(p));
      if (path) {
        state.codeView?.scrollTo({ type: "item", id: path, align: "start" });
      }
    },
  });
  tree.render({ containerWrapper: el<HTMLDivElement>("file-tree") });
  state.fileTree = tree;
  el<HTMLSpanElement>("file-tree-count").textContent = String(files.length);
  el<HTMLElement>("file-tree-panel").hidden = false;
}

function renderDiff(diffText: string) {
  const container = el<HTMLDivElement>("diff-container");
  state.codeView?.cleanUp();
  container.replaceChildren();

  const files: FileDiffMetadata[] = parsePatchFiles(diffText).flatMap((p) =>
    p.files
  );
  const view = new CodeView(codeViewOptions());
  view.setup(container);
  view.setItems(
    files.map((fileDiff) => ({
      type: "diff" as const,
      id: fileDiff.name,
      fileDiff,
    })),
  );
  state.codeView = view;
  renderFileTree(files);
}

function setDiffStyle(style: DiffStyle) {
  state.diffStyle = style;
  localStorage.setItem("diffo-diff-style", style);
  el<HTMLButtonElement>("style-unified").classList.toggle(
    "active",
    style === "unified",
  );
  el<HTMLButtonElement>("style-split").classList.toggle(
    "active",
    style === "split",
  );
  state.codeView?.setOptions(codeViewOptions());
}

// ---------- PR list / detail ----------

async function loadPrs() {
  const repo = el<HTMLInputElement>("repo-input").value.trim();
  if (!repo) {
    return toast(
      "Enter a repo first (owner/repo or ghe.host/owner/repo)",
      true,
    );
  }
  state.repo = repo;
  const list = el<HTMLDivElement>("pr-list");
  list.classList.remove("empty");
  list.textContent = "Loading…";
  try {
    state.prs = await api<PrListItem[]>(
      `/api/prs?repo=${encodeURIComponent(repo)}`,
    );
  } catch (err) {
    list.textContent = "";
    list.classList.add("empty");
    list.textContent = `Failed to list PRs: ${(err as Error).message}`;
    return;
  }
  list.replaceChildren();
  if (state.prs.length === 0) {
    list.classList.add("empty");
    list.textContent = "No open PRs.";
    return;
  }
  for (const pr of state.prs) {
    const btn = document.createElement("button");
    btn.className = "pr-item";
    btn.dataset.number = String(pr.number);
    const decision = pr.reviewDecision === "APPROVED"
      ? `<span class="approved">approved</span>`
      : pr.reviewDecision === "CHANGES_REQUESTED"
      ? `<span class="draft">changes requested</span>`
      : "";
    btn.innerHTML =
      `<span class="num">#${pr.number}</span><span class="t"></span>
      <span class="meta">${
        pr.isDraft ? '<span class="draft">draft</span> · ' : ""
      }${pr.author?.login ?? ""} · ${pr.headRefName} ${
        decision ? "· " + decision : ""
      }</span>`;
    btn.querySelector(".t")!.textContent = pr.title;
    btn.onclick = () => openPr(pr.number);
    list.appendChild(btn);
  }
}

async function openPr(number: number) {
  for (const item of document.querySelectorAll(".pr-item")) {
    item.classList.toggle(
      "active",
      (item as HTMLElement).dataset.number === String(number),
    );
  }
  el<HTMLDivElement>("diff-container").textContent = "Loading diff…";
  try {
    const [detail, diff] = await Promise.all([
      api<PrDetail>(`/api/pr/${number}?repo=${encodeURIComponent(state.repo)}`),
      api<string>(
        `/api/pr/${number}/diff?repo=${encodeURIComponent(state.repo)}`,
      ),
    ]);
    state.pr = detail;
    el<HTMLSpanElement>("pr-title").textContent =
      `#${number} ${detail.title} · +${detail.additions} −${detail.deletions} · ${detail.changedFiles} files`;
    for (
      const id of [
        "checkout-pr",
        "review-comment",
        "review-request",
        "review-approve",
      ]
    ) {
      el<HTMLButtonElement>(id).hidden = false;
    }
    el<HTMLDivElement>("diff-style-toggle").hidden = false;
    renderDiff(diff);
  } catch (err) {
    el<HTMLDivElement>("diff-container").textContent = "";
    clearFileTree();
    toast(`Failed to open PR #${number}: ${(err as Error).message}`, true);
  }
}

// ---------- local codebase mode ----------

function setSource(mode: SourceMode) {
  state.source = mode;
  el<HTMLButtonElement>("source-prs").classList.toggle("active", mode === "pr");
  el<HTMLButtonElement>("source-local").classList.toggle(
    "active",
    mode === "local",
  );
  el<HTMLDivElement>("pr-list").hidden = mode !== "pr";
  el<HTMLDivElement>("local-panel").hidden = mode !== "local";
  if (mode === "local") refreshLocalInfo();
}

async function refreshLocalInfo() {
  const info = el<HTMLDivElement>("local-info");
  try {
    const data = await api<
      { workdir: string; repo: { branch: string; dirtyFiles: number } }
    >("/api/local/info");
    el<HTMLInputElement>("workdir-input").value = data.workdir;
    info.textContent =
      `on ${data.repo.branch} · ${data.repo.dirtyFiles} changed file${
        data.repo.dirtyFiles === 1 ? "" : "s"
      }`;
  } catch (err) {
    info.textContent = `not a git repo: ${(err as Error).message}`;
  }
}

async function setWorkdir() {
  const dir = el<HTMLInputElement>("workdir-input").value.trim();
  if (!dir) return;
  try {
    const data = await api<
      { workdir: string; repo: { branch: string } | null }
    >("/api/workdir", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dir }),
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
}

async function openLocalDiff(
  kind: "worktree" | "staged" | "ref",
  ref?: string,
) {
  const label = kind === "worktree"
    ? "working tree vs HEAD"
    : kind === "staged"
    ? "staged changes"
    : `vs ${ref}`;
  el<HTMLDivElement>("diff-container").textContent = "Loading diff…";
  // Local mode has no PR: hide PR-only review actions.
  state.pr = null;
  for (
    const id of [
      "checkout-pr",
      "review-comment",
      "review-request",
      "review-approve",
    ]
  ) {
    el<HTMLButtonElement>(id).hidden = true;
  }
  try {
    const params = new URLSearchParams({ kind });
    if (ref) params.set("ref", ref);
    const diff = await api<string>(`/api/local/diff?${params}`);
    if (!diff.trim()) {
      el<HTMLDivElement>("diff-container").textContent = "";
      clearFileTree();
      el<HTMLSpanElement>("pr-title").textContent =
        `local: ${label} — no changes`;
      toast("No changes in that diff.");
      return;
    }
    state.localLabel = label;
    el<HTMLSpanElement>("pr-title").textContent = `local: ${label}`;
    el<HTMLDivElement>("diff-style-toggle").hidden = false;
    renderDiff(diff);
  } catch (err) {
    el<HTMLDivElement>("diff-container").textContent = "";
    clearFileTree();
    toast(`Failed to load local diff: ${(err as Error).message}`, true);
  }
}

// ---------- reviews ----------

async function submitReview(event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT") {
  if (!state.pr) return;
  const body = prompt(
    event === "APPROVE" ? "Approval comment (optional):" : "Review comment:",
    "",
  );
  if (body === null) return;
  if (event !== "APPROVE" && body.trim() === "") {
    return toast("A comment body is required.", true);
  }
  try {
    await api(
      `/api/pr/${state.pr.number}/review?repo=${
        encodeURIComponent(state.repo)
      }`,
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
}

async function addLineComment() {
  if (!state.pr || !state.selection) return;
  const { id, range } = state.selection;
  const commentBody = prompt(
    `Comment on ${selectionSummary(state.selection)}:`,
    "",
  );
  if (!commentBody || commentBody.trim() === "") return;
  const side = range.side === "deletions" ? "LEFT" : "RIGHT";
  try {
    await api(
      `/api/pr/${state.pr.number}/review?repo=${
        encodeURIComponent(state.repo)
      }`,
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
}

// ---------- terminal panel (ghostty-web over WebSocket PTY) ----------

interface SessionInfo {
  id: string;
  title: string;
  live: boolean;
}

interface TermTab {
  info: SessionInfo;
  slot: HTMLDivElement;
  term: Terminal;
  fit: FitAddon;
  ws: WebSocket;
  tabBtn: HTMLButtonElement;
}

const tabs = new Map<string, TermTab>();
let activeTabId: string | null = null;
let ghosttyReady: Promise<void> | null = null;

function ensureGhostty(): Promise<void> {
  ghosttyReady ??= initGhostty();
  return ghosttyReady;
}

function activateTab(id: string) {
  activeTabId = id;
  for (const [tid, tab] of tabs) {
    tab.slot.hidden = tid !== id;
    tab.tabBtn.classList.toggle("active", tid === id);
  }
  const tab = tabs.get(id);
  if (tab) {
    tab.fit.fit();
    tab.term.focus?.();
  }
}

function closeTab(id: string) {
  const tab = tabs.get(id);
  if (!tab) return;
  tab.ws.close();
  tab.term.dispose?.();
  tab.slot.remove();
  tab.tabBtn.remove();
  tabs.delete(id);
  fetch(`/api/sessions/${id}`, { method: "DELETE" }).catch(() => {});
  if (activeTabId === id) {
    const next = [...tabs.keys()].pop();
    if (next) activateTab(next);
    else activeTabId = null;
  }
}

async function openSessionTab(info: SessionInfo) {
  await ensureGhostty();
  const host = el<HTMLDivElement>("terminal-host");
  host.querySelector(".term-empty")?.remove();

  const slot = document.createElement("div");
  slot.className = "term-slot";
  host.appendChild(slot);

  const term = new Terminal({
    fontSize: 12.5,
    fontFamily: '"SF Mono", SFMono-Regular, Menlo, Monaco, monospace',
    scrollback: 10000,
    theme: terminalTheme(),
  });
  term.open(slot);
  const fit = new FitAddon();
  term.loadAddon(fit);
  fit.fit();
  fit.observeResize();

  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/pty/${info.id}`);
  ws.binaryType = "arraybuffer";
  ws.onmessage = (ev) => {
    if (typeof ev.data === "string") {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.t === "exit") {
          term.write(
            `\r\n\x1b[90m[process exited${
              msg.code !== null ? ` with code ${msg.code}` : ""
            }]\x1b[0m\r\n`,
          );
          tab.tabBtn.querySelector(".status")?.classList.add("status-dead");
        }
      } catch { /* ignore */ }
      return;
    }
    term.write(new Uint8Array(ev.data as ArrayBuffer));
  };
  term.onData((data: string) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ t: "stdin", data }));
    }
  });
  term.onResize(({ cols, rows }: { cols: number; rows: number }) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ t: "resize", cols, rows }));
    }
  });
  ws.onopen = () => {
    // Sync the server pty to the fitted size.
    ws.send(JSON.stringify({ t: "resize", cols: term.cols, rows: term.rows }));
  };

  const tabBtn = document.createElement("button");
  tabBtn.className = "tab";
  tabBtn.innerHTML = `<span class="status">●</span> `;
  tabBtn.appendChild(document.createTextNode(info.title));
  tabBtn.onclick = () => activateTab(info.id);
  tabBtn.oncontextmenu = (e) => {
    e.preventDefault();
    closeTab(info.id);
  };
  tabBtn.title = `${info.title} — right-click to close`;
  el<HTMLDivElement>("terminal-tabs").insertBefore(
    tabBtn,
    el<HTMLButtonElement>("new-shell"),
  );

  const tab: TermTab = { info, slot, term, fit, ws, tabBtn };
  tabs.set(info.id, tab);
  activateTab(info.id);
}

async function newShell() {
  try {
    const info = await api<SessionInfo>("/api/sessions/shell", {
      method: "POST",
    });
    await openSessionTab(info);
  } catch (err) {
    toast(`Failed to start shell: ${(err as Error).message}`, true);
  }
}

async function newClaude() {
  try {
    const info = await api<SessionInfo>("/api/sessions/claude", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    await openSessionTab(info);
  } catch (err) {
    toast(`Failed to start Claude: ${(err as Error).message}`, true);
  }
}

// ---------- selection → Claude ----------

async function askClaude(mode: "submit" | "prefill" = "submit") {
  const instruction = el<HTMLInputElement>("instruction").value.trim();
  if (!instruction) return toast("Type an instruction for Claude first.", true);

  // Prefer the structured line selection; fall back to plain instruction.
  const sel = state.selection;
  const textSelection = getSelection()?.toString() ?? "";
  const payload: Record<string, unknown> = { instruction, mode };
  if (sel) {
    payload.selection = {
      path: sel.id,
      startLine: sel.range.start,
      endLine: sel.range.end,
      side: sel.range.side ?? "additions",
      ...(textSelection.trim() ? { text: textSelection } : {}),
    };
  }
  if (state.pr) {
    payload.pr = {
      number: state.pr.number,
      title: state.pr.title,
      headRefName: state.pr.headRefName,
      repo: state.repo,
    };
  }
  try {
    const info = await api<SessionInfo>("/api/sessions/claude", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    el<HTMLInputElement>("instruction").value = "";
    await openSessionTab(info);
  } catch (err) {
    toast(`Failed to launch Claude: ${(err as Error).message}`, true);
  }
}

// ---------- wiring ----------

async function start() {
  // Follow the system appearance live: re-theme the diff view and terminals.
  lightScheme.addEventListener("change", () => {
    state.codeView?.setOptions(codeViewOptions());
    for (const tab of tabs.values()) {
      tab.term.renderer?.setTheme(terminalTheme());
    }
  });

  const config = await api<{ defaultRepo: string | null; workdir: string }>(
    "/api/config",
  );
  if (config.defaultRepo) {
    el<HTMLInputElement>("repo-input").value = config.defaultRepo;
    loadPrs();
  }
  el<HTMLInputElement>("workdir-input").value = config.workdir;

  // Restore a previously chosen working directory (server default may differ).
  const savedWorkdir = localStorage.getItem("diffo-workdir");
  if (savedWorkdir && savedWorkdir !== config.workdir) {
    api("/api/workdir", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dir: savedWorkdir }),
    }).then(() => {
      el<HTMLInputElement>("workdir-input").value = savedWorkdir;
    }).catch(() => localStorage.removeItem("diffo-workdir"));
  }

  el<HTMLButtonElement>("source-prs").onclick = () => setSource("pr");
  el<HTMLButtonElement>("source-local").onclick = () => setSource("local");
  el<HTMLButtonElement>("workdir-set").onclick = setWorkdir;
  el<HTMLInputElement>("workdir-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") setWorkdir();
  });
  el<HTMLButtonElement>("local-worktree").onclick = () =>
    openLocalDiff("worktree");
  el<HTMLButtonElement>("local-staged").onclick = () => openLocalDiff("staged");
  const vsRef = () => {
    const ref = el<HTMLInputElement>("local-ref").value.trim();
    if (!ref) return toast("Enter a ref to diff against (e.g. main).", true);
    openLocalDiff("ref", ref);
  };
  el<HTMLButtonElement>("local-vs-ref").onclick = vsRef;
  el<HTMLInputElement>("local-ref").addEventListener("keydown", (e) => {
    if (e.key === "Enter") vsRef();
  });

  el<HTMLButtonElement>("load-prs").onclick = loadPrs;
  el<HTMLButtonElement>("style-unified").onclick = () =>
    setDiffStyle("unified");
  el<HTMLButtonElement>("style-split").onclick = () => setDiffStyle("split");
  setDiffStyle(state.diffStyle);
  el<HTMLInputElement>("repo-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadPrs();
  });
  el<HTMLButtonElement>("review-approve").onclick = () =>
    submitReview("APPROVE");
  el<HTMLButtonElement>("review-request").onclick = () =>
    submitReview("REQUEST_CHANGES");
  el<HTMLButtonElement>("review-comment").onclick = () =>
    submitReview("COMMENT");
  el<HTMLButtonElement>("checkout-pr").onclick = async () => {
    if (!state.pr) return;
    try {
      await api(
        `/api/pr/${state.pr.number}/checkout?repo=${
          encodeURIComponent(state.repo)
        }`,
        { method: "POST" },
      );
      toast(`Checked out ${state.pr.headRefName} in the working directory.`);
    } catch (err) {
      toast(`Checkout failed: ${(err as Error).message}`, true);
    }
  };
  el<HTMLButtonElement>("ask-claude").onclick = () => askClaude("submit");
  el<HTMLButtonElement>("open-claude").onclick = () => askClaude("prefill");
  el<HTMLInputElement>("instruction").addEventListener("keydown", (e) => {
    // Enter submits immediately; Shift+Enter opens for review first.
    if (e.key === "Enter") askClaude(e.shiftKey ? "prefill" : "submit");
  });
  el<HTMLButtonElement>("add-comment").onclick = addLineComment;
  el<HTMLButtonElement>("clear-selection").onclick = () => {
    state.codeView?.setSelectedLines(null);
    onSelectionChange(null);
  };
  el<HTMLButtonElement>("new-shell").onclick = newShell;
  el<HTMLButtonElement>("new-claude").onclick = newClaude;

  const host = el<HTMLDivElement>("terminal-host");
  const empty = document.createElement("div");
  empty.className = "term-empty";
  empty.textContent =
    "No terminal yet — select lines in the diff and Ask Claude, or start a shell.";
  host.appendChild(empty);

  // Re-attach to sessions that already exist (e.g. after a page reload).
  try {
    const existing = await api<SessionInfo[]>("/api/sessions");
    for (const info of existing) if (info.live) await openSessionTab(info);
  } catch { /* fine on first load */ }
}

start().catch((err) => toast(`Startup failed: ${err.message}`, true));
