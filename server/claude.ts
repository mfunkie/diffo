// Prompt composition for launching Claude Code with review context.
//
// The claude CLI, given a positional prompt argument, starts its interactive
// TUI with that prompt pre-submitted as the first turn — but only when stdin
// is a real PTY (with non-TTY stdin it degrades to print mode), which is
// exactly what our embedded terminal provides. We always spawn claude as the
// PTY child with an argv array (no shell), so prompt text needs no escaping.

export interface SelectionContext {
  /** File path within the repo, from the diff. */
  path: string;
  /** 1-based line range in the selected version of the file. */
  startLine: number;
  endLine: number;
  /** Which side of the diff the selection came from. */
  side: "deletions" | "additions";
  /** The selected text itself (optional; line refs alone are often enough). */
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

export function composePrompt(req: ClaudePromptRequest): string {
  const parts: string[] = [req.instruction.trim()];

  if (req.selection) {
    const s = req.selection;
    const version = s.side === "deletions" ? "old (pre-PR) version" : "new (PR) version";
    const range = s.startLine === s.endLine ? `line ${s.startLine}` : `lines ${s.startLine}-${s.endLine}`;
    parts.push(`Context: this refers to ${s.path}, ${range} of the ${version} of the file.`);
    if (s.text && s.text.trim().length > 0) {
      parts.push(`Selected text:\n\`\`\`\n${s.text}\n\`\`\``);
    }
    parts.push(
      "The current working directory is a checkout of this repository; read the real file and apply any edits there.",
    );
  }

  if (req.pr) {
    const p = req.pr;
    const bits = [`PR #${p.number}`];
    if (p.title) bits.push(`"${p.title}"`);
    if (p.headRefName) bits.push(`branch ${p.headRefName}`);
    if (p.repo) bits.push(`repo ${p.repo}`);
    parts.push(`This is part of reviewing ${bits.join(", ")}.`);
  }

  return parts.join("\n\n");
}

/** argv for the claude launch (argv[0] is the binary). */
export function buildClaudeArgv(claudeBin: string, extraArgs: string[], prompt: string): string[] {
  return [claudeBin, ...extraArgs, prompt];
}
