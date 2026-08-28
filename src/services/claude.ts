// Claude Code prompt composition and launch data.

export interface SelectionContext {
  path: string;
  startLine: number;
  endLine: number;
  side: "deletions" | "additions";
  text?: string;
}

export interface PrContext {
  number: number;
  title?: string;
  headRefName?: string;
  repo?: string;
}

export interface ClaudePromptRequest {
  instruction: string;
  selection?: SelectionContext;
  pr?: PrContext;
}

export function composePrompt(request: ClaudePromptRequest): string {
  const parts = [request.instruction.trim()];

  if (request.selection) {
    const selection = request.selection;
    const version = selection.side === "deletions"
      ? "old (pre-PR) version"
      : "new (PR) version";
    const range = selection.startLine === selection.endLine
      ? `line ${selection.startLine}`
      : `lines ${selection.startLine}-${selection.endLine}`;
    parts.push(
      `Context: this refers to ${selection.path}, ${range} of the ${version} of the file.`,
    );
    if (selection.text?.trim()) {
      parts.push(`Selected text:\n\`\`\`\n${selection.text}\n\`\`\``);
    }
    parts.push(
      "The current working directory is a checkout of this repository; read the real file and apply any edits there.",
    );
  }

  if (request.pr) {
    const pr = request.pr;
    const details = [`PR #${pr.number}`];
    if (pr.title) details.push(`"${pr.title}"`);
    if (pr.headRefName) details.push(`branch ${pr.headRefName}`);
    if (pr.repo) details.push(`repo ${pr.repo}`);
    parts.push(`This is part of reviewing ${details.join(", ")}.`);
  }

  return parts.join("\n\n");
}

export type ClaudeLaunchMode = "submit" | "prefill";

export function buildClaudeArgv(
  claudeBin: string,
  extraArgs: readonly string[],
  prompt: string,
  mode: ClaudeLaunchMode = "submit",
): string[] {
  return mode === "submit"
    ? [claudeBin, ...extraArgs, prompt]
    : [claudeBin, ...extraArgs];
}

export function wrapBracketedPaste(text: string): Uint8Array {
  return new TextEncoder().encode(`\x1b[200~${text}\x1b[201~`);
}
