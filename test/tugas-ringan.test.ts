// Tugas ringan tanpa goal berlapis: cek server langsung, delegasi sekali jalan, langkah habis, dan "udah cukup".
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Assistant } from "../src/assistant/assistant.ts";
import { localizeJournal, parseUnits, scrubLog, serverCheck, unhealthy, unitLine, type Runner } from "../src/assistant/server-check.ts";
import { assistantTools, scopeTools } from "../src/assistant/tools.ts";
import { addWorkspace } from "../src/assistant/workspaces.ts";
import { loadConfig } from "../src/config.ts";
import { parseQuestion, STUCK_OPTIONS } from "../src/goals.ts";
import { Harness } from "../src/harness.ts";
import { BUILTIN } from "../src/profiles.ts";
import { alertFor } from "../src/alerts.ts";
import { Discord } from "../src/integrations/discord.ts";
import { FailoverProvider } from "../src/providers/index.ts";
import { classifyHttp, ProviderError, type ChatRequest, type ChatResponse, type Msg, type Provider } from "../src/providers/types.ts";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0).reverse()) try { f(); } catch {} });
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-ringan-"));
  cleanup.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};
let n = 0;
const call = (name: string, args: object) => ({ id: `c${++n}`, name, args: JSON.stringify(args) });
const res = (text: string, toolCalls: any[] = []): ChatResponse => ({ text, toolCalls, usage: { input: 10, output: 5 } });
const beadOf = (req: ChatRequest) => /## BEAD AKTIF (\S+)/.exec(req.system)![1];
const modeOf = (req: ChatRequest) => /Mode: (\w+)/.exec(req.system)?.[1];
const lastUser = (ms: Msg[]) => String([...ms].reverse().find((m) => m.role === "user")?.content ?? "");
const until = async (ok: () => boolean) => { for (let i = 0; i < 300 && !ok(); i++) await Bun.sleep(10); };

type Work = (req: ChatRequest) => ChatResponse | Promise<ChatResponse>;
function setup(work: Work, over: any = {}) {
  const home = tmp();
  const seen: string[] = [];
  const mock: Provider = {
    name: "mock", model: "m", available: () => true,
    chat: async (req) => {
      if (!req.tools.length) return res("ringkasan");
      const mode = modeOf(req) ?? "chat";
      seen.push(mode);
      if (mode === "plan") return req.messages.some((m) => m.role === "tool") ? res("ok") : res("", [call("bead_create", { title: "Langkah" })]);
      if (mode === "review") return res("", [call("goal_complete", { met: true, reason: "beres" })]);
      return work(req);
    },
  };
  const cfg = loadConfig(tmp(), {
    homeDir: home, authFile: join(home, "auth.json"), provider: { order: ["mock"] } as any,
    watcher: { heartbeatMs: 50, stallMs: 5000, llmStallMs: 5000, tickMs: 50, leaseMs: 1000, maxRetriesPerBead: 2 },
    goal: { maxStepsPerRun: 14 } as any, ...over,
  });
  const h = new Harness(cfg, { providers: { mock } });
  cleanup.push(() => { h.stop(); h.db.close(); });
  return { h, home, seen, mock };
}

