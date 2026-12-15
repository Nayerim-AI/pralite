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
}

/** jarak minimal peringatan dengan kunci yang sama */
export const ALERT_EVERY_MS = 6 * 3600_000;

export function alertFor(e: HarnessEvent): Alert | undefined {
  const d: any = e.data ?? {};
  if (e.type === "provider.auth_failed")
    return { key: `auth:${d.provider}`, text: `🔑 Provider ${d.provider} menolak login: ${String(d.error ?? "").slice(0, 200)}\nLogin ulang: pralite login ${d.provider === "opencode-go" ? "opencode-go" : d.provider}` };
  if (e.type === "provider.failover" && !d.to)
    return { key: `allfail:${d.kind}`, text: `⚠️ Semua provider LLM gagal (${d.kind}): ${String(d.error ?? "").slice(0, 200)} — goal menunggu dan dicoba lagi otomatis.` };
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
