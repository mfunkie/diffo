# diffo — Research: a PR reviewer built on Pierre diffs, gh, libghostty, and Claude Code

Research date: 2026-07-21. All findings verified against primary sources (repos, official
docs, local CLI installs) unless flagged inline. Sources are linked throughout.

## Executive summary

The app: a desktop PR reviewer that renders GitHub / GitHub Enterprise PR diffs in a
DiffsHub-quality diff pane, uses the `gh` CLI as its entire GitHub backend, and lets you
select text in the diff and launch Claude Code — inside an embedded Ghostty terminal
panel — with that selection as context ("clean up these comments").

Four load-bearing findings from the research:

1. **diffs.com is not a website you embed — it's a library you use.** diffs.com is the
   docs site for `@pierre/diffs`, Pierre's open-source (Apache-2.0) diff rendering
   library. The hosted viewer is diffshub.com, and it is a dead end for this app: it only
   proxies *public* github.com diff URLs (no GHE, no private repos, no auth), and its
   comments are localStorage-only. The right move is to render diffs ourselves with
   `@pierre/diffs`, feeding it raw patch text from `gh pr diff` — which works identically
   for github.com and GHE, public or private, and gives us a structured line-selection
   API instead of scraping a third-party page.

2. **libghostty in a web-tech shell is newly viable via ghostty-web.** libghostty has two
   layers: `libghostty-vt` (the official VT-parsing/terminal-state core; C/Zig;
   macOS/Linux/Windows/WASM; no renderer, no PTY) and the full embedding API (Metal
   rendering + PTY; Apple-only; used in production by cmux, muxy, etc., but officially
   unstable). **ghostty-web** (Coder) compiles libghostty-vt to WASM behind an
   xterm.js-compatible API — ordinary web content that runs in any webview. So the
   Ghostty requirement is satisfiable in a Deno/Electron stack: real Ghostty VT
   semantics in the page, PTY supplied by the native side.

3. **Deno desktop is now a real option — the user's preferred stack is viable.** Deno 2.9
   (June 2026) shipped an official experimental `deno desktop` command:
   `Deno.BrowserWindow` over WKWebView (macOS), UI served from your own `Deno.serve` on
   127.0.0.1, in-process `win.bind` RPC, and `.app`/`.dmg` packaging with codesigning.
   Combined with a WebSocket PTY bridge (the ttyd pattern) and `@sigma/pty-ffi`, the
   whole app fits in a single Deno process. Verdict: **viable with ~2–4 weeks of glue,
   on an experimental foundation** — with live macOS windowing bugs as the main risk,
   and the entire frontend portable to Electron unchanged if that risk burns.

4. **The Claude Code launch flow is directly supported.** `claude "prompt"` starts an
   interactive TUI session with the prompt pre-submitted — but it *requires a real PTY*
   (with non-TTY stdin it silently degrades to print mode). Spawning it as the PTY child
   with argv (no shell) eliminates escaping problems. Selection context goes into the
   prompt as file path + line range, letting Claude read and edit the real file in the
   checkout.

**Recommended architecture (Deno-first):**

