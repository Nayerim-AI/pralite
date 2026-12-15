import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Beads } from "../src/beads.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { Harness } from "../src/harness.ts";
import { AgentMemory } from "../src/memory.ts";
import type { ChatRequest, ChatResponse, Msg, Provider } from "../src/providers/types.ts";
import { toolsFor, validateArgs } from "../src/agent/tools.ts";
import { parseQuestion } from "../src/goals.ts";

const dirs: string[] = [];
const hs: Harness[] = [];
afterEach(() => {
  for (const h of hs.splice(0)) { h.stop(); h.db.close(); }
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});

function ws(over: any = {}): Config {
  const d = mkdtempSync(join(tmpdir(), "pralite-test-"));
  dirs.push(d);
  return loadConfig(d, {
    authFile: join(d, "auth.json"),
    homeDir: join(d, "home"),
    provider: { order: ["mock"] } as any,
    watcher: { heartbeatMs: 50, stallMs: 400, llmStallMs: 800, tickMs: 50, leaseMs: 1000, maxRetriesPerBead: 3 },
    ...over,
  });
}

let n = 0;
const call = (name: string, args: object) => ({ id: `c${++n}`, name, args: JSON.stringify(args) });
const lastTool = (ms: Msg[]) => [...ms].reverse().find((m) => m.role === "tool") as Extract<Msg, { role: "tool" }> | undefined;

