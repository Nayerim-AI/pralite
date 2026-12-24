/**
 * Login provider dari dashboard — padanan `pralite login <provider>` tanpa membuka terminal server.
 *
 * - chatgpt      : OAuth resmi; alamat callback ditempel user kalau browser-nya di komputer lain.
 * - claude-code  : OAuth langganan lewat CLI `claude`; kode dari halaman Claude ditempel user.
 * - opencode-go, claude (Console) : API key, diuji ke provider sebelum disimpan.
 * - ollama       : API key Ollama Cloud, atau alamat server sendiri (satu isian, dibedakan dari bentuknya).
 *
 * Kredensial tidak pernah dikirim balik ke browser: status hanya berisi akun / 4 karakter terakhir key.
 */
import type { Config, ProviderName } from "../config.ts";
import { stampLogin, type AuthStore } from "./auth-store.ts";
import { logoutChatgpt, startChatgptLogin } from "./chatgpt.ts";
import { checkAnthropicKey, hasAnthropicCredentials } from "./claude.ts";
import { claudeCodeStatus, startClaudeCodeLogin, type ClaudeCodeStatus } from "./claude-code.ts";
import { connectOllama, isOllamaCloud } from "./ollama.ts";
import { OpencodeGoProvider } from "./opencode-go.ts";
import { ProviderError } from "./types.ts";

export const LOGIN_PROVIDERS = ["chatgpt", "claude-code", "opencode-go", "ollama", "claude"] as const;
export type LoginProvider = (typeof LOGIN_PROVIDERS)[number];

export interface LoginSession {
  id: string;
  state: "waiting" | "done" | "error";
  /** halaman login yang dibuka user; hanya ada selama menunggu */
  url?: string;
  error?: string;
}

export interface LoginStatus {
  provider: LoginProvider;
  /** oauth = buka tautan lalu tempel hasilnya, key = isi API key */
  method: "oauth" | "key";
  loggedIn: boolean;
  /** akun / potongan key untuk dikenali user */
  account?: string;
  /** ada di provider.order (kalau tidak, login-nya tersimpan tapi tidak dipakai) */
  used: boolean;
  /** login/logout bisa dilakukan dari dashboard */
  editable: boolean;
  canLogout: boolean;
  /** kenapa tidak bisa / apa yang perlu diperhatikan */
  note?: string;
}

interface Pending {
  submit(value: string): void;
  cancel(reason?: string): void;
  done: Promise<unknown>;
  url: string;
}

const tail = (key: string) => (key.length > 8 ? `••••${key.slice(-4)}` : "••••");
const KEY_ENV: Partial<Record<LoginProvider, string[]>> = { "opencode-go": ["OPENCODE_API_KEY"], claude: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] };
const envKey = (p: LoginProvider) => KEY_ENV[p]?.find((k) => process.env[k]);
/** API key: satu kata, tanpa spasi/karakter kontrol (akan jadi isi header HTTP) */
const KEY_SHAPE = /^[\x21-\x7e]{8,512}$/;

export class ProviderLogins {
  private sessions = new Map<LoginProvider, LoginSession & { pending?: Pending }>();
  private ccStatus?: { at: number; status: ClaudeCodeStatus };

  constructor(
    private cfg: Config,
    private store: AuthStore,
    private opts: {
      onChange?: (provider: LoginProvider, action: "login" | "logout") => void;
      /** untuk test */
      claudeCli?: string;
      anthropicBaseUrl?: string;
      ollamaCloudUrl?: string;
      startChatgpt?: () => Promise<Pending>;
    } = {},
  ) {}

  static parse(name: string): LoginProvider {
    if ((LOGIN_PROVIDERS as readonly string[]).includes(name)) return name as LoginProvider;
    throw new Error(`provider tidak dikenal: ${name}`);
  }

  private cli() {
    return this.opts.claudeCli ?? Bun.which("claude");
  }

