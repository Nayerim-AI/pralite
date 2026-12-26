/**
 * Data pantauan dashboard: chat asisten (Telegram / terminal / dashboard), item asisten
 * (reminder, todo, catatan), delegasi, beranda, dan log sistem lintas proses.
 *
 * DB asisten milik proses `pralite assistant`; proses serve membukanya lewat usageSources
 * (WAL, aman dibaca bersamaan). Tulisan dari dashboard: item (lewat kelas Items, sama dengan
 * asisten) dan outbox (diambil + dikirim oleh proses asisten, jadi riwayat sesi tetap utuh).
 */
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Crons, cronView, listScripts, scriptsDir } from "./assistant/crons.ts";
import { fireAt, Items, previewEvents, type Item } from "./assistant/items.ts";
import { describeOffset, describeRepeat, parseAlerts } from "./recur.ts";
import { channelsReport } from "./channels.ts";
import { ensureOutbox, hasFts, kvGet, type DB } from "./db.ts";
import type { Harness } from "./harness.ts";
import { writeAtomic } from "./memory.ts";
import { canonicalModel, costUsd, priceFor } from "./pricing.ts";
import { loadProfile, updateProfileModels } from "./profiles.ts";
import { parsePick, pickToString } from "./providers/index.ts";
import { fmtLocal, lastBoundary } from "./time.ts";
import { assistantDir, usageReport, usageSources } from "./usage.ts";
import { allowedChatIds, canAccessChat, getUser, parseUserChatId, userChatId, type AuthActor } from "./users.ts";
import { effectiveWaAllowNumbers } from "./wa-groups.ts";

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "akses ditolak") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function assistantDb(h: Harness): DB | undefined {
  return usageSources(h).find((s) => s.kind === "assistant")?.db;
}
function mustAsst(h: Harness): DB {
  const db = assistantDb(h);
  if (!db) throw new Error("DB asisten belum ada — jalankan `pralite assistant` sekali");
  return db;
}

const hasTable = (db: DB, name: string) => !!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const hasCol = (db: DB, table: string, col: string) => !!db.query(`SELECT 1 FROM pragma_table_info('${table}') WHERE name=?`).get(col);

const channelOf = (s: { channel?: string | null; chat_id: string }) =>
  s.channel ?? (s.chat_id === "cli" ? "cli" : s.chat_id === "web" ? "dashboard" : s.chat_id.startsWith("usr:") ? "mobile" : s.chat_id.startsWith("dc:") ? "discord" : s.chat_id.startsWith("wa:") ? (s.chat_id.endsWith("@g.us") ? "whatsapp_group" : "whatsapp") : "telegram");

/** chat_id yang boleh menerima pesan dari dashboard/mobile: Telegram (angka), terminal, dashboard, user mobile, thread/DM Discord, WhatsApp */
export const CHAT_ID_RE = /^(-?\d+|cli|web|usr:[a-z0-9][a-z0-9_-]{1,31}|dc:\d+|wa:\d+@(s\.whatsapp\.net|lid)|wa:[\d-]+@g\.us)$/;

function parseKvChat(db: DB, chatId: string): { name?: string | null; username?: string | null; type?: string | null } | null {
  try {
    const v = JSON.parse(kvGet(db, `chat:${chatId}`) ?? "null");
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** peta gid WhatsApp (`123@g.us`) → nama grup dari `wa:gname:*` dan status `channel:whatsapp` */
function waGroupSubjects(db: DB): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const wa = JSON.parse(kvGet(db, "channel:whatsapp") ?? "null");
    if (Array.isArray(wa?.groups)) {
      for (const g of wa.groups) {
        if (typeof g?.id === "string" && typeof g?.subject === "string" && g.subject.trim()) map.set(g.id, g.subject.trim());
      }
    }
  } catch {}
  try {
    for (const r of db.query("SELECT k, v FROM kv WHERE k LIKE 'wa:gname:%'").all() as { k: string; v: string }[]) {
      const sub = String(r.v ?? "").trim();
      if (sub) map.set(r.k.slice("wa:gname:".length), sub);
    }
  } catch {}
  return map;
}

const stripGroupSuffix = (name: string) => name.replace(/\s*\(grup\)\s*$/i, "").trim();
const isGenericWaGroupName = (name: string) => /^grup(?:\s+whatsapp)?\s+[\d-]+$/i.test(name.trim());

/** informasi lengkap asal platform & grup/chat sebuah item (reminder, todo, catatan) */
export interface ItemSource {
  platform: "telegram" | "whatsapp" | "discord" | "dashboard" | "mobile" | "cli";
  platform_label: string;
  channel: string;
  scope_type: "group" | "private" | "channel" | "default";
  name: string;
  username: string | null;
  chat_id: string | null;
  delivery?: {
    platform: string;
    platform_label: string;
    channel: string;
    name: string;
    chat_id: string;
  } | null;
}

