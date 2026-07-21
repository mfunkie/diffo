// HTTP + WebSocket routing. This same handler serves `deno run` (open the
// printed URL in a browser) and `deno desktop` (the webview navigates here).

import { DiffoConfig } from "./config.ts";
import { GhClient, GhError, parseRepoRef, ReviewSubmission } from "./gh.ts";
import { buildClaudeArgv, ClaudeLaunchMode, ClaudePromptRequest, composePrompt, wrapBracketedPaste } from "./claude.ts";
import { SessionRegistry } from "./sessions.ts";

const WEB_ROOT = new URL("../web/", import.meta.url);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function errorResponse(err: unknown): Response {
  if (err instanceof GhError) return json({ error: err.message, stderr: err.stderr }, 502);
  return json({ error: err instanceof Error ? err.message : String(err) }, 500);
}

async function staticFile(pathname: string): Promise<Response | null> {
  const rel = pathname === "/" ? "index.html" : pathname.slice(1);
  // ghostty-web resolves its wasm relative to the page; alias the root path.
  const mapped = rel === "ghostty-vt.wasm" ? "dist/ghostty-vt.wasm" : rel;
  if (mapped.includes("..")) return null;
  try {
    const url = new URL(mapped, WEB_ROOT);
    const body = await Deno.readFile(url);
    const ext = mapped.slice(mapped.lastIndexOf("."));
    return new Response(body, { headers: { "content-type": MIME[ext] ?? "application/octet-stream" } });
  } catch {
    return null;
  }
}

export interface RouterDeps {
  config: DiffoConfig;
  gh: GhClient;
  sessions: SessionRegistry;
}

export function makeHandler(deps: RouterDeps): (req: Request) => Promise<Response> {
  const { config, gh, sessions } = deps;

  return async function handler(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    try {
      // ---- WebSocket: terminal attach ----
      if (path.startsWith("/pty/")) {
        const id = path.slice("/pty/".length);
        const session = sessions.get(id);
        if (!session) return json({ error: "no such session" }, 404);
        if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
          return json({ error: "expected websocket" }, 400);
        }
        const { socket, response } = Deno.upgradeWebSocket(req);
        session.attach(socket);
        return response;
      }

      // ---- REST API ----
      if (path === "/api/config" && req.method === "GET") {
        return json({
          workdir: config.workdir,
          defaultRepo: config.defaultRepo,
          shell: config.shell,
          platform: Deno.build.os,
        });
      }

      if (path === "/api/auth" && req.method === "GET") {
        return json({ status: await gh.authStatus() });
      }

      if (path === "/api/prs" && req.method === "GET") {
        const repo = url.searchParams.get("repo");
        if (!repo) return json({ error: "repo query param required" }, 400);
        const state = url.searchParams.get("state") ?? "open";
        return json(await gh.listPrs(parseRepoRef(repo), state));
      }

      const prMatch = path.match(/^\/api\/pr\/(\d+)(\/diff|\/review|\/checkout)?$/);
      if (prMatch) {
        const repo = url.searchParams.get("repo");
        if (!repo) return json({ error: "repo query param required" }, 400);
        const ref = parseRepoRef(repo);
        const number = Number(prMatch[1]);
        const sub = prMatch[2] ?? "";

        if (sub === "" && req.method === "GET") {
          return json(await gh.viewPr(ref, number));
        }
        if (sub === "/diff" && req.method === "GET") {
          const diff = await gh.prDiff(ref, number);
          return new Response(diff, { headers: { "content-type": "text/plain; charset=utf-8" } });
        }
        if (sub === "/review" && req.method === "POST") {
          const body = await req.json() as ReviewSubmission;
          if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(body.event)) {
            return json({ error: "invalid review event" }, 400);
          }
          return json(await gh.submitReview(ref, number, {
            event: body.event,
            body: body.body ?? "",
            comments: Array.isArray(body.comments) ? body.comments : [],
          }));
        }
        if (sub === "/checkout" && req.method === "POST") {
          const out = await gh.checkoutPr(ref, number, config.workdir);
          return json({ ok: true, output: out });
        }
      }

      // ---- Terminal sessions ----
      if (path === "/api/sessions" && req.method === "GET") {
        return json(sessions.list());
      }

      if (path === "/api/sessions/shell" && req.method === "POST") {
        const session = sessions.create("shell", {
          argv: [config.shell],
          cwd: config.workdir,
        });
        return json(session.info());
      }

      if (path === "/api/sessions/claude" && req.method === "POST") {
        const body = await req.json() as Partial<ClaudePromptRequest> & { cols?: number; rows?: number; mode?: ClaudeLaunchMode };
        const bare = !body.instruction;
        if (!bare && typeof body.instruction !== "string") {
          return json({ error: "instruction must be a string" }, 400);
        }
        // No instruction → plain interactive claude session, nothing injected.
        const mode: ClaudeLaunchMode = bare || body.mode === "prefill" ? "prefill" : "submit";
        const prompt = bare ? "" : composePrompt(body as ClaudePromptRequest);
        const argv = buildClaudeArgv(config.claudeBin, config.claudeArgs, prompt, mode);
        const title = bare
          ? "claude"
          : body.instruction!.length > 40
          ? body.instruction!.slice(0, 40) + "…"
          : body.instruction!;
        const session = sessions.create(bare ? title : `claude: ${title}`, {
          argv,
          cwd: config.workdir,
          cols: body.cols,
          rows: body.rows,
          // In prefill mode the prompt is typed into the TUI's input (not
          // submitted) so the user can review and edit before pressing Enter.
          initialInput: mode === "prefill" && prompt ? wrapBracketedPaste(prompt) : undefined,
        });
        return json({ ...session.info(), prompt, mode });
      }

      const killMatch = path.match(/^\/api\/sessions\/([^/]+)\/kill$/);
      if (killMatch && req.method === "POST") {
        const session = sessions.get(killMatch[1]);
        if (!session) return json({ error: "no such session" }, 404);
        session.kill();
        return json({ ok: true });
      }

      const rmMatch = path.match(/^\/api\/sessions\/([^/]+)$/);
      if (rmMatch && req.method === "DELETE") {
        sessions.remove(rmMatch[1]);
        return json({ ok: true });
      }

      // ---- Static assets ----
      if (req.method === "GET") {
        const res = await staticFile(path);
        if (res) return res;
      }

      return json({ error: "not found" }, 404);
    } catch (err) {
      return errorResponse(err);
    }
  };
}
