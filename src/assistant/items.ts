/**
 * Item asisten: reminder | todo | note — tabel `items` di DB asisten (bukan beads, supaya
 * kanban proyek tidak tercampur dan query "hari ini / minggu ini" mudah).
 *
 * Reminder:
 * - waktu disimpan epoch ms UTC + zona waktu user; berulang = aturan (daily | weekdays |
 *   weekly:mon,thu | monthly:15), kemunculan berikutnya dihitung setelah satu terkirim.
 * - pengiriman andal: klaim dulu (pending → sending) supaya tidak dobel antar-proses;
 *   gagal kirim → kembali pending dengan backoff; klaim basi (proses mati di tengah kirim) dilepas.
 */
import type { DB } from "../db.ts";
import { now, shortId } from "../db.ts";
import { nextOccurrence, parseRepeat } from "../time.ts";

export type ItemKind = "reminder" | "todo" | "note";
export type ItemStatus = "pending" | "sending" | "sent" | "done" | "cancelled";

export interface Item {
  id: string;
  kind: ItemKind;
  title: string;
  body: string | null;
  due_at: number | null;
  repeat: string | null;
  tz: string | null;
  status: ItemStatus;
  progress: string | null;
  tags: string | null;
  chat_id: string | null;
  attempts: number;
  retry_at: number;
  claimed_at: number;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

const STALE_CLAIM_MS = 120_000;

export class Items {
  constructor(private db: DB) {}

  get(id: string) {
    return this.db.query("SELECT * FROM items WHERE id=?").get(id) as Item | null;
  }
  must(id: string, kind?: ItemKind) {
    const it = this.get(id);
    if (!it || (kind && it.kind !== kind)) throw new Error(`${kind ?? "item"} ${id} tidak ditemukan`);
    return it;
  }

  addReminder(r: { title: string; dueAt: number; tz: string; repeat?: string | null; chatId?: string | null; body?: string }) {
    if (r.repeat) parseRepeat(r.repeat);
    const id = shortId("r");
    this.db
      .query("INSERT INTO items (id,kind,title,body,due_at,repeat,tz,status,chat_id,created_at,updated_at) VALUES (?,'reminder',?,?,?,?,?,'pending',?,?,?)")
      .run(id, r.title, r.body ?? null, r.dueAt, r.repeat || null, r.tz, r.chatId ?? null, now(), now());
    return this.get(id)!;
  }

  addTodo(t: { title: string; body?: string; tags?: string; chatId?: string | null }) {
    const id = shortId("t");
    this.db
      .query("INSERT INTO items (id,kind,title,body,tags,status,chat_id,created_at,updated_at) VALUES (?,'todo',?,?,?,'pending',?,?,?)")
      .run(id, t.title, t.body ?? null, t.tags ?? null, t.chatId ?? null, now(), now());
    return this.get(id)!;
  }

  addNote(n: { title: string; body?: string; tags?: string; chatId?: string | null }) {
    const id = shortId("n");
    this.db
      .query("INSERT INTO items (id,kind,title,body,tags,status,chat_id,created_at,updated_at) VALUES (?,'note',?,?,?,'done',?,?,?)")
      .run(id, n.title, n.body ?? null, n.tags ?? null, n.chatId ?? null, now(), now());
    return this.get(id)!;
  }

  update(id: string, f: { status?: ItemStatus; progress?: string; title?: string; due_at?: number; body?: string; repeat?: string | null; tags?: string }) {
    const it = this.must(id);
    if (f.repeat) parseRepeat(f.repeat);
    this.db
      .query("UPDATE items SET status=COALESCE(?,status), progress=COALESCE(?,progress), title=COALESCE(?,title), due_at=COALESCE(?,due_at), body=COALESCE(?,body), tags=COALESCE(?,tags), retry_at=0, attempts=0, updated_at=? WHERE id=?")
      .run(f.status ?? null, f.progress ?? null, f.title ?? null, f.due_at ?? null, f.body ?? null, f.tags ?? null, now(), it.id);
    // repeat boleh dikosongkan (null = sekali jalan), jadi tidak lewat COALESCE
    if (f.repeat !== undefined) this.db.query("UPDATE items SET repeat=? WHERE id=?").run(f.repeat || null, it.id);
    return this.get(id)!;
  }

