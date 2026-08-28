import { describe, expect, test } from "bun:test";

import type { CommandOptions, CommandRunner } from "./command";
import {
  GhError,
  listPrsArgs,
  makeGhClient,
  makeGhRunner,
  parseRepoRef,
  prDiffArgs,
  repoFlagValue,
  reviewApiArgs,
} from "./github";

describe("GitHub repository references", () => {
  test("accepts GitHub and GitHub Enterprise references", () => {
    expect(parseRepoRef("acme/api")).toEqual({
      host: null,
      owner: "acme",
      repo: "api",
    });
    expect(parseRepoRef("ghe.corp.example/acme/api")).toEqual({
      host: "ghe.corp.example",
      owner: "acme",
      repo: "api",
    });
    expect(parseRepoRef("https://github.com/acme/api/pull/12")).toEqual({
      host: null,
      owner: "acme",
      repo: "api",
    });
    expect(() => parseRepoRef("nonsense")).toThrow("Cannot parse repo ref");
  });

  test("uses a host-qualified repository argument", () => {
    const ref = parseRepoRef("ghe.corp.example/acme/api");
    expect(repoFlagValue(ref)).toBe("ghe.corp.example/acme/api");
    expect(listPrsArgs(ref).slice(0, 4)).toEqual([
      "pr",
      "list",
      "-R",
      "ghe.corp.example/acme/api",
    ]);
    expect(prDiffArgs(ref, 7).slice(0, 5)).toEqual([
      "pr",
      "diff",
      "7",
      "-R",
      "ghe.corp.example/acme/api",
    ]);
  });
});

describe("GitHub reviews", () => {
  test("makes an Enterprise API request and preserves line ranges", () => {
    const ref = parseRepoRef("ghe.corp.example/acme/api");
    const { args, input } = reviewApiArgs(ref, 12, "abc123", {
      event: "REQUEST_CHANGES",
      body: "two nits",
      comments: [
        {
          path: "src/a.ts",
          line: 14,
          side: "RIGHT",
          start_line: 10,
          body: "extract this",
        },
        { path: "src/b.ts", line: 3, side: "LEFT", body: "why removed?" },
      ],
    });

    expect(args).toContain("--hostname");
    expect(args[args.indexOf("--hostname") + 1]).toBe("ghe.corp.example");
    expect(args).toContain("repos/acme/api/pulls/12/reviews");
    expect(JSON.parse(input)).toMatchObject({
      commit_id: "abc123",
      event: "REQUEST_CHANGES",
      comments: [
        {
          path: "src/a.ts",
          line: 14,
          side: "RIGHT",
          body: "extract this",
          start_line: 10,
          start_side: "RIGHT",
        },
        { path: "src/b.ts", line: 3, side: "LEFT", body: "why removed?" },
      ],
    });
    expect(JSON.parse(input).comments[1]).not.toHaveProperty("start_line");
  });

  test("omits the comments field when the review has no comments", () => {
    const { input } = reviewApiArgs(parseRepoRef("acme/api"), 1, "sha", {
      event: "APPROVE",
      body: "",
      comments: [],
    });
    expect(JSON.parse(input)).not.toHaveProperty("comments");
  });
});

describe("GitHub client", () => {
  test("uses the head SHA before it sends a review", async () => {
    const calls: Array<
      { args: string[]; options?: { stdin?: string; cwd?: string } }
    > = [];
    const runner = {
      async run(args: string[], options?: { stdin?: string; cwd?: string }) {
        calls.push({ args, options });
        if (args[0] === "pr" && args[1] === "view") {
          return {
            stdout: JSON.stringify({ headRefOid: "head-sha" }),
            stderr: "",
            code: 0,
          };
        }
        return { stdout: JSON.stringify({ id: 42 }), stderr: "", code: 0 };
      },
    };
    const client = makeGhClient(runner);

    await expect(client.submitReview(parseRepoRef("ghe.example/acme/api"), 8, {
      event: "COMMENT",
      body: "Looks good.",
      comments: [],
    })).resolves.toEqual({ id: 42 });

    expect(calls).toHaveLength(2);
    expect(calls[1].args).toContain("--hostname");
    expect(JSON.parse(calls[1].options?.stdin ?? "{}")).toMatchObject({
      commit_id: "head-sha",
      event: "COMMENT",
    });
  });

  test("returns auth output even when gh returns an error", async () => {
    const client = makeGhClient({
      async run() {
        return { stdout: "github.com\n", stderr: "not logged in\n", code: 1 };
      },
    });
    await expect(client.authStatus()).resolves.toBe(
      "github.com\nnot logged in",
    );
  });

  test("maps gh errors to GhError", async () => {
    const client = makeGhClient({
      async run() {
        return { stdout: "", stderr: "bad credentials", code: 1 };
      },
    });
    await expect(client.listPrs(parseRepoRef("acme/api"))).rejects
      .toBeInstanceOf(GhError);
  });

  test("passes command arguments and gh environment without a shell", async () => {
    let call: {
      command: string;
      args: readonly string[];
      options?: CommandOptions;
    } | undefined;
    const commands: CommandRunner = {
      async run(command, args, options) {
        call = { command, args, options };
        return { stdout: "", stderr: "", code: 0 };
      },
    };
    const runner = makeGhRunner("custom-gh", commands);
    await runner.run(["pr", "list", "-R", "acme/api"], { cwd: "/tmp/repo" });

    expect(call).toEqual({
      command: "custom-gh",
      args: ["pr", "list", "-R", "acme/api"],
      options: {
        cwd: "/tmp/repo",
        stdin: undefined,
        env: expect.objectContaining({
          GH_PROMPT_DISABLED: "1",
          GH_PAGER: "cat",
        }),
      },
    });
  });
});
