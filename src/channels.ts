/**
 * Status koneksi (channel) + sesi chat untuk dashboard.
 *
 * Tiap integrasi menulis statusnya ke tabel `kv` DB prosesnya sendiri (`channel:<id>`):
 * Telegram & heartbeat asisten di DB asisten, Discord di DB workspace yang menjalankan `serve`.
 * Dashboard membaca keduanya → bisa melihat proses `pralite assistant` yang terpisah.
 */
import { effectiveWaAllowNumbers, effectiveWaAspri, readGroupMeta, readGroupSettings, readWaAllow, readWaLimits, type GroupMeta, type GroupSetting } from "./wa-groups.ts";
import { sttReport } from "./assistant/stt.ts";
import { DEFAULT_DIGEST_PER_DAY } from "./assistant/group-log.ts";
import { kvGet, kvSet, type DB } from "./db.ts";
import type { Harness } from "./harness.ts";
import { AuthStore } from "./providers/auth-store.ts";
import { canonicalModel, costUsd, isSubscription, priceFor } from "./pricing.ts";
import { usageSources } from "./usage.ts";
import { channelOfChat } from "./assistant/routing.ts";
import { waLoggedIn } from "./integrations/whatsapp.ts";

export interface ChannelState {
  status: "online" | "error" | "stopped";
  detail?: string;
  bot?: string;
  at: number;
  [k: string]: unknown;
}

/** waktu tulis terakhir per DB (throttle tidak boleh bocor antar-DB) */
const lastWrite = new WeakMap<DB, Map<string, number>>();

/** tulis status channel; `throttleMs` untuk update rutin (poll sukses) supaya tidak menulis tiap detik */
/** grup dari status WhatsApp + pengaturan dashboard terbaru (status proses asisten bisa tertinggal ±30 dtk) */
function withGroupSettings(groups: any[], settings: Record<string, GroupSetting>, limits: Record<string, number> = {}, meta: Record<string, GroupMeta> = {}) {
  return groups.map((g) => {
    const configMode = g.configMode !== undefined ? g.configMode : g.mode;
    const setting = settings[g.id] ?? null;
    const mode = setting ? (setting === "off" ? null : setting) : configMode;
    return { ...g, configMode, setting, mode, allowed: !!mode, limit: limits[g.id] ?? null, meta: meta[g.id] ?? null };
  });
}

/** jatah harian WhatsApp: nilai berlaku + nilai config (untuk "ikut config" di dashboard) */
function waLimits(cfg: any) {
  const set = readWaLimits(cfg.homeDir);
  const conf = { groupDigestPerDay: cfg.whatsapp.groupDigestPerDay ?? DEFAULT_DIGEST_PER_DAY, groupActivePerDay: cfg.whatsapp.groupActivePerDay ?? 150 };
  return Object.fromEntries(Object.entries(conf).map(([k, c]) => [k, { value: (set as any)[k] ?? c, config: c, set: (set as any)[k] ?? null }]));
}

export function setChannelState(db: DB, id: string, s: Omit<ChannelState, "at">, throttleMs = 0) {
  const key = `${id}:${s.status}`;
  const last = lastWrite.get(db) ?? new Map<string, number>();
  lastWrite.set(db, last);
  if (throttleMs && Date.now() - (last.get(key) ?? 0) < throttleMs) return;
  last.set(key, Date.now());
  let prev: Partial<ChannelState> = {};
  try { prev = JSON.parse(kvGet(db, `channel:${id}`) ?? "{}"); } catch {}
  try {
    const clean = Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined));
    const next: Record<string, unknown> = { ...prev, ...clean, at: Date.now() };
    // pulih dari error tanpa detail baru → buang pesan error lama
    if (s.status !== "error" && s.detail === undefined && prev.status === "error") delete next.detail;
    kvSet(db, `channel:${id}`, JSON.stringify(next));
  } catch {}
}

export function getChannelState(db: DB | undefined, id: string): ChannelState | undefined {
  if (!db) return undefined;
  try {
    const v = kvGet(db, `channel:${id}`);
    return v ? JSON.parse(v) : undefined;
  } catch {
    return undefined;
  }
}

const ALIVE_MS = 120_000;

