import { afterEach, describe, expect, jest, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, type Config } from "../src/config.ts";
import { Harness } from "../src/harness.ts";
import { Telegram } from "../src/integrations/telegram.ts";
import type { ChatRequest, ChatResponse, Provider, ToolCall } from "../src/providers/types.ts";
/** perilaku khusus Unix (sh, symlink tanpa hak admin, line ending git, CLI palsu ber-shebang) — diuji di CI Linux */
const WIN = process.platform === "win32";

const dirs: string[] = [];
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) try { f(); } catch {}
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});

function tmp() {
  const d = mkdtempSync(join(tmpdir(), "pralite-p-"));
  dirs.push(d);
  return d;
}

function ws(over: any = {}, home?: string): Config {
  const d = tmp();
  return loadConfig(d, {
    authFile: join(d, "auth.json"),
    homeDir: home ?? join(d, "home"),
    provider: { order: ["mock"] } as any,
    watcher: { heartbeatMs: 50, stallMs: 5000, tickMs: 50, leaseMs: 1000, maxRetriesPerBead: 3 },
    ...over,
  });
}

let n = 0;
const call = (name: string, args: object) => ({ id: `c${++n}`, name, args: JSON.stringify(args) });

/** provider palsu: perilaku ditentukan fungsi */
class Scripted implements Provider {
  name = "mock";
  model = "mock-1";
  cheapModel?: string;
  reqs: ChatRequest[] = [];
  constructor(public fn: (req: ChatRequest, i: number) => Partial<ChatResponse>) {}
  available() { return true; }
  async chat(req: ChatRequest): Promise<ChatResponse> {
    this.reqs.push(req);
    const r = this.fn(req, this.reqs.length - 1);
    return { text: "", toolCalls: [], usage: { input: 10, output: 5 }, ...r };
  }
}

function harness(cfg: Config, p: Provider) {
  const h = new Harness(cfg, { providers: { mock: p } as any });
  cleanup.push(() => { h.stop(); h.db.close(); });
  return h;
}

// ---------------------------------------------------------------- fase 0
describe("waktu & zona waktu", () => {
  test("ISO tanpa offset = waktu user (WIB), bukan zona server", async () => {
    const { parseWhen } = await import("../src/followups.ts");
    const { parseIsoInTz, hasOffset } = await import("../src/time.ts");
    expect(parseWhen("2026-12-09T10:00", "Asia/Jakarta")).toBe(Date.parse("2026-12-09T03:00:00Z"));
    expect(parseIsoInTz("2026-12-09 10:00", "UTC")).toBe(Date.parse("2026-12-09T10:00:00Z"));
    expect(parseWhen("2026-12-09T10:00:00+09:00", "Asia/Jakarta")).toBe(Date.parse("2026-12-09T01:00:00Z"));
    expect(hasOffset("2026-12-09T10:00")).toBe(false);
    expect(hasOffset("2026-12-09T10:00Z")).toBe(true);
    expect(() => parseWhen("besok pagi")).toThrow(/tidak dikenal/);
  });

  test("reminder berulang & batas hari", async () => {
    const { lastBoundary, fmtLocal, isoLocal } = await import("../src/time.ts");
    const { nextOccurrence } = await import("../src/recur.ts");
    const tz = "Asia/Jakarta";
    const a = Date.parse("2026-12-09T03:00:00Z"); // Rab 10:00 WIB
    expect(nextOccurrence("daily", tz, a)).toBe(a + 864e5);
    expect(new Date(nextOccurrence("weekly:mon,fri", tz, a)!).toISOString()).toBe("2026-12-11T03:00:00.000Z"); // Jumat
    expect(new Date(nextOccurrence("weekdays", tz, Date.parse("2026-12-11T03:00:00Z"))!).toISOString()).toBe("2026-12-14T03:00:00.000Z"); // Jumat → Senin
    expect(new Date(nextOccurrence("monthly:15", tz, a)!).toISOString()).toBe("2026-12-15T03:00:00.000Z");
    expect(() => nextOccurrence("tiap kapan", tz, a)).toThrow(/tidak dikenal/);
    // jam 03:30 WIB masih termasuk "hari kemarin" untuk reset jam 04:00
    expect(new Date(lastBoundary(Date.parse("2026-12-09T20:30:00Z"), tz, 4)).toISOString()).toBe("2026-12-08T21:00:00.000Z");
    expect(fmtLocal(a, tz)).toBe("Rab 09 Des 10:00");
    expect(isoLocal(a, tz)).toBe("2026-12-09T10:00:00+07:00");
  });

  test("follow-up diklaim atomik (tidak ditembak dua kali)", () => {
    const h = harness(ws(), new Scripted(() => ({})));
    const f = h.followups.schedule({ dueAt: Date.now() - 1, note: "x" });
    expect(h.followups.markFired(f.id)).toBe(true);
    expect(h.followups.markFired(f.id)).toBe(false);
  });
});

describe("usage, biaya & budget", () => {
  test("harga & token berbobot", async () => {
    const { costUsd, weightedTokens, cacheHitRate, priceFor } = await import("../src/pricing.ts");
    const cfg = ws();
    const p = priceFor(cfg, "claude", "claude-opus-5-5")!;
    const u = { input: 1_000_000, output: 0, cacheRead: 1_000_000, cacheWrite: 0 };
    expect(costUsd(p, u)).toBeCloseTo(4.2);
    expect(weightedTokens(p, u)).toBe(1_050_000); // cache read 0.05× harga input
    expect(weightedTokens(undefined, { input: 100, output: 10, cacheRead: 1000, cacheWrite: 100 })).toBe(100 + 10 + 100 + 125);
    expect(cacheHitRate({ input: 25, cacheRead: 75 })).toBe(0.75);
  });

  test("run & goal mencatat cache, biaya, token berbobot; budget USD menghentikan goal", async () => {
    const cfg = ws({ pricing: { "mock-1": { in: 10, out: 20, cacheRead: 1, cacheWrite: 12.5 } } });
    const p = new Scripted((req) => (/Mode: plan/.test(req.system) ? { usage: { input: 100, output: 10, cacheRead: 900, cacheWrite: 0 } } : {}));
    const h = harness(cfg, p);
    const g = h.goals.create({ title: "x", budget_usd: 0.000001 });
    await h.goals.start(g.id);
    const run = h.db.query("SELECT * FROM runs WHERE goal_id=? AND kind='plan'").get(g.id) as any;
    expect(run.tokens_in).toBe(100);
    expect(run.tokens_cache_read).toBe(900);
    expect(run.cost_usd).toBeCloseTo((100 * 10 + 10 * 20 + 900 * 1) / 1e6);
    const after = h.goals.get(g.id)!;
    expect(after.used_tokens).toBe(100 + 10 + 90);
    expect(after.used_cost_usd).toBeGreaterThan(0);
    // planner tidak membuat bead → needs_review; tapi budget USD sudah lewat:
    h.goals.setStatus(g.id, "active");
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("budget_exhausted");
    const u = h.usageSince(0);
    expect(u.tcr).toBe(900);
    expect(u.hitRate).toBeGreaterThan(0.8);
  });
});

