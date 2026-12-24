// Ollama (server sendiri & cloud) dan sisa kuota langganan.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { historyRoom, loadMessages, maybeCompact } from "../src/agent/loop.ts";
import { loadConfig } from "../src/config.ts";
import { Harness } from "../src/harness.ts";
import { AuthStore } from "../src/providers/auth-store.ts";
import { buildProvider } from "../src/providers/index.ts";
import { ProviderLogins } from "../src/providers/login.ts";
import { OllamaProvider, ollamaUrl } from "../src/providers/ollama.ts";
import { providerQuotas, quotaText } from "../src/providers/quota.ts";
import type { ChatResponse, Msg, Provider } from "../src/providers/types.ts";
import { usageReport } from "../src/usage.ts";

const cleanup: (() => void)[] = [];
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; for (const f of cleanup.splice(0)) f(); });
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-ollama-"));
  cleanup.push(() => { try { rmSync(d, { recursive: true, force: true }); } catch {} });
  return d;
};

type Shape = { caps?: string[]; ctx?: number; think?: unknown[]; remote_host?: string };
const MODELS: Record<string, Shape> = {
  "qwen3:8b": { caps: ["completion", "tools", "thinking"], ctx: 40960, think: [false, true] },
  "gemma:4b": { caps: ["completion", "tools", "vision"], ctx: 8192 },
  "embed:1b": { caps: ["embedding"], ctx: 2048 },
  "deepseek-v4.1-flash": { caps: ["completion", "tools", "thinking"], ctx: 131072, think: ["low", "medium", "high"], remote_host: "https://ollama.com" },
};
/** server Ollama tiruan; `reply` menentukan baris NDJSON /api/chat */
function fake(opts: { models?: Record<string, Shape>; reply?: (body: any) => Response | object[]; key?: string; balance?: object } = {}) {
  const seen: { path: string; body: any; auth: string | null }[] = [];
  const models = opts.models ?? MODELS;
  const s = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const body = req.method === "POST" ? await req.json() : undefined;
      seen.push({ path, body, auth: req.headers.get("authorization") });
      if (path === "/api/tags") return Response.json({ models: Object.entries(models).map(([name, m]) => ({ name, capabilities: m.caps })) });
      if (path === "/api/balance") return req.headers.get("authorization") === `Bearer ${opts.key}` ? Response.json(opts.balance ?? { included: {}, purchased: {} }) : Response.json({ error: "invalid credentials" }, { status: 401 });
      const m = models[body?.model];
      if (!m) return Response.json({ error: `model '${body?.model}' not found` }, { status: 404 });
      if (path === "/api/show") return Response.json({ capabilities: m.caps, model_info: { "general.architecture": "x", "x.context_length": m.ctx }, thinking: m.think && { values: m.think }, remote_host: m.remote_host });
      const r = opts.reply?.(body) ?? [{ message: { content: "ok" } }, { done: true }];
      return r instanceof Response ? r : new Response(r.map((x) => JSON.stringify(x)).join("\n") + "\n");
    },
  });
  cleanup.push(() => void s.stop(true));
  return { url: `http://127.0.0.1:${s.port}`, seen, chats: () => seen.filter((x) => x.path === "/api/chat").map((x) => x.body) };
}
function provider(url: string, cfg: Partial<{ model: string; contextTokens: number; effort: any }> = {}) {
  const store = new AuthStore(join(tmp(), "auth.json"));
  store.update((d) => { d.ollama = { url, model: "qwen3:8b" }; });
  return new OllamaProvider(store, { model: "", contextTokens: 32_768, ...cfg });
}
const tools = [{ name: "cek", description: "", parameters: { type: "object" } }];
const ask = (messages: Msg[], extra = {}) => ({ system: "s", messages, tools, sessionId: "x", ...extra });
const first: Msg[] = [{ role: "user", content: "mulai" }];

