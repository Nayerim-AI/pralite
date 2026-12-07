import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Beads } from "../src/beads.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { Harness } from "../src/harness.ts";
import { AgentMemory } from "../src/memory.ts";
import type { ChatRequest, ChatResponse, Msg, Provider } from "../src/providers/types.ts";

const dirs: string[] = [];
const hs: Harness[] = [];
afterEach(() => {
  for (const h of hs.splice(0)) { h.stop(); h.db.close(); }
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});

function ws(over: any = {}): Config {
  const d = mkdtempSync(join(tmpdir(), "harness-test-"));
  dirs.push(d);
  return loadConfig(d, {
    authFile: join(d, "auth.json"),
    provider: { order: ["mock"] } as any,
    watcher: { heartbeatMs: 50, stallMs: 400, tickMs: 50, leaseMs: 1000, maxRetriesPerBead: 3 },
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
      const done = ms.some((m) => m.role === "tool" && m.name === "bead_close");
      if (done) return res("selesai");
      const wrote = ms.some((m) => m.role === "tool" && m.name === "write_file");
      if (this.waitFollowup && file === "b.txt" && !req.system.includes("jatuh tempo")) {
        if (!ms.some((m) => m.role === "tool" && m.name === "followup_schedule"))
          return res("menunggu", [call("followup_schedule", { when: "1s", note: "cek lagi", block_bead: true })]);
        return res("menunggu follow-up");
      }
      if (!wrote) return res("", [call("write_file", { path: file, content: `isi ${file}` }), call("memory_add", { target: "memory", text: `file ${file} ditulis oleh agen` })]);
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
    m.add("memory", "pakai bun test");
    expect(() => m.add("memory", "x".repeat(40))).toThrow(/penuh/);
    m.replace("memory", "bun", "pakai bun");
    expect(m.entries("memory")).toEqual(["pakai bun"]);
    expect(m.usage().memory.cap).toBe(30);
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
    expect(h.memory.entries("memory").length).toBe(2);
  });

  test("check_cmd gagal → bead perbaikan dibuat, tidak langsung done", async () => {
    const { h } = make(ws({ goal: { maxStepsPerRun: 20, maxEvaluations: 1, defaultBudgetTokens: 1e6 } }));
    const g = h.goals.create({ title: "x", check_cmd: "exit 3" });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("needs_review");
    expect(h.beads.children(g.epic_id).some((b) => b.title.startsWith("Perbaiki"))).toBe(true);
  });

  test("budget habis → berhenti", async () => {
    const { h } = make(ws());
    const g = h.goals.create({ title: "x", budget_tokens: 100 });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("budget_exhausted");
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
        ev({ type: "response.completed", response: { usage: { input_tokens: 11, output_tokens: 7 } } }),
    ).body!;
    const r = await parseResponsesStream(body);
    expect(r).toEqual({ text: "Halo", toolCalls: [{ id: "call_1", name: "bead_list", args: "{}" }], usage: { input: 11, output: 7 } });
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
