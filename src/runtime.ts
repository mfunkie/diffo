import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { type AppConfig, loadConfig } from "./config";
import type {
  LocalDiffKind,
  LocalRepoInfo,
  PrDetail,
  PrListItem,
  ReviewEvent,
  SessionInfo,
} from "./types";
import {
  type GhClient,
  makeGhClient,
  makeGhRunner,
  parseRepoRef,
  type ReviewComment,
} from "./services/github";
import { type LocalGit, makeGitRunner, makeLocalGit } from "./services/local";
import {
  type SessionDataListener,
  type SessionExitListener,
  SessionRegistry,
} from "./services/sessions";

interface WorkdirResult {
  workdir: string;
  repo: LocalRepoInfo | null;
}

export class DiffoRuntime {
  readonly #config: AppConfig;
  readonly #github: GhClient;
  readonly #local: LocalGit;
  readonly #sessions: SessionRegistry;
  #workdir: string;

  private constructor(config: AppConfig) {
    this.#config = config;
    this.#workdir = config.workdir;
    this.#github = makeGhClient(makeGhRunner(config.ghBin));
    this.#local = makeLocalGit(makeGitRunner());
    this.#sessions = new SessionRegistry({
      shell: config.shell,
      claudeBin: config.claudeBin,
      claudeArgs: config.claudeArgs,
      claudeNoFlicker: config.claudeNoFlicker,
    });
  }

  static async start(): Promise<DiffoRuntime> {
    const runtime = new DiffoRuntime(loadConfig());
    runtime.#workdir = await resolveWorkdir(runtime.#workdir);
    return runtime;
  }

  stop(): void {
    this.#sessions.disposeAll();
  }

  async getConfig(): Promise<AppConfig> {
    return { ...this.#config, workdir: this.#workdir };
  }

  async setWorkdir(dir: string): Promise<WorkdirResult> {
    this.#workdir = await resolveWorkdir(dir);
    let repo: LocalRepoInfo | null = null;
    try {
      repo = await this.#local.info(this.#workdir);
    } catch {
      // A non-repository directory still supports shell sessions.
    }
    return { workdir: this.#workdir, repo };
  }

  async getLocalInfo(): Promise<{ workdir: string; repo: LocalRepoInfo }> {
    return {
      workdir: this.#workdir,
      repo: await this.#local.info(this.#workdir),
    };
  }

  getLocalDiff(kind: LocalDiffKind, ref = ""): Promise<string> {
    return this.#local.diff(
      this.#workdir,
      kind === "ref" ? { kind, ref } : { kind },
    );
  }

  async listPrs(repo: string): Promise<PrListItem[]> {
    return await this.#github.listPrs(parseRepoRef(repo)) as PrListItem[];
  }

  async getPr(repo: string, number: number): Promise<PrDetail> {
    return await this.#github.viewPr(
      parseRepoRef(repo),
      number,
    ) as unknown as PrDetail;
  }

  getPrDiff(repo: string, number: number): Promise<string> {
    return this.#github.prDiff(parseRepoRef(repo), number);
  }

  submitReview(
    repo: string,
    number: number,
    event: ReviewEvent,
    body: string,
    comments: ReviewComment[] = [],
  ): Promise<unknown> {
    return this.#github.submitReview(parseRepoRef(repo), number, {
      event,
      body,
      comments,
    });
  }

  async checkoutPr(
    repo: string,
    number: number,
  ): Promise<{ ok: boolean; output: string }> {
    const output = await this.#github.checkoutPr(
      parseRepoRef(repo),
      number,
      this.#workdir,
    );
    return { ok: true, output };
  }

  async listSessions(): Promise<SessionInfo[]> {
    return this.#sessions.list();
  }

  async createShell(
    options: { cols?: number; rows?: number } = {},
  ): Promise<SessionInfo> {
    return this.#sessions.createShell({ cwd: this.#workdir, ...options })
      .info();
  }

  async createClaude(
    payload: Record<string, unknown> = {},
  ): Promise<SessionInfo> {
    return this.#sessions.createClaude({
      ...payload,
      cwd: this.#workdir,
    }).info();
  }

  attachSession(
    id: string,
    onData: SessionDataListener,
    onExit: SessionExitListener,
  ): () => void {
    const session = this.#sessions.get(id);
    if (!session) throw new Error(`No such terminal session: ${id}`);
    const removeData = session.onData(onData);
    const removeExit = session.onExit(onExit);
    return () => {
      removeData();
      removeExit();
    };
  }

  writeSession(id: string, data: string): boolean {
    return this.#sessions.get(id)?.write(data) ?? false;
  }

  resizeSession(id: string, cols: number, rows: number): void {
    const session = this.#sessions.get(id);
    if (!session) throw new Error(`No such terminal session: ${id}`);
    session.resize(cols, rows);
  }

  async removeSession(id: string): Promise<{ ok: boolean }> {
    return { ok: this.#sessions.remove(id) };
  }
}

function expandHome(path: string): string {
  return path.startsWith("~/") ? `${homedir()}${path.slice(1)}` : path;
}

export async function resolveWorkdir(path: string): Promise<string> {
  const expanded = expandHome(path);
  const info = await stat(expanded).catch(() => null);
  if (!info) throw new Error(`The repository directory does not exist: ${expanded}`);
  if (!info.isDirectory()) throw new Error(`The repository path is not a directory: ${expanded}`);
  return await realpath(expanded);
}
