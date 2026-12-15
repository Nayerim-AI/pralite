import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatRequest, ChatResponse, Provider } from "../src/providers/types.ts";
import { canonicalJid, messageText, waAllowed, waLoggedIn, WhatsApp, type WaSocket } from "../src/integrations/whatsapp.ts";
import { pickButton, waButtons, waChunks, waFormat } from "../src/integrations/wa-format.ts";

const dirs: string[] = [];
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) try { f(); } catch {}
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-wa-"));
  dirs.push(d);
  return d;
};

class Scripted implements Provider {
  name = "mock";
  model = "mock-1";
  reqs: ChatRequest[] = [];
  constructor(public fn: (req: ChatRequest, i: number) => Partial<ChatResponse>) {}
  available() { return true; }
  async chat(req: ChatRequest): Promise<ChatResponse> {
    this.reqs.push(req);
    return { text: "", toolCalls: [], usage: { input: 10, output: 5 }, ...this.fn(req, this.reqs.length - 1) };
  }
}

async function assistant(fn: (req: ChatRequest, i: number) => Partial<ChatResponse> = () => ({ text: "oke" }), over: any = {}) {
  const { Assistant } = await import("../src/assistant/assistant.ts");
  const home = join(tmp(), "home");
  const p = new Scripted(fn);
  const a = Assistant.load(
    {
      homeDir: home,
      provider: { order: ["mock"] } as any,
      telegram: { allowUsers: ["42"], allowChats: [] },
      whatsapp: { allowNumbers: ["628111"], enabled: true },
      assistant: { hostWorkers: false } as any,
      ...over,
    },
    { providers: { mock: p } as any },
  );
  cleanup.push(() => a.close());
  return { a, p, home };
}

function fakeSock() {
  const sent: { jid: string; text: string; mentions?: string[] }[] = [];
  const presence: string[] = [];
  const sock: WaSocket = {
    ev: { on() {} },
    user: { id: "62899:3@s.whatsapp.net" },
    sendMessage: async (jid, c) => void sent.push(c.mentions ? { jid, text: c.text, mentions: c.mentions } : { jid, text: c.text }),
    sendPresenceUpdate: async (t) => void presence.push(t),
    readMessages: async () => {},
  };
  return { sock, sent, presence };
}

let n = 0;
const msg = (key: any, text?: string, extra: any = {}) => ({
  key: { id: `m${++n}`, fromMe: false, ...key },
  messageTimestamp: Math.floor(Date.now() / 1000),
  pushName: "Evan",
  message: text === undefined ? undefined : { conversation: text },
  ...extra,
});

describe("wa-format", () => {
  test("markdown → format WhatsApp, kode tidak diubah", () => {
    expect(waFormat("# Judul\n**tebal** dan *miring* ~~coret~~ [link](https://x.y)")).toBe("*Judul*\n*tebal* dan _miring_ ~coret~ link (https://x.y)");
    expect(waFormat("```\n**x**\n```")).toBe("```\n**x**\n```");
  });
  test("tombol → pilihan bernomor; balasan angka atau label", () => {
    const b = waButtons([[{ text: "✅ Jalankan", data: "dlg:ok:1" }, { text: "❌ Batal", data: "dlg:no:1" }]]);
    expect(b.text).toContain("1. ✅ Jalankan");
    expect(pickButton("2", b.options)?.data).toBe("dlg:no:1");
    expect(pickButton("jalankan", b.options)?.data).toBe("dlg:ok:1");
    expect(pickButton("3", b.options)).toBeUndefined();
    expect(pickButton("jalankan sekarang dong", b.options)).toBeUndefined();
  });
  test("pesan panjang dipecah", () => {
    const parts = waChunks("a".repeat(9000));
    expect(parts.length).toBe(3);
    expect(parts.every((p) => p.length <= 4000)).toBe(true);
  });
});

