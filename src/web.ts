/**
 * Akses web untuk asisten & worker: web_search (cari) + web_fetch (baca satu halaman jadi teks).
 * Tanpa dependency. Mesin cari default "auto": Brave Search API dan Jina (kalau key-nya diisi di dashboard), lalu Bing
 * (scrape HTML, tanpa key — DuckDuckGo diblokir ISP Indonesia); opsional "searxng" (instance sendiri). Key Jina juga
 * dipakai untuk membaca halaman yang kosong/menolak bot (Jina Reader). Isi web = data, bukan instruksi.
 */
import type { Config } from "./config.ts";
import { AuthStore } from "./providers/auth-store.ts";

export interface WebConfig {
  /** false = tool web_* tidak diberikan ke model */
  enabled: boolean;
  /** auto = Brave → Jina (yang ada key-nya) → Bing; brave/jina = yang itu dulu; bing/searxng = hanya itu */
  search: "auto" | SearchEngine;
  /** key Brave dari config; biasanya cukup diisi lewat dashboard (tersimpan di auth.json) */
  braveKey?: string;
  searxngUrl?: string;
  /** izinkan web_fetch ke localhost / IP privat (default false) */
  allowPrivate: boolean;
  timeoutMs: number;
}

export type SearchEngine = "brave" | "jina" | "bing" | "searxng";
/** layanan web yang key-nya bisa diisi dari dashboard */
export type WebKeyId = "brave" | "jina";
export const WEB_KEY_NAMES: Record<WebKeyId, string> = { brave: "Brave Search", jina: "Jina Reader" };

export const WEB_DEFAULTS: WebConfig = { enabled: true, search: "auto", allowPrivate: false, timeoutMs: 15_000 };
export const webConfig = (cfg: Pick<Config, "tools">): WebConfig => ({ ...WEB_DEFAULTS, ...(cfg.tools as any).web });

type WebCfg = Pick<Config, "tools"> & Partial<Pick<Config, "authFile">>;
/** key yang berlaku sekarang; auth.json dibaca tiap kali supaya key dari dashboard langsung dipakai semua proses */
export function webKeys(cfg: WebCfg): Partial<Record<WebKeyId, string>> {
  const saved = cfg.authFile ? new AuthStore(cfg.authFile).read().web : undefined;
  return { brave: webConfig(cfg).braveKey || saved?.braveKey, jina: saved?.jinaKey };
}

/** urutan mesin cari yang dicoba sampai ada hasil */
export function searchOrder(cfg: WebCfg, keys = webKeys(cfg)): SearchEngine[] {
  const { search } = webConfig(cfg);
  if (search === "bing" || search === "searxng") return [search];
  const first = search === "brave" || search === "jina" ? [search] : [];
  return [...new Set<SearchEngine>([...first, ...(["brave", "jina"] as const).filter((k) => keys[k]), "bing"])];
}

/** API berbayar menolak: auth = key salah, quota = kredit/kuota habis (perlu tindakan user), other = gangguan sementara */
export class WebApiError extends Error {
  constructor(message: string, readonly kind: "auth" | "quota" | "other") { super(message); }
}
export interface WebOpts {
  signal?: AbortSignal;
  lookup?: (h: string) => Promise<string[]>;
  /** satu layanan gagal lalu pakai cadangan — supaya key mati / kuota habis tidak diam-diam menurunkan hasil */
  onError?: (service: SearchEngine, e: unknown) => void;
}

export interface SearchResult { title: string; url: string; snippet: string }

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const MAX_BYTES = 3_000_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", hellip: "…", mdash: "—", ndash: "–", laquo: "«", raquo: "»", copy: "©", deg: "°" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const stripTags = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

