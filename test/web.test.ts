import { afterAll, describe, expect, test } from "bun:test";
import { toolsFor } from "../src/agent/tools.ts";
import { assistantTools } from "../src/assistant/tools.ts";
import { DEFAULTS } from "../src/config.ts";
import { BUILTIN } from "../src/profiles.ts";
import { decodeEntities, htmlToText, isPrivateHost, parseBing, unwrapBing, webFetch } from "../src/web.ts";

const b64 = (s: string) => "a1" + Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bingLink = (u: string) => `https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=${b64(u)}&amp;ntb=1`;

describe("web", () => {
  test("decodeEntities & htmlToText", () => {
    expect(decodeEntities("a &amp; b &#0183; &#x41; &nbsp;x")).toBe("a & b · A  x");
    const { title, text } = htmlToText(
      "<html><head><title>Cuaca &amp; Iklim</title><style>p{}</style></head><body><nav>menu</nav><h1>Sunter</h1><script>evil()</script><p>Cerah <b>33°C</b></p><ul><li>Pagi: hujan</li><li>Sore: cerah</li></ul></body></html>",
    );
    expect(title).toBe("Cuaca & Iklim");
    expect(text).toBe("Sunter\nCerah 33°C\n• Pagi: hujan\n• Sore: cerah");
    expect(text).not.toContain("evil");
    expect(text).not.toContain("menu");
  });

  test("htmlToText fallback ke meta, JSON-LD, Inertia data-page, & __NEXT_DATA__ saat body tipis", () => {
    const inertiaHtml = `<html><head><title inertia>Difotoin.id</title>` +
      `<meta name="description" content="Layanan photobooth &amp; photobox outdoor.">` +
      `<meta content="Difotoin.id - Photobooth" property="og:title">` +
      `<script type="application/ld+json">{"@type":"Organization","description":"Vending Mesin Fotografi"}</script>` +
      `</head><body><div id="app" data-page="{&quot;component&quot;:&quot;Home&quot;,&quot;props&quot;:{&quot;csrf&quot;:&quot;secret123&quot;,&quot;ziggy&quot;:{&quot;url&quot;:&quot;https://x.test&quot;},&quot;outlets&quot;:[{&quot;id&quot;:1,&quot;name&quot;:&quot;Sarinah Dewata&quot;,&quot;city&quot;:&quot;JAKARTA UTARA&quot;}],&quot;blogs&quot;:[{&quot;title&quot;:&quot;Kemitraan Difotoin.id&quot;}]}}"></div></body></html>`;
    const r = htmlToText(inertiaHtml);
    expect(r.title).toBe("Difotoin.id");
    expect(r.text).toContain("Layanan photobooth & photobox outdoor.");
    expect(r.text).toContain("Vending Mesin Fotografi");
    expect(r.text).toContain("Sarinah Dewata");
    expect(r.text).toContain("Kemitraan Difotoin.id");
    expect(r.text).not.toContain("secret123");

    const nextHtml = `<html><head><title>App</title></head><body><div id="__next"></div>` +
      `<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"headline":"Berita Hari Ini","secret_token":"abc"}},"buildId":"xyz"}</script></body></html>`;
    const r2 = htmlToText(nextHtml);
    expect(r2.text).toContain("Berita Hari Ini");
    expect(r2.text).not.toContain("abc");
  });

  test("parseBing mengambil judul, URL asli, cuplikan", () => {
    const html =
      `<ol><li class="b_algo" data-id><div class="b_tpcn"><a class="tilk" href="${bingLink("https://x.test/")}">x</a></div>` +
      `<h2><a target="_blank" href="${bingLink("https://www.bmkg.go.id/cuaca?kota=jakut")}">Prakiraan <strong>Cuaca</strong> Jakarta Utara</a></h2>` +
      `<div class="b_caption"><p class="b_lineclamp2"><span class="news_dt">1 day ago</span>&nbsp;&#0183;&#32;Hujan ringan sore hari…<a class="b_algoReadMore" href="#">Baca selengkapnya</a></p></div></li>` +
      `<li class="b_algo"><h2><a href="https://langsung.test/a">Langsung</a></h2><div class="b_caption"><p>tanpa redirect</p></div></li></ol>`;
    const r = parseBing(html);
    expect(r).toEqual([
      { title: "Prakiraan Cuaca Jakarta Utara", url: "https://www.bmkg.go.id/cuaca?kota=jakut", snippet: "1 day ago · Hujan ringan sore hari…" },
      { title: "Langsung", url: "https://langsung.test/a", snippet: "tanpa redirect" },
    ]);
    expect(unwrapBing("https://contoh.test/")).toBe("https://contoh.test/");
  });

  test("isPrivateHost", () => {
    for (const h of ["localhost", "127.0.0.1", "10.231.173.126", "192.168.1.5", "172.20.0.1", "169.254.169.254", "[::1]", "fd00::1", "printer.local"])
      expect(isPrivateHost(h)).toBe(true);
    for (const h of ["wttr.in", "8.8.8.8", "172.32.0.1", "fcbarcelona.com", "bmkg.go.id"]) expect(isPrivateHost(h)).toBe(false);
  });

  const srv = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const p = new URL(req.url).pathname;
      if (p === "/go") return Response.redirect("/page", 302);
      if (p === "/json") return Response.json({ suhu: 33 });
      return new Response("<html><title>Hai</title><body><p>" + "isi ".repeat(4000) + "</p></body></html>", { headers: { "content-type": "text/html; charset=utf-8" } });
    },
  });
  afterAll(() => srv.stop(true));
  const base = `http://127.0.0.1:${srv.port}`;
  const open = { tools: { ...DEFAULTS.tools, web: { allowPrivate: true } } };

  test("webFetch memblokir jaringan lokal secara default — termasuk nama publik yang di-resolve ke IP lokal", async () => {
    await expect(webFetch(`${base}/page`, { tools: DEFAULTS.tools })).rejects.toThrow(/diblokir/);
    await expect(webFetch(`http://localhost.:${srv.port}/page`, { tools: DEFAULTS.tools })).rejects.toThrow(/diblokir/);
    // DNS (palsu) mengarahkan nama publik ke loopback → tetap ditolak
    const lookup = async () => ["93.184.216.34", "127.0.0.1"];
    await expect(webFetch(`http://127.0.0.1.nip.io:${srv.port}/page`, { tools: DEFAULTS.tools }, { lookup })).rejects.toThrow(/lokal\/privat/);
    for (const h of ["::ffff:127.0.0.1", "64:ff9b::10.0.0.1", "224.0.0.1", "fe90::1", "router.lan", "localhost."]) expect(isPrivateHost(h)).toBe(true);
  });

  test("webFetch: redirect, HTML jadi teks, dipotong; JSON apa adanya", async () => {
    const r = await webFetch(`${base}/go`, open, { maxChars: 100 });
    expect(r.url).toBe(`${base}/page`);
    expect(r.title).toBe("Hai");
    expect(r.text.length).toBe(100);
    expect(r.truncated).toBe(true);
    expect((await webFetch(`${base}/json`, open)).text).toBe('{"suhu":33}');
  });

  test("tool web tersedia untuk asisten, researcher & reviewer; bisa dimatikan", () => {
    const names = (ts: { def: { name: string } }[]) => ts.map((t) => t.def.name);
    expect(names(assistantTools({ tools: DEFAULTS.tools }))).toContain("web_search");
    expect(names(assistantTools({ tools: { ...DEFAULTS.tools, web: { enabled: false } } }))).not.toContain("web_fetch");
    const cfg = { ...DEFAULTS, workspace: ".", dataDir: ".", globalLookDir: ".", authFile: ".", homeDir: "." } as any;
    expect(names(toolsFor("work", cfg, BUILTIN.researcher))).toEqual(expect.arrayContaining(["web_search", "web_fetch"]));
    expect(names(toolsFor("review", cfg, BUILTIN.reviewer))).toContain("web_fetch");
    expect(BUILTIN.asisten.tools).toEqual(expect.arrayContaining(["web_search", "web_fetch"]));
  });
});