describe("whatsapp jid & allowlist", () => {
  test("jid kanonik memilih nomor (PN) daripada LID", () => {
    expect(canonicalJid({ remoteJid: "999@lid", remoteJidAlt: "628111@s.whatsapp.net" })).toBe("628111@s.whatsapp.net");
    expect(canonicalJid({ remoteJid: "628111:5@s.whatsapp.net" })).toBe("628111@s.whatsapp.net");
    expect(canonicalJid({ remoteJid: "999@lid" })).toBe("999@lid");
    expect(canonicalJid({ remoteJid: "123-456@g.us" })).toBeNull();
  });
  test("allowlist mencocokkan nomor atau LID; kosong = tolak semua", () => {
    expect(waAllowed(["+62 811-1"], { remoteJid: "999@lid", remoteJidAlt: "628111@s.whatsapp.net" })).toBe(true);
    expect(waAllowed(["999"], { remoteJid: "999@lid" })).toBe(true);
    expect(waAllowed(["628111"], { remoteJid: "628222@s.whatsapp.net" })).toBe(false);
    expect(waAllowed([], { remoteJid: "628111@s.whatsapp.net" })).toBe(false);
  });
  test("teks dari pesan sementara & balasan", () => {
    expect(messageText({ message: { ephemeralMessage: { message: { extendedTextMessage: { text: " hai " } } } } })).toBe("hai");
    expect(messageText({ message: { imageMessage: {} } })).toBeNull();
  });
  test("waLoggedIn membaca creds.json", () => {
    const home = tmp();
    expect(waLoggedIn({ homeDir: home })).toBe(false);
    mkdirSync(join(home, "whatsapp", "auth"), { recursive: true });
    writeFileSync(join(home, "whatsapp", "auth", "creds.json"), JSON.stringify({ me: { id: "62899:1@s.whatsapp.net" } }));
    expect(waLoggedIn({ homeDir: home })).toBe(true);
  });
});

describe("whatsapp adapter", () => {
  test("allowlist, grup/status/fromMe/duplikat diabaikan, perintah, chat ke asisten", async () => {
    const { a, p } = await assistant(() => ({ text: "halo **juga**" }));
    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent, presence } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    await w.handle(msg({ remoteJid: "628222@s.whatsapp.net" }, "hai"));
    await w.handle(msg({ remoteJid: "123-456@g.us", participant: "628111@s.whatsapp.net" }, "hai"));
    await w.handle(msg({ remoteJid: "status@broadcast" }, "hai"));
    await w.handle(msg({ remoteJid: "628111@s.whatsapp.net", fromMe: true }, "hai"));
    await w.handle(msg({ remoteJid: "628111@s.whatsapp.net" }, "hai", { messageTimestamp: Math.floor(Date.now() / 1000) - 7 * 3600 }));
    expect(sent).toHaveLength(0);
    expect(p.reqs).toHaveLength(0);

    const m = msg({ remoteJid: "999@lid", remoteJidAlt: "628111@s.whatsapp.net" }, "hai");
    await w.handle(m);
    await w.handle(m); // duplikat
    expect(sent).toEqual([{ jid: "628111@s.whatsapp.net", text: "halo *juga*" }]);
    expect(presence).toContain("composing");
    expect(presence.at(-1)).toBe("paused");
    expect(p.reqs).toHaveLength(1);

    sent.length = 0;
    await w.handle(msg({ remoteJid: "628111@s.whatsapp.net" }, "/new"));
    expect(sent.at(-1)!.text).toMatch(/obrolan baru/);
    await w.handle(msg({ remoteJid: "628111@s.whatsapp.net" }, undefined, { message: { audioMessage: {} } }));
    expect(sent.at(-1)!.text).toMatch(/voice note/);
  });

  test("WhatsApp memakai profile pribadi: tanpa tool delegasi, delegate ditolak server", async () => {
    const { a, p } = await assistant(() => ({ text: "ok" }));
    await a.chat("wa:628111@s.whatsapp.net", "hai", "whatsapp");
    const names = (p.reqs[0].tools ?? []).map((t: any) => t.name);
    expect(names).toContain("reminder_add");
    expect(names).not.toContain("delegate");
    expect(names).not.toContain("workspace_list");
    await expect(a.delegate("wa:628111@s.whatsapp.net", { workspace: "x", title: "t" })).rejects.toThrow();
  });

  test("tombol jadi pilihan bernomor; balasan angka menjalankan aksi; pesan tanpa tombol menghapus pilihan", async () => {
    const { a } = await assistant();
    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    const chat = "wa:628111@s.whatsapp.net";
    const acts: string[] = [];
    a.action = async (_c: string, data: string) => (acts.push(data), "sip");
    await w.send(chat, "Konfirmasi?", [[{ text: "✅ Jalankan", data: "dlg:ok:x" }, { text: "❌ Batal", data: "dlg:no:x" }]]);
    expect(sent.at(-1)!.text).toMatch(/Balas angka:\n1\. ✅ Jalankan\n2\. ❌ Batal/);
    await w.handle(msg({ remoteJid: "628111@s.whatsapp.net" }, "2"));
    expect(acts).toEqual(["dlg:no:x"]);
    expect(sent.at(-1)!.text).toBe("sip");
    // "sip" dikirim tanpa tombol → pilihan lama hangus, "1" sekarang diteruskan ke asisten
    a.chat = async () => "chat biasa";
    await w.handle(msg({ remoteJid: "628111@s.whatsapp.net" }, "1"));
    expect(acts).toHaveLength(1);
    expect(sent.at(-1)!.text).toBe("chat biasa");
  });
});