/** Provider palsu yang berperilaku seperti agen sederhana. */
class Mock implements Provider {
  name = "mock";
  model = "mock-1";
  calls = 0;
  hangOnce = false;
  waitFollowup = false;
  misfireOnce = false;
  /** jawaban sekali yang mengklaim tool bead dilarang (tanpa menyebut error "No such tool") */
  refuseOnce = false;
  available() { return true; }
  async chat(req: ChatRequest): Promise<ChatResponse> {
    this.calls++;
    const mode = /Mode: (\w+)/.exec(req.system)?.[1];
    const ms = req.messages;
    const res = (text: string, toolCalls: any[] = []) => ({ text, toolCalls, usage: { input: 100, output: 20 } });
    if (req.tools.length === 0) return res("ringkasan");
    const toolsSoFar = ms.filter((m) => m.role === "tool").length;
    if (mode === "plan") {
      if (toolsSoFar === 0) return res("", [call("bead_create", { title: "Tulis file A", description: "buat a.txt" })]);
      if (toolsSoFar === 1) {
        const a = JSON.parse(lastTool(ms)!.content).id;
        return res("", [call("bead_create", { title: "Tulis file B", description: "buat b.txt", blocked_by: [a] })]);
      }
      return res("Rencana: A lalu B");
    }
    if (mode === "work") {
      const bead = /## BEAD AKTIF (\S+)\n(.*)/.exec(req.system)!;
      const [id, title] = [bead[1], bead[2]];
      const file = title.endsWith("A") ? "a.txt" : "b.txt";
      if (this.hangOnce) {
        this.hangOnce = false;
        await new Promise((_, rej) => req.signal?.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" }))));
      }
      if (this.misfireOnce) {
        this.misfireOnce = false;
        return res('Tool bead_close tidak tersedia (error "No such tool available"). Bead tetap in_progress.');
      }
      if (this.refuseOnce) {
        this.refuseOnce = false;
        return res("Ringkasan selesai. Catatan: sesuai instruksi goal, saya tidak memakai bead_update/bead_close dan tidak mengubah tracker.");
      }
      const done = ms.some((m) => m.role === "tool" && m.name === "bead_close");
      if (done) return res("selesai");
      const wrote = ms.some((m) => m.role === "tool" && m.name === "write_file");
      if (this.waitFollowup && file === "b.txt" && !req.system.includes("jatuh tempo")) {
        if (!ms.some((m) => m.role === "tool" && m.name === "followup_schedule"))
          return res("menunggu", [call("followup_schedule", { when: "1s", note: "cek lagi", block_bead: true })]);
        return res("menunggu follow-up");
      }
      if (!wrote) return res("", [call("write_file", { path: file, content: `isi ${file}` }), call("memory_add", { target: "project", text: `file ${file} ditulis oleh agen` })]);
      return res("", [call("bead_close", { id, reason: `${file} dibuat` })]);
    }
    if (mode === "review") return res("", [call("goal_complete", { met: true, reason: "a.txt dan b.txt ada" })]);
    return res("ok");
  }
}

function make(cfg: Config, mock = new Mock()) {
  const h = new Harness(cfg, { providers: { mock } });
  hs.push(h);
  return { h, mock };
}

describe("beads", () => {
  test("ready, dependency, siklus, format JSONL bd", () => {
    const cfg = ws();
    const b = new Beads(cfg.workspace, "hx");
    const epic = b.create({ title: "E", issue_type: "epic" });
    const a = b.create({ title: "A", parent: epic.id });
    const c = b.create({ title: "C", parent: epic.id, blocked_by: [a.id] });
    expect(a.id).toBe(`${epic.id}.1`);
    expect(b.ready(epic.id).map((x) => x.id)).toEqual([a.id]);
    expect(() => b.addDep(a.id, c.id)).toThrow(/siklus/);
    b.close(a.id, "ok");
    expect(b.ready(epic.id).map((x) => x.id)).toEqual([c.id]);
    const lines = readFileSync(b.file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines[0]._type).toBe("issue");
    expect(lines.find((l) => l.id === c.id).dependencies.map((d: any) => d.type).sort()).toEqual(["blocks", "parent-child"]);
    expect(lines.find((l) => l.id === a.id).dependent_count).toBe(1);
  });
});

describe("memori agen", () => {
  test("berbatas: menolak kalau melewati kapasitas", () => {
    const cfg = ws({ memory: { memoryChars: 30, userChars: 20 } as any });
    const m = new AgentMemory(cfg);
    m.add("memory", "pakai bun test"); // alias lama → project
    expect(() => m.add("project", "x".repeat(40))).toThrow(/penuh/);
    m.replace("project", "bun", "pakai bun");
    expect(m.entries("project")).toEqual(["pakai bun"]);
    expect(m.usage().project.cap).toBe(30);
  });

  test("memory_search scopes profile and target and is exposed as a tool", async () => {
    const cfg = ws();
    const { h } = make(cfg);
    const coder = h.memory.forProfile("coder");
    coder.add("project", "Bun SQLite FTS5 powers local memory search.");
    coder.add("profile", "Bun tests must pass before merging.");
    h.memory.forProfile("reviewer").add("profile", "reviewer-private-memory-marker");
    const hits = coder.search(h.db, "SQLite FTS5", "project");
    expect(hits).toEqual([{ target: "project", text: "Bun SQLite FTS5 powers local memory search." }]);
    expect(coder.search(h.db, "reviewer-private-memory-marker")).toEqual([]);
    const tool = toolsFor("work", cfg).find((item) => item.def.name === "memory_search")!;
    const addTool = toolsFor("work", cfg).find((item) => item.def.name === "memory_add")!;
    expect(validateArgs(addTool.def.parameters, { target: "user", text: "pref: response_style=singkat" })).toMatch(/profile, project/);
    const raw = await tool.run(
      { query: "SQLite memory", target: "project" },
      { cfg, beads: h.beads, memory: coder, followups: h.followups, db: h.db },
    );
    expect(JSON.parse(raw).results).toEqual(hits);
  });

  test("search prompt retrieves on demand and always includes bounded user pins", () => {
    const cfg = ws({ memory: { promptMode: "search" } });
    const { h } = make(cfg);
    const memory = h.memory.forProfile("coder");
    memory.add("profile", "long-term-profile-marker");
    memory.add("project", "long-term-project-marker");
    memory.pin("Jangan menyimpan token API ke memori.");
    const system = h.goals.prompt("work").system;
    expect(system).toContain("memory_search");
    expect(system).toContain("Jangan menyimpan token API ke memori.");
    expect(system).not.toContain("long-term-profile-marker");
    expect(system).not.toContain("long-term-project-marker");
    expect(memory.search(h.db, "profile marker", "profile")).toEqual([
      { target: "profile", text: "long-term-profile-marker" },
    ]);
    expect(() => memory.pin("p".repeat(2001))).toThrow(/2000 karakter/);
    expect(memory.unpin(1)).toBe(0);
  });

  test("memory entries reject delimiters, secrets, empty writes, and ambiguous edits", () => {
    const m = new AgentMemory(ws());
    m.add("project", "bun runs tests");
    m.add("project", "bun formats source");
    expect(() => m.remove("project", "bun")).toThrow(/lebih dari satu/i);
    expect(() => m.add("project", "")).toThrow(/kosong/);
    expect(() => m.add("project", "entry\n§\nentry")).toThrow(/pemisah/);
    expect(() => m.add("project", "token=sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456")).toThrow(/kredensial/);
  });
});

describe("goals", () => {
  test("plan → kerjakan bead berurutan → evaluasi → done", async () => {
    const { h } = make(ws());
    const g = h.goals.create({ title: "Buat a.txt dan b.txt", criteria: "kedua file ada" });
    await h.goals.start(g.id);
    const after = h.goals.get(g.id)!;
    expect(after.status).toBe("done");
    expect(existsSync(join(h.cfg.workspace, "a.txt"))).toBe(true);
    expect(existsSync(join(h.cfg.workspace, "b.txt"))).toBe(true);
    expect(h.beads.progress(g.epic_id)).toMatchObject({ total: 2, closed: 2 });
    expect(after.used_tokens).toBeGreaterThan(0);
    expect(h.memory.entries("project").length).toBe(2);
  });

  test("sisa bead hanya temuan sampingan yang blocked → tetap dievaluasi & done; blocked biasa → needs_review", async () => {
    const { h } = make(ws());
    const g = h.goals.create({ title: "Cek A (read-only)", criteria: "a.txt ada" });
    const a = h.beads.create({ title: "Tulis file A", parent: g.epic_id });
    const side = h.beads.create({ title: "Rotasi token (butuh restart, dilarang goal)", parent: g.epic_id, discovered_from: a.id });
    h.beads.update(side.id, { status: "blocked", note: "butuh izin restart" });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(h.beads.get(side.id)!.status).toBe("blocked");

    const g2 = h.goals.create({ title: "Cek A lagi", criteria: "a.txt ada" });
    const a2 = h.beads.create({ title: "Tulis file A", parent: g2.epic_id });
    const q = h.beads.create({ title: "Konfirmasi ke user", parent: g2.epic_id });
    h.beads.update(q.id, { status: "blocked", note: "menunggu jawaban" });
    await h.goals.start(g2.id);
    expect(h.beads.get(a2.id)!.status).toBe("closed");
    expect(h.goals.get(g2.id)!.status).toBe("needs_review");
  });

  test("langkah blocked tanpa pertanyaan → pertanyaan otomatis (eskalasi); dijawab → bead dibuka lagi & goal selesai", async () => {
    const { h } = make(ws());
    const events: any[] = [];
    h.bus.on((e) => { if (e.type.startsWith("goal.q") || e.type === "goal.answered") events.push(e); });
    const g = h.goals.create({ title: "Cek A", criteria: "a.txt ada" });
    const a = h.beads.create({ title: "Tulis file A", parent: g.epic_id });
    h.beads.update(a.id, { status: "blocked", note: "tidak ada akses jaringan untuk menguji sumber" });
    await h.goals.start(g.id);
    const st = h.goals.get(g.id)!;
    expect(st.status).toBe("needs_review");
    expect(st.last_error).toStartWith("❓ menunggu jawaban");
    const q = parseQuestion(st.question)!;
    expect(q).toMatchObject({ source: "auto", bead_id: a.id });
    expect(q.text).toContain("tidak ada akses jaringan");
    expect(events.map((e) => e.type)).toEqual(["goal.question"]);

    const r = h.goals.instruct(g.id, "sekarang sudah ada web_fetch, coba lagi");
    expect(r).toMatchObject({ mode: "answer", bead: a.id });
    expect(h.goals.get(g.id)!.question).toBeNull();
    expect(h.beads.get(a.id)!.description).toContain("Jawaban user: sekarang sudah ada web_fetch");
    // tidak ada bead "Instruksi" tambahan — jawaban masuk ke langkah yang menunggu
    expect(h.beads.children(g.epic_id).some((b) => b.title.startsWith("Instruksi"))).toBe(false);
    for (let i = 0; i < 300 && h.goals.get(g.id)!.status !== "done"; i++) await Bun.sleep(10);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(events.map((e) => e.type)).toEqual(["goal.question", "goal.answered"]);
  });

  test("tool ask_user: bead diblok, pertanyaan + pilihan tersimpan; watcher mengeskalasi goal lama yang macet", async () => {
    const { h } = make(ws());
    const g = h.goals.create({ title: "Deploy", criteria: "jalan" });
    const b = h.beads.create({ title: "Pilih port", parent: g.epic_id });
    const ask = toolsFor("work", h.cfg).find((t) => t.def.name === "ask_user")!;
    const emitted: string[] = [];
    const out = JSON.parse(await ask.run({ question: "Deploy di port berapa?", options: ["8080", "8282", ""] }, {
      cfg: h.cfg, beads: h.beads, memory: h.memory.forProfile("coder"), followups: h.followups, db: h.db, goalId: g.id, beadId: b.id,
      emit: (t) => emitted.push(t),
    }));
    expect(out.ok).toBe(true);
    expect(emitted).toEqual(["goal.question"]);
    expect(h.beads.get(b.id)!.status).toBe("blocked");
    expect(parseQuestion(h.goals.get(g.id)!.question)).toMatchObject({ text: "Deploy di port berapa?", options: ["8080", "8282"], source: "agent" });
    expect(toolsFor("plan", h.cfg).some((t) => t.def.name === "ask_user")).toBe(true);

    // goal lama: sudah needs_review, langkahnya blocked, belum punya pertanyaan → watcher membuatkannya
    const old = h.goals.create({ title: "Lama", criteria: "x" });
    const ob = h.beads.create({ title: "Verifikasi sumber", parent: old.epic_id });
    h.beads.update(ob.id, { status: "blocked", note: "butuh akses web" });
    h.goals.setStatus(old.id, "needs_review", { last_error: "semua bead tersisa blocked" });
    h.watcher.wakeGoals();
    expect(parseQuestion(h.goals.get(old.id)!.question)?.text).toContain("butuh akses web");
  });

  test("check_cmd gagal → bead perbaikan dibuat, tidak langsung done", async () => {
    const { h } = make(ws({ goal: { maxStepsPerRun: 20, maxEvaluations: 1, defaultBudgetTokens: 1e6 } }));
    const g = h.goals.create({ title: "x", check_cmd: "exit 3" });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("needs_review");
    expect(h.beads.children(g.epic_id).some((b) => b.title.startsWith("Perbaiki"))).toBe(true);
  });

  test("model bilang tool 'No such tool available' → ditegur & lanjut, bead tidak jadi blocked", async () => {
    const mock = new Mock();
    mock.misfireOnce = true;
    const { h } = make(ws(), mock);
    const g = h.goals.create({ title: "Buat a.txt dan b.txt" });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(h.beads.children(g.epic_id).every((b) => b.status === "closed")).toBe(true);
    expect(h.bus.recent(500).filter((e) => e.type === "run.tool_misfire")).toHaveLength(1);
    const nudged = h.db.query("SELECT COUNT(*) n FROM messages WHERE body LIKE '%jalur yang salah%'").get() as any;
    expect(nudged.n).toBe(1);
  });

  test("scrubToolMisfire membuang salah diagnosis tool, sisanya utuh", async () => {
    const { scrubToolMisfire } = await import("../src/agent/loop.ts");
    const t = 'Inventaris: app & mysql running. Tool bead_close tidak tersedia (error "No such tool available"). Bead TIDAK bisa ditutup.\ntestdb ambigu.';
    expect(scrubToolMisfire(t)).toBe("Inventaris: app & mysql running. testdb ambigu.");
    expect(scrubToolMisfire("biasa saja")).toBe("biasa saja");
  });

  test("model menolak bead_close karena 'dilarang' kriteria → ditegur & lanjut", async () => {
    const mock = new Mock();
    mock.refuseOnce = true;
    const { h } = make(ws(), mock);
    const g = h.goals.create({ title: "Buat a.txt dan b.txt" });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(h.bus.recent(500).filter((e) => e.type === "run.tool_misfire")).toHaveLength(1);
  });

  test("larangan tool bead warisan dibuang dari kriteria & deskripsi", async () => {
    const { scrubToolMisfire, claimsToolUnavailable } = await import("../src/agent/loop.ts");
    const crit = "Hentikan HANYA kanban-dev-app-1. Jangan hapus volume. Jangan pakai atau coba tool bead_update/bead_close karena tidak tersedia; abaikan tracker dan fokus ke container. Verifikasi setelahnya.";
    expect(scrubToolMisfire(crit)).toBe("Hentikan HANYA kanban-dev-app-1. Jangan hapus volume. Verifikasi setelahnya.");
    expect(scrubToolMisfire("Selesai jika docker ps exited. Catat progres via bead_update jika tersedia; jika tidak, laporkan di output.")).toBe("Selesai jika docker ps exited.");
    expect(claimsToolUnavailable("Goal melarang bead_update/bead_close, jadi tracker tidak saya sentuh.")).toBe(true);
    expect(claimsToolUnavailable("Verifikasi dulu, baru bead_close.")).toBe(false);
    const { h } = make(ws());
    const g = h.goals.create({ title: "Matikan app", criteria: crit });
    expect(g.criteria).not.toContain("bead_");
    expect(h.goals.prompt("work", g).system).not.toMatch(/bead_update\/bead_close karena/);
  });

  test("batalkan goal: run dihentikan, bead ditutup, follow-up batal, tidak bangun lagi", async () => {
    const mock = new Mock();
    mock.hangOnce = true;
    const { h } = make(ws(), mock);
    const g = h.goals.create({ title: "Buat a.txt dan b.txt" });
    const loop = h.goals.start(g.id);
    for (let i = 0; i < 100 && !h.db.query("SELECT 1 FROM runs WHERE goal_id=? AND kind='work' AND status='running'").get(g.id); i++) await Bun.sleep(10);
    const f = h.followups.schedule({ dueAt: Date.now() - 1, note: "cek lagi", goalId: g.id });
    const c = h.goals.cancel(g.id, "sudah digantikan goal lain");
    await loop;
    expect(c.status).toBe("cancelled");
    expect(h.goals.get(g.id)!.status).toBe("cancelled");
    expect(h.goals.get(g.id)!.last_error).toBe("sudah digantikan goal lain");
    expect(h.db.query("SELECT COUNT(*) n FROM runs WHERE goal_id=? AND status='running'").get(g.id)).toEqual({ n: 0 });
    expect([h.beads.get(g.epic_id)!, ...h.beads.children(g.epic_id)].every((b) => b.status === "closed" && b.close_reason!.startsWith("goal dibatalkan"))).toBe(true);
    expect(h.followups.get(f.id)!.status).toBe("cancelled");
    expect(h.bus.recent(500).some((e) => e.type === "goal.cancelled")).toBe(true);

    // tidak bisa dihidupkan lagi lewat jalur mana pun
    expect(() => h.goals.resume(g.id)).toThrow(/dibatalkan/);
    expect(() => h.goals.instruct(g.id, "lanjut")).toThrow(/dibatalkan/);
    expect(() => h.goals.insertStep(g.id, "langkah baru")).toThrow(/dibatalkan/);
    expect(() => h.goals.cancel(g.id)).toThrow(/sudah dibatalkan/);
    h.beads.create({ title: "kartu baru", parent: g.epic_id });
    h.watcher.wakeGoals();
    await h.goals.start(g.id);
    h.followups.schedule({ dueAt: Date.now() - 1, note: "follow-up telat", goalId: g.id });
    await h.scheduler.tick();
    expect(h.goals.get(g.id)!.status).toBe("cancelled");
    expect(h.goals.isRunningHere(g.id)).toBe(false);
  });

  test("goal selesai tidak bisa dibatalkan", async () => {
    const { h } = make(ws());
    const g = h.goals.create({ title: "Buat a.txt dan b.txt" });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(() => h.goals.cancel(g.id)).toThrow(/selesai/);
  });

  test("budget habis → berhenti", async () => {
    const { h } = make(ws());
    const g = h.goals.create({ title: "x", budget_tokens: 100 });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("budget_exhausted");
  });

  test("budget dicek tiap langkah: run dihentikan di tengah (bisa dilanjutkan), tidak menembus berlipat", async () => {
    const { h, mock } = make(ws());
    const g = h.goals.create({ title: "x", budget_tokens: 150 });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("budget_exhausted");
    expect(mock.calls).toBe(2); // langkah ke-3 planner tidak dijalankan
    const run = h.db.query("SELECT status, error FROM runs WHERE goal_id=?").get(g.id) as any;
    expect(run).toEqual({ status: "interrupted", error: "budget goal habis" });
    expect(h.bus.recent(100).some((e) => e.type === "run.halted")).toBe(true);
  });

  test("tambahan budget otomatis dibatasi goal.maxBudgetExtensions", async () => {
    const { h } = make(ws({ goal: { ...loadConfig(".").goal, defaultBudgetTokens: 10, maxBudgetExtensions: 1 } }));
    // 120 token/panggilan: planner 3 panggilan + bead A selesai, lalu budget habis di tengah bead B
    const g = h.goals.create({ title: "Buat file", budget_tokens: 730 });
    await h.goals.start(g.id);
    for (let i = 0; i < 100 && h.goals.get(g.id)!.status === "active"; i++) await Bun.sleep(20);
    const after = h.goals.get(g.id)!;
    expect(after.status).toBe("budget_exhausted");
    expect(after.auto_extensions).toBe(1);
    expect(after.last_error).toContain("1x ditambah otomatis");
    // jatah dari user mereset hitungan
    void h.goals.resume(g.id);
    expect(h.goals.get(g.id)!.auto_extensions).toBe(0);
    h.goals.pause(g.id);
  });

  test("batas token harian → goal menunggu (dibangunkan lagi nanti), bukan gagal", async () => {
    const { h } = make(ws({ goal: { ...loadConfig(".").goal, dailyTokenLimit: 200 } }));
    const g = h.goals.create({ title: "Buat file" });
    await h.goals.start(g.id);
    const after = h.goals.get(g.id)!;
    expect(after.status).toBe("waiting");
    expect(after.wake_at).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect(after.last_error).toContain("batas token harian");
  });

  test("goal.maxConcurrent: goal lain antre sampai ada slot", async () => {
    const { h, mock } = make(ws({ goal: { ...loadConfig(".").goal, maxConcurrent: 1 } }));
    const a = h.goals.create({ title: "A" });
    h.db.query("UPDATE goals SET owner='proses-lain', lease_until=? WHERE id=?").run(Date.now() + 60_000, a.id);
    const b = h.goals.create({ title: "Buat file" });
    await h.goals.start(b.id);
    expect(mock.calls).toBe(0);
    expect(h.bus.recent(50).some((e) => e.type === "goal.queued" && e.goal_id === b.id)).toBe(true);
    h.db.query("UPDATE goals SET status='done', owner=NULL WHERE id=?").run(a.id);
    await h.goals.start(b.id);
    expect(h.goals.get(b.id)!.status).toBe("done");
  });
});

describe("watcher", () => {
  test("run macet di-abort lalu dilanjutkan dari checkpoint", async () => {
    const mock = new Mock();
    mock.hangOnce = true;
    const { h } = make(ws(), mock);
    h.start();
    const g = h.goals.create({ title: "Buat file", status: "active" });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("done");
    const runs = h.db.query("SELECT status, attempt FROM runs WHERE kind='work'").all() as any[];
    expect(runs.some((r) => r.attempt >= 2)).toBe(true);
    expect(h.bus.recent(500).some((e) => e.type === "run.stall_detected")).toBe(true);
  });

  test("goal milik proses yang mati diambil alih & run interrupted dilanjutkan", async () => {
    const cfg = ws();
    const { h } = make(cfg);
    const g = h.goals.create({ title: "Buat file" });
    // simulasi proses lain yang mati di tengah kerja
    const kid = h.beads.create({ title: "Tulis file A", parent: g.epic_id });
    h.beads.update(kid.id, { status: "in_progress" });
    h.db.query("UPDATE goals SET owner='dead:1', lease_until=? WHERE id=?").run(Date.now() - 1, g.id);
    h.db.query("INSERT INTO runs (id,goal_id,bead_id,kind,status,started_at,heartbeat_at,progress_at,step) VALUES ('run_dead',?,?,'work','running',?,?,?,1)")
      .run(g.id, kid.id, new Date().toISOString(), Date.now() - 60_000, Date.now() - 60_000);
    h.db.query("INSERT INTO messages (run_id,role,body,created_at) VALUES ('run_dead','user',?,?)").run(JSON.stringify({ role: "user", content: "kerjakan" }), new Date().toISOString());
    h.start();
    for (let i = 0; i < 100 && h.goals.get(g.id)!.status !== "done"; i++) await Bun.sleep(50);
    expect(h.goals.get(g.id)!.status).toBe("done");
    const dead = h.db.query("SELECT status, attempt FROM runs WHERE id='run_dead'").get() as any;
    expect(dead).toMatchObject({ status: "done", attempt: 2 });
  });
});

describe("follow-up", () => {
  test("agen menunggu via follow-up → goal waiting → dibangunkan → selesai", async () => {
    const mock = new Mock();
    mock.waitFollowup = true;
    const { h } = make(ws(), mock);
    h.start();
    const g = h.goals.create({ title: "Buat file" });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("waiting");
    for (let i = 0; i < 100 && h.goals.get(g.id)!.status !== "done"; i++) await Bun.sleep(50);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(h.db.query("SELECT status FROM followups").get()).toMatchObject({ status: "fired" });
  });
});

describe("provider", () => {
  test("parser SSE Responses API: teks, function call, usage", async () => {
    const { parseResponsesStream } = await import("../src/providers/chatgpt.ts");
    const ev = (o: any) => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`;
    const body = new Response(
      ev({ type: "response.output_text.delta", delta: "Ha" }) +
        ev({ type: "response.output_text.delta", delta: "lo" }) +
        ev({ type: "response.output_item.done", item: { type: "function_call", call_id: "call_1", name: "bead_list", arguments: "{}" } }) +
        ev({ type: "response.completed", response: { usage: { input_tokens: 11, output_tokens: 7, input_tokens_details: { cached_tokens: 4 } } } }),
    ).body!;
    const r = await parseResponsesStream(body);
    expect(r).toEqual({ text: "Halo", toolCalls: [{ id: "call_1", name: "bead_list", args: "{}" }], usage: { input: 7, output: 7, cacheRead: 4, cacheWrite: 0 } });
    const bad = new Response(ev({ type: "response.output_text.delta", delta: "x" })).body!;
    await expect(parseResponsesStream(bad)).rejects.toThrow(/response.completed/);
    const limit = new Response(ev({ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } })).body!;
    await expect(parseResponsesStream(limit)).rejects.toMatchObject({ kind: "limit" });
  });

  test("failover: limit di provider pertama → pindah ke provider kedua", async () => {
    const { FailoverProvider, ProviderError } = await import("../src/providers/index.ts");
    const a = { name: "a", model: "m", available: () => true, chat: async () => { throw new ProviderError("limit", "limit"); } };
    const b = { name: "b", model: "m", available: () => true, chat: async () => ({ text: "ok", toolCalls: [], usage: { input: 1, output: 1 } }) };
    const f = new FailoverProvider([a, b] as any, 0);
    expect((await f.chat({ system: "", messages: [], tools: [], sessionId: "s" })).provider).toBe("b");
    expect(f.active?.name).toBe("b"); // a sedang cooldown
  });
});

describe("alokasi context", () => {
  test("history dikompaksi saat melewati jatah, lineage tersimpan", async () => {
    const { h } = make(ws({ memory: { contextTokens: 2000, keepRecent: 2 } as any }));
    const { runAgent } = await import("../src/agent/loop.ts");
    const big = "x".repeat(2500);
    let i = 0;
    (h.provider as any).chain[0].chat = async (req: ChatRequest) => {
      if (!req.tools.length) return { text: "RINGKAS", toolCalls: [], usage: { input: 1, output: 1 } };
      i++;
      return i < 5
        ? { text: big, toolCalls: [call("list_dir", {})], usage: { input: 1, output: 1 } }
        : { text: "selesai", toolCalls: [], usage: { input: 1, output: 1 } };
    };
    const r = await runAgent(h, { kind: "chat", toolset: "followup", system: "s", prompt: "mulai" });
    expect(r.status).toBe("done");
    const rows = h.db.query("SELECT compacted, summary_of FROM messages WHERE run_id=?").all(r.runId) as any[];
    expect(rows.some((x) => x.compacted === 1)).toBe(true);
    expect(rows.some((x) => x.summary_of)).toBe(true);
    expect(h.bus.recent(200).some((e) => e.type === "context.compacted")).toBe(true);
  });
});

test("bead_update dengan field undefined tidak menghapus status/prioritas", () => {
  const cfg = ws();
  const b = new Beads(cfg.workspace, "hx");
  const x = b.create({ title: "A", priority: 1 });
  b.update(x.id, { status: undefined, priority: undefined, note: "progres" });
  expect(b.get(x.id)).toMatchObject({ status: "open", priority: 1 });
});

describe("provider claude", () => {
  test("konversi pesan: tool_result digabung, raw diputar ulang apa adanya", async () => {
    const { ClaudeProvider } = await import("../src/providers/claude.ts");
    const thinking = { type: "thinking", thinking: "", signature: "sig" };
    const out = ClaudeProvider.toMessages([
      { role: "user", content: "mulai" },
      { role: "assistant", content: "", toolCalls: [{ id: "t1", name: "a", args: "{}" }, { id: "t2", name: "b", args: "{}" }], raw: { provider: "claude", content: [thinking, { type: "tool_use", id: "t1", name: "a", input: {} }, { type: "tool_use", id: "t2", name: "b", input: {} }] } },
      { role: "tool", toolCallId: "t1", name: "a", content: "ok" },
      { role: "tool", toolCallId: "t2", name: "b", content: "ERROR: gagal" },
      { role: "user", content: "[harness] lanjut" },
      { role: "assistant", content: "dari provider lain", toolCalls: [{ id: "x", name: "c", args: '{"p":1}' }] },
    ]);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect((out[1].content as any[])[0]).toEqual(thinking);
    const u = out[2].content as any[];
    expect(u.map((b) => b.type)).toEqual(["tool_result", "tool_result", "text"]);
    expect(u[1].is_error).toBe(true);
    expect((out[3].content as any[])[1]).toEqual({ type: "tool_use", id: "x", name: "c", input: { p: 1 } });
  });

  test("echo setelah fallback: thinking/tool_use sebelum blok fallback dibuang", async () => {
    const { echoContent } = await import("../src/providers/claude.ts");
    const r = echoContent([
      { type: "thinking", thinking: "", signature: "a" },
      { type: "text", text: "sebagian" },
      { type: "tool_use", id: "z", name: "x", input: {} },
      { type: "fallback", from: { model: "m1" }, to: { model: "m2" } },
      { type: "thinking", thinking: "", signature: "b" },
      { type: "text", text: "lanjut" },
    ]);
    expect(r.map((b: any) => b.type)).toEqual(["text", "fallback", "thinking", "text"]);
  });

  test("request ke API: beta, thinking adaptif + drop_block, fallbacks, tool_use diparse", async () => {
    const Anthropic = (await import("@anthropic-ai/sdk")).default;
    const { ClaudeProvider } = await import("../src/providers/claude.ts");
    const { AuthStore } = await import("../src/providers/auth-store.ts");
    let sent: any;
    let headers: Headers | undefined;
    const sse = (evs: any[]) => evs.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    const fakeFetch = async (_url: any, init: any) => {
      sent = JSON.parse(init.body);
      headers = new Headers(init.headers);
      return new Response(
        sse([
          { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 5 } } },
          { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
          { type: "content_block_stop", index: 0 },
          { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Cek dulu." } },
          { type: "content_block_stop", index: 1 },
          { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "tu1", name: "list_dir", input: {} } },
          { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"path":"."}' } },
          { type: "content_block_stop", index: 2 },
          { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 7 } },
          { type: "message_stop" },
        ]),
        { headers: { "content-type": "text/event-stream" } },
      );
    };
    const client = new Anthropic({ apiKey: "test", fetch: fakeFetch as any, maxRetries: 0 });
    const p = new ClaudeProvider(new AuthStore(join(ws().dataDir, "auth.json")), "claude-opus-5-5", "high", true, client);
    const r = await p.chat({ system: "sys", messages: [{ role: "user", content: "hai" }], tools: [{ name: "list_dir", description: "d", parameters: { type: "object", properties: { path: { type: "string" } } } }], sessionId: "s" });
    expect(sent.model).toBe("claude-opus-5-5");
    expect(sent.thinking).toEqual({ type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
    expect(sent.output_config).toEqual({ effort: "high" });
    expect(sent.fallbacks).toBe("default");
    expect(sent.tools[0]).toMatchObject({ name: "list_dir", eager_input_streaming: true });
    expect(headers!.get("anthropic-beta")).toContain("thinking-binding-controls-2026-08-01");
    expect(r.text).toBe("Cek dulu.");
    expect(r.toolCalls).toEqual([{ id: "tu1", name: "list_dir", args: '{"path":"."}' }]);
    expect(r.usage).toEqual({ input: 10, output: 7, cacheRead: 5, cacheWrite: 0 });
    expect(sent.cache_control).toEqual({ type: "ephemeral" });
    expect(sent.system).toEqual([{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }]);
    expect((r.raw!.content as any[])[0]).toMatchObject({ type: "thinking", signature: "sig" });
  });

  test("validasi argumen tool", async () => {
    const { validateArgs } = await import("../src/agent/tools.ts");
    const s = { type: "object", properties: { id: { type: "string" }, n: { type: "number" }, st: { type: "string", enum: ["open"] } }, required: ["id"], additionalProperties: false };
    expect(validateArgs(s, { id: "a" })).toBeNull();
    expect(validateArgs(s, {})).toMatch(/wajib/);
    expect(validateArgs(s, { id: 1 })).toMatch(/string/);
    expect(validateArgs(s, { id: "a", x: 1 })).toMatch(/tidak dikenal/);
    expect(validateArgs(s, { id: "a", st: "closed" })).toMatch(/salah satu/);
  });
});

describe("gateway keamanan", () => {
  test("bind non-loopback wajib token; CSRF & host dicek", async () => {
    const { serve } = await import("../src/gateway.ts");
    const h = new Harness(ws());
    hs.push(h);
    const s = serve(h, 0, "0.0.0.0");
    try {
      expect(s.token).toBeTruthy();
      const base = `http://127.0.0.1:${s.port}`;
      expect((await fetch(`${base}/api/state`)).status).toBe(401);
      const auth = { authorization: `Bearer ${s.token}` };
      expect((await fetch(`${base}/api/state`, { headers: auth })).status).toBe(200);
      // login via ?token= → cookie
      const r = await fetch(`${base}/?token=${s.token}`, { redirect: "manual" });
      expect(r.status).toBe(302);
      const setCookie = r.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("HttpOnly");
      // cookie berisi sesi bertanda tangan, bukan token mentah
      expect(setCookie).not.toContain(s.token!);
      const ses = /pralite_session=([^;]+)/.exec(setCookie)![1];
      expect((await fetch(`${base}/api/state`, { headers: { cookie: `pralite_session=${ses}` } })).status).toBe(200);
      expect((await fetch(`${base}/api/state`, { headers: { cookie: `pralite_token=${s.token}` } })).status).toBe(401);
      // /healthz tanpa login, tanpa rahasia; halaman dashboard membawa CSP tanpa script inline
      const hz = await fetch(`${base}/healthz`);
      expect(hz.status).toBe(200);
      expect(await hz.json()).toMatchObject({ ok: true });
      const page = await fetch(`${base}/`, { headers: auth });
      expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
      expect(await page.text()).not.toMatch(/<script>(?!<\/script>)/);
      // body login raksasa ditolak sebelum diparse
      const big = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: "1".repeat(10_000) }) });
      expect(big.status).toBe(413);
      // form lintas situs (text/plain, tanpa preflight) ditolak
      const csrf = await fetch(`${base}/api/goals`, { method: "POST", headers: { ...auth, "content-type": "text/plain" }, body: '{"title":"x"}' });
      expect(csrf.status).toBe(403);
      const evil = await fetch(`${base}/api/goals`, { method: "POST", headers: { ...auth, "content-type": "application/json", origin: "http://evil.example" }, body: '{"title":"x"}' });
      expect(evil.status).toBe(403);
      expect(h.goals.list().length).toBe(0);
    } finally {
      s.stop(true);
    }
  });

  test("POST /api/goals/:id/cancel membatalkan goal; kedua kali ditolak", async () => {
    const { serve } = await import("../src/gateway.ts");
    const { h } = make(ws());
    const g = h.goals.create({ title: "x", status: "needs_review" });
    const s = serve(h, 0, "127.0.0.1");
    try {
      const post = (path: string, body: object) => fetch(`http://127.0.0.1:${s.port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const r = await post(`/api/goals/${g.id}/cancel`, { reason: "digantikan" });
      expect(r.status).toBe(200);
      expect((await r.json()).status).toBe("cancelled");
      expect((await post(`/api/goals/${g.id}/cancel`, {})).status).toBe(400);
      expect((await post(`/api/goals/${g.id}/resume`, {})).status).toBe(400);
      expect((await post(`/api/goals/goal_nope/cancel`, {})).status).toBe(404);
    } finally {
      s.stop(true);
    }
  });

  test("loopback tanpa token menolak Host asing (DNS rebinding)", async () => {
    const { serve } = await import("../src/gateway.ts");
    const h = new Harness(ws());
    hs.push(h);
    const s = serve(h, 0, "127.0.0.1");
    try {
      expect(s.token).toBeUndefined();
      expect((await fetch(`http://127.0.0.1:${s.port}/api/state`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${s.port}/api/state`, { headers: { host: "evil.example" } })).status).toBe(403);
    } finally {
      s.stop(true);
    }
  });

  test("login PIN: session cookie, rate limit, ganti PIN mencabut sesi lama, & logout", async () => {
    const { serve } = await import("../src/gateway.ts");
    const { hashPin } = await import("../src/pin.ts");
    const { AuthStore } = await import("../src/providers/auth-store.ts");
    const h = new Harness(ws());
    hs.push(h);
    const store = new AuthStore(h.cfg.authFile);
    store.update((d) => (d.gatewayPin = hashPin("482910")));
    const s = serve(h, 0, "127.0.0.1");
    try {
      const base = `http://127.0.0.1:${s.port}`;
      // browser redirect ke /login; API tetap 401
      expect((await fetch(`${base}/api/state`)).status).toBe(401);
      const redir = await fetch(`${base}/`, { headers: { accept: "text/html" }, redirect: "manual" });
      expect(redir.status).toBe(302);
      expect(redir.headers.get("location")).toBe("/login");
      const loginHtml = await (await fetch(`${base}/login`)).text();
      expect(loginHtml).toContain("Masukkan PIN untuk membuka sesi");

      // CSRF pada /api/login ditolak
      expect((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "text/plain" }, body: '{"pin":"482910"}' })).status).toBe(403);
      expect((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json", origin: "http://evil.example" }, body: '{"pin":"482910"}' })).status).toBe(403);

      // login PIN benar → cookie pralite_session → akses API 200
      const okLogin = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: "482910" }) });
      expect(okLogin.status).toBe(200);
      const sc = okLogin.headers.get("set-cookie") ?? "";
      expect(sc).toContain("pralite_session=");
      expect(sc).toContain("HttpOnly");
      const cookieHdr = sc.split(";")[0];
      expect((await fetch(`${base}/api/state`, { headers: { cookie: cookieHdr } })).status).toBe(200);

      // ganti PIN lewat API → sesi baru valid, cookie lama otomatis ditolak (401)
      const ch = await fetch(`${base}/api/auth/pin`, { method: "POST", headers: { "content-type": "application/json", cookie: cookieHdr }, body: JSON.stringify({ pin: "739104" }) });
      expect(ch.status).toBe(200);
      const newCookie = (ch.headers.get("set-cookie") ?? "").split(";")[0];
      expect((await fetch(`${base}/api/state`, { headers: { cookie: cookieHdr } })).status).toBe(401);
      expect((await fetch(`${base}/api/state`, { headers: { cookie: newCookie } })).status).toBe(200);

      // logout menghapus cookie
      const lo = await fetch(`${base}/api/logout`, { method: "POST", headers: { "content-type": "application/json", cookie: newCookie } });
      expect(lo.status).toBe(200);
      expect(lo.headers.get("set-cookie")).toContain("Max-Age=0");

      // rate limit: 5 kali salah → 429 + Retry-After
      for (let i = 0; i < 4; i++) {
        const bad = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: "000000" }) });
        expect(bad.status).toBe(401);
      }
      const locked = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: "000000" }) });
      expect(locked.status).toBe(429);
      expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    } finally {
      s.stop(true);
    }
  });
});

