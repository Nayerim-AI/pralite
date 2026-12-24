/**
 * Laporan pemakaian lintas sumber: DB workspace ini + DB asisten (~/.pralite/assistant) +
 * workspace lain yang terdaftar di ~/.pralite/workspaces.json. Sumber data: tabel `llm_calls`
 * (satu baris per panggilan LLM), jadi riwayat harian akurat walau satu run berjalan berhari-hari.
 *
 * Biaya provider langganan (claude-code, chatgpt) = "setara harga API" (lihat pricing.ts).
 */
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import type { DB } from "./db.ts";
import type { Harness } from "./harness.ts";
import { cacheHitRate, cacheSavingsUsd, canonicalModel, costUsd, isSubscription, priceFor } from "./pricing.ts";
import { zonedParts } from "./time.ts";

export interface UsageSource {
  id: string;
  label: string;
  kind: "workspace" | "assistant";
  path: string;
  db: DB;
  own: boolean;
}

interface Tok { tin: number; tout: number; tcr: number; tcw: number }
const zero = (): Tok & { calls: number; cost: number; savings: number } => ({ tin: 0, tout: 0, tcr: 0, tcw: 0, calls: 0, cost: 0, savings: 0 });
const total = (t: Tok) => t.tin + t.tout + t.tcr + t.tcw;

const handles = new WeakMap<Harness, Map<string, DB>>();
const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };

/** folder data asisten (sama dengan assistantHome di assistant.ts, tanpa import siklik) */
export const assistantDir = (h: Harness) => join(h.cfg.homeDir, "assistant");

/** semua DB yang bisa dibaca: DB sendiri dulu, lalu asisten, lalu workspace terdaftar */
export function usageSources(h: Harness): UsageSource[] {
  const own = real(h.cfg.workspace);
  const asst = real(assistantDir(h));
  const out: UsageSource[] = [];
  const isAsst = own === asst;
  out.push({ id: isAsst ? "assistant" : `ws:${basename(own)}`, label: isAsst ? "asisten (Telegram)" : basename(own), kind: isAsst ? "assistant" : "workspace", path: own, db: h.db, own: true });
  const cache = handles.get(h) ?? new Map<string, DB>();
  handles.set(h, cache);
  const open = (dir: string) => {
    const f = join(dir, ".pralite", "pralite.db");
    if (!existsSync(f)) return undefined;
    let db = cache.get(f);
    if (!db) {
      try {
        // readwrite eksplisit: di Windows { create: false } saja ditolak SQLite ("bad parameter or other API misuse")
        db = new Database(f, { readwrite: true, create: false });
        db.exec("PRAGMA busy_timeout=3000;");
        cache.set(f, db);
      } catch {
        return undefined;
      }
    }
    return db;
  };
  if (!isAsst) {
    const db = open(asst);
    if (db) out.push({ id: "assistant", label: "asisten (Telegram)", kind: "assistant", path: asst, db, own: false });
  }
  let list: Record<string, string> = {};
  try {
    const f = join(h.cfg.homeDir, "workspaces.json");
    if (existsSync(f)) list = JSON.parse(readFileSync(f, "utf8"));
  } catch {}
  for (const [name, p] of Object.entries(list)) {
    const rp = real(p);
    if (out.some((s) => s.path === rp)) continue;
    const db = open(rp);
    if (db) out.push({ id: `ws:${name}`, label: name, kind: "workspace", path: rp, db, own: false });
  }
  return out;
}

export function closeUsageSources(h: Harness) {
  for (const db of handles.get(h)?.values() ?? []) try { db.close(); } catch {}
  handles.delete(h);
}

const pick = (h: Harness, source?: string | null) => {
  const all = usageSources(h);
  if (!source || source === "all") return all;
  const s = all.filter((x) => x.id === source);
  if (!s.length) throw new Error(`sumber tidak dikenal: ${source}`);
  return s;
};

