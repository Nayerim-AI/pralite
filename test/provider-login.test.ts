import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { AuthStore, stampLogin } from "../src/providers/auth-store.ts";
import { parseCallback, startChatgptLogin } from "../src/providers/chatgpt.ts";
import { FailoverProvider, ProviderError } from "../src/providers/index.ts";
import { ProviderLogins } from "../src/providers/login.ts";

const ENV = ["OPENCODE_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_CONFIG_DIR"];
const saved: Record<string, string | undefined> = {};
const cleanup: (() => void)[] = [];
const realFetch = globalThis.fetch;
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-login-"));
  cleanup.push(() => { try { rmSync(d, { recursive: true, force: true }); } catch {} });
  return d;
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.ANTHROPIC_CONFIG_DIR = tmp(); // profil `ant` milik mesin ini jangan ikut terbaca
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  for (const f of cleanup.splice(0)) f();
});

/** server tiruan provider: key "key-benar-…" diterima, "key-error-…" → 500, selain itu 401 */
function fakeApi() {
  const s = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const key = req.headers.get("x-api-key") ?? req.headers.get("authorization")?.replace("Bearer ", "") ?? "";
      if (key.startsWith("key-benar")) return Response.json({ data: [{ id: "kimi-k3", type: "chat" }], has_more: false });
      return Response.json({ error: { type: "x", message: "ditolak" } }, { status: key.startsWith("key-error") ? 500 : 401, headers: { "x-should-retry": "false" } });
    },
  });
  cleanup.push(() => void s.stop(true));
  return `http://127.0.0.1:${s.port}`;
}
function setup(opts: ConstructorParameters<typeof ProviderLogins>[2] = {}) {
  const api = fakeApi();
  const home = tmp();
  // clone: bagian config yang tidak ditimpa masih menunjuk ke DEFAULTS bersama, jangan diubah untuk file test lain
  const cfg = structuredClone(loadConfig(tmp(), { homeDir: home, authFile: join(home, "auth.json") }));
  cfg.provider.opencodeGo.baseUrl = `${api}/openai/v1`;
  const store = new AuthStore(cfg.authFile);
  const changes: string[] = [];
  const logins = new ProviderLogins(cfg, store, { anthropicBaseUrl: api, onChange: (p, a) => changes.push(`${p}:${a}`), ...opts });
  cleanup.push(() => logins.close());
  return { cfg, store, logins, changes, api };
}

describe("login provider: API key", () => {
  test("key diuji dulu: yang ditolak tidak menimpa key lama, yang diterima tersimpan & disamarkan di status", async () => {
    const { store, logins, changes } = setup();
    await logins.saveKey("opencode-go", "  key-benar-1234\n");
    expect(store.read().opencodeGo?.key).toBe("key-benar-1234");
    expect(store.read().loginAt?.["opencode-go"]).toBeGreaterThan(0);
    await expect(logins.saveKey("opencode-go", "key-salah-9999")).rejects.toThrow(/ditolak.*tidak disimpan/);
    expect(store.read().opencodeGo?.key).toBe("key-benar-1234");
    const status = await logins.status();
    expect(status.find((p) => p.provider === "opencode-go")).toMatchObject({ loggedIn: true, account: "key ••••1234", canLogout: true });
    expect(JSON.stringify(status)).not.toContain("key-benar");
    await logins.logout("opencode-go");
    expect(store.read().opencodeGo).toBeUndefined();
    expect(changes).toEqual(["opencode-go:login", "opencode-go:logout"]);
  });

  test("provider sedang gangguan (bukan 401) → tetap disimpan dengan peringatan", async () => {
    const { store, logins } = setup();
    expect((await logins.saveKey("opencode-go", "key-error-1234")).warning).toContain("HTTP 500");
    expect(store.read().opencodeGo?.key).toBe("key-error-1234");
  });

  test("Claude Console: key diuji ke /v1/models", async () => {
    const { store, logins } = setup();
    await expect(logins.saveKey("claude", "key-salah-9999")).rejects.toThrow(/ditolak/);
    expect(store.read().claude).toBeUndefined();
    expect((await logins.saveKey("claude", "key-benar-5678")).warning).toBeUndefined();
    expect(store.read().claude?.apiKey).toBe("key-benar-5678");
  });

  test("key berbentuk aneh ditolak sebelum dikirim; env di server tidak bisa ditimpa", async () => {
    const { store, logins } = setup();
    for (const bad of ["", "pendek", "ada spasi di tengah", "key-benar\r\nX-Evil: 1"]) await expect(logins.saveKey("opencode-go", bad)).rejects.toThrow(/tidak valid/);
    process.env.OPENCODE_API_KEY = "key-env-0000";
    await expect(logins.saveKey("opencode-go", "key-benar-1234")).rejects.toThrow(/OPENCODE_API_KEY/);
    expect(existsSync(store.file)).toBe(false);
    const row = (await logins.status()).find((p) => p.provider === "opencode-go");
    expect(row).toMatchObject({ loggedIn: true, editable: false, canLogout: false });
    expect(JSON.stringify(row)).not.toContain("0000");
  });
});