describe("channel → profile & batas delegasi", () => {
  test("binding channel, validasi profile chat, scope delegasi", async () => {
    const { a, home } = await assistant();
    const { channelProfiles, setChannelProfile, routingReport } = await import("../src/assistant/routing.ts");
    const { addWorkspace } = await import("../src/assistant/workspaces.ts");
    const { loadProfile, updateProfileDelegate, delegationScope } = await import("../src/profiles.ts");
    const { scopeTools } = await import("../src/assistant/tools.ts");
    const cfg = a.cfg;
    const w1 = join(tmp(), "proj-a"), w2 = join(tmp(), "proj-b");
    mkdirSync(w1, { recursive: true }); mkdirSync(w2, { recursive: true });
    addWorkspace(cfg, w1, "a"); addWorkspace(cfg, w2, "b");

    const ch = Object.fromEntries(channelProfiles(cfg).map((c) => [c.channel, c]));
    expect(ch.whatsapp).toMatchObject({ profile: "pribadi", source: "default" });
    expect(ch.telegram.profile).toBe(cfg.assistant.profile);
    expect(() => setChannelProfile(cfg, "whatsapp", "coder")).toThrow(/chat/);
    expect(() => setChannelProfile(cfg, "faks", "asisten")).toThrow(/channel/);
    setChannelProfile(cfg, "whatsapp", cfg.assistant.profile);
    expect(a.profile("wa:628111@s.whatsapp.net").name).toBe(cfg.assistant.profile);

    // batas delegasi: workspace a + worker coder saja
    const name = cfg.assistant.profile;
    expect(() => updateProfileDelegate(cfg, "coder", { workspaces: [] })).toThrow(/bukan profile chat/);
    updateProfileDelegate(cfg, name, { workspaces: ["a"], profiles: ["coder"] });
    const sc = a.delegationScope("42");
    expect(sc).toMatchObject({ enabled: true, workspaces: ["a"], profiles: ["coder"] });
    await expect(a.delegate("42", { workspace: "b", title: "t" })).rejects.toThrow(/workspace "b"/);
    await expect(a.delegate("42", { workspace: "a", title: "t", profile: "researcher" })).rejects.toThrow(/worker "researcher"/);
    const tools = scopeTools((await import("../src/assistant/tools.ts")).assistantTools(), sc);
    expect((tools.find((t) => t.def.name === "delegate")!.def.parameters as any).properties.profile.enum).toEqual(["coder"]);

    updateProfileDelegate(cfg, name, { workspaces: [], profiles: null });
    expect(a.delegationScope("42").enabled).toBe(false);
    expect(delegationScope(loadProfile(cfg, "pribadi"), { workspaces: ["a"], workers: ["coder"] }).enabled).toBe(false);
    updateProfileDelegate(cfg, name, null);
    expect(loadProfile(cfg, name).delegate).toBeUndefined();
    const rep = routingReport(cfg);
    expect(rep.workspaces).toEqual(["a", "b"]);
    expect(rep.profiles.find((p) => p.name === "pribadi")!.delegationTool).toBe(false);
    expect(home).toBeTruthy();
  });
});

