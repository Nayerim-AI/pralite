import type { DB } from "./db.ts";
import { now } from "./db.ts";

export interface HarnessEvent {
  id?: number;
  ts: string;
  type: string;
  goal_id?: string | null;
  run_id?: string | null;
  bead_id?: string | null;
  data?: unknown;
}

type Listener = (e: HarnessEvent) => void;

/** Event bus: setiap event disimpan ke SQLite lalu diteruskan ke dashboard (SSE). */
/** event yang juga ditulis ke stderr (journald) di proses jangka panjang — lihat Bus.logToStderr */
const LOG_EVENT = /(\.error|\.failed|auth_failed|failover|stall_detected|lease_lost|stuck_waiting|daily_limit|reconnect|halted|gave_up|provider_wait)$/;

export class Bus {
  /** diaktifkan `pralite serve` / `pralite assistant` supaya masalah terlihat di `journalctl -u pralite` */
  static logToStderr = false;
  private listeners = new Set<Listener>();
  private count = 0;
  constructor(private db: DB, private keep = 5000) {}

  emit(type: string, ref: { goal_id?: string | null; run_id?: string | null; bead_id?: string | null } = {}, data?: unknown) {
    const e: HarnessEvent = { ts: now(), type, ...ref, data };
    const r = this.db
      .query("INSERT INTO events (ts,type,goal_id,run_id,bead_id,data) VALUES (?,?,?,?,?,?)")
      .run(e.ts, type, ref.goal_id ?? null, ref.run_id ?? null, ref.bead_id ?? null, data === undefined ? null : JSON.stringify(data));
    e.id = Number(r.lastInsertRowid);
    if (Bus.logToStderr && LOG_EVENT.test(type)) {
      const ids = [ref.goal_id, ref.run_id].filter(Boolean).join(" ");
      try { console.error(`[pralite] ${type}${ids ? ` (${ids})` : ""} ${data === undefined ? "" : JSON.stringify(data).slice(0, 500)}`); } catch {}
    }
    if (++this.count % 200 === 0) this.db.query("DELETE FROM events WHERE id <= ?").run(e.id - this.keep);
    for (const l of this.listeners) {
      try { l(e); } catch {}
    }
    return e;
  }

  on(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  recent(limit = 200): HarnessEvent[] {
    return (this.db.query("SELECT * FROM events ORDER BY id DESC LIMIT ?").all(limit) as any[])
      .map((r) => ({ ...r, data: r.data ? JSON.parse(r.data) : undefined }))
      .reverse();
  }
}
