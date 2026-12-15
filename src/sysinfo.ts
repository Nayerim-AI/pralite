/**
 * "Kenali diri sendiri": fakta runtime Pralite untuk system prompt worker & asisten.
 * Tanpa ini agen menebak — mis. mengira folder workspace (isinya cuma .pralite/.beads)
 * adalah repo kode Pralite, atau me-restart satu proses saja setelah update.
 * Semua diambil otomatis (lokasi kode, versi, git, isi workspace); tidak ada yang di-hardcode.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Config } from "./config.ts";
import { VERSION } from "./version.ts";

/** Root kode Pralite yang sedang berjalan (src/..). Binary hasil `bun build --compile` tidak punya ini. */
export const CODE_DIR = resolve(import.meta.dir, "..");
const hasSource = () => existsSync(join(CODE_DIR, "package.json")) && existsSync(join(CODE_DIR, "src", "cli.ts"));

/** File/folder milik Pralite di workspace — kalau isinya cuma ini, workspace bukan folder proyek. */
const PRALITE_ENTRIES = new Set([".pralite", ".beads", ".git", "hasil", "AGENTS.md", "pralite.config.json"]);

function git(dir: string, args: string[]): string | undefined {
  try {
    // folder workspace bisa berisi .git/config buatan agen → tanpa fsmonitor/hooks, dibatasi waktu
    const p = Bun.spawnSync(["git", "-C", dir, "-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never", ...args], {
      stdout: "pipe", stderr: "pipe", stdin: "ignore", timeout: 10_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    });
    return p.exitCode === 0 ? p.stdout.toString().trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Ringkasan state git sebuah folder, atau undefined kalau bukan repo git. */
export function gitState(dir: string): string | undefined {
  const top = git(dir, ["rev-parse", "--show-toplevel"]);
  if (!top) return undefined;
  const where = resolve(top) === resolve(dir) ? "" : ` (repo induk: ${top})`;
  const head = git(dir, ["rev-parse", "--short", "HEAD"]);
  if (!head) return `repo git tanpa commit${where}`;
  const branch = git(dir, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const tag = git(dir, ["describe", "--tags", "--exact-match", "HEAD"]);
  return `${branch ? `branch ${branch}` : "detached HEAD"} @ ${head}${tag ? ` (tag ${tag})` : ""}${where}`;
}

// versi/commit kode saat proses ini start — pembanding untuk mendeteksi kode di disk sudah berubah
const START_HEAD = hasSource() ? git(CODE_DIR, ["rev-parse", "HEAD"]) : undefined;

function diskVersion(): string | undefined {
  try {
    return JSON.parse(readFileSync(join(CODE_DIR, "package.json"), "utf8")).version;
  } catch {
    return undefined;
  }
}

/** Peringatan kalau kode di disk sudah beda dengan yang dimuat proses ini (perlu restart). */
export function staleCode(): string | undefined {
  if (!hasSource()) return undefined;
  const v = diskVersion();
  if (v && v !== VERSION) return `kode di disk sudah v${v}, tapi proses ini masih memuat v${VERSION}`;
  const head = START_HEAD && git(CODE_DIR, ["rev-parse", "HEAD"]);
  if (head && head !== START_HEAD) return `commit kode di disk (${head.slice(0, 7)}) beda dengan saat proses ini start (${START_HEAD!.slice(0, 7)})`;
  return undefined;
}

/** Apa sebenarnya folder workspace ini. */
export function describeWorkspace(ws: string): string {
  const abs = resolve(ws);
  if (hasSource() && abs === CODE_DIR) return "repo kode Pralite itu sendiri";
  let entries: string[] = [];
  try {
    entries = readdirSync(abs).filter((e) => !PRALITE_ENTRIES.has(e));
  } catch {}
  const g = gitState(abs);
  if (!entries.length) return `folder kerja/data Pralite saja (isi: .pralite/ state & DB, .beads/ tracker, hasil/ laporan) — BUKAN repo kode${g ? `; ${g}` : ""}`;
  return `folder proyek${g ? ` — ${g}` : " (bukan repo git)"}`;
}

const cache = new Map<string, { at: number; text: string }>();

/**
 * Blok "# SISTEM PRALITE" untuk system prompt.
 * role "worker": workspace = tempat agen bekerja; role "assistant": workspace = folder data asisten.
 * Di-cache sebentar (git di-spawn), cukup stabil untuk cache prompt di provider.
 */
export function runtimeFacts(cfg: Pick<Config, "workspace" | "dataDir" | "homeDir">, role: "worker" | "assistant" = "worker"): string {
  const key = `${role}:${cfg.workspace}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.text;
  const lines = ["# SISTEM PRALITE (fakta runtime, jangan ditebak ulang)"];
  if (hasSource()) {
    const g = gitState(CODE_DIR);
    lines.push(`- Kode Pralite yang menjalankan kamu: ${CODE_DIR} (v${VERSION}${g ? `; ${g}` : ""})`);
  } else lines.push(`- Pralite berjalan sebagai binary: ${process.execPath} (v${VERSION})`);
  if (role === "worker") lines.push(`- Workspace (cwd kerja kamu): ${cfg.workspace} — ${describeWorkspace(cfg.workspace)}`);
  else lines.push(`- Folder data asisten: ${cfg.workspace} (bukan repo kode)`);
  lines.push(
    `- State Pralite: ${cfg.dataDir} (DB, token, memori proyek) dan ${cfg.homeDir} (config global, profile, workspaces.json). Jangan diedit manual.`,
    "- Pralite bisa jalan sebagai beberapa proses: `pralite serve` (dashboard, per workspace) dan `pralite assistant` (Telegram; biasanya juga meng-host worker goal delegasi). " +
      "Kode dimuat saat proses start: setelah kode Pralite di-update/checkout, restart SEMUA proses Pralite (mis. semua unit systemd pralite*), bukan satu saja.",
  );
  const stale = staleCode();
  if (stale) lines.push(`- ⚠ ${stale} — proses Pralite perlu direstart supaya kode baru dipakai.`);
  const text = lines.join("\n");
  cache.set(key, { at: Date.now(), text });
  return text;
}