/** tanggal lokal (zona waktu user) "YYYY-MM-DD" */
const localDay = (ms: number, tz: string) => {
  const p = zonedParts(ms, tz);
  return `${p.y}-${String(p.mo).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
};

export interface UsageReport {
  days: number;
  since: string;
  tz: string;
  sources: { id: string; label: string; kind: string; calls: number; tokens: number; cost: number; error?: string }[];
  totals: Tok & { calls: number; cost: number; costBilled: number; costSubscription: number; savings: number; hitRate: number; runs: number; avgLatencyMs: number | null };
  byModel: (Tok & { provider: string; model: string; calls: number; cost: number; savings: number; hitRate: number; subscription: boolean; priced: boolean; lastAt: string; sources: string[] })[];
  byKind: { kind: string; purpose: string; calls: number; tokens: number; cost: number }[];
  daily: { day: string; key: string; tokens: number; cost: number; calls: number }[];
  dayList: string[];
}

/**
 * Ringkasan pemakaian `days` hari terakhir. Baris lama tanpa biaya (sebelum ada alias harga) dihitung
 * ulang dari tabel harga sekarang supaya riwayat langganan juga punya angka "setara API".
 */
export function usageReport(h: Harness, opts: { days?: number; source?: string | null } = {}): UsageReport {
  const days = Math.max(1, Math.min(365, Math.round(opts.days ?? 7)));
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const tz = h.cfg.timezone;
  const sources: UsageReport["sources"] = [];
  const models = new Map<string, UsageReport["byModel"][number]>();
  const kinds = new Map<string, UsageReport["byKind"][number]>();
  const daily = new Map<string, UsageReport["daily"][number]>();
  const T = { ...zero(), costBilled: 0, costSubscription: 0, runs: 0, latSum: 0, latN: 0 };

  for (const src of pick(h, opts.source)) {
    let rows: any[];
    try {
      rows = src.db
        .query(`SELECT substr(ts,1,13) hr, provider, model, COALESCE(kind,'-') kind, purpose,
                COUNT(*) calls, SUM(tokens_in) tin, SUM(tokens_out) tout, SUM(tokens_cache_read) tcr, SUM(tokens_cache_write) tcw,
                SUM(cost_usd) cost, SUM(CASE WHEN cost_usd=0 THEN 1 ELSE 0 END) unpriced, MAX(ts) last_at,
                SUM(COALESCE(latency_ms,0)) lat, SUM(CASE WHEN latency_ms IS NULL THEN 0 ELSE 1 END) latn
                FROM llm_calls WHERE ts >= ? GROUP BY hr, provider, model, kind, purpose`)
        .all(since) as any[];
      T.runs += ((src.db.query("SELECT COUNT(DISTINCT run_id) n FROM llm_calls WHERE ts >= ?").get(since) as any)?.n ?? 0);
    } catch (e: any) {
      sources.push({ id: src.id, label: src.label, kind: src.kind, calls: 0, tokens: 0, cost: 0, error: e?.message ?? String(e) });
      continue;
    }
    const S = { calls: 0, tokens: 0, cost: 0 };
    for (const r of rows) {
      const model = canonicalModel(r.model ?? "?");
      const provider = r.provider ?? "?";
      const price = priceFor(h.cfg, provider, model);
      const tok: Tok = { tin: r.tin, tout: r.tout, tcr: r.tcr, tcw: r.tcw };
      const u = { input: r.tin, output: r.tout, cacheRead: r.tcr, cacheWrite: r.tcw };
      // semua baris di grup ini belum berbiaya → hitung dari harga sekarang
      const cost = r.cost > 0 || !price ? r.cost : costUsd(price, u);
      const savings = cacheSavingsUsd(price, u);
      const sub = isSubscription(provider);
      const key = `${provider}/${model}`;
      const m = models.get(key) ?? { provider, model, ...zero(), hitRate: 0, subscription: sub, priced: !!price, lastAt: "", sources: [] as string[] };
      if (r.cost > 0) m.priced = true; // biaya dilaporkan provider sendiri
      m.calls += r.calls; m.tin += tok.tin; m.tout += tok.tout; m.tcr += tok.tcr; m.tcw += tok.tcw; m.cost += cost; m.savings += savings;
      if (r.last_at > m.lastAt) m.lastAt = r.last_at;
      if (!m.sources.includes(src.id)) m.sources.push(src.id);
      models.set(key, m);
      const kk = `${r.kind}|${r.purpose}`;
      const k = kinds.get(kk) ?? { kind: r.kind, purpose: r.purpose, calls: 0, tokens: 0, cost: 0 };
      k.calls += r.calls; k.tokens += total(tok); k.cost += cost;
      kinds.set(kk, k);
      const day = localDay(Date.parse(`${r.hr}:00:00Z`), tz);
      const dk = `${day}|${key}`;
      const d = daily.get(dk) ?? { day, key, tokens: 0, cost: 0, calls: 0 };
      d.tokens += total(tok); d.cost += cost; d.calls += r.calls;
      daily.set(dk, d);
      S.calls += r.calls; S.tokens += total(tok); S.cost += cost;
      T.calls += r.calls; T.tin += tok.tin; T.tout += tok.tout; T.tcr += tok.tcr; T.tcw += tok.tcw; T.cost += cost; T.savings += savings;
      if (sub) T.costSubscription += cost; else T.costBilled += cost;
      T.latSum += r.lat; T.latN += r.latn;
    }
    sources.push({ id: src.id, label: src.label, kind: src.kind, ...S });
  }

  const dayList: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = localDay(Date.now() - i * 864e5, tz);
    if (!dayList.includes(d)) dayList.push(d);
  }
  const { latSum, latN, ...rest } = T;
  return {
    days,
    since,
    tz,
    sources,
    totals: { ...rest, hitRate: cacheHitRate({ input: T.tin, cacheRead: T.tcr, cacheWrite: T.tcw }), avgLatencyMs: latN ? Math.round(latSum / latN) : null },
    byModel: [...models.values()]
      .map((m) => ({ ...m, hitRate: cacheHitRate({ input: m.tin, cacheRead: m.tcr, cacheWrite: m.tcw }) }))
      .sort((a, b) => b.cost - a.cost || total(b) - total(a)),
    byKind: [...kinds.values()].sort((a, b) => b.tokens - a.tokens),
    daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)),
    dayList,
  };
}

export interface UsageRun {
  source: string;
  id: string;
  kind: string;
  status: string;
  provider: string | null;
  model: string | null;
  profile: string | null;
  goal_id: string | null;
  goal_title: string | null;
  bead_id: string | null;
  channel: string | null;
  started_at: string;
  last_at: string;
  calls: number;
  tin: number; tout: number; tcr: number; tcw: number;
  cost: number;
  subscription: boolean;
}

/** riwayat run (yang punya panggilan LLM) dari semua sumber, terbaru dulu */
export function usageRuns(h: Harness, opts: { days?: number; source?: string | null; limit?: number; model?: string | null } = {}): UsageRun[] {
  const days = Math.max(1, Math.min(365, Math.round(opts.days ?? 7)));
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const limit = Math.max(1, Math.min(500, opts.limit ?? 100));
  const out: UsageRun[] = [];
  for (const src of pick(h, opts.source)) {
    try {
      const hasSessions = !!src.db.query("SELECT 1 FROM pragma_table_info('chat_sessions') WHERE name='channel'").get();
      const rows = src.db
        .query(`SELECT c.run_id id, r.kind, r.status, r.profile, r.goal_id, g.title goal_title, r.bead_id, r.started_at,
                MAX(c.ts) last_at, COUNT(*) calls, SUM(c.tokens_in) tin, SUM(c.tokens_out) tout, SUM(c.tokens_cache_read) tcr,
                SUM(c.tokens_cache_write) tcw, SUM(c.cost_usd) cost,
                (SELECT provider FROM llm_calls x WHERE x.run_id=c.run_id ORDER BY x.id DESC LIMIT 1) provider,
                (SELECT model FROM llm_calls x WHERE x.run_id=c.run_id ORDER BY x.id DESC LIMIT 1) model
                ${hasSessions ? ", (SELECT channel FROM chat_sessions s WHERE s.run_id=c.run_id LIMIT 1) channel" : ", NULL channel"}
                FROM llm_calls c LEFT JOIN runs r ON r.id=c.run_id LEFT JOIN goals g ON g.id=r.goal_id
                WHERE c.ts >= ? AND c.run_id IS NOT NULL GROUP BY c.run_id ORDER BY last_at DESC LIMIT ?`)
        .all(since, limit) as any[];
      for (const r of rows) {
        const model = r.model ? canonicalModel(r.model) : null;
        if (opts.model && `${r.provider}/${model}` !== opts.model) continue;
        const price = priceFor(h.cfg, r.provider, model);
        const cost = r.cost > 0 || !price ? r.cost : costUsd(price, { input: r.tin, output: r.tout, cacheRead: r.tcr, cacheWrite: r.tcw });
        out.push({
          source: src.id, id: r.id, kind: r.kind ?? "-", status: r.status ?? "-", provider: r.provider, model, profile: r.profile,
          goal_id: r.goal_id, goal_title: r.goal_title, bead_id: r.bead_id,
          channel: r.channel ?? (r.kind === "chat" && src.kind === "assistant" ? "telegram" : null),
          started_at: r.started_at ?? r.last_at, last_at: r.last_at, calls: r.calls,
          tin: r.tin, tout: r.tout, tcr: r.tcr, tcw: r.tcw, cost, subscription: isSubscription(r.provider),
        });
      }
    } catch {}
  }
  return out.sort((a, b) => b.last_at.localeCompare(a.last_at)).slice(0, limit);
}

/** panggilan LLM satu run (untuk detail riwayat) */
export function runCalls(h: Harness, source: string, runId: string) {
  const src = pick(h, source)[0];
  return src.db.query("SELECT id, ts, purpose, provider, model, tokens_in tin, tokens_out tout, tokens_cache_read tcr, tokens_cache_write tcw, cost_usd cost, latency_ms FROM llm_calls WHERE run_id=? ORDER BY id").all(runId);
}

/** transkrip run dari sumber mana pun */
export function runMessages(h: Harness, source: string, runId: string) {
  const src = pick(h, source)[0];
  const rows = src.db.query("SELECT id, role, body, compacted, summary_of, created_at FROM messages WHERE run_id=? ORDER BY id").all(runId) as any[];
  return rows.map((x) => ({ ...x, body: JSON.parse(x.body) }));
}

// ---------------------------------------------------------------- teks ringkas (Telegram / CLI)

const usd = (n: number) => (n >= 1 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(4)}`);
export const shortNum = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}jt` : n >= 1e3 ? `${Math.round(n / 1e3)}rb` : String(n));

export function usageText(r: UsageReport): string {
  const t = r.totals;
  if (!t.calls) return `📊 Belum ada pemakaian model dalam ${r.days} hari terakhir.`;
  const lines = [
    `📊 Pemakaian ${r.days} hari (${r.sources.length} sumber)`,
    `• ${t.calls} panggilan · ${t.runs} run · ${shortNum(total(t))} token`,
    `• input ${shortNum(t.tin)} · cache baca ${shortNum(t.tcr)} · cache tulis ${shortNum(t.tcw)} · output ${shortNum(t.tout)}`,
    `• cache hit ${Math.round(t.hitRate * 100)}% · hemat dari cache ${usd(t.savings)}`,
    `• biaya: ditagih ${usd(t.costBilled)} · langganan (setara API) ${usd(t.costSubscription)}`,
  ];
  if (t.avgLatencyMs) lines.push(`• rata-rata ${(t.avgLatencyMs / 1000).toFixed(1)} dtk/panggilan`);
  lines.push("", "Per model:");
  for (const m of r.byModel.slice(0, 8))
    lines.push(`• ${m.provider}/${m.model} — ${m.calls}× · ${shortNum(total(m))} tok · hit ${Math.round(m.hitRate * 100)}% · ${usd(m.cost)}${m.subscription ? " (setara API)" : ""}${m.priced ? "" : " · tanpa harga"}`);
  const active = r.sources.filter((s) => s.calls || s.error);
  if (active.length > 1 || active.some((s) => s.error)) {
    lines.push("", "Per sumber:");
    for (const s of active) lines.push(`• ${s.label} — ${s.error ? `⚠ ${s.error}` : `${s.calls}× · ${shortNum(s.tokens)} tok · ${usd(s.cost)}`}`);
  }
  return lines.join("\n");
}
