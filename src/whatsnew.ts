/**
 * "Yang baru": isi CHANGELOG.md per versi, untuk dashboard (dialog setelah update), CLI
 * (`pralite whatsnew`), dan Telegram (`/whatsnew`). Satu sumber: CHANGELOG.md di folder kode
 * yang sedang berjalan, jadi isinya selalu cocok dengan versi proses ini.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION } from "./version.ts";

export const CHANGELOG_FILE = join(import.meta.dir, "..", "CHANGELOG.md");

export interface Release {
  version: string;
  date: string | null;
  body: string;
}

/** "0.10.2" → [0,10,2]; bagian non-angka diabaikan */
const parts = (v: string) => v.replace(/^v/, "").split(/[.-]/).slice(0, 3).map((x) => Number.parseInt(x, 10) || 0);
export function compareVersion(a: string, b: string): number {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/** bagian `## [versi] — tanggal` dari CHANGELOG (tanpa "Belum dirilis" dan tanpa daftar tautan di akhir) */
export function parseChangelog(text: string): Release[] {
  const src = text.replace(/\r\n?/g, "\n");
  const out: Release[] = [];
  const re = /^## \[([^\]]+)\](?:\s*[—–-]\s*(\d{4}-\d{2}-\d{2}))?[^\n]*$/gm;
  const heads = [...src.matchAll(re)];
  for (let i = 0; i < heads.length; i++) {
    const h = heads[i];
    const version = h[1].trim();
    if (!/^\d+\.\d+/.test(version)) continue;
    const start = h.index! + h[0].length;
    const end = i + 1 < heads.length ? heads[i + 1].index! : src.length;
    const body = src
      .slice(start, end)
      .split("\n")
      .filter((l) => !/^\[[^\]]+\]:\s*https?:\/\//.test(l))
      .join("\n")
      .trim();
    out.push({ version, date: h[2] ?? null, body });
  }
  return out;
}

export function loadReleases(file = CHANGELOG_FILE): Release[] {
  if (!existsSync(file)) return [];
  try {
    return parseChangelog(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

/**
 * Rilis untuk ditampilkan: yang lebih baru dari `since` sampai versi berjalan (maks `limit`),
 * atau `limit` rilis terakhir kalau `since` kosong.
 */
export function whatsNew(opts: { since?: string | null; limit?: number; current?: string; releases?: Release[] } = {}) {
  const current = opts.current ?? VERSION;
  const all = (opts.releases ?? loadReleases()).filter((r) => compareVersion(r.version, current) <= 0);
  const limit = opts.limit ?? 3;
  const list = opts.since ? all.filter((r) => compareVersion(r.version, opts.since!) > 0) : all;
  return { current, releases: list.slice(0, limit) };
}

/** teks ringkas (markdown) untuk Telegram / terminal */
export function whatsNewText(releases: Release[], max = 3500): string {
  if (!releases.length) return "Belum ada catatan rilis.";
  let out = "";
  for (const r of releases) {
    const block = `🆕 **Pralite ${r.version}**${r.date ? ` (${r.date})` : ""}\n${r.body}\n\n`;
    if (out && out.length + block.length > max) break;
    out += block;
  }
  if (out.length > max) out = `${out.slice(0, max - 40).replace(/\n[^\n]*$/, "")}\n…(selengkapnya: CHANGELOG.md)`;
  return out.trim();
}
