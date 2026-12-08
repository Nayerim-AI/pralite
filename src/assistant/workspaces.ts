/**
 * Registry workspace: ~/.pralite/workspaces.json → { "<nama>": "<path proyek>" }.
 * Dipakai asisten untuk delegasi (goal ditulis ke DB workspace tujuan).
 * `pralite serve` mendaftarkan workspace-nya otomatis (nama = nama folder).
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Config } from "../config.ts";
import { writeAtomic } from "../memory.ts";

const file = (cfg: Config) => join(cfg.homeDir, "workspaces.json");

export function listWorkspaces(cfg: Config): Record<string, string> {
  const f = file(cfg);
  try {
    return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  } catch {
    return {};
  }
}

export function addWorkspace(cfg: Config, path: string, name?: string): { name: string; path: string } {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new Error(`folder tidak ada: ${abs}`);
  const n = (name ?? basename(abs)).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
  if (!n) throw new Error("nama workspace kosong");
  const all = listWorkspaces(cfg);
  if (all[n] === abs) return { name: n, path: abs };
  // nama sudah dipakai folder lain → jangan timpa diam-diam
  if (all[n] && all[n] !== abs && !name) return addWorkspace(cfg, abs, `${n}-${Object.keys(all).length + 1}`);
  all[n] = abs;
  writeAtomic(file(cfg), JSON.stringify(all, null, 2));
  return { name: n, path: abs };
}

export function removeWorkspace(cfg: Config, name: string) {
  const all = listWorkspaces(cfg);
  if (!all[name]) throw new Error(`workspace ${name} tidak terdaftar`);
  delete all[name];
  writeAtomic(file(cfg), JSON.stringify(all, null, 2));
}

export function resolveWorkspace(cfg: Config, name: string): { name: string; path: string } {
  const all = listWorkspaces(cfg);
  const key = name.trim().toLowerCase();
  const path = all[key] ?? Object.entries(all).find(([k]) => k.includes(key))?.[1];
  if (!path) throw new Error(`workspace "${name}" tidak terdaftar. Yang ada: ${Object.keys(all).join(", ") || "(kosong — jalankan pralite workspace add <path>)"}`);
  return { name: Object.entries(all).find(([, p]) => p === path)![0], path };
}
