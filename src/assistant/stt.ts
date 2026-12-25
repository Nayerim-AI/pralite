/**
 * Transkripsi voice note opsional (OpenAI-compatible `POST /audio/transcriptions`).
 *
 * - Default mati (no-op total) kalau belum dikonfigurasi (tidak ada apiKey / custom baseUrl).
 * - Preset bawaan: Groq `whisper-large-v3-turbo` (gratis ~2 jam/hari, paid $0.04/jam).
 * - Mendukung OpenAI Whisper maupun self-hosted (`faster-whisper-server` / `whisper.cpp` lokal tanpa key).
 * - Dedup audio via SHA-256 di tabel `kv` (`vncap:<hash>`, TTL 14 hari).
 */
import type { Config } from "../config.ts";
import { kvGet, kvSet, type DB } from "../db.ts";
import { AuthStore } from "../providers/auth-store.ts";

export const DEFAULT_STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const DEFAULT_STT_MODEL = "whisper-large-v3-turbo";
export const DEFAULT_STT_LANG = "id";
export const DEFAULT_STT_MAX_SECONDS = 180;
export const MAX_VOICE_BYTES = 10 * 1024 * 1024;
export const STT_TIMEOUT_MS = 15_000;
export const VOICE_CACHE_DAYS = 14;
export const VOICE_CACHE_MAX = 500;

const DAY = 864e5;
const voiceCacheKey = (hash: string) => `vncap:${hash}`;

export interface ResolvedSttConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
  language: string;
  maxSeconds: number;
  apiKey?: string;
  source: "config" | "auth" | "none";
}

/** gabungkan config.json + auth.json; kalau tidak ada apiKey DAN tidak ada custom baseUrl → enabled=false (no-op) */
export function resolveSttConfig(cfg: Pick<Config, "whatsapp" | "authFile">): ResolvedSttConfig {
  const c = cfg.whatsapp?.stt;
  if (c?.enabled === false) {
    return { enabled: false, baseUrl: DEFAULT_STT_URL, model: DEFAULT_STT_MODEL, language: DEFAULT_STT_LANG, maxSeconds: DEFAULT_STT_MAX_SECONDS, source: "config" };
  }
  const auth = (() => {
    try { return new AuthStore(cfg.authFile).read().stt; } catch { return undefined; }
  })();
  const apiKey = (c?.apiKey ?? auth?.apiKey ?? "").trim() || undefined;
  const customUrl = (c?.baseUrl ?? auth?.baseUrl ?? "").trim();
  const baseUrl = customUrl || DEFAULT_STT_URL;
  const model = (c?.model ?? auth?.model ?? "").trim() || DEFAULT_STT_MODEL;
  const language = (c?.language ?? auth?.language ?? "").trim() || DEFAULT_STT_LANG;
  const maxSeconds = typeof c?.maxSeconds === "number" && c.maxSeconds > 0 ? Math.min(c.maxSeconds, 600) : DEFAULT_STT_MAX_SECONDS;
  // aktif hanya jika: ada apiKey, ATAU user sengaja mengisi baseUrl kustom (mis. whisper lokal tanpa key)
  const enabled = !!apiKey || (!!customUrl && customUrl !== DEFAULT_STT_URL);
  const source: ResolvedSttConfig["source"] = c?.apiKey || c?.baseUrl ? "config" : auth?.apiKey || auth?.baseUrl ? "auth" : "none";
  return { enabled, baseUrl, model, language, maxSeconds, apiKey, source };
}

export function voiceHash(buf: Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(buf).digest("hex").slice(0, 32);
}

export function getVoiceCache(db: DB, hash: string, at = Date.now()): string | undefined {
  const raw = kvGet(db, voiceCacheKey(hash));
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as { t?: number; text?: string };
    if (typeof v?.text === "string" && v.text && typeof v.t === "number" && at - v.t <= VOICE_CACHE_DAYS * DAY) return v.text;
  } catch {}
  return undefined;
}

export function setVoiceCache(db: DB, hash: string, text: string, at = Date.now()) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return;
  kvSet(db, voiceCacheKey(hash), JSON.stringify({ text: clean.slice(0, 2000), t: at }));
}

