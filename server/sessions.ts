// Terminal session registry: one Pty per session, N attached WebSockets,
// with a bounded scrollback buffer replayed to late-joining clients.

import { Pty, PtyExit, PtySpawnOptions } from "./pty.ts";

const SCROLLBACK_LIMIT = 2 * 1024 * 1024; // bytes

export interface SessionInfo {
  id: string;
  title: string;
  argv: string[];
  cwd: string;
  live: boolean;
  exit: PtyExit | null;
}

export class TerminalSession {
  readonly id: string;
  readonly title: string;
  readonly argv: string[];
  readonly cwd: string;
  #pty: Pty;
  #clients = new Set<WebSocket>();
  #scrollback: Uint8Array[] = [];
  #scrollbackBytes = 0;
  exit: PtyExit | null = null;

  constructor(id: string, title: string, opts: PtySpawnOptions) {
    this.id = id;
    this.title = title;
    this.argv = opts.argv;
    this.cwd = opts.cwd;
    this.#pty = Pty.spawn(opts);
    this.#pump();
    this.#pty.exited.then((exit) => {
      this.exit = exit;
      this.#broadcastControl({ t: "exit", code: exit.code, signal: exit.signal });
    });
  }

  get live(): boolean {
    return this.exit === null;
  }

  info(): SessionInfo {
    return { id: this.id, title: this.title, argv: this.argv, cwd: this.cwd, live: this.live, exit: this.exit };
  }

  async #pump() {
    while (true) {
      const chunk = await this.#pty.read();
      if (chunk === null) break;
      // Copy: the read buffer is reused.
      const copy = chunk.slice();
      this.#pushScrollback(copy);
      for (const ws of this.#clients) {
        if (ws.readyState === WebSocket.OPEN) ws.send(copy);
      }
    }
  }

  #pushScrollback(chunk: Uint8Array) {
    this.#scrollback.push(chunk);
    this.#scrollbackBytes += chunk.length;
    while (this.#scrollbackBytes > SCROLLBACK_LIMIT && this.#scrollback.length > 1) {
      this.#scrollbackBytes -= this.#scrollback.shift()!.length;
    }
  }

  #broadcastControl(msg: Record<string, unknown>) {
    const text = JSON.stringify(msg);
    for (const ws of this.#clients) {
      if (ws.readyState === WebSocket.OPEN) ws.send(text);
    }
  }

  /** Attach a WebSocket: binary frames carry terminal output; text frames are
   * JSON control messages. Client sends {t:"stdin",data} | {t:"resize",cols,rows}. */
  attach(ws: WebSocket) {
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      for (const chunk of this.#scrollback) ws.send(chunk);
      if (this.exit !== null) {
        ws.send(JSON.stringify({ t: "exit", code: this.exit.code, signal: this.exit.signal }));
      }
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") {
        this.#pty.write(new Uint8Array(ev.data as ArrayBuffer));
        return;
      }
      try {
        const msg = JSON.parse(ev.data);
        if (msg.t === "stdin" && typeof msg.data === "string") {
          this.#pty.write(new TextEncoder().encode(msg.data));
        } else if (msg.t === "resize" && Number.isInteger(msg.cols) && Number.isInteger(msg.rows)) {
          this.#pty.resize(msg.cols, msg.rows);
        }
      } catch {
        // ignore malformed control frames
      }
    };
    ws.onclose = () => this.#clients.delete(ws);
    this.#clients.add(ws);
  }

  kill(signal = 15) {
    this.#pty.kill(signal);
  }

  dispose() {
    this.#pty.kill(9);
    this.#pty.close();
    for (const ws of this.#clients) {
      try {
        ws.close();
      } catch { /* already closed */ }
    }
    this.#clients.clear();
  }
}

export class SessionRegistry {
  #sessions = new Map<string, TerminalSession>();
  #counter = 0;

  create(title: string, opts: PtySpawnOptions): TerminalSession {
    const id = `s${++this.#counter}-${crypto.randomUUID().slice(0, 8)}`;
    const session = new TerminalSession(id, title, opts);
    this.#sessions.set(id, session);
    return session;
  }

  get(id: string): TerminalSession | undefined {
    return this.#sessions.get(id);
  }

  list(): SessionInfo[] {
    return [...this.#sessions.values()].map((s) => s.info());
  }

  remove(id: string) {
    const s = this.#sessions.get(id);
    if (s) {
      s.dispose();
      this.#sessions.delete(id);
    }
  }

  disposeAll() {
    for (const s of this.#sessions.values()) s.dispose();
    this.#sessions.clear();
  }
}
