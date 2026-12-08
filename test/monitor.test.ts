import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { Harness } from "../src/harness.ts";
import {
  assistantItems, chatItems, chatPulse, chatSearch, chatSend, chatSessions, chatTranscript, itemAction, overview, redactConfig, stripStamp, systemEvents,
} from "../src/monitor.ts";
import type { ChatRequest, ChatResponse, Provider } from "../src/providers/types.ts";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0).reverse()) try { f(); } catch {} });
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-mon-"));
  cleanup.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

class Mock implements Provider {
  name = "mock";
  model = "mock-1";
  seen: ChatRequest[] = [];
  constructor(private reply: (req: ChatRequest) => Partial<ChatResponse> = () => ({ text: "siap bos" })) {}
  available() { return true; }
  async chat(req: ChatRequest): Promise<ChatResponse> {
    this.seen.push(req);
    return { text: "ok", toolCalls: [], usage: { input: 10, output: 5 }, ...this.reply(req) };
  }
}

async function setup() {
  const home = tmp();
  const cfg = loadConfig(tmp(), { homeDir: home, authFile: join(home, "auth.json"), provider: { order: ["mock"] } as any });
  const h = new Harness(cfg, { providers: { mock: new Mock() } });
  cleanup.push(() => { h.stop(); h.db.close(); });
  const { Assistant } = await import("../src/assistant/assistant.ts");
  const p = new Mock();
  const a = Assistant.load(
    { homeDir: home, provider: { order: ["mock"] } as any, telegram: { allowUsers: ["42"], allowChats: [] }, assistant: { hostWorkers: false } as any },
    { providers: { mock: p } as any },
  );
  cleanup.push(() => a.close());
  const sent: { chat: string; text: string }[] = [];
  a.notifier = { send: async (chat, text) => { sent.push({ chat, text }); } };
  return { h, a, p, sent };
}

describe("chat di dashboard", () => {
  test("stempel waktu dibuang, hasil tool ditempel ke panggilannya", () => {
    expect(stripStamp("[Sen 08 Des 10:00 WIB] halo")).toBe("halo");
    expect(stripStamp("[catatan] tetap")).toBe("[catatan] tetap");
    const at = new Date().toISOString();
    const items = chatItems([
      { id: 1, body: { role: "user", content: "[Sen 08/12 10:00 WIB] ingetin jam 3" }, compacted: 0, summary_of: null, created_at: at },
      { id: 2, body: { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "reminder_add", args: '{"title":"x"}' }] }, compacted: 0, summary_of: null, created_at: at },
      { id: 3, body: { role: "tool", toolCallId: "c1", name: "reminder_add", content: "ok r_1" }, compacted: 0, summary_of: null, created_at: at },
      { id: 4, body: { role: "assistant", content: "siap" }, compacted: 0, summary_of: null, created_at: at },
      { id: 5, body: { role: "user", content: "ringkasan lama" }, compacted: 0, summary_of: "1-4", created_at: at },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["user", "assistant", "assistant", "summary"]);
    expect(items[0].text).toBe("ingetin jam 3");
    expect(items[1].tools![0]).toMatchObject({ name: "reminder_add", result: "ok r_1" });
  });

  test("sesi, transkrip, pencarian, pulse, dan outbox dari dashboard", async () => {
    const { h, a, sent } = await setup();
    await a.chat("42", "beliin kopi besok pagi", "telegram");
    const pulse0 = chatPulse(h).key;

    const list = chatSessions(h);
    expect(list.sessions).toHaveLength(1);
    expect(list.sessions[0]).toMatchObject({ chat_id: "42", channel: "telegram", open: true, n: 2 });
    expect(list.sessions[0].last).toMatchObject({ role: "assistant", text: "siap bos" });

    const t = chatTranscript(h, list.sessions[0].id);
    expect(t.items.map((i) => i.kind)).toEqual(["user", "assistant"]);
    expect(t.items[0].text).toBe("beliin kopi besok pagi");
    expect((t.session as any).system).toBeUndefined();

    const found = chatSearch(h, "kopi");
    expect(found[0]).toMatchObject({ session_id: list.sessions[0].id, role: "user" });
    expect(found[0].snip).toContain("\u0001kopi\u0002");

    // tanya asisten dari dashboard → diproses proses asisten, balasan juga ke Telegram
    chatSend(h, { chat_id: "42", mode: "ask", text: "jadi jam berapa?" });
    expect(chatTranscript(h, list.sessions[0].id).items.at(-1)).toMatchObject({ kind: "outbox", status: "pending" });
    a.processOutbox();
    await Bun.sleep(50);
    expect(sent.map((s) => s.text)).toEqual(["💻 dari dashboard: jadi jam berapa?", "siap bos"]);
    const t2 = chatTranscript(h, list.sessions[0].id);
    expect(t2.items.filter((i) => i.kind === "user").map((i) => i.text)).toEqual(["beliin kopi besok pagi", "jadi jam berapa?"]);
    expect(t2.items.some((i) => i.kind === "outbox")).toBe(false);
    expect(t2.items.find((i) => i.text === "jadi jam berapa?")!.via).toBe("dashboard");
    expect(chatPulse(h).key).not.toBe(pulse0);

    // kirim langsung sebagai bot
    chatSend(h, { chat_id: "42", mode: "send", text: "tes dari dashboard" });
    a.processOutbox();
    await Bun.sleep(20);
    expect(sent.at(-1)).toEqual({ chat: "42", text: "tes dari dashboard" });
    expect(chatTranscript(h, list.sessions[0].id).items.at(-1)).toMatchObject({ kind: "outbox", mode: "send", status: "done" });

    // chat dashboard ("web") tidak dikirim ke Telegram
    const before = sent.length;
    chatSend(h, { chat_id: "web", text: "halo dari web" });
    a.processOutbox();
    await Bun.sleep(50);
    expect(sent.length).toBe(before);
    expect(chatSessions(h, { channel: "dashboard" }).sessions[0]).toMatchObject({ chat_id: "web", chat: { name: "dashboard" } });

    expect(() => chatSend(h, { chat_id: "web", mode: "send", text: "x" })).toThrow();
    expect(() => chatSend(h, { chat_id: "42; drop", text: "x" })).toThrow();
    expect(() => chatSend(h, { chat_id: "42", text: "  " })).toThrow();
  });
});

