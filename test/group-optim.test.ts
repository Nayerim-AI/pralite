import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatRequest, ChatResponse, Provider } from "../src/providers/types.ts";
import { Assistant } from "../src/assistant/assistant.ts";
import { groupMemoryAdd } from "../src/assistant/group-memory.ts";
import { getImageCaptionCache, imageHash, IMG_CACHE_DAYS, logGroupMessage, pruneImageCaptionCache, setImageCaptionCache } from "../src/assistant/group-log.ts";
import { openDb } from "../src/db.ts";
import { WhatsApp, type WaSocket } from "../src/integrations/whatsapp.ts";

const dirs: string[] = [];
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) try { f(); } catch {}
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-gopt-"));
  dirs.push(d);
  return d;
};

class Scripted implements Provider {
  name = "mock";
  model = "mock-1";
  reqs: ChatRequest[] = [];
  constructor(public fn: (req: ChatRequest, i: number) => Partial<ChatResponse> = () => ({ text: "oke" })) {}
  available() { return true; }
  async chat(req: ChatRequest): Promise<ChatResponse> {
    this.reqs.push(req);
    return { text: "", toolCalls: [], usage: { input: 10, output: 5 }, ...this.fn(req, this.reqs.length - 1) };
  }
}

function makeAssistant(fn?: (req: ChatRequest, i: number) => Partial<ChatResponse>) {
  const home = join(tmp(), "home");
  const p = new Scripted(fn);
  const a = Assistant.load(
    {
      homeDir: home,
      provider: { order: ["mock"] } as any,
      telegram: { allowUsers: ["42"], allowChats: [] },
      whatsapp: { allowNumbers: ["628111"], allowGroups: ["1203630001@g.us", "1203630002@g.us"], enabled: true },
      assistant: { hostWorkers: false } as any,
    },
    { providers: { mock: p } as any },
  );
  cleanup.push(() => a.close());
  return { a, p, home };
}

