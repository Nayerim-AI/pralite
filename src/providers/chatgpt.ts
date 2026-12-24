/**
 * ChatGPT plan via "Sign in with ChatGPT" (token sharing untuk aplikasi open-source, preview).
 * Docs: https://developers.openai.com/siwc/token-sharing-open-source
 *
 * - OAuth + PKCE dengan dynamic client registration: login pertama memakai
 *   client_id=dynamic_agent_client, callback mengembalikan client_id milik kita yang disimpan.
 * - Redirect loopback http://127.0.0.1:<port>/auth/callback (bukan "localhost").
 * - Scope wajib `chatgpt.tokens.use.direct`.
 * - Inferensi: POST https://api.openai.com/v1/responses, store:false, stream:true.
 * Tidak memakai endpoint ChatGPT backend-api dan tidak memakai client id Codex.
 */
import { stampLogin, type AuthStore, type ChatgptAuth } from "./auth-store.ts";
import { pickImages } from "./images.ts";
import { classifyHttp, ProviderError, type ChatRequest, type ChatResponse, type Effort, type Msg, type Provider, type RawContent, type ToolCall } from "./types.ts";

const ISSUER = "https://auth.openai.com";
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const RESOURCE = "https://api.openai.com/v1";
const API = "https://api.openai.com/v1";
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const APP_NAME = "Pralite";

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  Buffer.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf)).toString("base64url");
const randomStr = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

function decodeJwt(t: string): { header: any; payload: any; signed: string; sig: Uint8Array<ArrayBuffer> } {
  const [h, p, s] = t.split(".");
  return {
    header: JSON.parse(Buffer.from(h, "base64url").toString()),
    payload: JSON.parse(Buffer.from(p, "base64url").toString()),
    signed: `${h}.${p}`,
    sig: Uint8Array.from(Buffer.from(s, "base64url")) as Uint8Array<ArrayBuffer>,
  };
}

async function verifyIdToken(idToken: string, clientId: string, nonce: string) {
  const { header, payload, signed, sig } = decodeJwt(idToken);
  const disco = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json();
  const jwks = await (await fetch(disco.jwks_uri)).json();
  const jwk = jwks.keys.find((k: any) => k.kid === header.kid) ?? jwks.keys[0];
  if (header.alg !== "RS256") throw new Error(`alg id_token tidak didukung: ${header.alg}`);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, new TextEncoder().encode(signed));
  if (!ok) throw new Error("tanda tangan id_token tidak valid");
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (payload.iss !== ISSUER && payload.iss !== `${ISSUER}/`) throw new Error("issuer id_token salah");
  if (!aud.includes(clientId)) throw new Error("audience id_token salah");
  if (payload.exp * 1000 < Date.now()) throw new Error("id_token kedaluwarsa");
  if (payload.nonce !== nonce) throw new Error("nonce id_token salah");
  return payload;
}

function openBrowser(url: string) {
  const cmd =
    process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url]
    : process.platform === "darwin" ? ["open", url]
    : ["xdg-open", url];
  try { Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" }); } catch {}
}

export interface ChatgptLogin {
  /** halaman persetujuan yang dibuka user di browser */
  url: string;
  /** selesai lewat callback loopback (browser di mesin ini) atau submit() (browser di komputer lain) */
  done: Promise<ChatgptAuth>;
  /** alamat callback yang disalin user dari address bar; salah tempel = error, login tetap menunggu */
  submit(callbackUrl: string): void;
  cancel(reason?: string): void;
}

/** Ambil parameter callback dari alamat yang ditempel (URL penuh, tanpa skema, atau query string saja). */
export function parseCallback(raw: string): URLSearchParams {
  const s = raw.trim();
  const q = new URLSearchParams(s.includes("?") ? s.slice(s.indexOf("?") + 1).split("#")[0] : s);
  if (!q.get("state") || !(q.get("code") || q.get("error")))
    throw new Error("alamat tidak lengkap — salin seluruh isi address bar yang diawali http://127.0.0.1 (ada code= dan state=)");
  return q;
}

/**
 * Mulai login ChatGPT. OpenAI selalu mengarahkan browser ke 127.0.0.1 = komputer tempat BROWSER berjalan. Kalau itu
 * bukan mesin Pralite (dashboard dibuka dari laptop, Pralite di server), halamannya gagal dimuat dan user menempel
 * alamatnya lewat submit(). Kode di alamat itu sekali pakai dan tidak berguna tanpa `verifier` PKCE yang tetap di sini.
 */
