/**
 * Sisa kuota langganan per provider, dibaca langsung dari providernya (bukan dihitung dari pemakaian Pralite, karena
 * akun yang sama bisa dipakai di aplikasi lain):
 * - opencode-go : GET /v1/usage — batas 5 jam, mingguan, bulanan
 * - ollama      : GET /api/balance (cloud saja) — kredit, atau batas sesi & mingguan di paket lama
 * Provider lain tidak punya jalur resmi untuk ini → diberi keterangan saja.
 */
import type { Harness } from "../harness.ts";
import { fmtLocal } from "../time.ts";
import { usageReport, usageText } from "../usage.ts";
import { USER_AGENT } from "../version.ts";
import { AuthStore } from "./auth-store.ts";
import { isOllamaCloud, ollamaJson } from "./ollama.ts";

export interface QuotaMeter {
  label: string;
  /** persen terpakai, 0–100 */
  used: number;
  /** epoch ms */
  resetsAt?: number;
}
export interface ProviderQuota {
  provider: string;
  name: string;
  meters: QuotaMeter[];
  /** kenapa tidak ada angkanya / info tambahan */
  note?: string;
  error?: string;
  /** Pralite sedang tidak memakai provider ini (login ditolak / batas tercapai) sampai waktu ini */
  pausedUntil?: number;
}

const NAMES: Record<string, string> = { chatgpt: "ChatGPT", "claude-code": "Claude (langganan)", "opencode-go": "OpenCode Go", claude: "Claude Console", ollama: "Ollama" };
const TTL = 60_000;
const cache = new Map<string, { at: number; value: Promise<Partial<ProviderQuota>> }>();

const meter = (label: string, used: unknown, resetsAt: unknown): QuotaMeter[] => {
  const n = Number(used);
  if (used == null || !Number.isFinite(n)) return [];
  const at = Date.parse(String(resetsAt ?? ""));
  return [{ label, used: Math.min(100, Math.max(0, Math.round(n))), ...(at ? { resetsAt: at } : {}) }];
};
const usd = (n: unknown) => `$${Number(n ?? 0).toFixed(2)}`;

async function opencodeGo(h: Harness, store: AuthStore): Promise<Partial<ProviderQuota>> {
  const key = process.env.OPENCODE_API_KEY || store.read().opencodeGo?.key;
  const url = h.cfg.provider.opencodeGo.baseUrl.replace(/\/openai\/v1\/?$/, "/v1") + "/usage";
  const r = await fetch(url, { headers: { Authorization: `Bearer ${key}`, "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(8_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const u = ((await r.json()) as any)?.usage ?? {};
  return { meters: [...meter("5 jam", u.rolling?.percent, u.rolling?.resetsAt), ...meter("minggu ini", u.weekly?.percent, u.weekly?.resetsAt), ...meter("bulan ini", u.monthly?.percent, u.monthly?.resetsAt)] };
}

async function ollama(store: AuthStore): Promise<Partial<ProviderQuota>> {
  const a = store.read().ollama;
  if (!a || !isOllamaCloud(a.url)) return { note: "jalan di server sendiri, tanpa kuota" };
  const b = await ollamaJson(a.url, "/api/balance", a.key);
  const i = b.included ?? {};
  const bought = b.purchased?.balance_usd > 0 ? `kredit yang dibeli: sisa ${usd(b.purchased.balance_usd)}` : undefined;
  if (i.session || i.weekly) {
    const left = (x: any) => (x?.remaining_percent == null ? undefined : 100 - x.remaining_percent);
    return { meters: [...meter("sesi", left(i.session), i.session?.resets_at), ...meter("minggu ini", left(i.weekly), i.weekly?.resets_at)], note: bought };
  }
  const plan = i.allowance_usd > 0 ? `kredit paket: sisa ${usd(i.balance_usd)} dari ${usd(i.allowance_usd)}` : undefined;
  return { meters: i.allowance_usd > 0 ? meter("bulan ini", 100 - (i.balance_usd / i.allowance_usd) * 100, i.period?.until) : [], note: [plan, bought].filter(Boolean).join(" · ") || "tidak ada kredit tersisa" };
}

/** semua provider yang login; hasilnya diingat semenit supaya dashboard dan chat tidak membanjiri provider */
export async function providerQuotas(h: Harness): Promise<ProviderQuota[]> {
  const store = new AuthStore(h.cfg.authFile);
  const at = Date.now();
  const read = (name: string): Promise<Partial<ProviderQuota>> => {
    if (name === "chatgpt") return Promise.resolve({ note: "sisa kuota belum bisa dibaca dari Pralite" });
    if (name === "claude-code") return Promise.resolve({ note: "sisa kuota belum bisa dibaca dari Pralite; cek dengan /usage di Claude Code" });
    if (name === "claude") return Promise.resolve({ note: "ditagih per token, lihat biaya" });
    if (name !== "opencode-go" && name !== "ollama") return Promise.resolve({});
    const id = `${h.cfg.authFile}|${name}|${store.read().loginAt?.[name] ?? 0}`;
    const hit = cache.get(id);
    if (hit && at - hit.at < TTL) return hit.value;
    const value = name === "ollama" ? ollama(store) : opencodeGo(h, store);
    cache.set(id, { at, value });
    value.catch(() => { if (cache.get(id)?.value === value) cache.delete(id); }); // gagal: jangan diingat
    return value;
  };
  return Promise.all(
    h.provider.status().filter((p) => p.available && NAMES[p.name]).map(async (p): Promise<ProviderQuota> => {
      const base = { provider: p.name, name: NAMES[p.name]!, meters: [], ...(p.cooldownUntil ? { pausedUntil: p.cooldownUntil } : {}) };
      try { return { ...base, ...(await read(p.name)) }; } catch (e: any) { return { ...base, error: `gagal dibaca: ${String(e?.message ?? e).slice(0, 160)}` }; }
    }),
  );
}

/** satu baris per provider; `brief` = hanya yang punya angka atau bermasalah */
export function quotaText(list: ProviderQuota[], tz: string, brief = false): string {
  return list
    .filter((q) => !brief || q.meters.length || q.error || q.pausedUntil)
    .map((q) => {
      const parts = q.meters.map((m) => `${m.label} sisa ${100 - m.used}%${m.used >= 100 ? " (HABIS)" : ""}${m.resetsAt ? `, reset ${fmtLocal(m.resetsAt, tz)}` : ""}`);
      if (q.error) parts.push(`⚠ ${q.error}`);
      if (q.note && !(brief && q.meters.length)) parts.push(q.note);
      if (q.pausedUntil) parts.push(`⏸ sedang tidak dipakai sampai ${fmtLocal(q.pausedUntil, tz)} (login ditolak atau batasnya tercapai)`);
      return `• ${q.name}: ${parts.join(" · ") || "-"}`;
    })
    .join("\n");
}

/** jawaban "usage berapa?" di chat: pemakaian `days` hari terakhir + sisa kuota */
export async function usageSummary(h: Harness, days = 1): Promise<string> {
  const quota = quotaText(await providerQuotas(h), h.cfg.timezone);
  return `${usageText(usageReport(h, { days }))}${quota ? `\n\n⏳ Sisa kuota:\n${quota}` : ""}`;
}