describe("tugas ringan", () => {
  test("satu langkah: tanpa perencanaan & pemeriksaan, hasil langkahnya jadi jawaban", async () => {
    const { h, seen } = setup((req) => {
      expect(lastUser(req.messages)).toContain("tugas ringan");
      return req.messages.some((m) => m.role === "tool") ? res("beres") : res("", [call("bead_close", { id: beadOf(req), reason: "nginx sudah direstart, port 80 menjawab 200" })]);
    });
    const g = h.goals.create({ title: "Restart nginx", profile: "ops", light: true });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)).toMatchObject({ status: "done", result: "nginx sudah direstart, port 80 menjawab 200" });
    expect(new Set(seen)).toEqual(new Set(["work"]));
    expect(h.beads.get(g.epic_id)!.status).toBe("closed");
  });

  test("tugas ringan yang menulis kode tetap diperiksa reviewer; goal biasa tetap direncanakan", async () => {
    const { h, seen } = setup((req) => (req.messages.some((m) => m.role === "tool") ? res("beres") : res("", [call("bead_close", { id: beadOf(req), reason: "ok" })])));
    const g = h.goals.create({ title: "Ganti teks tombol", profile: "coder", light: true });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(seen).toContain("review");
    expect(seen).not.toContain("plan");
    const big = h.goals.create({ title: "Aplikasi baru", profile: "ops" });
    await h.goals.start(big.id);
    expect(h.goals.get(big.id)!.status).toBe("done");
    expect(seen).toContain("plan");
  });

  test("delegasi: ops default kecil, coder default besar; ukuran bisa dipilih", async () => {
    const { h, home, mock } = setup(() => res("ok"));
    const a = Assistant.load({ homeDir: home, provider: { order: ["mock"] } as any, assistant: { hostWorkers: false } as any }, { providers: { mock } as any });
    cleanup.push(() => a.close());
    const cards: string[] = [];
    a.notifier = { send: async (_c, t) => void cards.push(t) };
    addWorkspace(a.cfg, h.cfg.workspace, "ws");
    const size = async (req: any) => a.delegation((await a.delegate("42", { workspace: "ws", title: "X", ...req })).id)!.size;
    expect(await size({ profile: "ops" })).toBe("kecil");
    expect(cards[0]).toContain("tugas ringan");
    expect(await size({ profile: "coder" })).toBe("besar");
    expect(await size({ profile: "ops", size: "besar" })).toBe("besar");
    // setelah dikonfirmasi, goal-nya langsung satu langkah
    const d = await a.delegate("42", { workspace: "ws", title: "Restart nginx", criteria: "nginx jalan", profile: "ops" });
    await a.action("42", `dlg:ok:${d.id}`);
    h.beads.reloadIfChanged();
    const g = h.goals.get(a.delegation(d.id)!.goal_id!)!;
    expect(h.beads.children(g.epic_id)).toMatchObject([{ title: "Restart nginx", description: "nginx jalan" }]);
  });
});

describe("langkah hampir habis", () => {
  test("agen disuruh menyimpulkan dan temuannya tersimpan, bukan diulang dari nol", async () => {
    let told = 0;
    let onlyClosing: string[] = [];
    const { h } = setup((req) => {
      if (lastUser(req.messages).includes("[harness] Sisa")) told++;
      if (!req.tools.some((t) => t.name === "list_dir")) {
        onlyClosing = req.tools.map((t) => t.name);
        return res("", [call("bead_close", { id: beadOf(req), reason: "hermes dinonaktifkan sejak 9 Des; log lama belum dicek" })]);
      }
      return res("", [call("list_dir", { path: "." })]);
    });
    const g = h.goals.create({ title: "Kenapa hermes mati", profile: "ops", light: true });
    await h.goals.start(g.id);
    expect(told).toBeGreaterThan(0);
    expect(onlyClosing.sort()).toEqual(["ask_user", "bead_close", "bead_create", "bead_update"]);
    expect(h.goals.get(g.id)).toMatchObject({ status: "done", result: "hermes dinonaktifkan sejak 9 Des; log lama belum dicek" });
    expect(h.db.query("SELECT status FROM runs WHERE goal_id=?").all(g.id)).toEqual([{ status: "done" }]);
  });

  test("ditutup tepat di langkah terakhir = selesai, bukan gagal", async () => {
    let steps = 0;
    const { h } = setup((req) => (++steps === 14 ? res("", [call("bead_close", { id: beadOf(req), reason: "pas" })]) : res("", [call("bead_update", { id: beadOf(req), note: `n${steps}` })])));
    const g = h.goals.create({ title: "Pas", profile: "ops", light: true });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(steps).toBe(14);
  });

  test("belum selesai → progres dicatat, percobaan berikutnya diberi tahu supaya melanjutkan", async () => {
    let runs = 0;
    const { h } = setup((req) => {
      const first = String(req.messages.find((m) => m.role === "user")!.content);
      if (first.includes("Percobaan sebelumnya berhenti: batas 14 langkah tercapai")) {
        runs = 2;
        expect(req.system).toContain("tinggal halaman login");
        return req.messages.some((m) => m.role === "tool") ? res("beres") : res("", [call("bead_close", { id: beadOf(req), reason: "lengkap" })]);
      }
      if (lastUser(req.messages).includes("[harness] Sisa"))
        return req.messages.some((m) => m.role === "tool" && m.name === "bead_update") ? res("saya catat dulu") : res("", [call("bead_update", { id: beadOf(req), note: "tinggal halaman login" })]);
      return res("", [call("list_dir", { path: "." })]);
    });
    const g = h.goals.create({ title: "Ubah semua halaman", profile: "ops", light: true });
    await h.goals.start(g.id);
    expect(runs).toBe(2);
    expect(h.goals.get(g.id)!.status).toBe("done");
  });
});

