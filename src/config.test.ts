import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config";

describe("configuration", () => {
  test("loads Bun runtime environment values", () => {
    const config = loadConfig({
      DIFFO_WORKDIR: "/code/app",
      DIFFO_REPO: "host/team/repo",
      DIFFO_GH_BIN: "custom-gh",
      DIFFO_CLAUDE_ARGS: "--model sonnet",
      DIFFO_CLAUDE_NO_FLICKER: "0",
      SHELL: "/bin/bash",
    });
    expect(config.workdir).toBe("/code/app");
    expect(config.defaultRepo).toBe("host/team/repo");
    expect(config.ghBin).toBe("custom-gh");
    expect(config.claudeArgs).toEqual(["--model", "sonnet"]);
    expect(config.claudeNoFlicker).toBe(false);
    expect(config.shell).toBe("/bin/bash");
  });
});