export function itemSource(
  db: DB,
  chatId: string | null | undefined,
  h: Harness,
  opts: { waGroups?: Map<string, string>; includeDefaultDelivery?: boolean } = {},
): ItemSource {
  const waGroups = opts.waGroups;
  if (!chatId) {
    let delivery: ItemSource["delivery"] = null;
    if (opts.includeDefaultDelivery !== false) {
      const tgUser = h.cfg.telegram?.allowUsers?.[0]?.trim();
      const waNum = effectiveWaAllowNumbers(h.cfg).map((n) => n.replace(/\D/g, "")).find(Boolean);
      const defId = tgUser || (waNum ? `wa:${waNum}@s.whatsapp.net` : null);
      if (defId) {
        const d = itemSource(db, defId, h, { waGroups, includeDefaultDelivery: false });
        delivery = { platform: d.platform, platform_label: d.platform_label, channel: d.channel, name: d.name, chat_id: defId };
      }
    }
    return { platform: "dashboard", platform_label: "Dashboard", channel: "dashboard", scope_type: "default", name: "Pribadi", username: null, chat_id: null, delivery };
  }
  if (chatId === "cli") return { platform: "cli", platform_label: "Terminal", channel: "cli", scope_type: "private", name: "Terminal", username: null, chat_id: "cli" };
  if (chatId === "web") return { platform: "dashboard", platform_label: "Dashboard", channel: "dashboard", scope_type: "private", name: "Chat dashboard", username: null, chat_id: "web" };
  const uid = parseUserChatId(chatId);
  if (uid) {
    const u = getUser(h.cfg.homeDir, uid);
    return { platform: "mobile", platform_label: "Mobile", channel: "mobile", scope_type: "private", name: u?.name ?? uid, username: uid, chat_id: chatId };
  }
  if (chatId.startsWith("wa:")) {
    const jid = chatId.slice(3);
    const kv = parseKvChat(db, chatId);
    if (jid.endsWith("@g.us")) {
      const rawKvName = kv?.name ? stripGroupSuffix(kv.name) : "";
      const kvValid = rawKvName && !isGenericWaGroupName(rawKvName) ? rawKvName : "";
      const subject = (kvGet(db, `wa:gname:${jid}`) ?? "").trim() || waGroups?.get(jid)?.trim() || kvValid || jid.split("@")[0];
      return { platform: "whatsapp", platform_label: "WhatsApp", channel: "whatsapp_group", scope_type: "group", name: subject, username: null, chat_id: chatId };
    }
    const user = jid.split("@")[0];
    const phone = jid.endsWith("@s.whatsapp.net") ? `+${user}` : user;
    const contact = kv?.name?.trim() || "";
    return {
      platform: "whatsapp",
      platform_label: "WhatsApp",
      channel: "whatsapp",
      scope_type: "private",
      name: contact || phone,
      username: contact && jid.endsWith("@s.whatsapp.net") ? phone : null,
      chat_id: chatId,
    };
  }
  if (chatId.startsWith("dc:")) {
    const kv = parseKvChat(db, chatId);
    const rawName = kv?.name?.trim() || chatId.slice(3);
    const isCh = rawName.startsWith("#");
    return { platform: "discord", platform_label: "Discord", channel: "discord", scope_type: isCh ? "channel" : "private", name: rawName, username: null, chat_id: chatId };
  }
  const kv = parseKvChat(db, chatId);
  const isChannel = kv?.type === "channel";
  const isGroup = kv?.type === "group" || kv?.type === "supergroup" || chatId.startsWith("-");
  const name = kv?.name?.trim() || (kv?.username ? `@${kv.username}` : chatId);
  return {
    platform: "telegram",
    platform_label: "Telegram",
    channel: "telegram",
    scope_type: isChannel ? "channel" : isGroup ? "group" : "private",
    name,
    username: kv?.username ?? null,
    chat_id: chatId,
  };
}

/** label chat: nama Telegram (disimpan bot), terminal, dashboard, atau user mobile */
export function chatLabel(db: DB, chatId: string, homeDir?: string): { name: string; username: string | null } {
  if (chatId === "cli") return { name: "terminal", username: null };
  if (chatId === "web") return { name: "dashboard", username: null };
  const uid = parseUserChatId(chatId);
  if (uid) {
    const u = homeDir ? getUser(homeDir, uid) : undefined;
    return { name: u?.name ?? uid, username: uid };
  }
  if (chatId.startsWith("dc:") || chatId.startsWith("wa:")) {
    const v = parseKvChat(db, chatId);
    if (chatId.startsWith("wa:") && chatId.endsWith("@g.us")) {
      const gid = chatId.slice(3);
      const sub = (kvGet(db, `wa:gname:${gid}`) ?? "").trim() || waGroupSubjects(db).get(gid) || "";
      if (v?.name && !isGenericWaGroupName(stripGroupSuffix(v.name))) return { name: v.name, username: null };
      if (sub) return { name: `${sub} (grup)`, username: null };
      if (v?.name) return { name: v.name, username: null };
      return { name: `grup WhatsApp ${gid.split("@")[0]}`, username: null };
    }
    if (v?.name) return { name: v.name, username: null };
    if (chatId.startsWith("wa:")) {
      const user = chatId.slice(3).split("@")[0];
      return { name: chatId.endsWith("@lid") ? `WhatsApp ${user}` : `WhatsApp +${user}`, username: null };
    }
    return { name: `Discord ${chatId.slice(3)}`, username: null };
  }
  const v = parseKvChat(db, chatId);
  if (v?.name || v?.username) return { name: v.name ?? `@${v.username}`, username: v.username ?? null };
  return { name: `chat ${chatId}`, username: null };
}

/** "[Sen 08/12 10:00 WIB] teks" → teks (stempel waktu yang ditambahkan asisten ke prompt) */
export const stripStamp = (s: string) =>
  s.replace(/^\[[^\]\n]{0,40}\d{2}:\d{2}[^\]\n]{0,12}\]\s/, "").replace(/^\[Kejadian di luar chat[\s\S]*?\]\n/, "");
const text = (c: unknown) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((x: any) => x?.text ?? "").join("") : c == null ? "" : String(c));

// ---------------------------------------------------------------- chat

export interface ChatQuery { channel?: string | null; chat?: string | null; limit?: number; days?: number }

/** daftar sesi chat (terbaru dulu) + pratinjau pesan terakhir */
export function chatSessions(h: Harness, q: ChatQuery = {}, actor?: AuthActor) {
  const db = assistantDb(h);
  if (!db || !hasTable(db, "chat_sessions")) return { found: !!db, sessions: [], chats: [] };
  const allowed = actor ? allowedChatIds(actor) : null;
  if (allowed !== null && !allowed.length) return { found: true, sessions: [], chats: [] };
  if (q.chat && allowed !== null && !allowed.includes(q.chat)) throw new ForbiddenError("akses ke chat ini ditolak");
  const ch = hasCol(db, "chat_sessions", "channel");
  const since = q.days ? Date.now() - q.days * 864e5 : 0;
  const whereParts = ["s.last_at >= ?"];
  const args: any[] = [since];
  if (q.chat) {
    whereParts.push("s.chat_id = ?");
    args.push(q.chat);
  } else if (allowed !== null) {
    whereParts.push(`s.chat_id IN (${allowed.map(() => "?").join(",")})`);
    args.push(...allowed);
  }
  args.push(Math.min(q.limit ?? 200, 1000));
  const rows = db
    .query(
      `SELECT s.id, s.chat_id, ${ch ? "s.channel" : "NULL channel"}, s.run_id, s.started_at, s.last_at, s.closed_at, s.close_reason, s.summary,
        (SELECT COUNT(*) FROM messages m WHERE m.run_id=s.run_id AND m.role IN ('user','assistant') AND m.summary_of IS NULL AND json_extract(m.body,'$.content') <> '') n,
        (SELECT body FROM messages m WHERE m.run_id=s.run_id AND m.role IN ('user','assistant') AND m.summary_of IS NULL AND json_extract(m.body,'$.content') <> '' ORDER BY m.id DESC LIMIT 1) last_body,
        (SELECT COALESCE(SUM(cost_usd),0) FROM llm_calls c WHERE c.run_id=s.run_id) cost,
        (SELECT COALESCE(SUM(tokens_in+tokens_out+tokens_cache_read+tokens_cache_write),0) FROM llm_calls c WHERE c.run_id=s.run_id) tokens,
        (SELECT provider||'/'||model FROM llm_calls c WHERE c.run_id=s.run_id ORDER BY c.id DESC LIMIT 1) model
       FROM chat_sessions s WHERE ${whereParts.join(" AND ")} ORDER BY s.last_at DESC LIMIT ?`,
    )
    .all(...args) as any[];
  const labels = new Map<string, ReturnType<typeof chatLabel>>();
  const label = (id: string) => labels.get(id) ?? (labels.set(id, chatLabel(db, id, h.cfg.homeDir)), labels.get(id)!);
  let sessions = rows.map((r) => {
    let last: { role: string; text: string } | null = null;
    try {
      const b = JSON.parse(r.last_body);
      last = { role: b.role, text: (b.role === "user" ? stripStamp(text(b.content)) : text(b.content)).slice(0, 160) };
    } catch {}
    const { last_body, ...rest } = r;
    return { ...rest, channel: channelOf(r), open: !r.closed_at, last, chat: label(r.chat_id) };
  });
  if (q.channel) sessions = sessions.filter((s) => s.channel === q.channel);
  const chats = [...new Set(rows.map((r) => r.chat_id))].map((id) => ({ id, ...label(id), channel: channelOf(rows.find((r) => r.chat_id === id)) }));
  return { found: true, sessions, chats };
}