describe("langkah habis berulang", () => {
  test("dua kali mentok → langsung bertanya, dengan temuan yang sudah ada", async () => {
    let limited = 0;
    const { h } = setup((req) => {
      if (lastUser(req.messages).includes("[harness] Sisa"))
        return req.messages.some((m) => m.role === "tool" && m.name === "bead_update") ? res("dicatat") : res("", [call("bead_update", { id: beadOf(req), note: "database port 5433 menolak koneksi" })]);
      return res("", [call("list_dir", { path: "." })]);
    }, { watcher: { heartbeatMs: 50, stallMs: 5000, llmStallMs: 5000, tickMs: 50, leaseMs: 1000, maxRetriesPerBead: 5 } });
    h.bus.on((e: any) => { if (e.type === "run.failed") limited++; });
    const g = h.goals.create({ title: "Kenapa api mati", profile: "ops", light: true });
    await h.goals.start(g.id);
    expect(limited).toBe(2); // bukan sampai maxRetriesPerBead
    const q = parseQuestion(h.goals.get(g.id)!.question)!;
    expect(q.text).toContain("Yang sudah ketemu:");
    expect(q.text).toContain("database port 5433 menolak koneksi");
    expect(q.options).toEqual(Object.values(STUCK_OPTIONS));
  });
});