describe("Ollama", () => {
  test("alamat dibedakan dari API key", () => {
    expect(ollamaUrl("192.168.1.5:11434")).toBe("http://192.168.1.5:11434");
    expect(ollamaUrl(" http://server:11434/api/ ")).toBe("http://server:11434");
    expect(ollamaUrl("https://rumah.example/ollama/v1")).toBe("https://rumah.example/ollama");
    for (const key of ["3f9ac0b1.Xy_z-kunci", "sk-ollama-1234567890"]) expect(ollamaUrl(key)).toBeUndefined();
    expect(() => ollamaUrl("http://user:pass@server:11434")).toThrow("username");
  });

  test("tool call, penalaran, dan hasil tool bolak-balik; konteks selalu diatur", async () => {
    const f = fake({
      reply: (b) => b.messages.length < 3
        ? [{ message: { thinking: "perlu " } }, { message: { thinking: "cek" } }, { message: { tool_calls: [{ id: "call_1", function: { index: 0, name: "cek", arguments: { kota: "Bogor" } } }] } }, { done: true, prompt_eval_count: 100, prompt_eval_cached_count: 40, eval_count: 9 }]
        : [{ message: { content: "ce" } }, { message: { content: "rah" } }, { done: true }],
    });
    const p = provider(f.url);
    const r = await p.chat(ask(first));
    expect(r).toMatchObject({ toolCalls: [{ id: "call_1", name: "cek", args: '{"kota":"Bogor"}' }], usage: { input: 60, cacheRead: 40, output: 9 } });
    expect(f.chats()[0]).toMatchObject({ model: "qwen3:8b", truncate: false, options: { num_ctx: 32_768 } });
    expect(f.chats()[0]).not.toHaveProperty("think");
    const next: Msg[] = [...first, { role: "assistant", content: r.text, toolCalls: r.toolCalls, raw: r.raw }, { role: "tool", toolCallId: "call_1", name: "cek", content: "cerah" }];
    let streamed = "";
    expect((await p.chat(ask(next, { onDelta: (t: string) => { streamed += t; } }))).text).toBe("cerah");
    expect(streamed).toBe("cerah");
    expect(f.chats()[1].messages.slice(2)).toEqual([
      { role: "assistant", content: "", thinking: "perlu cek", tool_calls: [{ id: "call_1", function: { index: 0, name: "cek", arguments: { kota: "Bogor" } } }] },
      { role: "tool", content: "cerah", tool_name: "cek", tool_call_id: "call_1" },
    ]);
    // model lain tidak menerima penalaran milik qwen3; konteksnya dibatasi kemampuan model
    await p.chat(ask(next, { model: "gemma:4b", effort: "high" }));
    expect(f.chats()[2].messages[2]).not.toHaveProperty("thinking");
    expect(f.chats()[2]).toMatchObject({ options: { num_ctx: 8192 } });
    expect(f.chats()[2]).not.toHaveProperty("think");
    // model cloud lewat server lokal: konteksnya diatur Ollama
    await p.chat(ask(first, { model: "deepseek-v4.1-flash", effort: "max" }));
    expect(f.chats()[3]).toMatchObject({ think: "high" });
    expect(f.chats()[3]).not.toHaveProperty("options");
  });

  test("effort dipetakan ke tingkat yang dikenal model", () => {
    const caps = new Set(["thinking"]);
    const think = (e: any, values?: any[]) => OllamaProvider.think(e, { caps, think: values, remote: false });
    expect([think("low", [false, true]), think("high", [false, true]), think(undefined, [false, true])]).toEqual([false, true, undefined]);
    expect([think("low", [false, true, "medium"]), think("low", [false, "low", "high", "max"]), think("max", [false, "low", "high", "max"])]).toEqual(["medium", "low", "max"]);
    expect([think("medium", ["low", "high"]), think("low", ["medium", "high"]), think("xhigh", ["low", "max"])]).toEqual(["low", "medium", "low"]);
    expect(OllamaProvider.think("high", { caps: new Set(["tools"]), remote: false })).toBeUndefined();
  });

  test("kesalahan dilaporkan dengan jenis yang benar", async () => {
    let reply: any = () => [{ message: { content: "setengah" } }]; // tanpa done
    const f = fake({ reply: (b) => reply(b) });
    const p = provider(f.url);
    await expect(p.chat(ask(first))).rejects.toMatchObject({ kind: "transient", message: expect.stringContaining("terputus") });
    reply = () => [{ message: { content: "x" } }, { error: "runner mati" }];
    await expect(p.chat(ask(first))).rejects.toMatchObject({ kind: "transient", message: expect.stringContaining("runner mati") });
    reply = () => Response.json({ error: "the prompt is longer than the context length currently available to the model" }, { status: 400 });
    await expect(p.chat(ask(first))).rejects.toMatchObject({ kind: "fatal", message: expect.stringContaining("contextTokens") });
    reply = () => Response.json({ error: "usage limit" }, { status: 402 });
    await expect(p.chat(ask(first))).rejects.toMatchObject({ kind: "limit" });
    await expect(p.chat(ask(first, { model: "sudah-dihapus" }))).rejects.toMatchObject({ kind: "model" });
    await expect(p.chat(ask(first, { model: "embed:1b" }))).rejects.toMatchObject({ kind: "fatal", message: expect.stringContaining("tidak bisa memakai alat") });
    await expect(provider("http://127.0.0.1:9").chat(ask(first))).rejects.toMatchObject({ kind: "transient", message: expect.stringContaining("tidak bisa dihubungi") });
  });
});