export async function startChatgptLogin(store: AuthStore, opts: { hint?: boolean; timeoutMs?: number; ports?: number[] } = {}): Promise<ChatgptLogin> {
  const hostId = store.hostId();
  const saved = store.read().chatgpt;
  const verifier = randomStr(48);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const state = randomStr(16);
  const nonce = randomStr(16);

  let resolveCb!: (q: URLSearchParams) => void;
  let rejectCb!: (e: Error) => void;
  const got = new Promise<URLSearchParams>((res, rej) => ((resolveCb = res), (rejectCb = rej)));
  const accept = (q: URLSearchParams) => {
    if (q.get("state") !== state) throw new Error("state OAuth tidak cocok — alamat ini dari percobaan login lain, ulangi dari tautan yang terakhir");
    resolveCb(q);
  };

  // listener dulu, baru buka browser
  let server: ReturnType<typeof Bun.serve> | undefined;
  for (const port of opts.ports ?? [1455, 1456, 1457, 1458]) {
    try {
      server = Bun.serve({
        hostname: "127.0.0.1",
        port,
        fetch(req) {
          const u = new URL(req.url);
          if (u.pathname !== "/auth/callback") return new Response("not found", { status: 404 });
          const page = (text: string, status = 200) => new Response(`<!doctype html><meta charset="utf-8"><h3>${text}</h3>`, { status, headers: { "content-type": "text/html; charset=utf-8" } });
          try {
            accept(u.searchParams);
          } catch {
            return page("Alamat ini dari percobaan login lain. Ulangi dari Pralite.", 400);
          }
          return page(u.searchParams.get("error") ? "Login dibatalkan. Tab ini boleh ditutup." : "Login diterima. Tab ini boleh ditutup, kembali ke Pralite.");
        },
      });
      break;
    } catch {}
  }
  if (!server) throw new Error("port 1455-1458 terpakai semua");
  const redirect = `http://127.0.0.1:${server.port}/auth/callback`;

  const q = new URLSearchParams({
    client_id: saved?.clientId ?? "dynamic_agent_client",
    ...(saved?.clientId ? {} : { agent_name_hint: APP_NAME }),
    ext_agent_host_id: hostId,
    response_type: "code",
    redirect_uri: redirect,
    scope: SCOPE,
    resource: RESOURCE,
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(opts.hint !== false && saved?.idToken ? { id_token_hint: saved.idToken } : {}),
  });

  const minutes = Math.round((opts.timeoutMs ?? 300_000) / 60_000);
  const timer = setTimeout(() => rejectCb(new Error(`login timeout (${minutes} menit)`)), opts.timeoutMs ?? 300_000);
  const done = got
    .finally(() => {
      clearTimeout(timer);
      setTimeout(() => server!.stop(true), 500); // beri waktu halaman "boleh ditutup" terkirim
    })
    .then((cb) => exchangeCode(store, cb, { saved, verifier, nonce, redirect }));
  done.catch(() => {}); // pemanggil boleh membaca hasilnya belakangan
  return { url: `${AUTHORIZE}?${q}`, done, submit: (raw) => accept(parseCallback(raw)), cancel: (reason = "login dibatalkan") => rejectCb(new Error(reason)) };
}