/** status semua channel + sesi chat (asisten) + delegasi */
export function channelsReport(h: Harness, listen: { host?: string; port?: number } = {}) {
  const sources = usageSources(h);
  const asst = sources.find((s) => s.kind === "assistant");
  const store = new AuthStore(h.cfg.authFile);
  const auth = (() => { try { return store.read() as any; } catch { return {}; } })();
  const now = Date.now();
  const live = (s?: ChannelState) => !!s && s.status === "online" && now - s.at < ALIVE_MS;

  const hb = getChannelState(asst?.db, "assistant");
  const assistantAlive = !!hb && now - hb.at < ALIVE_MS;
  const tg = getChannelState(asst?.db, "telegram");
  const dc = getChannelState(h.db, "discord");
  const wa = getChannelState(asst?.db, "whatsapp");
  const waConfigured = waLoggedIn(h.cfg);
  const waAllow = effectiveWaAllowNumbers(h.cfg);
  const waAllowRt = readWaAllow(h.cfg.homeDir).allowNumbers ?? null;
  const tgConfigured = !!(process.env.TELEGRAM_BOT_TOKEN ?? auth.telegram?.token);
  const dcConfigured = !!(process.env.DISCORD_BOT_TOKEN ?? auth.discord?.token);

  const status = (configured: boolean, s: ChannelState | undefined, procAlive = true) =>
    !configured ? "not_configured" : !procAlive ? "offline" : s?.status === "error" ? "error" : live(s) ? "online" : s?.status === "stopped" ? "offline" : "offline";

  const channels = [
    {
      id: "dashboard", label: "Dashboard web", process: "pralite serve", status: "online", configured: true,
      detail: `${listen.host ?? h.cfg.gateway.host}:${listen.port ?? h.cfg.port} · workspace ${h.cfg.workspace}`, lastSeen: now,
    },
    {
      id: "telegram", label: "Telegram", process: "pralite assistant", configured: tgConfigured,
      status: status(tgConfigured, tg, assistantAlive), bot: tg?.bot, detail: tg?.detail,
      lastSeen: tg?.at ?? null, allowUsers: h.cfg.telegram.allowUsers.length || undefined,
      hint: !tgConfigured ? "pralite login telegram --key <token>" : !assistantAlive ? "proses `pralite assistant` tidak jalan (systemctl status pralite-assistant)" : undefined,
    },
    {
      id: "whatsapp", label: "WhatsApp", process: "pralite assistant", configured: waConfigured,
      status: h.cfg.whatsapp.enabled === false ? "offline" : status(waConfigured, wa, assistantAlive), bot: wa?.bot, detail: wa?.detail,
      lastSeen: wa?.at ?? null, allowUsers: waAllow.length || undefined,
      allowNumbers: { numbers: waAllow, runtime: waAllowRt, config: h.cfg.whatsapp.allowNumbers },
      rejected: wa?.rejected ?? undefined, rejectedGroup: wa?.rejectedGroup ?? undefined,
      groups: Array.isArray(wa?.groups) ? withGroupSettings(wa!.groups, readGroupSettings(h.cfg.homeDir), readWaLimits(h.cfg.homeDir).groups, readGroupMeta(h.cfg.homeDir)) : undefined, allowGroups: h.cfg.whatsapp.allowGroups?.length || undefined,
      limits: waLimits(h.cfg),
      aspri: effectiveWaAspri(h.cfg),
      stt: sttReport(h.cfg),
      hint: !waConfigured ? "pralite login whatsapp --phone <nomor-bot>"
        : h.cfg.whatsapp.enabled === false ? "whatsapp.enabled=false di config"
        : !assistantAlive ? "proses `pralite assistant` tidak jalan (systemctl status pralite-assistant)"
        : !waAllow.length ? "belum ada nomor pemilik — isi di Nomor pemilik (allowNumbers) di bawah" : undefined,
    },
    {
      id: "discord", label: "Discord", process: "pralite serve", configured: dcConfigured,
      status: status(dcConfigured, dc), bot: dc?.bot, detail: dc?.detail, lastSeen: dc?.at ?? null,
      channelId: h.cfg.discord.channelId,
      hint: !dcConfigured ? "pralite login discord --key <token-bot>" : undefined,
    },
    {
      id: "cli", label: "Terminal (pralite chat)", process: "sesaat", configured: true,
      status: "idle", detail: "dipakai lewat `pralite chat`", lastSeen: null as number | null,
    },
  ];

  let sessions: any[] = [];
  let delegations: any[] = [];
  let items = { reminders: 0, todos: 0, notes: 0 };
  if (asst) {
    try {
      const hasCh = !!asst.db.query("SELECT 1 FROM pragma_table_info('chat_sessions') WHERE name='channel'").get();
      sessions = (asst.db
        .query(`SELECT s.id, s.chat_id, ${hasCh ? "s.channel" : "NULL channel"}, s.run_id, s.started_at, s.last_at, s.closed_at, s.close_reason, s.summary,
                (SELECT COUNT(*) FROM messages m WHERE m.run_id=s.run_id AND m.role IN ('user','assistant') AND m.summary_of IS NULL) messages,
                (SELECT COALESCE(SUM(tokens_in),0) FROM llm_calls c WHERE c.run_id=s.run_id) tin,
                (SELECT COALESCE(SUM(tokens_out),0) FROM llm_calls c WHERE c.run_id=s.run_id) tout,
                (SELECT COALESCE(SUM(tokens_cache_read),0) FROM llm_calls c WHERE c.run_id=s.run_id) tcr,
                (SELECT COALESCE(SUM(tokens_cache_write),0) FROM llm_calls c WHERE c.run_id=s.run_id) tcw,
                (SELECT COALESCE(SUM(cost_usd),0) FROM llm_calls c WHERE c.run_id=s.run_id) cost,
                (SELECT provider||'/'||model FROM llm_calls c WHERE c.run_id=s.run_id ORDER BY c.id DESC LIMIT 1) model
                FROM chat_sessions s ORDER BY s.last_at DESC LIMIT 60`)
        .all() as any[]).map((s) => {
        const [prov, ...rest] = String(s.model ?? "").split("/");
        const model = rest.length ? canonicalModel(rest.join("/")) : null;
        const price = priceFor(h.cfg, prov, model);
        const cost = s.cost > 0 || !price ? s.cost : costUsd(price, { input: s.tin, output: s.tout, cacheRead: s.tcr, cacheWrite: s.tcw });
        return { ...s, tokens: s.tin + s.tout + s.tcr + s.tcw, cost, channel: s.channel ?? channelOfChat(s.chat_id), open: !s.closed_at, provider: prov || null, model, subscription: isSubscription(prov) };
      });
      delegations = asst.db.query("SELECT id, workspace, title, profile, status, goal_id, last_status, created_at, updated_at FROM delegations ORDER BY created_at DESC LIMIT 20").all() as any[];
      const c = asst.db.query("SELECT SUM(kind='reminder' AND status IN ('pending','sending')) reminders, SUM(kind='todo' AND status='pending') todos, SUM(kind='note') notes FROM items").get() as any;
      items = { reminders: c?.reminders ?? 0, todos: c?.todos ?? 0, notes: c?.notes ?? 0 };
    } catch {}
    const cliLast = sessions.find((s) => s.channel === "cli")?.last_at ?? null;
    const byId = (id: string) => channels.find((c) => c.id === id) as any;
    byId("cli").lastSeen = cliLast;
    const count = (ch: string) => sessions.filter((s) => s.channel === ch).length;
    byId("telegram").sessions = count("telegram");
    byId("whatsapp").sessions = count("whatsapp") + count("whatsapp_group");
    byId("cli").sessions = count("cli");
  }

  return {
    now,
    assistant: asst ? { found: true, alive: assistantAlive, lastSeen: hb?.at ?? null, pid: hb?.pid ?? null, profile: hb?.profile ?? null, path: asst.path } : { found: false, alive: false },
    channels,
    sessions,
    delegations,
    items,
  };
}

