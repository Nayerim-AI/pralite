/**
 * Claude (Anthropic API) lewat SDK resmi `@anthropic-ai/sdk`.
 *
 * Login: OAuth Claude Console lewat `ant auth login` (browser, tanpa API key). SDK membaca
 * profil itu otomatis dari ~/.config/anthropic (Windows: %APPDATA%\Anthropic).
 * Alternatif: ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN, atau `pralite login claude --key`.
 * Pemakaian ditagih ke organisasi Console (API), bukan ke langganan claude.ai Pro/Max.
 *
 * - Thinking adaptif; blok thinking disimpan apa adanya (raw) dan diputar ulang tanpa diubah.
 *   Karena compaction pralite meringkas riwayat lama, request memakai
 *   `prefix_mismatch_behavior: "drop_block"` supaya blok yang tidak cocok dibuang, bukan 400.
 * - Server-side fallback ("default") saat model menolak karena classifier keamanan.
 */
import Anthropic from "@anthropic-ai/sdk";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AuthStore } from "./auth-store.ts";
import { pickImages } from "./images.ts";
import { classifyHttp, ProviderError, type ChatRequest, type ChatResponse, type Effort, type Msg, type Provider } from "./types.ts";

type Beta = Anthropic.Beta.Messages.BetaMessageParam;
type Block = Anthropic.Beta.Messages.BetaContentBlockParam;
export type { Effort } from "./types.ts";

const BETAS = ["thinking-binding-controls-2026-08-01", "server-side-fallback-2026-07-01"];

/** Folder profil SDK/`ant` (sama dengan logika SDK). */
export function anthropicConfigDir() {
  if (process.env.ANTHROPIC_CONFIG_DIR) return process.env.ANTHROPIC_CONFIG_DIR;
  if (process.platform === "win32") return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Anthropic");
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "anthropic");
}

/** Ada kredensial? (hanya cek keberadaan file, isinya tidak dibaca) */
export function hasAnthropicCredentials(store?: AuthStore) {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
  if (store?.read().claude?.apiKey) return true;
  const dir = join(anthropicConfigDir(), "credentials");
  return existsSync(dir) && readdirSync(dir).some((f) => f.endsWith(".json"));
}

/**
 * Aturan echo setelah fallback di tengah output: blok thinking/tool_use (dan server tool tanpa
 * pasangan) sebelum blok `fallback` terakhir dibuang; blok `fallback` tetap di posisinya.
 */
export function echoContent(content: any[]): any[] {
  let last = -1;
  content.forEach((b, i) => b?.type === "fallback" && (last = i));
  if (last < 0) return content;
  const resultIds = new Set(content.filter((b) => typeof b?.tool_use_id === "string" && b.type !== "tool_result").map((b) => b.tool_use_id));
  return content.filter((b, i) => {
    if (i >= last) return true;
    if (["thinking", "redacted_thinking", "tool_use"].includes(b.type)) return false;
    if (b.type === "server_tool_use") return resultIds.has(b.id);
    return b.type === "text" || typeof b.tool_use_id === "string";
  });
}

/** Uji API key Anthropic sebelum disimpan (GET /v1/models, tanpa biaya token). */
export async function checkAnthropicKey(apiKey: string, baseURL?: string) {
  try {
    await new Anthropic({ apiKey, authToken: null, ...(baseURL ? { baseURL } : {}), maxRetries: 1, timeout: 10_000 }).models.list({ limit: 1 });
  } catch (e: any) {
    const status = Number(e?.status) || 0;
    throw new ProviderError(status ? `HTTP ${status}` : String(e?.message ?? e), status ? classifyHttp(status) : "transient", "claude");
  }
}

export class ClaudeProvider implements Provider {
  readonly name = "claude";
  readonly handlesRetries = true; // SDK sudah retry 429/5xx/koneksi
  private client?: Anthropic;
  /** API key yang dipakai `client`; key diganti (login dari dashboard/CLI) → client dibuat ulang */
  private clientKey?: string;
  private readonly fixedClient: boolean;
  constructor(
    private store: AuthStore,
    readonly model: string,
    private effort: Effort = "high",
    private fallbacks = true,
    client?: Anthropic,
    readonly cheapModel?: string,
    private cacheTtl: "5m" | "1h" = "5m",
  ) {
    this.client = client;
    this.fixedClient = !!client;
  }

  /**
   * System prompt sebagai blok: bagian stabil (persona + aturan + memori) diberi breakpoint cache
   * eksplisit, bagian yang berubah (brief) di belakangnya tanpa marker.
   */
  static systemBlocks(system: string, stableChars: number | undefined, ttl: "5m" | "1h") {
    const cc = ttl === "1h" ? { type: "ephemeral" as const, ttl: "1h" as const } : { type: "ephemeral" as const };
    const cut = stableChars && stableChars > 0 && stableChars < system.length ? stableChars : system.length;
    const blocks: any[] = [{ type: "text", text: system.slice(0, cut) || "(kosong)", cache_control: cc }];
    if (cut < system.length) blocks.push({ type: "text", text: system.slice(cut) });
    return blocks;
  }

