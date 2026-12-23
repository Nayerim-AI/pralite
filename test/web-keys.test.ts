import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alertDue, alertFor } from "../src/alerts.ts";
import { webTools } from "../src/agent/tools.ts";
import { loadConfig } from "../src/config.ts";
import { Harness } from "../src/harness.ts";
import { AuthStore } from "../src/providers/auth-store.ts";
import { searchOrder, webFetch, webSearch } from "../src/web.ts";

const realFetch = globalThis.fetch;
const cleanup: (() => void)[] = [];
afterEach(() => { globalThis.fetch = realFetch; for (const f of cleanup.splice(0).reverse()) try { f(); } catch {} });

const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-webkeys-"));
  cleanup.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};
const config = (web?: any) => {
  const home = tmp();
  return loadConfig(tmp(), { homeDir: home, authFile: join(home, "auth.json"), provider: { order: ["mock"] } as any, ...(web ? { tools: { web } as any } : {}) }, { ignoreFiles: true });
};
const keys = (cfg: { authFile: string }, web: { braveKey?: string; jinaKey?: string }) => new AuthStore(cfg.authFile).update((d) => { d.web = web; });
const lookup = async () => ["93.184.216.34"];

type Call = { host: string; path: string; headers: Headers; body: any };
const j = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const html = (b: string, status = 200) => new Response(b, { status, headers: { "content-type": "text/html" } });
const braveOk = () => j({ web: { results: [{ title: "Harga <b>cabe</b>", url: "https://brave.test/a", description: "rawit &amp; merah" }] } });
const braveBad = () => j({ type: "ErrorResponse", error: { status: 422, detail: "The provided API key is invalid.", code: "SUBSCRIPTION_TOKEN_INVALID" } }, 422);
const braveQuota = () => j({ error: { status: 429, detail: "Request quota limit exceeded for plan.", code: "QUOTA_LIMITED" } }, 429);
const jinaBad = () => j({ data: null, code: 401, name: "AuthenticationFailedError", message: "Invalid API key" }, 401);
const jinaHits = () => j({ code: 200, data: [{ title: "Dari Jina", url: "https://jina.test/a", description: "isi" }] });
const bingHit = () => html('<li class="b_algo"><h2><a href="https://bing.test/cabe">Harga cabe rawit</a></h2><div class="b_caption"><p>harga cabe</p></div></li>');

/** internet palsu per host; localhost (gateway) tetap asli */
function net(routes: Record<string, (c: Call) => Response>) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: any, init: any) => {
    const u = new URL(String(input?.url ?? input));
    if (u.hostname === "127.0.0.1") return realFetch(input, init);
    const c = { host: u.hostname, path: u.pathname + u.search, headers: new Headers(init?.headers), body: init?.body ? JSON.parse(init.body) : undefined };
    calls.push(c);
    const r = routes[u.hostname];
    if (!r) throw new Error(`fetch failed: ${u.hostname}`);
    return r(c);
  }) as any;
  return calls;
}
const hosts = (c: Call[]) => c.map((x) => x.host);

describe("web_search dengan key Brave/Jina", () => {
  test("tanpa key: hanya Bing; Brave → Jina → Bing kalau key-nya ada, dibaca tanpa restart", async () => {
    const cfg = config();
    const calls = net({ "www.bing.com": bingHit, "api.search.brave.com": braveOk });
    expect(searchOrder(cfg)).toEqual(["bing"]);
    expect((await webSearch("harga cabe rawit", cfg))[0].url).toBe("https://bing.test/cabe");
    expect(new Set(hosts(calls))).toEqual(new Set(["www.bing.com"]));

    keys(cfg, { braveKey: "brave-rahasia", jinaKey: "jina-rahasia" });
    calls.length = 0;
    expect(searchOrder(cfg)).toEqual(["brave", "jina", "bing"]);
    expect(await webSearch("harga cabe rawit", cfg, { limit: 3 })).toEqual([{ title: "Harga cabe", url: "https://brave.test/a", snippet: "rawit & merah" }]);
    expect(hosts(calls)).toEqual(["api.search.brave.com"]);
    expect(calls[0].headers.get("x-subscription-token")).toBe("brave-rahasia");
    expect(calls[0].path).toContain("count=3");
  });

  test("Brave kosong/gagal → Jina → Bing; kegagalannya dilaporkan", async () => {
    const cfg = config();
    keys(cfg, { braveKey: "b-rahasia", jinaKey: "j-rahasia" });
    const failed: string[] = [];
    const onError = (s: string, e: any) => failed.push(`${s}:${e.kind}`);
    let calls = net({ "api.search.brave.com": braveQuota, "s.jina.ai": jinaHits });
    expect((await webSearch("harga cabe", cfg, { onError }))[0].url).toBe("https://jina.test/a");
    expect(failed).toEqual(["brave:quota"]);
    expect(calls[1].headers.get("authorization")).toBe("Bearer j-rahasia");
    expect(calls[1].headers.get("x-respond-with")).toBe("no-content");
    expect(calls[1].body.q).toBe("harga cabe");

    // Jina membalas "tidak ada hasil" sebagai error 422 → bukan kegagalan
    failed.length = 0;
    net({ "api.search.brave.com": () => j({ web: { results: [] } }), "s.jina.ai": () => j({ code: 422, message: "No search results available for query harga" }, 422), "www.bing.com": bingHit });
    expect((await webSearch("harga cabe", cfg, { onError }))[0].url).toBe("https://bing.test/cabe");
    expect(failed).toEqual([]);

    // semua gagal → error pertama; ada yang menjawab "kosong" → hasil kosong, bukan error
    net({ "api.search.brave.com": braveBad, "s.jina.ai": jinaBad });
    await expect(webSearch("bagaimana cara memperbaiki pompa air rumah", cfg, { lookup })).rejects.toThrow(/Brave Search: key ditolak/);
    net({ "api.search.brave.com": braveBad, "s.jina.ai": jinaBad, "www.bing.com": () => html("<html></html>") });
    expect(await webSearch("bagaimana cara memperbaiki pompa air rumah", cfg, { lookup })).toEqual([]);
  });

  test("tools.web.search memaksa urutan; pilihan tanpa key memberi tahu cara mengisinya", async () => {
    const both = { braveKey: "b-rahasia", jinaKey: "j-rahasia" };
    for (const [search, order] of [["jina", ["jina", "brave", "bing"]], ["brave", ["brave", "jina", "bing"]], ["bing", ["bing"]], ["searxng", ["searxng"]]] as const) {
      const cfg = config({ search });
      keys(cfg, both);
      expect(searchOrder(cfg)).toEqual([...order]);
    }
    await expect(webSearch("x", config({ search: "jina" }))).rejects.toThrow(/Jina Reader belum diisi/);
  });
});

