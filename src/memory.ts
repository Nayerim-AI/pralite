/**
 * Memori agen (3 lapis) + alokasi context window.
 *
 * 1. Memori persisten berbatas (gaya Hermes), entri dipisah "§":
 *    - user    : ~/.pralite/USER.md                       — siapa user, preferensi (semua profile)  — batas userChars
 *    - profile : ~/.pralite/profiles/<nama>/MEMORY.md     — pelajaran milik profile (lintas proyek)  — batas profileChars
 *    - project : <workspace>/.pralite/memory/PROJECT.md   — fakta proyek (semua profile di workspace) — batas memoryChars
 *    Kalau penuh, tool menolak dan meminta agen merangkum/menghapus entri lama.
 *    Memori dibekukan (snapshot) saat run mulai; perubahan berlaku di run berikutnya.
 *    File global dipakai banyak proses → baca ulang tepat sebelum menulis, tulis atomik (tmp + rename).
 *
 * 2. Alokasi context window: system / memory / brief (goal+bead) / history.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Config } from "./config.ts";

export type MemoryTarget = "user" | "profile" | "project";
const SEP = "\n§\n";

export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

/** target lama "memory" = fakta proyek */
export function normTarget(t: string | undefined): MemoryTarget {
  if (t === "user" || t === "profile" || t === "project") return t;
  if (t === "memory" || t === undefined) return "project";
  throw new Error(`target memori tidak dikenal: ${t} (user | profile | project)`);
}

