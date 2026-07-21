import { assertEquals, assertThrows } from "./asserts.ts";
import { listPrsArgs, parseRepoRef, prDiffArgs, repoFlagValue, reviewApiArgs } from "../server/gh.ts";

Deno.test("parseRepoRef: owner/repo", () => {
  assertEquals(parseRepoRef("acme/api"), { host: null, owner: "acme", repo: "api" });
});

Deno.test("parseRepoRef: GHE host/owner/repo", () => {
  assertEquals(parseRepoRef("ghe.corp.example/acme/api"), { host: "ghe.corp.example", owner: "acme", repo: "api" });
});

Deno.test("parseRepoRef: github.com URL normalizes to hostless", () => {
  assertEquals(parseRepoRef("https://github.com/acme/api/pull/12"), { host: null, owner: "acme", repo: "api" });
});

Deno.test("parseRepoRef: rejects garbage", () => {
  assertThrows(() => parseRepoRef("nonsense"));
});

Deno.test("gh args target the right host via -R", () => {
  const ref = parseRepoRef("ghe.corp.example/acme/api");
  assertEquals(repoFlagValue(ref), "ghe.corp.example/acme/api");
  const args = listPrsArgs(ref);
  assertEquals(args.slice(0, 4), ["pr", "list", "-R", "ghe.corp.example/acme/api"]);
  assertEquals(prDiffArgs(ref, 7).slice(0, 5), ["pr", "diff", "7", "-R", "ghe.corp.example/acme/api"]);
});

Deno.test("reviewApiArgs: REST payload with line comments, GHE hostname flag", () => {
  const ref = parseRepoRef("ghe.corp.example/acme/api");
  const { args, input } = reviewApiArgs(ref, 12, "abc123", {
    event: "REQUEST_CHANGES",
    body: "two nits",
    comments: [
      { path: "src/a.ts", line: 14, side: "RIGHT", start_line: 10, body: "extract this" },
      { path: "src/b.ts", line: 3, side: "LEFT", body: "why removed?" },
    ],
  });
  assertEquals(args.includes("--hostname"), true);
  assertEquals(args[args.indexOf("--hostname") + 1], "ghe.corp.example");
  assertEquals(args.includes("repos/acme/api/pulls/12/reviews"), true);
  const payload = JSON.parse(input);
  assertEquals(payload.commit_id, "abc123");
  assertEquals(payload.event, "REQUEST_CHANGES");
  assertEquals(payload.comments.length, 2);
  assertEquals(payload.comments[0], {
    path: "src/a.ts",
    line: 14,
    side: "RIGHT",
    body: "extract this",
    start_line: 10,
    start_side: "RIGHT",
  });
  // single-line comment must not carry start_line
  assertEquals("start_line" in payload.comments[1], false);
});

Deno.test("reviewApiArgs: no comments key when empty", () => {
  const { input } = reviewApiArgs(parseRepoRef("a/b"), 1, "sha", { event: "APPROVE", body: "", comments: [] });
  assertEquals("comments" in JSON.parse(input), false);
});
