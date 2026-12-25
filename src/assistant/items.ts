/**
 * Item asisten: reminder | todo | note — tabel `items` di DB asisten (bukan beads, supaya
 * kanban proyek tidak tercampur dan query "hari ini / minggu ini" mudah).
 *
 * Reminder:
 * - waktu disimpan epoch ms UTC + zona waktu user; berulang = RRULE (RFC 5545, lihat recur.ts),
 *   kemunculan berikutnya dihitung setelah satu terkirim. Jatuh tempo "disnap" ke kemunculan
 *   pertama aturan saat dibuat/diubah.
 * - alert = pengingat sebelum jatuh tempo (-P1D, -PT2H …) yang menempel di reminder yang sama;
 *   `alerts_sent` = berapa alert kemunculan ini yang sudah lewat/terkirim, `fire_at` = instan
 *   aksi berikutnya (alert berikutnya atau jatuh tempo). Scheduler cukup melihat `fire_at`.
 * - COUNT pada RRULE dihitung lewat `fired` (jumlah kemunculan yang sudah terkirim/dilewati).
 * - follow-up (nag): reminder utama yang terkirim tapi belum direspon (tombol / balasan apa pun di chat itu)
 *   dikirim ulang tiap `nag_every` menit sampai `nag_max` kali — tabel `nags`, satu baris per kemunculan.
 * - pengiriman andal: klaim dulu (pending → sending) supaya tidak dobel antar-proses;
 *   gagal kirim → kembali pending dengan backoff; klaim basi (proses mati di tengah kirim) dilepas.
 */
import type { DB } from "../db.ts";
import { now, shortId } from "../db.ts";
import { alertTimes, firstOccurrence, nextOccurrence, normalizeRepeat, parseAlerts, ruleOf } from "../recur.ts";
import { partialNote, rank } from "../search.ts";

export type ItemKind = "reminder" | "todo" | "note";
export type ItemStatus = "pending" | "sending" | "sent" | "done" | "cancelled";

/**
 * Lingkup daftar item:
 * - `{ chat }` = hanya milik chat tertentu (grup WA `wa:...@g.us` atau ruang pribadi user `usr:<id>`)
 * - `{ chats }` = beberapa chat tertentu sekaligus (mis. ruang pribadi user + grup yang diizinkan)
 * - `"private"` = milik pemilik utama (tanpa item grup & tanpa item user non-owner)
 * - `undefined` = semua (dashboard owner, pengiriman scheduler).
 */
export type ItemScope = { chat: string } | { chats: string[] } | "private" | undefined;
/** chat bersama (grup WhatsApp): itemnya terpisah dari milik pemilik */
export const isSharedChat = (chatId: string | null | undefined) => /^wa:[\d-]+@g\.us$/.test(chatId ?? "");
/** ruang pribadi user non-owner (`usr:<id>`): itemnya terpisah dari milik pemilik & user lain */
export const isUserSpaceChat = (chatId: string | null | undefined) => /^usr:[a-z0-9][a-z0-9_-]{1,31}$/.test(chatId ?? "");
function scopeSql(s: ItemScope): [string, string[]] {
  if (!s) return ["", []];
  if (s === "private") return [" AND (chat_id IS NULL OR (chat_id NOT LIKE 'wa:%@g.us' AND chat_id NOT LIKE 'usr:%'))", []];
  if ("chats" in s) {
    if (!s.chats.length) return [" AND 1=0", []];
    return [` AND chat_id IN (${s.chats.map(() => "?").join(",")})`, [...s.chats]];
  }
  return [" AND chat_id = ?", [s.chat]];
}
/** item boleh diakses dari lingkup ini? */
export function inScope(it: { chat_id: string | null }, s: ItemScope): boolean {
  if (!s) return true;
  if (s === "private") return !isSharedChat(it.chat_id) && !isUserSpaceChat(it.chat_id);
  if ("chats" in s) return it.chat_id != null && s.chats.includes(it.chat_id);
  return it.chat_id === s.chat;
}

