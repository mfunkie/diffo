import {
  buildClaudeArgv,
  type ClaudeLaunchMode,
  type ClaudePromptRequest,
  composePrompt,
  wrapBracketedPaste,
} from "./claude";

const INITIAL_INPUT_GRACE_MS = 350;
const INITIAL_INPUT_FALLBACK_MS = 2_000;
const SCROLLBACK_LIMIT = 2 * 1024 * 1024;

export interface SessionExit {
  code: number | null;
  signal: number | null;
}

export interface SessionInfo {
  id: string;
  title: string;
  argv: readonly string[];
  cwd: string;
  live: boolean;
  exit: SessionExit | null;
}

export interface CreateSessionOptions {
  argv: readonly string[];
  cwd: string;
  env?: Record<string, string | undefined>;
  cols?: number;
  rows?: number;
  initialInput?: Uint8Array;
}

export interface CreateShellOptions {
  cwd: string;
  title?: string;
  env?: Record<string, string | undefined>;
  cols?: number;
  rows?: number;
}

export interface CreateClaudeOptions extends CreateShellOptions {
  instruction?: string;
  selection?: ClaudePromptRequest["selection"];
  pr?: ClaudePromptRequest["pr"];
  mode?: ClaudeLaunchMode;
}

export interface SessionRegistryOptions {
  shell?: string;
  claudeBin?: string;
  claudeArgs?: readonly string[];
  claudeNoFlicker?: boolean;
}

export type SessionDataListener = (data: Uint8Array) => void;
export type SessionExitListener = (exit: SessionExit) => void;

function defaultShell(): string {
  if (process.platform === "win32") return "powershell";
  return process.env.SHELL || "/bin/sh";
}

function assertPtySupported(): void {
  if (process.platform === "win32") {
    throw new Error("Bun terminal sessions require macOS or Linux.");
  }
}

