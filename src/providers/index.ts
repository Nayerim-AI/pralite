import type { Config, ProviderName } from "../config.ts";
import { AuthStore } from "./auth-store.ts";
import { ChatgptProvider } from "./chatgpt.ts";
import { ClaudeCodeProvider } from "./claude-code.ts";
import { ClaudeProvider } from "./claude.ts";
import { OpencodeGoProvider } from "./opencode-go.ts";
import { isNetworkError, ProviderError, type ChatRequest, type ChatResponse, type Effort, type Provider } from "./types.ts";

export * from "./types.ts";

/**
 * Failover: pakai provider pertama yang punya kredensial. Kalau error auth/limit
 * (mis. limit 5 jam ChatGPT habis), pindah ke provider berikutnya.
 * Error transient di-retry dengan backoff.
 */
/** Pilihan model: "provider/model" (mis. "chatgpt/gpt-6.2-sol", "opencode-go/kimi-k3"). */
export interface ModelPick {
  provider: string;
  model?: string;
}
export function parsePick(s?: string | null): ModelPick | undefined {
  const trimmed = typeof s === "string" ? s.trim() : "";
  if (!trimmed) return undefined;
  const i = trimmed.indexOf("/");
  return i < 0 ? { provider: trimmed } : { provider: trimmed.slice(0, i), model: trimmed.slice(i + 1) || undefined };
}
export const pickToString = (p?: ModelPick) => (p ? `${p.provider}${p.model ? "/" + p.model : ""}` : null);

export class FailoverProvider implements Provider {
  readonly name = "failover";
  private cooldown = new Map<string, number>();
  /** pilihan default global (dashboard / CLI / Discord) */
  preferred?: ModelPick;
  /** effort default global (dashboard / CLI); kosong = effort masing-masing provider */
  effort?: Effort;
  private modelCache = new Map<string, { at: number; list: string[] }>();
  /** kabar ke harness (event bus): provider ditolak login / dilewati karena gangguan */
  onEvent?: (type: "provider.auth_failed" | "provider.failover", data: Record<string, unknown>) => void;
  /** loginAt: waktu login terakhir provider (auth.json) — login baru menggugurkan jeda & cache daftar model lama */
  constructor(private chain: Provider[], private retries = 3, private cooldownMs = 15 * 60_000, private loginAt?: (provider: string) => number) {}

  /** provider sedang dijeda sampai kapan (0 = tidak) */
  private coolingUntil(name: string): number {
    const until = this.cooldown.get(name) ?? 0;
    if (until <= Date.now()) return 0;
    if ((this.loginAt?.(name) ?? 0) > until - this.cooldownMs) {
      this.cooldown.delete(name);
      return 0;
    }
    return until;
  }