async function exchangeCode(store: AuthStore, cb: URLSearchParams, p: { saved?: ChatgptAuth; verifier: string; nonce: string; redirect: string }): Promise<ChatgptAuth> {
  const { saved } = p;
  if (cb.get("error")) throw new Error(`login ditolak: ${cb.get("error")} ${cb.get("error_description") ?? ""}`.trim());
  const code = cb.get("code");
  if (!code) throw new Error("callback tanpa code");
  const clientId = cb.get("client_id") ?? saved?.clientId;
  if (!clientId || clientId === "dynamic_agent_client") throw new Error("callback tidak mengembalikan client_id hasil registrasi");
  if (saved?.clientId && clientId !== saved.clientId) throw new Error("client_id callback berbeda dari yang tersimpan; login ditolak (ganti akun: logout ChatGPT dulu)");

  const tr = await fetch(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: p.verifier, redirect_uri: p.redirect, resource: RESOURCE }),
    signal: AbortSignal.timeout(30_000),
  });
  const tok: any = await tr.json().catch(() => ({}));
  if (!tr.ok) throw new Error(`token exchange gagal: ${tr.status} ${tok.error ?? ""} ${tok.error_description ?? ""}`.trim());
  const scope: string = tok.scope ?? "";
  if (!scope.split(" ").includes("chatgpt.tokens.use.direct"))
    throw new Error("akun tidak memberi izin pemakaian ChatGPT plan (scope chatgpt.tokens.use.direct tidak ada)");
  const claims = tok.id_token ? await verifyIdToken(tok.id_token, clientId, p.nonce) : {};

  const auth: ChatgptAuth = {
    clientId,
    access: tok.access_token,
    refresh: tok.refresh_token,
    idToken: tok.id_token,
    expiresAt: Date.now() + (tok.expires_in ?? 3600) * 1000,
    scope,
    sub: claims.sub,
    email: claims.email,
  };
  try {
    auth.model = (await listChatgptModels(auth.access))[0];
  } catch {}
  store.update((d) => {
    d.chatgpt = auth;
    stampLogin(d, "chatgpt");
  });
  return auth;
}

/** Login dari terminal: browser dibuka otomatis di mesin ini. */
export async function loginChatgpt(store: AuthStore, log: (s: string) => void = console.log): Promise<ChatgptAuth> {
  const login = await startChatgptLogin(store);
  log(`Buka URL ini untuk login ChatGPT (browser dibuka otomatis):\n${login.url}\n`);
  openBrowser(login.url);
  return login.done;
}

export async function listChatgptModels(access: string): Promise<string[]> {
  const r = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    let msg = t;
    try { msg = JSON.parse(t).error?.message ?? t; } catch {}
    throw new Error(`HTTP ${r.status}${msg ? `: ${msg.slice(0, 160)}` : ""}`);
  }
  const j: any = await r.json();
  return parseChatgptModels(j);
}

/** Bentuk respons bisa `{data:[...]}` atau `{models:[...]}`, entri berupa string atau objek. */
export function parseChatgptModels(j: any): string[] {
  const raw: any[] = Array.isArray(j) ? j : (j?.data ?? j?.models ?? []);
  const id = (m: any) => (typeof m === "string" ? m : (m?.slug ?? m?.id ?? m?.name));
  const listed = raw.filter((m) => typeof m === "string" || !m?.visibility || m.visibility === "list");
  const ids = [...new Set((listed.length ? listed : raw).map(id).filter((x): x is string => typeof x === "string" && !!x))];
  if (!ids.length) throw new Error(`respons /models tanpa model (kunci: ${Object.keys(j ?? {}).join(", ") || "-"}, ${raw.length} entri)`);
  return ids;
}

export async function logoutChatgpt(store: AuthStore) {
  const a = store.read().chatgpt;
  if (!a) return;
  try {
    const disco = await (await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) })).json();
    if (disco.revocation_endpoint)
      await fetch(disco.revocation_endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: a.refresh, token_type_hint: "refresh_token", client_id: a.clientId }),
      });
  } catch {}
  store.update((d) => delete d.chatgpt);
}

export class ChatgptProvider implements Provider {
  readonly name = "chatgpt";
  private refreshing?: Promise<string>;
  private refused = new Map<string, number>();
  constructor(private store: AuthStore, private modelOverride?: string, readonly cheapModel?: string, readonly effort?: Effort) {}

  /** skala Pralite → `reasoning.effort` Responses API (tanpa "max") */
  static reasoningEffort(e?: Effort) {
    return e === "max" ? "xhigh" : e;
  }

  get model() {
    return this.modelOverride ?? this.store.read().chatgpt?.model ?? "gpt-6.2-sol";
  }
  available() {
    return !!this.store.read().chatgpt?.refresh;
  }

  async listModels() {
    return listChatgptModels(await this.token());
  }

