# diffo

A desktop PR reviewer for GitHub **and GitHub Enterprise** that renders diffs with
[Pierre's `@pierre/diffs`](https://diffs.com) (the library behind DiffsHub), uses the
`gh` CLI as its entire GitHub backend, and lets you **select lines in the diff and
launch Claude Code on them** — inside an embedded
[ghostty](https://ghostty.org)-powered terminal (libghostty-vt via
[ghostty-web](https://github.com/coder/ghostty-web)).

Select some lines, type *"clean up these comments"*, hit **Ask Claude** — a terminal
tab opens running `claude` in your checkout with the file, line range, and PR context
pre-loaded as the first prompt.

![diffo screenshot](docs/screenshot.png)

## Prerequisites

- **[Deno](https://deno.com) ≥ 2.9** — `curl -fsSL https://deno.land/install.sh | sh`
  (2.9+ is required for the `deno desktop` native-window mode; browser mode works on it too)
- **[gh](https://cli.github.com)** — authenticated:
  `gh auth login` (and `gh auth login --hostname ghe.your-corp.com` for GitHub Enterprise)
- **[claude](https://code.claude.com)** (Claude Code CLI) — logged in
- macOS or Linux (the terminal layer speaks `openpty`/`posix_spawn` to libc directly; no Windows yet)

## Run it

```sh
git clone <this repo> && cd diffo

# Browser mode (works everywhere): builds the frontend, starts the server,
# prints a http://127.0.0.1:<port> URL to open.
deno task dev

# Native app (Deno 2.9 `deno desktop`, experimental upstream): builds the
# frontend, compiles a fresh diffo.app with the web assets embedded, replaces
# any running instance, and opens it.
deno task desktop

# Just (re)compile diffo.app without launching:
deno task bundle

# Native window without producing the .app bundle (foreground, logs in the terminal):
deno task desktop:dev

# Demo mode — fake PR data + a stub `claude`, no gh/claude/auth needed:
deno task dev:fixture
```

First run downloads npm dependencies (pinned by `deno.lock`) and bundles the
frontend. Everything is served on `127.0.0.1` only.

## Using it

1. Type a repo — `owner/repo`, or `ghe.host/owner/repo` for Enterprise — and **Load PRs**.
   (Or set `DIFFO_REPO` to skip this.)
2. Click a PR: the diff renders (virtualized, syntax highlighted, via `gh pr diff`
   under the hood — works for private repos and GHE because it's your `gh` auth).
3. **Click/drag line numbers** to select lines. The action bar appears:
   - **Ask Claude** (or Enter) — spawns `claude "<your instruction + file/line/PR
     context>"` on a real PTY in your working directory, attached to a terminal
     tab. The prompt is submitted as the first turn; it's a full interactive
     Claude Code session, keep typing in it.
   - **Open in Claude** (or Shift+Enter) — same session, but the prompt is only
     *typed into Claude's input* (via bracketed paste), not submitted — review
     or edit it, then press Enter yourself.
   - **Add review comment** — posts a real GitHub line comment (uses the
     `line`/`side`/`start_line` review API).
4. **Approve / Request changes / Comment** buttons submit reviews via `gh`.
5. **Checkout branch** runs `gh pr checkout` in your working directory so Claude
   edits the PR's actual branch. **+ shell** opens a plain shell tab;
   **+ claude** opens a bare interactive Claude Code session.

### Local codebases (no PR needed)

The **Local** tab in the sidebar reviews any git checkout on disk with the same
diff pane and Claude flow:

- Point the **repository directory** field at any local repo (persists across
  restarts); Claude and shell tabs follow it.
- Diff sources: **working tree vs HEAD**, **staged changes**, or **vs ref**
  (`main`, `v1.2..HEAD`, `HEAD~3`, …— a single ref diffs against the
  merge-base, i.e. "changes since main").
- Line selection → **Ask Claude** / **Open in Claude** works identically;
  Claude runs in that repo, so "clean up these comments" edits your actual
  files. PR-only actions (approve, comment, checkout) hide in local mode.

## Configuration (env vars)

| Variable | Default | Meaning |
| --- | --- | --- |
| `DIFFO_WORKDIR` | current directory | Where Claude/shell sessions run — point it at your checkout of the repo under review |
| `DIFFO_REPO` | — | Repo to preload (`owner/repo` or `host/owner/repo`) |
| `DIFFO_CLAUDE_ARGS` | — | Extra flags for every Claude launch, e.g. `--permission-mode acceptEdits` |
| `DIFFO_CLAUDE_BIN` / `DIFFO_GH_BIN` | `claude` / `gh` | Binary overrides |
| `DIFFO_SHELL` | `$SHELL` | Shell for plain terminal tabs |
| `DIFFO_PORT` | random | Fixed port for browser mode |
| `DIFFO_CLAUDE_NO_FLICKER` | `1` | Claude sessions run with `CLAUDE_CODE_NO_FLICKER=1` (alt-screen rendering — avoids TUI artifacts in embedded terminals); set `0` to opt out |

Example: review PRs of a repo you have checked out at `~/code/api`:

```sh
DIFFO_WORKDIR=~/code/api DIFFO_REPO=acme/api deno task dev
```

## How it works

```
Deno.serve (127.0.0.1) ──────────────────────────────────────────────┐
│  /            static UI                                            │
│  /api/*       gh CLI: pr list/view/diff, reviews, checkout         │
│  /pty/<id>    WebSocket ⇄ PTY byte bridge (ttyd-style)             │
│                                                                    │
│  server/pty.ts: openpty(3) + posix_spawn(2) via Deno FFI —         │
│  real controlling TTY (^C works), TIOCSWINSZ resize, no native     │
│  deps to download or compile                                       │
└────────────────────────────────────────────────────────────────────┘
        ▲ browser tab (deno task dev)  or  deno-desktop webview
        │
   web/main.ts: @pierre/diffs CodeView (virtualized diff, line
   selection) + ghostty-web Terminal (libghostty-vt WASM, canvas)
```

The same server and frontend run in both modes; `deno desktop` just wraps the
server in a native window (`Deno.BrowserWindow` is feature-detected in
`main.ts`). Claude Code requires a real PTY for its interactive TUI — that is
exactly what the terminal tab provides, so the session is fully interactive.

See [RESEARCH.md](RESEARCH.md) for the design research (diffs.com/Pierre,
libghostty landscape, gh/GHE specifics, Deno desktop trade-offs).

## Development

```sh
deno task check   # typecheck
deno task test    # unit + integration tests (PTY, server, WS round-trips)
deno task build   # rebuild web/dist (bundle + ghostty wasm)
```

`deno task dev:fixture` serves the app against a fake gh backend and a stub
`claude` for UI work without credentials (set `DIFFO_FIXTURE_REAL_CLAUDE=1` to
use the real one).

## Notes & limitations

- `deno desktop` is experimental upstream (Deno 2.9). Browser mode is the
  fallback that always works — same code, same features.
- GitHub Enterprise support rides entirely on `gh` multi-host auth: log in with
  `--hostname` once, then use `host/owner/repo` in the repo box.
- Review threads/comments display is not implemented yet (submission is);
  line-selection → comment covers the write path.
- Windows: not yet (PTY layer is POSIX; ConPTY would be the port).