export interface ChatItem {
  id: number | string;
  kind: "user" | "assistant" | "summary" | "tool" | "outbox" | "action" | "notice";
  text: string;
  at: number;
  compacted?: boolean;
  tools?: { id: string; name: string; args: string; result: string | null }[];
  range?: string;
  mode?: string;
  status?: string;
  error?: string | null;
  via?: string;
}

/** pesan run → item tampilan: hasil tool ditempel ke panggilannya, stempel waktu dibuang */
export function chatItems(rows: { id: number; body: string | any; compacted: number; summary_of: string | null; created_at: string }[]): ChatItem[] {
  const out: ChatItem[] = [];
  const calls = new Map<string, NonNullable<ChatItem["tools"]>[number]>();
  for (const m of rows) {
    const b = typeof m.body === "string" ? JSON.parse(m.body) : m.body;
    const at = Date.parse(m.created_at);
    const compacted = !!m.compacted;
    if (m.summary_of) { out.push({ id: m.id, kind: "summary", text: text(b.content), at, range: m.summary_of, compacted }); continue; }
    if (b.role === "user") out.push({ id: m.id, kind: "user", text: stripStamp(text(b.content)), at, compacted });
    else if (b.role === "assistant") {
      const tools = (b.toolCalls ?? []).map((c: any) => ({ id: c.id, name: c.name, args: String(c.args ?? "").slice(0, 2000), result: null as string | null }));
      for (const t of tools) calls.set(t.id, t);
      if (!text(b.content).trim() && !tools.length) continue;
      out.push({ id: m.id, kind: "assistant", text: text(b.content), at, compacted, tools });
    } else if (b.role === "tool") {
      const t = calls.get(b.toolCallId);
      if (t) t.result = text(b.content).slice(0, 3000);
      else out.push({ id: m.id, kind: "tool", text: `${b.name}: ${text(b.content).slice(0, 3000)}`, at, compacted });
    }
  }
  return out;
}

/** transkrip satu sesi + pesan outbox dashboard di rentang waktunya */
export function chatTranscript(h: Harness, sessionId: string, actor?: AuthActor) {
  const db = mustAsst(h);
  const s = db.query("SELECT * FROM chat_sessions WHERE id=?").get(sessionId) as any;
  if (!s) throw new Error("sesi tidak ada");
  if (actor && !canAccessChat(actor, s.chat_id)) throw new ForbiddenError("akses ke sesi chat ini ditolak");
  const rows = db.query("SELECT id, body, compacted, summary_of, created_at FROM messages WHERE run_id=? ORDER BY id").all(s.run_id) as any[];
  const items = chatItems(rows);
  if (hasTable(db, "outbox")) {
    const next = db.query("SELECT started_at FROM chat_sessions WHERE chat_id=? AND started_at > ? ORDER BY started_at LIMIT 1").get(s.chat_id, s.started_at) as any;
    const ob = db
      .query("SELECT * FROM outbox WHERE chat_id=? AND created_at >= ? AND created_at < ? ORDER BY id")
      .all(s.chat_id, s.started_at - 60_000, next?.started_at ?? 8.64e15) as any[];
    for (const o of ob) {
      // ask yang sudah diproses sudah muncul sebagai pesan user biasa; tampilkan yang belum/gagal + semua "send"
      if (o.mode === "new") continue;
      // kabar proaktif asisten (delegasi selesai, pertanyaan agen, dll.) → tampil sebagai pesan asisten
      if (o.mode === "notify") {
        items.push({ id: `ob${o.id}`, kind: "notice", text: o.reply ?? o.text, at: o.created_at });
        continue;
      }
      // tombol konfirmasi delegasi → tampil sebagai hasil tombolnya
      if (o.mode === "action") {
        const pick = o.text.startsWith("dlg:ok") ? "✅ Jalankan" : "❌ Batal";
        items.push({ id: `ob${o.id}`, kind: "action", text: o.status === "done" ? `${pick} → ${o.reply ?? ""}` : o.status === "failed" ? `${pick} gagal: ${o.error ?? ""}` : `${pick} — diproses…`, at: o.created_at, status: o.status });
        continue;
      }
      // yang sedang diproses juga sudah tercatat sebagai pesan user begitu run mulai → jangan tampil dobel
      if (o.mode === "ask" && (o.status === "done" || o.status === "processing")) {
        const u = items.find((i) => i.kind === "user" && !i.via && i.text === o.text && i.at >= o.created_at - 5000);
        if (u) u.via = o.source ?? "dashboard";
        if (u || o.status === "done") continue;
      }
      items.push({ id: `ob${o.id}`, kind: "outbox", text: o.text, at: o.created_at, mode: o.mode, status: o.status, error: o.error, ...(o.source ? { via: o.source } : {}) });
    }
    items.sort((a, b) => a.at - b.at);
  }
  const calls = db.query("SELECT provider, model, tokens_in tin, tokens_out tout, tokens_cache_read tcr, tokens_cache_write tcw, cost_usd cost FROM llm_calls WHERE run_id=?").all(s.run_id) as any[];
  let cost = 0, tokens = 0;
  for (const c of calls) {
    tokens += c.tin + c.tout + c.tcr + c.tcw;
    const price = c.cost ? null : priceFor(h.cfg, c.provider, c.model ? canonicalModel(c.model) : c.model);
    cost += c.cost || (price ? costUsd(price, { input: c.tin, output: c.tout, cacheRead: c.tcr, cacheWrite: c.tcw }) : 0);
  }
  const { system, ...rest } = s;
  // asisten sedang memproses giliran di sesi ini (run jalan, atau pesan dashboard/Discord masih antre)
  const run = db.query("SELECT status, heartbeat_at FROM runs WHERE id=?").get(s.run_id) as { status: string; heartbeat_at: number } | null;
  const busy = (run?.status === "running" && Date.now() - (run.heartbeat_at ?? 0) < 60_000) || items.some((i) => i.kind === "outbox" && (i.status === "pending" || i.status === "processing"));
  // delegasi dari chat ini yang menunggu tombol konfirmasi (kartu bertombol di dashboard)
  const confirm = s.closed_at || !hasTable(db, "delegations")
    ? []
    : (db.query("SELECT id, title, criteria, check_cmd, workspace, profile, created_at FROM delegations WHERE chat_id=? AND status='pending_confirm' ORDER BY created_at").all(s.chat_id) as any[]);
  // pertanyaan agen untuk delegasi dari chat ini → kartu di sesi TERBARU chat itu (dijawab di tempat user berada)
  const latest = (db.query("SELECT id FROM chat_sessions WHERE chat_id=? ORDER BY started_at DESC LIMIT 1").get(s.chat_id) as any)?.id;
  const questions = latest === s.id ? delegationQuestions(h, db, s.chat_id) : [];
  return {
    session: { ...rest, channel: channelOf(s), open: !s.closed_at, chat: chatLabel(db, s.chat_id), calls: calls.length, tokens, cost, systemChars: system?.length ?? 0, busy },
    items,
    confirm,
    questions,
    neighbors: {
      prev: (db.query("SELECT id FROM chat_sessions WHERE chat_id=? AND started_at < ? ORDER BY started_at DESC LIMIT 1").get(s.chat_id, s.started_at) as any)?.id ?? null,
      next: (db.query("SELECT id FROM chat_sessions WHERE chat_id=? AND started_at > ? ORDER BY started_at LIMIT 1").get(s.chat_id, s.started_at) as any)?.id ?? null,
    },
  };
}

