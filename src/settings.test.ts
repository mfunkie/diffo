import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSettings, saveSettings } from "./settings";

describe("settings", () => {
  test("saves and loads the repository directory", async () => {
    const directory = await mkdtemp(join(tmpdir(), "diffo-settings-"));
    const path = join(directory, "nested", "settings.json");
    await saveSettings({ workdir: "/code/example" }, path);
    expect(await loadSettings(path)).toEqual({ workdir: "/code/example" });
  });
});