  /** Refresh diserialisasi: refresh token berotasi. */
  private async token(): Promise<string> {
    const a = this.store.read().chatgpt;
    if (!a) throw new ProviderError("ChatGPT belum login (pralite login chatgpt)", "auth", this.name);
    if (a.expiresAt - 60_000 > Date.now()) return a.access;
    // refresh token berotasi: serve, assistant & worker berbagi auth.json → refresh di bawah kunci file, dan
    // kalau proses lain baru saja me-refresh, pakai token barunya (refresh token lama sudah tidak berlaku)
    this.refreshing ??= this.store.locked(async () => {
      const cur = this.store.read().chatgpt ?? a;
      if (cur.expiresAt - 60_000 > Date.now()) return cur.access;
      return this.refreshWith(cur);
    }).finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async refreshWith(a: ChatgptAuth): Promise<string> {
    const r = await fetch(TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: a.clientId, refresh_token: a.refresh, resource: RESOURCE }),
      signal: AbortSignal.timeout(30_000),
    });
    const t = await r.json().catch(() => ({}));
    if (!r.ok) {
      // 5xx = server OpenAI sedang bermasalah (sementara), bukan login yang ditolak
      const kind = r.status >= 500 || r.status === 429 ? "transient" : "auth";
      throw new ProviderError(`refresh token gagal: ${t.error ?? r.status}${kind === "auth" ? " — jalankan ulang pralite login chatgpt" : ""}`, kind, this.name);
    }
    this.store.update((d) => {
      d.chatgpt = { ...a, access: t.access_token, refresh: t.refresh_token ?? a.refresh, idToken: t.id_token ?? a.idToken, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000, scope: t.scope ?? a.scope };
    });
    return t.access_token as string;
  }

  /**
   * `keep` = provider/model tujuan: penalaran (terenkripsi) dari giliran sebelumnya ikut dikirim kalau berasal dari model
   * yang sama. Tanpa itu model harus berpikir dari awal di tiap langkah, dan prefix-nya tidak cocok dengan cache.
   */
  static toInput(messages: Msg[], keep?: { provider: string; model: string }, withImages = true) {
    const out: any[] = [];
    const imgs = withImages ? pickImages(messages) : new Map();
    for (const m of messages) {
      if (m.role === "user") {
        const im = imgs.get(m);
        out.push({
          role: "user",
          content: im ? [{ type: "input_text", text: m.content }, ...im.map((i: { mime: string; data: string }) => ({ type: "input_image", image_url: `data:${i.mime};base64,${i.data}` }))] : m.content,
        });
      }
      else if (m.role === "assistant") {
        const calls = [...(m.toolCalls ?? [])];
        let text = m.content;
        const say = () => { if (text) out.push({ role: "assistant", content: text }); text = ""; };
        const callOut = (c: ToolCall) => out.push({ type: "function_call", call_id: c.id, name: c.name, arguments: c.args || "{}" });
        // urutan asli penting: item penalaran harus tepat di depan pesan/tool yang dihasilkannya
        if (keep && m.raw?.provider === keep.provider && m.raw.model === keep.model)
          for (const it of m.raw.content as ResponseTrace[]) {
            if (it.type === "reasoning") out.push({ type: "reasoning", summary: it.summary, encrypted_content: it.encrypted_content });
            else if (it.type === "text") say();
            else { const i = calls.findIndex((c) => c.id === it.id); if (i >= 0) callOut(calls.splice(i, 1)[0]!); }
          }
        say();
        for (const c of calls) callOut(c);
      } else out.push({ type: "function_call_output", call_id: m.toolCallId, output: m.content });
    }
    return out;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const access = await this.token();
    const model = req.model ?? this.model;
    const effort = ChatgptProvider.reasoningEffort(req.effort ?? this.effort);
    const send = async (keep: boolean) => {
      try {
        return await fetch(`${API}/responses`, {
          method: "POST",
          signal: req.signal,
          headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify(responsesBody(req, { provider: this.name, model, effort, keep })),
        });
      } catch (e: any) {
        if (e?.name === "AbortError") throw e;
        throw new ProviderError(`ChatGPT: ${e?.message ?? e}`, "transient", this.name);
      }
    };
    const { res, text } = await withReasoning(this.refused, model, send);
    if (!res.ok || !res.body) throw new ProviderError(`ChatGPT HTTP ${res.status}: ${text.slice(0, 300)}`, classifyHttp(res.status, text), this.name);
    return parseResponsesStream(res.body, req.onDelta, this.name, model);
  }
}

/** Jejak satu giliran Responses API, urut seperti ditulis model; teks & argumen tool-nya sendiri ada di pesan. */
type ResponseTrace = { type: "reasoning"; summary: unknown[]; encrypted_content: string } | { type: "text" } | { type: "call"; id: string };