describe("relevansi hasil pencarian (Bing kadang membalas hasil acak)", () => {
  test("hasil yang tidak menyinggung kata kunci dibuang; daftar digabung tanpa URL ganda", async () => {
    const { mergeRelevant, queryTerms } = await import("../src/web.ts");
    expect(queryTerms('"VPS" 2GB site:example.com -promo harga di')).toEqual(["vps", "2gb", "harga"]);
    const junk = [{ title: "Google Gemini", url: "https://gemini.google.com/", snippet: "AI assistant" }];
    const a = [{ title: "Harga VPS 2GB", url: "https://a.id/vps", snippet: "paket VPS murah" }, ...junk];
    const b = [{ title: "VPS Murah", url: "https://www.a.id/vps/", snippet: "harga mulai" }, { title: "Cloud VPS harga", url: "https://b.id", snippet: "" }];
    expect(mergeRelevant("harga vps 2gb", [junk], 5)).toEqual([]);
    expect(mergeRelevant("harga vps 2gb", [a, b], 5).map((r) => r.url)).toEqual(["https://www.a.id/vps/", "https://b.id"]);
    expect(mergeRelevant("dewaweb", [[{ title: "Dewaweb Cloud", url: "https://dewaweb.com", snippet: "" }, ...junk]], 5)).toHaveLength(1);
  });
});
