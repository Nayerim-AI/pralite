/**
 * Perawatan harian DB & beads (dijalankan scheduler sekali per 24 jam di tiap proses/DB):
 * - percakapan agen (messages) goal yang sudah selesai > retention.days dihapus — token, biaya & riwayat run tetap;
 * - outbox yang sudah selesai dihapus;
 * - epic goal selesai dipindah ke .beads/archive.jsonl;
 * - VACUUM kalau ruang kosong di DB besar (> 25% dan > 20 MB).
 * Chat asisten (riwayat yang bisa dicari) tidak disentuh.
 */
import type { Harness } from "./harness.ts";
import { kvGet, kvSet } from "./db.ts";

export interface MaintenanceResult {
  messages: number;
  outbox: number;
  archived: number;
  vacuumed: boolean;
}

export const MAINTENANCE_EVERY_MS = 24 * 3600_000;

export function maintain(h: Harness, at = Date.now()): MaintenanceResult {
  const res: MaintenanceResult = { messages: 0, outbox: 0, archived: 0, vacuumed: false };
  const days = h.cfg.retention?.days ?? 30;
  const db = h.db;
  if (days > 0) {
    const cutoff = at - days * 864e5;
    const iso = new Date(cutoff).toISOString();
    const finished = "SELECT id FROM goals WHERE status IN ('done','cancelled','failed') AND updated_at < ?";
    res.messages = db
      .query(`DELETE FROM messages WHERE run_id IN (SELECT id FROM runs WHERE kind <> 'chat' AND status <> 'running' AND ((goal_id IN (${finished})) OR (goal_id IS NULL AND COALESCE(ended_at, started_at) < ?)))`)
      .run(iso, iso).changes;
    res.outbox = db.query("DELETE FROM outbox WHERE status IN ('done','failed') AND COALESCE(done_at, created_at) < ?").run(cutoff).changes;
    const epics = (db.query(`SELECT epic_id FROM goals WHERE id IN (${finished}) AND epic_id IS NOT NULL`).all(iso) as { epic_id: string }[]).map((r) => r.epic_id);
    const present = epics.filter((id) => h.beads.get(id));
    if (present.length) res.archived = h.beads.archive(present);
  }
  const pages = (db.query("PRAGMA page_count").get() as any).page_count as number;
  const free = (db.query("PRAGMA freelist_count").get() as any).freelist_count as number;
  const size = pages * ((db.query("PRAGMA page_size").get() as any).page_size as number);
  if (free > pages / 4 && size > 20e6) {
    try {
      db.exec("VACUUM");
      res.vacuumed = true;
    } catch {}
  }
  try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch {}
  return res;
}

/** jalankan perawatan kalau sudah waktunya (dipanggil scheduler) */
export function maybeMaintain(h: Harness, at = Date.now()): MaintenanceResult | undefined {
  const raw = kvGet(h.db, "maint:last");
  if (raw === undefined) {
    // pertama kali: jangan langsung VACUUM saat proses baru menyala — mulai ±10 menit lagi
    kvSet(h.db, "maint:last", String(at - MAINTENANCE_EVERY_MS + 600_000));
    return undefined;
  }
  const last = Number(raw);
  if (at - last < MAINTENANCE_EVERY_MS) return undefined;
  kvSet(h.db, "maint:last", String(at));
  const r = maintain(h, at);
  if (r.messages || r.outbox || r.archived || r.vacuumed) h.bus.emit("maintenance.done", {}, r);
  return r;
}
