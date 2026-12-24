/**
 * Biaya & token berbobot.
 *
 * - Harga per 1 juta token dari `cfg.pricing` (kunci "provider/model" atau "model").
 *   Model tanpa harga (mis. langganan ChatGPT) → biaya 0, tetap dihitung tokennya.
 * - Token berbobot = token yang dinilai dengan harga input model itu:
 *     input + output + cacheRead × (hargaCacheRead / hargaInput) + cacheWrite × (hargaCacheWrite / hargaInput)
 *   Tanpa harga: cacheRead × 0.1 dan cacheWrite × 1.25 (rasio umum).
 *   Budget goal (`budget_tokens`) dihitung dengan token berbobot, jadi caching benar-benar memperpanjang budget.
 */
import type { Config } from "./config.ts";
import type { Usage } from "./providers/types.ts";

export type Price = Config["pricing"][string];

/** alias model (Claude Code CLI menerima "sonnet"/"opus"/"haiku") → id lengkap untuk tabel harga */
const MODEL_ALIAS: Record<string, string> = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
  fable: "claude-fable-5-2",
};

/** id model kanonik: alias dibuka, sufiks "[1m]" dibuang */
export function canonicalModel(model: string): string {
  const m = model.trim().replace(/\[1m\]$/i, "");
  return MODEL_ALIAS[m.toLowerCase()] ?? m;
}

export function priceFor(cfg: Config, provider: string | null | undefined, model: string | null | undefined): Price | undefined {
  if (!model) return undefined;
  const c = canonicalModel(model);
  return cfg.pricing[`${provider}/${model}`] ?? cfg.pricing[model] ?? cfg.pricing[`${provider}/${c}`] ?? cfg.pricing[c];
}

/**
 * Provider langganan (bukan tagihan per token): biaya yang dicatat = "setara harga API",
 * berguna untuk membandingkan & mengukur hemat, bukan uang yang benar-benar keluar.
 */
export const SUBSCRIPTION_PROVIDERS = new Set(["claude-code", "chatgpt", "opencode-go", "ollama"]);
export const isSubscription = (provider: string | null | undefined) => !!provider && SUBSCRIPTION_PROVIDERS.has(provider);

/**
 * Hemat dari prompt caching (USD): selisih biaya kalau semua token cache dibayar sebagai input biasa.
 * cacheRead menghemat (input − hargaCacheRead), cacheWrite menambah (hargaCacheWrite − input). Bisa negatif
 * kalau cache banyak ditulis tapi jarang dibaca.
 */
export function cacheSavingsUsd(price: Price | undefined, u: Partial<Usage>): number {
  if (!price) return 0;
  const n = normUsage(u);
  const cr = price.cacheRead ?? price.in * 0.1;
  const cw = price.cacheWrite ?? price.in * 1.25;
  return (n.cacheRead * (price.in - cr) - n.cacheWrite * (cw - price.in)) / 1e6;
}

export function normUsage(u: Partial<Usage> | undefined): Required<Usage> {
  return { input: u?.input ?? 0, output: u?.output ?? 0, cacheRead: u?.cacheRead ?? 0, cacheWrite: u?.cacheWrite ?? 0 };
}

/** biaya USD satu respons */
export function costUsd(price: Price | undefined, u: Partial<Usage>): number {
  if (!price) return 0;
  const n = normUsage(u);
  const cr = price.cacheRead ?? price.in * 0.1;
  const cw = price.cacheWrite ?? price.in * 1.25;
  return (n.input * price.in + n.output * price.out + n.cacheRead * cr + n.cacheWrite * cw) / 1e6;
}

/** token berbobot (lihat komentar modul) */
export function weightedTokens(price: Price | undefined, u: Partial<Usage>): number {
  const n = normUsage(u);
  const rr = price && price.in > 0 ? (price.cacheRead ?? price.in * 0.1) / price.in : 0.1;
  const rw = price && price.in > 0 ? (price.cacheWrite ?? price.in * 1.25) / price.in : 1.25;
  return Math.round(n.input + n.output + n.cacheRead * rr + n.cacheWrite * rw);
}

/** cache hit rate = cacheRead / semua token input */
export function cacheHitRate(u: Partial<Usage>): number {
  const n = normUsage(u);
  const all = n.input + n.cacheRead + n.cacheWrite;
  return all ? n.cacheRead / all : 0;
}
