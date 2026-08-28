export interface AppConfig {
  workdir: string;
  defaultRepo: string | null;
  shell: string;
  platform: NodeJS.Platform;
  ghBin: string;
  claudeBin: string;
  claudeArgs: string[];
  claudeNoFlicker: boolean;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
): AppConfig {
  return {
    workdir: env.DIFFO_WORKDIR ?? cwd,
    defaultRepo: env.DIFFO_REPO ?? null,
    shell: env.DIFFO_SHELL ?? env.SHELL ??
      (process.platform === "win32" ? "powershell" : "/bin/zsh"),
    platform: process.platform,
    ghBin: env.DIFFO_GH_BIN ?? "gh",
    claudeBin: env.DIFFO_CLAUDE_BIN ?? "claude",
    claudeArgs: (env.DIFFO_CLAUDE_ARGS ?? "").split(/\s+/).filter(Boolean),
    claudeNoFlicker: env.DIFFO_CLAUDE_NO_FLICKER !== "0",
  };
}