describe("model dihentikan provider", () => {
  const dead = () => new ProviderError("HTTP 410: ModelDeprecated", "model");
  const prov = (name: string, gone: string[], seen: string[]): Provider => ({
    name, model: `${name}-1`, available: () => true,
    chat: async (r) => { const m = r.model ?? `${name}-1`; seen.push(`${name}/${m}`); if (gone.includes(m)) throw dead(); return res("ok"); },
  });
  const ask = { system: "", messages: [], tools: [], sessionId: "s" };

  test("status & pesan provider dikenali; error lain soal model tidak ikut", () => {
    expect(classifyHttp(410)).toBe("model");
    expect(classifyHttp(400, `{"detail":"The 'gpt-x' model is not supported when using Codex with a ChatGPT account."}`)).toBe("model");
    expect(classifyHttp(404, `{"error":{"code":"model_not_found"}}`)).toBe("model");
    expect(classifyHttp(400, "The model `abc-1.5` does not exist")).toBe("model");
    expect(classifyHttp(400, "this model does not support image input")).toBe("fatal");
    expect(classifyHttp(400, "model x-1: temperature is not supported")).toBe("fatal");
    expect(classifyHttp(404, "page not found")).toBe("fatal");
    expect(classifyHttp(403, "model not found")).toBe("auth");
  });

  test("diganti model default provider itu, lalu provider berikutnya; tidak dicoba terus-menerus", async () => {
    const seen: string[] = [], ev: any[] = [];
    const f = new FailoverProvider([prov("a", [], seen), prov("b", ["b-lama"], seen)], 0);
    f.onEvent = (type, d) => void ev.push([type, d.model, d.to]);
    f.setPreferred({ provider: "b", model: "b-lama" });
    expect(await f.chat(ask)).toMatchObject({ provider: "b", model: "b-1" });
    expect(await f.chat(ask)).toMatchObject({ provider: "b", model: "b-1" });
    expect(seen).toEqual(["b/b-lama", "b/b-1", "b/b-1"]);
    expect(ev).toEqual([["provider.model_gone", "b-lama", "b/b-1"]]);
    f.setPreferred({ provider: "b", model: "b-lama" }); // dipilih ulang → dicoba lagi
    await f.chat(ask);
    expect(seen.slice(3)).toEqual(["b/b-lama", "b/b-1"]);

    const g = new FailoverProvider([prov("a", ["a-1", "a-lama"], seen), prov("b", [], seen)], 0);
    expect(await g.chat(ask, { provider: "a", model: "a-lama" })).toMatchObject({ provider: "b", model: "b-1" });
    const none = new FailoverProvider([prov("a", ["a-1", "a-lama"], seen)], 0);
    await expect(none.chat(ask, { provider: "a", model: "a-lama" })).rejects.toMatchObject({ kind: "model" });
  });

  test("goal tetap selesai dengan pengganti; tanpa pengganti dijeda sekali, bukan gagal berkali-kali", async () => {
    let gone = ["m-lama"];
    const { h, mock } = setup((req) => (req.messages.some((m) => m.role === "tool") ? res("beres") : res("", [call("bead_close", { id: beadOf(req), reason: "beres" })])));
    const chat = mock.chat.bind(mock);
    mock.chat = async (req) => { if (gone.includes(req.model ?? "m")) throw dead(); return chat(req); };
    const alerts: string[] = [];
    h.bus.on((e: any) => { const a = alertFor(e); if (a) alerts.push(a.text); });
    const a = h.goals.create({ title: "A", profile: "ops", light: true, model: "mock/m-lama" });
    await h.goals.start(a.id);
    expect(h.goals.get(a.id)!.status).toBe("done");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("m-lama sudah tidak tersedia di mock. Sementara memakai mock/m.");

    gone = ["m-lama", "m"];
    const b = h.goals.create({ title: "B", profile: "ops", light: true });
    await h.goals.start(b.id);
    expect(h.goals.get(b.id)).toMatchObject({ status: "paused" });
    expect(h.goals.get(b.id)!.last_error).toContain("pilih model lain");
    expect(h.db.query("SELECT status FROM runs WHERE goal_id=?").all(b.id)).toEqual([{ status: "interrupted" }]);
    gone = [];
    await h.goals.resume(b.id);
    expect(h.goals.get(b.id)!.status).toBe("done");
  });
});

test("tugas ringan bisa dipilih dari Discord", async () => {
  expect(Discord.commandLine("goal", { judul: "Cek log", profile: "ops", ukuran: "ringan" })).toBe("goal --ringan @ops Cek log");
  expect(Discord.commandLine("goal", { judul: "Cek log", ukuran: "biasa" })).toBe("goal Cek log");
  const { h } = setup(() => res("ok"), { discord: { allowUsers: ["7"] } });
  await new Discord(h, "x").handle("goal --ringan @ops Cek log | tahu penyebabnya", "7");
  const [g] = h.goals.list();
  expect(g).toMatchObject({ title: "Cek log", criteria: "tahu penyebabnya", profile: "ops" });
  expect(h.goals.isLight(g!)).toBe(true);
  h.goals.pause(g!.id);
});

