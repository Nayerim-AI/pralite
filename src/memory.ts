/**
 * Memori agen + alokasi context window.
 *
 * 1. Memori persisten berbatas (gaya Hermes): dua file di .harness/memory
 *    - MEMORY.md : catatan agen (fakta proyek, konvensi, pelajaran) — batas memoryChars
 *    - USER.md   : profil & preferensi user                          — batas userChars
 *    Entri dipisah "§". Kalau penuh, tool menolak dan meminta agen merangkum/menghapus
 *    entri lama — memori tidak pernah tumbuh tanpa batas.
 *    Memori dibekukan (snapshot) saat run mulai; perubahan berlaku di run berikutnya.
 *
 * 2. Alokasi context window: system / memory / brief (goal+bead) / history.
 *    Tiap bagian dipotong ke jatahnya; history dikompaksi (diringkas) saat lewat batas,
 *    pesan asli tetap disimpan di DB (lineage), tidak ditimpa.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";

export type MemoryTarget = "memory" | "user";
const SEP = "\n§\n";

export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export class AgentMemory {
  private dir: string;
  constructor(private cfg: Config) {
    this.dir = join(cfg.dataDir, "memory");
    mkdirSync(this.dir, { recursive: true });
  }

  private path(t: MemoryTarget) {
    return join(this.dir, t === "memory" ? "MEMORY.md" : "USER.md");
  }
  cap(t: MemoryTarget) {
    return t === "memory" ? this.cfg.memory.memoryChars : this.cfg.memory.userChars;
  }
  entries(t: MemoryTarget): string[] {
    const p = this.path(t);
    if (!existsSync(p)) return [];
    return readFileSync(p, "utf8").split(SEP).map((s) => s.trim()).filter(Boolean);
  }
  private write(t: MemoryTarget, entries: string[]) {
    writeFileSync(this.path(t), entries.join(SEP) + (entries.length ? "\n" : ""));
  }
  used(t: MemoryTarget) {
    const e = this.entries(t);
    return e.length ? e.join(SEP).length : 0;
  }

  private fits(t: MemoryTarget, entries: string[]) {
    const size = entries.join(SEP).length;
    if (size > this.cap(t))
      throw new Error(
        `Memori ${t} penuh: ${size}/${this.cap(t)} karakter. Rangkum atau hapus entri lama (memory_replace / memory_remove) lalu coba lagi.`,
      );
  }

  add(t: MemoryTarget, text: string) {
    const e = this.entries(t);
    if (e.includes(text.trim())) return this.usage();
    const next = [...e, text.trim()];
    this.fits(t, next);
    this.write(t, next);
    return this.usage();
  }

  replace(t: MemoryTarget, oldText: string, newText: string) {
    const e = this.entries(t);
    const i = e.findIndex((x) => x.includes(oldText));
    if (i < 0) throw new Error(`Entri yang memuat "${oldText.slice(0, 40)}" tidak ditemukan`);
    const next = [...e];
    next[i] = newText.trim();
    this.fits(t, next);
    this.write(t, next);
    return this.usage();
  }

  remove(t: MemoryTarget, oldText: string) {
    const e = this.entries(t);
    const next = e.filter((x) => !x.includes(oldText));
    if (next.length === e.length) throw new Error(`Entri yang memuat "${oldText.slice(0, 40)}" tidak ditemukan`);
    this.write(t, next);
    return this.usage();
  }

  usage() {
    return {
      memory: { used: this.used("memory"), cap: this.cap("memory"), entries: this.entries("memory").length },
      user: { used: this.used("user"), cap: this.cap("user"), entries: this.entries("user").length },
    };
  }

  /** Blok memori untuk system prompt (snapshot). */
  render(): string {
    const u = this.usage();
    const block = (t: MemoryTarget, title: string) => {
      const e = this.entries(t);
      const pct = Math.round((u[t].used / u[t].cap) * 100);
      return `## ${title} [${pct}% — ${u[t].used}/${u[t].cap} chars]\n${e.length ? e.map((x) => `- ${x}`).join("\n") : "(kosong)"}`;
    };
    return `${block("memory", "MEMORY (catatan agen)")}\n\n${block("user", "USER PROFILE")}`;
  }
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