// ---------------------------------------------------------------- fase 1
describe("profile", () => {
  test("bawaan, override profile.json, validasi, filter tool", async () => {
    const { loadProfile, listProfiles, profileDir } = await import("../src/profiles.ts");
    const { toolsFor } = await import("../src/agent/tools.ts");
    const cfg = ws();
    const names = (k: any, p: string) => toolsFor(k, cfg, loadProfile(cfg, p)).map((t) => t.def.name);
    expect(names("review", "reviewer")).not.toContain("shell");
    expect(names("review", "reviewer")).not.toContain("write_file");
    expect(names("review", "reviewer")).toContain("write_report");
    expect(names("work", "coder")).toContain("shell");
    expect(names("work", "researcher")).not.toContain("shell");

    mkdirSync(profileDir(cfg, "coder"), { recursive: true });
    writeFileSync(join(profileDir(cfg, "coder"), "profile.json"), JSON.stringify({ models: { main: "mock/mock-2" }, budgetTokens: 5000 }));
    expect(loadProfile(cfg, "coder")).toMatchObject({ mode: "worker", models: { main: "mock/mock-2" }, budgetTokens: 5000 });

    mkdirSync(profileDir(cfg, "salah"), { recursive: true });
    writeFileSync(join(profileDir(cfg, "salah"), "profile.json"), JSON.stringify({ mode: "worker", persona: "x", toolz: [] }));
    expect(() => loadProfile(cfg, "salah")).toThrow(/field tidak dikenal "toolz"/);
    writeFileSync(join(profileDir(cfg, "salah"), "profile.json"), JSON.stringify({ mode: "worker", persona: "x", tools: ["read_fil"] }));
    expect(() => toolsFor("work", cfg, loadProfile(cfg, "salah"))).toThrow(/tool tidak dikenal: read_fil/);
    expect(listProfiles(cfg).map((p) => p.name)).toContain("asisten");
    expect(() => loadProfile(cfg, "tidakada")).toThrow(/tidak ada/);
  });

  test("updateProfileModels mengubah & menghapus override model secara atomik", async () => {
    const { loadProfile, profileDir, updateProfileModels } = await import("../src/profiles.ts");
    const cfg = ws();
    const p1 = updateProfileModels(cfg, "coder", { main: "mock/mock-2", summarize: "mock/mock-mini" });
    expect(p1.models).toEqual({ main: "mock/mock-2", summarize: "mock/mock-mini" });
    expect(p1.mode).toBe("worker");
    const p2 = updateProfileModels(cfg, "coder", { main: null });
    expect(p2.models).toEqual({ summarize: "mock/mock-mini" });
    const p3 = updateProfileModels(cfg, "coder", { summarize: "" });
    expect(p3.models).toEqual({});
    expect(JSON.parse(readFileSync(join(profileDir(cfg, "coder"), "profile.json"), "utf8"))).toEqual({});
    expect(() => updateProfileModels(cfg, "tidakada", { main: "mock/mock-1" })).toThrow(/tidak ada/);
  });

  test("goal: profile tersimpan, model profile dipakai, evaluasi oleh reviewer (tanpa shell)", async () => {
    const cfg = ws();
    const { profileDir } = await import("../src/profiles.ts");
    mkdirSync(profileDir(cfg, "researcher"), { recursive: true });
    writeFileSync(join(profileDir(cfg, "researcher"), "profile.json"), JSON.stringify({ models: { main: "mock/mock-riset" } }));
    const p = new Scripted((req) => {
      const mode = /Mode: (\w+)/.exec(req.system)?.[1];
      const tools = req.messages.filter((m) => m.role === "tool").length;
      if (mode === "plan") return tools ? { text: "ok" } : { toolCalls: [call("bead_create", { title: "riset" })] };
      if (mode === "work") {
        const id = /## BEAD AKTIF (\S+)/.exec(req.system)![1];
        return tools ? { text: "selesai" } : { toolCalls: [call("bead_close", { id, reason: "beres", handoff: "file ada di hasil/x.md" })] };
      }
      if (mode === "review") return tools >= 2 ? { text: "ok" } : tools ? { toolCalls: [call("goal_complete", { met: true, reason: "ok" })] } : { toolCalls: [call("write_report", { content: "# Hasil" })] };
      return { text: "?" };
    });
    const h = harness(cfg, p);
    const g = h.goals.create({ title: "riset X", profile: "researcher" });
    expect(g.profile).toBe("researcher");
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("done");
    const runs = h.db.query("SELECT kind, profile, model FROM runs WHERE goal_id=? ORDER BY started_at").all(g.id) as any[];
    expect(runs.find((r) => r.kind === "work")).toMatchObject({ profile: "researcher", model: "mock-riset" });
    expect(runs.find((r) => r.kind === "review")).toMatchObject({ profile: "reviewer" });
    const reviewReq = p.reqs.find((r) => /Mode: review/.test(r.system))!;
    expect(reviewReq.tools.map((t) => t.name)).not.toContain("shell");
    expect(reviewReq.system).toContain("Catatan serah-terima");
    expect(reviewReq.system).toContain("file ada di hasil/x.md");
    expect(readFileSync(join(cfg.workspace, "hasil", `${g.id}.md`), "utf8")).toBe("# Hasil");
    // bagian stabil system prompt ditandai; waktu ada di ekor (bagian yang berubah)
    expect(reviewReq.systemStableChars).toBeGreaterThan(0);
    expect(reviewReq.system.slice(0, reviewReq.systemStableChars)).not.toContain("Waktu sekarang");
    expect(() => h.goals.create({ title: "x", profile: "asisten" })).toThrow(/bukan profile worker/);
  });

  test("Claude: breakpoint cache di akhir bagian stabil system", async () => {
    const { ClaudeProvider } = await import("../src/providers/claude.ts");
    expect(ClaudeProvider.systemBlocks("STABILbrief", 6, "5m")).toEqual([
      { type: "text", text: "STABIL", cache_control: { type: "ephemeral" } },
      { type: "text", text: "brief" },
    ]);
    expect(ClaudeProvider.systemBlocks("abc", undefined, "1h")).toEqual([{ type: "text", text: "abc", cache_control: { type: "ephemeral", ttl: "1h" } }]);
  });
});

describe("memori 3 lapis", () => {
  test("user global, profile per profile, project per workspace; migrasi dari 2 file lama", async () => {
    const home = join(tmp(), "home");
    const cfg = ws({}, home);
    mkdirSync(join(cfg.dataDir, "memory"), { recursive: true });
    writeFileSync(join(cfg.dataDir, "memory", "MEMORY.md"), "pakai bun\n§\nport 3000\n");
    writeFileSync(join(cfg.dataDir, "memory", "USER.md"), "nama Evan\n");
    const h = harness(cfg, new Scripted(() => ({})));
    expect(h.memory.entries("project")).toEqual(["pakai bun", "port 3000"]);
    expect(h.memory.entries("user")).toEqual(["nama Evan"]);
    expect(existsSync(join(cfg.dataDir, "memory", "USER.md.bak"))).toBe(true);
    h.memory.forProfile("coder").add("profile", "selalu jalankan test");
    h.memory.forProfile("reviewer").add("profile", "cek kasus tepi");
    expect(h.memory.forProfile("coder").entries("profile")).toEqual(["selalu jalankan test"]);
    expect(h.memory.forProfile("reviewer").render()).toContain("cek kasus tepi");
    expect(h.memory.forProfile("reviewer").render()).not.toContain("selalu jalankan test");
    // workspace lain, home sama: USER & profile ikut, PROJECT tidak
    const h2 = harness(ws({}, home), new Scripted(() => ({})));
    expect(h2.memory.entries("user")).toEqual(["nama Evan"]);
    expect(h2.memory.forProfile("coder").entries("profile")).toEqual(["selalu jalankan test"]);
    expect(h2.memory.entries("project")).toEqual([]);
    // mode chat: tanpa lapis project
    expect(() => h.memory.forProfile("asisten", false).add("project", "x")).toThrow(/tidak tersedia/);
  });
});