describe("goal macet & dihentikan user", () => {
  /** gagal terus sampai `fixed` */
  const stuck = () => {
    const st = { fixed: false };
    const s = setup((req) => {
      if (st.fixed) return req.messages.some((m) => m.role === "tool" && m.name === "bead_close") ? res("ok") : res("", [call("bead_close", { id: beadOf(req), reason: "beres" })]);
      throw new Error("alat rusak");
    });
    return { ...s, st };
  };

  test("pertanyaan otomatis punya pilihan; 'Coba lagi' benar-benar mencoba lagi", async () => {
    const { h, st } = stuck();
    const g = h.goals.create({ title: "Cek log", profile: "ops", light: true });
    await h.goals.start(g.id);
    expect(h.goals.get(g.id)!.status).toBe("needs_review");
    expect(parseQuestion(h.goals.get(g.id)!.question)!.options).toEqual(Object.values(STUCK_OPTIONS));
    const before = (h.db.query("SELECT COUNT(*) n FROM runs WHERE goal_id=?").get(g.id) as any).n;
    st.fixed = true;
    expect(h.goals.instruct(g.id, STUCK_OPTIONS.retry)).toMatchObject({ mode: "answer" });
    await until(() => h.goals.get(g.id)!.status === "done");
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect((h.db.query("SELECT COUNT(*) n FROM runs WHERE goal_id=?").get(g.id) as any).n).toBe(before + 1);
  });

  test("'Cukup' menutup goal dengan temuan yang ada; 'Batalkan' membatalkan", async () => {
    const { h } = stuck();
    const g = h.goals.create({ title: "Diagnosis", profile: "ops" });
    const a = h.beads.create({ title: "Data layanan", parent: g.epic_id });
    h.beads.close(a.id, "11 layanan, hermes-gateway mati");
    h.beads.create({ title: "Kumpulkan log", parent: g.epic_id });
    await h.goals.start(g.id);
    expect(h.goals.instruct(g.id, STUCK_OPTIONS.finish)).toMatchObject({ mode: "finish", status: "done" });
    const done = h.goals.get(g.id)!;
    expect(done.result).toContain("• Data layanan: 11 layanan, hermes-gateway mati");
    expect(done.result).not.toContain("gagal/macet"); // catatan harness bukan temuan
    expect(done.question).toBeNull();
    expect(h.beads.children(g.epic_id).every((b) => b.status === "closed")).toBe(true);

    const c = h.goals.create({ title: "Lain", profile: "ops", light: true });
    await h.goals.start(c.id);
    expect(h.goals.instruct(c.id, "batalkan")).toMatchObject({ mode: "cancel", status: "cancelled" });
    // belum ada temuan sama sekali → tidak pura-pura selesai
    const e = h.goals.create({ title: "Kosong", profile: "ops", light: true });
    expect(h.goals.finish(e.id).status).toBe("cancelled");
    // jawaban bebas & pertanyaan dari agen tidak ikut dianggap pilihan ini
    const q = h.goals.create({ title: "Tanya", profile: "ops", light: true, status: "paused" });
    h.goals.ask(q.id, { text: "Hapus data lama?", options: ["Batalkan", "Lanjut"], source: "agent" });
    expect(h.goals.instruct(q.id, "Batalkan").mode).toBe("answer");
  });

  test("goal_stop dari chat menghentikan run yang sedang jalan di proses lain", async () => {
    let started = false;
    const { h, home, mock } = setup((req) => new Promise((_ok, no) => { started = true; req.signal?.addEventListener("abort", () => no(Object.assign(new Error("abort"), { name: "AbortError" }))); }));
    const a = Assistant.load({ homeDir: home, provider: { order: ["mock"] } as any, assistant: { hostWorkers: false } as any }, { providers: { mock } as any });
    cleanup.push(() => a.close());
    addWorkspace(a.cfg, h.cfg.workspace, "ws");
    const g = h.goals.create({ title: "Diagnosis", profile: "ops" });
    const b = h.beads.create({ title: "Data", parent: g.epic_id });
    h.beads.close(b.id, "hermes mati sejak 9 Des");
    h.beads.create({ title: "Log", parent: g.epic_id });
    h.start();
    void h.goals.start(g.id);
    await until(() => started);
    const stop = assistantTools(a.cfg).find((t) => t.def.name === "goal_stop")!;
    const out = JSON.parse(await stop.run({ id: g.id, mode: "finish" }, { assistant: a, chatId: "cli", cfg: a.cfg } as any));
    expect(out).toMatchObject({ status: "done", findings: "• Data: hermes mati sejak 9 Des" });
    await until(() => !h.goals.isRunningHere(g.id));
    expect(h.goals.isRunningHere(g.id)).toBe(false);
    expect(h.goals.get(g.id)!.status).toBe("done");
    expect(h.db.query("SELECT status FROM runs WHERE goal_id=? AND kind='work'").all(g.id)).toEqual([{ status: "aborted" }]);
    expect(() => a.goalStop(g.id, "cancel")).toThrow("sudah selesai");
    expect(() => a.goalStop("goal_x", "cancel")).toThrow("tidak ditemukan");
  });
});