  async status(): Promise<LoginStatus[]> {
    const auth = this.store.read();
    const used = (p: ProviderName) => this.cfg.provider.order.includes(p);
    const rows = await Promise.all(
      LOGIN_PROVIDERS.map(async (provider): Promise<LoginStatus> => {
        const base = { provider, used: used(provider), editable: true, canLogout: false };
        if (provider === "chatgpt") {
          const a = auth.chatgpt;
          return { ...base, method: "oauth", loggedIn: !!a?.refresh, account: a?.email, canLogout: !!a };
        }
        if (provider === "claude-code") {
          const cli = this.cli();
          if (!cli) return { ...base, method: "oauth", loggedIn: false, editable: false, note: "CLI Claude Code belum terpasang di server" };
          const s = await this.claudeCode(cli);
          return { ...base, method: "oauth", loggedIn: s.loggedIn, account: [s.email, s.plan].filter(Boolean).join(" · ") || undefined };
        }
        if (provider === "ollama") {
          const o = auth.ollama;
          // tanpa disebut di provider.order pun tetap jadi cadangan terakhir (lihat buildProvider)
          return { ...base, used: true, method: "key", loggedIn: !!o, canLogout: !!o, account: o ? `${o.key ? `${isOllamaCloud(o.url) ? "Ollama Cloud" : o.url} · key ${tail(o.key)}` : o.url} · ${this.cfg.provider.ollama.model || o.model}` : undefined };
        }
        const env = envKey(provider);
        if (env) return { ...base, method: "key", loggedIn: true, account: `env ${env}`, editable: false, note: `diatur lewat env ${env} di server; ubah di sana` };
        const key = provider === "opencode-go" ? auth.opencodeGo?.key : auth.claude?.apiKey;
        if (key) return { ...base, method: "key", loggedIn: true, account: `key ${tail(key)}`, canLogout: true };
        const viaAnt = provider === "claude" && hasAnthropicCredentials();
        return { ...base, method: "key", loggedIn: viaAnt, account: viaAnt ? "profil ant (OAuth Console)" : undefined };
      }),
    );
    return rows;
  }

  private async claudeCode(cli: string): Promise<ClaudeCodeStatus> {
    if (this.ccStatus && Date.now() - this.ccStatus.at < 30_000) return this.ccStatus.status;
    const status = await claudeCodeStatus(cli).catch(() => ({ loggedIn: false }));
    this.ccStatus = { at: Date.now(), status };
    return status;
  }

  session(provider: LoginProvider): LoginSession | null {
    const s = this.sessions.get(provider);
    if (!s) return null;
    return { id: s.id, state: s.state, ...(s.state === "waiting" ? { url: s.url } : {}), ...(s.error ? { error: s.error } : {}) };
  }

  /** mulai login OAuth; percobaan sebelumnya untuk provider ini dibatalkan */
  async start(provider: LoginProvider): Promise<LoginSession> {
    if (provider !== "chatgpt" && provider !== "claude-code") throw new Error(`${provider} memakai API key`);
    this.cancel(provider);
    let pending: Pending;
    if (provider === "chatgpt") {
      // tanpa id_token_hint: dashboard bisa dibuka lewat HTTP biasa, jangan kirim token identitas ke browser
      pending = await (this.opts.startChatgpt?.() ?? startChatgptLogin(this.store, { hint: false, timeoutMs: 600_000 }));
    } else {
      const cli = this.cli();
      if (!cli) throw new Error("CLI Claude Code belum terpasang di server");
      pending = await startClaudeCodeLogin(cli);
    }
    this.cancel(provider); // dua klik bersamaan: yang terakhir menang
    const s: LoginSession & { pending?: Pending } = { id: crypto.randomUUID(), state: "waiting", url: pending.url, pending };
    this.sessions.set(provider, s);
    pending.done.then(
      () => {
        s.state = "done";
        // chatgpt sudah dicatat bersama tokennya; kredensial Claude Code disimpan CLI-nya sendiri
        if (provider === "claude-code") this.store.update((d) => stampLogin(d, provider));
        this.changed(provider, "login");
      },
      (e) => {
        s.state = "error";
        s.error = String(e?.message ?? e).slice(0, 400);
      },
    );
    return this.session(provider)!;
  }