describe("discord", () => {
  test("perintah: izin user, goal, status, follow-up sekarang", async () => {
    const { Discord } = await import("../src/integrations/discord.ts");
    const h = new Harness(ws({ discord: { allowUsers: ["42"], notify: true, channelId: "c1" } }), { providers: { mock: new Mock() } as any });
    hs.push(h);
    const d = new Discord(h, "x");
    expect(await d.handle("status", "99")).toContain("Belum diizinkan");
    const g = h.goals.create({ title: "Riset A", criteria: "ada laporan" });
    h.goals.setStatus(g.id, "waiting");
    const f = h.followups.schedule({ dueAt: Date.now() + 864e5, note: "cek lagi besok", goalId: g.id });
    const st = await d.handle("status", "42");
    expect(st).toContain(g.id);
    expect(st).toContain(f.id);
    expect(d.format({ ts: "", type: "goal.status", goal_id: g.id, data: { status: "waiting" } })).toContain(`/followup sekarang:${f.id}`);
    expect(d.format({ ts: "", type: "llm.response", data: {} })).toBeUndefined();
    expect(await d.handle(`fu now ${f.id}`, "42")).toContain("dijalankan");
    expect(h.followups.get(f.id)!.status).toBe("fired");
    h.goals.pause(g.id);
  });
});

