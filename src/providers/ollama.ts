/**
 * Ollama — Ollama Cloud (https://ollama.com, pakai API key) atau server Ollama sendiri (tanpa key).
 *
 * Memakai API asli Ollama (/api/chat), bukan endpoint OpenAI-compatible-nya: di sana ukuran konteks tidak bisa diatur,
 * padahal bawaan server lokal sering cuma 4 ribu token dan kelebihannya dibuang TANPA error. Di sini `num_ctx` selalu
 * dikirim, dan prompt yang tidak muat ditolak (`truncate: false`) supaya agen tidak diam-diam kehilangan instruksinya.
 *
 * Alamat, key, dan model default disimpan di auth.json (dashboard → login, atau `pralite login ollama`).
 */
import type { AuthStore, OllamaAuth } from "./auth-store.ts";
import { pickImages } from "./images.ts";
import { classifyHttp, isNetworkError, ProviderError, type ChatRequest, type ChatResponse, type Effort, type Msg, type Provider, type ToolCall } from "./types.ts";
import { USER_AGENT } from "../version.ts";

export const OLLAMA_CLOUD = "https://ollama.com";
/** model default di cloud: bisa memakai alat & melihat gambar, konteks 1 juta token */
const CLOUD_MODEL = "deepseek-v4.1-flash";
const NAME = "ollama";

export interface OllamaModelInfo {
  /** completion | tools | thinking | vision | …; undefined = server lama yang tidak melaporkannya */
  caps?: Set<string>;
  /** konteks maksimum model */
  context?: number;
  /** tingkat berpikir yang diterima model: true/false saja, atau nama ("low", "high", …) */
  think?: (string | boolean)[];
  /** dijalankan di cloud lewat server lokal */
  remote: boolean;
}

