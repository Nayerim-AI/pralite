import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { account } from "../src/agent/loop.ts";
import { channelsReport, getChannelState, sessionTranscript, setChannelState } from "../src/channels.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { Harness } from "../src/harness.ts";
import { cacheSavingsUsd, canonicalModel, priceFor } from "../src/pricing.ts";
import { ClaudeCodeProvider, classifyCliError, parseCliUsage, splitForCli } from "../src/providers/claude-code.ts";
import type { ChatRequest, ChatResponse, Provider } from "../src/providers/types.ts";
import { usageReport, usageRuns, usageText } from "../src/usage.ts";
/** perilaku khusus Unix (sh, symlink tanpa hak admin, line ending git, CLI palsu ber-shebang) — diuji di CI Linux */
const WIN = process.platform === "win32";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0).reverse()) try { f(); } catch {} });
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-usage-"));
  cleanup.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

class Fixed implements Provider {
  name = "mock";
  model = "mock-1";
  constructor(private reply: (req: ChatRequest) => Partial<ChatResponse> = () => ({ text: "ok" })) {}
  available() { return true; }
  async chat(req: ChatRequest): Promise<ChatResponse> {
    return { text: "ok", toolCalls: [], usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 20 }, ...this.reply(req) };
  }
}

function harness(home: string, ws = tmp(), over: any = {}) {
  const cfg = loadConfig(ws, { homeDir: home, authFile: join(home, "auth.json"), provider: { order: ["mock"] } as any, ...over });
  const h = new Harness(cfg, { providers: { mock: new Fixed() } });
  cleanup.push(() => { h.stop(); h.db.close(); });
  return h;
}

describe("harga & alias", () => {
  test("alias Claude Code dipetakan ke tabel harga; hemat cache dihitung", () => {
    expect(canonicalModel("sonnet")).toBe("claude-sonnet-5-5");
    expect(canonicalModel("opus[1m]")).toBe("claude-opus-5-5");
    expect(canonicalModel("gpt-6")).toBe("gpt-6");
    const cfg = loadConfig(tmp(), { homeDir: tmp() });
    expect(priceFor(cfg, "claude-code", "haiku")).toEqual(cfg.pricing["claude-haiku-5-5"]);
    const p = cfg.pricing["claude-sonnet-5-5"]; // in 2, cacheRead 0.1, cacheWrite 2.5
    expect(cacheSavingsUsd(p, { cacheRead: 1e6 })).toBeCloseTo(1.9);
    expect(cacheSavingsUsd(p, { cacheWrite: 1e6 })).toBeCloseTo(-0.5);
  });
});

