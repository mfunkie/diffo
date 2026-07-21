// Self-contained PTY implementation via Deno FFI against libc.
//
// Why not a package: PTY modules for Deno rely on runtime-fetched native
// artifacts (a fresh-clone failure point) or subprocess shims that cannot
// propagate terminal resize (SIGWINCH), which a TUI like Claude Code needs.
// openpty(3) + posix_spawn(2) are present in every libc we target
// (macOS libSystem, glibc >= 2.29), so ~200 lines of FFI make the app
// dependency-free here.
//
// Design notes:
// - The child is spawned with POSIX_SPAWN_SETSID and its stdio opened from the
//   slave *path* (posix_spawn_file_actions_addopen). Opening a tty as session
//   leader makes it the controlling terminal, so job control and ^C work.
// - Blocking read()/waitpid() calls use nonblocking FFI (they run on Deno's
//   FFI thread pool and return promises) so the event loop never blocks.
// - Resize is a TIOCSWINSZ ioctl on the master fd.

const isDarwin = Deno.build.os === "darwin";

const LIBC = isDarwin ? "libSystem.B.dylib" : "libc.so.6";
const O_RDWR = 2;
const POSIX_SPAWN_SETSID = isDarwin ? 0x0400 : 0x80;
const TIOCSWINSZ = isDarwin ? 0x80087467n : 0x5414n;

const SPAWN_OBJ_SIZE = 1024; // generous for posix_spawnattr_t / file_actions_t on both platforms

function dlopenLibc() {
  return Deno.dlopen(LIBC, {
    posix_spawn_file_actions_init: { parameters: ["buffer"], result: "i32" },
    posix_spawn_file_actions_destroy: { parameters: ["buffer"], result: "i32" },
    posix_spawn_file_actions_addopen: { parameters: ["buffer", "i32", "buffer", "i32", "i32"], result: "i32" },
    posix_spawn_file_actions_adddup2: { parameters: ["buffer", "i32", "i32"], result: "i32" },
    posix_spawn_file_actions_addchdir_np: { parameters: ["buffer", "buffer"], result: "i32" },
    posix_spawnattr_init: { parameters: ["buffer"], result: "i32" },
    posix_spawnattr_destroy: { parameters: ["buffer"], result: "i32" },
    posix_spawnattr_setflags: { parameters: ["buffer", "i16"], result: "i32" },
    posix_spawnp: { parameters: ["buffer", "buffer", "buffer", "buffer", "buffer", "buffer"], result: "i32" },
    read: { parameters: ["i32", "buffer", "usize"], result: "isize", nonblocking: true },
    write: { parameters: ["i32", "buffer", "usize"], result: "isize", nonblocking: true },
    close: { parameters: ["i32"], result: "i32" },
    kill: { parameters: ["i32", "i32"], result: "i32" },
    waitpid: { parameters: ["i32", "buffer", "i32"], result: "i32", nonblocking: true },
    ioctl: { parameters: ["i32", "u64", "buffer"], result: "i32" },
  });
}

function dlopenOpenpty() {
  const sym = {
    openpty: {
      parameters: ["buffer", "buffer", "buffer", "pointer", "buffer"],
      result: "i32",
    },
  } as const;
  if (isDarwin) return Deno.dlopen(LIBC, sym);
  try {
    return Deno.dlopen("libc.so.6", sym); // glibc >= 2.34
  } catch {
    return Deno.dlopen("libutil.so.1", sym); // older glibc
  }
}

type Libc = ReturnType<typeof dlopenLibc>;
type LibPty = ReturnType<typeof dlopenOpenpty>;

let libc: Libc | null = null;
let libpty: LibPty | null = null;

function libs(): { c: Libc["symbols"]; pty: LibPty["symbols"] } {
  libc ??= dlopenLibc();
  libpty ??= dlopenOpenpty();
  return { c: libc.symbols, pty: libpty.symbols };
}

function cstr(s: string): Uint8Array {
  return new TextEncoder().encode(s + "\0");
}

/** Build a NULL-terminated char*[] for argv/envp. The returned `keepAlive`
 * array must stay referenced until the spawn call returns: the pointer table
 * holds raw addresses of those buffers. */
function cstrArray(strs: string[]): { table: BigUint64Array; keepAlive: Uint8Array[] } {
  const keepAlive = strs.map(cstr);
  const table = new BigUint64Array(strs.length + 1);
  keepAlive.forEach((buf, i) => {
    table[i] = BigInt(Deno.UnsafePointer.value(Deno.UnsafePointer.of(buf)!));
  });
  table[strs.length] = 0n;
  return { table, keepAlive };
}

function winsizeBuf(cols: number, rows: number): Uint8Array {
  const buf = new Uint8Array(8);
  const view = new DataView(buf.buffer);
  view.setUint16(0, rows, true); // ws_row
  view.setUint16(2, cols, true); // ws_col
  return buf;
}

export interface PtySpawnOptions {
  argv: string[]; // argv[0] is resolved via PATH (posix_spawnp)
  cwd: string;
  env?: Record<string, string>;
  cols?: number;
  rows?: number;
}

export interface PtyExit {
  code: number | null;
  signal: number | null;
}

export class Pty {
  #master: number;
  #pid: number;
  #closed = false;
  readonly exited: Promise<PtyExit>;

