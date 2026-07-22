// Bottom terminal panel: ghostty-web terminals attached to server PTYs over
// WebSocket. ghostty is an imperative canvas renderer, so each session gets a
// TerminalInstance component that owns the Terminal/WebSocket lifecycle in an
// effect; React only manages the tab strip and which slot is visible.

// @ts-types="@types/react"
import { useCallback, useEffect, useRef, useState } from "react";
import { FitAddon, init as initGhostty, Terminal } from "ghostty-web";
import type { SessionInfo } from "../api.ts";

let ghosttyReady: Promise<void> | null = null;
function ensureGhostty(): Promise<void> {
  ghosttyReady ??= initGhostty();
  return ghosttyReady;
}

interface TermHandle {
  term: Terminal;
  fit: FitAddon;
  ws: WebSocket;
}

function TerminalInstance({ id, active, onExit }: {
  id: string;
  active: boolean;
  onExit(id: string): void;
}) {
  const slotRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<TermHandle | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;

    ensureGhostty().then(() => {
      if (disposed) return;
      const term = new Terminal({
        fontSize: 13,
        scrollback: 10000,
        theme: { background: "#0c0e11", foreground: "#d7dde6" },
      });
      term.open(slot);
      const fit = new FitAddon();
      term.loadAddon(fit);
      fit.fit();
      fit.observeResize();

      const proto = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${location.host}/pty/${id}`);
      ws.binaryType = "arraybuffer";
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.t === "exit") {
              term.write(
                `\r\n\x1b[90m[process exited${
                  msg.code !== null ? ` with code ${msg.code}` : ""
                }]\x1b[0m\r\n`,
              );
              onExitRef.current(id);
            }
          } catch { /* ignore */ }
          return;
        }
        term.write(new Uint8Array(ev.data as ArrayBuffer));
      };
      term.onData((data: string) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ t: "stdin", data }));
        }
      });
      term.onResize(({ cols, rows }: { cols: number; rows: number }) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ t: "resize", cols, rows }));
        }
      });
      ws.onopen = () => {
        // Sync the server pty to the fitted size.
        ws.send(
          JSON.stringify({ t: "resize", cols: term.cols, rows: term.rows }),
        );
      };

      handleRef.current = { term, fit, ws };
      cleanup = () => {
        ws.close();
        term.dispose?.();
        handleRef.current = null;
      };
      if (activeRef.current) {
        fit.fit();
        term.focus?.();
      }
    });

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [id]);

  useEffect(() => {
    const handle = handleRef.current;
    if (active && handle) {
      handle.fit.fit();
      handle.term.focus?.();
    }
  }, [active]);

  return <div className="term-slot" hidden={!active} ref={slotRef} />;
}

interface TerminalPanelProps {
  sessions: SessionInfo[];
  activeId: string | null;
  onActivate(id: string): void;
  onClose(id: string): void;
  onNewShell(): void;
  onNewClaude(): void;
}

export function TerminalPanel(
  { sessions, activeId, onActivate, onClose, onNewShell, onNewClaude }:
    TerminalPanelProps,
) {
  const [deadIds, setDeadIds] = useState<ReadonlySet<string>>(new Set());
  const markDead = useCallback((id: string) => {
    setDeadIds((prev) => new Set(prev).add(id));
  }, []);

  return (
    <section id="terminal-panel">
      <div id="terminal-tabs">
        {sessions.map((info) => (
          <button
            type="button"
            key={info.id}
            className={`tab${info.id === activeId ? " active" : ""}`}
            title={`${info.title} — right-click to close`}
            onClick={() => onActivate(info.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              onClose(info.id);
            }}
          >
            <span
              className={`status${deadIds.has(info.id) ? " status-dead" : ""}`}
            >
              ●
            </span>{" "}
            {info.title}
          </button>
        ))}
        <button
          type="button"
          id="new-shell"
          title="New shell in the working directory"
          onClick={onNewShell}
        >
          + shell
        </button>
        <button
          type="button"
          id="new-claude"
          title="Open an interactive Claude Code session in the working directory"
          onClick={onNewClaude}
        >
          + claude
        </button>
      </div>
      <div id="terminal-host">
        {sessions.length === 0 && (
          <div className="term-empty">
            No terminal yet — select lines in the diff and Ask Claude, or start
            a shell.
          </div>
        )}
        {sessions.map((info) => (
          <TerminalInstance
            key={info.id}
            id={info.id}
            active={info.id === activeId}
            onExit={markDead}
          />
        ))}
      </div>
    </section>
  );
}
