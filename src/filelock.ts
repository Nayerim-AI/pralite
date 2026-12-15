/**
 * Kunci file sederhana lintas proses (O_EXCL). Dipakai untuk file yang ditulis beberapa proses sekaligus
 * (serve, assistant, worker, CLI): beads, auth.json. Kunci yang ditinggal proses mati dianggap basi.
 */
import { closeSync, openSync, statSync, unlinkSync, writeSync } from "node:fs";

const STALE_MS = 30_000;
/**
 * kunci yang sedang dipegang proses ini. withLockSync di dalamnya langsung jalan (reentrant): baca-ubah-tulis
 * sinkron tidak bisa diselingi apa pun di proses yang sama, jadi tetap aman.
 */
const held = new Set<string>();

function tryLock(lock: string): number | undefined {
  try {
    const fd = openSync(lock, "wx");
    try { writeSync(fd, String(process.pid)); } catch {}
    return fd;
  } catch (e: any) {
    if (e?.code !== "EEXIST") throw e;
    try { if (Date.now() - statSync(lock).mtimeMs > STALE_MS) unlinkSync(lock); } catch {}
    return undefined;
  }
}

function unlock(lock: string, fd: number) {
  try { closeSync(fd); } catch {}
  try { unlinkSync(lock); } catch {}
}

export function withLockSync<T>(file: string, fn: () => T, timeoutMs = 10_000): T {
  const lock = file + ".lock";
  if (held.has(lock)) return fn();
  const until = Date.now() + timeoutMs;
  let fd = tryLock(lock);
  while (fd === undefined) {
    if (Date.now() > until) throw new Error(`file terkunci terlalu lama: ${lock}`);
    Bun.sleepSync(10);
    fd = tryLock(lock);
  }
  held.add(lock);
  try {
    return fn();
  } finally {
    held.delete(lock);
    unlock(lock, fd);
  }
}

export async function withLock<T>(file: string, fn: () => Promise<T>, timeoutMs = 60_000): Promise<T> {
  const lock = file + ".lock";
  const until = Date.now() + timeoutMs;
  let fd = tryLock(lock);
  while (fd === undefined) {
    if (Date.now() > until) throw new Error(`file terkunci terlalu lama: ${lock}`);
    await Bun.sleep(25);
    fd = tryLock(lock);
  }
  held.add(lock);
  try {
    return await fn();
  } finally {
    held.delete(lock);
    unlock(lock, fd);
  }
}