// ---------------------------------------------------------------- fase 2
describe("hemat token worker", () => {
  test("output tool lama dipangkas per batch; prefix stabil antar-langkah; recall mengembalikan isi lengkap", async () => {
    const cfg = ws({ memory: { stubKeepTools: 2, stubKeepTokens: 0, stubBatchTokens: 1000, compactTokens: 1e9 } as any });
    writeFileSync(join(cfg.workspace, "big.txt"), "baris\n".repeat(2000));
    let i = 0;
    const p = new Scripted(() => (++i <= 6 ? { toolCalls: [call("read_file", { path: "big.txt", limit: 300 })] } : { text: "selesai" }));
    const h = harness(cfg, p);
    const { runAgent, loadMessages } = await import("../src/agent/loop.ts");
    const r = await runAgent(h, { kind: "work", toolset: "work", system: "s", prompt: "baca" });
    expect(r.status).toBe("done");
    const stubbed = h.bus.recent(500).filter((e) => e.type === "context.stubbed");
    expect(stubbed.length).toBeGreaterThanOrEqual(1);
    expect(stubbed.length).toBeLessThan(5); // per batch, bukan tiap langkah
    // antara dua batch, prefix yang dikirim tidak berubah
    const sigs = p.reqs.map((q) => JSON.stringify(q.messages));
    let stableSteps = 0;
    for (let k = 1; k < sigs.length; k++) if (sigs[k].startsWith(sigs[k - 1].slice(0, -1))) stableSteps++;
    expect(stableSteps).toBeGreaterThanOrEqual(sigs.length - 1 - stubbed.length);
    const msgs = loadMessages(h, r.runId);
    const stub = msgs.find((m) => m.role === "tool" && m.content.includes("recall(")) as any;
    expect(stub).toBeTruthy();
    const ref = /recall\("(#m\d+)"\)/.exec(stub.content)![1];
    // DB tidak diubah, recall mengembalikan output asli
    const { toolsFor } = await import("../src/agent/tools.ts");
    const recall = toolsFor("work", cfg).find((t) => t.def.name === "recall")!;
    const full = await recall.run({ ref }, { cfg, db: h.db, runId: r.runId } as any);
    expect(full.length).toBeGreaterThan(1000);
    expect(full).toContain("baris");
  });

  test("banyak output kecil tidak dipangkas selama masih muat di stubKeepTokens", async () => {
    const run = async (stubKeepTokens: number) => {
      const cfg = ws({ memory: { stubKeepTools: 2, stubKeepTokens, stubBatchTokens: 500, compactTokens: 1e9 } as any });
      writeFileSync(join(cfg.workspace, "a.txt"), "baris\n".repeat(200));
      let i = 0;
      // tiga tool sekaligus per langkah: 2 pesan tool terakhir belum mencakup satu langkah pun
      const read = () => call("read_file", { path: "a.txt" });
      const p = new Scripted(() => (++i <= 4 ? { toolCalls: [read(), read(), read()] } : { text: "selesai" }));
      await (await import("../src/agent/loop.ts")).runAgent(harness(cfg, p), { kind: "work", toolset: "work", system: "s", prompt: "baca" });
      return p.reqs.at(-1)!.messages.filter((m) => m.role === "tool" && m.content.includes("recall(")).length;
    };
    expect(await run(0)).toBeGreaterThan(6);
    expect(await run(1e6)).toBe(0);
    const some = await run(2000);
    expect(some).toBeGreaterThan(0);
    expect(some).toBeLessThan(await run(0));
  });

  test("compaction pakai batas absolut & model murah provider", async () => {
    const cfg = ws({ memory: { compactTokens: 600, keepRecent: 2, stubBatchTokens: 1e9 } as any });
    let i = 0;
    const p = new Scripted((req) => {
      if (!req.tools.length) return { text: "RINGKAS" };
      return ++i < 5 ? { text: "x".repeat(1500), toolCalls: [call("list_dir", {})] } : { text: "selesai" };
    });
    p.cheapModel = "mock-murah";
    const h = harness(cfg, p);
    const { runAgent } = await import("../src/agent/loop.ts");
    const r = await runAgent(h, { kind: "work", toolset: "work", system: "s", prompt: "mulai" });
    expect(r.status).toBe("done");
    const summarize = p.reqs.find((q) => !q.tools.length)!;
    expect(summarize.model).toBe("mock-murah");
    const ev = h.bus.recent(300).find((e) => e.type === "context.compacted")!;
    expect((ev.data as any).model).toBe("mock-murah");
  });
});

// ---------------------------------------------------------------- fase 2.5
describe("keamanan shell", () => {
  test.skipIf(WIN)("kredensial tidak diwariskan ke shell; argv sandbox bwrap menyembunyikan folder rahasia", async () => {
    const { scrubEnv, shellArgv, runShell } = await import("../src/agent/tools.ts");
    expect(scrubEnv({ ANTHROPIC_API_KEY: "k", TELEGRAM_BOT_TOKEN: "t", PATH: "/bin" })).toEqual({ PATH: "/bin" });
    process.env.OPENCODE_API_KEY = "rahasia";
    try {
      const r = await runShell("echo [$OPENCODE_API_KEY]", tmp(), 5000);
      expect(r.out).toBe("[]");
    } finally {
      delete process.env.OPENCODE_API_KEY;
    }
    const cfg = ws({ tools: { sandbox: "bwrap", sandboxNetwork: false } as any });
    if (Bun.which("bwrap")) {
      const argv = shellArgv("ls", cfg.workspace, cfg);
      expect(argv[0]).toBe("bwrap");
      expect(argv.join(" ")).toContain(`--tmpfs ${cfg.homeDir}`);
      expect(argv).toContain("--unshare-net");
      expect(argv.join(" ")).toContain(`--tmpfs ${join(cfg.workspace, ".pralite")}`);
      // jalan sungguhan: rahasia di dalam workspace tetap tersembunyi, jaringan putus, workspace bisa ditulis
      const inner = ws({ tools: { sandbox: "bwrap", sandboxNetwork: false } as any });
      const home2 = join(inner.workspace, "home2");
      mkdirSync(home2, { recursive: true });
      writeFileSync(join(home2, "auth.json"), "RAHASIA");
      const r = await runShell(`echo ok > out.txt && cat out.txt; cat ${home2}/auth.json`, inner.workspace, 20_000, undefined, { ...inner, homeDir: home2 });
      expect(r.out).toContain("ok");
      expect(r.out).not.toContain("RAHASIA");
      expect(readFileSync(join(inner.workspace, "out.txt"), "utf8")).toBe("ok\n");
    } else expect(() => shellArgv("ls", cfg.workspace, cfg)).toThrow(/bubblewrap tidak terpasang/);
  });
});

// ---------------------------------------------------------------- fase 3 & 4
async function assistant(fn: (req: ChatRequest, i: number) => Partial<ChatResponse>, over: any = {}) {
  const { Assistant } = await import("../src/assistant/assistant.ts");
  const home = join(tmp(), "home");
  const p = new Scripted(fn);
  const a = Assistant.load(
    {
      homeDir: home,
      provider: { order: ["mock"] } as any,
      telegram: { allowUsers: ["42"], allowChats: [] },
      assistant: { hostWorkers: false } as any,
      ...over,
    },
    { providers: { mock: p } as any },
  );
  cleanup.push(() => a.close());
  const sent: { chat: string; text: string; buttons?: any }[] = [];
  a.notifier = { send: async (chat, text, buttons) => void sent.push({ chat, text, buttons }) };
  return { a, p, sent, home };
}