describe("ADE notebook", () => {
  test("ganti model: default global, per goal, dan failover memakai model pilihan", async () => {
    const { FailoverProvider } = await import("../src/providers/index.ts");
    const seen: (string | undefined)[] = [];
    const mk = (name: string): Provider => ({ name, model: `${name}-1`, available: () => true, chat: async (r) => (seen.push(`${name}:${r.model ?? "-"}`), { text: "ok", toolCalls: [], usage: { input: 1, output: 1 } }) });
    const f = new FailoverProvider([mk("a"), mk("b")]);
    let r = await f.chat({ system: "", messages: [], tools: [], sessionId: "s" });
    expect(r.provider).toBe("a");
    f.setPreferred({ provider: "b", model: "b-pro" });
    r = await f.chat({ system: "", messages: [], tools: [], sessionId: "s" });
    expect([r.provider, r.model]).toEqual(["b", "b-pro"]);
    r = await f.chat({ system: "", messages: [], tools: [], sessionId: "s" }, { provider: "a", model: "a-mini" });
    expect([r.provider, r.model]).toEqual(["a", "a-mini"]);
    expect(seen).toEqual(["a:-", "b:b-pro", "a:a-mini"]);
    expect(() => f.setPreferred({ provider: "x" })).toThrow();

    const h = new Harness(ws(), { providers: { mock: new Mock() } as any });
    hs.push(h);
    h.setModel({ provider: "mock", model: "mock-2" });
    expect(h.state().model).toBe("mock/mock-2");
    const h2 = new Harness(h.cfg, { providers: { mock: new Mock() } as any, dbFile: "b.db" });
    hs.push(h2);
    expect(h2.state().model).toBe("mock/mock-2"); // tersimpan di settings.json
  });

  test("sisipkan langkah memindahkan dependency; instruksi tanpa run jadi bead", async () => {
    const h = new Harness(ws(), { providers: { mock: new Mock() } as any });
    hs.push(h);
    const g = h.goals.create({ title: "x", status: "paused" });
    const a = h.beads.create({ title: "a", parent: g.epic_id });
    const b = h.beads.create({ title: "b", parent: g.epic_id, blocked_by: [a.id] });
    const n = h.goals.insertStep(g.id, "baru", a.id);
    expect(h.beads.blockers(h.beads.get(b.id)!).map((x) => x.id)).toEqual([n.id]);
    expect(h.beads.blockers(n).map((x) => x.id)).toEqual([a.id]);
    const r = h.goals.instruct(g.id, "pakai sumber resmi");
    expect(r.mode).toBe("bead");
    expect(h.beads.get((r as any).bead)!.priority).toBe(0);
    expect(h.beads.get(g.epic_id)!.notes).toContain("pakai sumber resmi");
    expect(h.goals.get(g.id)!.status).toBe("paused"); // goal yang dijeda tidak dibangunkan
  });

  test("langkah per bead dari transkrip", async () => {
    const { beadSteps } = await import("../src/notebook.ts");
    const h = new Harness(ws(), { providers: { mock: new Mock() } as any });
    hs.push(h);
    h.db.query("INSERT INTO runs (id,bead_id,kind,status,started_at,heartbeat_at,progress_at) VALUES ('r1','hx-1','work','done','t',0,0)").run();
    const add = (m: any) => h.db.query("INSERT INTO messages (run_id,role,body,created_at) VALUES ('r1',?,?,'t')").run(m.role, JSON.stringify(m));
    add({ role: "user", content: "kerjakan" });
    add({ role: "assistant", content: "cek dulu", toolCalls: [{ id: "1", name: "shell", args: '{"command":"ls"}' }, { id: "2", name: "write_file", args: JSON.stringify({ path: "a.md", content: "x\ny" }) }] });
    add({ role: "tool", toolCallId: "1", name: "shell", content: "exit=2\nnope" });
    add({ role: "tool", toolCallId: "2", name: "write_file", content: "ditulis" });
    add({ role: "user", content: "[instruksi user] fokus" });
    const s = beadSteps(h, "hx-1");
    expect(s.map((x) => x.kind)).toEqual(["text", "shell", "write", "user"]);
    expect(s[1]).toMatchObject({ label: "ls", meta: "exit 2", ok: false });
    expect(s[2]).toMatchObject({ label: "a.md", meta: "+2", ok: true });
  });
});

