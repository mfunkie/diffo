import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useWindowSize } from "@gpuix/react";
import { Terminal } from "@xterm/headless";
import type { DiffoRuntime } from "../runtime";
import { colors, font, row } from "../theme";
import type { SessionInfo } from "../types";
import { Button, EmptyState, Label, TextInput } from "./ui";

interface TerminalTab extends SessionInfo {
  terminal: Terminal;
  detach: () => void;
  lines: string[];
}

export interface TerminalPanelHandle {
  open(info: SessionInfo): Promise<void>;
  createClaude(payload?: Record<string, unknown>): Promise<void>;
}

function terminalLines(terminal: Terminal): string[] {
  const buffer = terminal.buffer.active;
  const start = Math.max(0, buffer.length - 180);
  const lines: string[] = [];
  for (let index = start; index < buffer.length; index++) {
    const line = buffer.getLine(index)?.translateToString(true) ?? "";
    lines.push(line || " ");
  }
  return lines;
}

export const TerminalPanel = forwardRef<
  TerminalPanelHandle,
  { runtime: DiffoRuntime }
>(function TerminalPanel({ runtime }, ref) {
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const tabsRef = useRef<TerminalTab[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const { width } = useWindowSize();
  const dimensions = {
    cols: Math.max(40, Math.floor((width - 40) / 7.4)),
    rows: 9,
  };
  const dimensionsRef = useRef(dimensions);
  dimensionsRef.current = dimensions;

  const publish = (tab: TerminalTab) => {
    if (timers.current.has(tab.id)) return;
    timers.current.set(
      tab.id,
      setTimeout(() => {
        timers.current.delete(tab.id);
        tab.lines = terminalLines(tab.terminal);
        setTabs([...tabsRef.current]);
      }, 24),
    );
  };

  const open = async (info: SessionInfo) => {
    const existing = tabsRef.current.find((tab) => tab.id === info.id);
    if (existing) {
      setActiveId(existing.id);
      return;
    }
    const { cols, rows } = dimensionsRef.current;
    const terminal = new Terminal({
      cols,
      rows,
      scrollback: 5000,
      allowProposedApi: true,
    });
    const tab: TerminalTab = {
      ...info,
      terminal,
      detach: () => {},
      lines: ["Connecting…"],
    };
    tabsRef.current = [...tabsRef.current, tab];
    setTabs(tabsRef.current);
    setActiveId(info.id);

    tab.detach = runtime.attachSession(
      info.id,
      (bytes) => {
        terminal.write(bytes, () => publish(tab));
      },
      (exit) => {
        tab.live = false;
        terminal.write(
          `\r\n[process exited${
            exit.code == null ? "" : ` with code ${exit.code}`
          }]\r\n`,
          () => publish(tab),
        );
      },
    );
    runtime.resizeSession(info.id, cols, rows);
  };

  const createClaude = async (payload: Record<string, unknown> = {}) => {
    await open(
      await runtime.createClaude({
        ...payload,
        ...dimensionsRef.current,
      }),
    );
  };

  useImperativeHandle(ref, () => ({ open, createClaude }));

  useEffect(() => {
    runtime.listSessions().then((sessions) =>
      Promise.all(sessions.filter((session) => session.live).map(open))
    ).catch(() => {});
    return () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
      for (const tab of tabsRef.current) tab.detach();
    };
  }, [runtime]);

  useEffect(() => {
    for (const tab of tabsRef.current) {
      tab.terminal.resize(dimensions.cols, dimensions.rows);
      runtime.resizeSession(tab.id, dimensions.cols, dimensions.rows);
    }
  }, [dimensions.cols, dimensions.rows]);

  const active = tabs.find((tab) => tab.id === activeId) ?? null;

  const sendRaw = (data: string) => {
    if (!active) return;
    runtime.writeSession(active.id, data);
  };

  const send = (value: string) => {
    if (!active || !value) return;
    sendRaw(`${value}\r`);
    setInput("");
  };

  const close = async (id: string) => {
    const tab = tabsRef.current.find((item) => item.id === id);
    tab?.detach();
    tab?.terminal.dispose();
    tabsRef.current = tabsRef.current.filter((item) => item.id !== id);
    setTabs(tabsRef.current);
    setActiveId((current) =>
      current === id ? (tabsRef.current.at(-1)?.id ?? null) : current
    );
    await runtime.removeSession(id).catch(() => {});
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: 264,
        flexShrink: 0,
        backgroundColor: "#0c0e12",
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <div
        style={{
          ...row,
          height: 38,
          flexShrink: 0,
          paddingLeft: 8,
          paddingRight: 8,
          gap: 6,
          backgroundColor: colors.panel,
        }}
      >
        {tabs.map((tab) => (
          <Button
            key={tab.id}
            selected={tab.id === activeId}
            tone="quiet"
            onClick={() => setActiveId(tab.id)}
          >
            {tab.live ? "● " : "○ "}
            {tab.title}
          </Button>
        ))}
        <div style={{ flexGrow: 1 }} />
        {active && (
          <Button tone="quiet" onClick={() => close(active.id)}>Close</Button>
        )}
        <Button
          testId="new-shell"
          tone="quiet"
          onClick={async () =>
            open(await runtime.createShell(dimensionsRef.current))}
        >
          + Shell
        </Button>
        <Button testId="new-claude" tone="quiet" onClick={() => createClaude()}>
          + Claude
        </Button>
      </div>

      {active
        ? (
          <>
            <virtual-list
              followTail
              alignment="bottom"
              estimatedItemHeight={17}
              style={{ flexGrow: 1, minHeight: 0, padding: 10 }}
            >
              {active.lines.map((line, index) => (
                <React.Fragment key={`${index}-${line}`}>
                  <text
                    style={{
                      color: "#d7dce5",
                      fontFamily: font.mono,
                      fontSize: 11.5,
                      lineHeight: 17,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {line}
                  </text>
                </React.Fragment>
              ))}
            </virtual-list>
            <div
              style={{
                ...row,
                padding: 7,
                gap: 7,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Label muted style={{ fontFamily: font.mono }}>&gt;</Label>
              <TextInput
                testId="terminal-input"
                value={input}
                onChange={setInput}
                onSubmit={send}
                placeholder="Send input to the active terminal"
                style={{ height: 30, fontFamily: font.mono }}
              />
              <Button onClick={() => send(input)}>Send</Button>
              <Button tone="quiet" onClick={() => sendRaw("\t")}>Tab</Button>
              <Button tone="quiet" onClick={() => sendRaw("\x1b[A")}>↑</Button>
              <Button tone="quiet" onClick={() => sendRaw("\x1b[B")}>↓</Button>
              <Button tone="quiet" onClick={() => sendRaw("\x1b[D")}>←</Button>
              <Button tone="quiet" onClick={() => sendRaw("\x1b[C")}>→</Button>
              <Button tone="quiet" onClick={() => sendRaw("\x1b")}>Esc</Button>
              <Button tone="danger" onClick={() => sendRaw("\x03")}>
                Ctrl-C
              </Button>
            </div>
          </>
        )
        : (
          <EmptyState
            title="No terminal session"
            detail="Open a shell or Claude Code session."
          />
        )}
    </div>
  );
});