/** "192.168.1.5:11434", "http://server:11434/api" → "http://server:11434"; undefined = bukan alamat */
export function ollamaUrl(raw: string): string | undefined {
  const s = raw.trim();
  if (!/^https?:\/\//i.test(s) && !/^(localhost|[\w-]+(\.[\w-]+)*)(:\d{1,5})(\/.*)?$/i.test(s)) return undefined;
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`); } catch { throw new Error(`alamat Ollama tidak valid: ${s}`); }
  if (u.username || u.password) throw new Error("alamat Ollama tidak boleh berisi username/password");
  return `${u.origin}${u.pathname.replace(/\/(api|v1)?\/*$/, "")}`;
}
export const isOllamaCloud = (url: string) => { try { return /(^|\.)ollama\.com$/.test(new URL(url).hostname); } catch { return false; } };

const headers = (key?: string) => ({ "Content-Type": "application/json", "User-Agent": USER_AGENT, ...(key ? { Authorization: `Bearer ${key}` } : {}) });

/** request pendek (daftar model, info, saldo) → JSON; error jaringan & HTTP jadi ProviderError */
export async function ollamaJson(url: string, path: string, key?: string, body?: unknown): Promise<any> {
  let r: Response;
  try {
    r = await fetch(url + path, { headers: headers(key), signal: AbortSignal.timeout(10_000), ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  } catch (e: any) {
    throw new ProviderError(`Ollama tidak bisa dihubungi di ${url} (${e?.message ?? e})`, "transient", NAME);
  }
  const text = await r.text();
  if (!r.ok) throw new ProviderError(`Ollama HTTP ${r.status}: ${errorText(text)}`, classifyHttp(r.status, text), NAME);
  try { return JSON.parse(text); } catch { throw new ProviderError(`${url} tidak menjawab seperti Ollama`, "fatal", NAME); }
}
const errorText = (body: string) => { try { const e = JSON.parse(body).error; return String(e?.message ?? e).slice(0, 400); } catch { return body.slice(0, 200); } };

/** model yang bisa dipakai agen: harus bisa memanggil tool (server lama tidak melaporkan kemampuan → ikut ditampilkan) */
async function usableModels(url: string, key?: string): Promise<string[]> {
  const j = await ollamaJson(url, "/api/tags", key);
  if (!Array.isArray(j?.models)) throw new ProviderError(`${url} tidak menjawab seperti Ollama`, "fatal", NAME);
  return j.models.filter((m: any) => typeof m?.name === "string" && (!Array.isArray(m.capabilities) || m.capabilities.includes("tools"))).map((m: any) => m.name as string);
}

/**
 * Hubungkan Ollama: `raw` = alamat server, atau API key Ollama Cloud. Diuji dulu; yang gagal tidak disimpan
 * (kecuali cloud sedang gangguan → `warning`). Model default: yang dipilih sebelumnya kalau masih ada.
 */
export async function connectOllama(raw: string, prev?: OllamaAuth, cloud = OLLAMA_CLOUD): Promise<{ auth: OllamaAuth; warning?: string }> {
  const url = ollamaUrl(raw);
  if (url) {
    if (isOllamaCloud(url)) throw new Error("Ollama Cloud butuh API key: isi key dari ollama.com/settings/keys, bukan alamatnya");
    const models = await usableModels(url);
    if (!models.length) throw new Error(`Ollama di ${url} jalan, tapi belum punya model yang bisa memakai alat. Unduh dulu di servernya, mis. ollama pull qwen3`);
    return { auth: { url, model: prev?.model && models.includes(prev.model) ? prev.model : models[0] } };
  }
  const key = raw.trim();
  let warning: string | undefined;
  try {
    await ollamaJson(cloud, "/api/balance", key); // /api/tags di cloud terbuka untuk umum, jadi tidak membuktikan key-nya
  } catch (e: any) {
    if (e instanceof ProviderError && e.kind === "auth") throw e;
    warning = `key disimpan, tapi belum bisa diuji: ${String(e?.message ?? e).slice(0, 200)}`;
  }
  const models = await usableModels(cloud, key).catch(() => [] as string[]);
  const model = [prev?.model, CLOUD_MODEL].find((m) => m && models.includes(m)) ?? models[0] ?? CLOUD_MODEL;
  return { auth: { url: cloud, key, model }, warning };
}

const RANK = ["minimal", "low", "medium", "high", "xhigh", "max"];

export class OllamaProvider implements Provider {
  readonly name = NAME;
  private infos = new Map<string, { until: number; info: OllamaModelInfo }>();
  constructor(private store: AuthStore, private cfg: { model: string; contextTokens: number; effort?: Effort }, readonly cheapModel?: string) {}

  private conn() {
    const a = this.store.read().ollama;
    return a?.url ? a : undefined;
  }
  get model() {
    return this.cfg.model || this.conn()?.model || "";
  }
  get effort() {
    return this.cfg.effort;
  }
  available() {
    return !!this.conn();
  }
  async listModels() {
    const c = this.conn();
    if (!c) throw new ProviderError("Ollama belum dihubungkan", "auth", NAME);
    return usableModels(c.url, c.key);
  }

  /** kemampuan & ukuran konteks model; server tidak menjawab → kosong, dicoba lagi semenit kemudian */
  async info(model: string): Promise<OllamaModelInfo> {
    const c = this.conn();
    if (!c || !model) return { remote: false };
    const id = `${c.url} ${model}`;
    const hit = this.infos.get(id);
    if (hit && hit.until > Date.now()) return hit.info;
    let info: OllamaModelInfo = { remote: isOllamaCloud(c.url) };
    let ttl = 60_000;
    try {
      const j = await ollamaJson(c.url, "/api/show", c.key, { model });
      const ctx = Number(Object.entries(j.model_info ?? {}).find(([k]) => k.endsWith(".context_length"))?.[1]);
      info = {
        remote: info.remote || !!j.remote_host,
        ...(Array.isArray(j.capabilities) ? { caps: new Set<string>(j.capabilities) } : {}),
        ...(ctx > 0 ? { context: ctx } : {}),
        ...(Array.isArray(j.thinking?.values) ? { think: j.thinking.values } : {}),
      };
      ttl = 600_000;
    } catch {}
    this.infos.set(id, { until: Date.now() + ttl, info });
    return info;
  }
  async supportsImages(model = this.model) {
    return !!(await this.info(model)).caps?.has("vision");
  }
  /** konteks yang benar-benar dipakai: di server sendiri dibatasi config supaya RAM/VRAM tidak habis, di cloud penuh */
  async contextTokens(model = this.model) {
    const i = await this.info(model);
    return i.remote ? i.context : Math.min(i.context ?? Infinity, this.cfg.contextTokens);
  }

  /**
   * Effort Pralite → `think`. Model bertingkat: tingkat tertinggi yang tidak melebihi permintaan; model nyala/mati:
   * low = tidak berpikir dulu, selebihnya berpikir. undefined = bawaan model.
   */
  static think(effort: Effort | undefined, i: OllamaModelInfo): string | boolean | undefined {
    if (!effort || !i.caps?.has("thinking")) return undefined;
    const levels = (i.think ?? []).filter((x): x is string => typeof x === "string" && RANK.includes(x)).sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b));
    if (levels.length) return levels.filter((l) => RANK.indexOf(l) <= RANK.indexOf(effort)).at(-1) ?? levels[0];
    return i.think && !i.think.includes(false) ? undefined : effort !== "low";
  }

  /** penalaran giliran sebelumnya ikut dikirim hanya ke model yang menulisnya */
  static toWire(system: string, messages: Msg[], withImages: boolean, model: string) {
    const out: any[] = [{ role: "system", content: system }];
    const imgs = withImages ? pickImages(messages) : new Map();
    for (const m of messages) {
      if (m.role === "user") out.push({ role: "user", content: m.content, ...(imgs.get(m) ? { images: imgs.get(m).map((i: { data: string }) => i.data) } : {}) });
      else if (m.role === "tool") out.push({ role: "tool", content: m.content, tool_name: m.name, tool_call_id: m.toolCallId });
      else {
        const thought = m.raw?.provider === NAME && m.raw.model === model ? (m.raw.content[0] as any)?.text : undefined;
        out.push({
          role: "assistant",
          content: m.content,
          ...(thought ? { thinking: thought } : {}),
          ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c, index) => ({ id: c.id, function: { index, name: c.name, arguments: parseArgs(c.args) } })) } : {}),
        });
      }
    }
    return out;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const c = this.conn();
    if (!c) throw new ProviderError("Ollama belum dihubungkan", "auth", NAME);
    const model = req.model || this.model;
    if (!model) throw new ProviderError("Ollama: belum ada model yang dipilih", "fatal", NAME);
    const info = await this.info(model);
    if (req.tools.length && info.caps && !info.caps.has("tools")) throw new ProviderError(`Model Ollama ${model} tidak bisa memakai alat (tools), pilih model lain`, "fatal", NAME);
    const think = OllamaProvider.think(req.effort ?? this.effort, info);
    const window = info.remote ? undefined : await this.contextTokens(model);
    let res: Response;
    try {
      res = await fetch(`${c.url}/api/chat`, {
        method: "POST",
        signal: req.signal,
        headers: headers(c.key),
        // server kecil bisa butuh lama membaca prompt panjang sebelum token pertama; yang macet dihentikan watcher
        timeout: false,
        body: JSON.stringify({
          model,
          stream: true,
          truncate: false,
          shift: false,
          messages: OllamaProvider.toWire(req.system, req.messages, !!info.caps?.has("vision"), model),
          ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
          ...(think !== undefined ? { think } : {}),
          ...(window ? { options: { num_ctx: window } } : {}),
        }),
      });
    } catch (e: any) {
      if (e?.name === "AbortError") throw e;
      throw new ProviderError(`Ollama tidak bisa dihubungi di ${c.url} (${e?.message ?? e})`, "transient", NAME);
    }
    if (!res.ok || !res.body) {
      const body = await res.text();
      if (res.status === 400 && /context length/i.test(body))
        throw new ProviderError(`Percakapan tidak muat di konteks ${model}${window ? ` (${window} token). Naikkan provider.ollama.contextTokens di ~/.pralite/config.json, atau pakai model yang konteksnya lebih besar` : ""}`, "fatal", NAME);
      throw new ProviderError(`Ollama HTTP ${res.status}: ${errorText(body)}`, classifyHttp(res.status, body), NAME);
    }

    let text = "";
    let thought = "";
    let end: any;
    const calls: ToolCall[] = [];
    const line = (l: string) => {
      if (!l.trim()) return;
      const j = JSON.parse(l);
      if (j.error) throw new ProviderError(`Ollama: ${errorText(l)}`, "transient", NAME);
      const m = j.message ?? {};
      if (m.thinking) thought += m.thinking;
      if (m.content) { text += m.content; req.onDelta?.(m.content); }
      for (const t of m.tool_calls ?? []) calls.push({ id: t.id || `call_${crypto.randomUUID().slice(0, 8)}`, name: t.function?.name, args: JSON.stringify(t.function?.arguments ?? {}) });
      if (j.done) end = j;
    };
    try {
      const dec = new TextDecoder();
      let buf = "";
      for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
        const parts = (buf + dec.decode(chunk, { stream: true })).split("\n");
        buf = parts.pop()!;
        for (const p of parts) line(p);
      }
      line(buf);
    } catch (e: any) {
      if (e instanceof ProviderError || e?.name === "AbortError" || req.signal?.aborted) throw e;
      if (e instanceof SyntaxError || isNetworkError(e)) end = undefined;
      else throw e;
    }
    // tanpa `done` jawabannya terpotong, walau HTTP-nya 200
    if (!end) throw new ProviderError("Ollama: jawaban terputus sebelum selesai", "transient", NAME);
    const cached = end.prompt_eval_cached_count ?? 0;
    return {
      text,
      toolCalls: calls,
      ...(thought ? { raw: { provider: NAME, model, content: [{ type: "thinking", text: thought }] } } : {}),
      usage: { input: Math.max(0, (end.prompt_eval_count ?? 0) - cached), output: end.eval_count ?? 0, cacheRead: cached, cacheWrite: 0 },
    };
  }
}

const parseArgs = (s: string) => { try { const v = JSON.parse(s || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
