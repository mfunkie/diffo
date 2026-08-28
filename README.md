# diffo

Diffo is a native, GPU-accelerated pull-request and local-diff reviewer built
with [GPUIX](https://github.com/remorses/gpuix). React components render through
Zed's GPUI renderer. The app does not use Electron, a webview, or a local
server.

Bun owns the complete runtime. It runs the React client, GitHub and Git
commands, Claude Code sessions, and native pseudo-terminals in one process.

## Features

- GitHub.com and GitHub Enterprise pull requests through the authenticated `gh`
  CLI.
- Native, virtualized, syntax-highlighted diffs with word-level changes.
- Per-file navigation and native text selection.
- Pull-request approval, change requests, general comments, and line comments.
- Pull-request branch checkout.
- Local worktree, staged, and reference comparisons.
- Claude Code prompts with pull-request and selected-line context.
- Native terminal transcripts backed by Bun PTYs.
- Shell and Claude tabs with input, resize, navigation, and interrupt controls.
- A transparent macOS titlebar and a blurred native window background.

## Prerequisites

- [Bun](https://bun.sh) 1.3 or newer.
- The authenticated [GitHub CLI](https://cli.github.com).
- The authenticated [Claude Code CLI](https://code.claude.com).
- The GPUIX platform requirements for the selected operating system.

## Run the app

```sh
bun install
bun run dev
```

`bun run dev` uses GPUIX hot remounts. Use `bun run start` without hot reload.

## Test the app

```sh
bun run check
bun test
```

The optional GPU-backed component test needs a graphical macOS session:

```sh
DIFFO_GPU_TEST=1 bun test src/app.test.tsx
```

## Configuration

| Variable                  | Default           | Purpose                                    |
| ------------------------- | ----------------- | ------------------------------------------ |
| `DIFFO_WORKDIR`           | Current directory | Directory for Git, shells, and Claude Code |
| `DIFFO_REPO`              | None              | Initial `owner/repo` or `host/owner/repo`  |
| `DIFFO_CLAUDE_ARGS`       | None              | Additional arguments for Claude Code       |
| `DIFFO_CLAUDE_BIN`        | `claude`          | Claude Code executable                     |
| `DIFFO_CLAUDE_NO_FLICKER` | `1`               | Use the Claude Code alternate screen       |
| `DIFFO_GH_BIN`            | `gh`              | GitHub CLI executable                      |
| `DIFFO_SHELL`             | `$SHELL`          | Shell executable                           |

## Architecture

```text
React components
      │ GPUIX mutation protocol
      ▼
GPUI retained tree ──► Metal / DirectX / Vulkan
      │
      ├──► Bun.spawn ──► gh CLI / git / Claude Code
      │
      └──► Bun.Terminal ──► shell and Claude PTYs
```

The native client lives in `src/app.tsx`. `src/runtime.ts` owns the in-process
service composition. The modules in `src/services/` own direct commands, GitHub,
Git, prompts, and terminal sessions.

## Current GPUIX constraints

GPUIX 0.4 provides a native unified diff element. It does not provide a split
diff mode or line-range events. Diffo actions use one clicked line.

GPUIX does not provide a canvas element. Diffo renders terminal state as native
text from a headless terminal parser. The input row sends complete lines. The
control buttons send Tab, arrow, Escape, and interrupt sequences to the PTY.

Bun PTYs support macOS and Linux. Windows terminal sessions need Bun PTY support
or a separate ConPTY implementation.
