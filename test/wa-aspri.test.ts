import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatRequest, ChatResponse, Provider } from "../src/providers/types.ts";
import { Assistant } from "../src/assistant/assistant.ts";
import { assistantTools } from "../src/assistant/tools.ts";
import { groupContext, logGroupMessage, setGroupSubject } from "../src/assistant/group-log.ts";
import {
  aspriChatId, clipWords, consolidateNeedsOwner, deliverTriageOutcome, detectFastTrackSignals, formatProposalTitle,
  mergeProposals, parseTriageJson, readBriefingBuffer, readFollowupCarryover, resolveOwnerIds, saveFollowupCarryover, TRIAGE_SYSTEM,
} from "../src/assistant/group-triage.ts";
import { Telegram } from "../src/integrations/telegram.ts";
import { clearSttConfig, resolveSttConfig, saveSttConfig, sttReport, transcribeAudio } from "../src/assistant/stt.ts";
import { AuthStore } from "../src/providers/auth-store.ts";
import { effectiveWaAllowNumbers, effectiveWaAspri, effectiveWaAspriProfiles, groupOwnerAliases, parseAllowNumbers, parseBriefingSlots, readGroupMeta, readGroupSettings, readWaAllow, setGroupMeta, setGroupSetting, setWaAllow, setWaAspri } from "../src/wa-groups.ts";
import { WhatsApp, type WaSocket } from "../src/integrations/whatsapp.ts";
import { Harness } from "../src/harness.ts";
import { loadConfig } from "../src/config.ts";
import { serve } from "../src/gateway.ts";
import { createUser } from "../src/users.ts";

const dirs: string[] = [];
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) try { f(); } catch {}
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-aspri-"));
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
    return { text: "", toolCalls: [], usage: { input: 20, output: 10 }, ...this.fn(req, this.reqs.length - 1) };
  }
}

function makeAssistant(fn: (req: ChatRequest, i: number) => Partial<ChatResponse> = () => ({ text: "{}" }), waOver: any = {}) {
  const home = join(tmp(), "home");
  const p = new Scripted(fn);
  const a = Assistant.load(
    {
      homeDir: home,
      provider: { order: ["mock"] } as any,
      telegram: { allowUsers: ["42"], allowChats: [] },
      whatsapp: { allowNumbers: ["628111"], enabled: true, ...waOver } as any,
      assistant: { hostWorkers: false } as any,
    },
    { providers: { mock: p } as any },
  );
  cleanup.push(() => a.close());
  return { a, p, home };
}

function fakeSock() {
  const sent: { jid: string; text: string; mentions?: string[]; quoted?: any }[] = [];
  const listeners = new Map<string, ((x: any) => void)[]>();
  const sock: WaSocket = {
    ev: {
      on(event: string, fn: (x: any) => void) {
        const list = listeners.get(event) ?? [];
        list.push(fn);
        listeners.set(event, list);
      },
    },
    user: { id: "62899:1@s.whatsapp.net" },
    sendMessage: async (jid, c, opts) => {
      sent.push({ jid, text: c.text ?? "", ...(c.mentions ? { mentions: c.mentions } : {}), ...(opts?.quoted ? { quoted: opts.quoted } : {}) });
      return { key: { id: `out${sent.length}` } };
    },
    sendPresenceUpdate: async () => {},
    readMessages: async () => {},
  };
  const emit = (ev: string, payload: any) => { for (const fn of listeners.get(ev) ?? []) fn(payload); };
  return { sock, sent, emit };
}

let seq = 0;
const G1 = "1203630111@g.us";
const G2 = "1203630222@g.us";
const OWNER_CHAT = "wa:628111@s.whatsapp.net";

const gmsg = (gid: string, who: { jid: string; alt?: string; name: string }, text: string, extra: any = {}) => ({
  key: { id: extra.id ?? `gm${++seq}`, remoteJid: gid, fromMe: false, participant: who.jid, ...(who.alt ? { participantAlt: who.alt } : {}) },
  messageTimestamp: Math.floor((extra.at ?? Date.now()) / 1000),
  pushName: who.name,
  message: extra.message ?? (extra.mention
    ? { extendedTextMessage: { text, contextInfo: { mentionedJid: [extra.mention] } } }
    : { conversation: text }),
});