describe("provider claude-code", () => {
  test("system stabil + tool ke file prompt, bagian berubah ke input", () => {
    const tools = [{ name: "x", description: "d", parameters: {} }];
    const { stable, volatile } = splitForCli({ system: "STABIL## BEAD 1", systemStableChars: 6, tools });
    expect(stable).toContain("STABIL");
    expect(stable).toContain('"name":"x"');
    expect(stable).not.toContain("BEAD");
    expect(volatile).toBe("## BEAD 1");
    expect(splitForCli({ system: "semua", tools: [] }).volatile).toBe("");
  });

  test.skipIf(WIN)("model memanggil tool lewat jalur native CLI → diulang sekali dengan teguran, usage dijumlah", async () => {
    const { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const bin = mkdtempSync(join(tmpdir(), "pralite-fakecli-"));
    const log = join(bin, "inputs.log");
    const out = (o: object) => JSON.stringify({ type: "result", subtype: "success", is_error: false, usage: { input_tokens: 1, output_tokens: 2 }, total_cost_usd: 0.01, structured_output: o });
    writeFileSync(join(bin, "claude"), `#!/bin/sh
if [ "$1" = "auth" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}'; exit 0; fi
cat >> "${log}"; echo >> "${log}"
n=$(wc -l < "${log}")
if [ "$n" -le 1 ]; then echo '${out({ text: 'bead_close: No such tool available', toolCalls: [] })}'
else echo '${out({ text: "", toolCalls: [{ name: "bead_close", args: '{"id":"hx-1"}' }] })}'; fi
`);
    chmodSync(join(bin, "claude"), 0o755);
    try {
      const p = new ClaudeCodeProvider("haiku", undefined, join(bin, "claude"));
      const r = await p.chat({ system: "s", messages: [{ role: "user", content: "tutup bead" }], tools: [{ name: "bead_close", description: "d", parameters: {} }], sessionId: "t" });
      expect(r.toolCalls.map((c) => c.name)).toEqual(["bead_close"]);
      expect(r.usage).toMatchObject({ input: 2, output: 4 });
      expect(r.costUsd).toBeCloseTo(0.02);
      const inputs = readFileSync(log, "utf8").trim().split("\n");
      expect(inputs).toHaveLength(2);
      expect(inputs[0]).not.toContain("wrong channel");
      expect(inputs[1]).toContain("wrong channel");
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });

  test("klasifikasi error CLI: limit 5 jam (subtype success + is_error) bukan fatal, pesan asli ikut", () => {
    const r = classifyCliError({ type: "result", subtype: "success", is_error: true, api_error_status: 429, api_error: "usage_limit_reached", result: "You've hit your 5-hour limit · resets 6am (UTC)" }, "", 1);
    expect(r.kind).toBe("limit");
    expect(r.message).toBe("kuota Claude Code habis: You've hit your 5-hour limit · resets 6am (UTC)");
    expect(classifyCliError({ result: "You've hit your 5-hour limit" }).kind).toBe("limit");
    expect(classifyCliError({ api_error_status: 401, result: "x" }).kind).toBe("auth");
    expect(classifyCliError({ api_error_status: 529 }).kind).toBe("transient");
    expect(classifyCliError({ subtype: "success", result: "aneh" }).message).toBe("Claude Code gagal (success, fatal): aneh");
  });

  test("usage dari modelUsage: nama model asli, semua panggilan internal, biaya CLI", () => {
    const r = parseCliUsage({
      usage: { input_tokens: 2, output_tokens: 6, cache_read_input_tokens: 0, cache_creation_input_tokens: 100 },
      modelUsage: {
        "claude-sonnet-5-5": { inputTokens: 50, outputTokens: 80, cacheReadInputTokens: 9000, cacheCreationInputTokens: 700, canonicalModel: "claude-sonnet-5-5" },
        "claude-haiku-5-5": { inputTokens: 1100, outputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
      },
      total_cost_usd: 0.0123,
    }, "sonnet");
    expect(r.model).toBe("claude-sonnet-5-5");
    expect(r.usage).toEqual({ input: 1150, output: 100, cacheRead: 9000, cacheWrite: 700 });
    expect(r.costUsd).toBe(0.0123);
    // CLI lama tanpa modelUsage
    expect(parseCliUsage({ usage: { input_tokens: 3, output_tokens: 4 } }, "haiku")).toMatchObject({ model: undefined, usage: { input: 3, output: 4 } });
  });
});

describe("laporan pemakaian", () => {
  test.skipIf(WIN)("llm_calls per panggilan, alias & biaya dari provider, lintas sumber (workspace + asisten + terdaftar)", () => {
    const home = tmp();
    const h = harness(home);
    // asisten & workspace lain di DB terpisah
    const asstWs = join(home, "assistant");
    mkdirSync(asstWs, { recursive: true });
    const a = harness(home, asstWs);
    const other = tmp();
    writeFileSync(join(home, "workspaces.json"), JSON.stringify({ lain: other }));
    const o = harness(home, other);

    const run = (hh: Harness, kind: string) => {
      const id = `run_${kind}_${Math.random().toString(36).slice(2, 8)}`;
      hh.db.query("INSERT INTO runs (id,kind,status,started_at,heartbeat_at) VALUES (?,?,'done',?,0)").run(id, kind, new Date().toISOString());
      return id;
    };
    const r1 = run(h, "work");
    account(h, r1, undefined, { text: "", toolCalls: [], usage: { input: 1000, output: 500, cacheRead: 9000, cacheWrite: 1000 }, provider: "claude-code", model: "sonnet" }, { latencyMs: 2000 });
    const r2 = run(a, "chat");
    a.db.query("INSERT INTO chat_sessions (id,chat_id,run_id,started_at,last_at,channel) VALUES ('ses_1','42',?,?,?,'telegram')").run(r2, Date.now(), Date.now());
    account(a, r2, undefined, { text: "", toolCalls: [], usage: { input: 10, output: 10 }, provider: "claude-code", model: "claude-haiku-5-5" });
    account(a, r2, undefined, { text: "", toolCalls: [], usage: { input: 5, output: 5 }, provider: "claude-code", model: "claude-haiku-5-5" }, { purpose: "session_summary" });
    const r3 = run(o, "plan");
    // model tanpa harga: biaya dari provider; OpenCode Go langganan → tidak masuk tagihan
    account(o, r3, undefined, { text: "", toolCalls: [], usage: { input: 100, output: 100 }, provider: "opencode-go", model: "kimi-k3", costUsd: 0.5 });
    account(o, r3, undefined, { text: "", toolCalls: [], usage: { input: 100, output: 100 }, provider: "api-berbayar", model: "model-x", costUsd: 0.25 });

    const rep = usageReport(h, { days: 7 });
    expect(rep.sources.map((s) => s.id).sort()).toEqual(["assistant", `ws:${h.cfg.workspace.split("/").pop()}`, "ws:lain"].sort());
    expect(rep.totals.calls).toBe(5);
    expect(rep.totals.runs).toBe(3);
    const sonnet = rep.byModel.find((m) => m.model === "claude-sonnet-5-5")!;
    expect(sonnet.provider).toBe("claude-code");
    expect(sonnet.subscription).toBe(true);
    expect(sonnet.cost).toBeCloseTo((1000 * 2 + 500 * 10 + 9000 * 0.1 + 1000 * 2.5) / 1e6);
    expect(sonnet.savings).toBeGreaterThan(0);
    const kimi = rep.byModel.find((m) => m.model === "kimi-k3")!;
    expect(kimi).toMatchObject({ subscription: true, priced: true });
    expect(kimi.cost).toBeCloseTo(0.5);
    expect(rep.totals.costBilled).toBeCloseTo(0.25);
    expect(rep.totals.costSubscription).toBeGreaterThan(0.5);
    expect(rep.byKind.some((k) => k.purpose === "session_summary")).toBe(true);
    expect(rep.daily.length).toBeGreaterThan(0);
    expect(rep.dayList).toHaveLength(7);
    expect(rep.totals.avgLatencyMs).toBe(2000);

    const only = usageReport(h, { days: 1, source: "assistant" });
    expect(only.totals.calls).toBe(2);

    const runs = usageRuns(h, { days: 7 });
    expect(runs).toHaveLength(3);
    expect(runs.find((x) => x.source === "assistant")!.channel).toBe("telegram");
    expect(usageText(rep)).toContain("claude-code/claude-sonnet-5-5");
    expect(usageText(usageReport(h, { days: 1, source: "ws:lain" }))).toContain("opencode-go/kimi-k3");
  });

  test("riwayat lama (runs tanpa llm_calls) dipindah sekali; biaya alias dihitung ulang", () => {
    const dir = tmp();
    const db = openDb(dir);
    db.exec("DELETE FROM kv; DELETE FROM llm_calls;");
    db.query("INSERT INTO runs (id,kind,status,provider,model,tokens_in,tokens_out,tokens_cache_read,tokens_cache_write,started_at,heartbeat_at) VALUES ('run_old','chat','done','claude-code','sonnet',4,156,664,8640,?,0)").run(new Date().toISOString());
    db.close();
    const h = harness(tmp(), dir.replace(/\/\.pralite$/, ""), { dataDir: dir });
    const rows = h.db.query("SELECT * FROM llm_calls").all() as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0].purpose).toBe("legacy");
    const rep = usageReport(h, { days: 1 });
    expect(rep.byModel[0].model).toBe("claude-sonnet-5-5");
    expect(rep.byModel[0].cost).toBeGreaterThan(0);
    // tidak dobel saat dibuka lagi
    const again = openDb(dir);
    expect((again.query("SELECT COUNT(*) n FROM llm_calls").get() as any).n).toBe(1);
    again.close();
  });
});

describe("koneksi", () => {
  test("status channel dari proses asisten, sesi telegram & transkrip", async () => {
    const home = tmp();
    const h = harness(home);
    const { Assistant } = await import("../src/assistant/assistant.ts");
    const a = Assistant.load(
      { homeDir: home, provider: { order: ["mock"] } as any, telegram: { allowUsers: ["42"], allowChats: [] }, assistant: { hostWorkers: false } as any },
      { providers: { mock: new Fixed(() => ({ text: "halo!" })) } as any },
    );
    cleanup.push(() => a.close());
    writeFileSync(join(home, "auth.json"), JSON.stringify({ telegram: { token: "T" } }));
    expect(await a.chat("42", "hai", "telegram")).toBe("halo!");
    await a.tick();

    let rep = channelsReport(h);
    expect(rep.assistant.alive).toBe(true);
    const tg = rep.channels.find((c) => c.id === "telegram")!;
    expect(tg.configured).toBe(true);
    expect(tg.status).toBe("offline"); // proses jalan tapi bot belum polling
    setChannelState(a.h.db, "telegram", { status: "online", bot: "@bot_test" });
    rep = channelsReport(h);
    expect(rep.channels.find((c) => c.id === "telegram")).toMatchObject({ status: "online", bot: "@bot_test", sessions: 1 });
    expect(rep.channels.find((c) => c.id === "discord")!.status).toBe("not_configured");
    expect(rep.sessions[0]).toMatchObject({ channel: "telegram", chat_id: "42", open: true, messages: 2 });
    expect(rep.sessions[0].tokens).toBeGreaterThan(0);

    // mode grup WhatsApp dari dashboard menimpa mode config di laporan
    const { setGroupSetting } = await import("../src/wa-groups.ts");
    setChannelState(a.h.db, "whatsapp", { status: "online", groups: [{ id: "1@g.us", subject: "A", mode: "observe", configMode: "observe", allowed: true }, { id: "2@g.us", subject: "B", mode: null, allowed: false }] });
    setGroupSetting(h.cfg.homeDir, "1@g.us", "active");
    setGroupSetting(h.cfg.homeDir, "2@g.us", "observe");
    let groups = channelsReport(h).channels.find((c) => c.id === "whatsapp")!.groups!;
    expect(groups).toMatchObject([{ id: "1@g.us", mode: "active", configMode: "observe", setting: "active" }, { id: "2@g.us", mode: "observe", configMode: null, setting: "observe" }]);
    setGroupSetting(h.cfg.homeDir, "1@g.us", null);
    setGroupSetting(h.cfg.homeDir, "2@g.us", "off");
    groups = channelsReport(h).channels.find((c) => c.id === "whatsapp")!.groups!;
    expect(groups).toMatchObject([{ id: "1@g.us", mode: "observe", setting: null }, { id: "2@g.us", mode: null, allowed: false, setting: "off" }]);

    setChannelState(a.h.db, "telegram", { status: "error", detail: "HTTP 401" });
    expect(getChannelState(a.h.db, "telegram")).toMatchObject({ status: "error", detail: "HTTP 401", bot: "@bot_test" });
    setChannelState(a.h.db, "telegram", { status: "online" });
    expect(getChannelState(a.h.db, "telegram")!.detail).toBeUndefined();
    // throttle per DB: tulisan di DB lain tidak menahan DB ini
    const other = openDb(tmp());
    cleanup.push(() => other.close());
    setChannelState(other, "x", { status: "online" }, 60_000);
    setChannelState(a.h.db, "x", { status: "online" }, 60_000);
    expect(getChannelState(a.h.db, "x")).toBeTruthy();

    const t = sessionTranscript(h, rep.sessions[0].id);
    expect(t.messages.map((m: any) => m.body.role)).toEqual(["user", "assistant"]);
    expect(t.calls).toHaveLength(1);
    expect((t.session as any).system).toBeUndefined();
  });

  test("telegram /usage membalas ringkasan tanpa memanggil LLM", async () => {
    const home = tmp();
    const { Assistant } = await import("../src/assistant/assistant.ts");
    const p = new Fixed();
    let calls = 0;
    const orig = p.chat.bind(p);
    p.chat = async (r) => { calls++; return orig(r); };
    const a = Assistant.load({ homeDir: home, provider: { order: ["mock"] } as any, telegram: { allowUsers: ["42"], allowChats: [] }, assistant: { hostWorkers: false } as any }, { providers: { mock: p } as any });
    cleanup.push(() => a.close());
    await a.chat("42", "hai");
    const before = calls;
    const { Telegram } = await import("../src/integrations/telegram.ts");
    const sent: any[] = [];
    const tg = new Telegram(a, "TOKEN", (async (url: string, init: any) => {
      sent.push({ method: url.split("/").pop(), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, result: true }));
    }) as any);
    await tg.handle({ update_id: 1, message: { text: "/usage 7", from: { id: 42 }, chat: { id: 42, type: "private" } } });
    expect(calls).toBe(before);
    const text = sent.find((s) => s.method === "sendMessage")!.body.text;
    expect(text).toContain("Pemakaian 7 hari");
    expect(text).toContain("mock/mock-1");
  });
});

