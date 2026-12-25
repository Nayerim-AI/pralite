import { Database } from "bun:sqlite";
import { join } from "node:path";
import { normalizeRepeat } from "./recur.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  criteria TEXT NOT NULL DEFAULT '',
  check_cmd TEXT,
  status TEXT NOT NULL,            -- active | waiting | paused | done | failed | budget_exhausted | needs_review | cancelled
  epic_id TEXT,
  budget_tokens INTEGER NOT NULL,
  used_tokens INTEGER NOT NULL DEFAULT 0,
  evaluations INTEGER NOT NULL DEFAULT 0,
  owner TEXT,                      -- proses yang sedang memegang goal (lease)
  lease_until INTEGER NOT NULL DEFAULT 0,
  result TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  goal_id TEXT,
  bead_id TEXT,
  kind TEXT NOT NULL,              -- plan | work | review | followup | heartbeat | chat
  status TEXT NOT NULL,            -- running | done | failed | stalled | interrupted | aborted
  provider TEXT,
  model TEXT,
  attempt INTEGER NOT NULL DEFAULT 1,
  step INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  checkpoint TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  heartbeat_at INTEGER NOT NULL,      -- proses masih hidup
  progress_at INTEGER NOT NULL DEFAULT 0, -- langkah terakhir (deteksi macet)
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS runs_goal ON runs(goal_id, bead_id);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  role TEXT NOT NULL,
  body TEXT NOT NULL,              -- JSON Msg
  compacted INTEGER NOT NULL DEFAULT 0,
  summary_of TEXT,                 -- lineage: "firstId-lastId" untuk pesan ringkasan
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_run ON messages(run_id, id);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,
  goal_id TEXT,
  run_id TEXT,
  bead_id TEXT,
  data TEXT
);
CREATE TABLE IF NOT EXISTS followups (
  id TEXT PRIMARY KEY,
  due_at INTEGER NOT NULL,
  note TEXT NOT NULL,
  goal_id TEXT,
  bead_id TEXT,
  status TEXT NOT NULL,            -- pending | fired | cancelled
  created_by TEXT NOT NULL,        -- agent | user
  created_at TEXT NOT NULL,
  fired_at TEXT
);
-- asisten: reminder | todo | note (tabel sendiri, bukan beads)
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,              -- reminder | todo | note
  title TEXT NOT NULL,
  body TEXT,
  due_at INTEGER,                  -- epoch ms UTC (reminder)
  repeat TEXT,                     -- RRULE (RFC 5545), mis. FREQ=MONTHLY;BYMONTHDAY=-1
  alerts TEXT,                     -- offset sebelum jatuh tempo, mis. -P1D,-PT2H
  alerts_sent INTEGER NOT NULL DEFAULT 0, -- alert kemunculan ini yang sudah lewat/terkirim
  fire_at INTEGER,                 -- instan aksi berikutnya (alert atau jatuh tempo)
  fired INTEGER NOT NULL DEFAULT 0,       -- kemunculan yang sudah terkirim (untuk COUNT)
  tz TEXT,
  status TEXT NOT NULL,            -- pending | sending | sent | done | cancelled
  progress TEXT,
  tags TEXT,
  chat_id TEXT,
  attachments TEXT,                -- JSON array ID gambar (catatan)
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  claimed_at INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS items_due ON items(kind, status, due_at);
CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  closed_at INTEGER,
  close_reason TEXT,
  system TEXT,                     -- system prompt dibekukan per sesi (cache tetap kena)
  summary TEXT
);
CREATE INDEX IF NOT EXISTS chat_sessions_chat ON chat_sessions(chat_id, closed_at);
CREATE TABLE IF NOT EXISTS delegations (
  id TEXT PRIMARY KEY,
  workspace TEXT NOT NULL,         -- nama di workspaces.json
  path TEXT NOT NULL,
  title TEXT NOT NULL,
  criteria TEXT,
  check_cmd TEXT,
  profile TEXT NOT NULL,
  status TEXT NOT NULL,            -- pending_confirm | created | rejected | finished
  goal_id TEXT,
  chat_id TEXT,
  last_event_id INTEGER NOT NULL DEFAULT 0,
  last_status TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
-- obrolan grup WhatsApp yang dicatat untuk rangkuman (lihat assistant/group-log.ts; dihapus otomatis setelah N hari)
CREATE TABLE IF NOT EXISTS group_log (
  gid TEXT NOT NULL,
  msg_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  user TEXT NOT NULL,
  alt TEXT,
  name TEXT,
  text TEXT NOT NULL,
  to_ids TEXT,
  PRIMARY KEY (gid, msg_id)
);
CREATE INDEX IF NOT EXISTS group_log_at ON group_log(gid, at);
-- rangkuman harian per grup (dibuat otomatis tiap hari; dipakai untuk rentang panjang & tanya-jawab; disimpan lebih lama dari catatan mentah)
CREATE TABLE IF NOT EXISTS group_day (
  gid TEXT NOT NULL,
  day TEXT NOT NULL,
  at INTEGER NOT NULL,
  n INTEGER NOT NULL,
  summary TEXT NOT NULL,
  PRIMARY KEY (gid, day)
);
-- satu baris per panggilan LLM (riwayat pemakaian akurat per waktu, termasuk ringkasan/kompaksi)
CREATE TABLE IF NOT EXISTS llm_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  run_id TEXT,
  goal_id TEXT,
  kind TEXT,                       -- jenis run: plan | work | review | chat | ...
  purpose TEXT NOT NULL,           -- main | compact | session_summary | delegation_report | legacy
  provider TEXT,
  model TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  tokens_cache_read INTEGER NOT NULL DEFAULT 0,
  tokens_cache_write INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER
);
CREATE INDEX IF NOT EXISTS llm_calls_ts ON llm_calls(ts);
CREATE INDEX IF NOT EXISTS llm_calls_run ON llm_calls(run_id);
-- pesan dari dashboard ke asisten (diambil proses asisten): ask = jadi pesan user ke asisten, send = dikirim bot apa adanya
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  mode TEXT NOT NULL,              -- ask | send
  text TEXT NOT NULL,
  status TEXT NOT NULL,            -- pending | processing | done | failed
  reply TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER NOT NULL DEFAULT 0,
  done_at INTEGER,
  source TEXT,                     -- asal pesan: NULL (dashboard) | discord
  delivered_at INTEGER             -- balasan sudah diteruskan ke channel asal (Discord)
);
CREATE INDEX IF NOT EXISTS outbox_status ON outbox(status, id);
`;

/** DDL outbox untuk DB yang dibuka tanpa openDb (mis. DB asisten dibaca dari proses serve) */
export const OUTBOX_SQL = SCHEMA.slice(SCHEMA.indexOf("CREATE TABLE IF NOT EXISTS outbox"));

/** tabel outbox + kolom barunya (DB asisten bisa dibuat versi lama dan dibuka mentah oleh proses serve) */
export function ensureOutbox(db: Database) {
  db.exec(OUTBOX_SQL);
  for (const sql of ["ALTER TABLE outbox ADD COLUMN source TEXT", "ALTER TABLE outbox ADD COLUMN delivered_at INTEGER", "ALTER TABLE outbox ADD COLUMN buttons TEXT"]) {
    try { db.exec(sql); } catch {}
  }
}

const FTS = "CREATE VIRTUAL TABLE IF NOT EXISTS chat_fts USING fts5(content, role UNINDEXED, session_id UNINDEXED, at UNINDEXED, chat_id UNINDEXED)";

export type DB = Database;

export function openDb(dataDir: string, file = "pralite.db"): DB {
  const db = new Database(file === ":memory:" ? ":memory:" : join(dataDir, file), { create: true });
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;");
  db.exec(SCHEMA);
  // migrasi kolom baru (idempoten)
  for (const sql of [
    "ALTER TABLE goals ADD COLUMN model TEXT",
    "ALTER TABLE group_log ADD COLUMN to_ids TEXT",
    "ALTER TABLE goals ADD COLUMN profile TEXT",
    "ALTER TABLE goals ADD COLUMN origin TEXT",
    "ALTER TABLE goals ADD COLUMN used_cost_usd REAL NOT NULL DEFAULT 0",
    "ALTER TABLE goals ADD COLUMN budget_usd REAL",
    "ALTER TABLE runs ADD COLUMN tokens_cache_read INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE runs ADD COLUMN tokens_cache_write INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE runs ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0",
    "ALTER TABLE runs ADD COLUMN stub_before INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE runs ADD COLUMN profile TEXT",
    "ALTER TABLE chat_sessions ADD COLUMN channel TEXT",
    "ALTER TABLE items ADD COLUMN alerts TEXT",
    "ALTER TABLE items ADD COLUMN alerts_sent INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE items ADD COLUMN fire_at INTEGER",
    "ALTER TABLE items ADD COLUMN fired INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE outbox ADD COLUMN source TEXT",
    "ALTER TABLE outbox ADD COLUMN buttons TEXT",
    "ALTER TABLE outbox ADD COLUMN delivered_at INTEGER",
    "ALTER TABLE goals ADD COLUMN wake_at INTEGER",
    "ALTER TABLE goals ADD COLUMN budget_mark INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE goals ADD COLUMN question TEXT",
    "ALTER TABLE items ADD COLUMN nag_every INTEGER",
    "ALTER TABLE items ADD COLUMN nag_max INTEGER",
    "ALTER TABLE items ADD COLUMN attachments TEXT",
    "ALTER TABLE goals ADD COLUMN auto_extensions INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE delegations ADD COLUMN size TEXT",
    "ALTER TABLE items ADD COLUMN source_ref TEXT",
    "ALTER TABLE items ADD COLUMN meta TEXT",
    "ALTER TABLE group_log ADD COLUMN sender_jid TEXT",
  ]) {
    try { db.exec(sql); } catch {}
  }
  db.exec("CREATE INDEX IF NOT EXISTS items_fire ON items(kind, status, fire_at)");
  db.exec("CREATE INDEX IF NOT EXISTS items_chat_open ON items(chat_id, kind, due_at) WHERE status IN ('pending','sending')");
  db.exec("CREATE INDEX IF NOT EXISTS items_source_ref ON items(source_ref) WHERE source_ref IS NOT NULL");
  // laporan pemakaian & riwayat run memfilter per waktu — tanpa indeks jadi full scan tiap refresh dashboard
  try { db.exec("CREATE INDEX IF NOT EXISTS messages_created ON messages(created_at)"); } catch {}
  try { db.exec("CREATE INDEX IF NOT EXISTS runs_started ON runs(started_at)"); } catch {}
  try { db.exec("CREATE INDEX IF NOT EXISTS llm_calls_goal_ts ON llm_calls(goal_id, ts)"); } catch {}
  // reminder lama: fire_at = due_at; singkatan repeat (daily, monthly:15, …) → RRULE
  db.exec("UPDATE items SET fire_at=due_at WHERE kind='reminder' AND fire_at IS NULL AND due_at IS NOT NULL");
  if (!kvGet(db, "migr:rrule")) {
    db.transaction(() => {
      for (const r of db.query("SELECT id, repeat FROM items WHERE repeat IS NOT NULL AND repeat NOT LIKE 'FREQ=%'").all() as { id: string; repeat: string }[]) {
        try { db.query("UPDATE items SET repeat=? WHERE id=?").run(normalizeRepeat(r.repeat), r.id); } catch {}
      }
      kvSet(db, "migr:rrule", now());
    })();
  }
  // riwayat lama (sebelum llm_calls ada): satu baris per run, sekali saja
  if (!kvGet(db, "migr:llm_calls")) {
    db.transaction(() => {
      db.exec(`INSERT INTO llm_calls (ts,run_id,goal_id,kind,purpose,provider,model,tokens_in,tokens_out,tokens_cache_read,tokens_cache_write,cost_usd)
        SELECT started_at,id,goal_id,kind,'legacy',provider,model,tokens_in,tokens_out,tokens_cache_read,tokens_cache_write,cost_usd FROM runs
        WHERE tokens_in+tokens_out+tokens_cache_read+tokens_cache_write > 0 AND id NOT IN (SELECT DISTINCT run_id FROM llm_calls WHERE run_id IS NOT NULL)`);
      kvSet(db, "migr:llm_calls", now());
    })();
  }
  try {
    db.exec(FTS);
    // migrasi chat_fts lama (tanpa chat_id) → buat ulang dengan chat_id UNINDEXED + backfill dari messages & chat_sessions
    const ftsSql = (db.query("SELECT sql FROM sqlite_master WHERE name='chat_fts'").get() as { sql?: string } | null)?.sql ?? "";
    if (ftsSql && !/\bchat_id\b/i.test(ftsSql)) {
      db.transaction(() => {
        db.exec("DROP TABLE chat_fts");
        db.exec(FTS);
        const ins = db.query("INSERT INTO chat_fts (content, role, session_id, at, chat_id) VALUES (?,?,?,?,?)");
        const sessions = db.query("SELECT id, chat_id, run_id, started_at, last_at, closed_at, summary FROM chat_sessions").all() as {
          id: string; chat_id: string; run_id: string; started_at: number; last_at: number; closed_at: number | null; summary: string | null;
        }[];
        for (const s of sessions) {
          const rows = db.query("SELECT body, created_at FROM messages WHERE run_id=? AND summary_of IS NULL ORDER BY id").all(s.run_id) as { body: string; created_at: string }[];
          for (const r of rows) {
            try {
              const m = JSON.parse(r.body);
              const text = typeof m?.content === "string" ? m.content.trim() : "";
              if ((m?.role === "user" || m?.role === "assistant") && text) {
                const ts = Date.parse(r.created_at) || s.started_at;
                ins.run(text, m.role, s.id, ts, s.chat_id);
              }
            } catch {}
          }
          if (s.summary?.trim()) ins.run(s.summary.trim(), "summary", s.id, s.closed_at ?? s.last_at, s.chat_id);
        }
      })();
    }
  } catch {} // SQLite tanpa FTS5: search_history jatuh ke LIKE
  return db;
}

export const now = () => new Date().toISOString();

export const hasFts = (db: DB) => !!db.query("SELECT name FROM sqlite_master WHERE name='chat_fts'").get();

export function kvGet(db: DB, k: string): string | undefined {
  return (db.query("SELECT v FROM kv WHERE k=?").get(k) as any)?.v ?? undefined;
}
export function kvSet(db: DB, k: string, v: string) {
  db.query("INSERT INTO kv (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, v);
}
export const shortId = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
