/**
 * Data untuk tampilan notebook (ADE): langkah-langkah agen per bead dan file yang berubah.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, relative } from "node:path";
import type { Harness } from "./harness.ts";
import type { Msg } from "./providers/types.ts";

export interface Step {
  kind: "shell" | "write" | "read" | "tool" | "text" | "user";
  label: string;
  ok?: boolean;
  /** ringkasan hasil: exit code, +baris, dsb. */
  meta?: string;
  detail?: string;
  run_id: string;
  at: string;
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) + `\n…(${s.length - n} karakter lagi)` : s);

/** Langkah agen untuk satu bead (semua run-nya, urut waktu). */
export function beadSteps(h: Harness, beadId: string, limit = 300): Step[] {
  const runs = h.db.query("SELECT id FROM runs WHERE bead_id=? ORDER BY started_at").all(beadId) as { id: string }[];
  const out: Step[] = [];
  for (const r of runs) {
    const rows = h.db.query("SELECT body, created_at FROM messages WHERE run_id=? AND summary_of IS NULL ORDER BY id").all(r.id) as { body: string; created_at: string }[];
    const pending = new Map<string, Step>();
    rows.forEach((row, i) => {
      const m = JSON.parse(row.body) as Msg;
      if (m.role === "user") {
        if (i > 0 && m.content.startsWith("[instruksi user]")) out.push({ kind: "user", label: m.content.replace("[instruksi user] ", ""), run_id: r.id, at: row.created_at });
        return;
      }
      if (m.role === "assistant") {
        if (m.content.trim()) out.push({ kind: "text", label: m.content.trim(), run_id: r.id, at: row.created_at });
        for (const c of m.toolCalls ?? []) {
          let a: any = {};
          try { a = JSON.parse(c.args || "{}"); } catch {}
          const s: Step =
            c.name === "shell" ? { kind: "shell", label: String(a.command ?? ""), run_id: r.id, at: row.created_at }
            : c.name === "write_file" || c.name === "edit_file" ? { kind: "write", label: String(a.path ?? ""), meta: a.content ? `+${String(a.content).split("\n").length}` : undefined, run_id: r.id, at: row.created_at }
            : c.name === "read_file" || c.name === "list_dir" ? { kind: "read", label: `${c.name} ${a.path ?? ""}`, run_id: r.id, at: row.created_at }
            : { kind: "tool", label: `${c.name} ${cut(c.args ?? "", 160)}`, run_id: r.id, at: row.created_at };
          pending.set(c.id, s);
          out.push(s);
        }
        return;
      }
      const s = pending.get(m.toolCallId);
      if (!s) return;
      s.ok = !m.content.startsWith("ERROR:");
      const exit = /^exit=(-?\d+)/.exec(m.content);
      if (exit) { s.meta = `exit ${exit[1]}`; s.ok = exit[1] === "0"; }
      s.detail = cut(m.content, 4000);
    });
  }
  return out.slice(-limit);
}

function git(h: Harness, args: string[]) {
  const p = Bun.spawnSync(["git", ...args], { cwd: h.cfg.workspace, stdout: "pipe", stderr: "pipe" });
  return { ok: p.exitCode === 0, out: p.stdout.toString() };
}

/** Path di dalam workspace (tolak ../ dan path absolut di luar). */
function safePath(h: Harness, p: string) {
  const abs = isAbsolute(p) ? normalize(p) : join(h.cfg.workspace, p);
  const rel = relative(h.cfg.workspace, abs);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("path di luar workspace");
  return { abs, rel: rel.replace(/\\/g, "/") };
}

/** File yang berubah: git status kalau workspace repo git, kalau tidak dari tool write_file agen. */
export function changedFiles(h: Harness): { git: boolean; files: { path: string; status: string }[] } {
  const g = git(h, ["status", "--porcelain=v1", "-uall"]);
  if (g.ok)
    return {
      git: true,
      files: g.out.split("\n").filter(Boolean).map((l) => ({ status: l.slice(0, 2).trim() || "M", path: l.slice(3).replace(/^"|"$/g, "") }))
        .filter((f) => !f.path.startsWith(".pralite/")).slice(0, 300),
    };
  const seen = new Map<string, string>();
  const rows = h.db.query("SELECT body FROM messages WHERE role='assistant' AND body LIKE '%write_file%' ORDER BY id DESC LIMIT 500").all() as { body: string }[];
  for (const r of rows)
    for (const c of (JSON.parse(r.body) as any).toolCalls ?? [])
      if (c.name === "write_file") {
        try {
          const p = JSON.parse(c.args).path;
          if (p && !seen.has(p)) seen.set(p, "A");
        } catch {}
      }
  return { git: false, files: [...seen].map(([path, status]) => ({ path, status })).slice(0, 300) };
}

export function fileDiff(h: Harness, path: string): string {
  const { abs, rel } = safePath(h, path);
  const d = git(h, ["diff", "--no-color", "HEAD", "--", rel]);
  if (d.ok && d.out.trim()) return cut(d.out, 40_000);
  if (!existsSync(abs) || statSync(abs).isDirectory()) return "(file tidak ada)";
  const body = readFileSync(abs, "utf8");
  return cut(body.split("\n").map((l) => "+ " + l).join("\n"), 40_000);
}

/** Lokasi laporan akhir goal di workspace. */
export const hasilPath = (goalId: string) => `hasil/${goalId}.md`;

/**
 * "Hasil" sebuah goal untuk user:
 * - final: laporan akhir (hasil/<goal>.md) kalau sudah ditulis agen
 * - draft: laporan terakhir agen (teks terpanjang yang terbaru) selama goal belum selesai
 * - files: file yang ditulis agen untuk goal ini
 */
export function goalHasil(h: Harness, goalId: string) {
  const ws = h.cfg.workspace;
  const fp = join(ws, hasilPath(goalId));
  const final = existsSync(fp) ? { path: hasilPath(goalId), content: cut(readFileSync(fp, "utf8"), 60_000) } : null;

  const rows = h.db
    .query("SELECT m.body, m.created_at, r.bead_id, r.kind FROM messages m JOIN runs r ON r.id=m.run_id WHERE r.goal_id=? AND m.role='assistant' AND r.kind IN ('work','review') ORDER BY m.id DESC LIMIT 400")
    .all(goalId) as { body: string; created_at: string; bead_id: string | null; kind: string }[];
  let draft: { text: string; bead_id: string | null; at: string } | null = null;
  const files = new Map<string, string | null>();
  for (const r of rows) {
    const m = JSON.parse(r.body) as Extract<Msg, { role: "assistant" }>;
    if (!draft && m.content.trim().length >= 160) draft = { text: m.content.trim(), bead_id: r.bead_id, at: r.created_at };
    for (const c of m.toolCalls ?? [])
      if (c.name === "write_file") {
        try {
          const p = String(JSON.parse(c.args).path ?? "");
          if (p && !files.has(p) && existsSync(isAbsolute(p) ? p : join(ws, p))) files.set(p, r.bead_id);
        } catch {}
      }
  }
  if (final) files.delete(final.path);
  return { final, draft, files: [...files].map(([path, bead_id]) => ({ path, bead_id })) };
}

/** Isi file workspace (untuk pratinjau di dashboard). */
export function readWorkspaceFile(h: Harness, path: string) {
  const { abs, rel } = safePath(h, path);
  if (!existsSync(abs) || statSync(abs).isDirectory()) throw new Error("file tidak ada");
  return { path: rel, content: cut(readFileSync(abs, "utf8"), 80_000) };
}