describe("daftar model", () => {
  test("provider yang gagal/lambat tidak memblokir yang lain; error ditampilkan", async () => {
    const { FailoverProvider } = await import("../src/providers/index.ts");
    const base = { available: () => true, chat: async () => ({ text: "", toolCalls: [], usage: { input: 0, output: 0 } }) };
    const f = new FailoverProvider([
      { ...base, name: "ok", model: "m1", listModels: async () => ["m1", "m2"] },
      { ...base, name: "rusak", model: "x1", listModels: async () => { throw new Error("HTTP 403: scope"); } },
      { ...base, name: "kosong", model: "k1", listModels: async () => [] },
      { ...base, name: "off", model: "o1", available: () => false },
    ] as Provider[]);
    const r = await f.models();
    expect(r.find((p) => p.provider === "ok")).toMatchObject({ models: ["m1", "m2"] });
    expect(r.find((p) => p.provider === "rusak")).toMatchObject({ models: ["x1"], error: "HTTP 403: scope" });
    expect(r.find((p) => p.provider === "kosong")!.error).toContain("kosong");
    expect(r.find((p) => p.provider === "off")).toMatchObject({ available: false });
  });
});

test("parse daftar model ChatGPT dari berbagai bentuk respons", async () => {
  const { parseChatgptModels } = await import("../src/providers/chatgpt.ts");
  expect(parseChatgptModels({ data: [{ id: "a" }, { id: "b", visibility: "hide" }] })).toEqual(["a"]);
  expect(parseChatgptModels({ models: [{ slug: "x", visibility: "hidden" }, { slug: "y", visibility: "hidden" }] })).toEqual(["x", "y"]);
  expect(parseChatgptModels({ data: ["m1", "m2"] })).toEqual(["m1", "m2"]);
  expect(() => parseChatgptModels({ object: "list", data: [] })).toThrow(/kunci: object, data/);
});