  private usable(prefer = this.preferred): Provider[] {
    const avail = this.chain.filter((p) => p.available());
    const fresh = avail.filter((p) => !this.coolingUntil(p.name));
    const list = fresh.length ? fresh : avail;
    const i = prefer ? list.findIndex((p) => p.name === prefer.provider) : -1;
    return i > 0 ? [list[i], ...list.slice(0, i), ...list.slice(i + 1)] : list;
  }
  /** model yang dipakai provider p untuk pilihan ini */
  modelFor(p: Provider, prefer = this.preferred) {
    return prefer?.provider === p.name && prefer.model ? prefer.model : p.model;
  }
  /** validasi apakah provider pada pilihan model terdaftar */
  validatePick(pick?: ModelPick) {
    if (pick && !this.chain.some((p) => p.name === pick.provider)) throw new Error(`provider tidak dikenal: ${pick.provider}`);
  }
  setPreferred(pick?: ModelPick) {
    this.validatePick(pick);
    this.preferred = pick;
  }
  /** daftar model per provider yang login (cache 10 menit) */
  async models(refresh = false) {
    const timeout = <T,>(p: Promise<T>, ms: number) =>
      Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms / 1000} dtk`)), ms))]);
    return Promise.all(
      this.chain.map(async (p) => {
        if (!p.available()) return { provider: p.name, available: false, models: [] as string[] };
        const c = this.modelCache.get(p.name);
        let models = !refresh && c && Date.now() - c.at < 600_000 && c.at >= (this.loginAt?.(p.name) ?? 0) ? c.list : undefined;
        let error: string | undefined;
        if (!models) {
          try {
            if (!p.listModels) throw new Error("provider tidak punya daftar model");
            models = await timeout(p.listModels(), 10_000);
            if (!models.length) throw new Error("daftar model kosong");
            this.modelCache.set(p.name, { at: Date.now(), list: models });
          } catch (e: any) {
            error = e?.message ?? String(e);
            models = [];
          }
        }
        const cur = this.modelFor(p);
        return { provider: p.name, available: true, models: models.includes(cur) ? models : [cur, ...models], error };
      }),
    );
  }
  get active(): Provider | undefined {
    return this.usable()[0];
  }
  get model() {
    const a = this.active;
    return a ? this.modelFor(a) : "-";
  }
  available() {
    return this.chain.some((p) => p.available());
  }
  status() {
    const a = this.active;
    return this.chain.map((p) => ({ name: p.name, model: this.modelFor(p), available: p.available(), active: p === a, cooldownUntil: this.coolingUntil(p.name) }));
  }

  /** apakah provider dan model yang akan dipakai mendukung input gambar */
  async supportsImagesFor(
    prefer: ModelPick | undefined = this.preferred,
    opts: { purpose?: "main" | "summarize" | "classify"; explicit?: boolean } = {},
  ): Promise<boolean> {
    const p = this.usable(prefer)[0];
    if (!p) return false;
    if (!p.supportsImages) return true;
    const cheap = opts.purpose && opts.purpose !== "main" && !opts.explicit;
    const model = cheap && p.cheapModel ? p.cheapModel : this.modelFor(p, prefer);
    return p.supportsImages(model);
  }

  /**
   * purpose "summarize" | "classify": tanpa pilihan model eksplisit, tiap provider memakai
   * `cheapModel`-nya (kalau ada) — ringkasan tidak memakai model paling mahal.
   */
  async chat(
    req: ChatRequest,
    prefer: ModelPick | undefined = this.preferred,
    opts: { purpose?: "main" | "summarize" | "classify"; explicit?: boolean } = {},
  ): Promise<ChatResponse & { provider: string; model: string }> {
    const list = this.usable(prefer);
    const cheap = opts.purpose && opts.purpose !== "main" && !opts.explicit;
    if (!list.length) throw new ProviderError("Tidak ada provider yang tersedia. Jalankan pralite login chatgpt | opencode-go | claude, atau cek instalasi Claude Code.", "auth");
    let lastErr: unknown;
    for (const p of list) {
      const retries = p.handlesRetries ? 0 : this.retries;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const model = cheap && p.cheapModel ? p.cheapModel : this.modelFor(p, prefer);
          const effort = req.effort ?? this.effort;
          const r = await p.chat(model === p.model && effort === req.effort ? req : { ...req, model, effort });
          return { ...r, provider: p.name, model: r.model ?? model };
        } catch (err: any) {
          if (err?.name === "AbortError" || req.signal?.aborted) throw err;
          // error mentah dari fetch/stream (internet putus) → transient: dicoba ulang, lalu goal menunggu (bukan gagal)
          const e = !(err instanceof ProviderError) && isNetworkError(err) ? new ProviderError(`${p.name}: koneksi bermasalah (${err?.message ?? err})`, "transient", p.name) : err;
          lastErr = e;
          if (e instanceof ProviderError && e.kind === "transient" && attempt < retries) {
            await Bun.sleep(1000 * 2 ** attempt);
            continue;
          }
          break;
        }
      }
      const kind = (lastErr as ProviderError)?.kind;
      if (kind === "limit" || kind === "auth") this.cooldown.set(p.name, Date.now() + this.cooldownMs);
      const error = String((lastErr as any)?.message ?? lastErr).slice(0, 300);
      try {
        if (kind === "auth") this.onEvent?.("provider.auth_failed", { provider: p.name, error });
        if (kind === "auth" || kind === "limit" || kind === "transient") {
          const next = list[list.indexOf(p) + 1];
          this.onEvent?.("provider.failover", { from: p.name, to: next?.name ?? null, kind, error });
        }
      } catch {}
      if (kind !== "auth" && kind !== "limit" && kind !== "transient") break; // error fatal: jangan failover
    }
    throw lastErr;
  }
}

export function buildProvider(cfg: Config, extra: Partial<Record<ProviderName, Provider>> = {}): FailoverProvider {
  const store = new AuthStore(cfg.authFile);
  const make: Record<ProviderName, () => Provider | undefined> = {
    chatgpt: () => new ChatgptProvider(store, cfg.provider.chatgpt.model, cfg.provider.chatgptCheap, cfg.provider.chatgpt.effort),
    "opencode-go": () => new OpencodeGoProvider(store, cfg.provider.opencodeGo.model, cfg.provider.opencodeGo.baseUrl, cfg.provider.opencodeGoCheap, cfg.provider.opencodeGo.effort),
    claude: () =>
      new ClaudeProvider(store, cfg.provider.claude.model, cfg.provider.claude.effort, cfg.provider.claude.fallbacks, undefined, cfg.provider.claude.cheapModel, cfg.provider.claude.cacheTtl),
    "claude-code": () => new ClaudeCodeProvider(cfg.provider.claudeCode.model, cfg.provider.claudeCode.cheapModel, undefined, cfg.provider.claudeCode.effort),
    mock: () => extra.mock,
  };
  const chain = cfg.provider.order.map((n) => extra[n] ?? make[n]?.()).filter((p): p is Provider => !!p);
  return new FailoverProvider(chain, undefined, undefined, (name) => store.read().loginAt?.[name] ?? 0);
}
