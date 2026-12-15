/**
 * OpenCode Go — endpoint OpenAI Chat Completions.
 * Base: https://opencode.ai/inference/go/openai/v1  (daftar model: https://opencode.ai/inference/go/v1/models)
 * Aturan Go: kirim User-Agent sendiri + header `x-opencode-session` yang stabil per percakapan.
 * Kunci: env OPENCODE_API_KEY atau `pralite login opencode-go`.
 */
import type { AuthStore } from "./auth-store.ts";
import { classifyHttp, ProviderError, type ChatRequest, type ChatResponse, type Effort, type Msg, type Provider } from "./types.ts";

import { USER_AGENT } from "../version.ts";
export { USER_AGENT };

export class OpencodeGoProvider implements Provider {
  readonly name = "opencode-go";
  constructor(private store: AuthStore, readonly model: string, private baseUrl: string, readonly cheapModel?: string, readonly effort?: Effort) {}

  /** skala Pralite → `reasoning_effort` OpenAI-compatible (low | medium | high) */
  static reasoningEffort(e?: Effort) {
    return e === "xhigh" || e === "max" ? "high" : e;
  }

  async listModels() {
    const key = this.key();
    const headers: Record<string, string> = { "User-Agent": USER_AGENT, ...(key ? { Authorization: `Bearer ${key}` } : {}) };
    const r = await fetch(this.baseUrl.replace(/\/openai\/v1\/?$/, "/v1") + "/models", { headers, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j: any = await r.json();
    return (j.data ?? []).filter((m: any) => !m.type || m.type === "chat").map((m: any) => m.id as string);
  }

  private key() {
    return process.env.OPENCODE_API_KEY || this.store.read().opencodeGo?.key;
  }
  available() {
    return !!this.key();
  }

  static toWire(system: string, messages: Msg[]) {
    const out: any[] = [{ role: "system", content: system }];
    for (const m of messages) {
      if (m.role === "user") out.push({ role: "user", content: m.content }); // gambar: hanya penanda ID di teks (model belum tentu bisa melihat)
      else if (m.role === "assistant")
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
    let res: Response;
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
        body: JSON.stringify({
          model: req.model ?? this.model,
          messages: OpencodeGoProvider.toWire(req.system, req.messages),
          ...((req.effort ?? this.effort) ? { reasoning_effort: OpencodeGoProvider.reasoningEffort(req.effort ?? this.effort) } : {}),
          ...(req.tools.length
            ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })), tool_choice: "auto" }
            : {}),
        }),
      });
    } catch (e: any) {
      if (e?.name === "AbortError") throw e;
      throw new ProviderError(`OpenCode Go: ${e?.message ?? e}`, "transient", this.name);
    }
    const text = await res.text();
    if (!res.ok) throw new ProviderError(`OpenCode Go HTTP ${res.status}: ${text.slice(0, 300)}`, classifyHttp(res.status), this.name);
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