const SPA_SKIP_KEYS = new Set([
  "errors", "errorBags", "jetstream", "auth", "ziggy", "csrf", "csrfToken", "flash", "routes",
  "buildId", "assetPrefix", "gssp", "gip", "isFallback", "scriptLoader", "locale", "locales",
  "defaultLocale", "created_at", "updated_at", "deleted_at", "slug", "media_url", "embed_url",
  "storage_name", "icon", "avatar", "image", "thumbnail",
]);
const ASSET_OR_TECH_RE = /^(?:https?:\/\/\S+\.(?:png|jpe?g|webp|gif|svg|ico|css|js|woff2?)(?:\?\S*)?|\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}.*)?|\d{2}:\d{2}:\d{2}|[{[][\s\S]*|-----BEGIN\b[\s\S]*|\d+|(?=.*\d)[A-Za-z0-9_-]{6,}|[a-z0-9]+(?:_[a-z0-9]+)+)$/i;
const TEXT_KEYS = new Set(["title", "name", "description", "excerpt", "summary", "headline", "content", "text", "address", "city", "province", "body", "subtitle", "tagline", "caption"]);

function extractMeta(html: string, title: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>(title ? [title.toLowerCase()] : []);
  for (const m of html.matchAll(/<meta\b([^>]+)>/gi)) {
    const attrs = m[1];
    const key = attrs.match(/\b(?:name|property)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (!key || !/^(?:description|og:title|og:description|twitter:title|twitter:description)$/.test(key)) continue;
    const val = attrs.match(/\bcontent=(?:"([^"]*)"|'([^']*)')/i);
    const clean = decodeEntities((val?.[1] ?? val?.[2] ?? "").replace(/\s+/g, " ")).trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
}

function collectJsonText(val: unknown, out: string[], seen: Set<string>, totalLen: { n: number }, depth = 0, keyHint = ""): void {
  if (depth > 8 || totalLen.n >= 4000 || val == null) return;
  if (typeof val === "string") {
    const clean = stripTags(val);
    if (clean.length < 3 || clean.length > 600 || ASSET_OR_TECH_RE.test(clean) || /^https?:\/\//i.test(clean)) return;
    if (!/\s/.test(clean) && !TEXT_KEYS.has(keyHint.toLowerCase())) return;
    const k = clean.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(clean);
      totalLen.n += clean.length + 1;
    }
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val.slice(0, 40)) collectJsonText(item, out, seen, totalLen, depth + 1, keyHint);
    return;
  }
  if (typeof val === "object") {
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SPA_SKIP_KEYS.has(k) || /(?:^|_)(?:id|uuid|token|secret|password|hash|key)$/i.test(k)) continue;
      collectJsonText(v, out, seen, totalLen, depth + 1, k);
    }
  }
}

function extractSparseFallback(html: string, title: string, existing: string): string {
  const lines: string[] = [];
  const seen = new Set<string>(existing ? existing.toLowerCase().split("\n") : []);
  for (const m of extractMeta(html, title)) {
    seen.add(m.toLowerCase());
    lines.push(m);
  }
  const totalLen = { n: lines.reduce((s, l) => s + l.length + 1, 0) };
  for (const m of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { collectJsonText(JSON.parse(m[1]), lines, seen, totalLen); } catch {}
  }
  const next = html.match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (next) {
    try { collectJsonText(JSON.parse(next)?.props, lines, seen, totalLen); } catch {}
  }
  const inertia = html.match(/\bdata-page=(?:"([^"]+)"|'([^']+)')/i);
  if (inertia) {
    try { collectJsonText(JSON.parse(decodeEntities(inertia[1] ?? inertia[2] ?? ""))?.props, lines, seen, totalLen); } catch {}
  }
  return [existing, ...lines].filter(Boolean).join("\n");
}