/** ID gambar lampiran catatan */
export const noteImages = (it: { attachments?: string | null }): string[] => {
  try { const v = JSON.parse(it.attachments ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
};

export interface Item {
  id: string;
  kind: ItemKind;
  title: string;
  body: string | null;
  due_at: number | null;
  repeat: string | null;
  alerts: string | null;
  alerts_sent: number;
  fire_at: number | null;
  fired: number;
  tz: string | null;
  status: ItemStatus;
  progress: string | null;
  tags: string | null;
  chat_id: string | null;
  /** JSON array ID gambar (catatan) */
  attachments?: string | null;
  /** referensi sumber eksternal (mis. `wa:<gid>:<msg_id>`) untuk deduplikasi & tautan konteks */
  source_ref?: string | null;
  /** metadata sumber (JSON ringan: `{ gid, group, msg_id, sender, pic, quote, at }`) */
  meta?: string | null;
  attempts: number;
  retry_at: number;
  claimed_at: number;
  /** follow-up kalau tidak direspon: interval menit & jumlah maksimum (null = default config, 0 = mati) */
  nag_every?: number | null;
  nag_max?: number | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

const STALE_CLAIM_MS = 120_000;
/** angka follow-up dari LLM/config: null = default, selain itu bilangan bulat ≥ 0 */
const nagNum = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));

export interface PreviewEvent { at: number; kind: "alert" | "due" }
type Sched = Pick<Item, "due_at" | "repeat" | "alerts" | "alerts_sent" | "tz" | "fired">;

/** berapa alert untuk jatuh tempo `due` yang waktunya sudah lewat pada `at` */
const passedAlerts = (due: number, alerts: string | null, tz: string, at: number) => alertTimes(due, alerts, tz).filter((t) => t <= at).length;

/** instan aksi berikutnya: alert yang belum lewat, atau jatuh tempo itu sendiri */
export function fireAt(it: Pick<Item, "due_at" | "alerts" | "alerts_sent" | "tz">): number | null {
  if (it.due_at == null) return null;
  const times = alertTimes(it.due_at, it.alerts, it.tz ?? "UTC");
  return it.alerts_sent < times.length ? times[it.alerts_sent] : it.due_at;
}

/**
 * Hitung jadwal reminder: normalisasi repeat & alerts, snap jatuh tempo ke aturan, tandai alert yang
 * sudah lewat. Dipakai addReminder, update, dan dry run (tanpa menyimpan).
 */
export function planReminder(r: { dueAt: number; tz: string; repeat?: string | null; alerts?: string | null; snap?: boolean }, at = Date.now()) {
  const repeat = r.repeat ? normalizeRepeat(r.repeat) : null;
  const alerts = parseAlerts(r.alerts).canon;
  let due = r.dueAt;
  if (repeat && r.snap !== false) {
    const first = firstOccurrence(repeat, r.tz, r.dueAt);
    if (first == null) throw new Error(`aturan "${repeat}" tidak menghasilkan kemunculan setelah waktu itu (tanggal mustahil atau UNTIL sudah lewat)`);
    due = first;
  }
  const alerts_sent = passedAlerts(due, alerts, r.tz, at);
  return { due_at: due, repeat, alerts, alerts_sent, fire_at: fireAt({ due_at: due, alerts, alerts_sent, tz: r.tz }) };
}

/** kemunculan setelah `it.due_at` dengan memperhitungkan COUNT (null = aturan habis) */
function following(it: Sched, after: number): number | null {
  if (!it.repeat || it.due_at == null) return null;
  const rule = ruleOf(it.repeat);
  if (rule.count && it.fired + 1 >= rule.count) return null;
  return nextOccurrence(rule, it.tz ?? "UTC", it.due_at, Math.max(after, it.due_at));
}

/** N kejadian berikutnya (alert & jatuh tempo) dari keadaan sekarang — untuk konfirmasi ke user */
export function previewEvents(it: Sched, n = 6): PreviewEvent[] {
  const out: PreviewEvent[] = [];
  const tz = it.tz ?? "UTC";
  let cur: Sched = { ...it };
  for (let guard = 0; cur.due_at != null && out.length < n && guard < 50; guard++) {
    for (const t of alertTimes(cur.due_at, cur.alerts, tz).slice(cur.alerts_sent)) out.push({ at: t, kind: "alert" });
    out.push({ at: cur.due_at, kind: "due" });
    const next = following(cur, cur.due_at);
    cur = { ...cur, due_at: next, alerts_sent: 0, fired: cur.fired + 1 };
  }
  return out.slice(0, n);
}

/** catatan kejadian di luar chat (reminder terkirim, tombol, kabar delegasi, dashboard) untuk giliran berikutnya */
const NOTES_SQL = `CREATE TABLE IF NOT EXISTS chat_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  text TEXT NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS chat_notes_open ON chat_notes(chat_id, consumed_at);
CREATE TABLE IF NOT EXISTS nags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  title TEXT NOT NULL,
  due_at INTEGER,
  sent_at INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  every_min INTEGER NOT NULL,
  max INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',   -- open | acked | expired
  closed_at INTEGER
);
CREATE INDEX IF NOT EXISTS nags_open ON nags(status, next_at);`;

export interface Nag {
  id: number; item_id: string; chat_id: string; title: string; due_at: number | null; sent_at: number; next_at: number;
  every_min: number; max: number; count: number; status: "open" | "acked" | "expired"; closed_at: number | null;
}
const NOTE_TTL_MS = 24 * 3600e3;
const NOTE_MAX = 12;

export class Items {
  constructor(private db: DB) {
    db.exec(NOTES_SQL);
  }

  // ---------- catatan kejadian di luar chat ----------

  /**
   * Model hanya melihat isi percakapan. Kejadian yang terjadi di luar giliran chat (reminder terkirim,
   * tombol ditekan, kabar delegasi, ubahan dari dashboard) dicatat di sini lalu disisipkan ke pesan user
   * berikutnya. Tanpa ini model mengira reminder yang sudah terkirim masih "perlu dicek".
   */
  note(chatId: string | null | undefined, text: string, at = Date.now()) {
    if (!chatId || !text.trim()) return;
    this.db.query("INSERT INTO chat_notes (chat_id, at, text) VALUES (?,?,?)").run(chatId, at, text.trim().slice(0, 300));
  }

  /** ambil & tandai catatan yang belum dibaca untuk chat ini (maks 24 jam terakhir, maks 12 terbaru) */
  drainNotes(chatId: string, at = Date.now()): { at: number; text: string }[] {
    const rows = this.db
      .query("SELECT id, at, text FROM chat_notes WHERE chat_id=? AND consumed_at IS NULL ORDER BY at, id")
      .all(chatId) as { id: number; at: number; text: string }[];
    if (!rows.length) return [];
    this.db.query("UPDATE chat_notes SET consumed_at=? WHERE chat_id=? AND consumed_at IS NULL").run(at, chatId);
    this.db.query("DELETE FROM chat_notes WHERE consumed_at IS NOT NULL AND consumed_at < ?").run(at - 7 * 24 * 3600e3);
    return rows.filter((r) => r.at >= at - NOTE_TTL_MS).slice(-NOTE_MAX);
  }

  get(id: string) {
    return this.db.query("SELECT * FROM items WHERE id=?").get(id) as Item | null;
  }
  findBySourceRef(sourceRef: string): Item | null {
    if (!sourceRef) return null;
    return this.db.query("SELECT * FROM items WHERE source_ref=? AND status<>'cancelled' ORDER BY created_at DESC LIMIT 1").get(sourceRef) as Item | null;
  }
  must(id: string, kind?: ItemKind) {
    const it = this.get(id);
    if (!it || (kind && it.kind !== kind)) throw new Error(`${kind ?? "item"} ${id} tidak ditemukan`);
    return it;
  }

  addReminder(r: { title: string; dueAt: number; tz: string; repeat?: string | null; alerts?: string | null; chatId?: string | null; body?: string; nagEvery?: number | null; nagMax?: number | null; sourceRef?: string | null; meta?: Record<string, unknown> | null }, at = Date.now()) {
    const p = planReminder(r, at);
    const id = shortId("r");
    const meta = r.meta ? JSON.stringify(r.meta) : null;
    this.db
      .query("INSERT INTO items (id,kind,title,body,due_at,repeat,alerts,alerts_sent,fire_at,tz,status,chat_id,nag_every,nag_max,source_ref,meta,created_at,updated_at) VALUES (?,'reminder',?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,?,?)")
      .run(id, r.title, r.body ?? null, p.due_at, p.repeat, p.alerts, p.alerts_sent, p.fire_at, r.tz, r.chatId ?? null, nagNum(r.nagEvery), nagNum(r.nagMax), r.sourceRef ?? null, meta, now(), now());
    return this.get(id)!;
  }

  addTodo(t: { title: string; body?: string; tags?: string; chatId?: string | null; sourceRef?: string | null; meta?: Record<string, unknown> | null }) {
    const id = shortId("t");
    const meta = t.meta ? JSON.stringify(t.meta) : null;
    this.db
      .query("INSERT INTO items (id,kind,title,body,tags,status,chat_id,source_ref,meta,created_at,updated_at) VALUES (?,'todo',?,?,?,'pending',?,?,?,?,?)")
      .run(id, t.title, t.body ?? null, t.tags ?? null, t.chatId ?? null, t.sourceRef ?? null, meta, now(), now());
    return this.get(id)!;
  }

  addNote(n: { title: string; body?: string; tags?: string; chatId?: string | null; images?: string[] }) {
    const title = n.title.trim();
    if (!title) throw new Error("judul catatan wajib");
    const id = shortId("n");
    this.db
      .query("INSERT INTO items (id,kind,title,body,tags,status,chat_id,attachments,created_at,updated_at) VALUES (?,'note',?,?,?,'done',?,?,?,?)")
      .run(id, title, n.body ?? null, n.tags ?? null, n.chatId ?? null, n.images?.length ? JSON.stringify(n.images) : null, now(), now());
    return this.get(id)!;
  }

  getNote(id: string): Item {
    const note = this.must(id, "note");
    if (note.status === "cancelled") throw new Error(`catatan ${id} tidak ditemukan`);
    return note;
  }

  updateNote(id: string, patch: { title?: string; body?: string; tags?: string; images?: string[] }): Item {
    const title = patch.title?.trim();
    if (title === "") throw new Error("judul catatan wajib");
    if (title === undefined && patch.body === undefined && patch.tags === undefined && patch.images === undefined) {
      throw new Error("isi judul, badan, tag, atau gambar yang mau diubah");
    }
    const att = patch.images === undefined ? null : JSON.stringify(patch.images);
    const note = this.db.query(
      "UPDATE items SET title=COALESCE(?,title), body=COALESCE(?,body), tags=COALESCE(?,tags), attachments=COALESCE(?,attachments), updated_at=? WHERE id=? AND kind='note' AND status<>'cancelled' RETURNING *",
    ).get(title ?? null, patch.body ?? null, patch.tags ?? null, att, now(), id) as Item | null;
    if (!note) throw new Error(`catatan ${id} tidak ditemukan`);
    return note;
  }

  deleteNote(id: string): Item {
    const note = this.db.query(
      "UPDATE items SET status='cancelled', updated_at=? WHERE id=? AND kind='note' AND status<>'cancelled' RETURNING *",
    ).get(now(), id) as Item | null;
    if (!note) throw new Error(`catatan ${id} tidak ditemukan`);
    return note;
  }

  update(id: string, f: { status?: ItemStatus; progress?: string; title?: string; due_at?: number; body?: string; repeat?: string | null; alerts?: string | null; tags?: string; nag_every?: number | null; nag_max?: number | null }, at = Date.now()) {
    const it = this.must(id);
    // selesai / batal / dijadwal ulang = sudah direspon → follow-up kemunculan lama berhenti
    if (f.status !== undefined || f.due_at !== undefined) this.ackNags({ itemId: id }, at);
    if (f.nag_every !== undefined || f.nag_max !== undefined)
      this.db.query("UPDATE items SET nag_every=?, nag_max=? WHERE id=?").run(
        f.nag_every !== undefined ? nagNum(f.nag_every) : it.nag_every ?? null, f.nag_max !== undefined ? nagNum(f.nag_max) : it.nag_max ?? null, id);
    // jadwal reminder dihitung (dan divalidasi) dulu supaya input salah tidak menyimpan setengah
    let plan: ReturnType<typeof planReminder> | null = null;
    const touchesSchedule = f.due_at !== undefined || f.repeat !== undefined || f.alerts !== undefined || f.status === "pending";
    // batal/selesai/ubah judul tidak menghitung ulang jadwal (reminder lama yang aneh tetap bisa dibatalkan)
    if (it.kind === "reminder" && it.due_at != null && touchesSchedule) {
      const timing = f.due_at !== undefined || f.repeat !== undefined;
      plan = planReminder(
        {
          dueAt: f.due_at ?? it.due_at,
          tz: it.tz ?? "UTC",
          repeat: f.repeat !== undefined ? f.repeat : it.repeat,
          alerts: f.alerts !== undefined ? f.alerts : it.alerts,
          snap: timing, // ubah judul saja tidak menggeser jadwal
        },
        at,
      );
    }
    this.db
      .query("UPDATE items SET status=COALESCE(?,status), progress=COALESCE(?,progress), title=COALESCE(?,title), due_at=COALESCE(?,due_at), body=COALESCE(?,body), tags=COALESCE(?,tags), retry_at=0, attempts=0, updated_at=? WHERE id=?")
      .run(f.status ?? null, f.progress ?? null, f.title ?? null, f.due_at ?? null, f.body ?? null, f.tags ?? null, now(), it.id);
    // repeat boleh dikosongkan (null = sekali jalan), jadi tidak lewat COALESCE
    if (plan) {
      // alert yang sudah terkirim untuk kemunculan ini tidak diulang; yang belum lewat dijadwalkan
      const keepSent = f.due_at === undefined && f.repeat === undefined && f.alerts === undefined;
      const sent = keepSent ? Math.max(plan.alerts_sent, it.alerts_sent) : plan.alerts_sent;
      this.db
        .query("UPDATE items SET due_at=?, repeat=?, alerts=?, alerts_sent=?, fire_at=? WHERE id=?")
        .run(plan.due_at, plan.repeat, plan.alerts, sent, fireAt({ due_at: plan.due_at, alerts: plan.alerts, alerts_sent: sent, tz: it.tz }), it.id);
    }
    return this.get(id)!;
  }

  /** tunda reminder: jatuh tempo lagi `minutes` menit dari sekarang (juga untuk yang sudah terkirim) */
  snooze(id: string, minutes: number, at = Date.now(), opts: { copy?: boolean } = {}) {
    const it = this.must(id, "reminder");
    this.ackNags({ itemId: id }, at);
    if (it.status === "cancelled" || it.status === "done") throw new Error(`reminder ${id} sudah ${it.status}`);
    // berulang / dari alert: snooze membuat salinan sekali-jalan, jadwal aslinya tetap
    if (it.repeat || opts.copy) return this.addReminder({ title: it.title, body: it.body ?? undefined, dueAt: at + minutes * 60_000, tz: it.tz ?? "UTC", chatId: it.chat_id }, at);
    const due = at + minutes * 60_000;
    const sent = passedAlerts(due, it.alerts, it.tz ?? "UTC", at);
    this.db
      .query("UPDATE items SET status='pending', due_at=?, alerts_sent=?, fire_at=?, retry_at=0, attempts=0, updated_at=? WHERE id=?")
      .run(due, sent, fireAt({ due_at: due, alerts: it.alerts, alerts_sent: sent, tz: it.tz }), now(), id);
    return this.get(id)!;
  }

  /**
   * Lewati kemunculan `dueAt` (mis. tombol "udah beres" di alert): berulang → maju ke kemunculan
   * berikutnya, sekali-jalan → done. Null kalau kemunculan itu sudah tidak aktif (tombol basi).
   */
  skip(id: string, dueAt: number, at = Date.now()): Item | null {
    const it = this.must(id, "reminder");
    this.ackNags({ itemId: id }, at);
    if (it.due_at !== dueAt || (it.status !== "pending" && it.status !== "sending")) return null;
    if (!it.repeat) return this.update(id, { status: "done" }, at);
    this.advance(it, at);
    return this.get(id)!;
  }

  reminders(opts: { from?: number; to?: number; includeDone?: boolean; scope?: ItemScope } = {}): Item[] {
    const [sw, sp] = scopeSql(opts.scope);
    const rows = this.db
      .query(`SELECT * FROM items WHERE kind='reminder' ${opts.includeDone ? "" : "AND status IN ('pending','sending')"} AND due_at >= ? AND due_at <= ?${sw} ORDER BY due_at`)
      .all(opts.from ?? 0, opts.to ?? 8.64e15, ...sp) as Item[];
    return rows;
  }

  todos(status: "open" | "all" = "open", scope?: ItemScope): Item[] {
    const [sw, sp] = scopeSql(scope);
    return this.db
      .query(`SELECT * FROM items WHERE kind='todo' ${status === "open" ? "AND status='pending'" : ""}${sw} ORDER BY created_at`)
      .all(...sp) as Item[];
  }

  searchNotes(q: string, limit = 10, scope?: ItemScope): (Item & { cocok?: string })[] {
    const [sw, sp] = scopeSql(scope);
    const query = q.trim();
    if (!query) return [];
    const terms = [...new Set(query.split(/\s+/))];
    if (terms.length > 20) throw new Error("pencarian catatan maksimal 20 kata");
    const patterns = terms.map((term) => `%${term.replace(/[\\%_]/g, "\\$&")}%`);
    const text = "(title || ' ' || coalesce(body,'') || ' ' || coalesce(tags,''))";
    const matches = terms.map(() => `${text} LIKE ? ESCAPE '\\'`).join(" AND ");
    const found = this.db.query(
      `SELECT * FROM items WHERE kind='note' AND status<>'cancelled'
       AND ${matches}${sw}
       ORDER BY (title = ? COLLATE NOCASE) DESC, updated_at DESC, rowid DESC LIMIT ?`,
    ).all(...patterns, ...sp, query, limit) as Item[];
    if (found.length || terms.length < 2) return found;
    // tidak ada yang memuat semua kata → yang paling mendekati
    const recent = this.db.query(`SELECT * FROM items WHERE kind='note' AND status<>'cancelled'${sw} ORDER BY updated_at DESC, rowid DESC LIMIT 1000`).all(...sp) as Item[];
    return rank(query, recent.map((n) => ({ item: n, text: `${n.title} ${n.body ?? ""} ${n.tags ?? ""}` })), limit).map((r) => ({ ...r.item, ...partialNote(r) }));
  }

  // ---------- pengiriman reminder ----------

  /** klaim basi (proses mati saat mengirim) → pending lagi */
  releaseStale(at = Date.now()) {
    return this.db.query("UPDATE items SET status='pending' WHERE kind='reminder' AND status='sending' AND claimed_at < ?").run(at - STALE_CLAIM_MS).changes;
  }

  due(at = Date.now()): Item[] {
    return this.db.query("SELECT * FROM items WHERE kind='reminder' AND status='pending' AND fire_at <= ? AND retry_at <= ? ORDER BY fire_at").all(at, at) as Item[];
  }

  /** klaim atomik: true hanya untuk satu proses */
  claim(id: string, at = Date.now()) {
    return this.db.query("UPDATE items SET status='sending', claimed_at=? WHERE id=? AND status='pending'").run(at, id).changes === 1;
  }

  /**
   * Yang harus dikirim untuk item jatuh tempo: alert (indeks alert terakhir yang sudah lewat — alert
   * lebih awal yang terlewat saat mesin mati tidak dikirim satu-satu) atau reminder utama. Kalau jatuh
   * tempo sendiri sudah lewat, alert dilewati.
   */
  pendingAction(it: Item, at = Date.now()): { kind: "alert"; index: number; time: number } | { kind: "due" } {
    const times = alertTimes(it.due_at!, it.alerts, it.tz ?? "UTC");
    if (it.alerts_sent < times.length && it.due_at! > at) {
      let i = it.alerts_sent;
      while (i + 1 < times.length && times[i + 1] <= at) i++;
      if (times[i] <= at) return { kind: "alert", index: i, time: times[i] };
    }
    return { kind: "due" };
  }

  /** alert ke-`index` terkirim → pending lagi menunggu alert berikutnya / jatuh tempo */
  markAlertSent(it: Item, index: number) {
    const sent = index + 1;
    this.db
      .query("UPDATE items SET status='pending', alerts_sent=?, fire_at=?, attempts=0, retry_at=0, updated_at=? WHERE id=?")
      .run(sent, fireAt({ ...it, alerts_sent: sent }), now(), it.id);
  }

  /** maju ke kemunculan berikutnya (atau selesai kalau aturan habis); mengembalikan jatuh tempo baru */
  private advance(it: Item, at: number, sentAt?: string): number | null {
    const next = following(it, at);
    if (next == null) {
      this.db.query("UPDATE items SET status='sent', fired=fired+1, sent_at=COALESCE(?,sent_at), updated_at=? WHERE id=?").run(sentAt ?? null, now(), it.id);
      return null;
    }
    const sent = passedAlerts(next, it.alerts, it.tz ?? "UTC", at);
    this.db
      .query("UPDATE items SET status='pending', due_at=?, alerts_sent=?, fire_at=?, fired=fired+1, sent_at=COALESCE(?,sent_at), attempts=0, retry_at=0, updated_at=? WHERE id=?")
      .run(next, sent, fireAt({ due_at: next, alerts: it.alerts, alerts_sent: sent, tz: it.tz }), sentAt ?? null, now(), it.id);
    return next;
  }

  /** terkirim: sekali-jalan → sent; berulang → jadwal berikutnya (null kalau aturan habis) */
  markSent(it: Item, at = Date.now()) {
    if (it.repeat) return this.advance(it, at, now());
    this.db.query("UPDATE items SET status='sent', fired=fired+1, sent_at=?, updated_at=? WHERE id=?").run(now(), now(), it.id);
    return null;
  }

  // ---------- follow-up reminder yang belum direspon ----------

  /** mulai follow-up untuk kemunculan yang baru terkirim (menggantikan follow-up lama item ini) */
  startNag(it: Item, chatId: string, at: number, everyMin: number, max: number): Nag | null {
    this.db.query("UPDATE nags SET status='expired', closed_at=? WHERE item_id=? AND status='open'").run(at, it.id);
    if (!(everyMin > 0) || !(max > 0)) return null;
    const r = this.db
      .query("INSERT INTO nags (item_id, chat_id, title, due_at, sent_at, next_at, every_min, max) VALUES (?,?,?,?,?,?,?,?)")
      .run(it.id, chatId, it.title, it.due_at, at, at + everyMin * 60_000, Math.round(everyMin), Math.round(max));
    return this.db.query("SELECT * FROM nags WHERE id=?").get(Number(r.lastInsertRowid)) as Nag;
  }

  dueNags(at = Date.now()): Nag[] {
    return this.db.query("SELECT * FROM nags WHERE status='open' AND next_at <= ? ORDER BY next_at").all(at) as Nag[];
  }

  openNags(chatId?: string): Nag[] {
    return (chatId
      ? this.db.query("SELECT * FROM nags WHERE status='open' AND chat_id=? ORDER BY sent_at").all(chatId)
      : this.db.query("SELECT * FROM nags WHERE status='open' ORDER BY sent_at").all()) as Nag[];
  }

  /** satu follow-up terkirim; yang terakhir menutup barisnya. Klaim atomik lewat count supaya tidak dobel. */
  markNagSent(n: Nag, at = Date.now()): boolean {
    const count = n.count + 1;
    const done = count >= n.max;
    return this.db
      .query(`UPDATE nags SET count=?, next_at=?, status=?, closed_at=? WHERE id=? AND count=? AND status='open'`)
      .run(count, at + n.every_min * 60_000, done ? "expired" : "open", done ? at : null, n.id, n.count).changes === 1;
  }

  /** user merespon (tombol item itu, atau pesan apa pun di chat itu) → follow-up berhenti. Mengembalikan yang ditutup. */
  ackNags(by: { chatId?: string; itemId?: string }, at = Date.now()): Nag[] {
    const where = by.itemId ? "item_id=?" : "chat_id=?";
    const key = by.itemId ?? by.chatId;
    if (!key) return [];
    const open = this.db.query(`SELECT * FROM nags WHERE status='open' AND ${where}`).all(key) as Nag[];
    if (open.length) this.db.query(`UPDATE nags SET status='acked', closed_at=? WHERE status='open' AND ${where}`).run(at, key);
    return open;
  }

  /** gagal kirim → pending lagi dengan backoff (30 dtk, 1 mnt, 2 mnt … maks 30 mnt) */
  markFailed(it: Item, at = Date.now()) {
    const attempts = it.attempts + 1;
    const wait = Math.min(30_000 * 2 ** (attempts - 1), 30 * 60_000);
    this.db.query("UPDATE items SET status='pending', attempts=?, retry_at=?, updated_at=? WHERE id=?").run(attempts, at + wait, now(), it.id);
    return at + wait;
  }
}