```
┌─────────────────────────── deno desktop (single Deno process) ──────────────────────┐
│  Deno.BrowserWindow (WKWebView)                                                     │
│  ┌───────────────────────────────┬───────────────────────────────────────────────┐  │
│  │  Diff pane (our own page)     │  Terminal pane                                │  │
│  │  @pierre/diffs renders        │  ghostty-web (libghostty-vt WASM,             │  │
│  │  `gh pr diff` patch text;     │  xterm.js-compatible) on <canvas>             │  │
│  │  line-selection API →         │        ▲          │                           │  │
│  │  "Send to Claude" action      │        │ ws://127.0.0.1:<port>/pty/<id>       │  │
│  └───────────────┬───────────────┴────────┼──────────────────────────────────────┘  │
│                  │ win.bind RPC           ▼ binary frames                            │
│  Deno backend:  Deno.serve (static UI + WebSocket upgrade)                          │
│                 @sigma/pty-ffi  → spawns  claude "<instruction + context>"          │
│                 Deno.Command    → gh pr list/view/diff, gh api (reviews)            │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

The rest of this document is the evidence.

---

## 1. The diff pane: `@pierre/diffs` (what "diffs.com" actually is)

### 1.1 Corrected landscape

- **diffs.com** ("Diffs, from Pierre") is the docs/marketing site for
  [`@pierre/diffs`](https://www.npmjs.com/package/@pierre/diffs) — an open-source diff and
  file rendering library built on Shiki, with vanilla-JS and React components, Shadow
  DOM + CSS Grid rendering, virtualization, worker-pool syntax highlighting, an
  annotation framework, and a line-selection API. Apache-2.0, v1.2.12 (June 2026).
  Source: [`pierrecomputer/pierre`](https://github.com/pierrecomputer/pierre) monorepo
  (~5.5k stars). Maker: The Pierre Computer Company (Jacob Thornton / Ian Ownbey,
  YC-backed). Docs even publish `https://diffs.com/llms.txt`.
- **diffshub.com** ("DiffsHub, from Pierre") is the hosted reference viewer built on the
  library. URL scheme: replace `github.com` with `diffshub.com` in any public diff URL
  (`/owner/repo/pull/N`, `/commit/sha`, `/compare/a...b`, `.diff`/`.patch` suffixes).
  Server-side it just streams `https://github.com/{path}.diff` unauthenticated
  (verified in `apps/diffshub/app/api/diff/route.ts`).

### 1.2 Why we don't embed diffshub.com

Verified from source (grep of `apps/diffshub`):

- **No GitHub Enterprise**: the fetch proxy allowlists exactly `github.com`,
  `patch-diff.githubusercontent.com`, and `tangled.org`. GHE hosts are rejected.
