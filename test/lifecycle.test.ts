import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.ts";
import { sendTelegramMessage } from "../src/integrations/telegram.ts";
import {
  formatDuration,
  formatLifecycleShutdown,
  formatLifecycleStartup,
  formatLifecycleShort,
  markLifecycleOnline,
  markLifecycleStopped,
  readPreviousLifecycle,
  sendBestEffort,
  touchLifecycle,
} from "../src/lifecycle.ts";
import { VERSION } from "../src/version.ts";

const T0 = Date.UTC(2026, 11, 9, 4, 37, 0); // 11:37 Asia/Jakarta
const testDb = () => openDb(mkdtempSync(join(tmpdir(), "pralite-lifecycle-")));

describe("lifecycle notify", () => {
  test("startup setelah berhenti bersih: downtime & uptime sebelumnya ikut tertulis", () => {
    const db = testDb();
    const upMs = (2 * 60 + 5) * 60_000;
    markLifecycleOnline(db, "gateway", T0 - upMs, T0 - upMs);
    markLifecycleStopped(db, "gateway", T0 - upMs, "SIGTERM", T0);
    const now = T0 + 5 * 60_000;
    const prev = readPreviousLifecycle(db, "gateway", now);
    expect(prev).toMatchObject({ kind: "clean", downMs: 300_000, signal: "SIGTERM", upMs });
    const text = formatLifecycleStartup({ kind: "gateway", at: now, tz: "Asia/Jakarta", prev, workspace: "/mnt/storage/pralite", dashboardUrl: "http://127.0.0.1:18790/", host: "testhost", pid: 4242 });
    expect(text).toContain("Pralite gateway nyala lagi");
    expect(text).toContain("09 Des 11:42");
    expect(text).toContain("Asia/Jakarta");
    expect(text).toContain(VERSION);
    expect(text).toContain("testhost");
    expect(text).toContain("PID 4242");
    expect(text).toContain("Workspace: /mnt/storage/pralite");
    expect(text).toContain("Dashboard: http://127.0.0.1:18790/");
    expect(text).toContain("berhenti bersih");
    expect(text).toContain("SIGTERM");
    expect(text).toContain("2 jam 5 menit");
    expect(text).toContain("Mati selama 5 menit");
    db.close();
  });

  test("startup pertama & mati mendadak: tanpa downtime pasti di yang pertama, downtime ± di yang kedua", () => {
    const db = testDb();
    const first = formatLifecycleStartup({ kind: "assistant", at: T0, tz: "Asia/Jakarta", prev: readPreviousLifecycle(db, "assistant", T0), profile: "asisten", host: "h", pid: 1 });
    expect(first).toContain("Pralite asisten nyala");
    expect(first).toContain("startup pertama");
    expect(first).not.toContain("Mati selama");
    markLifecycleOnline(db, "assistant", T0, T0);
    expect(touchLifecycle(db, "assistant", T0 + 60_000)).toBe(true);
    const prev = readPreviousLifecycle(db, "assistant", T0 + 95_000);
    expect(prev).toMatchObject({ kind: "unclean", lastSeenAt: T0 + 60_000, downMs: 35_000 });
    const text = formatLifecycleStartup({ kind: "assistant", at: T0 + 95_000, tz: "Asia/Jakarta", prev, profile: "asisten", host: "h", pid: 2 });
    expect(text).toContain("tidak berhenti bersih");
    expect(text).toContain("terakhir terlihat");
    expect(text).toContain("Mati selama ±35 detik");
    expect(formatDuration(45_000)).toBe("45 detik");
    expect(formatDuration(12 * 60_000)).toBe("12 menit");
    expect(formatDuration(26 * 3_600_000)).toBe("1 hari 2 jam");
    expect(formatDuration(-5)).toBe("0 detik");
    db.close();
  });

  test("teks mau berhenti memuat sinyal & lama berjalan", () => {
    const text = formatLifecycleShutdown({ kind: "gateway", at: T0 + 3 * 3_600_000, startedAt: T0, tz: "Asia/Jakarta", signal: "SIGTERM", workspace: "/x", host: "h", pid: 7 });
    expect(text).toContain("Pralite gateway mau berhenti");
    expect(text).toContain("Sinyal: SIGTERM");
    expect(text).toContain("Berjalan selama: 3 jam 0 menit");
    expect(text).toContain("Workspace: /x");
  });

  test("transisi state: first → online (unclean) → stopped (clean), touch ter-throttle", () => {
    const db = testDb();
    expect(readPreviousLifecycle(db, "gateway", T0)).toEqual({ kind: "first" });
    markLifecycleOnline(db, "gateway", T0, T0);
    expect(touchLifecycle(db, "gateway", T0 + 10_000)).toBe(false);
    expect(touchLifecycle(db, "gateway", T0 + 31_000)).toBe(true);
    expect(readPreviousLifecycle(db, "gateway", T0 + 40_000)).toMatchObject({ kind: "unclean", lastSeenAt: T0 + 31_000, downMs: 9_000 });
    markLifecycleStopped(db, "gateway", T0, "SIGINT", T0 + 50_000);
    expect(readPreviousLifecycle(db, "gateway", T0 + 70_000)).toMatchObject({ kind: "clean", stoppedAt: T0 + 50_000, signal: "SIGINT", downMs: 20_000, upMs: 50_000 });
    expect(touchLifecycle(db, "gateway", T0 + 120_000)).toBe(false);
    db.close();
  });

  test("pengiriman best-effort: sink gagal/gantung tidak menggagalkan yang lain; helper Telegram mengirim ke chat allowlist", async () => {
    let sent = false;
    await sendBestEffort([
      async () => { sent = true; },
      async () => { throw new Error("jaringan mati"); },
      () => new Promise(() => {}),
    ], 60);
    expect(sent).toBe(true);
    await sendBestEffort([], 10);
    const calls: any[] = [];
    const fake = (async (url: string, init: any) => {
      calls.push({ url, init });
      return { ok: true, json: async () => ({ ok: true, result: {} }) } as any;
    }) as any;
    await sendTelegramMessage("TOKEN", "42", "halo", undefined, fake);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.telegram.org/botTOKEN/sendMessage");
    expect(JSON.parse(calls[0].init.body)).toMatchObject({ chat_id: "42", text: "halo" });
  });
});

test("formatLifecycleShort: grup hanya dikabari setelah mati lama, tanpa host/PID", () => {
  expect(formatLifecycleShort()).toBeUndefined();
  expect(formatLifecycleShort({ kind: "first" })).toBeUndefined();
  expect(formatLifecycleShort({ kind: "clean", stoppedAt: 0, downMs: 12_000, upMs: 1 })).toBeUndefined();
  expect(formatLifecycleShort({ kind: "unclean", lastSeenAt: 0, startedAt: 0, downMs: 30_000 })).toBeUndefined();
  const clean = formatLifecycleShort({ kind: "clean", stoppedAt: 0, downMs: 300_000, upMs: 1 });
  expect(clean).toStartWith("🟢 Bot nyala lagi");
  const unclean = formatLifecycleShort({ kind: "unclean", lastSeenAt: 0, startedAt: 0, downMs: 600_000 });
  expect(unclean).toContain("mati mendadak");
  expect(unclean).not.toMatch(/PID|Host/);
});
