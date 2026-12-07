import type { Config, ProviderName } from "../config.ts";
import { AuthStore } from "./auth-store.ts";
import { ChatgptProvider } from "./chatgpt.ts";
import { ClaudeProvider } from "./claude.ts";
import { OpencodeGoProvider } from "./opencode-go.ts";
import { ProviderError, type ChatRequest, type ChatResponse, type Provider } from "./types.ts";

export * from "./types.ts";

/**
 * Failover: pakai provider pertama yang punya kredensial. Kalau error auth/limit
 * (mis. limit 5 jam ChatGPT habis), pindah ke provider berikutnya.
 * Error transient di-retry dengan backoff.
 */
export class FailoverProvider implements Provider {
  readonly name = "failover";
  private cooldown = new Map<string, number>();
  constructor(private chain: Provider[], private retries = 3, private cooldownMs = 15 * 60_000) {}

  private usable(): Provider[] {
    const avail = this.chain.filter((p) => p.available());
    const fresh = avail.filter((p) => (this.cooldown.get(p.name) ?? 0) < Date.now());
    return fresh.length ? fresh : avail;
  }
  get active(): Provider | undefined {
    return this.usable()[0];
  }
  get model() {
    return this.active?.model ?? "-";
  }
  available() {
    return this.chain.some((p) => p.available());
  }
  status() {
    const a = this.active;
    return this.chain.map((p) => ({ name: p.name, model: p.model, available: p.available(), active: p === a, cooldownUntil: this.cooldown.get(p.name) ?? 0 }));
  }

  async chat(req: ChatRequest): Promise<ChatResponse & { provider: string; model: string }> {
    const list = this.usable();
    if (!list.length) throw new ProviderError("Tidak ada provider yang login. Jalankan: pralite login chatgpt | opencode-go | claude", "auth");
    let lastErr: unknown;
    for (const p of list) {
      const retries = p.handlesRetries ? 0 : this.retries;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const r = await p.chat(req);
          return { ...r, provider: p.name, model: p.model };
        } catch (e: any) {
          if (e?.name === "AbortError" || req.signal?.aborted) throw e;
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
      if (kind !== "auth" && kind !== "limit" && kind !== "transient") break; // error fatal: jangan failover
    }
    throw lastErr;
  }
}

export function buildProvider(cfg: Config, extra: Partial<Record<ProviderName, Provider>> = {}): FailoverProvider {
  const store = new AuthStore(cfg.authFile);
  const make: Record<ProviderName, () => Provider | undefined> = {
    chatgpt: () => new ChatgptProvider(store, cfg.provider.chatgpt.model),
    "opencode-go": () => new OpencodeGoProvider(store, cfg.provider.opencodeGo.model, cfg.provider.opencodeGo.baseUrl),
    claude: () => new ClaudeProvider(store, cfg.provider.claude.model, cfg.provider.claude.effort, cfg.provider.claude.fallbacks),
    mock: () => extra.mock,
  };
  const chain = cfg.provider.order.map((n) => extra[n] ?? make[n]?.()).filter((p): p is Provider => !!p);
  return new FailoverProvider(chain);
}
