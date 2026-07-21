// Minimal type shim for the `deno desktop` runtime API (Deno >= 2.9).
// `Deno.BrowserWindow` only exists when the process runs under `deno desktop`;
// under plain `deno run` it is undefined, so all access goes through feature
// detection in main.ts. Shapes follow docs.deno.com/runtime/desktop/windows.

interface DiffoBrowserWindowOptions {
  title?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  resizable?: boolean;
  alwaysOnTop?: boolean;
  frameless?: boolean;
  noActivate?: boolean;
  transparentTitlebar?: boolean;
}

interface DiffoBrowserWindow extends EventTarget {
  readonly windowId: number;
  navigate(url: string): void;
  reload(): void;
  show(): void;
  hide(): void;
  focus(): void;
  close(): void;
  isClosed(): boolean;
  isVisible(): boolean;
  getSize(): [number, number];
  setSize(width: number, height: number): void;
  getPosition(): [number, number];
  setPosition(x: number, y: number): void;
  setTitle(title: string): void;
  executeJs(code: string): Promise<unknown>;
  openDevtools(opts?: { deno?: boolean; renderer?: boolean }): void;
}

interface DiffoBrowserWindowConstructor {
  new (options?: DiffoBrowserWindowOptions): DiffoBrowserWindow;
}