describe("item asisten dari dashboard", () => {
  test("buat, ubah, tunda, selesai, batal", async () => {
    const { h } = await setup();
    const due = Date.now() + 3600_000;
    const r = itemAction(h, { op: "create", kind: "reminder", title: "minum obat", due_at: due, repeat: "daily" }) as any;
    expect(r).toMatchObject({ kind: "reminder", repeat: "FREQ=DAILY", status: "pending", due_at: due });
    itemAction(h, { op: "update", id: r.id, title: "minum obat pagi", repeat: "" });
    const t = itemAction(h, { op: "create", kind: "todo", title: "baca buku" }) as any;
    itemAction(h, { op: "update", id: t.id, progress: "bab 2" });
    const n = itemAction(h, { op: "create", kind: "note", title: "wifi kantor", body: "rak B2", tags: "kantor" });
    let all = assistantItems(h);
    expect(all.reminders[0]).toMatchObject({ title: "minum obat pagi", repeat: null });
    expect(all.todos[0]).toMatchObject({ progress: "bab 2" });
    expect(all.notes[0]).toMatchObject({ title: "wifi kantor", body: "rak B2" });
    itemAction(h, { op: "update", id: n.id, title: "wifi cabang", tags: "" });
    expect(assistantItems(h).notes[0]).toMatchObject({ id: n.id, title: "wifi cabang", body: "rak B2", tags: "" });
    itemAction(h, { op: "cancel", id: n.id });
    expect(assistantItems(h).notes).toEqual([]);
    expect(() => itemAction(h, { op: "update", id: n.id, title: "wifi baru" })).toThrow(/tidak ditemukan/);
    itemAction(h, { op: "snooze", id: r.id, minutes: 10 });
    itemAction(h, { op: "done", id: t.id });
    all = assistantItems(h);
    expect(all.todos).toHaveLength(0);
    expect(all.todosDone[0].id).toBe(t.id);
    itemAction(h, { op: "cancel", id: r.id });
    expect(assistantItems(h).reminders).toHaveLength(0);
    expect(() => itemAction(h, { op: "create", kind: "reminder", title: "x" })).toThrow();
    expect(() => itemAction(h, { op: "create", kind: "reminder", title: "x", due_at: due, repeat: "tiap kadang" })).toThrow();
  });
});

describe("beranda & sistem", () => {
  test("overview merangkum chat, reminder, error; config disamarkan", async () => {
    const { h, a } = await setup();
    await a.chat("42", "halo", "telegram");
    itemAction(h, { op: "create", kind: "reminder", title: "rapat", due_at: Date.now() + 60_000 });
    a.h.bus.emit("telegram.error", {}, { error: "HTTP 502" });
    const o = overview(h);
    expect(o.counts.chatToday).toBe(1);
    expect(o.counts.msgsToday).toBe(1);
    expect(o.reminders[0].title).toBe("rapat");
    expect(o.counts.errors24h).toBeGreaterThanOrEqual(1);
    expect(o.timeline.some((x: any) => x.kind === "chat" && x.text === "halo")).toBe(true);
    const ev = systemEvents(h, { level: "error" });
    expect(ev.events[0]).toMatchObject({ type: "telegram.error", source: "assistant", error: true });
    expect(redactConfig({ gateway: { token: "abc", host: "x" }, telegram: { allowUsers: ["1"] }, apiKey: "k" })).toEqual({ gateway: { token: "••••", host: "x" }, telegram: { allowUsers: ["1"] }, apiKey: "••••" });
  });
});