  /** kirim alamat callback / kode yang ditempel user, lalu tunggu hasilnya (maks 45 dtk; lewat itu dashboard memantau session()) */
  async finish(provider: LoginProvider, id: string, value: string): Promise<LoginSession> {
    const s = this.sessions.get(provider);
    if (!s || s.id !== id || s.state !== "waiting" || !s.pending) throw new Error("sesi login sudah tidak berlaku — mulai lagi");
    s.pending.submit(value);
    await Promise.race([s.pending.done.catch(() => {}), Bun.sleep(45_000)]);
    return this.session(provider)!;
  }

  cancel(provider: LoginProvider) {
    const s = this.sessions.get(provider);
    if (!s) return;
    this.sessions.delete(provider);
    if (s.state === "waiting") s.pending?.cancel();
  }

  /** batalkan semua yang masih menunggu (gateway berhenti) */
  close() {
    for (const p of LOGIN_PROVIDERS) this.cancel(p);
  }

  /** simpan API key setelah diuji; `warning` = tersimpan tapi belum bisa dipastikan (mis. internet putus) */
  async saveKey(provider: LoginProvider, raw: string): Promise<{ warning?: string }> {
    if (provider === "ollama") return this.saveOllama(raw);
    if (provider !== "opencode-go" && provider !== "claude") throw new Error(`${provider} tidak memakai API key`);
    const env = envKey(provider);
    if (env) throw new Error(`env ${env} di server mengalahkan key tersimpan — ubah di sana`);
    const key = raw.trim();
    if (!KEY_SHAPE.test(key)) throw new Error("API key tidak valid (kosong, terlalu pendek, atau berisi spasi)");
    let warning: string | undefined;
    try {
      if (provider === "opencode-go") {
        const og = this.cfg.provider.opencodeGo;
        await new OpencodeGoProvider(this.store, og.model, og.baseUrl).listModels(key);
      } else await checkAnthropicKey(key, this.opts.anthropicBaseUrl);
    } catch (e: any) {
      const why = String(e?.message ?? e).slice(0, 200);
      if (e instanceof ProviderError && e.kind === "auth") throw new Error(`key ditolak ${provider} (${why}) — tidak disimpan`);
      warning = `key disimpan, tapi belum bisa diuji: ${why}`;
    }
    this.store.update((d) => {
      if (provider === "opencode-go") d.opencodeGo = { key };
      else d.claude = { ...d.claude, apiKey: key };
      stampLogin(d, provider);
    });
    this.changed(provider, "login");
    return { warning };
  }

  private async saveOllama(raw: string): Promise<{ warning?: string }> {
    if (!KEY_SHAPE.test(raw.trim())) throw new Error("isi API key Ollama Cloud, atau alamat server Ollama (mis. http://127.0.0.1:11434)");
    let r: Awaited<ReturnType<typeof connectOllama>>;
    try {
      r = await connectOllama(raw, this.store.read().ollama, this.opts.ollamaCloudUrl);
    } catch (e: any) {
      if (e instanceof ProviderError && e.kind === "auth") throw new Error(`key ditolak Ollama Cloud (${String(e.message).slice(0, 160)}) — tidak disimpan`);
      throw e;
    }
    this.store.update((d) => { d.ollama = r.auth; stampLogin(d, "ollama"); });
    this.changed("ollama", "login");
    return { warning: r.warning };
  }

  async logout(provider: LoginProvider) {
    this.cancel(provider);
    if (provider === "chatgpt") await logoutChatgpt(this.store);
    else if (provider === "opencode-go") this.store.update((d) => { delete d.opencodeGo; });
    else if (provider === "ollama") this.store.update((d) => { delete d.ollama; });
    else if (provider === "claude") this.store.update((d) => { delete d.claude; });
    // CLI Claude Code dipakai juga di luar Pralite oleh user OS yang sama
    else throw new Error("logout Claude Code dilakukan di server: claude auth logout");
    this.changed(provider, "logout");
  }

  private changed(provider: LoginProvider, action: "login" | "logout") {
    this.ccStatus = undefined;
    try { this.opts.onChange?.(provider, action); } catch {}
  }
}