  /** tunda reminder: jatuh tempo lagi `minutes` menit dari sekarang (juga untuk yang sudah terkirim) */
  snooze(id: string, minutes: number, at = Date.now()) {
    const it = this.must(id, "reminder");
    if (it.status === "cancelled" || it.status === "done") throw new Error(`reminder ${id} sudah ${it.status}`);
    // reminder berulang: snooze membuat salinan sekali-jalan, aturan aslinya tetap
    if (it.repeat) return this.addReminder({ title: it.title, body: it.body ?? undefined, dueAt: at + minutes * 60_000, tz: it.tz ?? "UTC", chatId: it.chat_id });
    this.db.query("UPDATE items SET status='pending', due_at=?, retry_at=0, attempts=0, updated_at=? WHERE id=?").run(at + minutes * 60_000, now(), id);
    return this.get(id)!;
  }

  reminders(opts: { from?: number; to?: number; includeDone?: boolean } = {}): Item[] {
    const rows = this.db
      .query(`SELECT * FROM items WHERE kind='reminder' ${opts.includeDone ? "" : "AND status IN ('pending','sending')"} AND due_at >= ? AND due_at <= ? ORDER BY due_at`)
      .all(opts.from ?? 0, opts.to ?? 8.64e15) as Item[];
    return rows;
  }

  todos(status: "open" | "all" = "open"): Item[] {
    return this.db
      .query(`SELECT * FROM items WHERE kind='todo' ${status === "open" ? "AND status='pending'" : ""} ORDER BY created_at`)
      .all() as Item[];
  }

  searchNotes(q: string, limit = 10): Item[] {
    const like = `%${q.replace(/[%_]/g, (c) => "\\" + c)}%`;
    return this.db
      .query("SELECT * FROM items WHERE kind IN ('note','todo') AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\') ORDER BY created_at DESC LIMIT ?")
      .all(like, like, like, limit) as Item[];
  }

  // ---------- pengiriman reminder ----------

  /** klaim basi (proses mati saat mengirim) → pending lagi */
  releaseStale(at = Date.now()) {
    return this.db.query("UPDATE items SET status='pending' WHERE kind='reminder' AND status='sending' AND claimed_at < ?").run(at - STALE_CLAIM_MS).changes;
  }

  due(at = Date.now()): Item[] {
    return this.db.query("SELECT * FROM items WHERE kind='reminder' AND status='pending' AND due_at <= ? AND retry_at <= ? ORDER BY due_at").all(at, at) as Item[];
  }

  /** klaim atomik: true hanya untuk satu proses */
  claim(id: string, at = Date.now()) {
    return this.db.query("UPDATE items SET status='sending', claimed_at=? WHERE id=? AND status='pending'").run(at, id).changes === 1;
  }

  /** terkirim: sekali-jalan → sent; berulang → jadwal berikutnya */
  markSent(it: Item, at = Date.now()) {
    if (it.repeat) {
      const next = nextOccurrence(it.repeat, it.tz ?? "UTC", it.due_at!, Math.max(at, it.due_at!));
      this.db.query("UPDATE items SET status='pending', due_at=?, sent_at=?, attempts=0, retry_at=0, updated_at=? WHERE id=?").run(next, now(), now(), it.id);
      return next;
    }
    this.db.query("UPDATE items SET status='sent', sent_at=?, updated_at=? WHERE id=?").run(now(), now(), it.id);
    return null;
  }

  /** gagal kirim → pending lagi dengan backoff (30 dtk, 1 mnt, 2 mnt … maks 30 mnt) */
  markFailed(it: Item, at = Date.now()) {
    const attempts = it.attempts + 1;
    const wait = Math.min(30_000 * 2 ** (attempts - 1), 30 * 60_000);
    this.db.query("UPDATE items SET status='pending', attempts=?, retry_at=?, updated_at=? WHERE id=?").run(attempts, at + wait, now(), it.id);
    return at + wait;
  }
}