describe("asisten", () => {
  test("reminder: wajib offset, konfirmasi waktu WIB, dikirim tanpa LLM dengan tombol, berulang dijadwalkan ulang", async () => {
    const when = new Date(Date.now() + 3600e3);
    const { isoLocal } = await import("../src/time.ts");
    const iso = isoLocal(when.getTime(), "Asia/Jakarta");
    const { a, p, sent } = await assistant((req, i) => {
      const tools = req.messages.filter((m) => m.role === "tool");
      if (i === 0) return { toolCalls: [call("reminder_add", { when: iso.slice(0, 16), title: "meeting" })] };
      if (i === 1) return { toolCalls: [call("reminder_add", { when: iso, title: "meeting", repeat: "daily" })] };
      return { text: `Oke: ${JSON.parse(tools[tools.length - 1].content).when_local}` };
    });
    const reply = await a.chat("42", "jam segini ingetin meeting tiap hari");
    const toolResults = (a.h.db.query("SELECT body FROM messages WHERE role='tool' ORDER BY id").all() as any[]).map((r) => JSON.parse(r.body).content);
    expect(toolResults[0]).toMatch(/tidak punya offset/);
    expect(reply).toContain("WIB");
    expect(p.reqs[0].messages[0].content as string).toMatch(/^\[\w{3} \d{2} \w{3} \d{2}:\d{2} WIB\]/); // waktu di pesan user, bukan system
    expect(p.reqs[0].tools.map((t) => t.name)).toContain("delegate");
    expect(p.reqs[0].tools.map((t) => t.name)).not.toContain("shell");
    const [r] = a.items.reminders();
    expect(r).toMatchObject({ title: "meeting", repeat: "FREQ=DAILY", chat_id: "42" });
    // jatuh tempo → dikirim, lalu dijadwalkan besok
    const calls = p.reqs.length;
    await a.tick(r.due_at! + 1000);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("⏰ meeting");
    expect(sent[0].buttons[0].map((b: any) => b.data)).toEqual([`done:${r.id}`, `snz:${r.id}:10`, `snz:${r.id}:60`]);
    expect(p.reqs.length).toBe(calls); // tanpa LLM
    expect(a.items.get(r.id)!.due_at).toBe(r.due_at! + 864e5);
    await a.tick(r.due_at! + 2000);
    expect(sent).toHaveLength(1); // tidak dobel
  });

  test("reminder tidak direspon → follow-up berkala sampai tombol/balasan; jatah habis berhenti; bisa dimatikan", async () => {
    const { a, sent } = await assistant(() => ({ text: "udah bangun? mantap" }));
    const t0 = Date.now() + 3600e3;
    const wake = a.items.addReminder({ title: "bangun!", dueAt: t0, tz: "Asia/Jakarta", chatId: "42", nagEvery: 5, nagMax: 3 });
    expect(a.items.get(wake.id)).toMatchObject({ nag_every: 5, nag_max: 3 });
    await a.tick(t0 + 1000);
    expect(sent.map((m) => m.text.split("\n")[0])).toEqual(["⏰ bangun!"]);
    await a.tick(t0 + 4 * 60_000); // belum 5 menit
    expect(sent).toHaveLength(1);
    await a.tick(t0 + 5 * 60_000 + 1000);
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain("follow-up 1/3");
    expect(sent[1].buttons[0].map((b: any) => b.data)).toEqual([`ack:${wake.id}`, `snc:${wake.id}:10`]);
    await a.tick(t0 + 5 * 60_000 + 2000);
    expect(sent).toHaveLength(2); // tidak dobel
    // balasan apa pun di chat itu = respon → berhenti
    await a.chat("42", "iya iya udah bangun");
    await a.tick(t0 + 30 * 60_000);
    expect(sent).toHaveLength(2);

    // tanpa respon: berhenti setelah jatah habis, follow-up terakhir ditandai
    const t1 = t0 + 3600e3;
    const r2 = a.items.addReminder({ title: "minum obat", dueAt: t1, tz: "Asia/Jakarta", chatId: "42", nagEvery: 10, nagMax: 2 });
    sent.length = 0;
    for (let m = 0; m <= 60; m += 5) await a.tick(t1 + m * 60_000 + 1000);
    expect(sent.map((x) => x.text.split("\n")[0])).toEqual(["⏰ minum obat", "🔔 minum obat", "🔔 minum obat"]);
    expect(sent[2].text).toContain("follow-up 2/2, terakhir");

    // tombol ✓ di follow-up & tombol selesai di reminder sama-sama menghentikan
    const t2 = t1 + 3600e3;
    const r3 = a.items.addReminder({ title: "jemput", dueAt: t2, tz: "Asia/Jakarta", chatId: "42" });
    await a.tick(t2 + 1000);
    expect(await a.action("42", `ack:${r3.id}`)).toContain("berhenti ngingetin");
    const t3 = t2 + 3600e3;
    const r4 = a.items.addReminder({ title: "rapat", dueAt: t3, tz: "Asia/Jakarta", chatId: "42" });
    sent.length = 0;
    await a.tick(t3 + 1000);
    await a.action("42", `done:${r4.id}`);
    await a.tick(t3 + 11 * 60_000);
    expect(sent).toHaveLength(1);

    // nag_max 0 = tanpa follow-up
    const t4 = t3 + 3600e3;
    a.items.addReminder({ title: "ringan", dueAt: t4, tz: "Asia/Jakarta", chatId: "42", nagMax: 0 });
    sent.length = 0;
    for (let m = 0; m <= 40; m += 10) await a.tick(t4 + m * 60_000 + 1000);
    expect(sent).toHaveLength(1);
    expect(a.items.openNags()).toHaveLength(0);
    void r2;
  });

  test("reminder: RRULE + alert lewat tool (dry run, next, update), alert dikirim dengan tombol skip", async () => {
    const { isoLocal, zonedParts, zonedToUtc } = await import("../src/time.ts");
    const tz = "Asia/Jakarta";
    const p0 = zonedParts(Date.now(), tz);
    // tanggal 1 bulan depan jam 12:00 WIB
    const first = zonedToUtc(p0.mo === 12 ? p0.y + 1 : p0.y, (p0.mo % 12) + 1, 1, 12, 0, 0, tz);
    let id = "";
    const { a, sent } = await assistant((req, i) => {
      const tools = req.messages.filter((m) => m.role === "tool");
      const last = tools.length ? JSON.parse(tools[tools.length - 1].content) : null;
      if (i === 0) return { toolCalls: [call("reminder_add", { when: isoLocal(first, tz), title: "bayar CC BRI", repeat: "FREQ=MONTHLY;BYMONTHDAY=1", alerts: "-P1D", dry_run: true })] };
      if (i === 1) return { toolCalls: [call("reminder_add", { when: isoLocal(first, tz), title: "bayar CC BRI", repeat: "FREQ=MONTHLY;BYMONTHDAY=1" })] };
      if (i === 2) { id = last.id; return { toolCalls: [call("reminder_update", { id, alerts: "-P1D" })] }; }
      return { text: `ok ${last.next.join(" | ")}` };
    });
    await a.chat("42", "ingetin bayar cc tiap tgl 1, warning sehari sebelumnya");
    const results = (a.h.db.query("SELECT body FROM messages WHERE role='tool' ORDER BY id").all() as any[]).map((r) => JSON.parse(r.body).content);
    const parsed = results.map((c: string) => JSON.parse(c));
    expect(parsed[0]).toMatchObject({ dry_run: true, repeat_label: "tiap tanggal 1", alerts_label: "1 hari sebelum" });
    expect(parsed[0].next[0]).toContain("⚠️ alert");
    expect(a.items.reminders()).toHaveLength(1); // dry run tidak menyimpan
    expect(parsed[2]).toMatchObject({ id, alerts: "-P1D" });
    expect(parsed[2].next).toHaveLength(6);
    const it = a.items.get(id)!;
    // alert H-1 terkirim dengan tombol skip/salinan
    await a.tick(it.fire_at! + 1000);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/^⚠️ Besok jam 12:00 .*bayar CC BRI/);
    expect(sent[0].buttons[0].map((b: any) => b.data)).toEqual([`skip:${id}:${it.due_at}`, `snc:${id}:60`]);
    await a.tick(it.fire_at! + 2000);
    expect(sent).toHaveLength(1); // tidak dobel
    // "udah beres" → jatuh tempo bulan ini dilewati, langsung bulan depan
    const msg = await a.action("42", `skip:${id}:${it.due_at}`);
    expect(msg).toMatch(/dilewati — berikutnya/);
    expect(a.items.get(id)!.due_at).toBeGreaterThan(it.due_at!);
    await a.tick(it.due_at! + 1000);
    expect(sent).toHaveLength(1);
    expect(await a.action("42", `skip:${id}:${it.due_at}`)).toMatch(/sudah lewat/);
  });

  test("kejadian di luar chat (reminder terkirim, tombol) disisipkan sekali ke pesan berikutnya; ringkasan chat tanpa status", async () => {
    const { a, p } = await assistant(() => ({ text: "oke" }), { assistant: { hostWorkers: false, maxMessages: 4 } as any, memory: { keepRecent: 2 } as any });
    await a.chat("42", "halo");
    const r = a.items.addReminder({ title: "Ke gudang puzle", dueAt: Date.now() - 1000, tz: "Asia/Jakarta", chatId: "42" });
    await a.tick();
    await a.action("42", `done:${r.id}`);
    await a.chat("42", "lanjut");
    const userMsg = (req: any) => String(req.messages.filter((m: any) => m.role === "user").at(-1).content);
    const chats = () => p.reqs.filter((q: any) => !/Kamu meringkas/.test(q.system ?? ""));
    const withNotes = p.reqs.map(userMsg).find((c) => c.includes("Kejadian di luar chat"))!;
    expect(withNotes).toContain(`⏰ reminder "Ke gudang puzle" terkirim`);
    expect(withNotes).toMatch(/lanjut$/);
    // sekali saja
    await a.chat("42", "terus");
    expect(userMsg(chats().at(-1))).not.toContain("Kejadian di luar chat");
    const { stripStamp } = await import("../src/monitor.ts");
    expect(stripStamp(withNotes)).toBe("lanjut");
    // pemadatan riwayat chat memakai prompt khusus (tanpa status item) & transkrip terbungkus
    const compact = p.reqs.find((q: any) => /percakapan asisten pribadi/.test(q.system ?? "") && /JANGAN tulis status/.test(q.system ?? ""));
    expect(compact).toBeDefined();
    expect(String(compact!.messages[0].content)).toContain("<transcript>");
    expect(String(compact!.messages[0].content)).toContain("</transcript>");
    expect(chats()[0].system).toContain("Asisten** dari Pralite");
  });

  test("compaction menolak hasil pseudo-transkrip dan tidak menimpa riwayat", async () => {
    const { a, p } = await assistant((req) => {
      if (/meringkas percakapan/.test(req.system ?? "")) return { text: "[assistant]  → reminder_update({\"id\":\"x\"})" };
      return { text: "oke" };
    }, { assistant: { hostWorkers: false, maxMessages: 2 } as any, memory: { keepRecent: 1 } as any });
    await a.chat("42", "satu");
    await a.chat("42", "dua");
    const s = a.h.db.query("SELECT run_id FROM chat_sessions WHERE chat_id='42'").get() as any;
    const summaries = a.h.db.query("SELECT COUNT(*) n FROM messages WHERE run_id=? AND summary_of IS NOT NULL").get(s.run_id) as any;
    expect(summaries.n).toBe(0);
    const compacted = a.h.db.query("SELECT COUNT(*) n FROM messages WHERE run_id=? AND compacted=1").get(s.run_id) as any;
    expect(compacted.n).toBe(0);
    expect(p.reqs.some((q: any) => /meringkas percakapan/.test(q.system ?? ""))).toBe(true);
  });

  test("compaction & /new tidak memblokir balasan user walau LLM ringkasan lambat", async () => {
    let releaseCompact!: () => void;
    let releaseSummary!: () => void;
    const compactGate = new Promise<void>((r) => { releaseCompact = r; });
    const summaryGate = new Promise<void>((r) => { releaseSummary = r; });
    const { a, p } = await assistant(() => ({ text: "cepat" }), { assistant: { hostWorkers: false, maxMessages: 2 } as any, memory: { keepRecent: 1 } as any });
    const orig = p.chat.bind(p);
    p.chat = async (req: any) => {
      if (/meringkas percakapan/.test(req.system ?? "")) { await compactGate; return { text: "**Ringkasan percakapan**\n• ok", toolCalls: [], usage: { input: 1, output: 1 }, model: "fake" }; }
      if (/Ringkas percakapan asisten/.test(req.system ?? "")) { await summaryGate; return { text: "• selesai", toolCalls: [], usage: { input: 1, output: 1 }, model: "fake" }; }
      return orig(req);
    };
    expect(await a.chat("42", "satu")).toBe("cepat");
    // giliran kedua memicu compaction yang tertahan di compactGate, tapi reply tetap langsung kembali
    expect(await a.chat("42", "dua")).toBe("cepat");
    releaseCompact();
    // /new langsung menutup sesi tanpa menunggu summaryGate
    await a.newSession("42");
    expect((a.h.db.query("SELECT COUNT(*) n FROM chat_sessions WHERE closed_at IS NULL").get() as any).n).toBe(0);
    releaseSummary();
  });

  test("reminder: gagal kirim → retry dengan backoff; klaim basi dilepas; terlambat ditandai; tombol snooze/selesai", async () => {
    const { a, sent } = await assistant(() => ({ text: "ok" }));
    const t0 = Date.now();
    const r = a.items.addReminder({ title: "minum obat", dueAt: t0 - 3 * 3600e3, tz: "Asia/Jakarta", chatId: "42" });
    let fail = true;
    a.notifier = { send: async (chat, text, buttons) => { if (fail) throw new Error("jaringan putus"); sent.push({ chat, text, buttons }); } };
    await a.tick(t0);
    expect(a.items.get(r.id)).toMatchObject({ status: "pending", attempts: 1 });
    await a.tick(t0 + 1000); // masih backoff
    expect(sent).toHaveLength(0);
    fail = false;
    await a.tick(t0 + 31_000);
    expect(sent[0].text).toMatch(/terlambat 3 jam/);
    expect(a.items.get(r.id)!.status).toBe("sent");
    // klaim basi (proses mati di tengah kirim)
    const r2 = a.items.addReminder({ title: "x", dueAt: t0, tz: "Asia/Jakarta", chatId: "42" });
    a.items.claim(r2.id, t0 - 300_000);
    await a.tick(t0);
    expect(a.items.get(r2.id)!.status).toBe("sent");
    // tombol
    expect(await a.action("42", `snz:${r.id}:10`)).toMatch(/ditunda/);
    expect(a.items.get(r.id)).toMatchObject({ status: "pending" });
    expect(await a.action("42", `done:${r.id}`)).toMatch(/selesai/);
    expect(a.items.get(r.id)!.status).toBe("done");
  });

  test("sesi: lanjut dengan system beku, ditutup saat diam lama/ganti hari, diringkas, bisa dicari", async () => {
    const { a, p } = await assistant((req) => (req.tools.length ? { text: "siap" } : { text: "- user nanya soal anggaran liburan Bali" }));
    await a.chat("42", "anggaran liburan Bali berapa ya");
    await a.chat("42", "oke makasih");
    expect(p.reqs[1].system).toBe(p.reqs[0].system);
    expect(p.reqs[1].messages.length).toBeGreaterThan(p.reqs[0].messages.length);
    const s = a.h.db.query("SELECT * FROM chat_sessions").get() as any;
    expect(a.expired(s, s.last_at + 10 * 60_000)).toBeNull();
    expect(a.expired(s, s.last_at + 4 * 3600e3)).toBe("diam lama");
    // diam lama → tick menutup + meringkas
    a.h.db.query("UPDATE chat_sessions SET last_at=?").run(Date.now() - 5 * 3600e3);
    await a.tick(); await a.settle();
    const closed = a.h.db.query("SELECT * FROM chat_sessions").get() as any;
    expect(closed.close_reason).toBe("diam lama");
    expect(closed.summary).toContain("Bali");
    expect(a.searchHistory("Bali").length).toBeGreaterThan(0);
    // sesi baru membawa ringkasan sesi sebelumnya
    await a.chat("42", "halo lagi");
    expect(p.reqs[p.reqs.length - 1].system).toContain("SESI SEBELUMNYA");
    await a.newSession("42");
    expect((a.h.db.query("SELECT COUNT(*) n FROM chat_sessions WHERE closed_at IS NULL").get() as any).n).toBe(0);
  });

  test("catatan chat: cari seperti kata kunci, baca lengkap, ubah, lalu hapus", async () => {
    const initialBody = `${"Baris panduan.\n".repeat(25)}Lokasi rak B2\nFolder C:\\Arsip_2026`;
    let next: ToolCall | undefined;
    const { a } = await assistant((req) => {
      const last = req.messages.at(-1);
      if (last?.role === "tool") return { text: last.content };
      if (!next) throw new Error("tidak ada operasi catatan untuk giliran ini");
      return { toolCalls: [next] };
    });
    const ask = async (text: string, name: string, args: object) => {
      next = call(name, args);
      return JSON.parse(await a.chat("42", text));
    };
    const todo = a.items.addTodo({ title: "Wi-Fi kantor", body: initialBody, tags: "50%" });
    const similar = a.items.addNote({ title: "Wi-Fi kantor", body: "Lokasi rak A1\nFolder C:\\ArsipX2026", tags: "50X" });
    const { id } = await ask("Catat panduan Wi-Fi kantor", "note_add", { title: "Wi-Fi kantor", body: initialBody, tags: "50%" });
    expect(await ask("Cari catatan lokasi Wi-Fi", "note_search", { query: "50%   B2 KANTOR" })).toEqual([
      { id, title: "Wi-Fi kantor", preview: initialBody.slice(0, 300), tags: "50%" },
    ]);
    expect(await ask("Baca catatan selengkapnya", "note_get", { id })).toMatchObject({ body: initialBody });
    expect(a.items.searchNotes("50%").map((note) => note.id)).toEqual([id]);
    expect(a.items.searchNotes("C:\\Arsip_2026").map((note) => note.id)).toEqual([id]);
    expect(a.items.searchNotes("   ")).toEqual([]);
    expect(a.items.searchNotes("alamat rak B2 gudang").map((note) => [note.id, note.cocok])).toEqual([[id, "sebagian: rak, b2"]]);
    const updatedBody = initialBody.replace("rak B2", "rak C3");
    expect(await ask("Ubah lokasi ke rak C3 dan hapus tag", "note_update", { id, body: updatedBody, tags: "" })).toEqual({
      id, title: "Wi-Fi kantor", body: updatedBody, tags: "",
    });
    expect(a.items.searchNotes("B2")).toEqual([]);
    expect(a.items.searchNotes("C3").map((note) => note.id)).toEqual([id]);
    expect(() => a.items.deleteNote(todo.id)).toThrow(/catatan .* tidak ditemukan/);
    expect(await ask("Hapus catatan dengan lokasi C3", "note_delete", { id })).toMatchObject({ id, deleted: true });
    expect(await ask("Cari catatan Wi-Fi kantor lagi", "note_search", { query: "kantor Wi-Fi" })).toMatchObject([{ id: similar.id }]);
    expect(() => a.items.getNote(id)).toThrow(/tidak ditemukan/);
    expect(() => a.items.updateNote(id, { title: "muncul lagi" })).toThrow(/tidak ditemukan/);
    expect(a.items.todos().map((item) => item.id)).toEqual([todo.id]);
  });

  test("hasil pencarian kosong bukan tool error, dan draf salah tidak masuk riwayat", async () => {
    const { a, p } = await assistant((_req, i) => i === 0
      ? { toolCalls: [call("note_search", { query: "kantor" })] }
      : { text: i === 1 ? "Hasilnya kosong. Gua sempat coba cari lagi pakai kata kunci pendek, tapi dua-duanya error." : "Pencariannya error." });
    const reply = await a.chat("42", "Cari catatan kantor.");
    expect(reply).toBe("Pencarian catatan selesai. Tidak ada hasil yang cocok dengan kata kunci terakhir.");
    expect(p.reqs).toHaveLength(3);
    const history = a.h.db.query("SELECT body FROM messages WHERE role='assistant'").all();
    expect(JSON.stringify(history)).not.toMatch(/dua-duanya error|Pencariannya error/);
  });

  test("jawaban yang membahas kegagalan lain tidak dibuang", async () => {
    // ditegur sekali; model tetap pada jawabannya → disampaikan apa adanya + faktanya
    const quota = "Menurut log semalam, pencarian gagal karena kuota habis.";
    const one = await assistant(() => ({ text: quota }));
    expect(await one.a.chat("42", "kenapa semalam gagal?")).toBe(`${quota}\n\n(Catatan Pralite: belum ada tool yang dijalankan di giliran ini.)`);
    expect(one.p.reqs).toHaveLength(2);
    // pengandaian bukan laporan → tidak ditegur sama sekali
    const two = await assistant(() => ({ text: "Kalau pencariannya gagal, situsnya biasanya memblokir bot." }));
    expect(await two.a.chat("42", "gimana cara kerja pencarian?")).toStartWith("Kalau pencariannya gagal");
    expect(two.p.reqs).toHaveLength(1);
    // hasil tool memang memuat error → laporannya punya dasar
    const three = await assistant((_req, i) => i === 0 ? { toolCalls: [call("note_get", { id: "ID" })] } : { text: "Tool backup gagal semalam karena disk penuh." });
    const note = three.a.items.addNote({ title: "log backup", body: "03:00 backup failed: disk full" });
    three.p.fn = ((f) => (req: ChatRequest, i: number) => i === 0 ? { toolCalls: [call("note_get", { id: note.id })] } : f(req, i))(three.p.fn);
    expect(await three.a.chat("42", "cek log backup")).toBe("Tool backup gagal semalam karena disk penuh.");
    expect(three.p.reqs).toHaveLength(2);
  });

  test("klaim tool error tanpa panggilan dikoreksi, tetapi error sungguhan tetap dilaporkan", async () => {
    const { a, p } = await assistant((req, i) => {
      if (i === 0) return { text: "Tool pencarian catatan lagi gak tersedia, udah gua coba dua kali." };
      if (i === 1) return { toolCalls: [call("note_get", { id: "n_hilang" })] };
      const last = req.messages.at(-1);
      return { text: last?.role === "tool" ? `Tool note_get gagal: ${last.content}` : "Belum ada hasil." };
    });
    expect(await a.chat("42", "Buka catatan n_hilang.")).toMatch(/ERROR: note n_hilang tidak ditemukan/);
    expect(p.reqs).toHaveLength(3);
  });

  test("koreksi klaim error tidak mengulangi tool yang sudah menulis catatan", async () => {
    const create = { title: "Catatan kantor", body: "router di C3" };
    const { a, p } = await assistant((_req, i) => i === 1
      ? { text: "Tool penyimpanan catatan lagi error." }
      : { toolCalls: [call("note_add", create)] });
    const reply = await a.chat("42", "Simpan catatan kantor.");
    expect(a.items.searchNotes("kantor").map(({ title, body }) => ({ title, body }))).toEqual([create]);
    expect(reply).toBe("Tool yang tercatat berhasil: note_add.");
    expect(p.reqs).toHaveLength(3);
  });

  test("memori belajar dari ucapan user, memperbarui nilai saat dikoreksi, dan menunjukkannya di balasan", async () => {
    const say: Record<string, object> = {
      "Aku lebih suka jawaban singkat.": { key: "response_style", value: "singkat", evidence: "Aku lebih suka jawaban singkat." },
      "Koreksi: sebenarnya aku lebih suka jawaban detail.": { key: "response_style", value: "detail", evidence: "sebenarnya aku lebih suka jawaban detail" },
    };
    const { a, p } = await assistant((req) => {
      const last = req.messages.at(-1)!;
      const hit = last.role === "user" ? Object.entries(say).find(([k]) => last.content.includes(k)) : undefined;
      if (hit) return { toolCalls: [call("memory_learn", hit[1])] };
      if (last.role === "user" && last.content.includes("lupakan itu")) return { toolCalls: [call("memory_remove", { target: "user", old: "response_style" })] };
      return { text: "Siap." };
    });
    const memory = a.h.memory.forProfile("asisten", false);
    expect(await a.chat("42", "Aku lebih suka jawaban singkat.")).toBe('Siap.\n\n📝 Diingat: response_style = singkat\n(Salah? Bilang aja "lupakan itu".)');
    expect(memory.entries("user")).toEqual(["pref: response_style=singkat"]);
    // sudah tersimpan persis sama → tidak diumumkan lagi
    expect(await a.chat("42", "Aku lebih suka jawaban singkat.")).toBe("Siap.");
    expect(await a.chat("42", "Koreksi: sebenarnya aku lebih suka jawaban detail.")).toContain("📝 Diingat: response_style = detail (tadinya: singkat)");
    expect(memory.entries("user")).toEqual(["pref: response_style=detail"]);
    expect(await a.chat("42", "lupakan itu")).toBe("Siap.\n\n🗑 Dilupakan: response_style = detail");
    expect(memory.entries("user")).toEqual([]);
    expect(p.reqs[0].system).toContain("memory_learn");
    expect(p.reqs[0].tools.map((tool) => tool.name)).toContain("memory_learn");
  });

  test("memori: bahasa santai & fakta diterima; kutipan karangan, permintaan sesaat, dan rahasia ditolak", async () => {
    const { a } = await assistant(() => ({ text: "Siap." }));
    const memory = a.h.memory.forProfile("asisten", false);
    const learn = (key: string, value: string, text: string, evidence = text) => memory.learnUser(key, value, evidence, text).action;

    expect(learn("panggilan", "bos", "gua gak suka dipanggil bro, panggil bos aja")).toBe("added");
    for (const [key, text] of [
      ["emoji", "gak usah pake emoji"], ["gaya", "jawabnya jangan panjang-panjang"], ["budget_vps", "maks 150rb per bulan"], ["alergi", "gua alergi kacang"],
      ["kota", "inget, rumah gua di Bandung"], ["reminder_lead", "meeting ingetin 15 menit aja deh, 30 kelamaan"], ["bahasa", "mulai sekarang aja pakai bahasa Inggris"],
    ]) expect(learn(key, "isi", text)).toBe("added");
    expect(learn("Kota", "Jakarta", "eh salah, Jakarta")).toBe("updated");
    expect(learn("kota", "Jakarta", "iya Jakarta")).toBe("unchanged");
    expect(memory.search("kota", "user")).toEqual([{ target: "user", text: "pref: kota=Jakarta" }]);

    // kutipan: huruf besar & tanda baca boleh beda, isinya tidak
    expect(learn("sapaan", "pagi", "Mulai sekarang, sapa gua pagi!", "mulai sekarang sapa gua pagi")).toBe("added");
    expect(() => learn("x", "y", "Aku suka detail", "Aku lebih suka singkat")).toThrow(/kutipan/);
    expect(() => learn("x", "y", "halo", "  ")).toThrow(/kutipan/);

    expect(() => learn("gaya", "panjang", "kali ini jawab panjang")).toThrow(/sesaat/);
    expect(() => learn("gaya", "panjang", "gue lebih suka jawaban panjang buat kali ini aja")).toThrow(/sesaat/);
    expect(() => learn("gaya", "panjang", "jawab panjang, kali ini aja ya", "jawab panjang")).toThrow(/sesaat/);
    expect(learn("emoji", "tanpa", "gua ga suka emoji, hari ini aja udah 3x lu pake", "gua ga suka emoji")).toBe("updated");

    expect(() => learn("wifi_password", "kopi1234", "password wifi gua kopi1234")).toThrow(/kredensial/);
    expect(() => learn("wifi", "password kopi1234", "password wifi gua kopi1234")).toThrow(/kredensial/);
  });

  test("user lain hanya bisa menghapus memorinya sendiri; grup tidak punya tool memori USER", async () => {
    const outs: string[] = [];
    const { a, p } = await assistant((req) => {
      const last = req.messages.at(-1)!;
      if (last.role === "tool") outs.push(last.content);
      if (last.role === "user") return { toolCalls: [call("memory_remove", { target: last.content.includes("profil") ? "profile" : "user", old: "rahasia pemilik" })] };
      return { text: "Siap." };
    });
    const owner = a.h.memory.forProfile("asisten", false);
    owner.add("user", "pref: catatan=rahasia pemilik");
    owner.add("profile", "rahasia pemilik di profile");
    a.h.memory.forUser("budi").add("user", "pref: kota=Bogor");
    await a.chat("usr:budi", "lupakan itu");
    await a.chat("usr:budi", "hapus yang di profil");
    expect(outs[0]).toContain("tidak ditemukan");
    expect(outs[1]).toContain("tidak tersedia di mode ini");
    expect(owner.entries("user")).toEqual(["pref: catatan=rahasia pemilik"]);
    expect(owner.entries("profile")).toEqual(["rahasia pemilik di profile"]);
    expect(a.h.memory.forUser("budi").entries("user")).toEqual(["pref: kota=Bogor"]);
    expect(p.reqs[0].tools.map((t) => t.name)).not.toContain("memory_add");
    const { BUILTIN } = await import("../src/profiles.ts");
    for (const name of ["memory_learn", "memory_remove"]) expect(BUILTIN.grup.tools).not.toContain(name);
  });

  test("jawaban langsung atas pertanyaan preferensi bisa dipelajari", async () => {
    const { a } = await assistant((req) => {
      let userIndex = req.messages.length - 1;
      while (userIndex >= 0 && req.messages[userIndex].role !== "user") userIndex--;
      const user = req.messages[userIndex];
      const text = user?.role === "user" ? user.content : "";
      const learned = req.messages.slice(userIndex + 1).some((message) => message.role === "tool" && message.name === "memory_learn");
      if (!learned && text.includes("Atur reminder meeting.")) return { text: "Berapa menit sebelum meeting kamu ingin diingatkan?" };
      if (!learned && text.includes("15 menit")) {
        return { toolCalls: [call("memory_learn", { key: "reminder_lead", value: "15 menit", evidence: "15 menit" })] };
      }
      return { text: "Siap." };
    });
    await a.chat("42", "Atur reminder meeting.");
    await a.chat("42", "15 menit");
    expect(a.h.memory.entries("user")).toContain("pref: reminder_lead=15 menit");
  });

  test("todo someday + rekap mingguan", async () => {
    const { a, sent } = await assistant(() => ({ text: "ok" }));
    a.items.addTodo({ title: "baca One Piece ch.10" });
    const t = a.items.todos()[0];
    a.items.update(t.id, { progress: "udah ch.12" });
    const sunday = Date.parse("2026-12-13T13:00:00Z"); // Minggu 20:00 WIB
    await a.tick(sunday);
    await a.tick(sunday + 60_000);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("One Piece ch.10 (udah ch.12)");
  });
});