- **No auth at all** → no private repos. No OAuth, no tokens anywhere in the app.
- **No pasted/uploaded diffs**: input is URL-only.
- **Comments are local-only** (localStorage; no GitHub write-back, no approvals).
- No embed mode or public API; the `/api/diff` proxy sets no CORS headers. (Source
  shows no `X-Frame-Options`/CSP either, but live headers were not verifiable from
  this environment — moot, since we're not embedding it.)

### 1.3 Why the library is the right fit

- `parsePatchFiles(data: string)` parses multi-file/multi-commit **raw patch text**
  (`packages/diffs/src/utils/parsePatchFiles.ts`) — exactly what `gh pr diff` emits, for
  any host `gh` is authenticated against.
- Same rendering pipeline as DiffsHub: virtualized `CodeView` (handles 100MB+ diffs),
  split/unified toggle, Shiki worker-thread highlighting, file tree via `@pierre/trees`,
  theming.
- **Line-selection API** (click line number, click-drag ranges) plus an **annotation
  framework** for injecting arbitrary UI per line — this is what makes "select lines →
  Send to Claude" a structured event instead of `window.getSelection()` scraping.
  (Note: the library renders into Shadow DOM, where raw `getSelection()` is
  inconsistent across engines — another reason to prefer the structured API for line
  selections, keeping text-level `getSelection()` only as a secondary path. Flagged:
  Shadow-DOM selection behavior must be prototyped.)
- Prior art for "review local/CLI-fetched diffs with @pierre/diffs":
  [Codiff](https://news.ycombinator.com/item?id=48166275) (`codiff pr <n>` with
  comment/approve/request-changes), [opencode-diffs](https://github.com/oorestisime/opencode-diffs),
  [yadiff](https://github.com/baggiiiie/yadiff), [difit](https://dev.to/unhappychoice/difit-preview-github-like-diffs-locally-before-you-push-37gc).
- Fallback renderers if needed: `diff2html`, `react-diff-view`, `@git-diff-view/react`,
  Monaco diff editor.

---

## 2. The terminal pane: libghostty / ghostty-web

### 2.1 libghostty status (as of Ghostty 1.3.x, March 2026)

- Two layers, neither with a tagged version yet:
  - **`libghostty-vt`** — the officially promoted artifact
    ([announcement](https://mitchellh.com/writing/libghostty-is-coming), Sept 2025):
    zero-dependency C/Zig library for VT parsing, terminal state, render-state
    extraction, key/mouse encoding, formatters. macOS/Linux/Windows/**WASM**.
    "Functionality is extremely stable… but the API signatures are still in flux"
    (ghostty README). **No renderer, no PTY** — the embedder supplies both.
    C API docs: https://libghostty.tip.ghostty.org/. Official minimal example:
    [ghostling](https://github.com/ghostty-org/ghostling).
  - **Full embedding API** (`include/ghostty.h`) — `ghostty_app_new` /
    `ghostty_surface_new`, Metal rendering into an `NSView`, PTY spawning. Apple-only
    (surface platform union supports only macOS `nsview` / iOS `uiview`). Header says:
    "This isn't meant to be a general purpose embedding API (yet)… the only consumer is
    the macOS app." In practice a whole genre of macOS apps embeds it anyway — cmux
    (~25k stars), muxy, supacode, and dozens more
    ([awesome-libghostty](https://github.com/Uzaaft/awesome-libghostty)) — by pinning a
    ghostty commit and using prebuilt Swift packages
    ([libghostty-spm](https://github.com/Lakr233/libghostty-spm),
    [Termini](https://github.com/arach/Termini)).
- Ghostty 1.3.0 release notes: libghostty extracted as a standalone Zig module + WIP
  C API; release cycles for GUI vs libghostty formally separated; "dozens of projects
  both free and commercial are already using libghostty"; first tagged release "soon".

### 2.2 ghostty-web: libghostty in any webview

[`ghostty-web`](https://github.com/coder/ghostty-web) (Coder) is libghostty-vt compiled
to WASM with an **xterm.js-compatible API** ("change your import from `@xterm/xterm` to
`ghostty-web`"): canvas renderer, ~400 KB, no runtime deps, real Ghostty VT semantics
(grapheme clustering, sequences xterm.js lacks). Wiring is identical to xterm.js:
`term.onData(bytes → pty)`, `pty data → term.write()`.

Proven inside Electron-family shells:
[obsidian-ghostty-terminal](https://github.com/lavs9/obsidian-ghostty-terminal),
[vscode-bootty](https://github.com/0xBigBoss/vscode-bootty), jupyterlab-ghostty-terminal.
Even xterm.js has an open issue
["Explore adopting libghostty"](https://github.com/xtermjs/xterm.js/issues/5686).
N-API native bindings also exist
([libghostty-vt-node](https://github.com/coder/libghostty-vt-node)).

Honest framing: this is Ghostty's VT *engine* with canvas-grade rendering — not the
native Metal renderer/font stack. For true native surfaces the only real path is a
Swift app (§5.3) or the preview-quality
[electron-libghostty](https://github.com/philipp-spiess/electron-libghostty) native
overlay addon (macOS-only, v0.0.0, z-order/scroll-sync caveats).

### 2.3 Spawning a command in the terminal

- In the web stack, *we* own the PTY (§4.3) and simply spawn
  `claude "<prompt>"` as the PTY child — the cleanest pattern (argv, no shell, no
  escaping; watch child exit for completion). To keep the pane alive afterwards, wrap:
  `zsh -c 'claude "<prompt>"; exec zsh'`.
- For reference, the native embedding API supports this directly in
  `ghostty_surface_config_s`: `working_directory`, `command` (auto `/bin/sh -c` when
  args present; `direct:` prefix to exec without a shell), `env_vars`,
  `initial_input` (bytes typed after start), `wait_after_command`.
- Alternative "type into a live shell" pattern (write `claude '…'\n` to the PTY master)
  is racy — the shell must be at a prompt; VS Code's `terminal.sendText` works this way
  and modern VS Code upgraded to shell-integration (OSC 133) command tracking for
  completion signals.

---

## 3. The GitHub backend: `gh` CLI (github.com + GHE)

Verified against gh 2.45.0 locally + current manual. Full details worth keeping:

### 3.1 Multi-host auth and per-command targeting

- `gh auth login --hostname ghe.corp.example` — credentials stored per hostname in
  `~/.config/gh/hosts.yml`; multiple simultaneous host logins are first-class.
- **Per-command host targeting, in order of preference:**
  1. Host-qualified repo: every `pr` subcommand takes `-R [HOST/]OWNER/REPO` —
     `gh pr diff 123 -R ghe.corp.example/org/repo`. Stored per-host creds are picked
     automatically. Cleanest for a wrapper app.
  2. Env per spawn: `GH_HOST=ghe.corp.example` (+ `GH_ENTERPRISE_TOKEN` for
     non-interactive), applies cleanly when running outside a git checkout.
  3. `gh api --hostname ghe.corp.example …`.
- Wrapper-app hygiene: set `GH_PROMPT_DISABLED=1`, `GH_PAGER=cat`, `NO_COLOR=1`,
  `GH_NO_UPDATE_NOTIFIER=1` in the child env; resolve the `gh` binary path explicitly
  (GUI apps don't inherit login-shell PATH) and pass `HOME` so it finds `hosts.yml`.
  `gh auth token --hostname <host>` exposes the raw token if we ever do direct HTTP.

### 3.2 Reading PR data

- `gh pr list/view --json` (GraphQL-backed). Useful fields: `files`, `reviews`,
  `latestReviews`, `reviewDecision`, `reviewRequests`, `statusCheckRollup`, `comments`,
  `commits`, `headRefOid`, `mergeable`, `mergeStateStatus`. `--jq` built in.
  `gh pr list -L <n>` is the pagination knob (default 30).
- **`gh pr diff <n> [-R host/owner/repo]`** → raw unified diff on stdout (the
  `application/vnd.github.diff` media type); `--patch` for patch format;
  `--name-only` for the file list. This is the direct feed into `parsePatchFiles`.
- `gh api --paginate` for exhaustive lists:
  `repos/{owner}/{repo}/pulls/N/comments|reviews|files`,
  `repos/{owner}/{repo}/issues/N/comments`, `commits/$SHA/check-runs`.
  Caveat: `--paginate` concatenates pages (separate JSON docs); use `--slurp` (newer gh)
  or `--jq '.[]'` to flatten. `pulls/N/files` caps at 3,000 files; huge diffs can 406
  on the diff media type (flagged: from GitHub REST docs/memory, not re-verified).
- **Review threads + `isResolved` are GraphQL-only** (REST doesn't expose threads):
  `gh api graphql` with `pullRequest.reviewThreads` (+ `resolveReviewThread` /
  `unresolveReviewThread` mutations).

### 3.3 Writing reviews

- Simple verdicts: `gh pr review 123 --approve | --request-changes | --comment -b "…"`.
  **No line-level comments via `gh pr review`** — use the REST endpoint:
- `POST repos/{owner}/{repo}/pulls/{n}/reviews` via
  `gh api --method POST … --input review.json` where the JSON carries `commit_id`
  (PR head SHA), `body`, `event` (`APPROVE` | `REQUEST_CHANGES` | `COMMENT`; blank =
  PENDING draft), and `comments[]` of `{path, line, side, body}` with optional
  `start_line`/`start_side` for multi-line. `side: RIGHT` = new version, `LEFT` = old.
  (The old `position` param is deprecated.) Thread replies:
  `POST …/pulls/N/comments/{id}/replies`.
- This maps 1:1 onto @pierre/diffs annotations: our line selections carry
  `{path, start_line, line, side}` — the exact shape the review API wants.

### 3.4 GHE caveats

- gh auto-prefixes GHES paths (`/api/v3`, `/api/graphql`) — same endpoint strings as
  dotcom. API calendar versioning (`X-GitHub-Api-Version`) exists on GHES 3.9+; the
  `line`/`side` review params are old enough (2019) for any supported GHES. GHES trails
  dotcom by months–years — consult versioned docs per endpoint; gh officially supports
  GHES versions GitHub still supports.

---

## 4. Launching Claude Code with context

Verified against Claude Code v2.1.216 empirically + [CLI reference](https://code.claude.com/docs/en/cli-reference),
[headless docs](https://code.claude.com/docs/en/headless), [terminal-config](https://code.claude.com/docs/en/terminal-config).

### 4.1 Invocation modes

- `claude "clean up these comments"` → **interactive TUI with the prompt pre-submitted
  as the first turn**. This is the mode for the terminal pane.
- `claude -p "…"` → headless: run the agentic loop, print, exit. Piped stdin becomes
  context (`git diff | claude -p "review this"`); 10 MB stdin cap.
- **PTY is mandatory for the TUI**: empirically, with non-TTY stdin `claude` silently
  switches to print-mode semantics. Our embedded terminal provides the PTY, so this
  Just Works — and it's why "spawn claude as the PTY child" is the design, not
  "pipe into claude".
- Officially "works in any terminal without configuration"; empirically launches its
  full TUI even under `TERM=dumb` — set `TERM=xterm-256color` for correct rendering.
  `/tui fullscreen` (or `CLAUDE_CODE_NO_FLICKER=1`) is the best mode for an embedded
  pane. Desktop notifications: set `preferredNotifChannel: terminal_bell` and listen
  for BEL in the PTY stream, or use a Notification hook to call back into the app.

### 4.2 Context injection for "select text → clean up these comments"

Interactive mode can't take stdin context (see above), so context goes in the prompt,
anchored to the real file so Claude edits the actual checkout:

```
claude "In src/api/handlers.py lines 120-145 (selected in my review pane), clean up these comments."
```

- Spawn with an **argv array, no shell** (`Deno.Command`/pty-ffi arg list) — zero
  escaping concerns for arbitrary selected text.
- cwd = the PR's local checkout (worktree). cwd determines trust, CLAUDE.md discovery,
  and session scoping. `--add-dir` for extra roots.
- Useful flags: `--permission-mode acceptEdits` (auto-approve file edits),
  `--append-system-prompt "You are reviewing PR #123: <title>…"` for standing review
  context, `--from-pr <number|url>` (resume a session linked to a PR — directly
  relevant), `-c` / `--resume <id>` for a persistent per-PR conversation (session
  lookup is scoped to cwd — keep it constant; capture ids via
  `--output-format json | jq .session_id` in any headless calls).
- Long selections: prompt argv is fine (no shell → no quoting; ARG_MAX ~1 MB on macOS),
  but for very large context write a scratch file and reference its path.
- Don't use `--bare` (it disables OAuth auth — we ride on the user's `claude` login).

### 4.3 PTY supply in Deno

Best-first (from the Deno deep-dive):

1. **[`@sigma/pty-ffi`](https://jsr.io/@sigma/pty-ffi)** — Deno FFI over the Rust
   `portable-pty` crate. `write()`, raw `readBytes()` explicitly for high throughput,
   and a `noinit` module designed for `deno compile --include` dylib bundling.
   (Flagged: confirm macOS arm64 prebuilt dylib + resize/kill coverage; worst case
   `cargo build` it — portable-pty fully supports macOS.)
2. Tiny helper shim, zero FFI: `/usr/bin/script -q /dev/null claude "…"` (BSD script
   allocates the PTY; no resize propagation), or a ~50-line Zig/Rust stdio shim —
   the Obsidian Ghostty plugin ships a Python `pty`-module proxy for exactly this.
3. Raw `Deno.dlopen` of `openpty` + `posix_spawn` — feasible but you're reimplementing
   portable-pty (`forkpty` directly is a fork-in-threads hazard in the Deno runtime).

**Terminal byte bridge: WebSocket, not bindings.** `deno desktop` already serves the UI
from our own `Deno.serve` on 127.0.0.1 — adding a `Deno.upgradeWebSocket` route
(`/pty/<id>`, binary frames both ways) is ~30 lines and is exactly the proven
ttyd/gotty architecture. Keep `win.bind` RPC for low-frequency calls (open PR, spawn
Claude, gh operations). (Flagged: issue #35576 mentions a websockets-vs-desktop-serving
interaction — prototype this on day one.)

---

## 5. Stack decision

### 5.1 Deno desktop (preferred; chosen)

Deno 2.9 (June 2026) shipped the experimental first-party **`deno desktop`** command
([blog](https://deno.com/blog/v2.9), [docs](https://docs.deno.com/runtime/desktop/) —
verified from the denoland/docs source repo):

- `Deno.BrowserWindow`: WKWebView backend on macOS by default (or CEF ~150 MB for
  Chromium parity); `navigate()`, `executeJs()`, window events, multi-window.
- UI served by our own `Deno.serve` handler on a free 127.0.0.1 port; fetch, cookies,
  **websockets** documented to behave as in `deno run`.
- `win.bind(name, handler)` — Promise-returning in-process RPC (JSON, `Uint8Array`
  supported; "no cross-process round-trip").
- Packaging: `desktop` block in deno.json → `.app`/`.dmg`, bundle identifier, icons,
  `macos.codesignIdentity` (Hardened Runtime); notarization is a manual
  `notarytool submit` + staple; cross-compiles all desktop targets; auto-update via
  `release.baseUrl`.

**Known risks (all tracked upstream, denoland/deno):**

| Risk | Detail |
|---|---|
| Experimental shell, live macOS crashers | #36119 programmatic `close()` SEGV; #35981 subwindow close kills app; #35635 frameless drag broken; Cmd+Q oddities. Betting on Deno's fix velocity. |
| No init scripts / injections wiped on navigate (#36154) | Moot for us — the diff pane is our own page, listeners ship in the page source. This is what makes "embed an external site" fragile and our library approach robust. |
| WS + desktop serving (#35576) | Scope unverified — prototype first. |
| FFI dylib inside signed `.app` | Bundling/nested-signing glue unproven; expect codesign fiddling. |
| No native clipboard/secure-storage APIs yet | Token storage → not needed; we ride on `gh`'s own auth store. |
| Nobody has shipped a production Deno-desktop app yet (feature is weeks old) | We'd be early adopters filing upstream issues. |

**Verdict: viable with ~2–4 weeks of glue on an experimental foundation.** Nothing
architectural blocks the core loop; the risk is shell polish, not the diff or terminal
panes.

### 5.2 Electron (the hedge — frontend ports unchanged)

Electron eliminates the shell-maturity, WS, packaging-glue, and early-adopter risks
outright (mature windowing, node-pty, electron-builder notarization) at the cost of
~100 MB Chromium and abandoning single-runtime Deno. Crucially, **the entire renderer
layer (@pierre/diffs pane + ghostty-web pane + WS protocol) is identical in both
stacks** — so building UI-first against `deno desktop` keeps Electron as a cheap escape
hatch, not a rewrite. Electron also uniquely offers the
[electron-libghostty](https://github.com/philipp-spiess/electron-libghostty) native
Metal-surface overlay (preview-quality) if canvas fidelity ever disappoints.

Superseded/rejected Deno shells: webview_deno (thin wrapper, "expect breaking
changes"), Astrodon (unmaintained), Gluon (dormant), Tauri-with-Deno-sidecar (two
toolchains + process boundary for no gain).

### 5.3 Swift native (the fidelity ceiling, not chosen)

For the record: a Swift/AppKit app is the only stack with *true* native Ghostty (Metal
renderer via GhosttyKit XCFramework / libghostty-spm / Termini — the cmux/muxy pattern)
plus the best WKWebView control (`willOpenMenu` context menus, data-store/OAuth
delegates) and the only real path to system-wide selection capture (AX APIs + TCC
Accessibility; incompatible with sandboxing/MAS, needs direct notarized distribution).
Costs: macOS-only, Swift codebase, unstable embedding API pinned to a ghostty commit.
Revisit if the app ever needs native-app polish beyond what a webview shell delivers.
Simplest native fallback terminal: SwiftTerm (`LocalProcessTerminalView` — stable API,
CPU rendering).

### 5.4 Selection capture in the chosen stack

Because the diff pane is our own page:

- **Primary: structured line selection** from @pierre/diffs (line-number click/drag) —
  carries `{path, start_line, line, side}`; drives both "Send to Claude" and native
  GitHub review comments.
- **Secondary: free text selection** via a `selectionchange` listener shipped in the
  page (Shadow-DOM caveat: verify, or scope selection to per-hunk text extraction),
  surfaced through a floating "Ask Claude" affordance; `contextmenuclick` +
  `Deno.Menu` for right-click (flagged: augmenting the *default* WKWebView context
  menu from Deno is untested).
- Both paths call `bindings.sendToClaude({instruction, path, startLine, endLine, text})`
  → backend composes the prompt (§4.2) → opens/reuses a PTY tab running `claude`.
- Global (outside-app) selection capture is effectively Swift-only (AX + TCC); out of
  scope for the Deno stack.

---

## 6. Proposed build plan

**Phase 0 — de-risk spikes (days):**
1. `deno desktop` hello-world: window + `Deno.serve` page + `win.bind` round-trip +
   **WebSocket echo** (retires #35576 risk immediately).
2. PTY spike: `@sigma/pty-ffi` on macOS arm64 spawning `zsh` and `claude "hi"`,
   bridged over WS to ghostty-web. Fallback: `script(1)` shim.
3. @pierre/diffs spike: render `gh pr diff` output via `parsePatchFiles`, capture a
   line-range selection event.

**Phase 1 — read-only reviewer:** PR list/detail via `gh pr list/view --json`
(host-qualified `-R` for GHE), diff pane with file tree, CI status
(`statusCheckRollup`), existing review threads via GraphQL `reviewThreads`.

**Phase 2 — Claude integration:** selection → prompt composition → PTY tab running
`claude` in the PR's worktree (`git worktree` per PR for parallel sessions);
per-PR session persistence (`--from-pr` / `--resume`, constant cwd);
`--append-system-prompt` carrying PR metadata.

**Phase 3 — review write-back:** annotations UI on @pierre/diffs → pending review
(blank `event`) → submit APPROVE/REQUEST_CHANGES/COMMENT via
`gh api …/pulls/N/reviews --input review.json`; thread replies + resolve mutations.

**Phase 4 — polish/hedge checkpoint:** packaging (`.app`, codesign, notarize, FFI
dylib bundling), auto-update; formally re-evaluate Deno shell bugs vs the Electron
port option.

## 7. Open questions / flagged unverified items

- `deno desktop` WS-vs-serving issue #35576 scope; FFI dylib bundling + nested-code
  signing in the `.app`; augmenting the default context menu from Deno.
- `@sigma/pty-ffi` macOS arm64 prebuilts and resize/kill API coverage.
- Shadow-DOM text selection behavior inside @pierre/diffs (structured line-selection
  API sidesteps this for the primary flow).
- gh: exact versions introducing `gh api --slurp` and `gh pr checks --json`; GraphQL
  nested-collection caps in `pr view --json` (use `gh api --paginate` for exhaustive
  data regardless).
- libghostty remains untagged/unstable upstream; ghostty-web pins its own build —
  track [ghostty releases](https://github.com/ghostty-org/ghostty) for the first
  tagged libghostty release.
