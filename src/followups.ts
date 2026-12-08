import type { DB } from "./db.ts";
import { now, shortId } from "./db.ts";

export interface Followup {
  id: string;
  due_at: number;
  note: string;
  goal_id: string | null;
  bead_id: string | null;
  status: "pending" | "fired" | "cancelled";
  created_by: "agent" | "user";
  created_at: string;
  fired_at: string | null;
}

export class Followups {
  constructor(private db: DB) {}

  schedule(f: { dueAt: number; note: string; goalId?: string | null; beadId?: string | null; by?: "agent" | "user" }): Followup {
    const id = shortId("fu");
    this.db
      .query("INSERT INTO followups (id,due_at,note,goal_id,bead_id,status,created_by,created_at) VALUES (?,?,?,?,?,'pending',?,?)")
      .run(id, f.dueAt, f.note, f.goalId ?? null, f.beadId ?? null, f.by ?? "agent", now());
    return this.get(id)!;
  }
  get(id: string) {
    return this.db.query("SELECT * FROM followups WHERE id=?").get(id) as Followup | null;
  }
  pending(goalId?: string): Followup[] {
    return (goalId
      ? this.db.query("SELECT * FROM followups WHERE status='pending' AND goal_id=? ORDER BY due_at").all(goalId)
      : this.db.query("SELECT * FROM followups WHERE status='pending' ORDER BY due_at").all()) as Followup[];
  }
  recent(limit = 50): Followup[] {
    return this.db.query("SELECT * FROM followups ORDER BY created_at DESC LIMIT ?").all(limit) as Followup[];
  }
  due(at = Date.now()): Followup[] {
    return this.db.query("SELECT * FROM followups WHERE status='pending' AND due_at<=? ORDER BY due_at").all(at) as Followup[];
  }
  markFired(id: string) {
    this.db.query("UPDATE followups SET status='fired', fired_at=? WHERE id=?").run(now(), id);
  }
  /** jadikan jatuh tempo sekarang (tombol "Jalankan sekarang") */
  dueNow(id: string) {
    this.db.query("UPDATE followups SET due_at=? WHERE id=? AND status='pending'").run(Date.now(), id);
  }
  cancel(id: string) {
    this.db.query("UPDATE followups SET status='cancelled' WHERE id=? AND status='pending'").run(id);
  }
}

/** "15m", "2h", "1d", angka (menit), atau waktu ISO → epoch ms */
export function parseWhen(when: string | number): number {
  if (typeof when === "number") return Date.now() + when * 60_000;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(s|m|min|h|d)?\s*$/i.exec(when);
  if (m) {
    const mult = { s: 1e3, m: 6e4, min: 6e4, h: 36e5, d: 864e5 }[(m[2] ?? "m").toLowerCase() as "m"] ?? 6e4;
    return Date.now() + Number(m[1]) * mult;
  }
  const t = Date.parse(when);
  if (Number.isNaN(t)) throw new Error(`format waktu tidak dikenal: ${when}`);
  return t;
}