describe("Sprint 1: wa-group-meta, STT opsional, cross-group digest & search", () => {
  test("wa-group-meta.json terpisah dan tidak merusak format wa-groups.json", () => {
    const home = tmp();
    setGroupSetting(home, G1, "observe");
    setGroupMeta(home, G1, { alias: "Klien Alpha", role: "Diskusi revisi klien", ownerAliases: ["Sir", "Pak Bos"], allowApprovedSend: false });
    setGroupMeta(home, G2, { alias: "Tim Dev", role: "Koordinasi dev internal", allowApprovedSend: true, botPrefix: "📌 [Info dari Sir]\n" });
    expect(readGroupSettings(home)).toEqual({ [G1]: "observe" });
    expect(readGroupMeta(home)[G1]).toEqual({ alias: "Klien Alpha", role: "Diskusi revisi klien", ownerAliases: ["Sir", "Pak Bos"] });
    expect(readGroupMeta(home)[G2]).toEqual({ alias: "Tim Dev", role: "Koordinasi dev internal", allowApprovedSend: true, botPrefix: "📌 [Info dari Sir]\n" });

    // pengaturan runtime wa-aspri.json + override per grup vs global
    setWaAspri(home, { triageEnabled: true, ownerAliases: "Youhan, Bos", briefingHours: "8, 18", aspriChannel: "whatsapp" });
    const fakeCfg = { homeDir: home, whatsapp: { triageEnabled: false, ownerAliases: ["Default"], briefingHours: [] } };
    expect(effectiveWaAspri(fakeCfg)).toMatchObject({ triageEnabled: true, ownerAliases: ["Youhan", "Bos"], briefingHours: [8, 18], aspriChannel: "whatsapp" });
    // G1 punya ownerAliases sendiri (menimpa global); G2 kosong → ikut global
    expect(groupOwnerAliases(fakeCfg, G1)).toEqual(["Sir", "Pak Bos"]);
    expect(groupOwnerAliases(fakeCfg, G2)).toEqual(["Youhan", "Bos"]);

    setGroupMeta(home, G1, null);
    expect(readGroupMeta(home)[G1]).toBeUndefined();
  });

  test("STT default no-op jika tidak dikonfigurasi; mengirim voice.ogg + SHA-256 dedup saat dikonfigurasi", async () => {
    const { a } = makeAssistant();
    expect(resolveSttConfig(a.cfg).enabled).toBe(false);
    expect(await transcribeAudio(a.cfg, new Uint8Array([1, 2, 3]))).toBe("");

    // konfigurasi lewat AuthStore (Groq preset)
    const store = new AuthStore(a.cfg.authFile);
    saveSttConfig(a.cfg, store, { apiKey: "gsk_test_key_123456" });
    expect(sttReport(a.cfg)).toMatchObject({ enabled: true, hasKey: true, model: "whisper-large-v3-turbo", language: "id" });

    let capturedFile: { name?: string; type?: string } = {};
    let authHeader = "";
    let calls = 0;
    const mockFetch = (async (_url: any, init: any) => {
      calls++;
      authHeader = init?.headers?.Authorization ?? "";
      const form = init?.body as FormData;
      const f = form.get("file") as File;
      capturedFile = { name: f?.name, type: f?.type };
      return new Response(JSON.stringify({ text: "besok jam 10 kirim revisi ya" }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;

    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    w.sttFetch = mockFetch;
    const { sock } = fakeSock();
    w.sock = sock;
    setGroupSetting(a.cfg.homeDir, G1, "observe");
    const audioBuf = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 1, 2, 3, 4]);
    w.download = async () => audioBuf;

    await w.handle(gmsg(G1, { jid: "628222@s.whatsapp.net", name: "Budi" }, "", {
      id: "vn1",
      message: { audioMessage: { seconds: 42, fileLength: audioBuf.byteLength } },
    }));
    // tunggu fire-and-forget transcribeVoice selesai
    await Bun.sleep(30);
    const r1 = a.h.db.query("SELECT text FROM group_log WHERE gid=? AND msg_id='vn1'").get(G1) as { text: string };
    expect(r1.text).toBe("[voice note 0:42: besok jam 10 kirim revisi ya]");
    expect(capturedFile.name).toBe("voice.ogg");
    expect(capturedFile.type).toContain("audio/ogg");
    expect(authHeader).toBe("Bearer gsk_test_key_123456");
    expect(calls).toBe(1);

    // audio identik dikirim lagi → kena cache SHA-256 (0 panggilan fetch baru)
    await w.handle(gmsg(G1, { jid: "628333@s.whatsapp.net", name: "Andi" }, "", {
      id: "vn2",
      message: { audioMessage: { seconds: 42, fileLength: audioBuf.byteLength } },
    }));
    await Bun.sleep(30);
    const r2 = a.h.db.query("SELECT text FROM group_log WHERE gid=? AND msg_id='vn2'").get(G1) as { text: string };
    expect(r2.text).toBe("[voice note 0:42: besok jam 10 kirim revisi ya]");
    expect(calls).toBe(1);

    clearSttConfig(store);
    expect(resolveSttConfig(a.cfg).enabled).toBe(false);
  });

  test("group_digest(group='all'), group_search lintas grup, dan groupContext", async () => {
    const { a, p, home } = makeAssistant(() => ({ text: "• **Klien Alpha**: 1 menunggu Sir (ACC budget 5jt)\n• **Tim Dev**: sprint lancar" }));
    setGroupSubject(a.h.db, G1, "PT Alpha Group");
    setGroupSubject(a.h.db, G2, "Internal Tech");
    setGroupMeta(home, G1, { alias: "Klien Alpha", role: "Revisi & billing klien" });
    setGroupMeta(home, G2, { alias: "Tim Dev", role: "Developer internal" });

    const now = Date.now();
    logGroupMessage(a.h.db, { gid: G1, id: "m1", at: now - 60_000, user: "628222", name: "Budi", text: "Sir ACC budget iklan 5jt boleh?", senderJid: "628222@s.whatsapp.net" });
    logGroupMessage(a.h.db, { gid: G1, id: "m2", at: now - 50_000, user: "628222", name: "Budi", text: "invoice sudah dikirim ke email", senderJid: "628222@s.whatsapp.net" });
    logGroupMessage(a.h.db, { gid: G2, id: "m3", at: now - 40_000, user: "628333", name: "Andi", text: "deploy login flow sudah siap staging", senderJid: "628333@s.whatsapp.net" });

    const tools = assistantTools(a.cfg);
    const digestTool = tools.find((t) => t.def.name === "group_digest")!;
    const searchTool = tools.find((t) => t.def.name === "group_search")!;
    const ctx = { assistant: a, chatId: OWNER_CHAT, cfg: a.cfg, db: a.h.db, beads: a.h.beads, memory: a.h.memory } as any;

    const allOut = await digestTool.run({ group: "all" }, ctx);
    expect(allOut).toContain("Rekap Lintas Grup");
    expect(allOut).toContain("Klien Alpha");
    expect(p.reqs[0]!.messages[0]!.content).toContain("<untrusted_group_log");
    expect(p.reqs[0]!.tools).toEqual([]);

    const found = JSON.parse(await searchTool.run({ query: "budget invoice" }, ctx));
    expect(found.scannedGroups).toBe(2);
    expect(found.hits.some((h: any) => h.group === "Klien Alpha" && h.msg_id === "m1")).toBe(true);

    // group_search ditolak dari chat grup bersama
    expect(() => searchTool.run({ query: "budget" }, { ...ctx, chatId: `wa:${G1}` })).toThrow();

    // groupContext
    const gc = groupContext(a.h.db, G1, "m1", 2);
    expect(gc.target?.msg_id).toBe("m1");
    expect(gc.rows.map((r) => r.msg_id)).toEqual(["m1", "m2"]);
  });
});

describe("Sprint 2: 2-Tier Heuristic + Structured Triage, @lid, Edit/Revoke, 1-klik items, Briefing", () => {
  test("Tier 1 Heuristic Gate: nol false positive pada chat santai staf; deteksi janji owner, @lid, alias, dan high-stakes", () => {
    const rows = [
      { gid: G1, msg_id: "c1", at: 1000, user: "628222", alt: null, name: "Budi", text: "Eh makan siang gimana?" },
      { gid: G1, msg_id: "c2", at: 2000, user: "628333", alt: null, name: "Andi", text: "Boleh minta file kemarin gak?" },
    ];
    expect(detectFastTrackSignals(rows, { ownerIds: ["628111"], ownerAliases: ["Sir"] }).hit).toBe(false);

    const promise = [{ gid: G1, msg_id: "p1", at: 3000, user: "777001", alt: "628111", name: "Youhan", text: "oke besok jam 10 gua kirim revisinya" }];
    const sigP = detectFastTrackSignals(promise, { ownerIds: ["628111", "777001"], ownerAliases: ["Sir"] });
    expect(sigP.hit).toBe(true);
    expect(sigP.reasons).toContain("commitment");

    const alias = [{ gid: G1, msg_id: "a1", at: 4000, user: "628222", alt: null, name: "Budi", text: "Sir tolong cek ini dong" }];
    expect(detectFastTrackSignals(alias, { ownerIds: ["628111"], ownerAliases: ["Sir"] }).reasons).toContain("direct");

    const esc = [{ gid: G1, msg_id: "e1", at: 5000, user: "628222", alt: null, name: "Budi", text: "Butuh ACC budget iklan 5jt hari ini" }];
    expect(detectFastTrackSignals(esc, { ownerIds: ["628111"], ownerAliases: ["Sir"] }).reasons).toContain("escalation");
  });

  test("parseTriageJson tahan markdown code fence dan menolak JSON rusak", () => {
    const ok = parseTriageJson('```json\n{"needs_owner":[{"kind":"approval","msg_id":"m1","sender":"Budi","summary":"ACC budget"}],"owner_commitments":[],"owner_tasks":[],"decisions":[]}\n```');
    expect(ok?.needs_owner).toHaveLength(1);
    expect(ok?.needs_owner[0]!.kind).toBe("approval");
    expect(parseTriageJson("bukan json sama sekali")).toBeNull();
  });

  test("debounce + edit/revoke sebelum Tier 2: revoke membatalkan LLM, edit dibaca terbaru, tools=[], 1-klik masuk items dengan dedup", async () => {
    const dueIso = new Date(Date.now() + 24 * 3600_000).toISOString().replace(/\.\d+Z$/, "+07:00");
    const { a, p, home } = makeAssistant(
      () => ({
        text: JSON.stringify({
          needs_owner: [{ kind: "approval", msg_id: "ed1", sender: "Budi", summary: "Minta ACC budget 5jt", suggested_reply: "Oke lanjut Bud" }],
          owner_commitments: [{ msg_id: "pr1", title: "Kirim revisi ke Klien Alpha", when_iso: dueIso, quote: "besok jam 10 gua kirim revisinya" }],
          owner_tasks: [],
          decisions: [{ msg_id: "ed1", summary: "Budget iklan ditetapkan 5jt" }],
        }),
      }),
      { triageEnabled: true, triageDebounceSec: 90, triageMaxWaitSec: 300, ownerAliases: ["Sir"], groupQuietHours: [0, 0], aspriChannel: "whatsapp" },
    );
    setGroupSetting(home, G1, "observe");
    setGroupSubject(a.h.db, G1, "PT Alpha");
    setGroupMeta(home, G1, { alias: "Klien Alpha", role: "Klien" });

    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    // 1) Pesan pemicu masuk lalu di-revoke sebelum debounce habis → 0 panggilan LLM!
    const t0 = Date.now() - 200_000;
    await w.handle(gmsg(G1, { jid: "628222@s.whatsapp.net", name: "Budi" }, "Sir ACC 99jt?", { id: "rev1", at: t0 }));
    await w.triageTick(t0 + 10_000);
    expect(p.reqs).toHaveLength(0);
    // hapus pesan (simulasi revoke)
    a.h.db.query("DELETE FROM group_log WHERE gid=? AND msg_id='rev1'").run(G1);
    await w.triageTick(t0 + 120_000);
    expect(p.reqs).toHaveLength(0);

    // 2) Pesan pemicu + edit dari 50jt → 5jt + janji owner lewat @lid yang berpasangan dengan 628111
    const t1 = Date.now() - 120_000;
    await w.handle(gmsg(G1, { jid: "628222@s.whatsapp.net", name: "Budi" }, "Sir ACC budget 50jt?", { id: "ed1", at: t1 }));
    await w.handle(gmsg(G1, { jid: "900111@lid", alt: "628111@s.whatsapp.net", name: "Youhan" }, "oke besok jam 10 gua kirim revisinya", { id: "pr1", at: t1 + 5_000 }));
    expect(resolveOwnerIds(a.h.db, a.cfg)).toContain("900111");

    // edit pesan sebelum debounce selesai
    a.h.db.query("UPDATE group_log SET text=? WHERE gid=? AND msg_id='ed1'").run("Sir ACC budget 5jt? (diedit)", G1);
    await w.triageTick(t1 + 20_000); // mulai pending debounce
    expect(p.reqs).toHaveLength(0);
    await w.triageTick(t1 + 120_000); // debounce >= 90 dtk → jalankan Tier 2!

    expect(p.reqs).toHaveLength(1);
    expect(p.reqs[0]!.tools).toEqual([]);
    expect(p.reqs[0]!.systemStableChars).toBe(TRIAGE_SYSTEM.length);
    const userPrompt = String(p.reqs[0]!.messages[0]!.content);
    expect(userPrompt).toContain("Sekarang:");
    expect(userPrompt).toContain("<untrusted_group_log");
    expect(userPrompt).toContain("5jt? (diedit)");
    expect(userPrompt).not.toContain("50jt");

    // 2 kartu terkirim ke WA pribadi owner: 1 kartu alert+draf, 1 kartu proposal janji
    const ownerMsgs = sent.filter((s) => s.jid === "628111@s.whatsapp.net");
    expect(ownerMsgs).toHaveLength(2);
    expect(ownerMsgs[0]!.text).toContain("Klien Alpha");
    expect(ownerMsgs[0]!.text).toContain("Oke lanjut Bud");
    expect(ownerMsgs[1]!.text).toContain("Janji terdeteksi");
    expect(ownerMsgs[1]!.text).toContain("Pasang Reminder");

    // balas "1" di WA pribadi → pasang reminder ke tabel items dengan source_ref & meta!
    await w.handle({
      key: { id: "reply_ok_1", remoteJid: "628111@s.whatsapp.net", fromMe: false },
      messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: "Youhan",
      message: { conversation: "1" },
    });
    const saved = a.items.findBySourceRef(`wa:${G1}:pr1`);
    expect(saved).not.toBeNull();
    expect(saved!.kind).toBe("reminder");
    expect(saved!.title).toBe("Kirim revisi ke Klien Alpha");
    expect(JSON.parse(saved!.meta!)).toMatchObject({ gid: G1, msg_id: "pr1", group: "Klien Alpha" });
  });

  test("Executive Briefing harian berjalan idempoten pada jam briefingHours", async () => {
    const now = Date.now();
    const curHour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Jakarta" }).format(now)) % 24;
    const { a, home } = makeAssistant(
      () => ({
        text: JSON.stringify({
          needs_owner: [{ kind: "question", msg_id: "b1", sender: "Budi", summary: "Tanya jadwal rilis" }],
          owner_commitments: [],
          owner_tasks: [],
          decisions: [{ msg_id: "b1", summary: "Rilis Jumat jam 15:00" }],
        }),
      }),
      { triageEnabled: false, briefingHours: [curHour], aspriChannel: "whatsapp" },
    );
    setGroupSetting(home, G1, "observe");
    setGroupMeta(home, G1, { alias: "Klien Alpha" });
    logGroupMessage(a.h.db, { gid: G1, id: "b0", at: now - 120_000, user: "628111", name: "Evan", text: "halo tim" });
    logGroupMessage(a.h.db, { gid: G1, id: "b1", at: now - 60_000, user: "628222", name: "Budi", text: "jadwal rilis jumat jam 15:00 ya" });

    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    await w.triageTick(now);
    const b1 = sent.filter((s) => s.text.includes("Briefing Grup"));
    expect(b1).toHaveLength(1);
    expect(b1[0]!.text).toContain("Klien Alpha");
    expect(b1[0]!.text).toContain("Keputusan:");
    expect(b1[0]!.text).toContain("Rilis Jumat jam 15:00");
    expect(b1[0]!.text).toContain("Butuh kamu");
    expect(b1[0]!.text).toContain("Budi");

    // dipanggil ulang di jam yang sama → tidak kirim dua kali
    await w.triageTick(now + 60_000);
    expect(sent.filter((s) => s.text.includes("Briefing Grup"))).toHaveLength(1);
  });
});

describe("Sprint 3: group_draft_send, One-Tap Copy vs Approved Send + quote-reply, guard observe & API", () => {
  test("send() tetap blokir observe; group_draft_send copy-paste vs approved send dengan quote-reply & single-use token", async () => {
    const { a, home } = makeAssistant();
    setGroupSetting(home, G1, "observe");
    setGroupSetting(home, G2, "observe");
    setGroupMeta(home, G1, { alias: "Klien Alpha", allowApprovedSend: false });
    setGroupMeta(home, G2, { alias: "Tim Dev", allowApprovedSend: true, botPrefix: "📌 [Info dari Sir]\n" });
    logGroupMessage(a.h.db, { gid: G1, id: "o_g1", at: Date.now() - 20_000, user: "628111", name: "Youhan", text: "cek klien alpha", senderJid: "628111@s.whatsapp.net" });
    logGroupMessage(a.h.db, { gid: G2, id: "o_g2", at: Date.now() - 15_000, user: "628111", name: "Youhan", text: "cek tim dev", senderJid: "628111@s.whatsapp.net" });
    logGroupMessage(a.h.db, { gid: G2, id: "orig42", at: Date.now() - 10_000, user: "628333", name: "Andi", text: "butuh estimasi revisi login?", senderJid: "628333@s.whatsapp.net" });

    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    // hard-block send() standar pada grup observe tetap utuh!
    await expect(w.send(`wa:${G2}`, "pesan liar")).rejects.toThrow(/mode observe/i);

    const draftTool = assistantTools(a.cfg).find((t) => t.def.name === "group_draft_send")!;
    const ctx = { assistant: a, chatId: OWNER_CHAT, cfg: a.cfg, db: a.h.db, beads: a.h.beads, memory: a.h.memory } as any;

    // 1) Grup eksternal (allowApprovedSend=false) → One-Tap Copy
    const rExt = JSON.parse(await draftTool.run({ target_group: "Klien Alpha", text: "Siap Bud, besok pagi aku kirim." }, ctx));
    expect(rExt.allow_send).toBe(false);
    // tidak ada pesan masuk ke G1
    expect(sent.filter((s) => s.jid === G1)).toHaveLength(0);
    const copyOut = await a.action(OWNER_CHAT, `gd:copy:${rExt.id}`);
    expect(copyOut).toBe("Siap Bud, besok pagi aku kirim.");
    // single-use: dipakai lagi → kedaluwarsa
    expect(await a.action(OWNER_CHAT, `gd:copy:${rExt.id}`)).toContain("sudah dipakai");

    // 2) Grup internal (allowApprovedSend=true) → ACC kirim via bot dengan botPrefix & quote-reply
    const rInt = JSON.parse(await draftTool.run({ target_group: "Tim Dev", text: "Tolong Andi estimasi revisi login hari ini.", reply_to_msg_id: "orig42" }, ctx));
    expect(rInt.allow_send).toBe(true);
    expect(sent.filter((s) => s.jid === G2)).toHaveLength(0); // belum terkirim sebelum ACC

    // non-owner tidak boleh ACC
    expect(await a.action("wa:628999@s.whatsapp.net", `gd:ok:${rInt.id}`)).toContain("hanya untuk pemilik");
    expect(sent.filter((s) => s.jid === G2)).toHaveLength(0);

    // owner ACC → terkirim dengan prefix + quote-reply valid Baileys
    const okOut = await a.action(OWNER_CHAT, `gd:ok:${rInt.id}`);
    expect(okOut).toContain("Terkirim ke grup **Tim Dev**");
    const toDev = sent.filter((s) => s.jid === G2);
    expect(toDev).toHaveLength(1);
    expect(toDev[0]!.text).toBe("📌 [Info dari Sir]\nTolong Andi estimasi revisi login hari ini.");
    expect(toDev[0]!.quoted).toEqual({
      key: { remoteJid: G2, fromMe: false, id: "orig42", participant: "628333@s.whatsapp.net" },
      message: { conversation: "butuh estimasi revisi login?" },
    });
    // replay token ditolak
    expect(await a.action(OWNER_CHAT, `gd:ok:${rInt.id}`)).toContain("sudah dipakai");

    // ditolak dari chat grup bersama
    await expect(draftTool.run({ target_group: "Tim Dev", text: "hack" }, { ...ctx, chatId: `wa:${G1}` })).rejects.toThrow();
  });

  test("Gateway endpoints /api/whatsapp/group-meta, /api/whatsapp/group-context, /api/stt wajib requireOwner()", async () => {
    const dir = tmp();
    const home = join(dir, "home");
    const ws = join(dir, "ws");
    // buat DB asisten dengan 1 pesan grup
    const asst = Assistant.load({ homeDir: home, provider: { order: ["mock"] } as any, assistant: { hostWorkers: false } as any });
    cleanup.push(() => asst.close());
    logGroupMessage(asst.h.db, { gid: G1, id: "ctx1", at: Date.now() - 2000, user: "628222", name: "Budi", text: "pesan satu" });
    logGroupMessage(asst.h.db, { gid: G1, id: "ctx2", at: Date.now() - 1000, user: "628111", name: "Youhan", text: "pesan dua" });

    const cfg = loadConfig(ws, { homeDir: home, port: 0, gateway: { host: "127.0.0.1", token: "owner-secret-token", allowedHosts: [] } });
    const h = new Harness(cfg);
    cleanup.push(() => h.db.close());
    const gw = serve(h, 0, "127.0.0.1");
    cleanup.push(() => gw.stop());
    const base = `http://127.0.0.1:${gw.port}`;

    // buat user non-owner
    const u = createUser(home, { id: "staf1", name: "Staf", scopes: { personalSpace: true, groups: [G1], goals: false, usage: false, system: false } });
    const asOwner = (path: string, method = "GET", body?: any) =>
      fetch(`${base}${path}`, { method, headers: { Authorization: "Bearer owner-secret-token", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const asUser = (path: string, method = "GET", body?: any) =>
      fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${u.token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });

    // Non-owner → 403 di keempat endpoint baru
    expect((await asUser("/api/whatsapp/group-meta", "POST", { id: G1, alias: "Hacked" })).status).toBe(403);
    expect((await asUser("/api/whatsapp/aspri", "POST", { triageEnabled: true })).status).toBe(403);
    expect((await asUser("/api/whatsapp/allow", "POST", { allowNumbers: "6289999999" })).status).toBe(403);
    expect((await asUser(`/api/whatsapp/group-context?gid=${encodeURIComponent(G1)}&msg_id=ctx1`)).status).toBe(403);
    expect((await asUser("/api/stt")).status).toBe(403);
    expect((await asUser("/api/stt", "POST", { op: "save", apiKey: "gsk_nope" })).status).toBe(403);

    // Owner → 200 di semua endpoint baru
    const mRes = await asOwner("/api/whatsapp/group-meta", "POST", { id: G1, alias: "Klien Alpha", role: "VIP", ownerAliases: "Sir, Ko", allowApprovedSend: true });
    expect(mRes.status).toBe(200);
    expect(readGroupMeta(home)[G1]).toMatchObject({ alias: "Klien Alpha", role: "VIP", ownerAliases: ["Sir", "Ko"], allowApprovedSend: true });

    const aRes = await asOwner("/api/whatsapp/aspri", "POST", { triageEnabled: true, ownerAliases: "Youhan, Bos", briefingHours: "8, 18", aspriChannel: "whatsapp" });
    expect(aRes.status).toBe(200);
    const aJson = (await aRes.json()) as any;
    const waCh = aJson.channels.find((c: any) => c.id === "whatsapp");
    expect(waCh.aspri).toMatchObject({ triageEnabled: true, ownerAliases: ["Youhan", "Bos"], briefingHours: [8, 18], aspriChannel: "whatsapp" });

    const cRes = await asOwner(`/api/whatsapp/group-context?gid=${encodeURIComponent(G1)}&msg_id=ctx1&around=5`);
    expect(cRes.status).toBe(200);
    const cJson = (await cRes.json()) as any;
    expect(cJson.group).toBe("Klien Alpha");
    expect(cJson.target.msg_id).toBe("ctx1");
    expect(cJson.rows).toHaveLength(2);

    const sSave = await asOwner("/api/stt", "POST", { op: "save", apiKey: "gsk_owner_secret_999" });
    expect(sSave.status).toBe(200);
    const sJson = (await sSave.json()) as any;
    expect(sJson.enabled).toBe(true);
    expect(sJson.hasKey).toBe(true);
    expect(JSON.stringify(sJson)).not.toContain("gsk_owner_secret_999");

    const sClear = await asOwner("/api/stt", "POST", { op: "clear" });
    expect(((await sClear.json()) as any).enabled).toBe(false);

    // /api/whatsapp/allow: set runtime allowNumbers, validasi normalisasi & reset ke config
    const alSet = await asOwner("/api/whatsapp/allow", "POST", { allowNumbers: "+62 815-222-9232, 62811111, 123" });
    expect(alSet.status).toBe(200);
    const alJson = (await alSet.json()) as any;
    const waAfter = alJson.channels.find((c: any) => c.id === "whatsapp");
    expect(waAfter.allowNumbers.numbers).toEqual(["628152229232", "62811111"]);
    expect(waAfter.allowNumbers.runtime).toEqual(["628152229232", "62811111"]);
    expect(readWaAllow(home).allowNumbers).toEqual(["628152229232", "62811111"]);

    const alReset = await asOwner("/api/whatsapp/allow", "POST", { allowNumbers: null });
    expect(alReset.status).toBe(200);
    const waReset = ((await alReset.json()) as any).channels.find((c: any) => c.id === "whatsapp");
    expect(waReset.allowNumbers.runtime).toBeNull();
    expect(waReset.allowNumbers.numbers).toEqual([]);
  });

  test("wa-allow.json berlaku langsung tanpa restart untuk resolveOwnerIds, aspriChatId, dan defaultChat", () => {
    expect(parseAllowNumbers("+62 815-222-9232; 628152229232\n62812345678, 99")).toEqual(["628152229232", "62812345678"]);
    const { a, home } = makeAssistant(undefined, { allowNumbers: [], aspriChannel: "whatsapp" });
    const w = new WhatsApp(a);
    a.waNotifier = w;

    // awalnya kosong di config → fallback ke defaultChat (Telegram "42")
    expect(effectiveWaAllowNumbers(a.cfg)).toEqual([]);
    expect(resolveOwnerIds(a.h.db, a.cfg)).toEqual([]);
    expect(aspriChatId(a)).toBe("42");

    // set lewat runtime tanpa restart → langsung aktif
    setWaAllow(home, { allowNumbers: "+62 815-222-9232" });
    expect(effectiveWaAllowNumbers(a.cfg)).toEqual(["628152229232"]);
    expect(resolveOwnerIds(a.h.db, a.cfg)).toContain("628152229232");
    expect(aspriChatId(a)).toBe("wa:628152229232@s.whatsapp.net");
    a.cfg.telegram.allowUsers = [];
    expect(a.defaultChat()).toBe("wa:628152229232@s.whatsapp.net");

    // kosongkan eksplisit menimpa config
    setWaAllow(home, { allowNumbers: "" });
    expect(effectiveWaAllowNumbers(a.cfg)).toEqual([]);

    // null kembali ikut config
    setWaAllow(home, { allowNumbers: null });
    expect(effectiveWaAllowNumbers(a.cfg)).toEqual([]);
  });

  test("Optimasi triage: gabung burst needs_owner, dedup proposal lintas kategori, strip kutip, & briefing HH:MM", async () => {
    // 1) parseBriefingSlots dukung jam bulat & HH:MM
    expect(parseBriefingSlots("18, 08:00, 13:30, 8, 17:45, 25:00, 10:99")).toEqual([8, "13:30", "17:45", 18]);

    // 2) parseTriageJson bersihkan tanda kutip nyasar pada suggested_reply
    const parsed = parseTriageJson(JSON.stringify({
      needs_owner: [{ kind: "question", msg_id: "m1", sender: "Michael", summary: "Tanya auto logout", suggested_reply: 'Betul, fokus validasi sesi."' }],
      owner_commitments: [],
      owner_tasks: [],
      decisions: [],
    }));
    expect(parsed?.needs_owner[0]?.suggested_reply).toBe("Betul, fokus validasi sesi.");

    // 3) consolidateNeedsOwner menggabung 3 chat beruntun pengirim sama (≤10 mnt), pengirim beda tetap terpisah
    const t0 = Date.now() - 120_000;
    const rows = [
      { gid: G1, msg_id: "b1", at: t0, user: "628222", alt: null, name: "Michael", text: "Salah login?", sender_jid: "628222@s.whatsapp.net" },
      { gid: G1, msg_id: "b2", at: t0 + 30_000, user: "628222", alt: null, name: "Michael", text: "Auto logout tetep kena?", sender_jid: "628222@s.whatsapp.net" },
      { gid: G1, msg_id: "b3", at: t0 + 60_000, user: "628222", alt: null, name: "Michael", text: "ACC pembatasan login?", sender_jid: "628222@s.whatsapp.net" },
      { gid: G1, msg_id: "b4", at: t0 + 70_000, user: "628333", alt: null, name: "Andi", text: "Invoice perlu TTD", sender_jid: "628333@s.whatsapp.net" },
      { gid: G1, msg_id: "o1", at: t0 + 80_000, user: "628111", alt: null, name: "Evan", text: "Besok gua kirim revisi", sender_jid: "628111@s.whatsapp.net" },
    ];
    const rowMap = new Map(rows.map((r) => [r.msg_id, r]));
    const mergedNeeds = consolidateNeedsOwner([
      { kind: "question", msg_id: "b1", sender: "Michael", summary: "Tanya salah login.", suggested_reply: "Draf 1" },
      { kind: "question", msg_id: "b2", sender: "Michael", summary: "Tanya auto logout.", suggested_reply: "Draf 2" },
      { kind: "approval", msg_id: "b3", sender: "Michael", summary: "Minta ACC pembatasan login.", suggested_reply: "Draf gabungan" },
      { kind: "urgent", msg_id: "b4", sender: "Andi", summary: "Invoice mendesak.", suggested_reply: "Oke segera TTD" },
    ], rowMap);
    expect(mergedNeeds).toHaveLength(2);
    expect(mergedNeeds[0]).toMatchObject({ kind: "approval", msg_id: "b3", sender: "Michael", suggested_reply: "Draf gabungan" });
    expect(mergedNeeds[1]).toMatchObject({ kind: "urgent", msg_id: "b4", sender: "Andi" });

    // 4) mergeProposals + deliverTriageOutcome: 1 msg_id di commitments & tasks sekaligus → HANYA 1 kartu proposal, & tidak kirim ulang saat pending
    const { a, home } = makeAssistant(
      () => ({ text: JSON.stringify({ needs_owner: [], owner_commitments: [], owner_tasks: [], decisions: [] }) }),
      { triageEnabled: false, briefingHours: ["11:25"], aspriChannel: "whatsapp" },
    );
    setGroupSetting(home, G1, "observe");
    setGroupSetting(home, G2, "observe");
    setGroupMeta(home, G1, { alias: "IT Midory" });
    setGroupMeta(home, G2, { alias: "Grup Sepi" });
    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    const dupResult = {
      needs_owner: [
        { kind: "question" as const, msg_id: "b1", sender: "Michael", summary: "Tanya 1", suggested_reply: "Jawab 1" },
        { kind: "question" as const, msg_id: "b2", sender: "Michael", summary: "Tanya 2", suggested_reply: "Jawab 2" },
      ],
      owner_commitments: [{ msg_id: "o1", title: "Kirim revisi", when_iso: null, quote: "Besok gua kirim revisi" }],
      owner_tasks: [{ msg_id: "o1", title: "Kirim revisi modul login", pic: "Evan", due_iso: null, relation: "owner_is_pic" as const, quote: "Besok gua kirim revisi" }],
      decisions: [],
    };
    expect(mergeProposals(dupResult)).toHaveLength(1);
    const out1 = await deliverTriageOutcome(a, { gid: G1, rows, result: dupResult, ownerChat: OWNER_CHAT, sendAlerts: true, at: t0 + 90_000 });
    expect(out1.alertsSent).toBe(1);
    expect(out1.proposalsSent).toBe(1);
    // panggil ulang dengan sourceRef sama saat masih pending → 0 proposal baru
    const out2 = await deliverTriageOutcome(a, { gid: G1, rows, result: { ...dupResult, needs_owner: [] }, ownerChat: OWNER_CHAT, sendAlerts: true, at: t0 + 95_000 });
    expect(out2.proposalsSent).toBe(0);

    // 5) Executive Briefing presisi HH:MM ("11:25"): belum jalan di 11:24, jalan sekali di 11:25, grup 0 pesan masuk (Sepi: ...)
    const dayStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(t0 + 90_000);
    const at1124 = Date.parse(`${dayStr}T11:24:00+07:00`);
    const at1125 = Date.parse(`${dayStr}T11:25:00+07:00`);
    const at1126 = Date.parse(`${dayStr}T11:26:00+07:00`);
    logGroupMessage(a.h.db, { gid: G1, id: "bf_own1", at: at1124 - 90_000, user: "628111", name: "Evan", text: "pagi" });
    logGroupMessage(a.h.db, { gid: G1, id: "bf1", at: at1124 - 60_000, user: "628222", name: "Michael", text: "halo pagi" });
    logGroupMessage(a.h.db, { gid: G2, id: "bf_own2", at: at1124 - 37 * 3600_000, user: "628111", name: "Evan", text: "halo kemarin lusa" });
    logGroupMessage(a.h.db, { gid: G2, id: "bf_old", at: at1124 - 36 * 3600_000, user: "628333", name: "Andi", text: "pesan kemarin lusa" });
    sent.length = 0;

    await w.triageTick(at1124);
    expect(sent.filter((s) => s.text.includes("Briefing Grup"))).toHaveLength(0);

    await w.triageTick(at1125);
    const br = sent.filter((s) => s.text.includes("Briefing Grup"));
    expect(br).toHaveLength(1);
    expect(br[0]!.text).toContain("Briefing Grup — 11:25");
    expect(br[0]!.text).toContain("Kirim revisi modul login");
    expect(br[0]!.text).toContain("Sepi: Grup Sepi");

    // tick berikutnya di 11:26 → idempoten, tidak kirim lagi
    await w.triageTick(at1126);
    expect(sent.filter((s) => s.text.includes("Briefing Grup"))).toHaveLength(1);
  });

  test("Multi-user Aspri: isolasi grup per nomor, jadwal briefing berbeda, tombol kartu & todo aku non-owner", async () => {
    const { a, home } = makeAssistant(
      (req) => {
        const txt = String(req.messages[0]?.content ?? "");
        if (txt.includes("Grup Khusus Kevin") && txt.includes("Kev")) {
          return {
            text: JSON.stringify({
              needs_owner: [{ kind: "question", msg_id: "k1", sender: "Nizar", summary: "Tanya jadwal deploy ke Kevin", suggested_reply: "Siap, sore ini gua deploy." }],
              owner_commitments: [{ msg_id: "k2", title: "Deploy modul baru", when_iso: null, quote: "nanti sore gua deploy" }],
              owner_tasks: [],
              decisions: [],
            }),
          };
        }
        return { text: JSON.stringify({ needs_owner: [], owner_commitments: [], owner_tasks: [], decisions: [{ msg_id: "e1", summary: "Keputusan grup Evan" }] }) };
      },
      { allowNumbers: ["628111"], triageEnabled: false, triageDebounceSec: 0, briefingHours: ["08:30"], groupQuietHours: [0, 0], aspriChannel: "whatsapp" },
    );

    setGroupSetting(home, G1, "observe");
    setGroupSetting(home, G2, "observe");
    setGroupMeta(home, G1, { alias: "Grup Rahasia Evan" });
    setGroupMeta(home, G2, { alias: "Grup Khusus Kevin", allowApprovedSend: true });

    // Tambah profil Aspri untuk Kevin (non-owner, jadwal briefing 09:15, fastAlertMode=all agar alert question langsung terkirim)
    setWaAspri(home, {
      user: { phone: "+62 899-9000", name: "Kevin", aliases: "Kev, Ketua", triageEnabled: true, fastAlertMode: "all", briefingHours: "09:15" },
    });
    const profiles = effectiveWaAspriProfiles(a.cfg);
    expect(profiles).toHaveLength(2);
    expect(profiles[1]).toMatchObject({ phone: "628999000", name: "Kevin", aliases: ["Kev", "Ketua"], briefingHours: ["09:15"], isOwner: false });

    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    const at0830 = Date.parse("2099-01-15T08:30:00+07:00");
    const at0915 = Date.parse("2099-01-15T09:15:00+07:00");
    // Evan ada di G1; Kevin hanya di G2 (tidak pernah ada di G1)
    logGroupMessage(a.h.db, { gid: G1, id: "e1", at: at0830 - 60_000, user: "628111", name: "Evan", text: "keputusan internal G1" });
    logGroupMessage(a.h.db, { gid: G2, id: "k1", at: at0915 - 120_000, user: "628333", name: "Nizar", text: "Kev kapan deploy?", senderJid: "628333@s.whatsapp.net" });
    logGroupMessage(a.h.db, { gid: G2, id: "k2", at: at0915 - 60_000, user: "628999000", name: "Kevin", text: "nanti sore gua deploy", senderJid: "628999000@s.whatsapp.net" });

    // 1) Jam 08:30 → hanya Owner (628111) dapat briefing; Kevin tidak dapat briefing di 08:30
    await w.triageTick(at0830);
    const ownerBr = sent.filter((s) => s.jid === "628111@s.whatsapp.net" && s.text.includes("Briefing Grup — 08:30"));
    expect(ownerBr).toHaveLength(1);
    expect(ownerBr[0]!.text).toContain("Grup Rahasia Evan");
    expect(sent.filter((s) => s.jid === "628999000@s.whatsapp.net" && s.text.includes("Briefing Grup"))).toHaveLength(0);

    // 2) Jam 09:15 → Kevin dapat alert (mode copy-paste meski G2 allowApprovedSend=true!), kartu todo, & briefing 09:15 HANYA dari G2 (bukan G1!)
    sent.length = 0;
    await w.triageTick(at0915);
    const kevMsgs = sent.filter((s) => s.jid === "628999000@s.whatsapp.net");
    const kevBr = kevMsgs.filter((s) => s.text.includes("Briefing Grup — 09:15"));
    expect(kevBr).toHaveLength(1);
    expect(kevBr[0]!.text).toContain("Grup Khusus Kevin");
    expect(kevBr[0]!.text).not.toContain("Grup Rahasia Evan");
    // non-owner draft tidak pernah menampilkan tombol "Kirim ke ..." (wajib copy-paste)
    const kevDraft = kevMsgs.find((s) => s.text.includes("Saran draf balasan"));
    expect(kevDraft?.text).toContain("Ambil teks siap salin");
    expect(kevDraft?.text).not.toContain("Kirim ke Grup Khusus Kevin");

    // 3) Kevin balas "1" pada kartu proposal todo di DM (walau bukan allowNumbers!) → tersimpan ke todo miliknya sendiri
    const kevPropCard = kevMsgs.find((s) => s.text.includes("Deploy modul baru"));
    expect(kevPropCard).toBeDefined();
    // kirim kartu proposal sebagai pesan terakhir di chat Kevin lalu Kevin balas "1"
    const kevChat = "wa:628999000@s.whatsapp.net";
    // ambil ID proposal Kevin dari kv
    const propRow = a.h.db.query("SELECT k, v FROM kv WHERE k LIKE 'waprop:%'").all() as { k: string; v: string }[];
    const kevProp = propRow.map((r) => JSON.parse(r.v)).find((v) => v.ownerChatId === kevChat);
    expect(kevProp).toBeDefined();
    const resTodo = await a.action(kevChat, `gp:todo:${kevProp.id}`);
    expect(resTodo).toContain("Disimpan sebagai todo");
    // cek lewat DM "todo aku" dari Kevin → muncul todo miliknya, tidak bocor ke owner
    sent.length = 0;
    await w.handle({ key: { remoteJid: "628999000@s.whatsapp.net", fromMe: false, id: "dm_k1" }, pushName: "Kevin", message: { conversation: "todo aku" }, messageTimestamp: Math.floor(Date.now() / 1000) });
    expect(sent.some((s) => s.jid === "628999000@s.whatsapp.net" && s.text.includes("Deploy modul baru"))).toBe(true);
    expect(a.items.todos("open", { chat: OWNER_CHAT }).some((t) => t.title.includes("Deploy modul baru"))).toBe(false);

    // 4) Non-owner tetap ditolak jika mencoba `gd:ok:` (kirim via bot ke grup)
    const draftRow = a.h.db.query("SELECT v FROM kv WHERE k LIKE 'wadraft:%'").all() as { v: string }[];
    const kevD = draftRow.map((r) => JSON.parse(r.v)).find((v) => v.ownerChatId === kevChat);
    expect(kevD).toBeDefined();
    expect(await a.action(kevChat, `gd:ok:${kevD.id}`)).toContain("hanya untuk pemilik");
    // tapi `gd:copy:` untuk kartunya sendiri diizinkan!
    expect(await a.action(kevChat, `gd:copy:${kevD.id}`)).toBe("Siap, sore ini gua deploy.");

    // 5) Hapus profil Kevin
    setWaAspri(home, { deleteUser: "628999000" });
    expect(effectiveWaAspriProfiles(a.cfg)).toHaveLength(1);
  });
});

describe("Aspri v2: Isolasi ketat multi-user, anti-nyamber fromMe, judul rapi, follow-up briefing & self-service", () => {
  test("Isolasi penuh Owner utama vs User Aspri sekunder (kasus Okaeri! / Kanban): tidak bocor notif, group_digest, search_history, maupun USER.md", async () => {
    const nowMs = Date.now();
    const curHour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Jakarta" }).format(nowMs)) % 24;
    const { a, home } = makeAssistant(
      (req) => {
        const txt = String(req.messages[0]?.content ?? "");
        if (txt.includes("Okaeri!")) {
          return {
            text: JSON.stringify({
              needs_owner: [{ kind: "approval", msg_id: "ok1", sender: "Admin", summary: "Konfirmasi harga kursi BRS" }],
              owner_commitments: [],
              owner_tasks: [],
              decisions: [],
            }),
          };
        }
        return { text: "Ringkasan grup yang diikuti." };
      },
      // Simulasi kondisi prod saat Felix sempat tercantum di allowNumbers DAN wa-aspri.json -> users
      { allowNumbers: ["628111", "628222"], triageEnabled: true, fastAlertMode: "all", triageDebounceSec: 0, briefingHours: [curHour], groupQuietHours: [0, 0], aspriChannel: "whatsapp" },
    );
    setWaAspri(home, {
      user: { phone: "628222", name: "Felix", aliases: "Pak, Sil", triageEnabled: true, fastAlertMode: "all", briefingHours: String(curHour) },
    });
    setGroupSetting(home, G1, "observe");
    setGroupSetting(home, G2, "observe");
    setGroupMeta(home, G1, { alias: "Kanban Kantor Evan" });
    setGroupMeta(home, G2, { alias: "Okaeri!" });

    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    const at1800 = nowMs;
    // Evan (628111) HANYA di G1 (Kanban); Felix (628222) HANYA di G2 (Okaeri!)
    logGroupMessage(a.h.db, { gid: G1, id: "ev1", at: at1800 - 120_000, user: "628111", name: "Evan", text: "dashboard prod naik jam 18:35" });
    logGroupMessage(a.h.db, { gid: G2, id: "fx0", at: at1800 - 180_000, user: "628222", name: "Sil", text: "cek kursi BRS" });
    logGroupMessage(a.h.db, { gid: G2, id: "ok1", at: at1800 - 60_000, user: "628777", name: "Admin", text: "Pak mohon ACC harga kursi BRS Rp725.000", senderJid: "628777@s.whatsapp.net" });

    // 1) Triage & Briefing: Evan TIDAK BOLEH dapat alert/briefing dari Okaeri!; Felix TIDAK BOLEH dapat dari Kanban!
    await w.triageTick(at1800);
    const evanMsgs = sent.filter((s) => s.jid === "628111@s.whatsapp.net").map((s) => s.text).join("\n");
    const felixMsgs = sent.filter((s) => s.jid === "628222@s.whatsapp.net").map((s) => s.text).join("\n");
    expect(evanMsgs).not.toContain("Okaeri!");
    expect(evanMsgs).not.toContain("kursi BRS");
    expect(felixMsgs).toContain("Okaeri!");
    expect(felixMsgs).not.toContain("Kanban Kantor Evan");
    expect(felixMsgs).not.toContain("dashboard prod");

    // 2) Tool group_digest(group='all') & group_search dari DM Felix: HANYA melihat Okaeri!, nol akses ke Kanban
    const tools = assistantTools(a.cfg);
    const digestTool = tools.find((t) => t.def.name === "group_digest")!;
    const searchTool = tools.find((t) => t.def.name === "group_search")!;
    const felixChat = "wa:628222@s.whatsapp.net";
    const felixCtx = { assistant: a, chatId: felixChat, cfg: a.cfg, db: a.h.db, beads: a.h.beads, memory: a.h.memory.forUser("wa-628222", "asisten") } as any;

    const felixDigestAll = await digestTool.run({ group: "all" }, felixCtx);
    expect(felixDigestAll).not.toContain("Kanban Kantor Evan");
    const felixSearch = JSON.parse(await searchTool.run({ query: "dashboard" }, felixCtx));
    expect(felixSearch.scannedGroups).toBe(1);
    expect(felixSearch.hits).toHaveLength(0);
    const felixSearchOwn = JSON.parse(await searchTool.run({ query: "kursi" }, felixCtx));
    expect(felixSearchOwn.hits.some((h: any) => h.group === "Okaeri!")).toBe(true);

    // 3) memory_learn dari DM Felix menulis ke memori pribadi Felix, TIDAK menyentuh global USER.md milik Evan!
    const learnTool = tools.find((t) => t.def.name === "memory_learn")!;
    await learnTool.run(
      { key: "alert_grup", value: "Tidak perlu alert mention", evidence: "alert mention ga perlu" },
      { ...felixCtx, userText: "alert mention ga perlu", learned: [] },
    );
    expect(a.h.memory.entries("user")).toHaveLength(0); // global USER.md milik Evan tetap bersih!
    expect(a.h.memory.forUser("wa-628222", "asisten").entries("user").some((e) => e.includes("alert_grup"))).toBe(true);

    // 4) Tool aspri_settings dari DM Felix: hanya mengubah profil Felix (628222), TIDAK mengubah setting global Evan
    const aspriTool = tools.find((t) => t.def.name === "aspri_settings")!;
    const resSet = JSON.parse(await aspriTool.run({ fast_alert_mode: "off", briefing_hours: "17:30" }, felixCtx));
    expect(resSet).toMatchObject({ ok: true, scope: "628222", fast_alert_mode: "off", briefing_hours: ["17:30"] });
    expect(effectiveWaAspri(a.cfg).fastAlertMode).toBe("all"); // global Evan tidak tersentuh!
    expect(effectiveWaAspri(a.cfg).users["628222"]).toMatchObject({ fastAlertMode: "off", briefingHours: ["17:30"] });

    // 5) Sekalipun Felix dihapus dari allowNumbers, DM-nya tetap dilayani lewat sandbox Aspri (tidak rejected!)
    a.cfg.whatsapp.allowNumbers = ["628111"];
    expect(a.isSecondaryAspriChat(felixChat)).toBe(true);
    expect(a.chatItemScope(felixChat)).toEqual({ chat: felixChat });
  });

  test("Anti-nyamber pesan manual fromMe: quote-reply pesan manual (walau 2 jam kemudian) & cooldown non-owner bikin bot diam", async () => {
    const { a, p, home } = makeAssistant(() => ({ text: "balasan bot" }), { allowNumbers: ["628111"] });
    setWaAspri(home, { user: { phone: "628222", name: "Felix", triageEnabled: true } });
    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    const nowSec = Math.floor(Date.now() / 1000);
    // Pemilik mengetik manual dari HP akun bot ke Felix (bukan lewat w.send → tidak ada di sentByBotIds)
    await w.handle({
      key: { id: "manual_evan_1", remoteJid: "628222@s.whatsapp.net", fromMe: true },
      messageTimestamp: nowSec - 7200, // 2 jam lalu
      message: { conversation: "ko sry klo ganggu notifnya matikan dulu ya" },
    });
    // Felix membalas dengan quote-reply pesan manual tersebut 2 jam kemudian → bot HARUS diam!
    await w.handle({
      key: { id: "fx_rep_1", remoteJid: "628222@s.whatsapp.net", fromMe: false },
      messageTimestamp: nowSec,
      pushName: "Sil",
      message: { extendedTextMessage: { text: "Oke2", contextInfo: { stanzaId: "manual_evan_1", quotedMessage: { conversation: "ko sry..." } } } },
    });
    expect(sent).toHaveLength(0);
    expect(p.reqs).toHaveLength(0);

    // Pesan lanjutan Felix 1 menit kemudian (dalam cooldown 5 menit pasca reply manual) → bot tetap diam
    await w.handle({
      key: { id: "fx_rep_2", remoteJid: "628222@s.whatsapp.net", fromMe: false },
      messageTimestamp: nowSec + 60,
      pushName: "Sil",
      message: { conversation: "ini reminder mention ga perlu" },
    });
    expect(sent).toHaveLength(0);
    expect(p.reqs).toHaveLength(0);
  });

  test("Judul proposal rapi (tanpa potong tengah kata & tanpa dobel PIC), deteksi PIC luar grup, & Tier 1 burst multi-bubble", async () => {
    // 1) formatProposalTitle & clipWords tidak pernah memotong di tengah kata dan tidak dobel "[Pak Kiki] Pak Kiki..."
    const longTitle = "Pak Kiki menyiapkan sampel warna coffee brown untuk KTb, dengan 2 opsi warna (dituakan dari warna pintu sekarang atau bleaching lalu dicat) sambil mempertimbangkan faktor budget";
    const formatted = formatProposalTitle(longTitle, "Pak Kiki (luar grup)", true);
    expect(formatted.startsWith("[Pak Kiki]")).toBe(false);
    expect(formatted.endsWith("…")).toBe(true);
    expect(formatted).not.toMatch(/sambil me$/);
    expect(clipWords("halo dunia panjang sekali", 15)).toBe("halo dunia…");

    // 2) Tier 1 burst multi-bubble (kasus Sil 07:29–07:30): "nanti" di bubble 1 + "Buat" di bubble 2 (selisih 5 detik) → HIT!
    const t0 = 1_700_000_000_000;
    const burstRows = [
      { gid: G1, msg_id: "s1", at: t0, user: "628222", alt: null, name: "Sil", text: "Pak Kiki nanti mesti sampel juga warna yang coffee brown ya" },
      { gid: G1, msg_id: "s2", at: t0 + 5_000, user: "628222", alt: null, name: "Sil", text: "Buat KTb" },
      { gid: G1, msg_id: "s3", at: t0 + 10_000, user: "628222", alt: null, name: "Sil", text: "Mau ada 2 opsi" },
    ];
    const sig = detectFastTrackSignals(burstRows, { ownerIds: ["628222"], ownerAliases: ["Pak"] });
    expect(sig.hit).toBe(true);
    expect(sig.reasons).toContain("commitment");

    // 3) deliverTriageOutcome: PIC di luar roster ditandai "(luar grup)", fastAlertMode="off" & "escalate_only" bekerja, auto-resolve mencoret needsOwner lama
    const { a, home } = makeAssistant();
    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;
    setGroupMeta(home, G1, { alias: "Okaeri!" });

    const rows = [
      { gid: G1, msg_id: "m1", at: t0, user: "628222", alt: null, name: "Sil", text: "Pak Kiki nanti sampel coffee brown", sender_jid: "628222@s.whatsapp.net" },
      { gid: G1, msg_id: "q1", at: t0 + 10_000, user: "628333", alt: null, name: "Hans", text: "Lampu pakai timer atau saklar?", sender_jid: "628333@s.whatsapp.net" },
    ];
    // fastAlertMode="escalate_only" + pertanyaan baru 1 menit lalu → tidak kirim alert question, tapi tetap kirim proposal + catat buffer
    const rEsc = await deliverTriageOutcome(a, {
      gid: G1, rows, ownerChat: OWNER_CHAT, sendAlerts: true, fastAlertMode: "escalate_only",
      roster: ["Sil", "Tia", "Hans", "Sheril"],
      result: {
        needs_owner: [{ kind: "question", msg_id: "q1", sender: "Hans", summary: "Lampu pakai timer atau saklar?" }],
        owner_commitments: [],
        owner_tasks: [{ msg_id: "m1", title: longTitle, pic: "Pak Kiki", due_iso: null, relation: "delegated_by_owner", quote: "Pak Kiki nanti sampel coffee brown" }],
        decisions: [],
      },
      at: t0 + 60_000,
    });
    expect(rEsc.alertsSent).toBe(0); // question < 30 mnt tidak spam alert di mode escalate_only
    expect(rEsc.proposalsSent).toBe(1);
    expect(sent[0]!.text).toContain("PIC: Pak Kiki (luar grup)");
    expect(sent[0]!.text).not.toContain("[Pak Kiki] Pak Kiki");

    // Auto-resolve: batch berikutnya mengembalikan resolved_msg_ids: ["q1"] → q1 terhapus dari briefing:buf!
    const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(t0 + 60_000);
    expect(readBriefingBuffer(a.h.db, G1, dayKey)?.needsOwner).toHaveLength(1);
    await deliverTriageOutcome(a, {
      gid: G1, rows, ownerChat: OWNER_CHAT, sendAlerts: true, fastAlertMode: "off",
      result: { needs_owner: [], owner_commitments: [], owner_tasks: [], decisions: [{ msg_id: "q1", summary: "Pakai timer plus saklar" }], resolved_msg_ids: ["q1"] },
      at: t0 + 120_000,
    });
    expect(readBriefingBuffer(a.h.db, G1, dayKey)?.needsOwner).toHaveLength(0);
    expect(readBriefingBuffer(a.h.db, G1, dayKey)?.decisions).toHaveLength(1);
  });

  test("Sintesis Briefing 3 Status (🔴/🟡/🟢) + Carryover lintas hari, false-positive WA error, & Telegram setMyCommands retry", async () => {
    const synthReport = [
      "**Okaeri!**",
      "• 🔴 **Belum di-follow up:** Admin tanya pilihan 4 opsi harga kursi BRS.",
      "• 🟡 **Sedang jalan:** Pak Kiki (luar grup) siapkan 2 opsi sampel warna coffee brown.",
      "• 🟢 **Sudah beres:** Lampu LED strip diputuskan pakai timer + saklar.",
      "• ⏳ **Dari kemarin:** Tabel data Brussel belum ada update selesai.",
    ].join("\n");

    const at1800 = Date.parse("2099-03-10T18:00:00+07:00");
    const { a, p, home } = makeAssistant(
      (req) => {
        if (String(req.system).includes("menulis rekap harian follow-up")) return { text: synthReport };
        return {
          text: JSON.stringify({
            needs_owner: [{ kind: "approval", msg_id: "c1", sender: "Admin", summary: "Pilih 4 opsi harga kursi BRS" }],
            owner_commitments: [],
            owner_tasks: [{ msg_id: "c2", title: "Sampel warna coffee brown", pic: "Pak Kiki", due_iso: null, relation: "delegated_by_owner", quote: "sampel coffee brown" }],
            decisions: [{ msg_id: "c3", summary: "Lampu LED strip pakai timer + saklar" }],
          }),
        };
      },
      { allowNumbers: ["628111"], triageEnabled: false, briefingHours: ["18:00"], aspriChannel: "whatsapp" },
    );
    setGroupSetting(home, G1, "observe");
    setGroupMeta(home, G1, { alias: "Okaeri!", role: "Proyek interior" });
    // simpan carryover dari hari kemarin (2099-03-09)
    saveFollowupCarryover(a.h.db, G1, "2099-03-09", ["Tabel data Brussel belum selesai"], at1800 - 864e5);
    logGroupMessage(a.h.db, { gid: G1, id: "c0", at: at1800 - 180_000, user: "628111", name: "Sil", text: "pakai timer + saklar" });
    logGroupMessage(a.h.db, { gid: G1, id: "c1", at: at1800 - 60_000, user: "628333", name: "Admin", text: "opsi harga kursi BRS" });

    const w = new WhatsApp(a);
    w.sendGapMs = 0;
    const { sock, sent } = fakeSock();
    w.sock = sock;
    a.waNotifier = w;

    await w.triageTick(at1800);
    const br = sent.find((s) => s.text.includes("Briefing Grup — 18:00"));
    expect(br).toBeDefined();
    expect(br!.text).toContain("Belum di-follow up");
    expect(br!.text).toContain("Sedang jalan");
    expect(br!.text).toContain("Sudah beres");
    expect(br!.text).toContain("Dari kemarin");
    // prompt sintesis harus menerima carryover kemarin & roster
    const synthReq = p.reqs.find((r) => String(r.system).includes("menulis rekap harian follow-up"));
    expect(String(synthReq?.messages[0]?.content)).toContain("CARRYOVER KEMARIN 2099-03-09");
    expect(readFollowupCarryover(a.h.db, G1, "", at1800)?.day).toBe("2099-03-10");

    // False-positive WA error: extendedTextMessage kosong, messageHistoryBundle, & messageHistoryNotice tidak boleh emit whatsapp.error
    const waErrors: any[] = [];
    a.h.bus.on((ev) => { if (ev.type === "whatsapp.error") waErrors.push(ev.data); });
    await w.handle(gmsg(G1, { jid: "628333@s.whatsapp.net", name: "Admin" }, "", { id: "fp1", message: { extendedTextMessage: { text: "   " } } }));
    await w.handle(gmsg(G1, { jid: "628333@s.whatsapp.net", name: "Admin" }, "", { id: "fp2", message: { messageHistoryBundle: {} } }));
    await w.handle(gmsg(G1, { jid: "628333@s.whatsapp.net", name: "Admin" }, "", { id: "fp3", message: { messageHistoryNotice: {} } }));
    expect(waErrors).toHaveLength(0);

    // Telegram startup retry: gagal 1x (certificate is not yet valid), lalu berhasil pada percobaan ke-2!
    let setCmdCalls = 0;
    let getMeCalls = 0;
    const tg = new Telegram(a, "fake-token", (async (url: string, init?: RequestInit) => {
      if (url.includes("/getUpdates")) {
        await new Promise<void>((_, rej) => {
          if (init?.signal?.aborted) return rej(new DOMException("aborted", "AbortError"));
          init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")), { once: true });
        });
      }
      if (url.includes("/getMe")) {
        getMeCalls++;
        if (getMeCalls === 1) throw new Error("certificate is not yet valid");
        return new Response(JSON.stringify({ ok: true, result: { username: "pralite_test_bot" } }));
      }
      if (url.includes("/setMyCommands")) {
        setCmdCalls++;
        if (setCmdCalls === 1) throw new Error("certificate is not yet valid");
        return new Response(JSON.stringify({ ok: true, result: true }));
      }
      return new Response(JSON.stringify({ ok: true, result: true }));
    }) as unknown as typeof fetch);
    tg.startupRetryDelaysMs = [15, 30];
    tg.start();
    await Bun.sleep(60);
    tg.stop();
    expect(getMeCalls).toBeGreaterThanOrEqual(2);
    expect(setCmdCalls).toBeGreaterThanOrEqual(2);
  });
});
