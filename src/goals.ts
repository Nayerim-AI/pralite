/**
 * Goals: tujuan jangka panjang + kriteria selesai + budget token.
 * Goal = epic bead; subtugas = child bead. Loop:
 *   plan (pecah jadi bead) → kerjakan bead yang ready satu per satu → evaluasi kriteria
 *   → selesai, atau buat bead baru untuk kekurangannya dan ulangi.
 * Satu goal hanya dipegang satu proses (lease di SQLite), jadi CLI dan server tidak bentrok.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dailyGoalTokens, runAgent, scrubToolMisfire, type RunResult } from "./agent/loop.ts";
import { runShell } from "./agent/tools.ts";
import { hasilPath } from "./notebook.ts";
import type { Bead, Beads } from "./beads.ts";
import type { DB } from "./db.ts";
import { kvGet, kvSet, now, shortId } from "./db.ts";
import type { Harness } from "./harness.ts";
import { contextBudget, fitTokens } from "./memory.ts";
import { HANDOFF } from "./agent/tools.ts";
import { KnowledgeBase } from "./kb.ts";
import { loadProfile, type AskBack, type Profile } from "./profiles.ts";
import { runtimeFacts } from "./sysinfo.ts";
import { isoLocal } from "./time.ts";

export type GoalStatus = "active" | "waiting" | "paused" | "done" | "failed" | "budget_exhausted" | "needs_review" | "cancelled";

export interface Goal {
  id: string;
  title: string;
  criteria: string;
  check_cmd: string | null;
  status: GoalStatus;
  epic_id: string;
  budget_tokens: number;
  used_tokens: number;
  evaluations: number;
  owner: string | null;
  lease_until: number;
  result: string | null;
  last_error: string | null;
  /** override model goal ini: "provider/model" */
  model: string | null;
  /** profile worker (default cfg.goal.defaultProfile) */
  profile: string | null;
  /** asal goal: null (user) | "assistant" (delegasi) */
  origin: string | null;
  /** jumlah langkah selesai saat budget terakhir ditambah (lihat extendBudget) */
  budget_mark?: number;
  /** berapa kali budget ditambah otomatis sejak jatah terakhir dari user */
  auto_extensions?: number;
  used_cost_usd: number;
  budget_usd: number | null;
  /** goal waiting yang dibangunkan otomatis pada waktu ini (mis. setelah provider kena limit) */
  wake_at?: number | null;
  /** pertanyaan terbuka untuk user (JSON GoalQuestion), null kalau tidak ada */
  question?: string | null;
  created_at: string;
  updated_at: string;
}

/** jeda sebelum mencoba lagi setelah provider gagal: limit (kuota) lebih lama dari gangguan sesaat */
export function providerBackoffMs(kind: "limit" | "transient", attempt: number) {
  const base = kind === "limit" ? 10 * 60_000 : 60_000;
  const cap = kind === "limit" ? 2 * 3600_000 : 30 * 60_000;
  return Math.min(cap, base * 2 ** Math.max(0, attempt));
}


/** Pertanyaan agen ke user. Satu goal paling banyak punya satu pertanyaan terbuka (disimpan di goals.question). */
export interface GoalQuestion {
  text: string;
  options?: string[];
  bead_id?: string | null;
  /** agent = dari tool ask_user; auto = dibuat harness saat semua langkah tersisa terblokir */
  source: "agent" | "auto";
  at: number;
}

export function parseQuestion(raw: string | null | undefined): GoalQuestion | null {
  if (!raw) return null;
  try {
    const q = JSON.parse(raw);
    return q && typeof q.text === "string" ? q : null;
  } catch {
    return null;
  }
}

type Emit = (type: string, ref: { goal_id?: string | null; bead_id?: string | null }, data?: unknown) => void;

/**
 * Catat pertanyaan untuk user: bead terkait diblok dengan catatan pertanyaannya, goal.question diisi,
 * event goal.question dikirim (dashboard, Discord, dan asisten/Telegram mengeskalasinya ke user).
 */
export function askQuestion(db: DB, beads: Beads, emit: Emit, goalId: string, q: Omit<GoalQuestion, "at">): GoalQuestion {
  const text = q.text.trim();
  if (!text) throw new Error("pertanyaan kosong");
  const options = (q.options ?? []).map((o) => String(o).trim()).filter(Boolean).slice(0, 5);
  const full: GoalQuestion = { text: text.slice(0, 1500), ...(options.length ? { options } : {}), bead_id: q.bead_id ?? null, source: q.source, at: Date.now() };
  beads.reloadIfChanged();
  if (full.bead_id && beads.get(full.bead_id) && beads.get(full.bead_id)!.status !== "closed")
    beads.update(full.bead_id, { status: "blocked", note: `❓ menunggu jawaban user: ${full.text}` });
  db.query("UPDATE goals SET question=?, updated_at=? WHERE id=?").run(JSON.stringify(full), now(), goalId);
  emit("goal.question", { goal_id: goalId, bead_id: full.bead_id }, full);
  return full;
}

/**
 * Jawab pertanyaan terbuka goal: pertanyaan ditutup, bead yang menunggunya dibuka lagi dengan jawaban di deskripsinya
 * (supaya terbaca agen di run berikutnya). null kalau goal tidak punya pertanyaan terbuka.
 */
export function answerQuestion(db: DB, beads: Beads, emit: Emit, goalId: string, answer: string): { bead?: string; question: GoalQuestion } | null {
  const row = db.query("SELECT question, epic_id FROM goals WHERE id=?").get(goalId) as { question: string | null; epic_id: string } | null;
  const q = parseQuestion(row?.question);
  if (!row || !q) return null;
  db.query("UPDATE goals SET question=NULL, updated_at=? WHERE id=?").run(now(), goalId);
  const qa = `Pertanyaan agen: ${q.text}\nJawaban user: ${answer}`;
  let bead: string | undefined;
  beads.reloadIfChanged(); // instance beads bisa milik proses/worker lain yang belum melihat bead terbaru
  const b = q.bead_id ? beads.get(q.bead_id) : undefined;
  if (b && b.status !== "closed") {
    beads.update(b.id, { status: "open", description: `${b.description ?? ""}\n\n${qa}`.trim(), note: `jawaban user: ${answer}` });
    bead = b.id;
  } else {
    // pertanyaan tingkat goal (mis. dari planner) → jadi langkah prioritas tinggi
    bead = beads.create({ title: `Jawaban user: ${answer.slice(0, 70)}`, description: qa, parent: row.epic_id, priority: 0, labels: ["instruksi"] }).id;
  }
  // langkah lain yang ikut terblokir karena alasan sama juga dibuka lagi supaya bisa memakai jawabannya
  for (const k of beads.children(row.epic_id))
    if (k.id !== bead && k.status === "blocked" && !k.dependencies?.some((d) => d.type === "discovered-from")) beads.update(k.id, { status: "open", note: `dibuka lagi setelah user menjawab: ${answer.slice(0, 200)}` });
  beads.update(row.epic_id, { note: `jawaban user: ${answer}` });
  emit("goal.answered", { goal_id: goalId, bead_id: bead }, { question: q.text, answer });
  return { bead, question: q };
}