/** Body Responses API (ChatGPT, dan model OpenCode Go yang memakai API ini). `keep` = minta & kirim balik penalaran. */
export function responsesBody(req: ChatRequest, o: { provider: string; model: string; effort?: string; keep: boolean; withImages?: boolean }) {
  return {
    model: o.model,
    instructions: req.system,
    input: ChatgptProvider.toInput(req.messages, o.keep ? { provider: o.provider, model: o.model } : undefined, o.withImages),
    ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters })) } : {}),
    ...(o.effort ? { reasoning: { effort: o.effort } } : {}),
    ...(o.keep ? { include: ["reasoning.encrypted_content"] } : {}),
    store: false,
    stream: true,
    // arahkan request dengan prefix sama ke cache yang sama
    prompt_cache_key: req.sessionId,
  };
}

/**
 * Kirim dengan penalaran; kalau server menolaknya (HTTP 400), coba sekali lagi tanpa penalaran.
 * `refused` mencatat penolakan per model: kalau pesannya jelas soal penalaran, atau sudah tiga kali, berikutnya langsung
 * dikirim tanpa itu (sampai proses dimulai ulang). `text` = isi respons error.
 */
export async function withReasoning(refused: Map<string, number>, model: string, send: (keep: boolean) => Promise<Response>): Promise<{ res: Response; text: string }> {
  const keep = (refused.get(model) ?? 0) < 3;
  const res = await send(keep);
  if (res.ok) return { res, text: "" };
  const text = await res.text();
  if (!keep || res.status !== 400 || classifyHttp(400, text) !== "fatal") return { res, text };
  const again = await send(false);
  if (!again.ok) return { res, text };
  refused.set(model, (refused.get(model) ?? 0) + (/reasoning|encrypted|thinking/i.test(text) ? 3 : 1));
  return { res: again, text: "" };
}

/** Parser SSE Responses API. `response.completed` satu-satunya tanda sukses. */
export async function parseResponsesStream(body: ReadableStream<Uint8Array>, onDelta?: (t: string) => void, provider = "chatgpt", model?: string, onUsage?: (raw: any) => void): Promise<ChatResponse> {
  const label = provider === "chatgpt" ? "ChatGPT" : "OpenCode Go";
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  const calls: ToolCall[] = [];
  const trace: ResponseTrace[] = [];
  let usage: ChatResponse["usage"] = { input: 0, output: 0 };
  let completed = false;
  const handle = (data: string) => {
    if (!data || data === "[DONE]") return;
    const e = JSON.parse(data);
    switch (e.type) {
      case "response.output_text.delta":
        text += e.delta;
        onDelta?.(e.delta);
        break;
      case "response.output_item.done":
        if (e.item?.type === "function_call") {
          calls.push({ id: e.item.call_id, name: e.item.name, args: e.item.arguments ?? "{}" });
          trace.push({ type: "call", id: e.item.call_id });
        } else if (e.item?.type === "message") trace.push({ type: "text" });
        // tanpa id: dengan store=false server tidak menyimpannya, dan rujukan ke id itu ditolak
        else if (e.item?.type === "reasoning" && e.item.encrypted_content) trace.push({ type: "reasoning", summary: e.item.summary ?? [], encrypted_content: e.item.encrypted_content });
        break;
      case "response.completed":
        completed = true;
        {
          const u = e.response?.usage ?? {};
          onUsage?.(u);
          const cached = u.input_tokens_details?.cached_tokens ?? 0;
          usage = { input: Math.max(0, (u.input_tokens ?? 0) - cached), output: u.output_tokens ?? 0, cacheRead: cached, cacheWrite: 0 };
        }
        break;
      case "response.failed":
      case "response.incomplete":
      case "error": {
        const err = e.response?.error ?? e.error ?? e;
        const code = String(err?.code ?? "");
        const kind = /usage_limit|usage_unavailable|rate_limit/.test(code) ? "limit" : e.type === "error" ? "transient" : "fatal";
        throw new ProviderError(`${label} ${e.type}: ${code} ${err?.message ?? ""}`.trim(), kind, provider);
      }
    }
  };
  for await (const chunk of body as any as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      handle(data);
    }
  }
  if (!completed) throw new ProviderError(`stream ${label} berakhir tanpa response.completed`, "transient", provider);
  const raw: RawContent | undefined = model && trace.some((x) => x.type === "reasoning") ? { provider, model, content: trace } : undefined;
  return { text, toolCalls: calls, usage, ...(raw ? { raw } : {}) };
}
