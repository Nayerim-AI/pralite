import { Database } from "bun:sqlite";
import { join } from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  criteria TEXT NOT NULL DEFAULT '',
  check_cmd TEXT,
  status TEXT NOT NULL,            -- active | waiting | paused | done | failed | budget_exhausted | needs_review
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
`;

export type DB = Database;

export function openDb(dataDir: string, file = "pralite.db"): DB {
  const db = new Database(file === ":memory:" ? ":memory:" : join(dataDir, file), { create: true });
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;");
  db.exec(SCHEMA);
  // migrasi kolom baru (idempoten)
  for (const sql of ["ALTER TABLE goals ADD COLUMN model TEXT"]) {
    try { db.exec(sql); } catch {}
  }
  return db;
}

export const now = () => new Date().toISOString();
export const shortId = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