describe("menghubungkan Ollama", () => {
  const setup = (cloud?: string) => {
    const home = tmp();
    const cfg = structuredClone(loadConfig(tmp(), { homeDir: home, authFile: join(home, "auth.json") }, { ignoreFiles: true }));
    const store = new AuthStore(cfg.authFile);
    const logins = new ProviderLogins(cfg, store, { ollamaCloudUrl: cloud });
    return { cfg, store, logins, row: async () => (await logins.status()).find((p) => p.provider === "ollama")! };
  };

  test("server sendiri: langsung jadi cadangan terakhir tanpa mengubah provider.order", async () => {
    const f = fake();
    const { cfg, store, logins, row } = setup();
    const fp = buildProvider(cfg);
    expect(fp.status().map((p) => p.name)).not.toContain("ollama");
    expect(await row()).toMatchObject({ loggedIn: false, used: true });
    await logins.saveKey("ollama", f.url);
    expect(store.read().ollama).toEqual({ url: f.url, model: "qwen3:8b" });
    expect(await row()).toMatchObject({ loggedIn: true, canLogout: true, account: `${f.url} · qwen3:8b` });
    expect(fp.status().at(-1)).toMatchObject({ name: "ollama", available: true, model: "qwen3:8b" });
    // yang tidak bisa memakai tool tidak ditawarkan
    expect((await fp.models()).find((p) => p.provider === "ollama")!.models).toEqual(["qwen3:8b", "gemma:4b", "deepseek-v4.1-flash"]);
    expect(f.seen.every((x) => x.auth === null)).toBe(true);
    await logins.logout("ollama");
    expect(store.read().ollama).toBeUndefined();
  });

  test("cloud: key diuji lewat saldo, yang ditolak tidak disimpan dan tidak bocor ke status", async () => {
    const f = fake({ key: "kunci-benar-1234" });
    const { store, logins, row } = setup(f.url);
    await expect(logins.saveKey("ollama", "kunci-salah-9999")).rejects.toThrow(/ditolak.*tidak disimpan/);
    expect(store.read().ollama).toBeUndefined();
    await logins.saveKey("ollama", "kunci-benar-1234");
    expect(store.read().ollama).toEqual({ url: f.url, key: "kunci-benar-1234", model: "deepseek-v4.1-flash" });
    expect((await row()).account).toContain("key ••••1234");
    expect(JSON.stringify(await logins.status())).not.toContain("kunci-benar");
  });

  test("cloud sedang gangguan: key tetap disimpan dengan peringatan", async () => {
    const { store, logins } = setup("http://127.0.0.1:9");
    expect((await logins.saveKey("ollama", "kunci-benar-1234")).warning).toContain("belum bisa diuji");
    expect(store.read().ollama).toMatchObject({ key: "kunci-benar-1234", model: "deepseek-v4.1-flash" });
  });

  test("cloud: konteks penuh, num_ctx tidak dikirim, key ikut di setiap request", async () => {
    const f = fake();
    globalThis.fetch = ((u: any, init: any) => realFetch(String(u).replace("https://ollama.com", f.url), init)) as any;
    const store = new AuthStore(join(tmp(), "auth.json"));
    store.update((d) => { d.ollama = { url: "https://ollama.com", key: "k-123", model: "deepseek-v4.1-flash" }; });
    const p = new OllamaProvider(store, { model: "", contextTokens: 32_768 });
    expect(await p.contextTokens()).toBe(131072);
    expect((await p.chat(ask(first))).text).toBe("ok");
    expect(f.chats()[0]).not.toHaveProperty("options");
    expect(f.seen.every((x) => x.auth === "Bearer k-123")).toBe(true);
  });

  test("alamat mati, kosong, atau tanpa model ditolak dengan petunjuk", async () => {
    const { store, logins } = setup();
    await expect(logins.saveKey("ollama", "http://127.0.0.1:9")).rejects.toThrow("tidak bisa dihubungi");
    await expect(logins.saveKey("ollama", fake({ models: { "embed:1b": MODELS["embed:1b"]! } }).url)).rejects.toThrow("ollama pull");
    await expect(logins.saveKey("ollama", "https://ollama.com")).rejects.toThrow("API key");
    await expect(logins.saveKey("ollama", "   ")).rejects.toThrow("alamat server");
    expect(store.read().ollama).toBeUndefined();
  });
});

