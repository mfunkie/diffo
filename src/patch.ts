export interface PatchFile {
  path: string;
  patch: string;
}

export function parsePatchFiles(patch: string): PatchFile[] {
  if (!patch.trim()) return [];
  const starts: number[] = [];
  const pattern = /^diff --git /gm;
  for (let match = pattern.exec(patch); match; match = pattern.exec(patch)) {
    starts.push(match.index);
  }
  if (starts.length === 0) return [];

  return starts.map((start, index) => {
    const section = patch.slice(start, starts[index + 1] ?? patch.length)
      .trimEnd();
    const firstLine = section.slice(0, section.indexOf("\n"));
    const pathMatch = firstLine.match(/^diff --git a\/(.+) b\/(.+)$/);
    const added = section.match(/^\+\+\+ (.+)$/m)?.[1];
    const removed = section.match(/^--- (.+)$/m)?.[1];
    const renamed = section.match(/^rename to (.+)$/m)?.[1];
    const candidate = added && added !== "/dev/null"
      ? added
      : removed && removed !== "/dev/null"
      ? removed
      : renamed ?? pathMatch?.[2];
    const path = candidate
      ? decodeGitPath(candidate).replace(/^[ab]\//, "")
      : `file-${index + 1}`;
    return { path, patch: `${section}\n` };
  });
}

export function patchForFile(patch: string, path: string | null): string {
  if (!path) return patch;
  return parsePatchFiles(patch).find((file) => file.path === path)?.patch ??
    patch;
}

function decodeGitPath(value: string): string {
  if (!(value.startsWith('"') && value.endsWith('"'))) return value;
  const input = value.slice(1, -1);
  const bytes: number[] = [];
  const escapes: Record<string, string> = {
    a: "\x07",
    b: "\b",
    t: "\t",
    n: "\n",
    v: "\v",
    f: "\f",
    r: "\r",
    '"': '"',
    "\\": "\\",
  };

  for (let index = 0; index < input.length; index++) {
    const character = input[index]!;
    if (character !== "\\") {
      bytes.push(...new TextEncoder().encode(character));
      continue;
    }
    const rest = input.slice(index + 1);
    const octal = rest.match(/^([0-7]{3})/);
    if (octal?.[1]) {
      bytes.push(Number.parseInt(octal[1], 8));
      index += 3;
      continue;
    }
    const escaped = escapes[input[index + 1] ?? ""] ?? input[index + 1] ?? "";
    bytes.push(...new TextEncoder().encode(escaped));
    index += 1;
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