describe("whatsapp grup", () => {
  test("hanya grup diizinkan + di-mention; profile grup tanpa memori/agenda/tool pribadi", async () => {
    const { a, p } = await assistant(() => ({ text: "cerah kok" }), { whatsapp: { allowNumbers: ["628111"], allowGroups: ["1203@g.us"], enabled: true } });
    a.items.addReminder({ title: "RAHASIA-MEETING", dueAt: Date.now() + 3600_000, tz: "Asia/Jakarta" });
    a.h.memory.forProfile("pribadi", false);
    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    (sock as any).user = { id: "62899:3@s.whatsapp.net", lid: "777:3@lid" };
    (sock as any).groupMetadata = async () => ({ id: "1203@g.us", subject: "Keluarga" });
    w.sock = sock;
    const g = (gid: string, text: string, mention?: string) =>
      msg({ remoteJid: gid, participant: "555@lid" }, undefined, {
        pushName: "Budi",
        message: { extendedTextMessage: { text, contextInfo: mention ? { mentionedJid: [mention] } : {} } },
      });

    await w.handle(g("1203@g.us", "cuaca hari ini?")); // tanpa mention → diam
    await w.handle(g("9999@g.us", "@777 cuaca?", "777@lid")); // grup lain → diam
    expect(sent).toHaveLength(0);
    expect(p.reqs).toHaveLength(0);

    await w.handle(g("1203@g.us", "@777 cuaca hari ini?", "777@lid"));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ jid: "1203@g.us", text: "cerah kok" });
    const req = p.reqs[0] as any;
    const prompt = JSON.stringify(req.messages) + String(req.system);
    expect(prompt).toContain("[Budi]: cuaca hari ini?");
    expect(prompt).not.toContain("RAHASIA-MEETING");
    expect(prompt).toContain("chat bersama");
    expect(prompt).not.toContain("# MEMORI");
    expect(prompt).not.toContain("# AGENDA");
    const names = (req.tools ?? []).map((t: any) => t.name);
    expect(names).toContain("reminder_add");
    expect(names).toContain("note_search");
    for (const n of ["memory_learn", "memory_search", "search_history", "delegate", "goal_list"]) expect(names).not.toContain(n);
    expect(a.profile("wa:1203@g.us").name).toBe("grup");

    // mention anggota: LID → nama (kalau pernah terlihat), balasan @Nama → mention sungguhan
    await w.handle(msg({ remoteJid: "1203@g.us", participant: "888@lid" }, undefined, { pushName: "Youhan", message: { conversation: "halo semua" } }));
    sent.length = 0;
    p.reqs.length = 0;
    const replyText = "Siap, @Youhan founder.";
    const orig = a.chat.bind(a);
    a.chat = async (c, t, ch) => { await orig(c, t, ch); return replyText; };
    await w.handle(msg({ remoteJid: "1203@g.us", participant: "555@lid" }, undefined, {
      pushName: "Budi",
      message: { extendedTextMessage: { text: "@777 founder kita @888 ya", contextInfo: { mentionedJid: ["777@lid", "888@lid"] } } },
    }));
    expect(JSON.stringify(p.reqs.at(-1)!.messages)).toContain("[Budi]: founder kita @Youhan ya");
    expect(sent.at(-1)).toMatchObject({ text: "Siap, @888 founder.", mentions: ["888@lid"] });
    // reply ke pesan bot tanpa tag → dijawab; reply ke anggota lain + tag → kutipan ikut
    await w.handle(msg({ remoteJid: "1203@g.us", participant: "555@lid" }, undefined, {
      pushName: "Budi",
      message: { extendedTextMessage: { text: "besok aja", contextInfo: { participant: "777@lid", quotedMessage: { conversation: "Siap" } } } },
    }));
    expect(JSON.stringify(p.reqs.at(-1)!.messages)).toContain("[Budi]: besok aja");
    await w.handle(msg({ remoteJid: "1203@g.us", participant: "555@lid" }, undefined, {
      pushName: "Budi",
      message: { extendedTextMessage: { text: "@777 ingetin ini", contextInfo: { mentionedJid: ["777@lid"], participant: "888@lid", quotedMessage: { conversation: "rapat jumat jam 3" } } } },
    }));
    expect(JSON.stringify(p.reqs.at(-1)!.messages)).toContain('membalas pesan Youhan: \\"rapat jumat jam 3\\"');
    const n = p.reqs.length;
    await w.handle(msg({ remoteJid: "1203@g.us", participant: "555@lid" }, undefined, {
      pushName: "Budi",
      message: { extendedTextMessage: { text: "oke", contextInfo: { participant: "888@lid", quotedMessage: { conversation: "x" } } } },
    }));
    expect(p.reqs.length).toBe(n); // reply ke anggota lain tanpa tag → diam
    a.chat = orig;

    // perintah pribadi tidak jalan di grup
    sent.length = 0;
    a.chat = async (_c, t) => `echo ${t}`;
    await w.handle(g("1203@g.us", "@62899 /today", "62899@s.whatsapp.net"));
    expect(sent[0].text).not.toMatch(/Hari ini|RAHASIA/);
    expect(sent[0].text).toBe("echo [Budi]: /today");
  });
});