describe("login provider: ChatGPT", () => {
  /** ganti endpoint OpenAI; permintaan ke 127.0.0.1 (listener callback) tetap asli */
  function mockOpenAi() {
    const sent: URLSearchParams[] = [];
    globalThis.fetch = (async (url: any, init?: any) => {
      const u = String(url);
      if (u.startsWith("http://127.0.0.1")) return realFetch(url, init);
      if (u.endsWith("/oauth/token")) {
        sent.push(init.body);
        return Response.json({ access_token: "akses", refresh_token: "refresh", expires_in: 3600, scope: "openid chatgpt.tokens.use.direct" });
      }
      if (u.endsWith("/models")) return Response.json({ data: [{ id: "gpt-uji" }] });
      return new Response("?", { status: 404 });
    }) as any;
    return sent;
  }

  test("alamat callback: URL penuh, tanpa skema, atau query saja; yang tidak lengkap ditolak", () => {
    for (const s of ["http://127.0.0.1:1455/auth/callback?code=a&state=b", " 127.0.0.1:1455/auth/callback?code=a&state=b#x ", "code=a&state=b"])
      expect(parseCallback(s).get("code")).toBe("a");
    for (const s of ["", "a", "http://127.0.0.1:1455/auth/callback", "http://127.0.0.1:1455/auth/callback?code=a"]) expect(() => parseCallback(s)).toThrow(/tidak lengkap/);
  });

  test("browser di komputer lain: tempel alamat callback; tempelan salah tidak menggugurkan login", async () => {
    const sent = mockOpenAi();
    const store = new AuthStore(join(tmp(), "auth.json"));
    const logins = setup({ startChatgpt: () => startChatgptLogin(store, { hint: false, ports: [0] }) }).logins;
    const s = await logins.start("chatgpt");
    const q = new URL(s.url!).searchParams;
    expect(q.get("client_id")).toBe("dynamic_agent_client");
    const back = (state: string) => `${q.get("redirect_uri")}?code=kode&state=${state}&client_id=oaiapp_uji`;
    await expect(logins.finish("chatgpt", s.id, back("salah"))).rejects.toThrow(/state/);
    await expect(logins.finish("chatgpt", "id-lain", back(q.get("state")!))).rejects.toThrow(/tidak berlaku/);
    expect(logins.session("chatgpt")?.state).toBe("waiting");
    expect(await logins.finish("chatgpt", s.id, back(q.get("state")!))).toEqual({ id: s.id, state: "done" });
    expect(store.read().chatgpt).toMatchObject({ clientId: "oaiapp_uji", access: "akses", refresh: "refresh", model: "gpt-uji" });
    expect(store.read().loginAt?.chatgpt).toBeGreaterThan(0);
    expect(sent).toHaveLength(1);
    expect(sent[0].get("redirect_uri")).toBe(q.get("redirect_uri"));
  });

  test("browser di mesin yang sama: callback loopback menyelesaikan login; state asing diabaikan", async () => {
    mockOpenAi();
    const store = new AuthStore(join(tmp(), "auth.json"));
    store.update((d) => { d.chatgpt = { clientId: "oaiapp_lama", access: "", refresh: "r", idToken: "id-token-lama", expiresAt: 0, scope: "" }; });
    const login = await startChatgptLogin(store, { hint: false, ports: [0] });
    const q = new URL(login.url).searchParams;
    expect(q.get("client_id")).toBe("oaiapp_lama");
    expect(login.url).not.toContain("id-token-lama");
    expect((await realFetch(`${q.get("redirect_uri")}?code=x&state=asing`)).status).toBe(400);
    expect((await realFetch(`${q.get("redirect_uri")}?code=x&state=${q.get("state")}`)).status).toBe(200);
    expect((await login.done).clientId).toBe("oaiapp_lama");
  });

  test("ditolak user / dibatalkan → error, kredensial lama tidak berubah", async () => {
    mockOpenAi();
    const store = new AuthStore(join(tmp(), "auth.json"));
    const a = await startChatgptLogin(store, { ports: [0] });
    a.submit(`error=access_denied&state=${new URL(a.url).searchParams.get("state")}`);
    await expect(a.done).rejects.toThrow(/access_denied/);
    const b = await startChatgptLogin(store, { ports: [0] });
    b.cancel();
    await expect(b.done).rejects.toThrow(/dibatalkan/);
    expect(store.read().chatgpt).toBeUndefined();
  });
});

