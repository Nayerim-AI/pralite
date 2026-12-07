/** Gateway: HTTP API + SSE + dashboard statis. Default hanya bind 127.0.0.1. */
import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import type { BeadStatus } from "./beads.ts";
import { parseWhen } from "./followups.ts";
import type { Harness } from "./harness.ts";

const DASH = join(import.meta.dir, "..", "dashboard");
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });

export function serve(h: Harness, port = h.cfg.port, hostname = "127.0.0.1") {
  const enc = new TextEncoder();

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
      void h.goals.start(g.id);
      return json(g, 201);
    }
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
    if ((r = p.match(/^\/api\/followups\/([\w-]+)\/cancel$/)) && m === "POST") {
      h.followups.cancel(r[1]);
      return json({ ok: true });
    }

    if (p === "/api/memory" && m === "POST") {
      const t = body.target === "user" ? "user" : "memory";
      if (body.op === "remove") return json(h.memory.remove(t, body.old));
      return json(h.memory.add(t, body.text));
    }
    return json({ error: "not found" }, 404);
  };

  const server = Bun.serve({
    port,
    hostname,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.startsWith("/api/")) {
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
  return server;
}