function validSize(value: number, fallback: number): number {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export class TerminalSession {
  readonly id: string;
  readonly title: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly #terminal: Bun.Terminal;
  readonly #dataListeners = new Set<SessionDataListener>();
  readonly #exitListeners = new Set<SessionExitListener>();
  readonly #scrollback: Uint8Array[] = [];
  #scrollbackBytes = 0;
  #initialInput: Uint8Array | null;
  #initialInputTimer: ReturnType<typeof setTimeout> | undefined;
  #process: Bun.Subprocess | undefined;
  #disposed = false;
  exit: SessionExit | null = null;

  constructor(id: string, title: string, options: CreateSessionOptions) {
    assertPtySupported();
    if (options.argv.length === 0 || !options.argv[0]) {
      throw new Error("The session command is required.");
    }

    this.id = id;
    this.title = title;
    this.argv = [...options.argv];
    this.cwd = options.cwd;
    this.#initialInput = options.initialInput?.slice() ?? null;
    this.#terminal = new Bun.Terminal({
      cols: validSize(options.cols ?? 120, 120),
      rows: validSize(options.rows ?? 32, 32),
      name: "xterm-256color",
      data: (_terminal, data) => this.#receive(data),
    });

    if (this.#initialInput) {
      this.#initialInputTimer = setTimeout(
        () => this.#flushInitialInput(),
        INITIAL_INPUT_FALLBACK_MS,
      );
    }

    this.#process = Bun.spawn([...this.argv], {
      cwd: this.cwd,
      env: {
        ...process.env,
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        ...options.env,
      },
      terminal: this.#terminal,
      onExit: (_process, code, signal) => this.#finish({ code, signal }),
    });
  }

  get live(): boolean {
    return !this.#disposed && this.exit === null;
  }

  info(): SessionInfo {
    return {
      id: this.id,
      title: this.title,
      argv: this.argv,
      cwd: this.cwd,
      live: this.live,
      exit: this.exit,
    };
  }

  onData(listener: SessionDataListener): () => void {
    for (const chunk of this.#scrollback) listener(chunk.slice());
    if (!this.#disposed) this.#dataListeners.add(listener);
    return () => this.#dataListeners.delete(listener);
  }

  onExit(listener: SessionExitListener): () => void {
    if (this.exit) {
      listener(this.exit);
      return () => {};
    }
    if (!this.#disposed) this.#exitListeners.add(listener);
    return () => this.#exitListeners.delete(listener);
  }

  write(data: string | Bun.BufferSource): boolean {
    if (!this.live || this.#terminal.closed) return false;
    this.#terminal.write(data);
    return true;
  }

  resize(cols: number, rows: number): void {
    if (!this.live || this.#terminal.closed) return;
    if (
      !Number.isInteger(cols) || cols < 1 || !Number.isInteger(rows) || rows < 1
    ) {
      throw new Error("The terminal size must use positive integers.");
    }
    this.#terminal.resize(cols, rows);
  }

  kill(signal: NodeJS.Signals | number = "SIGTERM"): void {
    if (!this.live) return;
    this.#process?.kill(signal);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    clearTimeout(this.#initialInputTimer);
    this.#initialInput = null;
    this.#process?.kill("SIGTERM");
    this.#terminal.close();
    this.#dataListeners.clear();
    this.#exitListeners.clear();
  }

  #receive(data: Uint8Array): void {
    const copy = data.slice();
    this.#pushScrollback(copy);
    if (this.#initialInput) {
      clearTimeout(this.#initialInputTimer);
      this.#initialInputTimer = setTimeout(
        () => this.#flushInitialInput(),
        INITIAL_INPUT_GRACE_MS,
      );
    }
    for (const listener of this.#dataListeners) listener(copy.slice());
  }

  #pushScrollback(data: Uint8Array): void {
    this.#scrollback.push(data);
    this.#scrollbackBytes += data.byteLength;
    while (
      this.#scrollbackBytes > SCROLLBACK_LIMIT && this.#scrollback.length > 1
    ) {
      this.#scrollbackBytes -= this.#scrollback.shift()!.byteLength;
    }
  }

  #flushInitialInput(): void {
    clearTimeout(this.#initialInputTimer);
    const input = this.#initialInput;
    this.#initialInput = null;
    if (input && this.live && !this.#terminal.closed) {
      this.#terminal.write(input);
    }
  }

  #finish(exit: SessionExit): void {
    if (this.exit) return;
    this.exit = exit;
    clearTimeout(this.#initialInputTimer);
    this.#initialInput = null;
    if (!this.#terminal.closed) this.#terminal.close();
    for (const listener of this.#exitListeners) listener(exit);
    this.#exitListeners.clear();
  }
}

export class SessionRegistry {
  readonly #sessions = new Map<string, TerminalSession>();
  readonly #shell: string;
  readonly #claudeBin: string;
  readonly #claudeArgs: readonly string[];
  readonly #claudeNoFlicker: boolean;
  #counter = 0;

  constructor(options: SessionRegistryOptions = {}) {
    this.#shell = options.shell ?? process.env.DIFFO_SHELL ?? defaultShell();
    this.#claudeBin = options.claudeBin ?? process.env.DIFFO_CLAUDE_BIN ??
      "claude";
    this.#claudeArgs = options.claudeArgs ??
      (process.env.DIFFO_CLAUDE_ARGS ?? "").split(/\s+/).filter(Boolean);
    this.#claudeNoFlicker = options.claudeNoFlicker ??
      process.env.DIFFO_CLAUDE_NO_FLICKER !== "0";
  }

  create(title: string, options: CreateSessionOptions): TerminalSession {
    const id = `s${++this.#counter}-${crypto.randomUUID().slice(0, 8)}`;
    const session = new TerminalSession(id, title, options);
    this.#sessions.set(id, session);
    return session;
  }

  createShell(options: CreateShellOptions): TerminalSession {
    return this.create(options.title ?? "shell", {
      argv: [this.#shell],
      cwd: options.cwd,
      env: options.env,
      cols: options.cols,
      rows: options.rows,
    });
  }

  createClaude(options: CreateClaudeOptions): TerminalSession {
    const bare = !options.instruction;
    const mode = bare || options.mode === "prefill" ? "prefill" : "submit";
    const prompt = bare ? "" : composePrompt({
      instruction: options.instruction!,
      selection: options.selection,
      pr: options.pr,
    });
    const shortInstruction =
      options.instruction && options.instruction.length > 40
        ? `${options.instruction.slice(0, 40)}...`
        : options.instruction;
    const title = options.title ??
      (bare ? "claude" : `claude: ${shortInstruction}`);
    return this.create(title, {
      argv: buildClaudeArgv(this.#claudeBin, this.#claudeArgs, prompt, mode),
      cwd: options.cwd,
      env: this.#claudeNoFlicker
        ? { ...options.env, CLAUDE_CODE_NO_FLICKER: "1" }
        : options.env,
      cols: options.cols,
      rows: options.rows,
      initialInput: mode === "prefill" && prompt
        ? wrapBracketedPaste(prompt)
        : undefined,
    });
  }

  get(id: string): TerminalSession | undefined {
    return this.#sessions.get(id);
  }

  list(): SessionInfo[] {
    return [...this.#sessions.values()].map((session) => session.info());
  }

  remove(id: string): boolean {
    const session = this.#sessions.get(id);
    if (!session) return false;
    session.dispose();
    this.#sessions.delete(id);
    return true;
  }

  dispose(): void {
    for (const session of this.#sessions.values()) session.dispose();
    this.#sessions.clear();
  }

  disposeAll(): void {
    this.dispose();
  }
}
