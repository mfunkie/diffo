import { describe, expect, test } from "bun:test";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveWorkdir } from "./runtime";

describe("runtime work directory", () => {
  test("accepts a directory and rejects a file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "diffo-runtime-"));
    const file = join(directory, "not-a-directory");
    await writeFile(file, "data");

    expect(await resolveWorkdir(directory)).toBe(await realpath(directory));
    await expect(resolveWorkdir(file)).rejects.toThrow("not a directory");
  });
});
