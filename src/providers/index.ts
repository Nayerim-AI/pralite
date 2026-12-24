import type { Config, ProviderName } from "../config.ts";
import { AuthStore } from "./auth-store.ts";
import { ChatgptProvider } from "./chatgpt.ts";
import { ClaudeCodeProvider } from "./claude-code.ts";
import { ClaudeProvider } from "./claude.ts";
import { OllamaProvider } from "./ollama.ts";
import { OpencodeGoProvider } from "./opencode-go.ts";
import { isNetworkError, ProviderError, type ChatRequest, type ChatResponse, type Effort, type Provider } from "./types.ts";

export * from "./types.ts";

/**
 * Failover: pakai provider pertama yang punya kredensial. Kalau error auth/limit
 * (mis. limit 5 jam ChatGPT habis), pindah ke provider berikutnya.
 * Error transient di-retry dengan backoff.
 * Model yang sudah dihentikan provider diganti model default provider itu, lalu provider berikutnya.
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

/** model yang ditolak karena dihentikan tidak dicoba lagi selama ini (memilihnya ulang menghapus catatannya) */
const GONE_MS = 6 * 3600_000;

export class FailoverProvider implements Provider {
  readonly name = "failover";
  private cooldown = new Map<string, number>();
  /** "provider/model" yang ditolak karena sudah dihentikan → sampai kapan dilewati */
  private gone = new Map<string, number>();
  /** provider yang tidak diminta config: baru muncul di status setelah dihubungkan */
  optional = new Set<string>();
  /** pilihan default global (dashboard / CLI / Discord) */
  preferred?: ModelPick;
  /** effort default global (dashboard / CLI); kosong = effort masing-masing provider */
  effort?: Effort;
  private modelCache = new Map<string, { at: number; list: string[] }>();
  /** kabar ke harness (event bus): provider ditolak login / dilewati karena gangguan */
  onEvent?: (type: "provider.auth_failed" | "provider.failover" | "provider.model_gone", data: Record<string, unknown>) => void;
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
    return this.pickModel(p, prefer);
  }
  private isGone(p: Provider, model: string) {
    return (this.gone.get(`${p.name}/${model}`) ?? 0) > Date.now();
  }
  /** model pertama yang masih hidup: model murah (kalau diminta) → pilihan user → default provider */
  private pickModel(p: Provider, prefer?: ModelPick, cheap = false): string {
    const want = [cheap ? p.cheapModel : undefined, prefer?.provider === p.name ? prefer.model : undefined].filter((m): m is string => !!m);
    return want.find((m) => !this.isGone(p, m)) ?? p.model;
  }
  /** validasi apakah provider pada pilihan model terdaftar */
  validatePick(pick?: ModelPick) {
    if (pick && !this.chain.some((p) => p.name === pick.provider)) throw new Error(`provider tidak dikenal: ${pick.provider}`);
  }
  setPreferred(pick?: ModelPick) {
    this.validatePick(pick);
    if (pick?.model) this.gone.delete(`${pick.provider}/${pick.model}`); // user sengaja memilihnya: coba lagi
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
    return this.chain.filter((p) => p.available() || !this.optional.has(p.name)).map((p) => ({ name: p.name, model: this.modelFor(p), available: p.available(), active: p === a, cooldownUntil: this.coolingUntil(p.name) }));
  }

  /** apakah provider dan model yang akan dipakai mendukung input gambar */
  async supportsImagesFor(
    prefer: ModelPick | undefined = this.preferred,
    opts: { purpose?: "main" | "summarize" | "classify"; explicit?: boolean } = {},
  ): Promise<boolean> {
    const p = this.usable(prefer)[0];
    if (!p) return false;
    if (!p.supportsImages) return true;
    return p.supportsImages(this.pickModel(p, prefer, !!opts.purpose && opts.purpose !== "main" && !opts.explicit));
  }

  /** ukuran konteks model yang akan dipakai, kalau providernya melaporkan (mis. Ollama di server sendiri) */
  async contextFor(prefer: ModelPick | undefined = this.preferred): Promise<number | undefined> {
    const p = this.usable(prefer)[0];
    return p?.contextTokens?.(this.pickModel(p, prefer));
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
    const cheap = !!opts.purpose && opts.purpose !== "main" && !opts.explicit;
    if (!list.length) throw new ProviderError("Tidak ada provider yang tersedia. Jalankan pralite login chatgpt | opencode-go | ollama | claude, atau cek instalasi Claude Code.", "auth");
    let lastErr: unknown;
    for (let at = 0; at < list.length; at++) {
      const p = list[at]!;
      const retries = p.handlesRetries ? 0 : this.retries;
      const model = this.pickModel(p, prefer, cheap);
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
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
      const kind = lastErr instanceof ProviderError ? lastErr.kind : undefined;
      if (kind === "limit" || kind === "auth") this.cooldown.set(p.name, Date.now() + this.cooldownMs);
      const error = String((lastErr as any)?.message ?? lastErr).slice(0, 300);
      if (kind === "model") {
        this.gone.set(`${p.name}/${model}`, Date.now() + GONE_MS);
        const sub = this.pickModel(p, prefer, cheap);
        const next = sub !== model && !this.isGone(p, sub) ? { p, model: sub } : list[at + 1] && { p: list[at + 1]!, model: this.pickModel(list[at + 1]!, prefer, cheap) };
        try { this.onEvent?.("provider.model_gone", { provider: p.name, model, to: next ? `${next.p.name}/${next.model}` : null, error }); } catch {}
        if (next?.p === p) at--; // provider yang sama, model penggantinya
        continue;
      }
      try {
        if (kind === "auth") this.onEvent?.("provider.auth_failed", { provider: p.name, error });
        if (kind === "auth" || kind === "limit" || kind === "transient") {
          const next = list[at + 1];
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
    ollama: () => new OllamaProvider(store, cfg.provider.ollama, cfg.provider.ollamaCheap),
    mock: () => extra.mock,
  };
  // Ollama yang sudah dihubungkan tapi tidak disebut di `order` jadi cadangan terakhir: tidak perlu mengubah config & restart
  const order: ProviderName[] = cfg.provider.order.includes("ollama") ? cfg.provider.order : [...cfg.provider.order, "ollama"];
  const chain = order.map((n) => extra[n] ?? make[n]?.()).filter((p): p is Provider => !!p);
  const fp = new FailoverProvider(chain, undefined, undefined, (name) => store.read().loginAt?.[name] ?? 0);
  if (order !== cfg.provider.order) fp.optional.add("ollama");
  return fp;
}