/** transkrip sesi chat asisten (pesan user/asisten/tool + ringkasan) */
export function sessionTranscript(h: Harness, sessionId: string) {
  const asst = usageSources(h).find((s) => s.kind === "assistant");
  if (!asst) throw new Error("DB asisten tidak ditemukan");
  const s = asst.db.query("SELECT * FROM chat_sessions WHERE id=?").get(sessionId) as any;
  if (!s) throw new Error("sesi tidak ada");
  const messages = (asst.db.query("SELECT id, role, body, compacted, summary_of, created_at FROM messages WHERE run_id=? ORDER BY id").all(s.run_id) as any[]).map((m) => ({ ...m, body: JSON.parse(m.body) }));
  const calls = asst.db.query("SELECT ts, purpose, provider, model, tokens_in tin, tokens_out tout, tokens_cache_read tcr, tokens_cache_write tcw, cost_usd cost, latency_ms FROM llm_calls WHERE run_id=? ORDER BY id").all(s.run_id) as any[];
  for (const c of calls) {
    c.model = c.model ? canonicalModel(c.model) : c.model;
    if (!c.cost) {
      const price = priceFor(h.cfg, c.provider, c.model);
      if (price) c.cost = costUsd(price, { input: c.tin, output: c.tout, cacheRead: c.tcr, cacheWrite: c.tcw });
    }
  }
  const { system, ...rest } = s;
  return { session: { ...rest, channel: s.channel ?? channelOfChat(s.chat_id) }, messages, calls };
}
