// Runtime configuration, resolved once at startup from environment variables.

export interface DiffoConfig {
  /** Directory Claude Code sessions run in (the local checkout of the repo
   * under review). Defaults to the process working directory. */
  workdir: string;
  /** Default repo to load in the UI, as "owner/repo" or "host/owner/repo". */
  defaultRepo: string | null;
  /** gh binary (name resolved via PATH, or absolute path). */
  ghBin: string;
  /** claude binary (name resolved via PATH, or absolute path). */
  claudeBin: string;
  /** Extra args appended to every claude invocation, split on whitespace.
   * e.g. DIFFO_CLAUDE_ARGS="--permission-mode acceptEdits" */
  claudeArgs: string[];
  /** Shell used for plain terminal tabs. */
  shell: string;
  /** Force Claude Code's alt-screen rendering (CLAUDE_CODE_NO_FLICKER=1),
   * which avoids incremental-render artifacts in embedded terminals.
   * On by default; set DIFFO_CLAUDE_NO_FLICKER=0 to opt out. */
  claudeNoFlicker: boolean;
}

export function loadConfig(env: (k: string) => string | undefined = Deno.env.get.bind(Deno.env)): DiffoConfig {
  return {
    workdir: env("DIFFO_WORKDIR") ?? Deno.cwd(),
    defaultRepo: env("DIFFO_REPO") ?? null,
    ghBin: env("DIFFO_GH_BIN") ?? "gh",
    claudeBin: env("DIFFO_CLAUDE_BIN") ?? "claude",
    claudeArgs: (env("DIFFO_CLAUDE_ARGS") ?? "").split(/\s+/).filter(Boolean),
    shell: env("DIFFO_SHELL") ?? env("SHELL") ?? (Deno.build.os === "windows" ? "powershell" : "/bin/zsh"),
    claudeNoFlicker: env("DIFFO_CLAUDE_NO_FLICKER") !== "0",
  };
}
