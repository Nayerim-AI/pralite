/**
 * Gateway: HTTP API + SSE + dashboard statis.
 *
 * Keamanan (dashboard bisa menyuruh agen menjalankan shell, jadi API = akses eksekusi kode):
 * - Default bind 127.0.0.1. Bind ke alamat lain WAJIB token (dibuat otomatis kalau belum ada).
 * - Token: buka /?token=XXX sekali → cookie HttpOnly SameSite=Strict; atau header Authorization: Bearer.
 * - Anti CSRF: request yang mengubah data wajib Content-Type application/json dan Origin (kalau ada)
 *   harus sama dengan host dashboard.
 * - Anti DNS rebinding: tanpa token, header Host harus loopback / host yang diizinkan.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { timingSafeEqual } from "node:crypto";
import type { BeadStatus } from "./beads.ts";
import { parseWhen } from "./followups.ts";
import type { Harness } from "./harness.ts";
import { beadSteps, changedFiles, fileDiff, goalHasil, readWorkspaceFile } from "./notebook.ts";
import { parsePick } from "./providers/index.ts";
import {
  checkGalleryFiles,
  cloneGalleryItem,
  deleteGalleryItem,
  formatRecipeMarkdown,
  importGalleryItem,
  THEMING_AGENT_GUIDE,
} from "./themes.ts";

const DASH = join(import.meta.dir, "..", "dashboard");
const COOKIE = "pralite_token";
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });

export const isLoopback = (host: string) => ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host.toLowerCase());

/** Token gateway: config / env / file; dibuat otomatis kalau bind non-loopback. */
export function gatewayToken(h: Harness, host: string): string | undefined {
  const t = h.cfg.gateway.token ?? process.env.PRALITE_TOKEN;
  if (t) return t;
  const f = join(h.cfg.dataDir, "gateway-token");
  if (existsSync(f)) return readFileSync(f, "utf8").trim();
  if (isLoopback(host)) return undefined;
  const nt = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
  mkdirSync(h.cfg.dataDir, { recursive: true });
  writeFileSync(f, nt, { mode: 0o600 });
  return nt;
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function cookie(req: Request, name: string) {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
}

export function serve(h: Harness, port = h.cfg.port, hostname = h.cfg.gateway.host) {
  const enc = new TextEncoder();
  const token = gatewayToken(h, hostname);
  const allowedHosts = new Set([hostname, ...h.cfg.gateway.allowedHosts].map((x) => x.toLowerCase()));

  const authed = (req: Request) => {
    if (!token) return true;
    const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    const c = cookie(req, COOKIE);
    return (!!bearer && same(bearer, token)) || (!!c && same(c, token));
  };
  const hostOk = (req: Request) => {
    if (token) return true; // dengan token, DNS rebinding tidak punya cookie/token
    const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "").toLowerCase();
    return isLoopback(host) || allowedHosts.has(host);
  };
  /** Anti CSRF untuk request yang mengubah data */
  const csrfOk = (req: Request) => {
    if (req.method === "GET" || req.method === "HEAD") return true;
    if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return false;
    const origin = req.headers.get("origin");
    if (!origin) return true; // klien non-browser (curl, CLI)
    try {
      return new URL(origin).host.toLowerCase() === (req.headers.get("host") ?? "").toLowerCase();
    } catch {
      return false;
    }
  };

  const sse = () => {
    let off: (() => void) | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream({
      start(c) {
        const send = (s: string) => { try { c.enqueue(enc.encode(s)); } catch {} };
        send(`retry: 2000\n\n`);
        for (const e of h.bus.recent(80)) send(`data: ${JSON.stringify(e)}\n\n`);
        off = h.bus.on((e) => send(`data: ${JSON.stringify(e)}\n\n`));
        ping = setInterval(() => send(`: ping\n\n`), 15_000);
      },
      cancel() {
        off?.();
        clearInterval(ping);
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" } });
  };

  const api = async (req: Request, url: URL): Promise<Response> => {
    const p = url.pathname;
    const m = req.method;
    const body = m === "POST" || m === "PATCH" ? await req.json().catch(() => ({})) : {};
    let r: RegExpMatchArray | null;

    if (p === "/api/state") return json(h.state());
    if (p === "/api/events") return sse();

    if (p === "/api/goals" && m === "POST") {
      if (!body.title) return json({ error: "title wajib" }, 400);
      const g = h.goals.create({ title: body.title, criteria: body.criteria, check_cmd: body.check_cmd || undefined, budget_tokens: body.budget_tokens ? Number(body.budget_tokens) : undefined });
      if (body.model) h.goals.setModel(g.id, body.model);
      void h.goals.start(g.id);
      return json(g, 201);
    }
    if (p === "/api/models") return json({ current: h.state().model, providers: await h.provider.models(url.searchParams.has("refresh")) });
    if (p === "/api/model" && m === "POST") {
      h.setModel(parsePick(body.model));
      return json({ model: body.model ?? null });
    }
    if ((r = p.match(/^\/api\/goals\/([\w-]+)\/(model|instruct|steps)$/)) && m === "POST") {
      const [, id, act] = r;
      if (!h.goals.get(id)) return json({ error: "goal tidak ada" }, 404);
      if (act === "model") {
        h.goals.setModel(id, body.model || null);
        return json(h.goals.get(id));
      }
      const text = String(body.text ?? body.title ?? "").trim();
      if (!text) return json({ error: "teks wajib" }, 400);
      if (act === "instruct") return json(h.goals.instruct(id, text));
      return json(h.goals.insertStep(id, text, body.after || undefined), 201);
    }
    if ((r = p.match(/^\/api\/beads\/([\w.-]+)\/steps$/))) return json(beadSteps(h, r[1]));
    if ((r = p.match(/^\/api\/goals\/([\w-]+)\/hasil$/))) return json(goalHasil(h, r[1]));
    if (p === "/api/file") return json(readWorkspaceFile(h, url.searchParams.get("path") ?? ""));
    if (p === "/api/files") return json(changedFiles(h));
    if (p === "/api/files/diff") return json({ diff: fileDiff(h, url.searchParams.get("path") ?? "") });
    if ((r = p.match(/^\/api\/goals\/([\w-]+)\/(pause|resume|budget)$/)) && m === "POST") {
      const [, id, act] = r;
      if (act === "pause") h.goals.pause(id);
      if (act === "resume") void h.goals.resume(id);
      if (act === "budget") h.goals.setBudget(id, Number(body.budget_tokens));
      return json(h.goals.get(id));
    }

    if (p === "/api/beads" && m === "POST") return json(h.beads.create(body), 201);
    if ((r = p.match(/^\/api\/beads\/([\w.-]+)$/)) && m === "PATCH") {
      const b = body.status === "closed" ? h.beads.close(r[1], body.reason ?? "ditutup dari dashboard") : h.beads.update(r[1], { status: body.status as BeadStatus, priority: body.priority, note: body.note });
      h.watcher.wakeGoals();
      return json(b);
    }

    if ((r = p.match(/^\/api\/runs\/([\w-]+)\/messages$/))) {
      const rows = h.db.query("SELECT id, role, body, compacted, summary_of, created_at FROM messages WHERE run_id=? ORDER BY id").all(r[1]) as any[];
      return json(rows.map((x) => ({ ...x, body: JSON.parse(x.body) })));
    }
    if ((r = p.match(/^\/api\/runs\/([\w-]+)\/stop$/)) && m === "POST") {
      h.aborts.get(r[1])?.abort("stopped by user");
      return json({ ok: true });
    }

    if (p === "/api/followups" && m === "POST") {
      const f = h.followups.schedule({ dueAt: parseWhen(body.when ?? "15m"), note: body.note, goalId: body.goal_id || null, beadId: body.bead_id || null, by: "user" });
      return json(f, 201);
    }
    if ((r = p.match(/^\/api\/followups\/([\w-]+)\/(cancel|fire)$/)) && m === "POST") {
      if (r[2] === "cancel") h.followups.cancel(r[1]);
      else {
        h.followups.dueNow(r[1]);
        await h.scheduler.tick();
      }
      return json({ ok: true });
    }

    if (p === "/api/memory" && m === "POST") {
      const t = body.target === "user" ? "user" : "memory";
      if (body.op === "remove") return json(h.memory.remove(t, body.old));
      return json(h.memory.add(t, body.text));
    }

    if (p === "/api/look" && m === "GET") return json(h.look());
    if (p === "/api/look/guide" && m === "GET") return json({ guide: THEMING_AGENT_GUIDE });
    if (p === "/api/look/recipe" && m === "GET") {
      const kind = url.searchParams.get("kind");
      const id = url.searchParams.get("id") ?? "";
      const cat = h.lookCatalog();
      const item =
        kind === "theme" ? cat.themes.find((x) => x.id === id)
        : kind === "layout" ? cat.layouts.find((x) => x.id === id)
        : kind === "mod" ? cat.mods.find((x) => x.id === id)
        : undefined;
      if (!item || (kind !== "theme" && kind !== "layout" && kind !== "mod")) {
        return json({ error: "item tidak ditemukan" }, 404);
      }
      return json({ markdown: formatRecipeMarkdown(kind, item) });
    }
    if (p === "/api/look" && m === "POST") return json(h.updateLook(body));
    if (p === "/api/look/clone" && m === "POST") {
      if (!["theme", "layout", "mod"].includes(body.kind) || !body.id) return json({ error: "kind dan id wajib" }, 400);
      const res = cloneGalleryItem(h.lookDirs(), { kind: body.kind, id: body.id, as: body.as, scope: body.scope });
      h.notifyLookChanged("clone");
      return json({ ...res, look: h.look() }, 201);
    }
    if (p === "/api/look/import" && m === "POST") {
      if (!["theme", "layout", "mod"].includes(body.kind) || !body.data) return json({ error: "kind dan data wajib" }, 400);
      const res = importGalleryItem(h.lookDirs(), { kind: body.kind, data: body.data, id: body.id, scope: body.scope, overwrite: !!body.overwrite });
      h.notifyLookChanged("import");
      return json({ ...res, look: h.look() }, 201);
    }
    if (p === "/api/look/delete" && m === "POST") {
      if (!["theme", "layout", "mod"].includes(body.kind) || !body.id) return json({ error: "kind dan id wajib" }, 400);
      const res = deleteGalleryItem(h.lookDirs(), { kind: body.kind, id: body.id, scope: body.scope });
      h.notifyLookChanged("delete");
      return json({ ...res, look: h.look() });
    }
    if (p === "/api/look/check" && m === "POST") {
      return json(checkGalleryFiles(h.lookDirs()));
    }
    return json({ error: "not found" }, 404);
  };

  const server = Bun.serve({
    port,
    hostname,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (!hostOk(req)) return new Response("host tidak diizinkan", { status: 403 });

      // login sekali lewat ?token=
      const qt = url.searchParams.get("token");
      if (token && qt) {
        if (!same(qt, token)) return new Response("token salah", { status: 401 });
        return new Response(null, {
          status: 302,
          headers: { location: "/", "set-cookie": `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` },
        });
      }
      if (!authed(req)) {
        if (url.pathname.startsWith("/api/")) return json({ error: "butuh token" }, 401);
        return new Response("<h3>Pralite: butuh token.</h3><p>Buka URL yang dicetak saat <code>pralite serve</code> (berisi <code>?token=</code>).</p>", {
          status: 401,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }

      if (url.pathname.startsWith("/api/")) {
        if (!csrfOk(req)) return json({ error: "request ditolak (CSRF)" }, 403);
        try {
          return await api(req, url);
        } catch (e: any) {
          return json({ error: e?.message ?? String(e) }, 400);
        }
      }
      const rel = normalize(url.pathname === "/" ? "index.html" : url.pathname.slice(1));
      if (rel.startsWith("..")) return new Response("forbidden", { status: 403 });
      const f = join(DASH, rel);
      return existsSync(f) ? new Response(Bun.file(f)) : new Response("not found", { status: 404 });
    },
  });
  return Object.assign(server, { token });
}
