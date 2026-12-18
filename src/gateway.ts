/**
 * Gateway: HTTP API + SSE + dashboard statis.
 *
 * Keamanan (dashboard bisa menyuruh agen menjalankan shell, jadi API = akses eksekusi kode):
 * - Default bind 127.0.0.1. Bind ke alamat lain WAJIB token (dibuat otomatis kalau belum ada).
 * - Login: PIN 6–12 digit (`pralite pin set` / /login) atau token (`/?token=XXX` / Bearer).
 * - Anti CSRF: request yang mengubah data wajib Content-Type application/json dan Origin (kalau ada)
 *   harus sama dengan host dashboard.
 * - Anti DNS rebinding: tanpa autentikasi, header Host harus loopback / host yang diizinkan.
 */
import { setGroupSetting, setWaLimits, type GroupSetting } from "./wa-groups.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, normalize } from "node:path";
import type { BeadStatus } from "./beads.ts";
import { channelsReport, getChannelState, sessionTranscript } from "./channels.ts";
import { parseWhen } from "./followups.ts";
import type { Harness } from "./harness.ts";
import { renderLoginPage } from "./login-page.ts";
import { VERSION } from "./version.ts";
import {
  assistantDb, assistantItems, assistantModelInfo, chatPulse, chatSearch, chatSend, chatSessions, chatTranscript, delegationsReport, itemAction, outboxList, overview, setAssistantModel, systemEvents, systemInfo,
} from "./monitor.ts";
import { beadSteps, changedFiles, fileDiff, goalHasil, readWorkspaceFile } from "./notebook.ts";
import { checkPin, hashPin, LoginRateLimiter, resolvePin, sameText, signSessionCookie, verifySessionCookie } from "./pin.ts";
import { updateProfileDelegate, updateProfileModels } from "./profiles.ts";
import { routingReport, setChannelProfile } from "./assistant/routing.ts";
import { AuthStore } from "./providers/auth-store.ts";
import { runCalls, runMessages, usageReport, usageRuns } from "./usage.ts";
import { parsePick, pickToString } from "./providers/index.ts";
import {
  checkGalleryFiles,
  cloneGalleryItem,
  deleteGalleryItem,
  formatRecipeMarkdown,
  importGalleryItem,
  THEMING_AGENT_GUIDE,
} from "./themes.ts";
import {
  createWorkspaceDir,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  listWorkspaceDir,
  rawWorkspaceResponse,
  readEditorFile,
  renameWorkspaceEntry,
  searchWorkspace,
  uploadWorkspaceFile,
  workspaceInfo,
  writeEditorFile,
} from "./workspace.ts";
import {
  gitChanges,
  gitCommitDetail,
  gitCommitFileContent,
  gitCommitFileDiff,
  gitCommits,
  gitDiffDetail,
  gitFileAction,
  type DiffKind,
  type GitActionName,
} from "./workspace-git.ts";

const DASH = join(import.meta.dir, "..", "dashboard");
const TOKEN_COOKIE = "pralite_token";
const SESSION_COOKIE = "pralite_session";
const COOKIE_OPTS = "HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000";
/** versi sesi untuk login token (sesi PIN memakai versi hash PIN, jadi ganti PIN = semua sesi PIN gugur) */
const TOKEN_SESSION = "token";
/** CSP dashboard: tanpa script inline / handler on*= — markdown atau konten agen yang lolos tidak bisa menjalankan JS */
export const DASHBOARD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // cuaca di Pixel Office
  "connect-src 'self' https://ipapi.co https://api.open-meteo.com",
  "frame-src 'self' blob: data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
