import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import type { Beads, BeadStatus, DepType } from "../beads.ts";
import type { Config } from "../config.ts";
import type { Followups } from "../followups.ts";
import { parseWhen } from "../followups.ts";
import type { AgentMemory, MemoryTarget } from "../memory.ts";
import type { ToolDef } from "../providers/types.ts";

export interface ToolCtx {
  cfg: Config;
  beads: Beads;
  memory: AgentMemory;
  followups: Followups;
  goalId?: string;
  epicId?: string;
  beadId?: string;
  signal?: AbortSignal;
  /** diisi oleh tool goal_complete */
  verdict?: { met: boolean; reason: string };
}

export interface Tool {
  def: ToolDef;
  /** tool ini mengubah dunia luar (bukan idempoten) */
  sideEffect?: boolean;
  run(args: any, ctx: ToolCtx): Promise<string> | string;
}

const obj = (props: Record<string, any>, required: string[] = []) => ({ type: "object", properties: props, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });

function inWorkspace(ctx: ToolCtx, p: string) {
  const full = resolve(ctx.cfg.workspace, p);
  const rel = relative(ctx.cfg.workspace, full);
  if (rel.startsWith("..") || resolve(rel) === rel) throw new Error(`path di luar workspace: ${p}`);
  if (/^\.pralite([\\/]|$)/.test(rel) && !/^\.pralite[\\/](themes|layouts|mods)([\\/]|$)/.test(rel)) {
    throw new Error("folder .pralite dikelola harness, gunakan tool memory_* (atau tulis tema/layout/mod di .pralite/themes|layouts|mods)");
  }
  return full;
}

const clip = (s: string, n = 12_000) => (s.length > n ? s.slice(0, n) + `\n…[${s.length - n} chars dipotong]` : s);

// ---------- beads ----------
const beadTools: Tool[] = [
  {
    def: {
      name: "bead_create",
      description: "Buat bead (tugas) baru di bawah goal aktif. Pakai blocked_by untuk urutan kerja.",
      parameters: obj(
        {
          title: str("judul singkat tugas"),
          description: str("detail + kriteria selesai tugas"),
          priority: num("0 (kritis) .. 4 (backlog), default 2"),
          issue_type: { type: "string", enum: ["task", "bug", "feature", "chore"] },
          blocked_by: { type: "array", items: { type: "string" }, description: "id bead yang harus selesai dulu" },
          discovered_from: str("id bead asal kalau tugas ini ditemukan saat mengerjakan bead lain"),
        },
        ["title"],
      ),
    },
    run(a, ctx) {
      const b = ctx.beads.create({ ...a, parent: ctx.epicId, discovered_from: a.discovered_from || undefined });
      return JSON.stringify({ id: b.id, title: b.title, status: b.status });
    },
  },
  {
    def: {
      name: "bead_list",
      description: "Daftar bead di goal aktif (opsional filter status).",
      parameters: obj({ status: { type: "string", enum: ["open", "in_progress", "blocked", "closed"] } }),
    },
    run(a, ctx) {
      const list = (ctx.epicId ? ctx.beads.children(ctx.epicId) : ctx.beads.all()).filter((b) => !a.status || b.status === a.status);
      return JSON.stringify(list.map((b) => ({ id: b.id, title: b.title, status: b.status, priority: b.priority, blockers: ctx.beads.blockers(b).map((x) => x.id) })));
    },
  },
  {
    def: { name: "bead_show", description: "Detail satu bead.", parameters: obj({ id: str("id bead") }, ["id"]) },
    run: (a, ctx) => JSON.stringify(ctx.beads.must(a.id)),
  },
  {
    def: {
      name: "bead_update",
      description: "Ubah status/prioritas bead atau tambah catatan progres. Status blocked = tidak bisa lanjut (sertakan note alasannya).",
      parameters: obj(
        { id: str("id bead"), status: { type: "string", enum: ["open", "in_progress", "blocked"] }, priority: num("0..4"), note: str("catatan progres") },
        ["id"],
      ),
    },
    run(a, ctx) {
      const b = ctx.beads.update(a.id, { status: a.status as BeadStatus | undefined, priority: a.priority, note: a.note });
      return JSON.stringify({ id: b.id, status: b.status });
    },
  },
  {
    def: {
      name: "bead_close",
      description: "Tutup bead setelah tugasnya BENAR-BENAR selesai dan terverifikasi. reason = ringkasan hasil.",
      parameters: obj({ id: str("id bead"), reason: str("ringkasan hasil / bukti selesai") }, ["id", "reason"]),
    },
    run(a, ctx) {
      const b = ctx.beads.close(a.id, a.reason);
      return JSON.stringify({ id: b.id, status: b.status });
    },
  },
  {
    def: {
      name: "bead_dep_add",
      description: "Tambah dependency: id bergantung pada depends_on.",
      parameters: obj({ id: str("bead"), depends_on: str("bead yang harus selesai dulu"), type: { type: "string", enum: ["blocks", "related", "discovered-from"] } }, ["id", "depends_on"]),
    },
    run(a, ctx) {
      ctx.beads.addDep(a.id, a.depends_on, (a.type ?? "blocks") as DepType);
      return "ok";
    },
  },
];

