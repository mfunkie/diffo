import React from "react";
import { afterEach, describe, expect, test } from "bun:test";
import {
  createTestRoot,
  hasNativeTestRenderer,
  type TestRoot,
} from "@gpuix/react/testing";
import { App } from "./app";
import type { DiffoRuntime } from "./runtime";

let root: TestRoot | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
});

const runtime = {
  getConfig: async () => ({
    workdir: "/tmp/repo",
    defaultRepo: null,
    shell: "/bin/zsh",
    platform: "darwin",
  }),
  listSessions: async () => [],
} as unknown as DiffoRuntime;

describe.skipIf(!hasNativeTestRenderer || process.env.DIFFO_GPU_TEST !== "1")(
  "native app",
  () => {
    test("renders the primary GPUIX workflow", async () => {
      root = createTestRoot();
      root.render(<App runtime={runtime} />);
      await Bun.sleep(0);
      root.renderer.flush();

      const text = root.renderer.getAllText().join(" ");
      expect(text).toContain("diffo");
      expect(text).toContain("Pull requests");
      expect(text).toContain("No diff loaded");
      expect(text).toContain("No terminal session");
    });
  },
);