describe("gateway", () => {
  test("endpoint pemakaian & koneksi", async () => {
    const home = tmp();
    const h = harness(home);
    const id = "run_gw";
    h.db.query("INSERT INTO runs (id,kind,status,started_at,heartbeat_at) VALUES (?,'work','done',?,0)").run(id, new Date().toISOString());
    account(h, id, undefined, { text: "", toolCalls: [], usage: { input: 1, output: 1 }, provider: "mock", model: "mock-1" });
    const { serve } = await import("../src/gateway.ts");
    const s = serve(h, 0, "127.0.0.1");
    cleanup.push(() => s.stop(true));
    const base = `http://127.0.0.1:${s.port}`;
    const rep = await (await fetch(`${base}/api/usage/report?days=1`)).json();
    expect(rep.totals.calls).toBe(1);
    const runs = await (await fetch(`${base}/api/usage/runs?days=1`)).json();
    expect(runs[0].id).toBe(id);
    const det = await (await fetch(`${base}/api/usage/runs/${encodeURIComponent(runs[0].source)}/${id}`)).json();
    expect(det.calls).toHaveLength(1);
    const ch = await (await fetch(`${base}/api/channels`)).json();
    expect(ch.channels.map((c: any) => c.id)).toEqual(["dashboard", "telegram", "whatsapp", "discord", "cli"]);
    expect((await fetch(`${base}/api/usage/report?source=nope`)).status).toBe(400);
    const setG = (body: any) => fetch(`${base}/api/whatsapp/group`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await setG({ id: "bukan-grup", mode: "observe" })).status).toBe(400);
    expect((await setG({ id: "9@g.us", mode: "galak" })).status).toBe(400);
    expect((await setG({ id: "9@g.us", mode: "observe" })).status).toBe(200);
    expect(JSON.parse(readFileSync(join(h.cfg.homeDir, "wa-groups.json"), "utf8"))).toEqual({ "9@g.us": "observe" });
    expect((await setG({ id: "9@g.us", mode: null })).status).toBe(200);
    expect(JSON.parse(readFileSync(join(h.cfg.homeDir, "wa-groups.json"), "utf8"))).toEqual({});
    const setL = (body: any) => fetch(`${base}/api/whatsapp/limits`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await setL({ groupDigestPerDay: -1 })).status).toBe(400);
    expect((await setL({ groupDigestPerDay: 2.5 })).status).toBe(400);
    expect((await setL({ nope: 3 })).status).toBe(400);
    const lim = await (await setL({ groupDigestPerDay: 50, groupActivePerDay: 0 })).json();
    const waCh = lim.channels.find((c: any) => c.id === "whatsapp");
    expect(waCh.limits.groupDigestPerDay).toEqual({ value: 50, config: 20, set: 50 });
    expect(waCh.limits.groupActivePerDay.value).toBe(0);
    await setL({ groupDigestPerDay: null });
    expect(JSON.parse(readFileSync(join(h.cfg.homeDir, "wa-limits.json"), "utf8"))).toEqual({ groupActivePerDay: 0 });
    // batas per grup: digabung per grup, null = hapus, nilai/ID salah ditolak tanpa mengubah yang lain
    expect((await setL({ groups: { "8@g.us": 5, "9@g.us": 0 } })).status).toBe(200);
    for (const bad of [{ groups: { "8@g.us": -1 } }, { groups: { "bukan-grup": 3 } }, { groups: { "8@g.us": 1.5 } }, { groups: [3] }, { groups: null }]) expect((await setL(bad)).status).toBe(400);
    expect((await setL({ groups: { "9@g.us": null } })).status).toBe(200);
    expect(JSON.parse(readFileSync(join(h.cfg.homeDir, "wa-limits.json"), "utf8"))).toEqual({ groupActivePerDay: 0, groups: { "8@g.us": 5 } });
    await setL({ groups: { "8@g.us": null } });
    expect(JSON.parse(readFileSync(join(h.cfg.homeDir, "wa-limits.json"), "utf8"))).toEqual({ groupActivePerDay: 0 });
    // pantauan
    const ov = await (await fetch(`${base}/api/overview`)).json();
    expect(ov.goals.total).toBe(0);
    expect((await (await fetch(`${base}/api/chat/sessions`)).json()).sessions).toEqual([]);
    expect((await (await fetch(`${base}/api/system/info`)).json()).version).toBeTruthy();
    expect((await (await fetch(`${base}/api/system/events?level=error`)).json()).events).toBeArray();
    // tanpa DB asisten: kirim ditolak dengan pesan jelas
    const sendRes = await fetch(`${base}/api/chat/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: "42", text: "hai" }) });
    expect(sendRes.status).toBe(400);
    expect((await sendRes.json()).error).toContain("DB asisten");
  });
});