describe("server_check", () => {
  const SHOW = [
    ["Id=pralite-serve.service", "Description=Pralite gateway", "ActiveState=active", "SubState=running", "UnitFileState=enabled", "Result=success", "NRestarts=0", "StateChangeTimestampMonotonic=1000000"],
    ["Id=hermes-gateway.service", "Description=Hermes", "ActiveState=inactive", "SubState=dead", "UnitFileState=disabled", "Result=success", "NRestarts=0", "StateChangeTimestampMonotonic=0"],
    ["Id=youtube-24h.service", "Description=YouTube", "ActiveState=activating", "SubState=auto-restart", "UnitFileState=enabled", "Result=resources", "NRestarts=1234", "StateChangeTimestampMonotonic=5000000"],
  ].map((b) => b.join("\n"));
  const fake = (log = "") => {
    const cmds: string[][] = [];
    const run: Runner = async (argv) => {
      cmds.push(argv);
      const line = argv.join(" ");
      if (argv[0] === "systemctl" && !argv.includes("--user")) return { code: 0, out: "" };
      if (line.includes("list-units") && line.includes("--type=service")) return { code: 0, out: "pralite-serve.service loaded active running Pralite gateway\nyoutube-24h.service loaded activating auto-restart YouTube\nhantu.service not-found inactive dead hantu\n" };
      if (line.includes("list-unit-files") && line.includes("--type=service")) return { code: 0, out: "hermes-gateway.service disabled enabled\npralite-serve.service enabled enabled\n" };
      if (line.includes(" show ")) return { code: 0, out: SHOW.filter((b) => argv.includes(b.slice(3, b.indexOf("\n")))).join("\n\n") };
      if (argv[0] === "docker" && argv[1] === "ps") return { code: 0, out: "wordpress-app\tUp 2 weeks\nrusak\tRestarting (1) 5 seconds ago\nlama\tExited (143) 8 weeks ago\n" };
      if (argv[0] === "journalctl") return { code: 0, out: log };
      return { code: 127, out: "" };
    };
    return { run, cmds };
  };
  const assistant = () => {
    const { h, home, mock } = setup(() => res("ok"));
    const a = Assistant.load({ homeDir: home, provider: { order: ["mock"] } as any, timezone: "Asia/Jakarta", assistant: { hostWorkers: false } as any }, { providers: { mock } as any });
    cleanup.push(() => a.close());
    addWorkspace(a.cfg, h.cfg.workspace, "ws");
    return { a, h };
  };

  test("status unit dibaca benar: jalan, sengaja mati, dan mati-nyala terus", () => {
    const [serve, hermes, yt] = parseUnits(SHOW.join("\n\n"), "user", Date.parse("2026-12-23T17:00:00Z"), 3600);
    expect(unitLine(serve, "Asia/Jakarta")).toBe("pralite-serve.service: 🟢 jalan sejak Rab 23 Des 23:00 — Pralite gateway");
    expect(unitLine(hermes, "Asia/Jakarta")).toContain("mati, dinonaktifkan (tidak ikut nyala saat boot) (kapan matinya tidak tercatat)");
    expect(unitLine(yt, "Asia/Jakarta")).toContain("🔴 mati-nyala terus, sudah 1234x");
    expect([serve, hermes, yt].map(unhealthy)).toEqual([false, false, true]);
  });

  test("ringkas: yang bermasalah di depan, plus goal yang belum selesai", async () => {
    const { a, h } = assistant();
    h.goals.create({ title: "Goal nyangkut", status: "paused" });
    const out = await serverCheck(a, { about: "ringkas" }, fake().run);
    expect(out).toContain("Bermasalah:\n- youtube-24h.service");
    expect(out).toContain("Docker: 1 dari 3 kontainer jalan; bermasalah: rusak (Restarting (1) 5 seconds ago)\n");
    expect(out).toContain("[paused] Goal nyangkut");
    expect(out).toMatch(/RAM [\d.]+\/[\d.]+ GB/);
    expect(out).not.toContain("hantu");
  });

  test("layanan & log: dicari dengan sebagian nama; nama dari model tidak pernah masuk ke perintah", async () => {
    const { a } = assistant();
    const f = fake("1766505400.123456 opi python[1]: gagal konek pakai token=abc123rahasia\n");
    expect(await serverCheck(a, { about: "layanan", name: "Hermes" }, f.run)).toContain("hermes-gateway.service: ⚪ mati, dinonaktifkan");
    const log = await serverCheck(a, { about: "log", name: "youtube", lines: 9999 }, f.run);
    expect(log).toContain("Sel 23 Des 22:56 python[1]: gagal konek");
    expect(log).not.toContain("abc123rahasia");
    expect(f.cmds.find((c) => c[0] === "journalctl")).toEqual(["journalctl", "_SYSTEMD_USER_UNIT=youtube-24h.service", "-n", "200", "--no-pager", "-q", "-o", "short-unix"]);
    const evil = fake();
    expect(await serverCheck(a, { about: "log", name: "pralite; rm -rf /tmp/jahat --vacuum" }, evil.run)).toContain("tidak ada layanan");
    expect(evil.cmds.flat().join(" ")).not.toMatch(/jahat|vacuum/);
    await expect(serverCheck(a, { about: "layanan" }, evil.run)).rejects.toThrow("nama");
  });

  test("tanpa systemd (Windows/macOS) tetap menjawab, bukan error", async () => {
    const { a } = assistant();
    const none: Runner = async () => ({ code: 127, out: "" });
    for (const about of ["ringkas", "jadwal", "proses"] as const) expect((await serverCheck(a, { about }, none)).length).toBeGreaterThan(10);
    expect(await serverCheck(a, { about: "ringkas" }, none)).toContain("systemd tidak tersedia");
  });

  test("rahasia di log disensor", () => {
    const s = scrubLog("GET https://api.telegram.org/bot1234567890:AAExampleExampleExampleExample12345/getUpdates\npostgres://app:hunter22@db/x Authorization: Bearer abcdefghijkl\nDISCORD_TOKEN=zzzzzzzz port 5433 failed");
    for (const x of ["AAExample", "hunter22", "abcdefghijkl", "zzzzzzzz"]) expect(s).not.toContain(x);
    expect(s).toContain("port 5433 failed");
    expect(localizeJournal("bukan jurnal", "Asia/Jakarta")).toBe("bukan jurnal");
  });

  test("hanya untuk asisten pemilik: tidak ada di profile grup, pribadi, atau saat delegasi dimatikan", () => {
    const { a } = assistant();
    expect(BUILTIN.asisten.tools).toContain("server_check");
    for (const p of ["pribadi", "grup"]) for (const t of ["server_check", "goal_stop"]) expect(BUILTIN[p].tools).not.toContain(t);
    expect(scopeTools(assistantTools(a.cfg), { enabled: false, allWorkspaces: false, workspaces: [], profiles: [] }).map((t) => t.def.name)).not.toContain("server_check");
    expect(a.system("42")).toContain("server_check SEKARANG");
    expect(a.system("42", BUILTIN.pribadi)).not.toContain("server_check SEKARANG");
  });
});