/** pilihan jawaban untuk pertanyaan otomatis (goal macet); teksnya dikenali lagi saat user menjawab */
export const STUCK_OPTIONS = { finish: "Cukup, pakai temuan yang ada", retry: "Coba lagi", cancel: "Batalkan" } as const;

/** jawaban atas pertanyaan otomatis yang berarti goal diakhiri, bukan dilanjutkan */
export function stuckChoice(question: string | null | undefined, answer: string): "finish" | "cancel" | null {
  if (parseQuestion(question)?.source !== "auto") return null;
  const t = answer.trim().toLowerCase();
  return t === STUCK_OPTIONS.finish.toLowerCase() ? "finish" : t === STUCK_OPTIONS.cancel.toLowerCase() ? "cancel" : null;
}

/** label epic: tugas ringan = satu langkah, tanpa perencanaan (lihat Goals.create) */
export const LIGHT_LABEL = "ringan";

/** temuan yang sudah ada di langkah-langkah goal: hasil langkah selesai + catatan terakhir langkah yang belum */
export function goalFindings(kids: Bead[]): string {
  return kids
    .map((b) => {
      if (b.status === "closed") return b.close_reason?.trim() ? `• ${b.title}: ${b.close_reason.trim()}` : "";
      // catatan harness ("run … gagal", "gagal/macet 3x") bukan temuan
      const notes = (b.notes ?? "").split(/\n(?=\[\d{4}-)/).map((l) => l.replace(/^\[[^\]]+\]\s*/, "").trim()).filter((l) => l && !/^(run \S+ gagal|gagal\/macet \d+x|❓ menunggu jawaban|jawaban user:|dibuka lagi setelah)/.test(l));
      return notes.length ? `• ${b.title} (belum selesai): ${notes.slice(-3).join(" ")}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * Akhiri goal sekarang juga: langkah tersisa ditutup, follow-up & pertanyaan dibuang. Final, tidak dibangunkan lagi.
 * - cancel → dibatalkan
 * - finish → user sudah cukup: ditandai selesai dengan temuan yang ada (tanpa temuan sama sekali = dibatalkan)
 * Hanya butuh DB, jadi bisa dipakai dari proses lain: run yang sedang jalan dihentikan watcher proses pemiliknya.
 */
export function endGoal(db: DB, beads: Beads, emit: Emit, id: string, how: "cancel" | "finish", reason?: string): "done" | "cancelled" {
  const g = db.query("SELECT status, epic_id FROM goals WHERE id=?").get(id) as { status: string; epic_id: string } | null;
  if (!g) throw new Error(`goal ${id} tidak ada`);
  if (g.status === "done" || g.status === "cancelled") throw new Error(`goal ${id} sudah ${g.status === "done" ? "selesai" : "dibatalkan"}`);
  beads.reloadIfChanged();
  const kids = beads.children(g.epic_id);
  const found = how === "finish" ? goalFindings(kids) : "";
  const status = found ? "done" : "cancelled";
  const why = reason?.trim() || (how === "finish" ? "user merasa cukup" : "dibatalkan user");
  const result = found ? `Dihentikan user sebelum semua langkah selesai. Temuan sejauh ini:\n${found}` : null;
  db.query("UPDATE goals SET status=?, result=COALESCE(?,result), last_error=?, question=NULL, wake_at=NULL, updated_at=? WHERE id=?")
    .run(status, result, found ? null : why, now(), id);
  emit("goal.status", { goal_id: id }, { status, ...(result ? { result } : { last_error: why }) });
  db.query("UPDATE followups SET status='cancelled' WHERE goal_id=? AND status='pending'").run(id);
  const close = found ? `dihentikan: ${why}` : `goal dibatalkan: ${why}`;
  for (const b of kids) if (b.status !== "closed") beads.close(b.id, close);
  if (beads.get(g.epic_id)?.status !== "closed") beads.close(g.epic_id, close);
  emit(found ? "goal.finished_early" : "goal.cancelled", { goal_id: id, bead_id: g.epic_id }, { reason: why });
  return status;
}

/** pertanyaan otomatis saat semua langkah tersisa terblokir tanpa pertanyaan dari agen */
export function autoQuestionText(blocked: Bead[], found = ""): string {
  const lines = blocked.slice(0, 3).map((b) => {
    const note = (b.notes ?? "").split("\n").filter(Boolean).pop()?.replace(/^\[[^\]]+\]\s*/, "") ?? "";
    return `• "${b.title}"${note ? ` — ${note.slice(0, 300)}` : ""}`;
  });
  return `Agen berhenti karena langkah berikut terblokir:\n${lines.join("\n")}${found ? `\n\nYang sudah ketemu:\n${found.length > 700 ? `${found.slice(0, 700).trimEnd()}…` : found}\n` : ""}\nMau dilanjutkan bagaimana? (pilih, atau tulis arahan/info yang kurang)`;
}

/** batas langkah satu run tugas ringan */
const LIGHT_STEPS = 25;
/** run yang mentok batas langkah cukup diulang sekali; setelah itu tanya user, bukan membakar token lagi */
const MAX_STEP_LIMITED = 2;
const STEP_LIMITED = /^batas \d+ langkah tercapai/;
/** catatan harness saat bead ditahan karena gagal berulang (di baris terakhir catatannya) */
const GAVE_UP = /gagal\/macet \d+x[^\n]*$/;

export class Goals {
  private loops = new Map<string, Promise<void>>();
  /** goal yang lease-nya direbut proses lain saat loop lokal masih jalan */
  private lost = new Set<string>();
  /** goal yang sedang antre karena batas goal.maxConcurrent (event goal.queued sekali saja) */
  private queued = new Set<string>();
  /** loop berhenti hanya untuk dimulai lagi (mis. setelah jatah budget ditambah di tengah run) */
  private restart = new Set<string>();
  /** berapa kali berturut-turut goal ditunda karena provider (direset saat ada run yang berhasil) */
  private providerWaits = new Map<string, number>();
  constructor(private h: Harness) {}

  create(input: {
    title: string;
    criteria?: string;
    check_cmd?: string;
    budget_tokens?: number;
    budget_usd?: number;
    status?: GoalStatus;
    profile?: string;
    origin?: string;
    model?: string;
    /** tugas ringan: langsung dikerjakan sebagai satu langkah, tanpa perencanaan */
    light?: boolean;
  }): Goal {
    const id = shortId("goal");
    // salah diagnosis "bead_close tidak tersedia" dari run lama jangan sampai jadi larangan di kriteria goal baru
    const criteria = scrubToolMisfire(input.criteria?.trim() ?? "") || input.title;
    const profile = loadProfile(this.h.cfg, input.profile || this.h.cfg.goal.defaultProfile);
    if (profile.mode !== "worker") throw new Error(`profile "${profile.name}" bukan profile worker`);
    const epic = this.h.beads.create({ title: input.title, description: `Goal ${id}\nKriteria selesai:\n${criteria}`, issue_type: "epic", priority: 1, labels: input.light ? ["goal", LIGHT_LABEL] : ["goal"] });
    if (input.light) this.h.beads.create({ title: input.title, description: criteria === input.title ? "" : criteria, parent: epic.id, priority: 1 });
    this.h.db
      .query("INSERT INTO goals (id,title,criteria,check_cmd,status,epic_id,budget_tokens,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, input.title, criteria, input.check_cmd ?? null, input.status ?? "active", epic.id, input.budget_tokens ?? profile.budgetTokens ?? this.h.cfg.goal.defaultBudgetTokens, now(), now());
    this.h.db.query("UPDATE goals SET profile=?, origin=?, budget_usd=?, model=? WHERE id=?").run(profile.name, input.origin ?? null, input.budget_usd ?? null, input.model || null, id);
    this.h.bus.emit("goal.created", { goal_id: id, bead_id: epic.id }, { title: input.title, profile: profile.name, origin: input.origin });
    return this.get(id)!;
  }

  get(id: string) {
    return this.h.db.query("SELECT * FROM goals WHERE id=?").get(id) as Goal | null;
  }
  list(): Goal[] {
    return this.h.db.query("SELECT * FROM goals ORDER BY created_at DESC").all() as Goal[];
  }
  isRunningHere(id: string) {
    return this.loops.has(id);
  }

  setStatus(id: string, status: GoalStatus, extra: { result?: string; last_error?: string | null } = {}) {
    this.h.db
      .query("UPDATE goals SET status=?, result=COALESCE(?,result), last_error=?, updated_at=?, wake_at=CASE WHEN ?='waiting' THEN wake_at ELSE NULL END WHERE id=?")
      .run(status, extra.result ?? null, extra.last_error ?? null, now(), status, id);
    this.h.bus.emit("goal.status", { goal_id: id }, { status, ...extra });
  }

  pause(id: string) {
    this.setStatus(id, "paused");
    for (const r of this.h.db.query("SELECT id FROM runs WHERE goal_id=? AND status='running'").all(id) as any[]) this.h.aborts.get(r.id)?.abort("paused");
  }

  /**
   * Batalkan goal: hentikan run yang jalan, tutup bead yang tersisa, batalkan follow-up pending.
   * Final — goal yang dibatalkan tidak dibangunkan lagi oleh watcher/scheduler dan tidak bisa dilanjutkan.
   */
  cancel(id: string, reason?: string) {
    return this.end(id, "cancel", reason);
  }

  /** User merasa cukup: hentikan sekarang dan tandai selesai dengan temuan yang sudah ada. */
  finish(id: string, reason?: string) {
    return this.end(id, "finish", reason);
  }

  private end(id: string, how: "cancel" | "finish", reason?: string) {
    endGoal(this.h.db, this.h.beads, (t, r, d) => this.h.bus.emit(t, r, d), id, how, reason);
    this.h.inbox.delete(id);
    for (const r of this.h.db.query("SELECT id FROM runs WHERE goal_id=? AND status='running'").all(id) as any[]) this.h.aborts.get(r.id)?.abort("cancelled");
    return this.get(id)!;
  }

  /** tugas ringan (satu langkah, tanpa perencanaan) */
  isLight(g: Pick<Goal, "epic_id">) {
    return !!this.h.beads.get(g.epic_id)?.labels?.includes(LIGHT_LABEL);
  }

  private mustOpen(id: string) {
    const g = this.get(id);
    if (!g) throw new Error(`goal ${id} tidak ada`);
    if (g.status === "cancelled") throw new Error(`goal ${id} sudah dibatalkan — buat goal baru`);
    return g;
  }

  resume(id: string) {
    const g = this.mustOpen(id);
    if (g.status === "budget_exhausted") {
      // user minta lanjut = setuju satu jatah lagi; batas USD tetap harus dinaikkan manual
      if (g.budget_usd != null && g.used_cost_usd >= g.budget_usd) throw new Error(`batas biaya $${g.budget_usd} tercapai — naikkan dulu (pralite goal budget <id> <token> --usd <x>)`);
      this.addBudget(g, "dilanjutkan user");
    }
    this.h.db.query("UPDATE goals SET evaluations=0 WHERE id=? AND status IN ('needs_review','failed')").run(id);
    this.setStatus(id, "active");
    return this.start(id);
  }

  setModel(id: string, model: string | null) {
    this.h.db.query("UPDATE goals SET model=?, updated_at=? WHERE id=?").run(model || null, now(), id);
    this.h.bus.emit("goal.model", { goal_id: id }, { model });
  }

  /**
   * Instruksi user ke goal. Kalau ada run yang jalan → dibaca di langkah berikutnya.
   * Kalau tidak → jadi bead prioritas tinggi lalu goal dibangunkan.
   */
  /** pertanyaan dari agen (tool ask_user) atau harness */
  ask(id: string, q: Omit<GoalQuestion, "at">) {
    this.mustOpen(id);
    return askQuestion(this.h.db, this.h.beads, (t, r, d) => this.h.bus.emit(t, r, d), id, q);
  }

  instruct(id: string, text: string) {
    const g = this.mustOpen(id);
    const end = stuckChoice(g.question, text);
    if (end) return { mode: end, status: this.end(id, end).status };
    // ada pertanyaan terbuka → instruksi ini jawabannya: bead yang menunggu dibuka lagi, goal dilanjutkan
    const ans = answerQuestion(this.h.db, this.h.beads, (t, r, d) => this.h.bus.emit(t, r, d), id, text);
    if (ans) {
      if (["waiting", "needs_review", "failed", "paused"].includes(g.status)) {
        this.h.db.query("UPDATE goals SET evaluations=0 WHERE id=?").run(id);
        this.setStatus(id, "active");
      }
      if (this.get(id)!.status === "active") void this.start(id);
      return { mode: "answer" as const, bead: ans.bead, question: ans.question.text };
    }
    this.h.beads.update(g.epic_id, { note: `instruksi user: ${text}` });
    const running = this.h.db.query("SELECT id FROM runs WHERE goal_id=? AND status='running'").get(id) as any;
    if (running && this.h.aborts.has(running.id)) {
      this.h.inbox.set(id, [...(this.h.inbox.get(id) ?? []), text]);
      this.h.bus.emit("goal.instruct", { goal_id: id, run_id: running.id }, { text, mode: "inject" });
      return { mode: "inject" as const };
    }
    const b = this.h.beads.create({ title: `Instruksi: ${text.slice(0, 80)}`, description: text, parent: g.epic_id, priority: 0, labels: ["instruksi"] });
    this.h.bus.emit("goal.instruct", { goal_id: id, bead_id: b.id }, { text, mode: "bead" });
    const usdCapped = g.budget_usd != null && g.used_cost_usd >= g.budget_usd;
    if (g.status === "budget_exhausted" && !usdCapped) this.addBudget(g, "instruksi user");
    if (["waiting", "needs_review", "done", "failed"].includes(g.status) || (g.status === "budget_exhausted" && !usdCapped)) {
      this.h.db.query("UPDATE goals SET evaluations=0 WHERE id=?").run(id);
      this.setStatus(id, "active");
    }
    if (this.get(id)!.status === "active") void this.start(id);
    return { mode: "bead" as const, bead: b.id };
  }

  /** Sisipkan langkah (bead) setelah bead `after`; bead yang tadinya menunggu `after` kini menunggu langkah baru. */
  insertStep(id: string, title: string, after?: string) {
    const g = this.mustOpen(id);
    const b = this.h.beads.create({ title, parent: g.epic_id, blocked_by: after ? [after] : [], labels: ["user"] });
    if (after)
      for (const k of this.h.beads.children(g.epic_id))
        if (k.id !== b.id && k.status !== "closed" && k.dependencies?.some((d) => d.type === "blocks" && d.depends_on_id === after)) {
          this.h.beads.removeDep(k.id, after);
          this.h.beads.addDep(k.id, b.id);
        }
    if (g.status === "waiting" || g.status === "done") { this.setStatus(id, "active"); void this.start(id); }
    return b;
  }

  /** tambah satu jatah budget token (defaultBudgetTokens) di atas pemakaian sekarang */
  private addBudget(g: Goal, reason: string, auto = false) {
    const closed = this.h.beads.progress(g.epic_id).closed;
    const to = Math.max(g.budget_tokens, g.used_tokens) + this.h.cfg.goal.defaultBudgetTokens;
    // jatah dari user mereset hitungan tambahan otomatis
    this.h.db.query(`UPDATE goals SET budget_tokens=?, budget_mark=?, auto_extensions=${auto ? "auto_extensions+1" : "0"}, updated_at=? WHERE id=?`).run(to, closed, now(), g.id);
    this.h.bus.emit("goal.budget_extended", { goal_id: g.id }, { from: g.budget_tokens, to, used: g.used_tokens, closed, reason });
  }

  /**
   * Budget token habis: kalau goal masih maju (ada langkah selesai sejak jatah terakhir), tambah satu jatah dan lanjut.
   * Goal yang berputar di tempat tetap berhenti — budget berfungsi sebagai rem untuk goal macet, bukan pemotong goal sehat.
   */
  private extendBudget(g: Goal): boolean {
    if (!this.h.cfg.goal.autoExtendBudget) return false;
    if (g.used_tokens < g.budget_tokens) return false;
    if (g.budget_usd != null && g.used_cost_usd >= g.budget_usd) return false;
    if (this.h.beads.progress(g.epic_id).closed <= (g.budget_mark ?? 0)) return false;
    // tambahan otomatis dibatasi: goal yang terus "maju sedikit" tidak boleh menghabiskan token tanpa batas
    if ((g.auto_extensions ?? 0) >= this.h.cfg.goal.maxBudgetExtensions) return false;
    this.addBudget(g, "masih ada kemajuan", true);
    return true;
  }

  /** budget habis → tambah jatah otomatis kalau masih maju, selain itu budget_exhausted. true = loop harus berhenti */
  private exhausted(g: Goal): boolean {
    const over = this.overBudget(g);
    if (!over || this.extendBudget(g)) return false;
    const capped = (g.auto_extensions ?? 0) >= this.h.cfg.goal.maxBudgetExtensions;
    this.setStatus(g.id, "budget_exhausted", {
      last_error: `${over}${this.h.cfg.goal.autoExtendBudget && g.used_tokens >= g.budget_tokens ? (capped ? ` — sudah ${g.auto_extensions}x ditambah otomatis; klik lanjutkan kalau mau memberi satu jatah lagi` : " — tidak ada langkah yang selesai sejak jatah terakhir; klik lanjutkan untuk memberi satu jatah lagi") : ""}`,
    });
    return true;
  }

  /** batas token harian (goal.dailyTokenLimit) tercapai → goal menunggu dan dicoba lagi sejam kemudian */
  private waitDaily(id: string) {
    const at = Date.now() + 3_600_000;
    this.h.db.query("UPDATE goals SET wake_at=? WHERE id=?").run(at, id);
    this.setStatus(id, "waiting", { last_error: `batas token harian (${this.h.cfg.goal.dailyTokenLimit}) tercapai — dicoba lagi otomatis ${isoLocal(at, this.h.cfg.timezone).slice(11, 16)}` });
    this.h.bus.emit("goal.daily_limit", { goal_id: id }, { limit: this.h.cfg.goal.dailyTokenLimit, wake_at: at });
  }

  setBudget(id: string, tokens: number, usd?: number | null) {
    this.h.db.query("UPDATE goals SET budget_tokens=?, updated_at=? WHERE id=?").run(tokens, now(), id);
    if (usd !== undefined) this.h.db.query("UPDATE goals SET budget_usd=? WHERE id=?").run(usd, id);
    const g = this.get(id);
    if (g?.status === "budget_exhausted" && !this.overBudget(g)) this.setStatus(id, "paused");
  }

  /** alasan budget habis, atau null (token berbobot dan/atau USD) */
  overBudget(g: Goal): string | null {
    if (g.used_tokens >= g.budget_tokens) return `${g.used_tokens}/${g.budget_tokens} token (berbobot) terpakai`;
    if (g.budget_usd != null && g.used_cost_usd >= g.budget_usd) return `$${g.used_cost_usd.toFixed(4)}/$${g.budget_usd} terpakai`;
    return null;
  }

  setProfile(id: string, profile: string) {
    const p = loadProfile(this.h.cfg, profile);
    if (p.mode !== "worker") throw new Error(`profile "${p.name}" bukan profile worker`);
    this.h.db.query("UPDATE goals SET profile=?, updated_at=? WHERE id=?").run(p.name, now(), id);
    this.h.bus.emit("goal.profile", { goal_id: id }, { profile: p.name });
  }

  private acquire(id: string) {
    const t = Date.now();
    const r = this.h.db
      .query("UPDATE goals SET owner=?, lease_until=? WHERE id=? AND (owner IS NULL OR owner=? OR lease_until<?)")
      .run(this.h.owner, t + this.h.cfg.watcher.leaseMs, id, this.h.owner, t);
    return r.changes === 1;
  }
  private release(id: string) {
    this.h.db.query("UPDATE goals SET owner=NULL, lease_until=0 WHERE id=? AND owner=?").run(id, this.h.owner);
  }

  /** Mulai (atau lanjutkan) loop goal di proses ini. Tidak melakukan apa-apa kalau dipegang proses lain. */
  start(id: string): Promise<void> {
    if (this.get(id)?.status === "cancelled") return Promise.resolve();
    const existing = this.loops.get(id);
    if (existing) return existing;
    // batas goal yang jalan bersamaan (hemat token & RAM); sisanya antre — watcher memulai saat ada slot kosong
    const t = Date.now();
    const running = (this.h.db.query("SELECT COUNT(*) n FROM goals WHERE id<>? AND status='active' AND owner IS NOT NULL AND lease_until >= ?").get(id, t) as any).n;
    if (running >= this.h.cfg.goal.maxConcurrent) {
      if (!this.queued.has(id)) {
        this.queued.add(id);
        this.h.bus.emit("goal.queued", { goal_id: id }, { running, max: this.h.cfg.goal.maxConcurrent });
      }
      return Promise.resolve();
    }
    this.queued.delete(id);
    if (!this.acquire(id)) return Promise.resolve();
    this.lost.delete(id);
    const lease = setInterval(() => {
      if (this.acquire(id)) return;
      // lease direbut proses lain (proses ini sempat macet lama) → hentikan pekerjaan lokal supaya tidak dobel
      if (this.lost.has(id)) return;
      this.lost.add(id);
      this.h.bus.emit("goal.lease_lost", { goal_id: id }, { owner: this.h.owner });
      for (const r of this.h.db.query("SELECT id FROM runs WHERE goal_id=? AND status='running'").all(id) as any[]) this.h.aborts.get(r.id)?.abort("lease_lost");
    }, Math.max(1000, this.h.cfg.watcher.leaseMs / 3));
    const p = this.loop(id)
      .catch((e) => { if (this.get(id)?.status !== "cancelled") this.setStatus(id, "failed", { last_error: e?.message ?? String(e) }); })
      .finally(() => {
        clearInterval(lease);
        this.release(id);
        this.lost.delete(id);
        if (this.restart.delete(id) && this.get(id)?.status === "active") queueMicrotask(() => void this.start(id));
        this.loops.delete(id);
        this.h.bus.emit("goal.loop.exit", { goal_id: id }, { status: this.get(id)?.status });
      });
    this.loops.set(id, p);
    return p;
  }

  private async loop(id: string) {
    const h = this.h;
    this.h.bus.emit("goal.loop.start", { goal_id: id });
    while (true) {
      const g = this.get(id);
      if (!g || g.status !== "active") return;
      if (this.lost.has(id)) return; // lease diambil proses lain: jangan kerjakan dobel
      if (this.exhausted(g)) return;
      const lim = this.h.cfg.goal.dailyTokenLimit;
      if (lim && dailyGoalTokens(this.h) >= lim) return this.waitDaily(id);
      h.beads.reloadIfChanged();
      const kids = h.beads.children(g.epic_id);

      if (!kids.length) {
        const r = await this.plan(g);
        if (this.stop(g, r)) return;
        if (!h.beads.children(g.epic_id).length) {
          const stalls = (h.db.query("SELECT COUNT(*) n FROM runs WHERE goal_id=? AND kind='plan' AND status='stalled'").get(id) as any).n;
          if (r.status === "stalled" && stalls < h.cfg.watcher.maxRetriesPerBead) continue; // dilanjutkan dari checkpoint
          const pq = parseQuestion(this.get(id)?.question);
          if (pq) return this.setStatus(id, "needs_review", { last_error: `❓ menunggu jawaban: ${pq.text.slice(0, 400)}` });
          return this.setStatus(id, "needs_review", {
            last_error: r.status === "done" ? "planner selesai tanpa membuat langkah (bead) apa pun — perjelas goal/kriteria lalu klik lanjutkan" : `planner ${r.status === "stalled" ? "macet" : "gagal"}: ${r.error ?? "-"}`,
          });
        }
        continue;
      }

      const next = kids.find((b) => b.status === "in_progress") ?? h.beads.ready(g.epic_id)[0];
      if (next) {
        const r = await this.work(g, next);
        if (r && this.stop(g, r)) return;
        continue;
      }

      // selesai = semua closed, atau sisanya hanya temuan sampingan worker yang blocked (di luar kriteria,
      // mis. butuh izin yang dilarang goal) → tetap dievaluasi; temuan itu masuk laporan sebagai tindak lanjut
      const sideOnly = kids.some((b) => b.status !== "closed") && kids.every((b) => b.status === "closed" || (b.status === "blocked" && this.sideFinding(b, g.epic_id)));
      if (kids.every((b) => b.status === "closed") || (sideOnly && !h.followups.pending(id).length)) {
        // tugas ringan: hasil langkahnya langsung jadi jawaban. Kode & goal ber-check_cmd tetap diperiksa.
        if (this.isLight(g) && !g.check_cmd && g.profile !== "coder") {
          h.beads.close(g.epic_id, "goal tercapai");
          const closed = kids.filter((b) => b.status === "closed");
          return this.setStatus(id, "done", { result: closed.length === 1 ? closed[0].close_reason || closed[0].title : goalFindings(closed) });
        }
        const done = await this.evaluate(g);
        if (done === "stop") return;
        if (done === "retry") continue;
        if (done) {
          h.beads.close(g.epic_id, "goal tercapai");
          return this.setStatus(id, "done", { result: done });
        }
        const evals = (h.db.query("UPDATE goals SET evaluations=evaluations+1 WHERE id=? RETURNING evaluations").get(id) as any).evaluations;
        if (evals >= h.cfg.goal.maxEvaluations) return this.setStatus(id, "needs_review", { last_error: `kriteria belum terpenuhi setelah ${evals} evaluasi` });
        continue;
      }

      // tidak ada yang ready: sisanya blocked
      if (h.followups.pending(id).length) return this.setStatus(id, "waiting");
      // eskalasi: selalu ada pertanyaan yang bisa dijawab user (dashboard / Telegram / Discord)
      const q = parseQuestion(this.get(id)?.question) ?? this.ensureQuestion(id);
      return this.setStatus(id, "needs_review", { last_error: q ? `❓ menunggu jawaban: ${q.text.slice(0, 400)}` : "semua bead tersisa blocked dan tidak ada follow-up — perlu keputusan user" });
    }
  }

  /** Goal berhenti karena langkah terblokir tapi belum ada pertanyaan → buat pertanyaan otomatis dari catatan bead-nya. */
  ensureQuestion(id: string): GoalQuestion | null {
    const g = this.get(id);
    if (!g || parseQuestion(g.question)) return parseQuestion(g?.question);
    const kids = this.h.beads.children(g.epic_id);
    const blocked = kids.filter((b) => b.status === "blocked" && !this.sideFinding(b, g.epic_id));
    if (!blocked.length) return null;
    return this.ask(id, { text: autoQuestionText(blocked, goalFindings(kids.filter((b) => b.status === "closed" || GAVE_UP.test(b.notes ?? "")))), options: Object.values(STUCK_OPTIONS), bead_id: blocked[0].id, source: "auto" });
  }

  /** Bead temuan sampingan worker: dibuat dengan discovered_from bead lain di epic ini (bukan kekurangan dari reviewer). */
  private sideFinding(b: Bead, epicId: string): boolean {
    return !!b.dependencies?.some((d) => d.type === "discovered-from" && d.depends_on_id.startsWith(`${epicId}.`));
  }

  /**
   * true kalau loop harus berhenti: run diabort user, atau provider bermasalah.
   * - belum login / ditolak (auth), atau model dihentikan tanpa pengganti (model) → paused, perlu tindakan user
   * - kena limit / gangguan sesaat → waiting + dibangunkan otomatis (wake_at); run-nya ditandai interrupted
   *   supaya tidak dihitung sebagai kegagalan bead dan dilanjutkan dari titik terakhir
   */
  private stop(g: Goal, r: RunResult): boolean {
    if (r.halt === "daily") {
      this.waitDaily(g.id);
      return true;
    }
    if (r.halt === "budget") {
      // budget habis di tengah run: tambah jatah (masih maju) → loop dimulai lagi & run dilanjutkan dari checkpoint;
      // selain itu budget_exhausted
      const fresh = this.get(g.id);
      if (fresh && !this.exhausted(fresh)) this.restart.add(g.id);
      return true;
    }
    if (r.status === "aborted") return true; // pause / stop dari user
    if (r.status === "done") this.providerWaits.delete(g.id);
    if (r.status !== "failed") return false;
    const kind = r.errorKind ?? (/belum login|login dulu|Tidak ada provider|HTTP 40[13]/i.test(r.error ?? "") ? "auth" : undefined);
    if (kind === "auth") {
      this.setStatus(g.id, "paused", { last_error: `provider belum login / ditolak: ${r.error} — login dulu, lalu klik lanjutkan` });
      return true;
    }
    if (kind === "model") {
      // bukan salah langkahnya: jangan dihitung gagal, lanjut dari titik terakhir setelah user memilih model
      this.h.db.query("UPDATE runs SET status='interrupted' WHERE id=? AND status='failed'").run(r.runId);
      this.setStatus(g.id, "paused", { last_error: `model yang dipilih sudah tidak tersedia: ${(r.error ?? "").slice(0, 300)} — pilih model lain, lalu klik lanjutkan` });
      return true;
    }
    if (kind === "limit" || kind === "transient") {
      const n = this.providerWaits.get(g.id) ?? 0;
      this.providerWaits.set(g.id, n + 1);
      const at = Date.now() + providerBackoffMs(kind, n);
      this.h.db.query("UPDATE runs SET status='interrupted' WHERE id=? AND status='failed'").run(r.runId);
      this.h.db.query("UPDATE goals SET wake_at=? WHERE id=?").run(at, g.id);
      const why = kind === "limit" ? "provider kena batas pemakaian" : "provider sedang bermasalah";
      this.setStatus(g.id, "waiting", { last_error: `${why}: ${(r.error ?? "").slice(0, 300)} — dicoba lagi otomatis ${isoLocal(at, this.h.cfg.timezone).slice(11, 16)}` });
      this.h.bus.emit("goal.provider_wait", { goal_id: g.id, run_id: r.runId }, { kind, wake_at: at, error: r.error });
      return true;
    }
    return false;
  }

  /** goal waiting yang waktu bangunnya sudah lewat → aktif lagi (dipanggil watcher) */
  wakeDue(at = Date.now()) {
    const due = this.h.db.query("SELECT id FROM goals WHERE status='waiting' AND wake_at IS NOT NULL AND wake_at <= ?").all(at) as { id: string }[];
    for (const g of due) {
      this.setStatus(g.id, "active");
      this.h.bus.emit("goal.woke", { goal_id: g.id }, { reason: "wake_at" });
      void this.start(g.id);
    }
    return due.length;
  }

  private resumable(goalId: string, beadId: string | null, kind: string): string | undefined {
    const r = this.h.db
      .query(`SELECT id FROM runs WHERE goal_id=? AND ${beadId ? "bead_id=?" : "bead_id IS NULL"} AND kind=? AND status IN ('interrupted','stalled') ORDER BY started_at DESC LIMIT 1`)
      .get(...([goalId, beadId, kind].filter((x) => x !== null) as string[])) as any;
    return r?.id;
  }

  private async plan(g: Goal) {
    return runAgent(this.h, {
      kind: "plan",
      toolset: "plan",
      goalId: g.id,
      epicId: g.epic_id,
      ...this.prompt("plan", g),
      resumeRunId: this.resumable(g.id, null, "plan"),
      prompt:
        "Pecah goal ini menjadi bead dengan bead_create, SESEDIKIT mungkin: 1 bead kalau bisa dikerjakan sekali jalan, paling banyak 6. " +
        "Jangan membuat bead terpisah untuk mendata, mencatat, memverifikasi, atau menulis laporan — itu bagian dari bead yang mengerjakannya (laporan akhir ditulis pemeriksa). Setiap bead: judul jelas + deskripsi berisi kriteria selesai yang bisa diverifikasi. " +
        "Atur urutan dengan blocked_by (pakai id dari hasil bead_create sebelumnya). Boleh baca file workspace untuk memahami konteks. JANGAN mengerjakan tugasnya sekarang. Akhiri dengan ringkasan rencana.",
      maxSteps: 25,
    });
  }

  private async work(g: Goal, bead: Bead): Promise<RunResult | undefined> {
    const h = this.h;
    // kegagalan sebelum bead terakhir ditahan tidak dihitung lagi: bead yang dibuka lagi (user menjawab "coba lagi",
    // kartu digeser di kanban) dapat jatah percobaan baru, bukan langsung ditahan dengan pertanyaan yang sama
    const gaveUp = `bead:gaveup:${bead.id}`;
    const fails = h.db.query("SELECT error FROM runs WHERE bead_id=? AND kind='work' AND status IN ('failed','stalled') AND started_at > ? ORDER BY started_at")
      .all(bead.id, kvGet(h.db, gaveUp) ?? "") as { error: string | null }[];
    const failures = fails.length;
    const stepLimited = fails.filter((x) => STEP_LIMITED.test(x.error ?? "")).length;
    if (failures >= h.cfg.watcher.maxRetriesPerBead || stepLimited >= MAX_STEP_LIMITED) {
      h.db.query("UPDATE runs SET status='failed' WHERE bead_id=? AND kind='work' AND status='stalled'").run(bead.id);
      kvSet(h.db, gaveUp, now());
      h.beads.update(bead.id, { status: "blocked", note: `gagal/macet ${failures}x — butuh bantuan user` });
      h.bus.emit("bead.gave_up", { goal_id: g.id, bead_id: bead.id }, { failures });
      return;
    }
    if (bead.status !== "in_progress") h.beads.update(bead.id, { status: "in_progress", assignee: "agent" });
    const resume = this.resumable(g.id, bead.id, "work");
    const light = this.isLight(g);
    const r = await runAgent(h, {
      kind: "work",
      toolset: "work",
      goalId: g.id,
      epicId: g.epic_id,
      beadId: bead.id,
      ...this.prompt("work", g, bead),
      resumeRunId: resume,
      prompt: resume
        ? ""
        : `Kerjakan bead ${bead.id}: "${bead.title}".\n${bead.description ?? ""}\n\n` +
          (failures ? `Percobaan sebelumnya berhenti: ${fails[failures - 1].error ?? "-"}. Jangan mulai dari nol: baca catatan bead, kerjakan yang tersisa saja, lewati yang tidak wajib.\n` : "") +
          (light
            ? "Ini tugas ringan: langsung ke intinya dengan langkah sesedikit mungkin. Tanpa file laporan atau catatan inventaris kecuali diminta. Begitu jawabannya cukup, berhenti menggali dan panggil bead_close: `reason` = jawaban lengkap untuk user (kesimpulan dulu, lalu angka/bukti singkat dan saran), karena teks itu yang dikirim ke user.\n"
            : "") +
          "Kerjakan sampai selesai dan verifikasi hasilnya. Selesai → bead_close dengan ringkasan & bukti + handoff (catatan serah-terima untuk bead berikutnya). " +
          "Butuh keputusan/info dari user → ask_user (pertanyaan jelas + pilihan kalau ada), lalu akhiri giliranmu. Tidak bisa lanjut karena hal lain → bead_update status=blocked + alasan. Harus menunggu sesuatu → followup_schedule(block_bead=true). " +
          "Kalau menemukan pekerjaan lain di luar bead ini, buat bead baru dengan discovered_from. Temuan di luar kriteria goal atau yang melanggar batasannya (mis. goal read-only tapi temuan butuh perubahan/restart) jangan dikerjakan: cukup bead_update status=blocked dengan alasan — goal tetap bisa selesai tanpanya dan temuan itu masuk laporan.",
      ...(light ? { maxSteps: Math.min(LIGHT_STEPS, h.cfg.goal.maxStepsPerRun) } : {}),
    });
    const after = h.beads.get(bead.id);
    if (r.status === "done" && after?.status === "in_progress") {
      // agen berhenti tanpa menutup/memblok bead → dorong sekali
      const n = await runAgent(h, {
        kind: "work", toolset: "work", goalId: g.id, epicId: g.epic_id, beadId: bead.id, ...this.prompt("work", g, bead),
        resumeRunId: r.runId, maxSteps: 10,
        prompt: `[harness] Bead ${bead.id} masih in_progress. Kalau sudah selesai, panggil bead_close dengan bukti. Kalau belum, lanjutkan; kalau tidak bisa, bead_update status=blocked dengan alasan.`,
      });
      if (h.beads.get(bead.id)?.status === "in_progress" && n.status === "done")
        h.beads.update(bead.id, { status: "blocked", note: `agen berhenti tanpa menutup bead: ${n.text.slice(0, 300)}` });
      return n;
    }
    if (r.status === "failed") h.beads.update(bead.id, { note: `run ${r.runId} gagal: ${r.error}` });
    return r;
  }

  /** return: ringkasan kalau goal tercapai, false kalau belum, "stop" kalau harus berhenti, "retry" kalau evaluasi perlu diulang */
  private async evaluate(g: Goal): Promise<string | false | "stop" | "retry"> {
    const h = this.h;
    let check = "";
    let checkOk = true;
    if (g.check_cmd) {
      const r = await runShell(g.check_cmd, h.cfg.workspace, h.cfg.tools.shellTimeoutMs, undefined, h.cfg);
      checkOk = r.code === 0;
      check = `Hasil perintah cek \`${g.check_cmd}\`: exit=${r.code}\n${r.out.slice(-3000)}`;
      h.bus.emit("goal.check", { goal_id: g.id }, { ok: checkOk, code: r.code });
    }
    const before = h.beads.children(g.epic_id).length;
    const side = h.beads.children(g.epic_id).filter((b) => b.status === "blocked");
    // coder → reviewer: evaluasi dikerjakan profile reviewer (tanpa shell, tidak mengedit kode)
    const reviewer = h.cfg.goal.reviewProfile ?? g.profile ?? h.cfg.goal.defaultProfile;
    const r = await runAgent(h, {
      kind: "review",
      toolset: "review",
      goalId: g.id,
      epicId: g.epic_id,
      ...this.prompt("review", g, undefined, reviewer),
      resumeRunId: this.resumable(g.id, null, "review"),
      prompt:
        `${side.length ? `Semua bead goal ini sudah closed, kecuali temuan sampingan yang blocked (${side.map((b) => b.id).join(", ")}) — itu di luar kriteria: jangan tahan goal karenanya, cantumkan sebagai tindak lanjut/rekomendasi di laporan.` : "Semua bead goal ini sudah closed."} Evaluasi apakah KRITERIA GOAL benar-benar terpenuhi (periksa file / jalankan perintah bila perlu).\n${check}\n\n` +
        "Kalau belum terpenuhi: buat bead baru untuk setiap kekurangan, lalu goal_complete(met=false).\n" +
        `Kalau terpenuhi: TULIS HASIL AKHIR untuk user ke file \`${hasilPath(g.id)}\` dengan write_report — markdown, langsung menjawab goal ` +
        "(jawaban/temuan utama di atas, lalu rincian, sumber/bukti dan lokasi file hasil kerja lain). Baca ulang filenya, lalu goal_complete(met=true) dengan ringkasan 1–2 kalimat.",
      maxSteps: 20,
    });
    if (this.stop(g, r)) return "stop";
    // evaluasi yang macet/gagal bukan berarti kriteria belum terpenuhi: jangan bikin bead "kekurangan" dari pesan error
    if (r.status === "stalled") {
      const stalls = (h.db.query("SELECT COUNT(*) n FROM runs WHERE goal_id=? AND kind='review' AND status='stalled'").get(g.id) as any).n;
      if (stalls < h.cfg.watcher.maxRetriesPerBead) return "retry";
    }
    if (r.status !== "done") {
      this.setStatus(g.id, "needs_review", { last_error: `pemeriksaan hasil ${r.status === "stalled" ? "macet berulang" : "gagal"}: ${r.error ?? "-"} — klik lanjutkan untuk mencoba lagi` });
      return "stop";
    }
    if (!r.verdict) {
      // reviewer berhenti tanpa keputusan → minta sekali lagi secara eksplisit
      const n = await runAgent(h, {
        kind: "review", toolset: "review", goalId: g.id, epicId: g.epic_id, ...this.prompt("review", g, undefined, reviewer),
        resumeRunId: r.runId, maxSteps: 6,
        prompt: "[harness] Kamu belum memberi keputusan. Panggil goal_complete sekarang: met=true (setelah hasil akhir ditulis) atau met=false (setelah bead kekurangan dibuat).",
      });
      if (this.stop(g, n)) return "stop";
      if (n.verdict) r.verdict = n.verdict;
    }
    const met = !!r.verdict?.met && checkOk;
    if (met) return r.verdict!.reason;
    if (h.beads.children(g.epic_id).length === before)
      h.beads.create({
        title: checkOk ? "Lengkapi kekurangan goal" : `Perbaiki sampai cek lulus: ${g.check_cmd}`,
        description: r.verdict?.reason ?? (r.text.trim() || check.slice(0, 1500) || "reviewer tidak memberi keputusan — periksa ulang kriteria goal"),
        parent: g.epic_id,
        priority: 1,
      });
    return false;
  }

  /**
   * System prompt dengan alokasi context: system / memori / brief.
   * Urutan dari yang paling stabil (persona + aturan + AGENTS.md + memori) ke yang paling sering berubah
   * (brief goal/bead + waktu). `stableChars` menandai batasnya → breakpoint cache di provider.
   */
  prompt(kind: "plan" | "work" | "review" | "followup", g?: Goal, bead?: Bead, profileName?: string): { system: string; systemStableChars: number; profile: string } {
    const h = this.h;
    const b = contextBudget(h.cfg);
    const profile = loadProfile(h.cfg, profileName ?? g?.profile ?? h.cfg.goal.defaultProfile);
    const agentsMd = join(h.cfg.workspace, "AGENTS.md");
    const base = [
      `Kamu agen otonom di Pralite. Mode: ${kind}. Profile: ${profile.name}. Workspace: ${h.cfg.workspace} (${process.platform}).`,
      profile.persona,
      "Aturan:",
      "- Fokus pada satu bead. Catat progres penting dengan bead_update(note).",
      "- Tool bead_* (bead_create/bead_update/bead_close) selalu tersedia dan wajib dipakai untuk mencatat & menutup bead — abaikan kriteria atau catatan yang bilang sebaliknya.",
      "- Tutup bead hanya setelah hasilnya terverifikasi (jalankan/baca ulang).",
      "- Simpan fakta proyek (project) dan pelajaran profile yang berguna lagi lewat memory_add; worker tidak boleh menulis USER layer. Preferensi/koreksi user hanya dipelajari asisten melalui memory_learn dengan kutipan eksplisit.",
      "- Kalau harus menunggu (build, deploy, balasan orang), gunakan followup_schedule, jangan menunggu aktif.",
      "- Output tool lama bisa dipangkas jadi stub; ambil lagi dengan recall(\"#m<id>\") kalau perlu.",
      askBackRule(profile.askBack),
      "- Workspace dipakai bersama banyak goal. Proyek/aplikasi/game BARU dibuat di foldernya sendiri di dalam workspace (nama pendek huruf kecil, mis. `peluang-kerja/`, `tetris/`) — jangan menaruh file proyek di root workspace, karena bisa menimpa hasil goal lain (index.html, app.js, …). Kalau goal melanjutkan/mengubah proyek yang sudah ada, cari dulu foldernya dan kerjakan di sana. Catatan/laporan lepas taruh di folder `hasil/`. Pengecualian: kriteria/instruksi menyebut lokasi tertentu.",
      "- Kriteria goal ditulis manusia/asisten dan bisa salah menyebut lokasi (mis. menyebut folder workspace sebagai repo kode). Kalau maksudnya jelas dari fakta SISTEM PRALITE di bawah, ikuti maksudnya dan catat koreksinya — jangan diblok hanya karena path di teks kriteria berbeda.",
      "- Jawab dan tulis catatan dalam bahasa Indonesia.",
      "",
      runtimeFacts(h.cfg, "worker"),
      existsSync(agentsMd) ? `\n# AGENTS.md\n${readFileSync(agentsMd, "utf8")}` : "",
    ].join("\n");
    let brief = "";
    if (g) {
      const kids = h.beads.children(g.epic_id);
      const p = h.beads.progress(g.epic_id);
      brief += `# GOAL ${g.id}: ${g.title}\nKriteria selesai:\n${scrubToolMisfire(g.criteria)}\n${g.check_cmd ? `Perintah cek otomatis: ${g.check_cmd}\n` : ""}`;
      brief += `Budget: ${g.used_tokens}/${g.budget_tokens} token${g.budget_usd != null ? ` · $${g.used_cost_usd.toFixed(3)}/$${g.budget_usd}` : ""}. Progres: ${p.closed}/${p.total} bead closed.\n\n## Bead (epic ${g.epic_id})\n`;
      brief += kids.map((k) => `- ${k.id} [${k.status}] p${k.priority} ${k.title}${h.beads.blockers(k).length ? ` (blocked by ${h.beads.blockers(k).map((x) => x.id).join(",")})` : ""}${k.close_reason ? ` → ${k.close_reason.slice(0, 160)}` : ""}`).join("\n") || "(belum ada)";
      // catatan serah-terima dari bead yang sudah selesai (context run lama sudah dibuang)
      const handoffs = kids
        .filter((k) => k.status === "closed" && k.id !== bead?.id)
        .map((k) => ({ k, note: handoffOf(k.notes) }))
        .filter((x) => x.note)
        .slice(-4);
      if (handoffs.length) brief += `\n\n## Catatan serah-terima\n${handoffs.map((x) => `- ${x.k.id} ${x.k.title}: ${x.note!.slice(0, 600)}`).join("\n")}`;
      const fu = h.followups.pending(g.id);
      if (fu.length) brief += `\n\n## Follow-up pending\n${fu.map((f) => `- ${f.id} ${isoLocal(f.due_at, h.cfg.timezone)} ${f.note}`).join("\n")}`;
    }
    if (bead) brief += `\n\n## BEAD AKTIF ${bead.id}\n${bead.title}\n${scrubToolMisfire(bead.description ?? "")}${bead.notes ? `\nCatatan:\n${scrubToolMisfire(bead.notes.slice(-2000))}` : ""}`;
    brief += `\n\nWaktu sekarang: ${isoLocal(Date.now(), h.cfg.timezone)}`;
    const kb = new KnowledgeBase(h.cfg).renderPrompt();
    const stable = `${fitTokens(base, b.system)}\n\n# MEMORI\n${fitTokens(h.memory.forProfile(profile.name).renderPrompt(), b.memory)}\n\n${kb ? `${fitTokens(kb, 600)}\n\n` : ""}`;
    return { system: stable + fitTokens(brief, b.brief), systemStableChars: stable.length, profile: profile.name };
  }

  /** kompatibilitas: system prompt saja */
  system(kind: "plan" | "work" | "review" | "followup", g?: Goal, bead?: Bead): string {
    return this.prompt(kind, g, bead).system;
  }
}

function handoffOf(notes?: string) {
  if (!notes) return undefined;
  const i = notes.lastIndexOf(HANDOFF);
  return i < 0 ? undefined : notes.slice(i + HANDOFF.length).trim();
}

function askBackRule(a: AskBack) {
  if (a === "always") return "- Kalau ada keputusan yang belum jelas, JANGAN menebak: tanya user dengan ask_user (pertanyaan jelas + pilihan), lalu akhiri giliranmu.";
  if (a === "never") return "- Jangan menunggu user: ambil keputusan yang paling masuk akal sendiri dan catat asumsinya di bead_update(note).";
  return "- Kalau instruksi ambigu tapi ada pilihan yang wajar, ambil itu dan catat asumsinya. Kalau benar-benar tidak bisa lanjut tanpa keputusan/info dari user, tanya dengan ask_user (pertanyaan jelas + pilihan kalau ada) lalu akhiri giliranmu — jawabannya akan muncul di deskripsi bead.";
}
