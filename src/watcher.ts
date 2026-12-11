/**
 * Watcher: tahu progres agen dan melanjutkannya.
 * - Saat start: run yang masih "running" tapi prosesnya sudah mati → "interrupted".
 * - Tiap tick:
 *    · run tanpa progres > stallMs → abort("stall") → goal loop melanjutkan run itu dari checkpoint
 *    · run milik proses mati (heartbeat basi) → "interrupted"
 *    · goal "active" yang tidak dipegang proses mana pun (lease habis) → dilanjutkan di sini
 *    · goal waiting/needs_review yang sekarang punya bead ready → diaktifkan lagi; yang terhenti di langkah blocked
 *      tanpa pertanyaan → dibuatkan pertanyaan untuk user (eskalasi)
 *    · goal waiting dengan wake_at yang sudah lewat (provider kena limit) → diaktifkan lagi
 * - fs.watch .beads/: perubahan dari luar (bd, editor, git pull, kanban) → reload + wake.
 */
import { watch, type FSWatcher } from "node:fs";
import type { Harness } from "./harness.ts";

export class Watcher {
  private timer?: ReturnType<typeof setInterval>;
  private fsw?: FSWatcher;
  private lookFsw?: FSWatcher;
  private debounce?: ReturnType<typeof setTimeout>;
  private lookDebounce?: ReturnType<typeof setTimeout>;
  constructor(private h: Harness) {}

  start() {
    this.recover();
    this.timer = setInterval(() => this.tick().catch((e) => this.h.bus.emit("watcher.error", {}, { error: String(e) })), this.h.cfg.watcher.tickMs);
    try {
      this.fsw = watch(this.h.beads.dir, () => {
        clearTimeout(this.debounce);
        this.debounce = setTimeout(() => {
          if (this.h.beads.reloadIfChanged()) {
            this.h.bus.emit("beads.changed", {}, { source: "external" });
            this.wakeGoals();
          }
        }, 300);
      });
    } catch {}
    try {
      this.lookFsw = watch(this.h.cfg.dataDir, (_ev, filename) => {
        if (filename && !/^(settings\.json|themes|layouts|mods)/.test(String(filename))) return;
        clearTimeout(this.lookDebounce);
        this.lookDebounce = setTimeout(() => this.h.syncSettings(), 250);
      });
    } catch {}
    this.h.bus.emit("watcher.started", {}, { owner: this.h.owner });
    void this.tick();
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this.debounce);
    clearTimeout(this.lookDebounce);
    this.fsw?.close();
    this.lookFsw?.close();
  }

  /** Run "running" yang heartbeat-nya basi = prosesnya mati → interrupted */
  recover() {
    const dead = Date.now() - this.h.cfg.watcher.heartbeatMs * 3;
    const rows = this.h.db.query("SELECT id, goal_id, bead_id FROM runs WHERE status='running' AND heartbeat_at < ?").all(dead) as any[];
    for (const r of rows) {
      if (this.h.aborts.has(r.id)) continue;
      this.h.db.query("UPDATE runs SET status='interrupted', error='proses berhenti' WHERE id=?").run(r.id);
      this.h.bus.emit("run.interrupted", { run_id: r.id, goal_id: r.goal_id, bead_id: r.bead_id });
    }
    return rows.length;
  }

  async tick() {
    const h = this.h;
    const t = Date.now();
    // 1. macet: tidak ada progres terlalu lama
    for (const r of h.db.query("SELECT id, goal_id, bead_id, progress_at FROM runs WHERE status='running' AND progress_at < ?").all(t - h.cfg.watcher.stallMs) as any[]) {
      const ctl = h.aborts.get(r.id);
      // sedang menunggu model (mis. effort xhigh berpikir lama): pakai batas llmStallMs, bukan stallMs
      const waitingLlm = h.llmInflight.get(r.id);
      if (waitingLlm && t - waitingLlm < (h.cfg.watcher.llmStallMs ?? 900_000)) continue;
      if (ctl && !ctl.signal.aborted) {
        h.bus.emit("run.stall_detected", { run_id: r.id, goal_id: r.goal_id, bead_id: r.bead_id }, { idleMs: t - r.progress_at });
        ctl.abort("stall");
      }
    }
    // 2. proses lain mati
    this.recover();
    // 3a. goal yang ditunda (provider kena limit / gangguan) dan waktunya sudah tiba → bangunkan
    h.goals.wakeDue(t);
    // 3. goal aktif tanpa pemilik → lanjutkan
    for (const g of h.db.query("SELECT id FROM goals WHERE status='active' AND (owner IS NULL OR lease_until < ?)").all(t) as any[]) {
      if (!h.goals.isRunningHere(g.id)) {
        h.bus.emit("goal.picked_up", { goal_id: g.id });
        void h.goals.start(g.id);
      }
    }
    h.syncSettings();
    // 4. bead berubah dari luar
    if (h.beads.reloadIfChanged()) {
      h.bus.emit("beads.changed", {}, { source: "external" });
      this.wakeGoals();
    }
  }

  /** Goal yang menunggu tapi sekarang punya bead ready (mis. user memindahkan kartu di kanban) → aktif lagi. */
  wakeGoals() {
    const h = this.h;
    for (const g of h.db.query("SELECT id, epic_id, status, question FROM goals WHERE status IN ('waiting','needs_review')").all() as any[]) {
      const kids = h.beads.children(g.epic_id);
      const hasWork = h.beads.ready(g.epic_id).length > 0 || kids.some((b) => b.status === "in_progress");
      if (hasWork) {
        h.goals.setStatus(g.id, "active");
        void h.goals.start(g.id);
      } else if (g.status === "needs_review" && !g.question && !h.followups.pending(g.id).length) {
        // goal lama yang terhenti di langkah blocked tanpa pertanyaan → eskalasikan sebagai pertanyaan
        try { h.goals.ensureQuestion(g.id); } catch {}
      }
    }
  }
}
