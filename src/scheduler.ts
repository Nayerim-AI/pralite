/**
 * Scheduler follow-up & heartbeat.
 * - Follow-up jatuh tempo:
 *    · bead yang menunggu (blocked) dibuka lagi + catatan follow-up
 *    · follow-up goal tanpa bead → jadi bead baru di goal itu
 *    · goal dibangunkan (waiting → active)
 *    · follow-up tanpa goal → satu run "followup" mandiri
 * - Heartbeat (opsional, heartbeat.everyMin > 0): baca HEARTBEAT.md tiap N menit;
 *   kalau agen menjawab HEARTBEAT_OK, run-nya dibuang (tidak menambah riwayat).
 */
import { maybeMaintain } from "./maintenance.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runAgent } from "./agent/loop.ts";
import type { Harness } from "./harness.ts";

export class Scheduler {
  private timer?: ReturnType<typeof setInterval>;
  private lastHeartbeat = Date.now();
  private busy = false;
  constructor(private h: Harness) {}

  start() {
    this.timer = setInterval(() => void this.tick(), this.h.cfg.watcher.tickMs);
  }
  stop() {
    clearInterval(this.timer);
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.fireDue();
      await this.heartbeat();
      try {
        maybeMaintain(this.h);
      } catch (e: any) {
        this.h.bus.emit("maintenance.error", {}, { error: e?.message ?? String(e) });
      }
    } catch (e) {
      this.h.bus.emit("scheduler.error", {}, { error: String(e) });
    } finally {
      this.busy = false;
    }
  }

  async fireDue() {
    const h = this.h;
    for (const f of h.followups.due()) {
      if (!h.followups.markFired(f.id)) continue; // sudah diambil proses lain
      h.bus.emit("followup.fired", { goal_id: f.goal_id, bead_id: f.bead_id }, { id: f.id, note: f.note });
      const found = f.goal_id ? h.goals.get(f.goal_id) : null;
      const goal = found?.status === "cancelled" ? null : found;
      if (found && !goal) continue; // goal dibatalkan: follow-up tidak menghidupkannya lagi
      const bead = f.bead_id ? h.beads.get(f.bead_id) : undefined;
      if (bead && bead.status !== "closed") {
        h.beads.update(bead.id, { status: bead.status === "blocked" ? "open" : bead.status, note: `follow-up ${f.id} jatuh tempo: ${f.note}` });
      } else if (goal) {
        h.beads.create({ title: `Follow-up: ${f.note.slice(0, 80)}`, description: f.note, parent: goal.epic_id, priority: 1, labels: ["followup"] });
      }
      if (goal) {
        if (["waiting", "needs_review", "done"].includes(goal.status)) h.goals.setStatus(goal.id, "active");
        if (goal.status !== "paused") void h.goals.start(goal.id);
      } else {
        runAgent(h, {
          kind: "followup",
          toolset: "followup",
          ...h.goals.prompt("followup"),
          prompt: `Follow-up terjadwal jatuh tempo (${f.id}): ${f.note}`,
          beadId: bead?.id,
        }).catch((e) => h.bus.emit("scheduler.error", {}, { error: `follow-up ${f.id}: ${e?.message ?? e}` }));
      }
    }
  }

  async heartbeat() {
    const h = this.h;
    const every = h.cfg.heartbeat.everyMin;
    if (!every || Date.now() - this.lastHeartbeat < every * 60_000) return;
    this.lastHeartbeat = Date.now();
    const file = join(h.cfg.workspace, "HEARTBEAT.md");
    if (!existsSync(file)) return;
    const r = await runAgent(h, {
      kind: "heartbeat",
      toolset: "followup",
      ...h.goals.prompt("followup"),
      prompt: `Heartbeat. Baca instruksi di bawah dan kerjakan yang perlu. Jangan ulangi tugas lama. Kalau tidak ada yang perlu dilakukan, jawab persis HEARTBEAT_OK.\n\n${readFileSync(file, "utf8")}`,
      maxSteps: 15,
    });
    if (r.status === "done" && r.text.trim().includes("HEARTBEAT_OK")) {
      h.db.query("DELETE FROM messages WHERE run_id=?").run(r.runId);
      h.db.query("DELETE FROM runs WHERE id=?").run(r.runId);
      h.bus.emit("heartbeat.ok", {});
    }
  }
}
