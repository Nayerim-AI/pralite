/**
 * Peringatan operasional yang perlu sampai ke user walau dashboard tidak dibuka: provider ditolak login,
 * semua provider gagal, batas token harian, asisten mati. Dikirim ke Telegram (lewat proses asisten),
 * Discord (channel notifikasi), dan chat dashboard — dibatasi satu kali per kunci per beberapa jam.
 */
import { kvGet, kvSet, type DB } from "./db.ts";
import type { HarnessEvent } from "./events.ts";

export interface Alert {
  /** kunci pembatas frekuensi, mis. "auth:chatgpt" */
  key: string;
  text: string;
  /** jarak minimal kalau beda dari ALERT_EVERY_MS */
  every?: number;
}

/** jarak minimal peringatan dengan kunci yang sama */
export const ALERT_EVERY_MS = 6 * 3600_000;

export function alertFor(e: HarnessEvent): Alert | undefined {
  const d: any = e.data ?? {};
  if (e.type === "provider.auth_failed")
    return { key: `auth:${d.provider}`, text: `🔑 Provider ${d.provider} menolak login: ${String(d.error ?? "").slice(0, 200)}\nLogin ulang: dashboard → login, atau di server: ${d.provider === "claude-code" ? "claude auth login --claudeai" : `pralite login ${d.provider}`}` };
  if (e.type === "provider.failover" && !d.to)
    return { key: `allfail:${d.kind}`, text: `⚠️ Semua provider LLM gagal (${d.kind}): ${String(d.error ?? "").slice(0, 200)} — goal menunggu dan dicoba lagi otomatis.` };
  // goal & chat tetap jalan dengan pengganti, tapi user perlu tahu modelnya bukan lagi yang dia pilih
  if (e.type === "provider.model_gone")
    return { key: `model:${d.provider}/${d.model}`, every: 24 * 3600_000, text: `🧠 Model ${d.model} sudah tidak tersedia di ${d.provider}. ${d.to ? `Sementara memakai ${d.to}.` : "Tidak ada model pengganti yang bisa dipakai."}\nPilih model lain: dashboard → model, atau di server: pralite model <provider/model>` };
  // key mati / kuota habis: pencarian tetap jalan lewat cadangan, jadi tanpa kabar ini user tidak tahu hasilnya menurun
  if (e.type === "web.failed" && (d.kind === "auth" || d.kind === "quota"))
    return { key: `web:${d.service}:${d.kind}`, every: 24 * 3600_000, text: `🔎 ${String(d.error ?? "").slice(0, 200)}\nSementara pakai cadangan. Cek key: dashboard → sistem → pencarian web.` };
  if (e.type === "goal.daily_limit")
    return { key: "daily", text: `💸 Batas token harian (${d.limit}) tercapai — goal ditunda dan dicoba lagi otomatis. Naikkan goal.dailyTokenLimit kalau perlu.` };
  if (e.type === "assistant.down")
    return { key: "assistant-down", text: `🛑 Proses asisten (pralite assistant) tidak memberi kabar sejak ${d.age_min} menit — reminder & chat Telegram/WhatsApp tidak jalan. Cek: systemctl status pralite-assistant` };
  return undefined;
}

/** true kalau peringatan dengan kunci ini boleh dikirim sekarang (dan catat waktunya) */
export function alertDue(db: DB, key: string, at = Date.now(), every = ALERT_EVERY_MS): boolean {
  const last = Number(kvGet(db, `alert:${key}`) ?? 0);
  if (at - last < every) return false;
  kvSet(db, `alert:${key}`, String(at));
  return true;
}