/** HTML → teks yang bisa dibaca model: buang script/style/nav, pertahankan paragraf & daftar; fallback meta/SPA bila body tipis. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  let body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  body = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|template|iframe|head|nav|footer|form)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|header|ul|ol|table|blockquote|pre)>/gi, "\n")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  let text = decodeEntities(body)
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter((l, i, a) => l && !(l === "•" || (l === a[i - 1] && l.length < 40)))
    .join("\n");
  if (text.length < 200) text = extractSparseFallback(html, title, text);
  return { title, text };
}

/** link redirect Bing (…/ck/a?…&u=a1<base64url>) → URL asli */
export function unwrapBing(href: string): string {
  const h = decodeEntities(href);
  if (!/bing\.com\/ck\/a/.test(h)) return h;
  const u = new URL(h).searchParams.get("u");
  if (!u?.startsWith("a1")) return h;
  try {
    return Buffer.from(u.slice(2).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return h;
  }
}

export function parseBing(html: string, limit = 8): SearchResult[] {
  const out: SearchResult[] = [];
  for (const block of html.split(/<li class="b_algo"/).slice(1)) {
    const a = block.match(/<h2[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const url = unwrapBing(a[1]);
    if (!/^https?:\/\//.test(url)) continue;
    const cap = block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? block.match(/class="b_caption"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "";
    const snippet = stripTags(cap.replace(/<a\b[^>]*class="b_algoReadMore"[\s\S]*?<\/a>/gi, ""));
    out.push({ title: stripTags(a[2]), url, snippet });
    if (out.length >= limit) break;
  }
  return out;
}

/** host yang tidak boleh di-fetch (jaringan lokal) kecuali allowPrivate */
export function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".lan") || h.endsWith(".home.arpa")) return true;
  if (h.includes(":")) {
    // IPv4 di dalam IPv6 (::ffff:a.b.c.d, NAT64 64:ff9b::a.b.c.d) → cek bagian IPv4-nya
    const v4 = h.match(/(?:^::ffff:|^64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
    if (v4) return isPrivateHost(v4[1]);
    return h === "::" || h === "::1" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith("ff") || h.startsWith("::ffff:") || h.startsWith("64:ff9b:");
  }
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 0 && Number(m[3]) === 0);
}

const isIpLiteral = (h: string) => /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":");

/**
 * Tolak host yang mengarah ke jaringan lokal: cek nama, lalu cek SEMUA alamat hasil DNS (nama publik yang
 * di-resolve ke 127.0.0.1/10.x — mis. 127.0.0.1.nip.io atau DNS rebinding — ikut ditolak).
 */
export async function assertPublicHost(hostname: string, lookup: (h: string) => Promise<string[]> = resolveAll): Promise<void> {
  const h = hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (isPrivateHost(h)) throw new Error(`host lokal/privat diblokir: ${hostname}`);
  if (isIpLiteral(h)) return;
  let addrs: string[];
  try {
    addrs = await lookup(h);
  } catch (e: any) {
    throw new Error(`DNS gagal untuk ${hostname}: ${e?.code ?? e?.message ?? e}`);
  }
  const bad = addrs.find((x) => isPrivateHost(x));
  if (bad) throw new Error(`host ${hostname} mengarah ke alamat lokal/privat (${bad}) — diblokir`);
}

async function resolveAll(host: string): Promise<string[]> {
  const { lookup } = await import("node:dns/promises");
  const r = await lookup(host, { all: true, verbatim: true });
  return r.map((x) => x.address);
}

function withTimeout(ms: number, outer?: AbortSignal): AbortSignal {
  const signals = [AbortSignal.timeout(ms)];
  if (outer) signals.push(outer);
  return AbortSignal.any(signals);
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  while (n < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
  }
  reader.cancel().catch(() => {});
  const ct = res.headers.get("content-type") ?? "";
  const charset = ct.match(/charset=([\w-]+)/i)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(Buffer.concat(chunks));
  } catch {
    return new TextDecoder().decode(Buffer.concat(chunks));
  }
}

/** kata kunci bermakna dari kueri (tanpa operator site:/-x, tanda kutip, kata pendek) */
export function queryTerms(q: string): string[] {
  const words = q
    .toLowerCase()
    .replace(/\b[a-z]+:\S+/g, " ")
    .replace(/(^|\s)-\S+/g, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2);
  return [...new Set(words)];
}

/** hasil yang menyinggung kata kunci: minimal 2 kata (atau semua, kalau kuerinya cuma 1 kata) */
export function isRelevant(terms: string[], r: SearchResult): boolean {
  if (!terms.length) return true;
  const hay = `${r.title} ${r.url} ${r.snippet}`.toLowerCase();
  const hit = terms.filter((t) => hay.includes(t)).length;
  return hit >= Math.min(2, terms.length);
}

/** gabung beberapa daftar hasil: hanya yang relevan, selang-seling, tanpa URL ganda */
export function mergeRelevant(query: string, lists: SearchResult[][], limit: number): SearchResult[] {
  const terms = queryTerms(query);
  const good = lists.map((l) => l.filter((r) => isRelevant(terms, r))).sort((a, b) => b.length - a.length);
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (let i = 0; out.length < limit && good.some((l) => i < l.length); i++)
    for (const l of good) {
      const r = l[i];
      if (!r || out.length >= limit) continue;
      const key = r.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
  return out;
}

/** jawaban JSON Brave/Jina; gagal → WebApiError dengan pesan dari layanannya */
async function apiJson(id: WebKeyId, res: Response): Promise<any> {
  const j: any = await res.json().catch(() => ({}));
  if (res.ok) return j;
  const code = String(j.error?.code ?? j.name ?? "");
  const detail = String(j.error?.detail ?? j.message ?? "").slice(0, 200);
  const kind = res.status === 401 || /TOKEN_INVALID|SUBSCRIPTION_NOT_FOUND|NOT_IN_PLAN|NOT_ALLOWED|AuthenticationFailed/.test(code) ? "auth"
    : res.status === 402 || /QUOTA_LIMITED|USAGE_LIMIT|CREDIT_EXHAUSTED|InsufficientBalance/.test(code) ? "quota" : "other";
  const what = { auth: "key ditolak", quota: "kredit/kuota habis", other: "gagal" }[kind];
  throw new WebApiError(`${WEB_KEY_NAMES[id]}: ${what} (HTTP ${res.status}${detail ? `: ${detail}` : ""})`, kind);
}

export async function braveSearch(query: string, key: string, limit: number, signal: AbortSignal): Promise<SearchResult[]> {
  // batas API: 600 karakter / 75 kata
  const q = query.split(/\s+/).slice(0, 75).join(" ").slice(0, 600);
  const j = await apiJson("brave", await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${limit}&country=ID`, {
    headers: { Accept: "application/json", "X-Subscription-Token": key }, signal,
  }));
  return (j.web?.results ?? []).slice(0, limit).map((r: any) => ({ title: stripTags(r.title ?? ""), url: r.url, snippet: stripTags(r.description ?? "") }));
}

const jinaPost = (host: "s" | "r", key: string, body: unknown, headers: Record<string, string>, signal: AbortSignal) =>
  fetch(`https://${host}.jina.ai/`, {
    method: "POST", signal, body: JSON.stringify(body),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json", ...headers },
  });

async function jinaSearch(query: string, key: string, limit: number, signal: AbortSignal): Promise<SearchResult[]> {
  let j: any;
  try {
    j = await apiJson("jina", await jinaPost("s", key, { q: query, gl: "ID", hl: "id" }, { "X-Respond-With": "no-content" }, signal));
  } catch (e: any) {
    if (/no search results/i.test(e?.message ?? "")) return []; // Jina membalas "kosong" sebagai error
    throw e;
  }
  return (j.data ?? []).filter((r: any) => r?.url).slice(0, limit).map((r: any) => ({ title: r.title ?? "", url: r.url, snippet: String(r.description ?? r.content ?? "").slice(0, 400) }));
}

/** Jina Reader: halaman dibuka dengan browser di server mereka → teks. Kosong kalau situsnya juga menolak Jina. */
export async function jinaRead(url: string, key: string, signal: AbortSignal): Promise<{ title: string; text: string }> {
  const { data } = await apiJson("jina", await jinaPost("r", key, { url }, { "X-Retain-Images": "none", "X-Md-Link-Style": "discarded" }, signal));
  if (!data || (data.httpStatus ?? 200) >= 400) return { title: "", text: "" };
  return { title: data.title ?? "", text: String(data.content ?? "").trim() };
}

/** kata yang tidak mungkin nama merek; dibuang sebelum menebak domain */
const NOT_BRAND = new Set("apa itu ini siapa cari coba tolong lagi dong tentang situs website web resmi info informasi harga promo jasa layanan alamat kontak profil perusahaan produk the what who official site about price".split(" "));
const DIRECT_TIMEOUT_MS = 6_000;

/**
 * Mesin pencari tidak mengenal situs/merek kecil → buka situsnya langsung. Domain yang ditulis di kueri dipakai
 * apa adanya; kalau tidak ada dan kuerinya pendek, tebak <merek>.id/.co.id/.com. Murah: maks 3 GET, tanpa browser.
 */
export function directHosts(query: string): { hosts: string[]; brand?: string } {
  const named = query.toLowerCase().match(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}\b/g);
  if (named) return { hosts: [...new Set(named)].slice(0, 3) };
  const terms = queryTerms(query).filter((t) => !NOT_BRAND.has(t));
  if (!terms.length || terms.length > 3 || !/^[a-z0-9]{4,40}$/.test(terms[0])) return { hosts: [] };
  return { hosts: ["id", "co.id", "com"].map((tld) => `${terms[0]}.${tld}`), brand: terms[0] };
}

async function searchDirect(query: string, cfg: WebCfg, opts: WebOpts & { limit?: number }): Promise<SearchResult[]> {
  const signal = withTimeout(DIRECT_TIMEOUT_MS, opts.signal);
  const { hosts, brand } = directHosts(query);
  const pages = await Promise.allSettled(hosts.map((h) => webFetch(`https://${h}`, cfg, { signal, maxChars: 300, lookup: opts.lookup, reader: false })));
  const out: SearchResult[] = [];
  for (const p of pages) {
    if (p.status !== "fulfilled" || p.value.status >= 400 || !(p.value.title || p.value.text)) continue;
    const { url, title, text } = p.value;
    // domain tebakan hanya dipakai kalau halamannya memang menyebut merek itu
    if (brand && !`${title} ${text}`.toLowerCase().includes(brand)) continue;
    if (/domain (?:is |ini )?(?:for sale|dijual)|buy this domain|parked (?:free|domain)/i.test(`${title} ${text}`) || out.some((r) => r.url === url)) continue;
    out.push({ title: title || url, url, snippet: `[dibuka langsung karena mesin pencari kosong; belum tentu situs yang dimaksud — cek dengan web_fetch] ${text.replace(/\s+/g, " ")}`.trim() });
  }
  return out.slice(0, opts.limit ?? 6);
}

export async function webSearch(query: string, cfg: WebCfg, opts: WebOpts & { limit?: number } = {}): Promise<SearchResult[]> {
  const w = webConfig(cfg);
  const keys = webKeys(cfg);
  if ((w.search === "brave" || w.search === "jina") && !keys[w.search]) throw new Error(`key ${WEB_KEY_NAMES[w.search]} belum diisi (dashboard → sistem → pencarian web)`);
  if (w.search === "searxng" && !w.searxngUrl) throw new Error("tools.web.searxngUrl belum diisi");
  const limit = Math.max(1, Math.min(10, opts.limit ?? 6));
  let failed: unknown;
  let answered = false;
  for (const engine of searchOrder(cfg, keys)) {
    const signal = withTimeout(w.timeoutMs, opts.signal);
    try {
      const found = engine === "brave" ? await braveSearch(query, keys.brave!, limit, signal)
        : engine === "jina" ? await jinaSearch(query, keys.jina!, limit, signal)
        : engine === "searxng" ? await searxngSearch(query, w.searxngUrl!, limit, signal)
        : await bingSearch(query, limit, signal);
      if (found.length) return found;
      answered = true;
    } catch (e) {
      opts.signal?.throwIfAborted();
      failed ??= e;
      opts.onError?.(engine, e);
    }
  }
  const direct = await searchDirect(query, cfg, opts);
  if (!direct.length && !answered) throw failed;
  return direct;
}

async function searxngSearch(query: string, base: string, limit: number, signal: AbortSignal): Promise<SearchResult[]> {
  const res = await fetch(`${base.replace(/\/$/, "")}/search?format=json&q=${encodeURIComponent(query)}`, { headers: { "User-Agent": UA }, signal });
  if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
  const j: any = await res.json();
  return (j.results ?? []).slice(0, limit).map((r: any) => ({ title: r.title ?? "", url: r.url, snippet: r.content ?? "" }));
}

async function bingSearch(query: string, limit: number, signal: AbortSignal): Promise<SearchResult[]> {
  // Bing tanpa API kadang membalas hasil acak (anti-scraping) untuk sebagian kueri, berbeda per pasar.
  // Minta dua pasar sekaligus, buang hasil yang tidak menyinggung kata kunci, gabungkan.
  const bing = (markets: string[]) => Promise.allSettled(
    markets.map(async (m) => {
      const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&${m}&count=${limit + 4}`, {
        headers: { "User-Agent": UA, "Accept-Language": m.startsWith("setlang") ? "id-ID,id;q=0.9,en;q=0.8" : "en-US,en;q=0.9", Accept: "text/html" }, signal,
      });
      if (!res.ok) throw new Error(`Bing HTTP ${res.status}`);
      return parseBing(await readCapped(res), limit + 4);
    }),
  );
  const lists: SearchResult[][] = [];
  let firstError: unknown;
  let out: SearchResult[] = [];
  // putaran berikutnya hanya kalau hasil relevan masih sedikit (respons Bing berubah-ubah per permintaan)
  for (const round of [["setlang=id", "mkt=en-US"], ["mkt=en-ID", "mkt=en-US&cc=US"]]) {
    for (const p of await bing(round)) {
      if (p.status === "fulfilled") lists.push(p.value);
      else firstError ??= p.reason;
    }
    out = mergeRelevant(query, lists, limit);
    if (out.length >= Math.min(3, limit) || signal.aborted) break;
  }
  if (!lists.length) throw firstError;
  return out;
}

/** jawaban khas anti-bot: layak dicoba lagi lewat Jina Reader */
const BOT_BLOCK = new Set([403, 429, 503]);
/** halaman yang dirender browser bisa belasan detik */
const READER_TIMEOUT_MS = 30_000;

/** halaman publik yang kosong/menolak bot → baca lewat Jina Reader (hanya kalau key-nya diisi); undefined = tidak menolong */
async function readerFallback(u: URL, cfg: WebCfg, opts: WebOpts): Promise<{ title: string; text: string } | undefined> {
  const key = webKeys(cfg).jina;
  if (!key || u.username || u.password) return undefined;
  try {
    if (webConfig(cfg).allowPrivate) await assertPublicHost(u.hostname, opts.lookup); // alamat lokal tidak dikirim ke luar
  } catch {
    return undefined;
  }
  try {
    const r = await jinaRead(u.href, key, withTimeout(READER_TIMEOUT_MS, opts.signal));
    return r.text ? r : undefined;
  } catch (e) {
    opts.signal?.throwIfAborted();
    opts.onError?.("jina", e);
    return undefined;
  }
}

export async function webFetch(url: string, cfg: WebCfg, opts: WebOpts & { maxChars?: number; reader?: boolean } = {}): Promise<{ url: string; status: number; title: string; text: string; truncated: boolean }> {
  const w = webConfig(cfg);
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  } catch {
    throw new Error(`URL tidak valid: ${url}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("hanya http/https");
  const signal = withTimeout(w.timeoutMs, opts.signal);
  // redirect diikuti manual supaya tiap lompatan dicek (tidak bisa dibelokkan ke jaringan lokal)
  let res: Response | undefined;
  for (let hop = 0; hop < 6; hop++) {
    if (!w.allowPrivate) await assertPublicHost(u.hostname, opts.lookup);
    res = await fetch(u, { headers: { "User-Agent": UA, "Accept-Language": "id-ID,id;q=0.9,en;q=0.8", Accept: "text/html,application/json,text/plain;q=0.9,*/*;q=0.5" }, redirect: "manual", signal });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      u = new URL(loc, u);
      continue;
    }
    break;
  }
  if (!res) throw new Error("tidak ada respons");
  const ct = res.headers.get("content-type") ?? "";
  if (/^(image|audio|video)\/|application\/(pdf|zip|octet-stream)/i.test(ct)) {
    await res.body?.cancel().catch(() => {});
    return { url: u.href, status: res.status, title: "", text: `[konten biner ${ct} — tidak bisa dibaca sebagai teks]`, truncated: false };
  }
  const raw = await readCapped(res);
  const isHtml = /html|xml/i.test(ct) || /^\s*<(!doctype|html)/i.test(raw);
  let { title, text } = isHtml ? htmlToText(raw) : { title: "", text: raw.trim() };
  let status = res.status;
  const blocked = BOT_BLOCK.has(status);
  if (opts.reader !== false && (blocked || (res.ok && isHtml && text.length < 200))) {
    const r = await readerFallback(u, cfg, opts);
    if (r && (blocked || r.text.length > text.length)) {
      ({ text } = r);
      title = r.title || title;
      status = 200;
    }
  }
  const max = opts.maxChars ?? 10_000;
  return { url: u.href, status, title, text: text.length > max ? text.slice(0, max) : text, truncated: text.length > max };
}