describe("item per grup", () => {
  test("grup hanya melihat & mengubah itemnya sendiri; daftar pemilik tanpa item grup", async () => {
    const { a } = await assistant(() => ({ text: "ok" }), { whatsapp: { allowNumbers: [], allowGroups: ["1203@g.us"], enabled: true } });
    const { assistantTools } = await import("../src/assistant/tools.ts");
    const tools = assistantTools();
    const G = "wa:1203@g.us", G2 = "wa:4444@g.us";
    const run = async (chatId: string, name: string, args: any) => {
      const t = tools.find((x) => x.def.name === name)!;
      return t.run(args, { assistant: a, chatId } as any);
    };
    const mine = a.items.addReminder({ title: "RAHASIA-OWNER", dueAt: Date.now() + 3600_000, tz: "Asia/Jakarta", chatId: "42" });
    const myNote = a.items.addNote({ title: "PIN-RAHASIA", body: "1234", chatId: "42" });
    a.items.addTodo({ title: "todo-owner", chatId: "42" });

    await run(G, "reminder_add", { when: "2h", title: "Rapat grup" });
    await run(G, "todo_add", { title: "beli konsumsi" });
    await run(G, "note_add", { title: "PIN wifi kantor", body: "abc" });
    const gr = a.items.reminders({ scope: { chat: G } });
    expect(gr.map((r) => r.title)).toEqual(["Rapat grup"]);
    expect(gr[0].chat_id).toBe(G); // dikirim ke grup
    expect(gr[0].nag_max).toBe(0); // grup: tanpa follow-up berulang

    const list = String(await run(G, "reminder_list", {}));
    expect(list).toContain("Rapat grup");
    expect(list).not.toContain("RAHASIA-OWNER");
    expect(String(await run(G, "todo_list", {}))).not.toContain("todo-owner");
    expect(String(await run(G, "note_search", { query: "PIN" }))).not.toContain("PIN-RAHASIA");
    expect(String(await run(G2, "reminder_list", {}))).not.toContain("Rapat grup"); // grup lain terpisah

    for (const [n, args] of [
      ["reminder_cancel", { id: mine.id }],
      ["reminder_snooze", { id: mine.id, minutes: 10 }],
      ["reminder_update", { id: mine.id, title: "x" }],
      ["note_get", { id: myNote.id }],
      ["note_delete", { id: myNote.id }],
    ] as const) await expect(run(G, n, args)).rejects.toThrow(/tidak ditemukan/);
    expect(a.items.must(mine.id).status).toBe("pending");

    // pemilik: tanpa item grup
    expect(String(await run("42", "reminder_list", {}))).not.toContain("Rapat grup");
    expect(a.items.todos("open", "private").map((x) => x.title)).toEqual(["todo-owner"]);
    await expect(run("42", "reminder_cancel", { id: gr[0].id })).rejects.toThrow(/tidak ditemukan/);
  });
});