// ---------- memori agen ----------
const target = { type: "string", enum: ["memory", "user"], description: "memory = catatan agen; user = profil/preferensi user" };
const memoryTools: Tool[] = [
  {
    def: {
      name: "memory_add",
      description: "Simpan fakta yang berguna untuk run berikutnya (konvensi proyek, keputusan, pelajaran, preferensi user). Singkat & padat. Memori berbatas: kalau penuh, rangkum entri lama dulu.",
      parameters: obj({ target, text: str("isi entri") }, ["target", "text"]),
    },
    run: (a, ctx) => JSON.stringify(ctx.memory.add(a.target as MemoryTarget, a.text)),
  },
  {
    def: {
      name: "memory_replace",
      description: "Ganti entri memori yang memuat old dengan teks baru (untuk memperbarui/merangkum).",
      parameters: obj({ target, old: str("potongan teks entri lama"), new: str("isi baru") }, ["target", "old", "new"]),
    },
    run: (a, ctx) => JSON.stringify(ctx.memory.replace(a.target, a.old, a.new)),
  },
  {
    def: {
      name: "memory_remove",
      description: "Hapus entri memori yang memuat old.",
      parameters: obj({ target, old: str("potongan teks entri") }, ["target", "old"]),
    },
    run: (a, ctx) => JSON.stringify(ctx.memory.remove(a.target, a.old)),
  },
];

// ---------- follow-up ----------
const followupTools: Tool[] = [
  {
    def: {
      name: "followup_schedule",
      description:
        "Jadwalkan follow-up: harness akan membangunkan agen di waktu itu dengan catatan ini. when: '15m', '2h', '1d' atau ISO. Kalau block_bead=true, bead aktif ditandai blocked sampai follow-up jatuh tempo (pakai saat menunggu sesuatu, mis. build/deploy/balasan).",
      parameters: obj({ when: str("kapan"), note: str("apa yang harus dicek/dikerjakan"), block_bead: { type: "boolean" } }, ["when", "note"]),
    },
    run(a, ctx) {
      const f = ctx.followups.schedule({ dueAt: parseWhen(a.when), note: a.note, goalId: ctx.goalId, beadId: ctx.beadId });
      if (a.block_bead && ctx.beadId) ctx.beads.update(ctx.beadId, { status: "blocked", note: `menunggu follow-up ${f.id}: ${a.note}` });
      return JSON.stringify({ id: f.id, due_at: new Date(f.due_at).toISOString() });
    },
  },
  {
    def: { name: "followup_list", description: "Follow-up yang masih pending untuk goal ini.", parameters: obj({}) },
    run: (_a, ctx) => JSON.stringify(ctx.followups.pending(ctx.goalId).map((f) => ({ id: f.id, due: new Date(f.due_at).toISOString(), note: f.note, bead: f.bead_id }))),
  },
  {
    def: { name: "followup_cancel", description: "Batalkan follow-up.", parameters: obj({ id: str("id follow-up") }, ["id"]) },
    run: (a, ctx) => (ctx.followups.cancel(a.id), "ok"),
  },
];

