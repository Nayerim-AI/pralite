/**
 * Notifikasi lifecycle proses (nyala / mau berhenti / mati mendadak) untuk Telegram & Discord,
 * meniru pola gateway Hermes: tiap platform yang terkonfigurasi dikabari lewat channel/penerima
 * yang memang sudah diatur user (Telegram: `telegram.allowUsers`, Discord: `discord.channelId`).
 *
 * State terakhir disimpan di kv `lifecycle:<kind>` DB proses masing-masing:
 * - `markLifecycleOnline` saat proses mulai + `touchLifecycle` sebagai heartbeat.
 * - `markLifecycleStopped` saat menerima SIGINT/SIGTERM (berhenti bersih).
 * - Kalau proses mati mendadak (crash/SIGKILL/listrik), record tetap `online` dengan `at` basi;
 *   startup berikutnya membacanya sebagai mati tidak bersih + durasi downtime.
 *
 * Pengiriman selalu best-effort: kegagalan satu sink tidak menggagalkan yang lain, dan
 * `sendBestEffort` berhenti menunggu setelah timeout supaya shutdown tidak tertahan.
 */
import { hostname } from "node:os";
import { kvGet, kvSet, type DB } from "./db.ts";
import { fmtLocal } from "./time.ts";
import { VERSION } from "./version.ts";

export type LifecycleKind = "gateway" | "assistant";

/** record lifecycle terakhir satu proses di kv `lifecycle:<kind>` */
export interface LifecycleRecord {
  status: "online" | "stopped";
  /** epoch ms: heartbeat terakhir saat online, waktu berhenti saat stopped */
  at: number;
  startedAt: number;
  pid: number;
  signal?: string;
}

/** keadaan proses sebelumnya, dibaca tepat sebelum proses baru menandainya online */
export type PreviousLifecycle =
  | { kind: "first" }
  | { kind: "clean"; stoppedAt: number; downMs: number; signal?: string; upMs: number }
  | { kind: "unclean"; lastSeenAt: number; startedAt: number; downMs: number };

const TITLES: Record<LifecycleKind, string> = {
  gateway: "Pralite gateway",
  assistant: "Pralite asisten",
};

function readRecord(db: DB, kind: LifecycleKind): LifecycleRecord | undefined {
  try {
    const raw = kvGet(db, `lifecycle:${kind}`);
    if (!raw) return undefined;
    const r = JSON.parse(raw) as Partial<LifecycleRecord>;
    if ((r.status !== "online" && r.status !== "stopped") || typeof r.at !== "number" || typeof r.startedAt !== "number") return undefined;
    return { status: r.status, at: r.at, startedAt: r.startedAt, pid: typeof r.pid === "number" ? r.pid : 0, signal: typeof r.signal === "string" ? r.signal : undefined };
  } catch {
    return undefined;
  }
}

function writeRecord(db: DB, kind: LifecycleKind, r: LifecycleRecord): void {
  try {
    kvSet(db, `lifecycle:${kind}`, JSON.stringify(r));
  } catch {}
}

/** baca keadaan sebelum proses ini mulai: belum pernah jalan, berhenti bersih, atau mati mendadak */
export function readPreviousLifecycle(db: DB, kind: LifecycleKind, now = Date.now()): PreviousLifecycle {
  const r = readRecord(db, kind);
  if (!r) return { kind: "first" };
  if (r.status === "stopped") {
    return { kind: "clean", stoppedAt: r.at, downMs: Math.max(0, now - r.at), signal: r.signal, upMs: Math.max(0, r.at - r.startedAt) };
  }
  return { kind: "unclean", lastSeenAt: r.at, startedAt: r.startedAt, downMs: Math.max(0, now - r.at) };
}

/** tandai proses ini online (sekali saat mulai; `startedAt` dipertahankan selama proses hidup) */
export function markLifecycleOnline(db: DB, kind: LifecycleKind, startedAt: number, now = Date.now(), pid = process.pid): void {
  writeRecord(db, kind, { status: "online", at: now, startedAt, pid });
}

/**
 * heartbeat record online; melewati penulisan kalau masih dalam `throttleMs` terakhir.
 * Mengembalikan true kalau record benar-benar ditulis.
 */
export function touchLifecycle(db: DB, kind: LifecycleKind, now = Date.now(), throttleMs = 30_000): boolean {
  const r = readRecord(db, kind);
  if (!r || r.status !== "online") return false;
  if (now - r.at < throttleMs) return false;
  writeRecord(db, kind, { ...r, at: now });
  return true;
}

/** tandai proses berhenti bersih beserta sinyal & lama jalan sesi ini */
export function markLifecycleStopped(db: DB, kind: LifecycleKind, startedAt: number, signal: string, now = Date.now(), pid = process.pid): void {
  writeRecord(db, kind, { status: "stopped", at: now, startedAt, pid, signal });
}