const SECURITY_HEADERS = { "content-security-policy": DASHBOARD_CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY" };
/** body maksimal untuk request sebelum login */
const LOGIN_BODY_MAX = 4096;
const json = (d: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json", ...extra } });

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

function gatewaySecret(h: Harness, token?: string): string {
  if (token) return token;
  const f = join(h.cfg.dataDir, "gateway-secret");
  if (existsSync(f)) return readFileSync(f, "utf8").trim();
  const ns = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
  mkdirSync(h.cfg.dataDir, { recursive: true });
  writeFileSync(f, ns, { mode: 0o600 });
  return ns;
}

const STARTED_AT = Date.now();
/**
 * /healthz tanpa login, untuk monitor (uptime-kuma, cron, systemd timer). Tidak berisi rahasia/isi kerja:
 * cuma "proses ini hidup" + umur heartbeat proses asisten.
 */
function healthz(h: Harness): Response {
  let assistant: { alive: boolean; age_s: number } | null = null;
  try {
    const hb = getChannelState(assistantDb(h), "assistant");
    if (hb) assistant = { alive: hb.status === "online" && Date.now() - hb.at < 120_000, age_s: Math.round((Date.now() - hb.at) / 1000) };
  } catch {}
  return json({ ok: true, version: VERSION, uptime_s: Math.round((Date.now() - STARTED_AT) / 1000), assistant }, 200, { "cache-control": "no-store" });
}

function cookie(req: Request, name: string) {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
}

export function serve(h: Harness, port = h.cfg.port, hostname = h.cfg.gateway.host) {
  const enc = new TextEncoder();
  const token = gatewayToken(h, hostname);
  const store = new AuthStore(h.cfg.authFile);
  const limiter = new LoginRateLimiter();
  const allowedHosts = new Set([hostname, ...h.cfg.gateway.allowedHosts].map((x) => x.toLowerCase()));
  let cachedSecret: string | undefined = token;
  const secret = () => (cachedSecret ??= gatewaySecret(h, token));
  const pinState = () => resolvePin(h.cfg, store);

  const authed = (req: Request) => {
    const pin = pinState();
    if (!token && !pin.enabled) return true;
    if (token) {
      const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
      if (bearer && sameText(bearer, token)) return true;
      // cookie berisi sesi bertanda tangan, bukan token mentah (token tidak ikut terkirim di tiap request HTTP)
      if (verifySessionCookie(cookie(req, SESSION_COOKIE), secret(), TOKEN_SESSION)) return true;
    }
    if (pin.enabled) {
      const sc = cookie(req, SESSION_COOKIE);
      if (verifySessionCookie(sc, secret(), pin.version)) return true;
    }
    return false;
  };
  const hostOk = (req: Request) => {
    if (token || pinState().enabled) return true; // dengan token/PIN, DNS rebinding tidak punya kredensial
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
    const body = ["POST", "PATCH", "PUT", "DELETE"].includes(m) ? await req.json().catch(() => ({})) : {};
    let r: RegExpMatchArray | null;

    if (p === "/api/state") return json(h.state());
    if (p === "/api/events") return sse();

    if (p === "/api/goals" && m === "POST") {
      if (!body.title) return json({ error: "title wajib" }, 400);
      const g = h.goals.create({
        title: body.title, criteria: body.criteria, check_cmd: body.check_cmd || undefined, profile: body.profile || undefined,
        budget_tokens: body.budget_tokens ? Number(body.budget_tokens) : undefined, budget_usd: body.budget_usd ? Number(body.budget_usd) : undefined,
        model: body.model || undefined,
      });
      void h.goals.start(g.id);
      return json(g, 201);
    }
    if (p === "/api/models")
      return json({
        current: h.state().model,
        effort: h.state().effort,
        assistant: assistantModelInfo(h),
        providers: await h.provider.models(url.searchParams.has("refresh")),
        profiles: h.state().profiles,
      });
    if (p === "/api/model" && m === "POST") {
      if (body.model != null && typeof body.model !== "string") return json({ error: "model harus string atau null" }, 400);
      h.setModel(parsePick(body.model));
      return json({ model: h.state().model });
    }
    if (p === "/api/effort" && m === "POST") {
      if (body.effort != null && typeof body.effort !== "string") return json({ error: "effort harus string atau null" }, 400);
      try {
        h.setEffort(body.effort ?? null);
      } catch (e: any) {
        return json({ error: e?.message ?? String(e) }, 400);
      }
      return json({ effort: h.state().effort });
    }
    if (p === "/api/assistant/model" && m === "POST") {
      if (body.model != null && typeof body.model !== "string") return json({ error: "model harus string atau null" }, 400);
      return json(setAssistantModel(h, body.model ?? null));
    }
    if (p === "/api/usage") return json(h.usageSince(Date.now() - Number(url.searchParams.get("days") ?? 1) * 864e5));
    if (p === "/api/usage/report") return json(usageReport(h, { days: Number(url.searchParams.get("days") ?? 7), source: url.searchParams.get("source") }));
    if (p === "/api/usage/runs")
      return json(usageRuns(h, { days: Number(url.searchParams.get("days") ?? 7), source: url.searchParams.get("source"), model: url.searchParams.get("model"), limit: Number(url.searchParams.get("limit") ?? 100) }));
    if ((r = p.match(/^\/api\/usage\/runs\/([^/]+)\/([\w-]+)$/))) {
      const src = decodeURIComponent(r[1]);
      return json({ calls: runCalls(h, src, r[2]), messages: runMessages(h, src, r[2]) });
    }
    if (p === "/api/channels") return json(channelsReport(h, { host: hostname, port: server.port }));
    if (p === "/api/whatsapp/group" && m === "POST") {
      const mode = body.mode == null || body.mode === "" ? null : String(body.mode);
      try {
        setGroupSetting(h.cfg.homeDir, String(body.id ?? ""), mode as GroupSetting | null);
      } catch (e: any) {
        return json({ error: e?.message ?? String(e) }, 400);
      }
      h.bus.emit("whatsapp.group_mode", {}, { group: body.id, mode });
      return json(channelsReport(h, { host: hostname, port: server.port }));
    }
    if (p === "/api/whatsapp/limits" && m === "POST") {
      try {
        setWaLimits(h.cfg.homeDir, body ?? {});
      } catch (e: any) {
        return json({ error: e?.message ?? String(e) }, 400);
      }
      h.bus.emit("whatsapp.limits", {}, body ?? {});
      return json(channelsReport(h, { host: hostname, port: server.port }));
    }
    if ((r = p.match(/^\/api\/channels\/sessions\/([\w-]+)$/))) return json(sessionTranscript(h, r[1]));
    if (p === "/api/profiles") return json(h.state().profiles);
    if (p === "/api/assistant/routing") return json(routingReport(h.cfg));
    if (p === "/api/assistant/routing/channel" && m === "POST") {
      if (body.profile != null && typeof body.profile !== "string") return json({ error: "profile harus string atau null" }, 400);
      try {
        setChannelProfile(h.cfg, String(body.channel ?? ""), body.profile || null);
      } catch (e: any) {
        return json({ error: e?.message ?? String(e) }, 400);
      }
      h.bus.emit("assistant.routing", {}, { channel: body.channel, profile: body.profile || null });
      return json(routingReport(h.cfg));
    }
    if ((r = p.match(/^\/api\/profiles\/([\w-]+)\/delegate$/)) && m === "POST") {
      const list = (v: unknown, k: string) => {
        if (v == null) return null;
        if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new Error(`${k} harus array string atau null`);
        return v as string[];
      };
      try {
        const policy = body.policy === null ? null : { workspaces: list(body.workspaces, "workspaces"), profiles: list(body.profiles, "profiles") };
        updateProfileDelegate(h.cfg, r[1], policy);
      } catch (e: any) {
        return json({ error: e?.message ?? String(e) }, 400);
      }
      h.bus.emit("assistant.routing", {}, { profile: r[1], delegate: true });
      return json(routingReport(h.cfg));
    }
    if ((r = p.match(/^\/api\/profiles\/([\w-]+)\/model$/)) && m === "POST") {
      const patch: Record<string, string | null> = {};
      if ("effort" in body) {
        if (body.effort != null && typeof body.effort !== "string") return json({ error: "effort harus string atau null" }, 400);
        patch.effort = body.effort || null;
      }
      for (const key of ["main", "summarize", "classify"] as const) {
        if (!(key in body)) continue;
        const v = body[key];
        if (v === null || v === "") { patch[key] = null; continue; }
        if (typeof v !== "string") return json({ error: `models.${key} harus string atau null` }, 400);
        const pick = parsePick(v);
        if (!pick || !pick.model) return json({ error: `models.${key} harus format "provider/model"` }, 400);
        h.provider.validatePick(pick);
        patch[key] = pickToString(pick);
      }
      let updated;
      try {
        updated = updateProfileModels(h.cfg, r[1], patch);
      } catch (e: any) {
        return json({ error: e?.message ?? String(e) }, 400);
      }
      h.bus.emit("model.changed", {}, { scope: "profile", profile: updated.name, models: updated.models ?? {} });
      return json({ name: updated.name, mode: updated.mode, description: updated.description, tools: updated.tools ?? null, models: updated.models ?? {}, effort: updated.effort ?? null });
    }

    // ---- pantauan: beranda, chat asisten, item asisten, sistem
    const sp = url.searchParams;
    if (p === "/api/overview") return json(overview(h, { host: hostname, port: server.port }));
    if (p === "/api/whatsnew") {
      const { whatsNew } = await import("./whatsnew.ts");
      return json(whatsNew({ since: sp.get("since"), limit: Math.min(Number(sp.get("limit") ?? 3) || 3, 20) }));
    }
    if (p === "/api/chat/pulse") return json(chatPulse(h));
    if (p === "/api/chat/sessions") return json(chatSessions(h, { channel: sp.get("channel"), chat: sp.get("chat"), days: Number(sp.get("days") ?? 0) || undefined, limit: Number(sp.get("limit") ?? 200) }));
    if (p === "/api/chat/search") return json(chatSearch(h, sp.get("q") ?? ""));
    if (p === "/api/chat/send" && m === "POST") return json(chatSend(h, body), 201);
    if (p === "/api/chat/outbox") return json(outboxList(h));
    if ((r = p.match(/^\/api\/chat\/sessions\/([\w-]+)$/))) return json(chatTranscript(h, r[1]));
    if (p === "/api/assistant/items" && m === "GET") return json(assistantItems(h));
    if (p === "/api/assistant/items" && m === "POST") return json(itemAction(h, body));
    if (p === "/api/assistant/delegations") return json(delegationsReport(h));
    if (p === "/api/memory" && m === "GET") {
      const mem = h.memory.forProfile(sp.get("profile") || h.cfg.goal.defaultProfile, sp.get("project") !== "0");
      const targets = sp.get("project") === "0" ? (["user", "profile"] as const) : (["user", "profile", "project"] as const);
      return json({ profile: sp.get("profile") || h.cfg.goal.defaultProfile, usage: mem.usage(), entries: Object.fromEntries(targets.map((t) => [t, mem.entries(t)])) });
    }
    if (p === "/api/system/events") return json(systemEvents(h, { level: sp.get("level"), source: sp.get("source"), limit: Number(sp.get("limit") ?? 300) }));
    if (p === "/api/system/info") return json(systemInfo(h));
    if ((r = p.match(/^\/api\/goals\/([\w-]+)\/(model|instruct|steps|profile)$/)) && m === "POST") {
      const [, id, act] = r;
      if (!h.goals.get(id)) return json({ error: "goal tidak ada" }, 404);
      if (act === "model") {
        h.goals.setModel(id, body.model || null);
        return json(h.goals.get(id));
      }
      if (act === "profile") {
        h.goals.setProfile(id, String(body.profile ?? ""));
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

    // ---- workspace inspector & code editor APIs
    if (p === "/api/fs/info" && m === "GET") return json(workspaceInfo(h));
    if (p === "/api/fs/list" && m === "GET") return json(listWorkspaceDir(h, sp.get("path") ?? "", sp.get("hidden") === "1"));
    if (p === "/api/fs/search" && m === "GET") {
      const mode = sp.get("mode") === "content" ? "content" : "files";
      return json(searchWorkspace(h, sp.get("q") ?? "", mode, sp.get("hidden") === "1"));
    }
    if (p === "/api/fs/read" && m === "GET") return json(readEditorFile(h, sp.get("path") ?? ""));
    if (p === "/api/fs/raw" && m === "GET") return rawWorkspaceResponse(h, sp.get("path") ?? "", sp.get("download") === "1");
    if (p === "/api/fs/write" && m === "POST") {
      const res = writeEditorFile(h, {
        path: String(body.path ?? ""),
        content: body.content,
        expectedHash: body.expectedHash ?? null,
        force: Boolean(body.force),
      });
      return "conflict" in res ? json(res, 409) : json(res);
    }
    if (p === "/api/fs/create" && m === "POST") return json(createWorkspaceFile(h, String(body.path ?? ""), typeof body.content === "string" ? body.content : ""), 201);
    if (p === "/api/fs/mkdir" && m === "POST") return json(createWorkspaceDir(h, String(body.path ?? "")), 201);
    if (p === "/api/fs/rename" && m === "POST") return json(renameWorkspaceEntry(h, String(body.from ?? ""), String(body.to ?? "")));
    if (p === "/api/fs/delete" && m === "POST") return json(deleteWorkspaceEntry(h, String(body.path ?? "")));
    if (p === "/api/fs/upload" && m === "POST") {
      return json(uploadWorkspaceFile(h, { directory: body.directory, filename: body.filename, contentBase64: body.contentBase64, overwrite: Boolean(body.overwrite) }), 201);
    }

    if (p === "/api/git/changes" && m === "GET") {
      const mode = sp.get("mode") === "branch" ? "branch" : "working";
      return json(gitChanges(h, { mode, base: sp.get("base") || undefined }));
    }
    if (p === "/api/git/diff" && m === "GET") {
      const mode = sp.get("mode") === "branch" ? "branch" : "working";
      return json(gitDiffDetail(h, {
        path: sp.get("path") ?? "",
        kind: (sp.get("kind") as DiffKind) || undefined,
        mode,
        base: sp.get("base") || undefined,
      }));
    }
    if (p === "/api/git/action" && m === "POST") {
      return json(gitFileAction(h, {
        action: body.action as GitActionName,
        path: body.path,
        expectedSize: typeof body.expectedSize === "number" ? body.expectedSize : undefined,
        expectedMtimeMs: typeof body.expectedMtimeMs === "number" ? body.expectedMtimeMs : undefined,
      }));
    }
    if (p === "/api/git/commits" && m === "GET") {
      return json(gitCommits(h, {
        head: sp.get("head") || undefined,
        offset: Number(sp.get("offset") ?? 0),
        limit: Number(sp.get("limit") ?? 30),
      }));
    }
    if (p === "/api/git/commit" && m === "GET") return json(gitCommitDetail(h, sp.get("sha") ?? ""));
    if (p === "/api/git/commit/diff" && m === "GET") return json(gitCommitFileDiff(h, sp.get("sha") ?? "", sp.get("path") ?? ""));
    if (p === "/api/git/commit/file" && m === "GET") return json(gitCommitFileContent(h, sp.get("sha") ?? "", sp.get("path") ?? ""));
    if ((r = p.match(/^\/api\/goals\/([\w-]+)\/(pause|resume|budget|cancel)$/)) && m === "POST") {
      const [, id, act] = r;
      if (!h.goals.get(id)) return json({ error: "goal tidak ada" }, 404);
      if (act === "cancel") return json(h.goals.cancel(id, body.reason ? String(body.reason) : undefined));
      if (act === "pause") h.goals.pause(id);
      if (act === "resume") void h.goals.resume(id);
      if (act === "budget") h.goals.setBudget(id, Number(body.budget_tokens), body.budget_usd === undefined ? undefined : body.budget_usd === null || body.budget_usd === "" ? null : Number(body.budget_usd));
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
      const f = h.followups.schedule({ dueAt: parseWhen(body.when ?? "15m", h.cfg.timezone), note: body.note, goalId: body.goal_id || null, beadId: body.bead_id || null, by: "user" });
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
      const mem = h.memory.forProfile(body.profile || h.cfg.goal.defaultProfile);
      if (body.op === "remove") return json(mem.remove(body.target, body.old));
      return json(mem.add(body.target, body.text));
    }

    if (p === "/api/auth/pin" && m === "GET") {
      const pin = pinState();
      return json({ enabled: pin.enabled, source: pin.source, editable: pin.source === null || pin.source === "store", tokenEnabled: !!token });
    }
    if (p === "/api/auth/pin" && m === "POST") {
      const cur = pinState();
      if (cur.source === "config" || cur.source === "env") {
        return json({ error: `PIN diatur lewat ${cur.source}; ubah dari sana untuk mengganti` }, 400);
      }
      if (body.op === "clear") {
        store.update((d) => { delete d.gatewayPin; });
        return json({ enabled: false }, 200, { "set-cookie": `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
      }
      const rec = hashPin(body.pin);
      store.update((d) => { d.gatewayPin = rec; });
      const next = pinState();
      const ses = signSessionCookie(secret(), next.version);
      return json({ enabled: true }, 200, { "set-cookie": `${SESSION_COOKIE}=${encodeURIComponent(ses)}; ${COOKIE_OPTS}` });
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
    // koneksi diam diputus (klien tanpa login tidak bisa menahan socket selamanya); SSE dikecualikan per request
    idleTimeout: 120,
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/healthz") return healthz(h);
      if (url.pathname === "/api/events") srv.timeout(req, 0);
      if (!hostOk(req)) return new Response("host tidak diizinkan", { status: 403 });
      const pin = pinState();
      const authRequired = !!token || pin.enabled;
      const clientIp = srv.requestIP(req)?.address ?? "local";

      // login sekali lewat ?token=
      const qt = url.searchParams.get("token");
      if (token && qt) {
        const wait = limiter.check(clientIp);
        if (wait > 0) return new Response("terlalu banyak percobaan", { status: 429, headers: { "retry-after": String(wait) } });
        if (!sameText(qt, token)) {
          const w = limiter.fail(clientIp);
          return w > 0
            ? new Response("terlalu banyak percobaan", { status: 429, headers: { "retry-after": String(w) } })
            : new Response("token salah", { status: 401 });
        }
        limiter.ok(clientIp);
        const headers = new Headers({ location: "/" });
        headers.append("set-cookie", `${SESSION_COOKIE}=${encodeURIComponent(signSessionCookie(secret(), TOKEN_SESSION))}; ${COOKIE_OPTS}`);
        headers.append("set-cookie", `${TOKEN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
        return new Response(null, { status: 302, headers });
      }

      if (url.pathname === "/login" && req.method === "GET") {
        if (!authRequired || authed(req)) return new Response(null, { status: 302, headers: { location: "/" } });
        const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
        return new Response(renderLoginPage({ pinEnabled: pin.enabled, tokenEnabled: !!token, workspace: h.cfg.workspace, nonce }), {
          status: 200,
          headers: {
            ...SECURITY_HEADERS,
            "content-security-policy": DASHBOARD_CSP.replace("script-src 'self'", `script-src 'nonce-${nonce}'`),
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
          },
        });
      }

      if (url.pathname === "/api/login" && req.method === "POST") {
        if (!csrfOk(req)) return json({ error: "request ditolak (CSRF)" }, 403);
        const wait = limiter.check(clientIp);
        if (wait > 0) return json({ error: `Terlalu banyak percobaan. Coba lagi dalam ${wait} detik.` }, 429, { "retry-after": String(wait) });
        if (Number(req.headers.get("content-length") ?? 0) > LOGIN_BODY_MAX) return json({ error: "request terlalu besar" }, 413);
        const raw = await req.text().catch(() => "");
        if (raw.length > LOGIN_BODY_MAX) return json({ error: "request terlalu besar" }, 413);
        let body: any = {};
        try { body = JSON.parse(raw); } catch {}
        if (typeof body?.pin === "string") {
          if (!pin.enabled) return json({ error: "PIN belum diatur di server." }, 401);
          if (!checkPin(body.pin, pin)) {
            const w = limiter.fail(clientIp);
            if (w > 0) return json({ error: `Terlalu banyak percobaan PIN. Coba lagi dalam ${w} detik.` }, 429, { "retry-after": String(w) });
            return json({ error: "PIN salah." }, 401);
          }
          limiter.ok(clientIp);
          const ses = signSessionCookie(secret(), pin.version);
          return json({ ok: true }, 200, { "set-cookie": `${SESSION_COOKIE}=${encodeURIComponent(ses)}; ${COOKIE_OPTS}` });
        }
        if (typeof body?.token === "string") {
          if (!token || !sameText(body.token.trim(), token)) {
            const w = limiter.fail(clientIp);
            if (w > 0) return json({ error: `Terlalu banyak percobaan. Coba lagi dalam ${w} detik.` }, 429, { "retry-after": String(w) });
            return json({ error: "Token salah." }, 401);
          }
          limiter.ok(clientIp);
          return json({ ok: true }, 200, { "set-cookie": `${SESSION_COOKIE}=${encodeURIComponent(signSessionCookie(secret(), TOKEN_SESSION))}; ${COOKIE_OPTS}` });
        }
        return json({ error: "PIN atau token wajib diisi." }, 400);
      }

      if (url.pathname === "/api/logout" && req.method === "POST") {
        if (!csrfOk(req)) return json({ error: "request ditolak (CSRF)" }, 403);
        const headers = new Headers({ "content-type": "application/json" });
        headers.append("set-cookie", `${TOKEN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
        headers.append("set-cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
      }

      if (!authed(req)) {
        if (url.pathname.startsWith("/api/")) return json({ error: "butuh autentikasi" }, 401);
        if (req.method === "GET" && (req.headers.get("accept") ?? "").includes("text/html")) {
          return new Response(null, { status: 302, headers: { location: "/login", "cache-control": "no-store" } });
        }
        return new Response("<h3>Pralite: butuh autentikasi.</h3><p>Masuk lewat <a href=\"/login\">/login</a> atau buka URL dengan <code>?token=</code>.</p>", {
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
      if (!existsSync(f)) return new Response("not found", { status: 404 });
      // Ensure HTML/JS/CSS dashboard updates take effect immediately across restarts without stale browser cache
      const cacheControl = /\.(?:ttf|woff2?|png|jpg|svg)$/i.test(rel)
        ? "public, max-age=86400"
        : "no-store, must-revalidate";
      const headers: Record<string, string> = { "cache-control": cacheControl, "x-content-type-options": "nosniff" };
      if (rel.endsWith(".html")) Object.assign(headers, SECURITY_HEADERS);
      return new Response(Bun.file(f), { headers });
    },
  });
  return Object.assign(server, { token, pinEnabled: () => pinState().enabled });
}
