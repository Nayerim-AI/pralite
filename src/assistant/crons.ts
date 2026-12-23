/**
 * Cron: skrip yang dijalankan terjadwal oleh proses asisten, hasilnya (stdout) dikirim ke sebuah chat. Tanpa LLM.
 *
 * - Skrip = file di ~/.pralite/scripts. Dashboard hanya bisa MEMILIH skrip yang sudah ada di sana, bukan menulis
 *   perintah: akses dashboard tidak otomatis berarti akses shell.
 * - stdout kosong + sukses = tidak ada pesan (skrip pemantau cukup bersuara saat ada masalah).
 * - Gagal (kode keluar ≠ 0 / melewati batas waktu / skrip hilang) selalu dikabarkan, dibatasi sekali per 6 jam per cron.
 * - Mesin mati saat jadwal lewat: dijalankan SEKALI begitu hidup lagi, untuk jadwal terakhir yang terlewat.
 * - Tidak dobel: `next_at` dimajukan atomik sebelum skrip jalan; satu cron tidak berjalan bertumpuk.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import { alertDue } from "../alerts.ts";
import { runArgv } from "../agent/tools.ts";
import type { Config } from "../config.ts";
import { describeCron, nextCron, parseCron } from "../cron-expr.ts";
import type { DB } from "../db.ts";
import { now, shortId } from "../db.ts";
import { isoLocal } from "../time.ts";
import type { Assistant } from "./assistant.ts";
import { redactSecrets } from "./group-log.ts";

const SQL = `CREATE TABLE IF NOT EXISTS crons (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  script TEXT NOT NULL,            -- nama file di ~/.pralite/scripts
  schedule TEXT NOT NULL,          -- cron 5 kolom, zona waktu config
  chat_id TEXT,                    -- tujuan hasil; NULL = chat default
  enabled INTEGER NOT NULL DEFAULT 1,
  next_at INTEGER,
  run_req INTEGER,                 -- "jalankan sekarang" dari dashboard/CLI (epoch ms), diambil proses asisten
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cron_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cron_id TEXT NOT NULL,
  at INTEGER NOT NULL,             -- jadwalnya (atau saat diminta)
  manual INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  status TEXT NOT NULL,            -- running | ok | failed
  output TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS cron_runs_cron ON cron_runs(cron_id, id);`;

export interface Cron {
  id: string;
  name: string;
  script: string;
  schedule: string;
  chat_id: string | null;
  enabled: number;
  next_at: number | null;
  run_req: number | null;
  created_at: string;
  updated_at: string;
}
export interface CronRun {
  id: number;
  cron_id: string;
  at: number;
  manual: number;
  started_at: number;
  ended_at: number | null;
  status: "running" | "ok" | "failed";
  output: string | null;
  error: string | null;
}

export const CRON_TIMEOUT_MS = 10 * 60_000;
const KEEP_RUNS = 60;
const OUTPUT_MAX = 20_000;
const FAIL_NOTICE_EVERY_MS = 6 * 3600_000;

export const scriptsDir = (cfg: Pick<Config, "homeDir">) => join(cfg.homeDir, "scripts");

/** skrip yang bisa dipilih: file biasa di ~/.pralite/scripts (tanpa subfolder & file tersembunyi) */
export function listScripts(cfg: Pick<Config, "homeDir">): string[] {
  const dir = scriptsDir(cfg);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => validScript(f) && statSync(join(dir, f)).isFile()).sort();
}
const validScript = (f: string) => /^\w[\w.-]*$/.test(f);

function scriptPath(cfg: Pick<Config, "homeDir">, script: string): string {
  if (!validScript(script)) throw new Error(`nama skrip "${script}" tidak valid — isi nama file di ${scriptsDir(cfg)}`);
  const p = join(scriptsDir(cfg), script);
  if (!existsSync(p) || !statSync(p).isFile()) throw new Error(`skrip ${script} tidak ada di ${scriptsDir(cfg)}`);
  return p;
}

/** penerjemah dari ekstensi, supaya skrip tidak perlu chmod +x */
function scriptArgv(path: string): string[] {
  const ext = extname(path).toLowerCase();
  if (ext === ".sh") return ["bash", path];
  if (ext === ".py") return ["python3", path];
  if (ext === ".ts" || ext === ".js" || ext === ".mjs") return [process.execPath, path];
  return [path];
}

export class Crons {
  constructor(private db: DB, private cfg: Pick<Config, "homeDir" | "timezone">) {
    db.exec(SQL);
  }

