import { describe, expect, test } from "bun:test";
import { parsePatchFiles, patchForFile } from "./patch";

const patch = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new
diff --git a/old name.ts b/new name.ts
similarity index 100%
rename from old name.ts
rename to new name.ts
`;

describe("patch parsing", () => {
  test("extracts each target path", () => {
    expect(parsePatchFiles(patch).map((file) => file.path)).toEqual([
      "src/a.ts",
      "new name.ts",
    ]);
  });

  test("returns one complete file patch", () => {
    const selected = patchForFile(patch, "src/a.ts");
    expect(selected).toContain("+new");
    expect(selected).not.toContain("rename to");
  });

  test("decodes a quoted Git path", () => {
    const quoted =
      `diff --git "a/src/caf\\303\\251\\tfile.ts" "b/src/caf\\303\\251\\tfile.ts"
--- "a/src/caf\\303\\251\\tfile.ts"
+++ "b/src/caf\\303\\251\\tfile.ts"
@@ -1 +1 @@
-old
+new
`;
    expect(parsePatchFiles(quoted)[0]?.path).toBe("src/café\tfile.ts");
  });

  test("uses the old path for a deleted file", () => {
    const deleted = `diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
--- a/src/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-old
`;
    expect(parsePatchFiles(deleted)[0]?.path).toBe("src/old.ts");
  });

  test("uses the new path for a pure rename", () => {
    const renamed = `diff --git a/src/old.ts b/src/new.ts
similarity index 100%
rename from src/old.ts
rename to src/new.ts
`;
    expect(parsePatchFiles(renamed)[0]?.path).toBe("src/new.ts");
  });
});
