/**
 * `pralite backup`: satu arsip .tar.gz berisi semua yang perlu untuk memulihkan Pralite di mesin lain / setelah
 * kartu SD rusak — snapshot DB yang konsisten (VACUUM INTO, aman walau proses sedang jalan), folder ~/.pralite
 * (config, kredensial, profil, memori user, knowledge base), dan per workspace terdaftar: .pralite (memori,
 * tampilan), .beads, pralite.config.json. Disimpan 0600 (berisi kredensial). Arsip lama dibuang (simpan N terbaru).
 */
import { Database } from "bun:sqlite";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Config } from "./config.ts";

const DB_FILE = /\.db(-wal|-shm)?$|\.lock$|\.tmp$/;

export interface BackupResult {
  file: string;
  bytes: number;
  workspaces: string[];
  removed: string[];
}

function snapshotDb(src: string, dest: string) {
  if (!existsSync(src)) return false;
  const db = new Database(src, { readonly: true });
  try {
    db.exec("PRAGMA busy_timeout=10000");
    db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  return true;
}

function copyTree(src: string, dest: string, skip: (rel: string) => boolean = () => false) {
  if (!existsSync(src)) return;
  cpSync(src, dest, {
    recursive: true,
    dereference: false,
    filter: (p) => {
      const rel = p.slice(src.length).replace(/\\/g, "/").replace(/^\//, "");
      return !DB_FILE.test(p) && !skip(rel);
    },
  });
}

export function backupDir(cfg: Pick<Config, "homeDir">) {
  return join(cfg.homeDir, "backups");
}

export function listBackups(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^pralite-.*\.tar\.gz$/.test(f)).sort().map((f) => join(dir, f));
}

export function backup(cfg: Config, opts: { out?: string; keep?: number; workspaces?: Record<string, string>; label?: string } = {}): BackupResult {
  const outDir = opts.out ?? backupDir(cfg);
  mkdirSync(outDir, { recursive: true });
  const stage = mkdtempSync(join(tmpdir(), "pralite-backup-"));
  try {
    // ~/.pralite (tanpa arsip backup itu sendiri & tanpa DB mentah — DB diambil lewat snapshot)
    copyTree(cfg.homeDir, join(stage, "home"), (rel) => rel === "backups" || rel.startsWith("backups/"));
    snapshotDb(join(cfg.homeDir, "assistant", ".pralite", "pralite.db"), join(stage, "home", "assistant", ".pralite", "pralite.db"));
    const all: Record<string, string> = { ...(opts.workspaces ?? {}) };
    if (!Object.values(all).includes(cfg.workspace)) all[basename(cfg.workspace) || "workspace"] = cfg.workspace;
    const done: string[] = [];
    for (const [name, path] of Object.entries(all)) {
      if (!existsSync(path) || path === cfg.homeDir || path.startsWith(join(cfg.homeDir, "assistant"))) continue;
      const dest = join(stage, "workspaces", name.replace(/[^\w.-]+/g, "_"));
      mkdirSync(dest, { recursive: true });
      copyTree(join(path, ".pralite"), join(dest, ".pralite"));
      copyTree(join(path, ".beads"), join(dest, ".beads"));
      if (existsSync(join(path, "pralite.config.json"))) cpSync(join(path, "pralite.config.json"), join(dest, "pralite.config.json"));
      mkdirSync(join(dest, ".pralite"), { recursive: true });
      snapshotDb(join(path, ".pralite", "pralite.db"), join(dest, ".pralite", "pralite.db"));
      writeFileSync(join(dest, "PATH.txt"), path + "\n");
      done.push(path);
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
    const file = join(outDir, `pralite-${stamp}${opts.label ? `-${opts.label.replace(/[^\w.-]+/g, "_")}` : ""}.tar.gz`);
    // arsip ditulis lewat stdout + cwd relatif: GNU tar menganggap "C:\..." sebagai host remote
    const p = Bun.spawnSync(["tar", "-czf", "-", "."], { cwd: stage, stdout: Bun.file(file), stderr: "pipe" });
    if (p.exitCode !== 0) throw new Error(`tar gagal: ${p.stderr.toString().trim()}`);
    try { chmodSync(file, 0o600); } catch {}
    const keep = Math.max(1, opts.keep ?? 7);
    const removed: string[] = [];
    const list = listBackups(outDir);
    for (const old of list.slice(0, Math.max(0, list.length - keep))) {
      try { unlinkSync(old); removed.push(old); } catch {}
    }
    return { file, bytes: statSync(file).size, workspaces: done, removed };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
