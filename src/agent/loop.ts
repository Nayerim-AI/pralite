/**
 * Agent loop: LLM → tool call → observasi → ulangi.
 * Setiap langkah: pesan disimpan ke SQLite, checkpoint ditulis, heartbeat diperbarui
 * → kalau proses mati/macet, watcher bisa melanjutkan run dari titik terakhir.
 */
import { now, shortId } from "../db.ts";
import type { Harness } from "../harness.ts";
import { contextBudget, estimateTokens } from "../memory.ts";
import { parsePick } from "../providers/index.ts";
import type { Msg } from "../providers/types.ts";
import { toolsFor, validateArgs, type ToolCtx, type Toolset } from "./tools.ts";

export interface RunSpec {
  kind: "plan" | "work" | "review" | "followup" | "heartbeat" | "chat";
  toolset: Toolset;
  system: string;
  /** pesan user pertama (run baru) */
  prompt: string;
  goalId?: string;
  epicId?: string;
  beadId?: string;
  /** lanjutkan run yang terputus (prompt dipakai sebagai pesan lanjutan kalau diisi) */
  resumeRunId?: string;
  maxSteps?: number;
}

export interface RunResult {
  runId: string;
  status: "done" | "failed" | "stalled" | "aborted";
  text: string;
  verdict?: { met: boolean; reason: string };
  error?: string;
}

export function loadMessages(h: Harness, runId: string): Msg[] {
  return (h.db.query("SELECT body FROM messages WHERE run_id=? AND compacted=0 ORDER BY (summary_of IS NULL), id").all(runId) as any[]).map((r) =>
    JSON.parse(r.body),
  );
}

function addMessage(h: Harness, runId: string, m: Msg, summaryOf?: string) {
  h.db.query("INSERT INTO messages (run_id,role,body,summary_of,created_at) VALUES (?,?,?,?,?)").run(runId, m.role, JSON.stringify(m), summaryOf ?? null, now());
}

/** Kompaksi history saat melewati jatah: ringkas pesan lama, simpan lineage, pesan asli tidak dihapus. */
async function maybeCompact(h: Harness, runId: string, system: string, signal: AbortSignal) {
  const rows = h.db.query("SELECT id, body FROM messages WHERE run_id=? AND compacted=0 ORDER BY (summary_of IS NULL), id").all(runId) as { id: number; body: string }[];
  const budget = contextBudget(h.cfg).history;
  const used = rows.reduce((s, r) => s + estimateTokens(r.body), 0);
  const keep = h.cfg.memory.keepRecent;
  if (used <= budget * h.cfg.memory.compactAt || rows.length <= keep + 2) return;
  let cut = rows.length - keep;
  // jangan memisahkan tool call dari hasilnya
  while (cut > 1 && JSON.parse(rows[cut].body).role === "tool") cut--;
  const old = rows.slice(0, cut);
  const transcript = old.map((r) => {
    const m = JSON.parse(r.body) as Msg;
    if (m.role === "tool") return `[tool ${m.name}] ${m.content.slice(0, 1500)}`;
    if (m.role === "assistant") return `[assistant] ${m.content}${m.toolCalls?.length ? ` → ${m.toolCalls.map((c) => `${c.name}(${c.args.slice(0, 300)})`).join(", ")}` : ""}`;
    return `[user] ${m.content}`;
  }).join("\n");
  const res = await h.provider.chat({
    system: "Kamu meringkas riwayat kerja agen. Pertahankan: keputusan, file yang diubah, hasil perintah penting, error, apa yang sudah selesai dan langkah berikutnya. Maksimal 400 kata.",
    messages: [{ role: "user", content: transcript.slice(-contextBudget(h.cfg).history * 4) }],
    tools: [],
    sessionId: runId,
    signal,
  });
  const lineage = `${old[0].id}-${old[old.length - 1].id}`;
  h.db.transaction(() => {
    h.db.query(`UPDATE messages SET compacted=1 WHERE run_id=? AND id IN (${old.map((r) => r.id).join(",")})`).run(runId);
    addMessage(h, runId, { role: "user", content: `[Ringkasan konteks sebelumnya — lineage pesan #${lineage}]\n${res.text}` }, lineage);
  })();
  h.bus.emit("context.compacted", { run_id: runId }, { before: used, messages: old.length, lineage });
}