describe("login provider: Claude Code", () => {
  /** CLI tiruan: `auth status` membaca file penanda, `auth login` mencetak URL lalu menunggu kode */
  function fakeCli() {
    const dir = tmp();
    const js = join(dir, "fake.ts");
    writeFileSync(js, `
import { existsSync, writeFileSync } from "node:fs";
const flag = ${JSON.stringify(join(dir, "masuk"))};
if (process.argv[3] === "status") { console.log(JSON.stringify({ loggedIn: existsSync(flag), authMethod: "claude.ai", apiProvider: "firstParty", email: "a@b.c", subscriptionType: "max" })); process.exit(0); }
process.stdout.write("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?abc=1\\nPaste code here if prompted > ");
for await (const line of console) {
  if (line === "kode#benar") { writeFileSync(flag, "1"); process.exit(0); }
  console.error("Couldn't log in: That code wasn't accepted."); process.exit(1);
}`);
    const win = process.platform === "win32";
    const bin = join(dir, win ? "claude.cmd" : "claude");
    writeFileSync(bin, win ? `@"${process.execPath}" "${js}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`);
    chmodSync(bin, 0o755);
    return bin;
  }

  test("URL dari CLI diteruskan, kode salah = ulangi, kode benar = login", async () => {
    const { logins, store, changes } = setup({ claudeCli: fakeCli() });
    const row = async () => (await logins.status()).find((p) => p.provider === "claude-code");
    expect(await row()).toMatchObject({ loggedIn: false, account: undefined, editable: true, used: true });
    const a = await logins.start("claude-code");
    expect(a.url).toBe("https://claude.ai/oauth/authorize?abc=1");
    await expect(logins.finish("claude-code", a.id, "  ")).rejects.toThrow(/kode kosong/);
    expect(await logins.finish("claude-code", a.id, "kode#salah")).toMatchObject({ state: "error", error: expect.stringContaining("wasn't accepted") });
    const b = await logins.start("claude-code");
    expect(await logins.finish("claude-code", b.id, "kode#benar\n")).toEqual({ id: b.id, state: "done" });
    expect(await row()).toMatchObject({ loggedIn: true, account: "a@b.c · max", canLogout: false });
    expect(store.read().loginAt?.["claude-code"]).toBeGreaterThan(0);
    expect(changes).toEqual(["claude-code:login"]);
    await expect(logins.logout("claude-code")).rejects.toThrow(/claude auth logout/);
  }, 20_000);
});