/** pertanyaan terbuka dari goal hasil delegasi chat ini (dibaca dari DB workspace tujuan) */
function delegationQuestions(h: Harness, db: DB, chatId: string) {
  if (!hasTable(db, "delegations")) return [];
  const rows = db.query("SELECT id, title, workspace, path, goal_id FROM delegations WHERE chat_id=? AND status='created' AND goal_id IS NOT NULL ORDER BY created_at DESC LIMIT 20").all(chatId) as any[];
  const out: any[] = [];
  for (const d of rows) {
    try {
      const wdb = d.path === h.cfg.workspace ? h.db : wsDbRead(join(d.path, ".pralite", "pralite.db"));
      const g = wdb?.query("SELECT id, title, question FROM goals WHERE id=?").get(d.goal_id) as any;
      const q = g?.question ? JSON.parse(g.question) : null;
      if (q?.text) out.push({ goal_id: g.id, title: d.title, workspace: d.workspace, text: q.text, options: q.options ?? [], at: q.at });
    } catch {}
  }
  return out;
}
const wsDbs = new Map<string, Database>();
function wsDbRead(file: string): Database | undefined {
  if (!existsSync(file)) return undefined;
  let d = wsDbs.get(file);
  if (!d) wsDbs.set(file, (d = new Database(file, { readonly: true })));
  return d;
}

/** penanda perubahan (untuk polling ringan dashboard) */
export function chatPulse(h: Harness) {
  const db = assistantDb(h);
  if (!db || !hasTable(db, "chat_sessions")) return { key: "none", lastAt: null };
  const r = db.query("SELECT (SELECT COALESCE(MAX(id),0) FROM messages) m, (SELECT COALESCE(MAX(last_at),0) FROM chat_sessions) l, (SELECT COUNT(*) FROM chat_sessions WHERE closed_at IS NULL) o").get() as any;
  const ob = hasTable(db, "outbox") ? (db.query("SELECT COALESCE(MAX(id),0) i, COUNT(*) FILTER (WHERE status IN ('pending','processing')) p, COALESCE(MAX(done_at),0) d FROM outbox").get() as any) : { i: 0, p: 0, d: 0 };
  const qp = kvGet(db, "chat:qpulse") ?? "0";
  return { key: `${r.m}.${r.l}.${r.o}.${ob.i}.${ob.p}.${ob.d}.${qp}`, lastMsg: r.m, lastAt: r.l || null, open: r.o, pending: ob.p };
}

