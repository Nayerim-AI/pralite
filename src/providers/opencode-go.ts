/**
 * OpenCode Go — endpoint OpenAI Chat Completions.
 * Base: https://opencode.ai/inference/go/openai/v1  (daftar model: https://opencode.ai/inference/go/v1/models)
 * Aturan Go: kirim User-Agent sendiri + header `x-opencode-session` yang stabil per percakapan.
 * Kunci: env OPENCODE_API_KEY atau `pralite login opencode-go`.
 */
import type { AuthStore } from "./auth-store.ts";
import { pickImages } from "./images.ts";
import { classifyHttp, ProviderError, type ChatRequest, type ChatResponse, type Effort, type Msg, type Provider } from "./types.ts";

import { USER_AGENT } from "../version.ts";
export { USER_AGENT };

export class OpencodeGoProvider implements Provider {
  readonly name = "opencode-go";
  private visionByModel?: Map<string, boolean>;
  private visionRetryAt = 0;
  private modelsFetch?: Promise<string[]>;
  constructor(private store: AuthStore, readonly model: string, private baseUrl: string, readonly cheapModel?: string, readonly effort?: Effort) {}

  /** skala Pralite → `reasoning_effort` OpenAI-compatible (low | medium | high) */
  static reasoningEffort(e?: Effort) {
    return e === "xhigh" || e === "max" ? "high" : e;
  }

  private async fetchModels(key = this.key()): Promise<string[]> {
    const headers: Record<string, string> = { "User-Agent": USER_AGENT, ...(key ? { Authorization: `Bearer ${key}` } : {}) };
    const r = await fetch(this.baseUrl.replace(/\/openai\/v1\/?$/, "/v1") + "/models", { headers, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new ProviderError(`HTTP ${r.status}`, classifyHttp(r.status), this.name);
    const j: any = await r.json();
    const chat = (j.data ?? []).filter((m: any) => !m.type || m.type === "chat");
    const vision = new Map<string, boolean>();
    for (const m of chat) {
      if (typeof m.id === "string" && Array.isArray(m.modalities?.input)) {
        vision.set(m.id, m.modalities.input.some((x: unknown) => typeof x === "string" && x.startsWith("image/")));
      }
    }
    this.visionByModel = vision;
    return chat.map((m: any) => m.id as string);
  }

  /** `key` eksplisit dipakai untuk menguji key baru sebelum disimpan (key salah → HTTP 401) */
  async listModels(key?: string) {
    return this.fetchModels(key);
  }

  async supportsImages(model = this.model): Promise<boolean> {
    if (this.visionByModel?.has(model)) return this.visionByModel.get(model)!;
    if (!this.visionByModel && Date.now() >= this.visionRetryAt) {
      try {
        this.modelsFetch ??= this.fetchModels().finally(() => { this.modelsFetch = undefined; });
        await this.modelsFetch;
      } catch {
        this.visionRetryAt = Date.now() + 300_000;
        return true;
      }
    }
    return this.visionByModel?.get(model) ?? true;
  }

  /**
   * 400 `upstream_error` / `model_rejected_request` = backend model menolak request, bukan salah payload kita
   * (pernah terjadi sekali di tengah run panjang lalu lancar lagi): dianggap sementara → dicoba ulang, lalu failover.
   */
  static classify(status: number, body: string) {
    if (status === 400 && /model_rejected_request|upstream_error/.test(body)) return "transient" as const;
    return classifyHttp(status, body);
  }

  private key() {
    return process.env.OPENCODE_API_KEY || this.store.read().opencodeGo?.key;
  }
  available() {
    return !!this.key();
  }

  static toWire(system: string, messages: Msg[], withImages = true) {
    const out: any[] = [{ role: "system", content: system }];
    const imgs = withImages ? pickImages(messages) : new Map();
    for (const m of messages) {
      if (m.role === "user") {
        const im = imgs.get(m);
        out.push({
          role: "user",
          content: im
            ? [{ type: "text", text: m.content }, ...im.map((i: { mime: string; data: string }) => ({ type: "image_url", image_url: { url: `data:${i.mime};base64,${i.data}` } }))]
            : m.content,
        });
      } else if (m.role === "assistant")
        out.push({
          role: "assistant",
          content: m.content || null,
          ...(m.toolCalls?.length
            ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args || "{}" } })) }
            : {}),
        });
      else out.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
    }
    return out;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const key = this.key();
    if (!key) throw new ProviderError("OpenCode Go belum login", "auth", this.name);
    const model = req.model ?? this.model;
    const hasImages = req.messages.some((m) => m.role === "user" && m.images?.length);
    const withImages = hasImages ? await this.supportsImages(model) : false;
    let res: Response;
    let payload = "";
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        signal: req.signal,
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
          "x-opencode-session": `ses_${req.sessionId}`,
        },
        body: (payload = JSON.stringify({
          model,
          messages: OpencodeGoProvider.toWire(req.system, req.messages, withImages),
          ...((req.effort ?? this.effort) ? { reasoning_effort: OpencodeGoProvider.reasoningEffort(req.effort ?? this.effort) } : {}),
          ...(req.tools.length
            ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })), tool_choice: "auto" }
            : {}),
        })),
      });
    } catch (e: any) {
      if (e?.name === "AbortError") throw e;
      throw new ProviderError(`OpenCode Go: ${e?.message ?? e}`, "transient", this.name);
    }
    const text = await res.text();
    if (!res.ok) {
      // konteks request ikut dicatat (tanpa isi pesan) supaya penolakan upstream bisa dilacak dari log
      const ctx = `model=${model} pesan=${req.messages.length} alat=${req.tools.length} gambar=${withImages ? "ya" : "tidak"} body=${Math.round(payload.length / 1024)}KB`;
      throw new ProviderError(`OpenCode Go HTTP ${res.status}: ${text.slice(0, 600)} [${ctx}]`, OpencodeGoProvider.classify(res.status, text), this.name);
    }
    const j = JSON.parse(text);
    const msg = j.choices?.[0]?.message ?? {};
    if (msg.content) req.onDelta?.(msg.content);
    return {
      text: msg.content ?? "",
      toolCalls: (msg.tool_calls ?? []).map((c: any) => ({ id: c.id, name: c.function?.name, args: c.function?.arguments ?? "{}" })),
      usage: (() => {
        const cached = j.usage?.prompt_tokens_details?.cached_tokens ?? 0;
        return { input: Math.max(0, (j.usage?.prompt_tokens ?? 0) - cached), output: j.usage?.completion_tokens ?? 0, cacheRead: cached, cacheWrite: 0 };
      })(),
    };
  }
}