test("login baru menggugurkan jeda 'login ditolak' dan cache daftar model — juga dari proses lain", async () => {
  const store = new AuthStore(join(tmp(), "auth.json"));
  let ok = false;
  let listed = 0;
  const mk = (name: string, chat: () => any) => ({ name, model: "m", available: () => true, chat: async () => chat(), listModels: async () => (listed++, ["m"]) });
  const a = mk("a", () => { if (!ok) throw new ProviderError("401", "auth", "a"); return { text: "a", toolCalls: [], usage: { input: 0, output: 0 } }; });
  const b = mk("b", () => ({ text: "b", toolCalls: [], usage: { input: 0, output: 0 } }));
  const f = new FailoverProvider([a, b] as any, 0, undefined, (n) => store.read().loginAt?.[n] ?? 0);
  const ask = async () => (await f.chat({ system: "", messages: [], tools: [], sessionId: "s" })).provider;
  expect(await ask()).toBe("b");
  ok = true;
  expect(await ask()).toBe("b"); // masih dijeda
  await f.models();
  await f.models();
  expect(listed).toBe(2); // sekali per provider, sisanya cache
  await Bun.sleep(5);
  store.update((d) => stampLogin(d, "a"));
  expect(await ask()).toBe("a");
  expect(f.status()[0]).toMatchObject({ active: true, cooldownUntil: 0 });
  await f.models();
  expect(listed).toBe(3);
});

test("gateway: endpoint login wajib autentikasi & anti-CSRF, key tidak bocor ke respons/event", async () => {
  const { Harness } = await import("../src/harness.ts");
  const { serve } = await import("../src/gateway.ts");
  const { cfg, store } = setup();
  cfg.gateway.token = "token-uji";
  const h = new Harness(cfg);
  const s = serve(h, 0, "127.0.0.1");
  cleanup.push(() => { s.logins.close(); s.stop(true); h.stop(); h.db.close(); });
  const url = `http://127.0.0.1:${s.port}/api/providers/opencode-go/login`;
  const call = (body: object, headers: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer token-uji", ...headers }, body: JSON.stringify(body) });
  expect((await call({ op: "key", key: "key-benar-1234" }, { authorization: "" })).status).toBe(401);
  expect((await call({ op: "key", key: "key-benar-1234" }, { origin: "http://jahat.example" })).status).toBe(403);
  expect(store.read().opencodeGo).toBeUndefined();
  // key ditolak provider = 400, bukan 401: dashboard mengartikan 401 sebagai sesi dashboard habis
  expect((await call({ op: "key", key: "key-salah-9999" })).status).toBe(400);
  const ok = await call({ op: "key", key: "key-benar-1234" });
  expect(ok.status).toBe(200);
  const st = await fetch(`http://127.0.0.1:${s.port}/api/providers/login`, { headers: { authorization: "Bearer token-uji" } });
  expect((await ok.text()) + (await st.text()) + JSON.stringify(h.bus.recent())).not.toContain("key-benar");
  expect(h.bus.recent().find((e) => e.type === "provider.login")?.data).toEqual({ provider: "opencode-go" });
  expect((await call({ op: "ngawur" })).status).toBe(400);
  expect((await fetch(url.replace("opencode-go", "mock"), { headers: { authorization: "Bearer token-uji" } })).status).toBe(400);
  expect(JSON.parse(readFileSync(cfg.authFile, "utf8")).opencodeGo.key).toBe("key-benar-1234");
}, 20_000);

test("dropdown model: provider belum login / ditolak punya opsi login", async () => {
  // @ts-ignore modul browser tanpa tipe
  const { modelOptions } = await import("../dashboard/util.js");
  const html = modelOptions({ providers: [{ provider: "chatgpt", available: false, models: [] }, { provider: "opencode-go", available: true, models: ["kimi-k3"], error: "HTTP 401" }, { provider: "claude", available: true, models: ["x"] }] }, "otomatis", null);
  expect(html).toContain('value="login:chatgpt"');
  expect(html).toContain('value="login:opencode-go"');
  expect(html).not.toContain('value="login:claude"');
});