describe("delegasi asisten → worker", () => {
  test("researcher langsung dibuat; coder butuh konfirmasi tombol; kabar balik dari events workspace", async () => {
    const { a, sent, home } = await assistant((req) =>
      req.system?.includes("didelegasikan ke worker") ? { text: `Beres 👍\n• ${/CATATAN PEMERIKSA:\n(.*)/.exec(req.messages[0].content as string)?.[1]}` } : { text: "ok" },
    );
    const { addWorkspace } = await import("../src/assistant/workspaces.ts");
    const proj = tmp();
    addWorkspace(a.cfg, proj, "proyekx");
    const r1 = await a.delegate("42", { workspace: "proyekx", title: "riset library X", profile: "researcher" });
    expect(r1.status).toBe("created");
    const w = a.worker(proj);
    const g1 = w.goals.get((r1 as any).goal_id)!;
    expect(g1).toMatchObject({ profile: "researcher", origin: "assistant", status: "active" });
    expect(w.cfg.homeDir).toBe(home);

    const criteria = "• Login berhasil dengan kredensial valid.\n• Pesan jelas jika kata sandi salah.";
    const r2 = await a.delegate("42", { workspace: "proyek", title: "benerin bug login", profile: "coder", criteria, check_cmd: "bun test" });
    expect(r2.status).toBe("pending_confirm");
    const confirm = sent.find((m) => m.text.includes("Konfirmasi delegasi"))!;
    expect(confirm.text.split("\n\n")).toEqual([
      "🔐 Konfirmasi delegasi",
      "benerin bug login",
      "Workspace: proyekx\nWorker: coder",
      `Kriteria selesai\n${criteria}`,
      "Perintah cek\nbun test",
      "⚠️ Worker ini bisa menjalankan perintah shell.",
    ]);
    expect(confirm.buttons[0].map((b: any) => b.data)).toEqual([`dlg:ok:${r2.id}`, `dlg:no:${r2.id}`]);
    expect(w.goals.list()).toHaveLength(1);
    expect(await a.action("42", `dlg:ok:${r2.id}`)).toMatch(/dikirim ke coder/);
    expect(await a.action("42", `dlg:ok:${r2.id}`)).toMatch(/sudah created/);
    const g2 = w.goals.list().find((g) => g.title === "benerin bug login")!;
    expect(g2.profile).toBe("coder");

    // worker selesai → asisten mengabari
    w.goals.setStatus(g2.id, "done", { result: "bug login beres, test lulus" });
    await a.tick();
    await a.settle();
    const done = sent.find((m) => m.text.startsWith("✅ selesai"))!;
    expect(done.text).toContain("bug login beres");
    expect(done.chat).toBe("42");
    expect(a.delegation(r2.id)!.status).toBe("finished");
    await a.tick();
    await a.settle();
    expect(sent.filter((m) => m.text.startsWith("✅")).length).toBe(1);
    expect(() => a.delegate("42", { workspace: "tidakada", title: "x" })).toThrow;
    await expect(a.delegate("42", { workspace: "tidakada", title: "x" })).rejects.toThrow(/tidak terdaftar/);
  });

  test("kabar selesai: dirangkum asisten dari laporan + laporan dilampirkan; LLM gagal → versi mentah", async () => {
    let fail = false;
    const { a, p, sent } = await assistant((req) => {
      if (!req.system?.includes("didelegasikan ke worker")) return { text: "ok" };
      if (fail) throw new Error("kuota habis");
      return { text: "Ada 3 project jalan:\n• Stockbit\n• Kanban\n🔴 SELFY-TIME mati" };
    });
    const files: { chat: string; path: string }[] = [];
    a.notifier.sendFile = async (chat, path) => void files.push({ chat, path });
    const { addWorkspace } = await import("../src/assistant/workspaces.ts");
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const proj = tmp();
    addWorkspace(a.cfg, proj, "vps");
    const r = (await a.delegate("42", { workspace: "vps", title: "analisa vps", profile: "researcher" })) as any;
    const w = a.worker(proj);
    mkdirSync(join(proj, "hasil"), { recursive: true });
    writeFileSync(join(proj, "hasil", `${r.goal_id}.md`), "# Daftar project\n| Stockbit | Running |\n| SELFY-TIME | Stopped |");
    w.goals.setStatus(r.goal_id, "done", { result: "Kriteria terpenuhi: bukti dari bead hx-1" });
    await a.tick();
    await a.settle();
    const msg = sent.find((m) => m.text.startsWith("✅ selesai"))!;
    expect(msg.text).toContain("analisa vps (researcher @ vps)");
    expect(msg.text).toContain("SELFY-TIME mati");
    expect(msg.text).not.toContain("hx-1");
    expect(msg.text).toContain("terlampir");
    const req = p.reqs.find((q) => q.system?.includes("didelegasikan ke worker"))!;
    expect(req.messages[0].content).toContain("| SELFY-TIME | Stopped |");
    expect(files).toEqual([{ chat: "42", path: join(proj, "hasil", `${r.goal_id}.md`) }]);
    expect((a.h.db.query("SELECT COUNT(*) n FROM llm_calls WHERE purpose='delegation_report'").get() as any).n).toBe(1);

    // LLM gagal → tetap dikabari dengan catatan mentah
    fail = true;
    const r2 = (await a.delegate("42", { workspace: "vps", title: "cek disk", profile: "researcher" })) as any;
    w.goals.setStatus(r2.goal_id, "failed", { last_error: "disk penuh" });
    await a.tick();
    await a.settle();
    const f = sent.find((m) => m.text.startsWith("❌ gagal"))!;
    expect(f.text).toContain("cek disk");
    expect(f.text).toContain("⚠ disk penuh");
  });

  test("delegasi butuh konfirmasi: kartu = balasan, teks model tidak dikirim ulang (Telegram); chat CLI tetap dapat teks", async () => {
    const { addWorkspace } = await import("../src/assistant/workspaces.ts");
    const { a, sent } = await assistant((req) => {
      const done = req.messages.some((m) => m.role === "tool" && m.name === "delegate");
      const last = req.messages[req.messages.length - 1];
      if (done && last.role === "tool") return { text: "Udah gua kirim ke worker. Ini belum jalan, tolong tekan tombol konfirmasi ya." };
      if (last.role === "user" && String(last.content).includes("matiin")) return { toolCalls: [call("delegate", { workspace: "vps", title: "matikan kanban dev", profile: "ops" })] };
      return { text: "halo juga" };
    });
    addWorkspace(a.cfg, tmp(), "vps");
    expect(await a.chat("42", "matiin kanban dev")).toBe("");
    expect(sent.filter((m) => m.text.includes("Konfirmasi delegasi"))).toHaveLength(1);
    const card = sent.find((m) => m.text.includes("Konfirmasi delegasi"))!;
    expect(card.text).not.toMatch(/Kriteria selesai|Perintah cek/);
    expect(sent.some((m) => m.text.includes("tekan tombol"))).toBe(false);
    // giliran berikutnya tanpa kartu → balasan normal
    expect(await a.chat("42", "halo")).toBe("halo juga");
    // CLI tidak menerima kartu → teks model tetap jadi balasan
    expect(await a.chat("cli", "matiin kanban dev", "cli")).toContain("tekan tombol");
  });

  test("kabar needs_review tanpa file laporan: progres bead & jawaban terakhir worker ikut dirangkum", async () => {
    const { a, p, sent } = await assistant((req) => req.system?.includes("didelegasikan ke worker") ? { text: "Kanban Dev: app & mysql masih jalan" } : { text: "ok" });
    const { addWorkspace } = await import("../src/assistant/workspaces.ts");
    const proj = tmp();
    addWorkspace(a.cfg, proj, "vps");
    const r = (await a.delegate("42", { workspace: "vps", title: "matikan kanban dev", profile: "researcher" })) as any;
    const w = a.worker(proj);
    const g = w.goals.get(r.goal_id)!;
    const b = w.beads.create({ title: "Inventaris kanban dev", parent: g.epic_id });
    w.beads.update(b.id, { status: "blocked", note: "running: kanban-dev-app-1, kanban-dev-mysql-1" });
    w.beads.update(b.id, { note: 'agen berhenti tanpa menutup bead: Bead SELESAI tapi TIDAK bisa ditutup. Tool bead_close dan bead_update sama-sama "No such tool available".' });
    w.bus.emit("run.done", { goal_id: g.id }, { text: 'sudah berhenti: kanban-dev-queue-1. Tool bead_update tidak tersedia (error "No such tool available").' });
    w.goals.setStatus(g.id, "needs_review", { last_error: "semua bead tersisa blocked" });
    await a.tick();
    await a.settle();
    const req = p.reqs.find((q) => q.system?.includes("didelegasikan ke worker"))!;
    const input = req.messages[0].content as string;
    expect(input).toContain("kanban-dev-mysql-1");
    expect(input).toContain("kanban-dev-queue-1");
    expect(input).not.toContain("tidak ada file laporan");
    // salah diagnosis "tool tidak tersedia" tidak boleh diwariskan ke asisten (nanti jadi instruksi ke worker)
    expect(input).not.toMatch(/no such tool|tidak tersedia|bisa ditutup/i);
    expect(sent.some((m) => m.text.includes("app & mysql masih jalan"))).toBe(true);
    expect(a.progressNotes({ path: proj, goal_id: g.id })).toContain("[blocked] Inventaris kanban dev");
  });

  test("telegram: allowlist user & chat, perintah, pesan ke asisten, tombol", async () => {
    const { a } = await assistant(() => ({ text: "halo juga" }));
    const calls: { method: string; body: any }[] = [];
    const fake = (async (url: string, init: any) => {
      calls.push({ method: url.split("/").pop()!, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, result: true }));
    }) as any;
    const tg = new Telegram(a, "TOKEN", fake);
    const msg = (from: number, text: string, chat: any = { id: from, type: "private" }) => ({ update_id: 1, message: { text, from: { id: from }, chat } });
    await tg.handle(msg(7, "hai"));
    expect(calls.at(-1)!.body.text).toMatch(/Belum diizinkan.*\(7\)/);
    calls.length = 0;
    await tg.handle(msg(42, "hai", { id: -100, type: "group" }));
    expect(calls).toHaveLength(0); // grup tidak diizinkan → diam
    await tg.handle(msg(42, "hai"));
    expect(calls.find((c) => c.method === "sendMessage")!.body).toMatchObject({ chat_id: "42", text: "halo juga" });
    calls.length = 0;
    await tg.handle(msg(42, "/new"));
    expect(calls.at(-1)!.body.text).toMatch(/obrolan baru/);
    const r = a.items.addReminder({ title: "x", dueAt: Date.now() + 60_000, tz: "Asia/Jakarta" });
    calls.length = 0;
    await tg.handle({ update_id: 2, callback_query: { id: "q", data: `snz:${r.id}:10`, from: { id: 42 }, message: { message_id: 5, chat: { id: 42, type: "private" } } } });
    expect(calls.map((c) => c.method)).toEqual(["answerCallbackQuery", "editMessageReplyMarkup", "sendMessage"]);
    await tg.send("42", "y".repeat(9000), [[{ text: "a", data: "b" }]]);
    const parts = calls.filter((c) => c.method === "sendMessage").slice(-3);
    expect(parts).toHaveLength(3);
    expect(parts[2].body.reply_markup).toBeTruthy();
    expect(parts[0].body.reply_markup).toBeUndefined();
  });

  test("telegram: chat non-Telegram (cli) tidak dikirim ke API, diteruskan ke notifier sebelumnya", async () => {
    const { a } = await assistant(() => ({ text: "ok" }));
    const calls: string[] = [];
    const tg = new Telegram(a, "TOKEN", (async (url: string) => { calls.push(url); return new Response(JSON.stringify({ ok: true, result: {} })); }) as any);
    const local: string[] = [];
    a.notifier = { send: async (c: string, t: string) => { local.push(`${c}|${t}`); } };
    (tg as any).loop = async () => {};
    tg.start();
    expect(a.notifier).toBe(tg);
    await Bun.sleep(20);
    expect(calls.filter((u) => /MyCommands$/.test(u)).map((u) => u.split("/").pop())).toEqual(["setMyCommands", "deleteMyCommands", "deleteMyCommands", "deleteMyCommands"]);
    await a.out("cli", "kabar delegasi");
    await tg.sendFile("cli", __filename);
    expect(local).toEqual(["cli|kabar delegasi"]);
    expect(calls.filter((u) => /sendMessage|sendDocument/.test(u))).toHaveLength(0);
    await a.out("42", "halo");
    expect(calls.filter((u) => u.endsWith("/sendMessage"))).toHaveLength(1);
  });

  test("telegram: indikator mengetik diperbarui selama menunggu dan berhenti setelah balasan atau kegagalan", async () => {
    const { a } = await assistant(() => ({ text: "ok" }), { telegram: { allowUsers: ["42", "43"], allowChats: [] } });
    const pending = Promise.withResolvers<string>();
    a.chat = (id) => id === "42" ? pending.promise : Promise.reject(new Error("gagal menjawab"));
    const actions: string[] = [];
    const replies: string[] = [];
    const tg = new Telegram(a, "TOKEN", (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/sendChatAction") && body.action === "typing") {
        actions.push(body.chat_id);
        return new Response("", { status: 503 }); // gagal menampilkan indikator tidak boleh menggagalkan balasan
      }
      if (url.endsWith("/sendMessage")) replies.push(body.text);
      return Response.json({ ok: true, result: true });
    }) as typeof fetch);
    jest.useFakeTimers();
    try {
      const slow = tg.handle({ message: { text: "hai", from: { id: 42 }, chat: { id: 42, type: "private" } } });
      const broken = tg.handle({ message: { text: "hai", from: { id: 43 }, chat: { id: 43, type: "private" } } });
      await expect(broken).rejects.toThrow("gagal menjawab");
      expect(actions).toEqual(["42", "43"]);
      jest.advanceTimersByTime(4000);
      expect(actions).toEqual(["42", "43", "42"]);
      expect(replies).toEqual([]);
      pending.resolve("balasan selesai");
      await slow;
      expect(replies).toEqual(["balasan selesai"]);
      jest.advanceTimersByTime(8000);
      expect(actions).toEqual(["42", "43", "42"]);
    } finally {
      pending.resolve("");
      tg.stop();
      jest.useRealTimers();
    }
  });
});