export function writeAtomic(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

const readEntries = (p: string) => (existsSync(p) ? readFileSync(p, "utf8").split(SEP).map((s) => s.trim()).filter(Boolean) : []);

export class AgentMemory {
  private views = new Map<string, AgentMemory>();
  constructor(private cfg: Config, readonly profile: string = cfg.goal.defaultProfile, private withProject = true) {
    mkdirSync(join(cfg.dataDir, "memory"), { recursive: true });
  }

  /** memori untuk profile lain (lapis user & project sama) */
  forProfile(name: string, withProject = this.withProject): AgentMemory {
    if (name === this.profile && withProject === this.withProject) return this;
    const k = `${name}:${withProject}`;
    let v = this.views.get(k);
    if (!v) this.views.set(k, (v = new AgentMemory(this.cfg, name, withProject)));
    return v;
  }

  targets(): MemoryTarget[] {
    return this.withProject ? ["user", "profile", "project"] : ["user", "profile"];
  }

  path(t: MemoryTarget) {
    if (t === "user") return join(this.cfg.homeDir, "USER.md");
    if (t === "profile") return join(this.cfg.homeDir, "profiles", this.profile, "MEMORY.md");
    return join(this.cfg.dataDir, "memory", "PROJECT.md");
  }
  cap(t: MemoryTarget) {
    return t === "user" ? this.cfg.memory.userChars : t === "profile" ? this.cfg.memory.profileChars : this.cfg.memory.memoryChars;
  }
  private check(t: MemoryTarget) {
    if (!this.targets().includes(t)) throw new Error(`memori ${t} tidak tersedia di mode ini`);
    return t;
  }
  entries(t: MemoryTarget): string[] {
    return readEntries(this.path(t));
  }
  private write(t: MemoryTarget, entries: string[]) {
    writeAtomic(this.path(t), entries.join(SEP) + (entries.length ? "\n" : ""));
  }
  used(t: MemoryTarget) {
    const e = this.entries(t);
    return e.length ? e.join(SEP).length : 0;
  }

  private fits(t: MemoryTarget, entries: string[]) {
    const size = entries.join(SEP).length;
    if (size > this.cap(t))
      throw new Error(`Memori ${t} penuh: ${size}/${this.cap(t)} karakter. Rangkum atau hapus entri lama (memory_replace / memory_remove) lalu coba lagi.`);
  }

  add(target: MemoryTarget | string, text: string) {
    const t = this.check(normTarget(target));
    const e = this.entries(t);
    if (e.includes(text.trim())) return this.usage();
    const next = [...e, text.trim()];
    this.fits(t, next);
    this.write(t, next);
    return this.usage();
  }

  replace(target: MemoryTarget | string, oldText: string, newText: string) {
    const t = this.check(normTarget(target));
    const e = this.entries(t);
    const i = e.findIndex((x) => x.includes(oldText));
    if (i < 0) throw new Error(`Entri yang memuat "${oldText.slice(0, 40)}" tidak ditemukan`);
    const next = [...e];
    next[i] = newText.trim();
    this.fits(t, next);
    this.write(t, next);
    return this.usage();
  }

  remove(target: MemoryTarget | string, oldText: string) {
    const t = this.check(normTarget(target));
    const e = this.entries(t);
    const next = e.filter((x) => !x.includes(oldText));
    if (next.length === e.length) throw new Error(`Entri yang memuat "${oldText.slice(0, 40)}" tidak ditemukan`);
    this.write(t, next);
    return this.usage();
  }

  usage() {
    const o: Partial<Record<MemoryTarget, { used: number; cap: number; entries: number }>> = {};
    for (const t of this.targets()) o[t] = { used: this.used(t), cap: this.cap(t), entries: this.entries(t).length };
    return o as Record<MemoryTarget, { used: number; cap: number; entries: number }>;
  }

  /** Blok memori untuk system prompt (snapshot). Urutan stabil: USER → PROFILE → PROJECT. */
  render(): string {
    const title: Record<MemoryTarget, string> = { user: "USER (profil & preferensi user)", profile: `PROFILE ${this.profile} (pelajaranmu)`, project: "PROJECT (fakta proyek ini)" };
    return this.targets()
      .map((t) => {
        const e = this.entries(t);
        const used = this.used(t);
        return `## ${title[t]} [${Math.round((used / this.cap(t)) * 100)}% — ${used}/${this.cap(t)} chars]\n${e.length ? e.map((x) => `- ${x}`).join("\n") : "(kosong)"}`;
      })
      .join("\n\n");
  }
}

/**
 * Migrasi sekali jalan dari memori 2 file per workspace:
 *  - .pralite/memory/MEMORY.md → PROJECT.md (MEMORY.md tetap ada sebagai cadangan)
 *  - .pralite/memory/USER.md   → digabung ke ~/.pralite/USER.md (tanpa duplikat), aslinya disalin ke USER.md.bak
 */
export function migrateMemory(cfg: Config): string[] {
  const dir = join(cfg.dataDir, "memory");
  const marker = join(dir, ".migrated-v2");
  if (existsSync(marker)) return [];
  const done: string[] = [];
  const oldMem = join(dir, "MEMORY.md");
  const project = join(dir, "PROJECT.md");
  if (existsSync(oldMem) && !existsSync(project)) {
    copyFileSync(oldMem, project);
    done.push("MEMORY.md → PROJECT.md");
  }
  const oldUser = join(dir, "USER.md");
  if (existsSync(oldUser)) {
    const globalUser = join(cfg.homeDir, "USER.md");
    const have = readEntries(globalUser);
    const add = readEntries(oldUser).filter((x) => !have.includes(x));
    if (add.length) writeAtomic(globalUser, [...have, ...add].join(SEP) + "\n");
    copyFileSync(oldUser, `${oldUser}.bak`);
    done.push(`USER.md → ${globalUser} (+${add.length} entri)`);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(marker, new Date().toISOString() + "\n" + done.join("\n"));
  return done;
}

/** Jatah token per bagian context window. */
export function contextBudget(cfg: Config) {
  const total = cfg.memory.contextTokens;
  const a = cfg.memory.alloc;
  return {
    total,
    system: Math.floor(total * a.system),
    memory: Math.floor(total * a.memory),
    brief: Math.floor(total * a.brief),
    history: Math.floor(total * a.history),
  };
}

/** Potong teks ke jatah token (sisakan kepala & ekor). */
export function fitTokens(text: string, tokens: number): string {
  const max = tokens * 4;
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.7);
  const tail = max - head - 40;
  return `${text.slice(0, head)}\n…[dipotong ${text.length - head - tail} chars]…\n${text.slice(-Math.max(tail, 0))}`;
}