describe("konteks sempit", () => {
  test("riwayat diringkas lebih awal supaya muat; model besar tidak terpengaruh", async () => {
    const d = tmp();
    const mock: Provider & { contextTokens(): number } = {
      name: "mock", model: "m", available: () => true, contextTokens: () => 8192,
      chat: async (): Promise<ChatResponse> => ({ text: "ringkasan", toolCalls: [], usage: { input: 1, output: 1 } }),
    };
    const h = new Harness(loadConfig(d, { homeDir: join(d, "home"), authFile: join(d, "auth.json"), provider: { order: ["mock"] } as any }), { providers: { mock } });
    cleanup.push(() => h.db.close());
    expect(await h.provider.contextFor()).toBe(8192);
    expect(historyRoom(h, undefined, 1000)).toBeUndefined();
    expect(historyRoom(h, 1_000_000, 1000)).toBeUndefined();
    const room = historyRoom(h, 8192, 2000)!;
    expect(room).toBeGreaterThan(3000);
    expect(room + 2000).toBeLessThan(8192 * 0.7);
    h.db.query("INSERT INTO runs (id,kind,status,started_at,heartbeat_at,progress_at) VALUES ('r1','work','running','x',1,1)").run();
    for (let i = 0; i < 30; i++) h.db.query("INSERT INTO messages (run_id,role,body,created_at) VALUES ('r1','user',?,'x')").run(JSON.stringify({ role: "user", content: "kata ".repeat(160) }));
    await maybeCompact(h, "r1", undefined, {});
    expect(loadMessages(h, "r1")).toHaveLength(30);
    await maybeCompact(h, "r1", undefined, {}, undefined, undefined, room);
    expect(loadMessages(h, "r1").length).toBeLessThan(12);
  });
});