export function pruneVoiceCache(db: DB, at = Date.now(), max = VOICE_CACHE_MAX): number {
  const rows = db.query("SELECT k, v FROM kv WHERE k LIKE 'vncap:%'").all() as { k: string; v: string }[];
  const alive: { k: string; t: number }[] = [];
  const drop: string[] = [];
  for (const r of rows) {
    try {
      const v = JSON.parse(r.v) as { t?: number; text?: string };
      if (typeof v?.text === "string" && v.text && typeof v.t === "number" && at - v.t <= VOICE_CACHE_DAYS * DAY) alive.push({ k: r.k, t: v.t });
      else drop.push(r.k);
    } catch {
      drop.push(r.k);
    }
  }
  if (alive.length > max) {
    alive.sort((a, b) => b.t - a.t);
    for (const x of alive.slice(max)) drop.push(x.k);
  }
  if (!drop.length) return 0;
  const del = db.query("DELETE FROM kv WHERE k=?");
  db.transaction(() => {
    for (const k of drop) del.run(k);
  })();
  return drop.length;
}

/**
 * Kirim audio Ogg/Opus Baileys ke endpoint OpenAI-compatible `/audio/transcriptions`.
 * Memberi nama file eksplisit `voice.ogg` + MIME `audio/ogg` agar tidak ditolak Groq/OpenAI di Bun.
 */
export async function transcribeAudio(
  cfg: Pick<Config, "whatsapp" | "authFile">,
  buf: Uint8Array,
  opts: { fetchFn?: typeof fetch; timeoutMs?: number } = {},
): Promise<string> {
  const s = resolveSttConfig(cfg);
  if (!s.enabled || !buf.byteLength || buf.byteLength > MAX_VOICE_BYTES) return "";
  const form = new FormData();
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  form.append("file", new Blob([copy], { type: "audio/ogg" }), "voice.ogg");
  form.append("model", s.model);
  if (s.language) form.append("language", s.language);
  form.append("response_format", "json");
  const headers: Record<string, string> = {};
  if (s.apiKey) headers.Authorization = `Bearer ${s.apiKey}`;
  const f = opts.fetchFn ?? fetch;
  const res = await f(s.baseUrl, {
    method: "POST",
    headers,
    body: form,
    signal: AbortSignal.timeout(opts.timeoutMs ?? STT_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`STT HTTP ${res.status}${body ? `: ${body.slice(0, 160)}` : ""}`);
  }
  const ct = res.headers.get("content-type") ?? "";
  let text = "";
  if (ct.includes("application/json")) {
    const data = (await res.json()) as { text?: string };
    text = String(data?.text ?? "");
  } else {
    text = await res.text();
  }
  return text.replace(/\s+/g, " ").trim().slice(0, 2000);
}

/** status konfigurasi STT untuk dashboard (apiKey tidak pernah dikirim balik) */
export function sttReport(cfg: Pick<Config, "whatsapp" | "authFile">) {
  const s = resolveSttConfig(cfg);
  const fromConfig = !!(cfg.whatsapp?.stt?.apiKey || cfg.whatsapp?.stt?.baseUrl);
  return {
    enabled: s.enabled,
    configured: s.enabled,
    hasKey: !!s.apiKey,
    baseUrl: s.baseUrl,
    model: s.model,
    language: s.language,
    maxSeconds: s.maxSeconds,
    perDay: cfg.whatsapp?.groupVoicePerDay ?? 20,
    editable: !fromConfig,
    source: s.source,
  };
}

/** simpan konfigurasi STT di auth.json (tanpa restart) */
export function saveSttConfig(
  cfg: Pick<Config, "whatsapp" | "authFile">,
  store: AuthStore,
  patch: { apiKey?: string; baseUrl?: string; model?: string; language?: string },
) {
  if (cfg.whatsapp?.stt?.apiKey || cfg.whatsapp?.stt?.baseUrl) {
    throw new Error("STT diatur di ~/.pralite/config.json (whatsapp.stt); ubah atau hapus dari sana");
  }
  const url = patch.baseUrl?.trim();
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new Error("baseUrl harus dimulai http:// atau https://");
  const key = patch.apiKey?.trim();
  if (key && !/^[\x21-\x7e]{6,400}$/.test(key)) throw new Error("API key tidak valid — tempel key-nya saja tanpa spasi");
  const model = patch.model?.trim().slice(0, 120);
  const language = patch.language?.trim().slice(0, 16);
  store.update((d) => {
    const cur = { ...(d.stt ?? {}) };
    if (patch.apiKey !== undefined) {
      if (key) cur.apiKey = key;
      else delete cur.apiKey;
    }
    if (patch.baseUrl !== undefined) {
      if (url) cur.baseUrl = url;
      else delete cur.baseUrl;
    }
    if (patch.model !== undefined) {
      if (model) cur.model = model;
      else delete cur.model;
    }
    if (patch.language !== undefined) {
      if (language) cur.language = language;
      else delete cur.language;
    }
    if (Object.keys(cur).length) d.stt = cur;
    else delete d.stt;
  });
  return sttReport(cfg);
}

export function clearSttConfig(store: AuthStore) {
  store.update((d) => {
    delete d.stt;
  });
}