// ---------- workspace ----------
const fsTools: Tool[] = [
  {
    def: {
      name: "read_file",
      description: "Baca file di workspace (path relatif).",
      parameters: obj({ path: str("path relatif"), offset: num("baris awal (1-based)"), limit: num("jumlah baris") }, ["path"]),
    },
    run(a, ctx) {
      const lines = readFileSync(inWorkspace(ctx, a.path), "utf8").split("\n");
      const start = Math.max((a.offset ?? 1) - 1, 0);
      return clip(lines.slice(start, start + (a.limit ?? 400)).map((l, i) => `${start + i + 1}\t${l}`).join("\n"));
    },
  },
  {
    def: { name: "write_file", description: "Tulis/timpa file di workspace.", parameters: obj({ path: str("path relatif"), content: str("isi file") }, ["path", "content"]) },
    sideEffect: true,
    run(a, ctx) {
      const p = inWorkspace(ctx, a.path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, a.content);
      return `ditulis ${a.content.length} chars ke ${a.path}`;
    },
  },
  {
    def: { name: "list_dir", description: "Daftar isi folder workspace.", parameters: obj({ path: str("path relatif, default .") }) },
    run(a, ctx) {
      const p = inWorkspace(ctx, a.path || ".");
      if (!existsSync(p)) return "tidak ada";
      return readdirSync(p)
        .filter((n) => n !== ".pralite" && n !== "node_modules" && n !== ".git")
        .map((n) => (statSync(resolve(p, n)).isDirectory() ? n + "/" : n))
        .join("\n");
    },
  },
];

const shellTool: Tool = {
  def: {
    name: "shell",
    description: "Jalankan perintah shell di workspace (PowerShell di Windows, sh di Unix). Untuk build/test/verifikasi.",
    parameters: obj({ command: str("perintah") }, ["command"]),
  },
  sideEffect: true,
  async run(a, ctx) {
    return runShell(a.command, ctx.cfg.workspace, ctx.cfg.tools.shellTimeoutMs, ctx.signal).then((r) => clip(`exit=${r.code}\n${r.out}`));
  },
};

export async function runShell(command: string, cwd: string, timeoutMs: number, signal?: AbortSignal) {
  const cmd = process.platform === "win32" ? ["powershell", "-NoProfile", "-NonInteractive", "-Command", command] : ["sh", "-c", command];
  const p = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const kill = () => { try { p.kill(); } catch {} };
  const t = setTimeout(kill, timeoutMs);
  signal?.addEventListener("abort", kill, { once: true });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  const code = await p.exited;
  clearTimeout(t);
  return { code, out: (out + (err ? `\n[stderr]\n${err}` : "")).trim() };
}

const goalCompleteTool: Tool = {
  def: {
    name: "goal_complete",
    description: "Putusan evaluasi: apakah kriteria goal sudah terpenuhi. Kalau belum, buat bead baru untuk kekurangannya SEBELUM memanggil ini dengan met=false.",
    parameters: obj({ met: { type: "boolean" }, reason: str("alasan dengan bukti") }, ["met", "reason"]),
  },
  run(a, ctx) {
    ctx.verdict = { met: !!a.met, reason: String(a.reason ?? "") };
    return "dicatat";
  },
};

/** Validasi argumen terhadap JSON Schema sederhana (required, tipe, enum, field tak dikenal). */
export function validateArgs(schema: any, a: any): string | null {
  if (typeof a !== "object" || a === null || Array.isArray(a)) return "argumen harus berupa object";
  for (const r of schema?.required ?? []) if (a[r] === undefined || a[r] === null) return `field wajib '${r}' tidak ada`;
  for (const [k, v] of Object.entries(a)) {
    const p = schema?.properties?.[k];
    if (!p) {
      if (schema?.additionalProperties === false) return `field tidak dikenal '${k}'`;
      continue;
    }
    if (v === undefined || v === null) continue;
    const ok = p.type === "string" ? typeof v === "string" : p.type === "number" ? typeof v === "number" : p.type === "boolean" ? typeof v === "boolean"
      : p.type === "array" ? Array.isArray(v) : p.type === "object" ? typeof v === "object" : true;
    if (!ok) return `field '${k}' harus bertipe ${p.type}`;
    if (p.enum && !p.enum.includes(v)) return `field '${k}' harus salah satu dari ${p.enum.join(", ")}`;
  }
  return null;
}

export type Toolset = "plan" | "work" | "review" | "followup";

export function toolsFor(kind: Toolset, cfg: Config): Tool[] {
  const ws = [...fsTools, ...(cfg.tools.shell ? [shellTool] : [])];
  switch (kind) {
    case "plan":
      return [...beadTools.filter((t) => ["bead_create", "bead_list", "bead_dep_add"].includes(t.def.name)), ...memoryTools, fsTools[0], fsTools[2]];
    case "work":
      return [...beadTools, ...memoryTools, ...followupTools, ...ws];
    case "review":
      return [...beadTools.filter((t) => ["bead_create", "bead_list", "bead_show"].includes(t.def.name)), ...memoryTools, ...ws, goalCompleteTool];
    case "followup":
      return [...beadTools, ...memoryTools, ...followupTools, ...ws];
  }
}