describe("sisa kuota", () => {
  test("OpenCode Go & Ollama Cloud dibaca dari provider, provider yang gagal tidak menjatuhkan yang lain", async () => {
    const d = tmp();
    const f = fake({ key: "k", balance: { included: { balance_usd: 25, allowance_usd: 100, period: { until: "2026-12-30T00:00:00Z" } }, purchased: { balance_usd: 5 } } });
    const cfg = structuredClone(loadConfig(d, { homeDir: d, authFile: join(d, "auth.json") }, { ignoreFiles: true }));
    cfg.provider.order = ["chatgpt", "opencode-go"];
    cfg.provider.opencodeGo.baseUrl = "http://go.test/inference/go/openai/v1";
    new AuthStore(cfg.authFile).update((a) => { a.opencodeGo = { key: "rahasia-go" }; a.ollama = { url: "https://ollama.com", key: "k", model: "deepseek-v4.1-flash" }; });
    const h = new Harness(cfg);
    cleanup.push(() => h.db.close());
    let go: () => Response = () => new Response("", { status: 500 });
    const urls: string[] = [];
    globalThis.fetch = (async (u: any, init: any) => {
      urls.push(String(u));
      return String(u).startsWith("http://go.test") ? go() : realFetch(String(u).replace("https://ollama.com", f.url), init);
    }) as any;
    const bad = await providerQuotas(h);
    expect(bad.map((q) => q.provider)).toEqual(["opencode-go", "ollama"]);
    expect(bad[0]).toMatchObject({ meters: [], error: "gagal dibaca: HTTP 500" });
    expect(bad[1]).toMatchObject({ meters: [{ label: "bulan ini", used: 75 }], note: "kredit paket: sisa $25.00 dari $100.00 · kredit yang dibeli: sisa $5.00" });
    // kegagalan tidak diingat, hasil yang baik diingat
    go = () => Response.json({ usage: { rolling: { status: "ok", percent: 24, resetsAt: "2026-12-24T07:47:17Z" }, weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-12-28T00:00:00Z" } } });
    const good = await providerQuotas(h);
    await providerQuotas(h);
    expect(urls.filter((u) => u === "http://go.test/inference/go/v1/usage")).toHaveLength(2);
    const text = quotaText(good, "Asia/Jakarta");
    expect(text).toContain("OpenCode Go: 5 jam sisa 76%, reset");
    expect(text).toContain("14:47");
    expect(text).toContain("minggu ini sisa 0% (HABIS)");
    expect(text).not.toContain("rahasia-go");
  });

  test("biaya OpenCode Go memakai harga daftar yang dilaporkan, dan dihitung langganan", async () => {
    const d = tmp();
    const cfg = structuredClone(loadConfig(d, { homeDir: d, authFile: join(d, "auth.json"), provider: { order: ["opencode-go"] } as any }, { ignoreFiles: true }));
    new AuthStore(cfg.authFile).update((a) => { a.opencodeGo = { key: "k" }; });
    const h = new Harness(cfg);
    cleanup.push(() => h.db.close());
    globalThis.fetch = (async (u: any) =>
      String(u).endsWith("/models") ? Response.json({ data: [{ id: "resp-1", recommended_api: "responses" }] })
      : String(u).endsWith("/responses") ? new Response(`data: ${JSON.stringify({ type: "response.completed", response: { usage: { input_tokens: 5, output_tokens: 1, opencode: { list_cost: 0.25 } } } })}\n\n`)
      : Response.json({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 5, completion_tokens: 1, opencode: { list_cost: 0.5 } } })) as any;
    const { account } = await import("../src/agent/loop.ts");
    for (const model of ["chat-1", "resp-1"]) account(h, undefined, undefined, await h.provider.chat({ system: "s", messages: first, tools: [], sessionId: "x" }, { provider: "opencode-go", model }));
    const r = usageReport(h, { days: 1 });
    expect(r.totals).toMatchObject({ costSubscription: 0.75, costBilled: 0 });
    expect(r.byModel.every((m) => m.priced && m.subscription)).toBe(true);
  });
});