  list(): Cron[] {
    return this.db.query("SELECT * FROM crons ORDER BY created_at, id").all() as Cron[];
  }
  get(id: string) {
    return this.db.query("SELECT * FROM crons WHERE id=?").get(id) as Cron | null;
  }
  /** cari dengan id atau nama persis (CLI) */
  must(ref: string): Cron {
    const c = this.get(ref) ?? this.list().find((x) => x.name.toLowerCase() === ref.toLowerCase());
    if (!c) throw new Error(`cron "${ref}" tidak ditemukan`);
    return c;
  }
  runs(id: string, limit = 10): CronRun[] {
    return this.db.query("SELECT * FROM cron_runs WHERE cron_id=? ORDER BY id DESC LIMIT ?").all(id, limit) as CronRun[];
  }

  private next(schedule: string, at: number): number {
    const n = nextCron(parseCron(schedule), this.cfg.timezone, at);
    if (n == null) throw new Error(`jadwal "${schedule}" tidak pernah terjadi`);
    return n;
  }

  add(c: { name: string; script: string; schedule: string; chatId?: string | null; enabled?: boolean }, at = Date.now()): Cron {
    const name = c.name.trim();
    if (!name) throw new Error("nama cron wajib");
    if (this.list().some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new Error(`cron "${name}" sudah ada`);
    scriptPath(this.cfg, c.script);
    const schedule = c.schedule.trim().replace(/\s+/g, " ");
    const next = this.next(schedule, at);
    const id = shortId("cron");
    this.db
      .query("INSERT INTO crons (id,name,script,schedule,chat_id,enabled,next_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, name, c.script, schedule, c.chatId || null, c.enabled === false ? 0 : 1, next, now(), now());
    return this.get(id)!;
  }

  /** field yang tidak dikirim tidak berubah; jadwal berikutnya dihitung ulang kalau jadwal diubah / cron dinyalakan lagi */
  update(id: string, f: { name?: string; script?: string; schedule?: string; chatId?: string | null; enabled?: boolean }, at = Date.now()): Cron {
    const c = this.must(id);
    const name = f.name === undefined ? c.name : f.name.trim();
    if (!name) throw new Error("nama cron wajib");
    if (this.list().some((x) => x.id !== c.id && x.name.toLowerCase() === name.toLowerCase())) throw new Error(`cron "${name}" sudah ada`);
    if (f.script !== undefined) scriptPath(this.cfg, f.script);
    const schedule = f.schedule === undefined ? c.schedule : f.schedule.trim().replace(/\s+/g, " ");
    const enabled = f.enabled === undefined ? !!c.enabled : f.enabled;
    const fresh = schedule !== c.schedule || (enabled && !c.enabled) || c.next_at == null;
    this.db
      .query("UPDATE crons SET name=?, script=?, schedule=?, chat_id=?, enabled=?, next_at=?, updated_at=? WHERE id=?")
      .run(name, f.script ?? c.script, schedule, f.chatId === undefined ? c.chat_id : f.chatId || null, enabled ? 1 : 0, fresh ? this.next(schedule, at) : c.next_at, now(), c.id);
    return this.get(c.id)!;
  }

  remove(id: string) {
    const c = this.must(id);
    this.db.transaction(() => {
      this.db.query("DELETE FROM cron_runs WHERE cron_id=?").run(c.id);
      this.db.query("DELETE FROM crons WHERE id=?").run(c.id);
    })();
    return c;
  }

  /** minta dijalankan sekarang (juga untuk cron yang dijeda); proses asisten mengambilnya di tick berikutnya */
  request(id: string, at = Date.now()): Cron {
    const c = this.must(id);
    this.db.query("UPDATE crons SET run_req=? WHERE id=?").run(at, c.id);
    return this.get(c.id)!;
  }

  /** cron yang harus jalan sekarang, sudah diklaim (tidak akan diambil proses/tick lain) */
  claimDue(at = Date.now(), busy: ReadonlySet<string> = new Set()): { cron: Cron; at: number; manual: boolean }[] {
    const out: { cron: Cron; at: number; manual: boolean }[] = [];
    const rows = this.db.query("SELECT * FROM crons WHERE run_req IS NOT NULL OR (enabled=1 AND next_at<=?)").all(at) as Cron[];
    for (const c of rows) {
      if (busy.has(c.id)) continue; // masih jalan: tunggu selesai, lalu sekali saja
      if (c.enabled && c.next_at != null && c.next_at <= at) {
        let slot = c.next_at;
        let next: number | null;
        try {
          // mesin sempat mati: lewati jadwal lama, ambil yang terakhir terlewat
          for (let i = 0; (next = nextCron(c.schedule, this.cfg.timezone, slot)) != null && next <= at && i < 500; i++) slot = next;
          next = nextCron(c.schedule, this.cfg.timezone, at);
        } catch { next = null; }
        if (this.db.query("UPDATE crons SET next_at=?, run_req=NULL WHERE id=? AND next_at=?").run(next, c.id, c.next_at).changes === 1) out.push({ cron: c, at: slot, manual: false });
      } else if (this.db.query("UPDATE crons SET run_req=NULL WHERE id=? AND run_req=?").run(c.id, c.run_req).changes === 1) {
        out.push({ cron: c, at: c.run_req!, manual: true });
      }
    }
    return out;
  }

  startRun(id: string, at: number, manual: boolean, started = Date.now()): number {
    const r = this.db.query("INSERT INTO cron_runs (cron_id,at,manual,started_at,status) VALUES (?,?,?,?,'running') RETURNING id").get(id, at, manual ? 1 : 0, started) as { id: number };
    this.db.query("DELETE FROM cron_runs WHERE cron_id=? AND id NOT IN (SELECT id FROM cron_runs WHERE cron_id=? ORDER BY id DESC LIMIT ?)").run(id, id, KEEP_RUNS);
    return r.id;
  }
  endRun(runId: number, r: { status: "ok" | "failed"; output?: string | null; error?: string | null }, at = Date.now()) {
    this.db.query("UPDATE cron_runs SET status=?, output=?, error=?, ended_at=? WHERE id=?").run(r.status, r.output?.slice(0, OUTPUT_MAX) || null, r.error?.slice(0, 2000) || null, at, runId);
  }
  /** run yang tertinggal "running" lebih lama dari batas waktunya: proses asisten mati di tengah jalan */
  interrupted(at = Date.now()): CronRun[] {
    return this.db
      .query("UPDATE cron_runs SET status='failed', error='proses asisten berhenti sebelum skrip selesai', ended_at=? WHERE status='running' AND started_at < ? RETURNING *")
      .all(at, at - CRON_TIMEOUT_MS - 60_000) as CronRun[];
  }
}

/** jalankan skrip; tidak pernah melempar — hasil gagal dikembalikan sebagai `error` */
export async function runScript(cfg: Pick<Config, "homeDir" | "timezone">, c: Pick<Cron, "name" | "script">, at: number, timeoutMs = CRON_TIMEOUT_MS): Promise<{ output: string; error?: string }> {
  try {
    const r = await runArgv(scriptArgv(scriptPath(cfg, c.script)), homedir(), timeoutMs, {
      env: { PRALITE_CRON_NAME: c.name, PRALITE_CRON_AT: isoLocal(at, cfg.timezone) },
    });
    const output = redactSecrets(r.stdout.trim());
    if (!r.timedOut && r.code === 0) return { output };
    const tail = redactSecrets((r.stderr.trim() || r.stdout.trim()).split("\n").slice(-12).join("\n")).slice(-1200);
    const why = r.timedOut ? `melewati batas waktu ${Math.round(timeoutMs / 60_000)} menit` : `kode keluar ${r.code}`;
    return { output, error: tail ? `${why}\n${tail}` : why };
  } catch (e: any) {
    return { output: "", error: e?.message ?? String(e) };
  }
}

/** jalankan satu cron yang sudah diklaim: catat run, kirim hasilnya */
export async function runCron(a: Assistant, job: { cron: Cron; at: number; manual: boolean }) {
  const { cron: c, at, manual } = job;
  const chat = c.chat_id ?? a.defaultChat();
  const runId = a.crons.startRun(c.id, at, manual);
  const r = await runScript(a.cfg, c, at);
  const text = r.error
    ? manual || alertDue(a.h.db, `cron:${c.id}`, Date.now(), FAIL_NOTICE_EVERY_MS) ? `❌ Cron "${c.name}" gagal: ${r.error}` : ""
    : r.output;
  let error = r.error;
  if (text) {
    try {
      if (!chat) throw new Error("tidak ada chat tujuan (isi tujuan cron atau telegram.allowUsers)");
      await a.out(chat, text);
      // supaya asisten paham konteksnya kalau user membahas hasil ini di chat yang sama
      a.items.note(chat, `🗓 cron "${c.name}" ${r.error ? "gagal" : "terkirim"}: ${text.replace(/\s+/g, " ")}`);
    } catch (e: any) {
      error = `${error ? `${error}\n` : ""}hasil tidak terkirim: ${e?.message ?? e}`;
    }
  }
  a.crons.endRun(runId, { status: error ? "failed" : "ok", output: r.output, error });
  a.h.bus.emit(error ? "cron.failed" : "cron.done", {}, { id: c.id, name: c.name, manual, ...(error ? { error: error.slice(0, 300) } : {}) });
}

/** cron + label & riwayat untuk dashboard/CLI */
export function cronView(crons: Crons, c: Cron) {
  return { ...c, enabled: !!c.enabled, schedule_label: describeCron(c.schedule), runs: crons.runs(c.id, 10) };
}