describe("web_fetch lewat Jina Reader", () => {
  const spa = () => html("<html><head><title>App</title></head><body><div id=root></div></body></html>");
  const read = (content: string, httpStatus = 200) => () => j({ code: 200, data: { title: "Judul", url: "https://situs.test/", content, httpStatus } });

  test("halaman kosong & penolakan bot dibaca ulang; halaman normal dan tanpa key tidak", async () => {
    const cfg = config();
    let calls = net({ "situs.test": spa, "r.jina.ai": read("Isi lengkap dari browser") });
    expect((await webFetch("https://situs.test/", cfg, { lookup })).text).toBe("");
    expect(hosts(calls)).toEqual(["situs.test"]);

    keys(cfg, { jinaKey: "j-rahasia" });
    calls.length = 0;
    expect(await webFetch("https://situs.test/", cfg, { lookup })).toMatchObject({ status: 200, title: "Judul", text: "Isi lengkap dari browser" });
    expect(calls[1].body).toEqual({ url: "https://situs.test/" });

    net({ "situs.test": () => html("<p>Just a moment, checking your browser before accessing this site</p>", 403), "r.jina.ai": read("Isi asli") });
    expect(await webFetch("https://situs.test/", cfg, { lookup })).toMatchObject({ status: 200, text: "Isi asli" });

    calls = net({ "situs.test": () => html(`<p>${"kalimat panjang ".repeat(30)}</p>`), "r.jina.ai": read("x") });
    await webFetch("https://situs.test/", cfg, { lookup });
    expect(hosts(calls)).toEqual(["situs.test"]);
  });

  test("Jina juga ditolak / gagal → hasil asli dipertahankan", async () => {
    const cfg = config();
    keys(cfg, { jinaKey: "j-rahasia" });
    const errs: any[] = [];
    net({ "situs.test": () => html("<p>Forbidden</p>", 403), "r.jina.ai": read("halaman captcha", 403) });
    expect(await webFetch("https://situs.test/", cfg, { lookup, onError: (_s, e) => errs.push(e) })).toMatchObject({ status: 403, text: "Forbidden" });
    expect(errs).toEqual([]);
    net({ "situs.test": () => html("<p>Forbidden</p>", 403), "r.jina.ai": () => j({ name: "InsufficientBalanceError", message: "habis" }, 402) });
    expect((await webFetch("https://situs.test/", cfg, { lookup, onError: (_s, e) => errs.push(e) })).status).toBe(403);
    expect(errs.map((e) => e.kind)).toEqual(["quota"]);
  });

  test("alamat lokal & URL berisi password tidak pernah dikirim ke Jina, walau allowPrivate", async () => {
    const cfg = config({ allowPrivate: true });
    keys(cfg, { jinaKey: "j-rahasia" });
    const calls = net({ "192.168.1.5": spa, "intranet.test": spa, "situs.test": spa, "r.jina.ai": read("bocor") });
    await webFetch("http://192.168.1.5/", cfg);
    await webFetch("http://intranet.test/", cfg, { lookup: async () => ["10.0.0.9"] });
    await webFetch("https://user:rahasia@situs.test/", cfg, { lookup });
    expect(hosts(calls)).not.toContain("r.jina.ai");
  });
});