  private constructor(master: number, pid: number) {
    this.#master = master;
    this.#pid = pid;
    this.exited = this.#wait();
  }

  static spawn(opts: PtySpawnOptions): Pty {
    const { c, pty } = libs();
    const cols = opts.cols ?? 120;
    const rows = opts.rows ?? 32;

    const masterBuf = new Int32Array(1);
    const slaveBuf = new Int32Array(1);
    const nameBuf = new Uint8Array(256);
    const ws = winsizeBuf(cols, rows);
    if (pty.openpty(new Uint8Array(masterBuf.buffer), new Uint8Array(slaveBuf.buffer), nameBuf, null, ws) !== 0) {
      throw new Error("openpty failed");
    }
    const master = masterBuf[0];
    const slave = slaveBuf[0];
    const nul = nameBuf.indexOf(0);
    const slavePath = new TextDecoder().decode(nameBuf.subarray(0, nul < 0 ? nameBuf.length : nul));
    if (!slavePath.startsWith("/dev/")) throw new Error(`openpty returned unexpected slave path: ${slavePath}`);

    const fa = new Uint8Array(SPAWN_OBJ_SIZE);
    const attr = new Uint8Array(SPAWN_OBJ_SIZE);
    if (c.posix_spawn_file_actions_init(fa) !== 0) throw new Error("file_actions_init failed");
    if (c.posix_spawnattr_init(attr) !== 0) throw new Error("spawnattr_init failed");

    try {
      if (c.posix_spawnattr_setflags(attr, POSIX_SPAWN_SETSID) !== 0) {
        throw new Error("spawnattr_setflags failed");
      }
      // Applied after SETSID: opening the tty as session leader acquires it
      // as the controlling terminal.
      if (c.posix_spawn_file_actions_addopen(fa, 0, cstr(slavePath), O_RDWR, 0) !== 0) {
        throw new Error("file_actions_addopen failed");
      }
      if (c.posix_spawn_file_actions_adddup2(fa, 0, 1) !== 0 || c.posix_spawn_file_actions_adddup2(fa, 0, 2) !== 0) {
        throw new Error("file_actions_adddup2 failed");
      }
      if (c.posix_spawn_file_actions_addchdir_np(fa, cstr(opts.cwd)) !== 0) {
        throw new Error("file_actions_addchdir_np failed");
      }

      const childEnv = { ...Deno.env.toObject(), TERM: "xterm-256color", COLORTERM: "truecolor", ...opts.env };
      const argvArr = cstrArray(opts.argv);
      const envArr = cstrArray(Object.entries(childEnv).map(([k, v]) => `${k}=${v}`));

      const pidBuf = new Int32Array(1);
      const rc = c.posix_spawnp(
        new Uint8Array(pidBuf.buffer),
        cstr(opts.argv[0]),
        fa,
        attr,
        new Uint8Array(argvArr.table.buffer),
        new Uint8Array(envArr.table.buffer),
      );
      // keepAlive arrays must survive until here:
      void argvArr.keepAlive;
      void envArr.keepAlive;
      if (rc !== 0) throw new Error(`posix_spawnp failed with errno ${rc} for ${opts.argv[0]}`);

      const p = new Pty(master, pidBuf[0]);
      return p;
    } finally {
      c.posix_spawn_file_actions_destroy(fa);
      c.posix_spawnattr_destroy(attr);
      c.close(slave);
    }
  }

  get pid(): number {
    return this.#pid;
  }

  /** Read the next chunk of terminal output. Resolves null on EOF/close. */
  async read(): Promise<Uint8Array | null> {
    if (this.#closed) return null;
    const { c } = libs();
    const buf = new Uint8Array(65536);
    let n: number | bigint;
    try {
      n = await c.read(this.#master, buf, BigInt(buf.length));
    } catch {
      return null;
    }
    const len = Number(n);
    // <= 0: EOF (0) or EIO after the child exited and released the slave (-1).
    // Closing happens here, not on child exit: output can still be buffered
    // in the tty after the child dies, and closing the master from the waitpid
    // path would discard it (and race a blocking read on the same fd).
    if (len <= 0) {
      this.close();
      return null;
    }
    return buf.subarray(0, len);
  }

  async write(data: Uint8Array): Promise<void> {
    if (this.#closed) return;
    const { c } = libs();
    let off = 0;
    while (off < data.length) {
      const chunk = data.subarray(off);
      const n = Number(await c.write(this.#master, chunk, BigInt(chunk.length)));
      if (n <= 0) return;
      off += n;
    }
  }

  resize(cols: number, rows: number): void {
    if (this.#closed) return;
    const { c } = libs();
    // The tty driver delivers SIGWINCH to the foreground process group itself.
    c.ioctl(this.#master, TIOCSWINSZ, winsizeBuf(cols, rows));
  }

  kill(signal = 15): void {
    const { c } = libs();
    c.kill(this.#pid, signal);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    const { c } = libs();
    c.close(this.#master);
  }

  async #wait(): Promise<PtyExit> {
    const { c } = libs();
    const status = new Int32Array(1);
    await c.waitpid(this.#pid, new Uint8Array(status.buffer), 0);
    const st = status[0];
    const termSig = st & 0x7f;
    return termSig === 0
      ? { code: (st >> 8) & 0xff, signal: null }
      : { code: null, signal: termSig };
  }
}