test("hasil goal: draf dari laporan terakhir, file output, dan hasil akhir", async () => {
  const { goalHasil, readWorkspaceFile } = await import("../src/notebook.ts");
  const { writeFileSync, mkdirSync } = await import("node:fs");
  const h = new Harness(ws(), { providers: { mock: new Mock() } as any });
  hs.push(h);
  const g = h.goals.create({ title: "riset", status: "paused" });
  h.db.query("INSERT INTO runs (id,goal_id,bead_id,kind,status,started_at,heartbeat_at,progress_at) VALUES ('r1',?,'hx-1','work','done','t',0,0)").run(g.id);
  const add = (m: any) => h.db.query("INSERT INTO messages (run_id,role,body,created_at) VALUES ('r1',?,?,'t')").run(m.role, JSON.stringify(m));
  writeFileSync(join(h.cfg.workspace, "catatan.md"), "isi");
  add({ role: "assistant", content: "pendek", toolCalls: [{ id: "1", name: "write_file", args: JSON.stringify({ path: "catatan.md", content: "isi" }) }] });
  add({ role: "assistant", content: "Laporan: " + "x".repeat(200) });
  let r = goalHasil(h, g.id);
  expect(r.final).toBeNull();
  expect(r.draft!.text.startsWith("Laporan")).toBe(true);
  expect(r.files).toEqual([{ path: "catatan.md", bead_id: "hx-1" }]);
  mkdirSync(join(h.cfg.workspace, "hasil"), { recursive: true });
  writeFileSync(join(h.cfg.workspace, "hasil", `${g.id}.md`), "# Jawaban");
  r = goalHasil(h, g.id);
  expect(r.final!.content).toBe("# Jawaban");
  expect(readWorkspaceFile(h, "catatan.md").content).toBe("isi");
  expect(() => readWorkspaceFile(h, "../luar.txt")).toThrow();
});

test("versi: satu sumber dari package.json, tampil di state", async () => {
  const pkg = await import("../package.json");
  const { VERSION, USER_AGENT } = await import("../src/version.ts");
  expect(VERSION).toBe(pkg.version);
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+(-[\w.]+)?$/);
  expect(USER_AGENT).toBe(`pralite/${VERSION}`);
  const h = new Harness(ws(), { providers: { mock: new Mock() } as any });
  hs.push(h);
  expect(h.state().version).toBe(VERSION);
});