export async function runAgent(h: Harness, spec: RunSpec): Promise<RunResult> {
  const cfg = h.cfg;
  let runId = spec.resumeRunId;
  if (runId) {
    const prev = h.db.query("SELECT * FROM runs WHERE id=?").get(runId) as any;
    h.db.query("UPDATE runs SET status='running', attempt=attempt+1, heartbeat_at=?, progress_at=?, error=NULL, ended_at=NULL WHERE id=?").run(Date.now(), Date.now(), runId);
    // tool call yang terputus di tengah: beri hasil sintetis agar agen memverifikasi dulu
    const msgs = loadMessages(h, runId);
    const last = msgs[msgs.length - 1];
    if (last?.role === "assistant" && last.toolCalls?.length)
      for (const c of last.toolCalls)
        addMessage(h, runId, { role: "tool", toolCallId: c.id, name: c.name, content: "[harness] proses terputus sebelum hasil tool tercatat — verifikasi dulu efeknya sebelum mengulang." });
    addMessage(h, runId, {
      role: "user",
      content: spec.prompt || `[harness] Run ini dilanjutkan setelah terputus (status sebelumnya: ${prev?.status}, langkah ${prev?.step}). Checkpoint: ${prev?.checkpoint ?? "-"}. Lanjutkan dari langkah terakhir, jangan ulangi pekerjaan yang sudah selesai.`,
    });
    h.bus.emit("run.resumed", { run_id: runId, goal_id: spec.goalId, bead_id: spec.beadId }, { attempt: (prev?.attempt ?? 1) + 1 });
  } else {
    runId = shortId("run");
    h.db
      .query("INSERT INTO runs (id,goal_id,bead_id,kind,status,started_at,heartbeat_at,progress_at) VALUES (?,?,?,?, 'running', ?, ?, ?)")
      .run(runId, spec.goalId ?? null, spec.beadId ?? null, spec.kind, now(), Date.now(), Date.now());
    addMessage(h, runId, { role: "user", content: spec.prompt });
    h.bus.emit("run.started", { run_id: runId, goal_id: spec.goalId, bead_id: spec.beadId }, { kind: spec.kind });
  }

  const ref = { run_id: runId, goal_id: spec.goalId, bead_id: spec.beadId };
  const controller = new AbortController();
  h.aborts.set(runId, controller);
  const hb = setInterval(() => h.db.query("UPDATE runs SET heartbeat_at=? WHERE id=?").run(Date.now(), runId), cfg.watcher.heartbeatMs);
  const tools = toolsFor(spec.toolset, cfg);
  const ctx: ToolCtx = {
    cfg, beads: h.beads, memory: h.memory, followups: h.followups,
    goalId: spec.goalId, epicId: spec.epicId, beadId: spec.beadId, signal: controller.signal,
  };
  const finish = (status: RunResult["status"], text: string, error?: string): RunResult => {
    h.db.query("UPDATE runs SET status=?, error=?, ended_at=? WHERE id=?").run(status, error ?? null, now(), runId);
    h.bus.emit(`run.${status}`, ref, { text: text.slice(0, 1000), error });
    return { runId: runId!, status, text, verdict: ctx.verdict, error };
  };

  try {
    let step = (h.db.query("SELECT step FROM runs WHERE id=?").get(runId) as any)?.step ?? 0;
    const maxSteps = step + (spec.maxSteps ?? cfg.goal.maxStepsPerRun);
    while (step < maxSteps) {
      if (controller.signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      await maybeCompact(h, runId, spec.system, controller.signal);
      // instruksi user yang masuk saat run berjalan
      const notes = spec.goalId ? h.inbox.get(spec.goalId) : undefined;
      if (notes?.length) {
        h.inbox.delete(spec.goalId!);
        for (const t of notes) addMessage(h, runId, { role: "user", content: `[instruksi user] ${t}` });
      }
      const goalModel = spec.goalId ? (h.db.query("SELECT model FROM goals WHERE id=?").get(spec.goalId) as any)?.model : null;
      const res = await h.provider.chat({
        system: spec.system,
        messages: loadMessages(h, runId),
        tools: tools.map((t) => t.def),
        sessionId: runId,
        signal: controller.signal,
      }, parsePick(goalModel) ?? h.provider.preferred);
      step++;
      h.db.query("UPDATE runs SET tokens_in=tokens_in+?, tokens_out=tokens_out+?, provider=?, model=?, step=?, progress_at=? WHERE id=?")
        .run(res.usage.input, res.usage.output, res.provider, res.model, step, Date.now(), runId);
      if (spec.goalId)
        h.db.query("UPDATE goals SET used_tokens=used_tokens+?, updated_at=? WHERE id=?").run(res.usage.input + res.usage.output, now(), spec.goalId);
      addMessage(h, runId, { role: "assistant", content: res.text, ...(res.toolCalls.length ? { toolCalls: res.toolCalls } : {}), ...(res.raw ? { raw: res.raw } : {}) });
      h.bus.emit("llm.response", ref, { step, text: res.text.slice(0, 600), tools: res.toolCalls.map((c) => c.name), usage: res.usage, provider: res.provider, model: res.model });

      if (!res.toolCalls.length) return finish("done", res.text);

      for (const call of res.toolCalls) {
        const tool = tools.find((t) => t.def.name === call.name);
        let out: string;
        let ok = true;
        h.bus.emit("tool.start", ref, { name: call.name, args: call.args.slice(0, 400) });
        try {
          if (!tool) throw new Error(`tool tidak dikenal: ${call.name}`);
          const args = call.args ? JSON.parse(call.args) : {};
          const invalid = validateArgs(tool.def.parameters, args);
          if (invalid) throw new Error(`argumen tidak valid: ${invalid}`);
          for (const hook of h.hooks.beforeTool) await hook({ ...ref, tool: call.name, args });
          out = await tool.run(args, ctx);
          for (const hook of h.hooks.afterTool) await hook({ ...ref, tool: call.name, args, result: out });
        } catch (e: any) {
          if (e?.name === "AbortError") throw e;
          ok = false;
          out = `ERROR: ${e?.message ?? e}`;
        }
        addMessage(h, runId, { role: "tool", toolCallId: call.id, name: call.name, content: out });
        h.db.query("UPDATE runs SET progress_at=? WHERE id=?").run(Date.now(), runId);
        h.bus.emit("tool.end", ref, { name: call.name, ok, result: out.slice(0, 400) });
      }
      const bead = spec.beadId ? h.beads.get(spec.beadId) : undefined;
      const checkpoint = JSON.stringify({
        step,
        at: now(),
        lastTools: res.toolCalls.map((c) => c.name),
        bead: bead ? { id: bead.id, status: bead.status } : undefined,
        note: res.text.slice(0, 300),
      });
      h.db.query("UPDATE runs SET checkpoint=?, heartbeat_at=? WHERE id=?").run(checkpoint, Date.now(), runId);
      if (ctx.verdict && spec.kind === "review") return finish("done", ctx.verdict.reason);
    }
    return finish("failed", "", `batas ${spec.maxSteps ?? cfg.goal.maxStepsPerRun} langkah tercapai`);
  } catch (e: any) {
    if (e?.name === "AbortError" || controller.signal.aborted) {
      const reason = controller.signal.reason === "stall" ? "stalled" : "aborted";
      return finish(reason, "", String(controller.signal.reason ?? "aborted"));
    }
    return finish("failed", "", e?.message ?? String(e));
  } finally {
    clearInterval(hb);
    h.aborts.delete(runId);
  }
}