/** pencarian riwayat chat (FTS5, fallback LIKE) */
export function chatSearch(h: Harness, q: string, limit = 40, actor?: AuthActor) {
  const db = mustAsst(h);
  const allowed = actor ? allowedChatIds(actor) : null;
  if (allowed !== null && !allowed.length) return [];
  const words = q.split(/\s+/).map((w) => w.replace(/["*]/g, "")).filter(Boolean);
  if (!words.length) return [];
  let rows: any[];
  if (hasFts(db)) {
    const match = words.map((w) => `"${w}"*`).join(" ");
    try {
      rows = db.query("SELECT snippet(chat_fts, 0, char(1), char(2), '…', 16) snip, role, session_id, at FROM chat_fts WHERE chat_fts MATCH ? ORDER BY at DESC LIMIT ?").all(match, limit * 2) as any[];
    } catch {
      rows = [];
    }
  } else {
    rows = (db
      .query("SELECT m.body, s.id session_id, m.created_at FROM messages m JOIN chat_sessions s ON s.run_id=m.run_id WHERE m.role IN ('user','assistant') AND m.body LIKE ? ORDER BY m.id DESC LIMIT ?")
      .all(`%${words.join(" ")}%`, limit * 2) as any[]).map((r) => {
      const b = JSON.parse(r.body);
      return { snip: text(b.content).slice(0, 200), role: b.role, session_id: r.session_id, at: Date.parse(r.created_at) };
    });
  }
  const ses = new Map<string, any>();
  const out: any[] = [];
  for (const r of rows) {
    if (!ses.has(r.session_id)) ses.set(r.session_id, db.query("SELECT chat_id, channel, started_at FROM chat_sessions WHERE id=?").get(r.session_id));
    const s = ses.get(r.session_id);
    if (allowed !== null && (!s || !allowed.includes(s.chat_id))) continue;
    out.push({ ...r, snip: r.role === "user" ? stripStamp(r.snip) : r.snip, at: Number(r.at), chat: s ? chatLabel(db, s.chat_id, h.cfg.homeDir) : null, channel: s ? channelOf(s) : null });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * pesan dari dashboard (atau Discord, source="discord") → outbox (diproses proses asisten).
 * fresh=true: tutup sesi lama dulu (tombol "chat baru"), lalu pesan ini membuka sesi baru.
 * mode "action" = tombol konfirmasi delegasi (teks dlg:ok:<id> | dlg:no:<id>).
 */
export function chatSend(h: Harness, body: { chat_id?: string; mode?: string; text?: string; fresh?: boolean }, source?: "discord", actor?: AuthActor) {
  const db = mustAsst(h);
  const t = String(body.text ?? "").trim();
  let chat = String(body.chat_id ?? "").trim();
  if (!chat && actor && actor.role !== "owner") {
    chat = actor.scopes.personalSpace ? userChatId(actor.id) : (actor.scopes.groups[0] ?? "");
  }
  const mode = body.mode === "send" ? "send" : body.mode === "new" ? "new" : body.mode === "action" ? "action" : "ask";
  if (!t) throw new Error("teks wajib");
  if (mode === "action" && !/^dlg:(ok|no):dlg_[\w-]+$/.test(t)) throw new Error("aksi tidak dikenal");
  if (t.length > 8000) throw new Error("teks terlalu panjang (maks 8000)");
  if (!CHAT_ID_RE.test(chat)) throw new Error("chat_id tidak valid");
  if (actor && !canAccessChat(actor, chat)) throw new ForbiddenError("akses kirim ke chat ini ditolak");
  if (actor && actor.role !== "owner" && mode === "send") throw new ForbiddenError("kirim langsung hanya untuk pemilik");
  if (mode === "send" && !/^(-?\d+|wa:.+)$/.test(chat)) throw new Error("kirim langsung hanya untuk chat Telegram/WhatsApp");
  ensureOutbox(db);
  const ins = db.query("INSERT INTO outbox (chat_id, mode, text, status, created_at, source) VALUES (?,?,?,'pending',?,?)");
  if (body.fresh && mode === "ask") ins.run(chat, "new", "/new", Date.now() - 1, source ?? null);
  const r = ins.run(chat, mode, t, Date.now(), source ?? null);
  return db.query("SELECT * FROM outbox WHERE id=?").get(Number(r.lastInsertRowid));
}

export function outboxList(h: Harness, limit = 30) {
  const db = assistantDb(h);
  if (!db || !hasTable(db, "outbox")) return [];
  return db.query("SELECT * FROM outbox ORDER BY id DESC LIMIT ?").all(limit);
}

// ---------------------------------------------------------------- item asisten

export function assistantItems(h: Harness, actor?: AuthActor, chatFilter?: string | null) {
  const db = assistantDb(h);
  if (!db || !hasTable(db, "items")) return { found: !!db, reminders: [], sent: [], todos: [], todosDone: [], notes: [], targets: [] };
  const allowed = actor ? allowedChatIds(actor) : null;
  if (allowed !== null && !allowed.length) return { found: true, reminders: [], sent: [], todos: [], todosDone: [], notes: [], targets: [] };
  let scopeClause = "";
  let scopeArgs: string[] = [];
  if (chatFilter) {
    if (allowed !== null && !allowed.includes(chatFilter)) throw new ForbiddenError("akses ke ruang item ini ditolak");
    if (chatFilter === "private" && allowed === null) {
      scopeClause = " AND (chat_id IS NULL OR (chat_id NOT LIKE 'wa:%@g.us' AND chat_id NOT LIKE 'usr:%'))";
    } else {
      scopeClause = " AND chat_id = ?";
      scopeArgs = [chatFilter];
    }
  } else if (allowed !== null) {
    scopeClause = ` AND chat_id IN (${allowed.map(() => "?").join(",")})`;
    scopeArgs = [...allowed];
  }
  const q = (sql: string) => db.query(sql).all(...scopeArgs) as any[];
  const waGroups = waGroupSubjects(db);
  const srcCache = new Map<string, ItemSource>();
  const sourceOf = (chatId: string | null | undefined) => {
    const key = chatId ?? "";
    let s = srcCache.get(key);
    if (!s) {
      s = itemSource(db, chatId, h, { waGroups, includeDefaultDelivery: allowed === null });
      srcCache.set(key, s);
    }
    return s;
  };
  const parseMeta = (raw: unknown) => {
    if (typeof raw !== "string" || !raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  };
  const withSource = (r: any) => ({ ...r, source: sourceOf(r.chat_id), ...(r.meta ? { group_meta: parseMeta(r.meta) } : {}) });
  // label manusia + alert berikutnya dihitung di server supaya dashboard tidak perlu parser RRULE
  const label = (r: any) => {
    const out: any = { ...r, source: sourceOf(r.chat_id), ...(r.meta ? { group_meta: parseMeta(r.meta) } : {}), repeat_label: r.repeat ? describeRepeat(r.repeat) : "", alerts_label: "" };
    try { out.alerts_label = parseAlerts(r.alerts).list.map((o) => `${describeOffset(o)} sebelum`).join(", "); } catch {}
    try {
      if (r.due_at != null && r.alerts != null) {
        const f = fireAt({ ...r, alerts_sent: r.alerts_sent ?? 0 });
        if (f != null && f < r.due_at) out.next_alert = f;
      }
      if (r.due_at != null && (r.status === "pending" || r.status === "sending")) out.upcoming = previewEvents({ ...r, alerts_sent: r.alerts_sent ?? 0, fired: r.fired ?? 0 }, 4);
    } catch {}
    return out;
  };
  const reminders = q(`SELECT * FROM items WHERE kind='reminder' AND status IN ('pending','sending')${scopeClause} ORDER BY due_at`).map(label);
  const sent = q(`SELECT * FROM items WHERE kind='reminder' AND status IN ('sent','done','cancelled')${scopeClause} ORDER BY updated_at DESC LIMIT 40`).map(label);
  const todos = q(`SELECT * FROM items WHERE kind='todo' AND status='pending'${scopeClause} ORDER BY created_at DESC`).map(withSource);
  const todosDone = q(`SELECT * FROM items WHERE kind='todo' AND status IN ('done','cancelled')${scopeClause} ORDER BY updated_at DESC LIMIT 40`).map(withSource);
  const notes = q(`SELECT * FROM items WHERE kind='note' AND status <> 'cancelled'${scopeClause} ORDER BY created_at DESC LIMIT 300`).map(withSource);

  // daftar ruang/tujuan yang dikenal (untuk dropdown target buat item di dashboard) — tetap patuh isolasi RBAC
  const targetIds = new Set<string>();
  const addTarget = (id: string | null | undefined) => {
    if (!id || !CHAT_ID_RE.test(id)) return;
    if (allowed !== null && !allowed.includes(id)) return;
    targetIds.add(id);
  };
  for (const it of [...reminders, ...sent, ...todos, ...todosDone, ...notes]) addTarget(it.chat_id);
  if (allowed !== null) {
    for (const id of allowed) addTarget(id);
  } else {
    for (const u of h.cfg.telegram?.allowUsers ?? []) addTarget(String(u).trim());
    for (const c of h.cfg.telegram?.allowChats ?? []) addTarget(String(c).trim());
    for (const n of effectiveWaAllowNumbers(h.cfg)) {
      const digits = String(n).replace(/\D/g, "");
      if (digits) addTarget(`wa:${digits}@s.whatsapp.net`);
    }
    for (const gid of waGroups.keys()) addTarget(`wa:${gid}`);
    if (hasTable(db, "chat_sessions")) {
      try {
        for (const r of db.query("SELECT DISTINCT chat_id FROM chat_sessions ORDER BY last_at DESC LIMIT 40").all() as { chat_id: string }[]) addTarget(r.chat_id);
      } catch {}
    }
  }
  const targets = [...targetIds]
    .map((id) => sourceOf(id))
    .sort((a, b) => a.platform_label.localeCompare(b.platform_label) || (a.scope_type === "group" ? 1 : 0) - (b.scope_type === "group" ? 1 : 0) || a.name.localeCompare(b.name));

  return { found: true, reminders, sent, todos, todosDone, notes, targets };
}

/** aksi item dari dashboard: create | update | done | cancel | snooze | reopen */
export function itemAction(h: Harness, body: any, actor?: AuthActor) {
  const items = new Items(mustAsst(h));
  const tz = h.cfg.timezone;
  const str = (v: unknown) => (v == null || v === "" ? undefined : String(v));
  const assertItemAccess = (id: string) => {
    const it = items.must(id);
    if (actor && actor.role !== "owner" && (!it.chat_id || !canAccessChat(actor, it.chat_id))) {
      throw new ForbiddenError("akses ke item ini ditolak");
    }
    return it;
  };
  // asisten perlu tahu ubahan dari dashboard (lihat Items.note)
  const noted = (it: Item, verb: string) => {
    if (it.kind !== "note") items.note(it.chat_id ?? h.cfg.telegram?.allowUsers?.[0], `🖥 user ${verb} ${it.kind} "${it.title}" dari dashboard${it.kind === "reminder" && it.status === "pending" && it.due_at ? ` (jadwal ${fmtLocal(it.due_at, tz)})` : ""} (${it.id})`);
    return it;
  };
  switch (body.op) {
    case "create": {
      const title = str(body.title)?.trim();
      if (!title) throw new Error("judul wajib");
      let chatId = str(body.chat_id);
      if (actor && actor.role !== "owner") {
        if (chatId) {
          if (!canAccessChat(actor, chatId)) throw new ForbiddenError("akses buat item di ruang ini ditolak");
        } else {
          chatId = actor.scopes.personalSpace ? userChatId(actor.id) : actor.scopes.groups[0];
          if (!chatId) throw new ForbiddenError("tidak ada ruang yang diizinkan untuk membuat item");
        }
      }
      if (body.kind === "reminder") {
        const due = Number(body.due_at);
        if (!Number.isFinite(due) || due <= 0) throw new Error("waktu reminder wajib");
        return items.addReminder({ title, dueAt: due, tz, repeat: str(body.repeat) ?? null, alerts: str(body.alerts) ?? null, body: str(body.body), chatId: chatId ?? null });
      }
      if (body.kind === "todo") return items.addTodo({ title, body: str(body.body), tags: str(body.tags), chatId: chatId ?? null });
      if (body.kind === "note") return items.addNote({ title, body: str(body.body), tags: str(body.tags), chatId: chatId ?? null });
      throw new Error("kind harus reminder | todo | note");
    }
    case "update": {
      const existing = assertItemAccess(body.id);
      if (existing.kind === "note") {
        return items.updateNote(body.id, {
          title: body.title === undefined ? undefined : String(body.title ?? ""),
          body: body.body === undefined ? undefined : String(body.body ?? ""),
          tags: body.tags === undefined ? undefined : String(body.tags ?? ""),
        });
      }
      const f: Parameters<Items["update"]>[1] = { title: str(body.title), body: body.body === undefined ? undefined : String(body.body ?? ""), progress: str(body.progress), tags: str(body.tags) };
      if (body.due_at !== undefined) {
        f.due_at = Number(body.due_at);
        if (existing.kind === "reminder" && (existing.status === "sent" || existing.status === "done") && f.due_at > Date.now()) f.status = "pending";
      }
      if (body.repeat !== undefined) f.repeat = str(body.repeat) ?? null;
      if (body.alerts !== undefined) f.alerts = str(body.alerts) ?? null;
      return noted(items.update(body.id, f), "mengubah");
    }
    case "done": assertItemAccess(body.id); return noted(items.update(body.id, { status: "done" }), "menandai selesai");
    case "cancel": {
      const existing = assertItemAccess(body.id);
      return existing.kind === "note" ? items.deleteNote(body.id) : noted(items.update(body.id, { status: "cancelled" }), "membatalkan");
    }
    case "reopen": assertItemAccess(body.id); return noted(items.update(body.id, { status: "pending" }), "membuka lagi");
    case "snooze": assertItemAccess(body.id); return noted(items.snooze(body.id, Number(body.minutes) || 10), "menunda");
  }
  throw new Error("op tidak dikenal");
}

// ---------------------------------------------------------------- delegasi

const wsHandles = new WeakMap<Harness, Map<string, DB>>();
function workspaceDb(h: Harness, path: string): DB | undefined {
  if (path === h.cfg.workspace) return h.db;
  const cache = wsHandles.get(h) ?? new Map<string, DB>();
  wsHandles.set(h, cache);
  if (cache.has(path)) return cache.get(path);
  const f = join(path, ".pralite", "pralite.db");
  if (!existsSync(f)) return undefined;
  try {
    const db = new Database(f, { readonly: true });
    db.exec("PRAGMA busy_timeout=3000;");
    cache.set(path, db);
    return db;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------- cron (khusus pemilik; lihat assistant/crons.ts)

export function cronsReport(h: Harness) {
  const db = assistantDb(h);
  const base = { scripts: listScripts(h.cfg), scripts_dir: scriptsDir(h.cfg), timezone: h.cfg.timezone };
  if (!db) return { found: false, crons: [], ...base };
  const crons = new Crons(db, h.cfg);
  const waGroups = waGroupSubjects(db);
  return { found: true, crons: crons.list().map((c) => ({ ...cronView(crons, c), source: itemSource(db, c.chat_id, h, { waGroups }) })), ...base };
}

/** create | update | run | delete */
export function cronAction(h: Harness, body: any) {
  const crons = new Crons(mustAsst(h), h.cfg);
  const str = (v: unknown) => (v === undefined ? undefined : String(v ?? "").trim());
  const chatId = str(body.chat_id);
  if (chatId && !CHAT_ID_RE.test(chatId)) throw new Error(`tujuan "${chatId}" tidak dikenal (mis. dc:<id channel/thread>, ID Telegram, wa:<nomor>@s.whatsapp.net)`);
  const f = { name: str(body.name), script: str(body.script), schedule: str(body.schedule), chatId, enabled: typeof body.enabled === "boolean" ? body.enabled : undefined };
  const id = String(body.id ?? "");
  if (body.op === "create") return cronView(crons, crons.add({ ...f, name: f.name ?? "", script: f.script ?? "", schedule: f.schedule ?? "" }));
  if (body.op === "update") return cronView(crons, crons.update(id, f));
  if (body.op === "run") return cronView(crons, crons.request(id));
  if (body.op === "delete") return { id: crons.remove(id).id, deleted: true };
  throw new Error("op harus create | update | run | delete");
}

export function delegationsReport(h: Harness, limit = 50) {
  const db = assistantDb(h);
  if (!db || !hasTable(db, "delegations")) return [];
  const rows = db.query("SELECT * FROM delegations ORDER BY created_at DESC LIMIT ?").all(limit) as any[];
  return rows.map((d) => {
    let goal = null;
    if (d.goal_id) {
      try {
        goal = workspaceDb(h, d.path)?.query("SELECT id, title, status, result, last_error, used_tokens, budget_tokens, used_cost_usd, updated_at FROM goals WHERE id=?").get(d.goal_id) ?? null;
      } catch {}
    }
    return { ...d, goal, local: d.path === h.cfg.workspace };
  });
}

// ---------------------------------------------------------------- log sistem

const NOISE = new Set(["tool.start", "tool.end", "llm.response", "llm.request", "llm.delta"]);
const isError = (type: string, data: any) => /error|failed|stalled|aborted/.test(type) || data?.status === "failed" || data?.ok === false;

export function systemEvents(h: Harness, opts: { level?: string | null; source?: string | null; limit?: number } = {}) {
  const limit = Math.min(opts.limit ?? 200, 1000);
  const out: any[] = [];
  const errors: Record<string, string> = {};
  for (const s of usageSources(h)) {
    if (opts.source && opts.source !== "all" && s.id !== opts.source) continue;
    try {
      const rows = s.db
        .query(
          opts.level === "error"
            ? "SELECT * FROM events WHERE type LIKE '%error%' OR type LIKE '%failed%' OR type LIKE '%stalled%' OR (type='goal.status' AND data LIKE '%\"failed\"%') ORDER BY id DESC LIMIT ?"
            : `SELECT * FROM events WHERE type NOT IN (${[...NOISE].map((t) => `'${t}'`).join(",")}) ORDER BY id DESC LIMIT ?`,
        )
        .all(limit) as any[];
      for (const r of rows) {
        let data: any;
        try { data = r.data ? JSON.parse(r.data) : undefined; } catch { data = r.data; }
        out.push({ ...r, data, source: s.id, sourceLabel: s.label, error: isError(r.type, data) });
      }
    } catch (e: any) {
      errors[s.id] = e?.message ?? String(e);
    }
  }
  out.sort((a, b) => b.ts.localeCompare(a.ts));
  return { events: out.slice(0, limit), sources: usageSources(h).map((s) => ({ id: s.id, label: s.label, error: errors[s.id] })) };
}

const SECRET = /token|secret|password|passwd|apikey|api_key|key$|pin/i;
/** config aktif tanpa rahasia */
export function redactConfig(v: unknown, key = ""): unknown {
  if (SECRET.test(key) && v != null && typeof v !== "object") return "••••";
  if (Array.isArray(v)) return v.map((x) => redactConfig(x));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactConfig(x, k)]));
  return v;
}

export interface AssistantModelInfo {
  model: string | null;
  settingsModel: string | null;
  profile: string;
  profileModel: string | null;
  summarizeModel: string | null;
  sameWorkspace: boolean;
}

const realPath = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const assistantSettingsPath = (h: Harness) => join(assistantDir(h), ".pralite", "settings.json");

function readJsonObj(file: string): Record<string, any> {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}; } catch { return {}; }
}

function assistantProfileName(h: Harness): string {
  const localCfg = readJsonObj(join(assistantDir(h), "pralite.config.json"));
  return typeof localCfg?.assistant?.profile === "string" && localCfg.assistant.profile ? localCfg.assistant.profile : h.cfg.assistant.profile;
}

/** Info model aktif untuk proses asisten (gabungan settings asisten + profile asisten). */
export function assistantModelInfo(h: Harness): AssistantModelInfo {
  const sameWorkspace = realPath(h.cfg.workspace) === realPath(assistantDir(h));
  const settingsModel = sameWorkspace ? h.state().model : (readJsonObj(assistantSettingsPath(h)).model ?? null);
  const profile = assistantProfileName(h);
  let profileModel: string | null = null;
  let summarizeModel: string | null = null;
  try {
    const p = loadProfile(h.cfg, profile);
    profileModel = p.models?.main ?? null;
    summarizeModel = p.models?.summarize ?? null;
  } catch {}
  return {
    model: profileModel ?? settingsModel ?? null,
    settingsModel: settingsModel ?? null,
    profile,
    profileModel,
    summarizeModel,
    sameWorkspace,
  };
}

/** Ganti model default asisten dan hapus override profile.models.main jika ada agar pilihan langsung berlaku. */
export function setAssistantModel(h: Harness, rawModel?: string | null): AssistantModelInfo {
  const pick = parsePick(rawModel);
  h.provider.validatePick(pick);
  const normalized = pickToString(pick);
  const sameWorkspace = realPath(h.cfg.workspace) === realPath(assistantDir(h));
  if (sameWorkspace) {
    h.setModel(pick);
  } else {
    const file = assistantSettingsPath(h);
    const cur = readJsonObj(file);
    if (normalized) cur.model = normalized;
    else delete cur.model;
    writeAtomic(file, JSON.stringify(cur, null, 2));
    h.bus.emit("model.changed", {}, { scope: "assistant", model: normalized });
  }
  const profile = assistantProfileName(h);
  try {
    const p = loadProfile(h.cfg, profile);
    if (p.models?.main) updateProfileModels(h.cfg, p.name, { main: null });
  } catch {}
  return assistantModelInfo(h);
}

export function systemInfo(h: Harness) {
  const st = h.state();
  const { pricing, ...cfg } = h.cfg as any;
  return {
    version: st.version,
    owner: st.owner,
    uptimeSec: st.uptimeSec,
    process: st.process,
    pid: process.pid,
    bun: Bun.version,
    platform: `${process.platform}/${process.arch}`,
    workspace: st.workspace,
    providers: st.providers,
    model: st.model,
    assistantModel: assistantModelInfo(h),
    profiles: st.profiles,
    sources: usageSources(h).map((s) => ({ id: s.id, label: s.label, kind: s.kind, path: s.path })),
    config: redactConfig(cfg),
    pricedModels: Object.keys(pricing ?? {}).length,
  };
}

// ---------------------------------------------------------------- beranda

export function overview(h: Harness, listen: { host?: string; port?: number } = {}) {
  const st = h.state();
  const conn = channelsReport(h, listen);
  const usage = (() => { try { return usageReport(h, { days: 1 }).totals; } catch { return null; } })();
  const db = assistantDb(h);
  const now = Date.now();
  const dayStart = lastBoundary(now, h.cfg.timezone, 0);

  let reminders: any[] = [], todos = 0, notes = 0, chatToday = 0, msgsToday = 0;
  let recentMsgs: any[] = [];
  if (db && hasTable(db, "items")) {
    const waGroups = waGroupSubjects(db);
    reminders = (db.query("SELECT id, title, due_at, repeat, status, chat_id FROM items WHERE kind='reminder' AND status IN ('pending','sending') ORDER BY due_at LIMIT 8").all() as any[]).map((r) => ({
      ...r,
      source: itemSource(db, r.chat_id, h, { waGroups }),
    }));
    const c = db.query("SELECT SUM(kind='todo' AND status='pending') t, SUM(kind='note' AND status<>'cancelled') n FROM items").get() as any;
    todos = c?.t ?? 0;
    notes = c?.n ?? 0;
  }
  if (db && hasTable(db, "chat_sessions")) {
    chatToday = (db.query("SELECT COUNT(*) n FROM chat_sessions WHERE last_at >= ?").get(dayStart) as any).n;
    msgsToday = (db.query("SELECT COUNT(*) n FROM messages m JOIN chat_sessions s ON s.run_id=m.run_id WHERE m.role='user' AND m.summary_of IS NULL AND m.created_at >= ?").get(new Date(dayStart).toISOString()) as any).n;
    recentMsgs = (db
      .query("SELECT m.id, m.body, m.created_at, s.id session_id, s.chat_id, s.channel FROM messages m JOIN chat_sessions s ON s.run_id=m.run_id WHERE m.role IN ('user','assistant') AND m.summary_of IS NULL AND json_extract(m.body,'$.content') <> '' ORDER BY m.id DESC LIMIT 12")
      .all() as any[]).map((r) => {
      const b = JSON.parse(r.body);
      return { kind: "chat", at: Date.parse(r.created_at), role: b.role, text: (b.role === "user" ? stripStamp(text(b.content)) : text(b.content)).slice(0, 200), session_id: r.session_id, chat: chatLabel(db, r.chat_id), channel: channelOf(r) };
    });
  }

  const ev = systemEvents(h, { limit: 150 }).events;
  const day = new Date(now - 864e5).toISOString();
  const errors = ev.filter((e) => e.error && e.ts >= day);
  const INTERESTING = /^(goal\.status|goal\.created|reminder\.sent|reminder\.failed|assistant\.delegated|assistant\.session_closed|assistant\.outbox|followup\.fired|run\.stalled)$/;
  const timeline = [
    ...recentMsgs,
    ...ev.filter((e) => INTERESTING.test(e.type) || e.error).slice(0, 30).map((e) => ({ kind: "event", at: Date.parse(e.ts), type: e.type, data: e.data, goal_id: e.goal_id, source: e.source, sourceLabel: e.sourceLabel, error: e.error })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 30);

  const attention = st.goals.filter((g: any) => ["waiting", "needs_review", "failed", "budget_exhausted"].includes(g.status));
  return {
    now,
    version: st.version,
    workspace: st.workspace,
    assistant: conn.assistant,
    channels: conn.channels,
    providers: st.providers,
    model: st.model,
    assistantModel: assistantModelInfo(h).model,
    usage,
    goals: {
      total: st.goals.length,
      active: st.goals.filter((g: any) => g.status === "active").length,
      running: st.runs.filter((r: any) => r.status === "running").length,
      attention: attention.slice(0, 6).map((g: any) => ({ id: g.id, title: g.title, status: g.status, last_error: g.last_error })),
      attentionCount: attention.length,
      recent: st.goals.slice(0, 6).map((g: any) => ({ id: g.id, title: g.title, status: g.status, progress: g.progress, used_cost_usd: g.used_cost_usd })),
    },
    followups: st.followups.filter((f: any) => f.status === "pending").sort((a: any, b: any) => a.due_at - b.due_at).slice(0, 5),
    reminders,
    counts: { todos, notes, chatToday, msgsToday, errors24h: errors.length, sessionsOpen: conn.sessions.filter((s: any) => s.open).length },
    errors: errors.slice(0, 6),
    timeline,
  };
}