  available() {
    return hasAnthropicCredentials(this.store);
  }

  async listModels() {
    return ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];
  }

  private api() {
    const key = !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN ? this.store.read().claude?.apiKey : undefined;
    if (this.fixedClient) return this.client!;
    if (!this.client || key !== this.clientKey) {
      this.client = key ? new Anthropic({ apiKey: key }) : new Anthropic();
      this.clientKey = key;
    }
    return this.client;
  }

  static toMessages(messages: Msg[]): Beta[] {
    const out: Beta[] = [];
    const push = (role: "user" | "assistant", blocks: Block[]) => {
      if (!blocks.length) return;
      const last = out[out.length - 1];
      if (last?.role === role && Array.isArray(last.content)) (last.content as Block[]).push(...blocks);
      else out.push({ role, content: [...blocks] });
    };
    const imgs = pickImages(messages);
    for (const m of messages) {
      if (m.role === "user")
        push("user", [
          { type: "text", text: m.content || "(kosong)" },
          ...(imgs.get(m) ?? []).map((i) => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.data } }) as Block),
        ]);
      else if (m.role === "tool")
        push("user", [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content || "(kosong)", ...(m.content.startsWith("ERROR:") ? { is_error: true } : {}) }]);
      else if (m.raw?.provider === "claude") push("assistant", m.raw.content as Block[]);
      else {
        const blocks: Block[] = [];
        if (m.content) blocks.push({ type: "text", text: m.content });
        for (const c of m.toolCalls ?? []) {
          let input: unknown = {};
          try { input = JSON.parse(c.args || "{}"); } catch {}
          blocks.push({ type: "tool_use", id: c.id, name: c.name, input });
        }
        push("assistant", blocks.length ? blocks : [{ type: "text", text: "(kosong)" }]);
      }
    }
    return out;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    let msg: Anthropic.Beta.Messages.BetaMessage;
    try {
      const stream = this.api().beta.messages.stream(
        {
          model: req.model ?? this.model,
          max_tokens: 64_000,
          betas: BETAS,
          system: ClaudeProvider.systemBlocks(req.system, req.systemStableChars, this.cacheTtl),
          messages: ClaudeProvider.toMessages(req.messages),
          // caching otomatis untuk ekor percakapan yang terus tumbuh (breakpoint bergerak maju)
          cache_control: this.cacheTtl === "1h" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" },
          ...(req.tools.length
            ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as any, eager_input_streaming: true })) }
            : {}),
          thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
          output_config: { effort: req.effort ?? this.effort },
          ...(this.fallbacks ? { fallbacks: "default" as const } : {}),
        },
        { signal: req.signal },
      );
      if (req.onDelta) stream.on("text", (d) => req.onDelta!(d));
      msg = await stream.finalMessage();
    } catch (e) {
      throw this.mapError(e, req.signal);
    }

    if (msg.stop_reason === "refusal")
      throw new ProviderError(`Claude menolak permintaan (kategori: ${msg.stop_details?.category ?? "-"})`, "fatal", this.name);
    const content = msg.content as any[];
    let last = -1;
    content.forEach((b, i) => b.type === "fallback" && (last = i));
    const live = content.slice(last + 1);
    const toolUses = live.filter((b) => b.type === "tool_use");
    // input tool yang terpotong max_tokens bisa terlihat valid: jangan dijalankan
    if (msg.stop_reason === "max_tokens" && toolUses.length)
      throw new ProviderError("input tool terpotong (max_tokens) — giliran ini tidak dijalankan", "fatal", this.name);
    const u = msg.usage;
    return {
      text: live.filter((b) => b.type === "text").map((b) => b.text).join(""),
      toolCalls: toolUses.map((b) => ({ id: b.id, name: b.name, args: JSON.stringify(b.input ?? {}) })),
      usage: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
      raw: { provider: this.name, content: echoContent(content) },
    };
  }

  private mapError(e: unknown, signal?: AbortSignal): unknown {
    if (signal?.aborted || e instanceof Anthropic.APIUserAbortError) return Object.assign(new Error("aborted"), { name: "AbortError" });
    const msg = (e as any)?.message ?? String(e);
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
      return new ProviderError(`Claude: ${msg} — jalankan: ant auth login`, "auth", this.name);
    if (e instanceof Anthropic.RateLimitError) return new ProviderError(`Claude rate limit: ${msg}`, "limit", this.name);
    if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(msg)) return new ProviderError(`Claude: kredit API habis — ${msg}`, "limit", this.name);
    if (e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError) return new ProviderError(`Claude: ${msg}`, "transient", this.name);
    if (e instanceof Anthropic.NotFoundError && /model/i.test(msg)) return new ProviderError(`Claude: ${msg}`, "model", this.name);
    if (e instanceof Anthropic.APIError) return new ProviderError(`Claude HTTP ${e.status}: ${msg}`, "fatal", this.name);
    return new ProviderError(`Claude: ${msg}`, "transient", this.name); // mis. JSON input tool tidak bisa diparse
  }
}