/** durasi manusiawi ringkas: "45 detik", "12 menit", "3 jam 5 menit", "2 hari 3 jam" */
export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec} detik`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin} menit`;
  const totalHour = Math.floor(totalMin / 60);
  if (totalHour < 24) return `${totalHour} jam ${totalMin % 60} menit`;
  return `${Math.floor(totalHour / 24)} hari ${totalHour % 24} jam`;
}

export interface LifecycleFormatOpts {
  kind: LifecycleKind;
  /** epoch ms waktu kejadian (nyala / mau berhenti) */
  at: number;
  tz: string;
  workspace?: string;
  profile?: string;
  dashboardUrl?: string;
  host?: string;
  pid?: number;
}

function eventLine(o: LifecycleFormatOpts): string {
  return `Waktu: ${fmtLocal(o.at, o.tz)} (${o.tz})`;
}

function identityLine(o: LifecycleFormatOpts): string {
  const host = o.host ?? hostname();
  const pid = o.pid ?? process.pid;
  return `Versi: ${VERSION} · Host: ${host} · PID ${pid}`;
}

/** teks notifikasi startup; `prev` menentukan baris penjelasan keadaan sebelumnya */
export function formatLifecycleStartup(o: LifecycleFormatOpts & { prev: PreviousLifecycle }): string {
  const lines: string[] = [
    `${TITLES[o.kind]} ${o.prev.kind === "first" ? "nyala" : "nyala lagi"}`,
    eventLine(o),
    identityLine(o),
  ];
  if (o.workspace) lines.push(`Workspace: ${o.workspace}`);
  if (o.profile) lines.push(`Profile: ${o.profile}`);
  if (o.dashboardUrl) lines.push(`Dashboard: ${o.dashboardUrl}`);
  if (o.prev.kind === "first") {
    lines.push("Ini startup pertama yang tercatat.");
  } else if (o.prev.kind === "clean") {
    const sig = o.prev.signal ? `, sinyal ${o.prev.signal}` : "";
    lines.push(`Sebelumnya berhenti bersih jam ${fmtLocal(o.prev.stoppedAt, o.tz)}${sig} setelah berjalan ${formatDuration(o.prev.upMs)}.`);
    lines.push(`Mati selama ${formatDuration(o.prev.downMs)}.`);
  } else {
    lines.push(`Sebelumnya tidak berhenti bersih — terakhir terlihat jam ${fmtLocal(o.prev.lastSeenAt, o.tz)} (mulai jam ${fmtLocal(o.prev.startedAt, o.tz)}).`);
    lines.push(`Mati selama ±${formatDuration(o.prev.downMs)}.`);
  }
  return lines.join("\n");
}

/** teks notifikasi sebelum berhenti (SIGINT/SIGTERM); restart dari systemd terlihat sama dengan stop */
export function formatLifecycleShutdown(o: LifecycleFormatOpts & { startedAt: number; signal: string }): string {
  const lines: string[] = [
    `${TITLES[o.kind]} mau berhenti`,
    eventLine(o),
    `Sinyal: ${o.signal}`,
    `Berjalan selama: ${formatDuration(o.at - o.startedAt)}`,
    identityLine(o),
  ];
  if (o.workspace) lines.push(`Workspace: ${o.workspace}`);
  if (o.profile) lines.push(`Profile: ${o.profile}`);
  return lines.join("\n");
}

/** grup hanya dikabari kalau bot mati selama ini (restart/deploy singkat tidak perlu diumumkan) */
export const GROUP_LIFECYCLE_MIN_DOWN_MS = 2 * 60_000;

/**
 * teks singkat untuk grup chat (tanpa host/PID/versi), hanya saat nyala lagi setelah mati lama.
 * undefined = tidak usah kirim apa-apa (mau berhenti, nyala pertama, atau restart singkat).
 */
export function formatLifecycleShort(prev?: PreviousLifecycle): string | undefined {
  if (!prev || prev.kind === "first") return undefined;
  if (prev.downMs < GROUP_LIFECYCLE_MIN_DOWN_MS) return undefined;
  if (prev.kind === "clean") return `🟢 Bot nyala lagi (berhenti ${formatDuration(prev.downMs)}).`;
  return `🟢 Bot nyala lagi — sebelumnya mati mendadak ±${formatDuration(prev.downMs)}, pesan selama itu mungkin tidak terbaca.`;
}

/**
 * Jalankan semua sink pengiriman secara paralel, tunggu semua selesai atau `timeoutMs` habis —
 * mana yang lebih dulu. Error sink ditelan (notif lifecycle tidak boleh menggagalkan startup/shutdown).
 */
export async function sendBestEffort(sinks: Array<() => Promise<unknown>>, timeoutMs = 3_000): Promise<void> {
  if (!sinks.length) return;
  const all = Promise.allSettled(sinks.map(async (s) => s()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([all, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