describe("optimasi memori grup & cache prompt", () => {
  test("sharedSystem: prefix statis identik lintas grup & systemStableChars tetap terjaga setelah refreshGroupSystem", async () => {
    const { a, p } = makeAssistant();
    const g1 = "wa:1203630001@g.us";
    const g2 = "wa:1203630002@g.us";
    groupMemoryAdd(a.h.db, g1, "Tim A pakai bahasa santai");
    groupMemoryAdd(a.h.db, g2, "Tim B format rekap poin");

    const s1 = a.system(g1);
    const s2 = a.system(g2);
    const prof = a.profile(g1);
    const cut1 = a.systemStableChars(s1, prof);
    const cut2 = a.systemStableChars(s2, prof);

    expect(s1).not.toContain("\nSekarang:");
    expect(cut1).toBeLessThan(s1.length);
    expect(s1.slice(0, cut1)).toBe(s2.slice(0, cut2));
    expect(s1.slice(cut1)).toContain("# MEMORI GRUP INI");

    // turn 1 → buka sesi grup
    await a.chat(g1, "[Ani]: halo", "whatsapp_group");
    expect(p.reqs[0]!.systemStableChars).toBe(cut1);

    // ubah group_memory & refreshGroupSystem → turn 2 tetap memakai batas statis yang sama (bukan system.length)
    groupMemoryAdd(a.h.db, g1, "PIC deploy adalah Budi");
    a.refreshGroupSystem(g1);
    await a.chat(g1, "[Ani]: siapa PIC deploy?", "whatsapp_group");
    expect(p.reqs[1]!.system).toContain("PIC deploy adalah Budi");
    expect(p.reqs[1]!.systemStableChars).toBe(cut1);
    expect(p.reqs[1]!.systemStableChars).toBeLessThan(p.reqs[1]!.system.length);
  });

  test("groupRoster merampingkan grup besar tapi tetap menyertakan anggota aktif & anggota pasif yang disebut di pesan", async () => {
    const { a, p } = makeAssistant();
    const gid = "1203630001@g.us";
    const sock: WaSocket = {
      ev: { on() {} },
      user: { id: "62899:1@s.whatsapp.net" },
      sendMessage: async () => ({ key: { id: "out1" } }),
      sendPresenceUpdate: async () => {},
      readMessages: async () => {},
    };
    const wa = new WhatsApp(a);
    (wa as any).sock = sock;
    const now = Date.now();
    // 15 anggota di log (cukup lama sehingga tidak masuk recentContext, kecuali 1 orang)
    const oldTs = now - 5 * 3600_000;
    const names = ["Ani", "Budi", "Cici", "Dedi", "Eka", "Fajar", "Gita", "Hadi", "Indra", "Joko", "Kiki", "Lina", "Mira", "Niko", "Oki"];
    for (const [i, name] of names.entries()) {
      logGroupMessage(a.h.db, { gid, id: `old${i}`, at: oldTs + i * 1000, user: `62800${i}`, name, text: "halo" });
    }
    // hanya Cici yang aktif baru-baru ini (masuk recentContext)
    logGroupMessage(a.h.db, { gid, id: "rec1", at: now - 60_000, user: "628002", name: "Cici", text: "lagi cek desain" });

    // Ani mention bot dan menyebut Budi (anggota pasif!)
    const incoming = {
      key: { id: "ask1", remoteJid: gid, participant: "628000@s.whatsapp.net", fromMe: false },
      messageTimestamp: Math.floor(now / 1000),
      pushName: "Ani",
      message: {
        extendedTextMessage: {
          text: "@62899 tolong ingetin Budi besok jam 9",
          contextInfo: { mentionedJid: ["62899@s.whatsapp.net"] },
        },
      },
    };
    await (wa as any).handleGroup(incoming);

    const userMsg = String(p.reqs[0]!.messages[0]!.content);
    expect(userMsg).toContain("Ani");
    expect(userMsg).toContain("Cici");
    expect(userMsg).toContain("Budi");
    // anggota pasif lain yang tidak disebut tidak ikut memenuhi prompt
    expect(userMsg).not.toContain("Joko");
    expect(userMsg).not.toContain("Oki");
    // paragraf instruksi statis sudah dipindah ke system prompt, bukan diulang di pesan user
    expect(userMsg).not.toContain("pakai tool group_digest");
    expect(p.reqs[0]!.system).toContain("pakai tool group_digest");
  });

  test("chat_fts mengisolasi riwayat antar chat_id & migrasi DB lama otomatis backfill", async () => {
    const dir = tmp();
    // simulasi DB lama dengan chat_fts tanpa kolom chat_id
    const legacy = new Database(join(dir, "pralite.db"), { create: true });
    legacy.exec(`
      CREATE TABLE chat_sessions (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, run_id TEXT NOT NULL, started_at INTEGER NOT NULL, last_at INTEGER NOT NULL, closed_at INTEGER, close_reason TEXT, system TEXT, summary TEXT);
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL, compacted INTEGER NOT NULL DEFAULT 0, summary_of TEXT, created_at TEXT NOT NULL);
      CREATE VIRTUAL TABLE chat_fts USING fts5(content, role UNINDEXED, session_id UNINDEXED, at UNINDEXED);
    `);
    legacy.query("INSERT INTO chat_sessions (id,chat_id,run_id,started_at,last_at,summary) VALUES (?,?,?,?,?,?)").run("ses_own", "42", "run_own", 1000, 1000, "Rencana liburan owner ke Jepang");
    legacy.query("INSERT INTO chat_sessions (id,chat_id,run_id,started_at,last_at,summary) VALUES (?,?,?,?,?,?)").run("ses_usr", "usr:alice", "run_usr", 1000, 1000, "Catatan pribadi Alice tentang Jepang");
    legacy.query("INSERT INTO chat_sessions (id,chat_id,run_id,started_at,last_at,summary) VALUES (?,?,?,?,?,?)").run("ses_grp", "wa:1203630001@g.us", "run_grp", 1000, 1000, "Diskusi grup soal ramen Jepang");
    legacy.query("INSERT INTO messages (run_id,role,body,created_at) VALUES (?,?,?,?)").run("run_own", "user", JSON.stringify({ role: "user", content: "tiket pesawat Jepang" }), "2026-12-20T10:00:00Z");
    legacy.close();

    // buka lewat openDb → otomatis migrasi chat_fts + backfill + buat items_chat_open
    const db = openDb(dir);
    const ftsSql = (db.query("SELECT sql FROM sqlite_master WHERE name='chat_fts'").get() as any)?.sql ?? "";
    expect(ftsSql).toContain("chat_id");
    const idxSql = (db.query("SELECT sql FROM sqlite_master WHERE name='items_chat_open'").get() as any)?.sql ?? "";
    expect(idxSql).toContain("WHERE status IN ('pending','sending')");
    const allRows = db.query("SELECT chat_id, content FROM chat_fts WHERE chat_fts MATCH '\"Jepang\"'").all() as { chat_id: string; content: string }[];
    expect(allRows.some((r) => r.chat_id === "42" && r.content.includes("tiket pesawat"))).toBe(true);
    expect(allRows.some((r) => r.chat_id === "usr:alice")).toBe(true);
    expect(allRows.some((r) => r.chat_id === "wa:1203630001@g.us")).toBe(true);
    db.close();

    // cek isolasi searchHistory lewat Assistant
    const { a } = makeAssistant();
    await a.chat("42", "proyek rahasia nebula milik owner", "telegram");
    await a.chat("usr:alice", "proyek rahasia nebula milik alice", "user");
    await a.chat("wa:1203630001@g.us", "[Budi]: bahas nebula di grup", "whatsapp_group");

    const ownerHits = a.searchHistory("nebula", 8, "private");
    expect(ownerHits.length).toBeGreaterThan(0);
    expect(ownerHits.every((h) => h.content.includes("owner"))).toBe(true);

    const aliceHits = a.searchHistory("nebula", 8, { chat: "usr:alice" });
    expect(aliceHits.length).toBeGreaterThan(0);
    expect(aliceHits.every((h) => h.content.includes("alice"))).toBe(true);

    const bobHits = a.searchHistory("nebula", 8, { chat: "usr:bob" });
    expect(bobHits).toEqual([]);
  });

  test("cache SHA-256 deskripsi gambar: hit, expired, dan pruning batas maksimum", () => {
    const db = openDb(tmp(), ":memory:");
    cleanup.push(() => db.close());
    const buf = new Uint8Array([1, 2, 3, 4, 5]);
    const h = imageHash(buf);
    expect(h).toBe(imageHash(new Uint8Array([1, 2, 3, 4, 5])));
    expect(h.length).toBe(32);

    const t0 = 1_700_000_000_000;
    setImageCaptionCache(db, h, "Flyer promo kopi", t0);
    expect(getImageCaptionCache(db, h, t0 + 1000)).toBe("Flyer promo kopi");
    expect(getImageCaptionCache(db, h, t0 + (IMG_CACHE_DAYS + 1) * 864e5)).toBeUndefined();

    // pruning: hapus yang kedaluwarsa + potong kelebihan batas max
    setImageCaptionCache(db, "old_expired", "lama", t0 - (IMG_CACHE_DAYS + 2) * 864e5);
    setImageCaptionCache(db, "k1", "satu", t0 + 10);
    setImageCaptionCache(db, "k2", "dua", t0 + 20);
    setImageCaptionCache(db, "k3", "tiga", t0 + 30);
    const removed = pruneImageCaptionCache(db, t0 + 40, 2);
    expect(removed).toBe(3); // old_expired + h (t0) + k1 (t0+10)
    expect(getImageCaptionCache(db, "k3", t0 + 40)).toBe("tiga");
    expect(getImageCaptionCache(db, "k2", t0 + 40)).toBe("dua");
    expect(getImageCaptionCache(db, "k1", t0 + 40)).toBeUndefined();
  });
});