describe("key dari dashboard", () => {
  async function gateway(web?: any) {
    const cfg = config(web);
    const h = new Harness(cfg, { providers: {} as any });
    const { serve } = await import("../src/gateway.ts");
    const s = serve(h, 0, "127.0.0.1");
    cleanup.push(() => { s.stop(true); h.stop(); h.db.close(); });
    const base = `http://127.0.0.1:${s.port}/api/web/keys`;
    return {
      cfg, h,
      get: async () => (await realFetch(base)).text(),
      post: async (body: unknown) => { const r = await realFetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, text: await r.text() }; },
      saved: () => new AuthStore(cfg.authFile).read().web,
    };
  }

  test("diuji lalu disimpan, tidak pernah dikirim balik; key ditolak tidak menimpa yang lama; bisa dihapus", async () => {
    const g = await gateway();
    new AuthStore(g.cfg.authFile).update((d) => { d.opencodeGo = { key: "tetap-ada" }; });
    const calls = net({ "api.search.brave.com": (c) => (c.headers.get("x-subscription-token") === "BSA-benar" ? braveOk() : braveBad()), "r.jina.ai": () => j({ data: { title: "Example", content: "x", httpStatus: 200 } }) });
    expect(JSON.parse(await g.get())).toMatchObject({ order: ["bing"], keys: [{ id: "brave", configured: false, editable: true }, { id: "jina", configured: false }] });

    const ok = await g.post({ id: "brave", op: "save", key: " BSA-benar " });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.text)).toMatchObject({ order: ["brave", "bing"] });
    expect(calls).toHaveLength(1);
    const bad = await g.post({ id: "brave", op: "save", key: "BSA-salah" });
    expect(bad.status).toBe(400);
    expect(bad.text).toContain("tidak disimpan");
    expect(g.saved()).toEqual({ braveKey: "BSA-benar" });

    expect((await g.post({ id: "jina", op: "save", key: "jina_benar" })).status).toBe(200);
    expect(ok.text + bad.text + (await g.get()) + JSON.stringify(g.h.bus.recent(50))).not.toMatch(/BSA-|jina_benar/);

    await g.post({ id: "brave", op: "clear" });
    await g.post({ id: "jina", op: "clear" });
    expect(g.saved()).toBeUndefined();
    expect(readFileSync(g.cfg.authFile, "utf8")).toContain("tetap-ada");
    for (const body of [{ id: "lain", op: "save", key: "abcdefghij" }, { id: "brave", op: "apa" }, { id: "brave", op: "save", key: "ada spasi di sini" }]) expect((await g.post(body)).status).toBe(400);
  });

  test("kuota habis / jaringan putus saat menguji → tetap disimpan dengan peringatan", async () => {
    const g = await gateway();
    net({ "api.search.brave.com": braveQuota });
    const r = JSON.parse((await g.post({ id: "brave", op: "save", key: "BSA-benar" })).text);
    expect(r.warning).toContain("kuota habis");
    expect(g.saved()).toEqual({ braveKey: "BSA-benar" });
  });

  test("key Brave di config menang dan tidak bisa ditimpa dari dashboard", async () => {
    const g = await gateway({ braveKey: "dari-config" });
    net({});
    expect(JSON.parse(await g.get()).keys[0]).toMatchObject({ configured: true, editable: false });
    expect((await g.post({ id: "brave", op: "save", key: "BSA-benar" })).status).toBe(400);
  });

  test("key mati tercatat sebagai event dan dikabarkan sekali sehari, pencarian tetap jalan", async () => {
    const g = await gateway();
    keys(g.cfg, { braveKey: "b-rahasia" });
    net({ "api.search.brave.com": braveBad, "www.bing.com": bingHit });
    const ctx = { cfg: g.cfg, runId: "r-uji", emit: (type: string, ref: any, data: any) => g.h.bus.emit(type, ref, data) } as any;
    const out = await webTools[0].run({ query: "harga cabe rawit" }, ctx);
    expect(out).toContain("https://bing.test/cabe");
    const e = g.h.bus.recent(5).find((x) => x.type === "web.failed")!;
    expect(e.data).toMatchObject({ service: "brave", kind: "auth" });
    const al = alertFor(e)!;
    expect(al.text).toContain("Brave Search: key ditolak");
    const t = Date.now();
    expect(alertDue(g.h.db, al.key, t, al.every)).toBe(true);
    expect(alertDue(g.h.db, al.key, t + 7 * 3600_000, al.every)).toBe(false);
    expect(alertDue(g.h.db, al.key, t + 25 * 3600_000, al.every)).toBe(true);
    expect(alertFor({ ts: "", type: "web.failed", data: { service: "bing", kind: "other", error: "x" } })).toBeUndefined();
  });
});
