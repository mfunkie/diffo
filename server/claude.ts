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

/** How to hand the prompt to Claude Code:
 * - "submit": prompt as argv — the interactive session starts with it already
 *   submitted as the first turn.
 * - "prefill": launch claude bare and type the prompt into its input (via
 *   bracketed paste, so newlines don't submit) — the user reviews/edits and
 *   presses Enter themselves. */
export type ClaudeLaunchMode = "submit" | "prefill";

/** argv for the claude launch (argv[0] is the binary). In "prefill" mode the
 * prompt is delivered as terminal input instead (see wrapBracketedPaste). */
export function buildClaudeArgv(claudeBin: string, extraArgs: string[], prompt: string, mode: ClaudeLaunchMode = "submit"): string[] {
  return mode === "submit" ? [claudeBin, ...extraArgs, prompt] : [claudeBin, ...extraArgs];
}

/** Wrap text in bracketed-paste escapes (ESC[200~ … ESC[201~). TUIs that
 * enable bracketed paste (Claude Code does) insert the content into the input
 * instead of interpreting newlines as submissions. */
export function wrapBracketedPaste(text: string): Uint8Array {
  const enc = new TextEncoder();
  const start = enc.encode("\x1b[200~");
  const body = enc.encode(text);
  const end = enc.encode("\x1b[201~");
  const out = new Uint8Array(start.length + body.length + end.length);
  out.set(start, 0);
  out.set(body, start.length);
  out.set(end, start.length + body.length);
  return out;
}
