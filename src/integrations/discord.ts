/**
 * Integrasi Discord (bot, tanpa dependency): Gateway WebSocket v10 + REST.
 *
 * - Notifikasi ke `discord.channelId`: goal selesai / gagal / perlu review / budget habis /
 *   menunggu follow-up (beserta jam follow-up), follow-up jatuh tempo, run macet.
 * - **Thread per goal**: tiap goal baru mendapat thread sendiri di channel itu. Progres goal (langkah selesai,
 *   follow-up, macet, status) masuk ke thread; status akhir juga diringkas di channel. Teks biasa di thread
 *   goal = instruksi ke goal itu (sama seperti `/instruksi`); `/pause` / `/resume` tanpa ID berlaku untuk goal thread.
 * - **Thread chat = sesi asisten**: `/chat [judul]` membuat thread yang tersambung ke sesi asisten pribadi
 *   (proses `pralite assistant`, sama seperti Telegram). Tiap thread = satu chat (`dc:<thread>`), riwayat &
 *   memorinya utuh dan terlihat di halaman Chat dashboard. DM ke bot juga langsung jadi sesi asisten.
 *   Pesan diteruskan lewat outbox DB asisten; balasannya dikirim balik ke thread oleh proses ini.
 * - Perintah = slash command Discord (didaftarkan otomatis saat bot online), di channel itu, thread milik bot, atau DM:
 *     /goal judul:<…> [kriteria:<…>] [profile:<…>]    /status    /pause [id]    /resume [id]    /instruksi teks:<…> [id]
 *     /chat [judul]    /new    /followup [sekarang:<fu_id>]    /model [pilihan] [goal]    /usage [hari]    /whatsnew    /help
 * - Hanya user di `discord.allowUsers` yang boleh memberi perintah/ngobrol: perintah = akses agen
 *   (yang bisa menjalankan shell di mesin ini).
 *
 * Setup bot: Discord Developer Portal → New Application → Bot → Reset Token, aktifkan
 * "Message Content Intent", undang bot ke server (scope bot, izin Send Messages, Read Message History,
 * Create Public Threads, Send Messages in Threads).
 */
import type { HarnessEvent } from "../events.ts";
import { setChannelState } from "../channels.ts";
import { ensureOutbox, kvGet, kvSet, type DB } from "../db.ts";
import type { Harness } from "../harness.ts";
import { assistantDb, chatSend } from "../monitor.ts";
import { VERSION } from "../version.ts";

const API = "https://discord.com/api/v10";
const GATEWAY = "wss://gateway.discord.gg/?v=10&encoding=json";
// GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT
const INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);
const FATAL_CLOSE: Record<number, string> = {
  4004: "token bot salah",
  4013: "intents tidak valid",
  4014: "Message Content Intent belum diaktifkan di Developer Portal",
};

const STATUS_TEXT: Record<string, string> = {
  done: "✅ selesai",
  failed: "❌ gagal",
  needs_review: "🟠 perlu review",
  budget_exhausted: "💸 budget habis",
  cancelled: "🚫 dibatalkan",
  waiting: "⏳ menunggu",
  paused: "⏸ dijeda",
};
/** status akhir yang juga diringkas di channel utama (bukan hanya di thread goal) */
const FINAL = new Set(["done", "failed", "needs_review", "budget_exhausted", "cancelled"]);
const TYPING_EVERY_MS = 8000;
/** balasan outbox yang lebih tua dari ini tidak dikirim lagi (mis. setelah bot lama mati) */
const STALE_REPLY_MS = 6 * 3600_000;

const STR = 3;
const opt = (name: string, description: string, required = false) => ({ type: STR, name, description, required });
/** slash command yang didaftarkan ke Discord (global: berlaku di server dan DM) */
export const SLASH_COMMANDS = [
  { name: "goal", description: "Buat & jalankan goal baru (progresnya di thread goal)", options: [opt("judul", "apa yang harus dikerjakan", true), opt("kriteria", "kriteria selesai"), opt("profile", "worker: coder, researcher, ops, …"), { ...opt("ukuran", "ringan = langsung dikerjakan sekali jalan, tanpa dipecah"), choices: [{ name: "ringan", value: "ringan" }, { name: "biasa", value: "biasa" }] }] },
  { name: "chat", description: "Thread baru yang tersambung ke asisten pribadi", options: [opt("judul", "judul thread")] },
  { name: "new", description: "Mulai obrolan baru dengan asisten (di thread chat/DM)" },
  { name: "status", description: "Status goal (di thread goal: goal itu saja)" },
  { name: "pause", description: "Jeda goal", options: [opt("id", "ID goal (kosongkan di thread goal)")] },
  { name: "resume", description: "Lanjutkan goal", options: [opt("id", "ID goal (kosongkan di thread goal)")] },
  { name: "instruksi", description: "Beri arahan ke goal", options: [opt("teks", "instruksinya", true), opt("id", "ID goal (kosongkan di thread goal)")] },
  { name: "followup", description: "Follow-up pending, atau jalankan satu sekarang", options: [opt("sekarang", "ID follow-up yang dijalankan sekarang")] },
  { name: "model", description: "Daftar / ganti model default atau model satu goal", options: [opt("pilihan", "provider/model, auto, atau default"), opt("goal", "ID goal (kalau khusus satu goal)")] },
  { name: "usage", description: "Pemakaian, biaya & sisa kuota model", options: [opt("hari", "rentang hari (default 1)")] },
  { name: "whatsnew", description: "Yang baru di versi Pralite ini" },
  { name: "help", description: "Daftar perintah Pralite" },
].map((c) => ({ type: 1, ...c }));

const when = (ms: number) => `<t:${Math.floor(ms / 1000)}:f> (<t:${Math.floor(ms / 1000)}:R>)`;

export type ThreadLink = { kind: "goal"; goal: string } | { kind: "chat" };
export interface MsgCtx {
  channelId: string;
  messageId?: string;
  dm?: boolean;
  link?: ThreadLink;
}

/** user memilih "cukup" / "batalkan" pada goal yang macet: goal berakhir, bukan dilanjutkan */
const ended = (r: { mode: string; status?: string }) =>
  r.mode === "finish" || r.mode === "cancel" ? (r.status === "done" ? "⏹ goal dihentikan, ditandai selesai dengan temuan yang ada" : "🚫 goal dibatalkan") : undefined;

export class Discord {
  private ws?: WebSocket;
  private hb?: ReturnType<typeof setInterval>;
  private poller?: ReturnType<typeof setInterval>;
  private seq: number | null = null;
  /** heartbeat terakhir belum di-ACK (op 11) → koneksi zombie: tutup & sambung ulang */
  private awaitingAck = false;
  private retryMs = 5_000;
  private stopped = false;
  private botId?: string;
  private appId?: string;
  private registered = false;
  private off?: () => void;
  /** thread goal yang sedang dibuat → event goal berikutnya menunggu thread-nya siap */
  private goalThreads = new Map<string, Promise<string | undefined>>();
  private typingAt = new Map<string, number>();
  private outboxReady = new WeakSet<DB>();
  private polling = false;

  constructor(
    private h: Harness,
    private token: string,
    private fetcher: typeof fetch = fetch,
  ) {}

  start() {
    this.connect();
    if (this.h.cfg.discord.notify && this.h.cfg.discord.channelId) this.off = this.h.bus.on((e) => void this.notify(e));
    this.poller = setInterval(() => void this.pollReplies(), 1500);
  }

  stop() {
    this.stopped = true;
    this.off?.();
    clearInterval(this.poller);
    setChannelState(this.h.db, "discord", { status: "stopped" });
    clearInterval(this.hb);
    this.ws?.close(1000);
  }

  // ---------- gateway ----------
  private connect() {
    const ws = new WebSocket(GATEWAY);
    this.ws = ws;
    ws.onmessage = (m) => {
      let p: any;
      try { p = JSON.parse(String(m.data)); } catch { return; }
      if (p.s != null) this.seq = p.s;
      if (p.op === 11) this.awaitingAck = false;
      else if (p.op === 10) {
        const every = p.d.heartbeat_interval as number;
        clearInterval(this.hb);
        this.awaitingAck = false;
        setTimeout(() => this.beat(), every * Math.random());
        this.hb = setInterval(() => this.beat(), every);
        ws.send(JSON.stringify({ op: 2, d: { token: this.token, intents: INTENTS, properties: { os: process.platform, browser: "pralite", device: "pralite" } } }));
      } else if (p.op === 1) this.beat();
      else if (p.op === 7 || p.op === 9) ws.close(4000);
      else if (p.op === 0 && p.t === "INTERACTION_CREATE") void this.onInteraction(p.d);
      else if (p.op === 0 && p.t === "READY") {
        this.retryMs = 5_000;
        this.botId = p.d.user.id;
        this.appId = p.d.application?.id ?? p.d.user.id;
        void this.registerCommands();
        this.h.bus.emit("discord.ready", {}, { user: p.d.user.username });
        setChannelState(this.h.db, "discord", { status: "online", bot: p.d.user.username, detail: this.h.cfg.discord.channelId ? `channel ${this.h.cfg.discord.channelId}` : "hanya DM" });
      } else if (p.op === 0 && p.t === "MESSAGE_CREATE") void this.onMessage(p.d);
    };
    ws.onclose = (ev) => {
      clearInterval(this.hb);
      if (this.stopped) return;
      const fatal = FATAL_CLOSE[ev.code];
      if (fatal) {
        setChannelState(this.h.db, "discord", { status: "error", detail: fatal });
        return void this.h.bus.emit("discord.error", {}, { error: fatal, code: ev.code });
      }
      // backoff bertahap (5 dtk → maks 2 mnt) supaya internet putus lama tidak membanjiri gateway
      setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 120_000);
    };
    ws.onerror = () => {};
  }

  private beat() {
    if (this.ws?.readyState === WebSocket.OPEN) {
      if (this.awaitingAck) {
        // tidak ada ACK sejak heartbeat sebelumnya: koneksi mati diam-diam (NAT/Wi-Fi putus) → sambung ulang
        this.h.bus.emit("discord.reconnect", {}, { reason: "heartbeat tidak di-ACK" });
        clearInterval(this.hb);
        // jangan menunggu onclose: di koneksi mati handshake penutupan bisa menggantung lama
        const old = this.ws;
        old.onclose = null;
        old.onmessage = null;
        try { old.close(4001); } catch {}
        this.awaitingAck = false;
        if (!this.stopped) setTimeout(() => this.connect(), 1_000);
        return;
      }
      this.awaitingAck = true;
      this.ws.send(JSON.stringify({ op: 1, d: this.seq }));
      if (this.botId) setChannelState(this.h.db, "discord", { status: "online" }, 30_000);
    }
  }

  // ---------- REST ----------
  private async api(method: string, path: string, body?: unknown): Promise<any> {
    const r = await this.fetcher(`${API}${path}`, {
      method,
      headers: { authorization: `Bot ${this.token}`, "content-type": "application/json", "user-agent": `DiscordBot (https://github.com/Nayerim-AI/pralite, ${VERSION})` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!r.ok) {
      const err = `HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`;
      this.h.bus.emit("discord.error", {}, { error: err, path });
      throw new Error(`Discord ${err}`);
    }
    return r.status === 204 ? null : r.json().catch(() => null);
  }

  /** kirim pesan (dipecah per 1900 karakter); kembalikan ID pesan pertama */
  async send(channelId: string, content: string, replyTo?: string, buttons?: { text: string; data: string }[][]): Promise<string | undefined> {
    let first: string | undefined;
    for (let i = 0; i < content.length || i === 0; i += 1900) {
      const last = i + 1900 >= content.length;
      const m = await this.api("POST", `/channels/${channelId}/messages`, {
        content: content.slice(i, i + 1900),
        allowed_mentions: { parse: [] },
        ...(last && buttons?.length ? { components: buttons.slice(0, 5).map((row) => ({ type: 1, components: row.slice(0, 5).map((b) => ({ type: 2, style: /:no:|batal/i.test(b.data) ? 4 : 3, label: b.text.slice(0, 80), custom_id: b.data.slice(0, 100) })) })) } : {}),
        ...(replyTo && i === 0 ? { message_reference: { message_id: replyTo, fail_if_not_exists: false } } : {}),
      }).catch(() => null);
      first ??= m?.id;
    }
    return first;
  }

  /** thread publik dari sebuah pesan (atau berdiri sendiri kalau tanpa pesan) → ID thread */
  async createThread(channelId: string, name: string, fromMessageId?: string): Promise<string> {
    const clean = name.replace(/\s+/g, " ").trim().slice(0, 95) || "pralite";
    const t = fromMessageId
      ? await this.api("POST", `/channels/${channelId}/messages/${fromMessageId}/threads`, { name: clean, auto_archive_duration: 1440 })
      : await this.api("POST", `/channels/${channelId}/threads`, { name: clean, auto_archive_duration: 1440, type: 11 });
    return String(t.id);
  }

  private typing(channelId: string) {
    const last = this.typingAt.get(channelId) ?? 0;
    if (Date.now() - last < TYPING_EVERY_MS) return;
    this.typingAt.set(channelId, Date.now());
    void this.api("POST", `/channels/${channelId}/typing`).catch(() => {});
  }

  // ---------- thread ↔ sesi ----------
  threadLink(channelId: string): ThreadLink | undefined {
    try {
      return JSON.parse(kvGet(this.h.db, `discord:thread:${channelId}`) ?? "null") ?? undefined;
    } catch {
      return undefined;
    }
  }
  linkThread(threadId: string, link: ThreadLink) {
    kvSet(this.h.db, `discord:thread:${threadId}`, JSON.stringify(link));
    if (link.kind === "goal") kvSet(this.h.db, `discord:goal:${link.goal}`, threadId);
  }
  goalThread(goalId: string): string | undefined {
    return kvGet(this.h.db, `discord:goal:${goalId}`) ?? undefined;
  }

  /** buat thread untuk goal baru (sekali), dari pesan pengumuman di channel */
  private openGoalThread(goalId: string): Promise<string | undefined> {
    const existing = this.goalThreads.get(goalId);
    if (existing) return existing;
    const p = (async () => {
      const known = this.goalThread(goalId);
      if (known) return known;
      const ch = this.h.cfg.discord.channelId;
      const g = this.h.goals.get(goalId);
      if (!ch || !g) return undefined;
      const origin = g.origin === "assistant" ? " · dari asisten" : "";
      const msgId = await this.send(ch, `🚀 Goal baru — **${g.title.slice(0, 120)}** (\`${g.id}\` · ${g.profile ?? "coder"}${origin})`);
      if (!msgId) return undefined;
      const thread = await this.createThread(ch, `🎯 ${g.title}`, msgId).catch(() => undefined);
      if (!thread) return undefined;
      this.linkThread(thread, { kind: "goal", goal: goalId });
      await this.send(
        thread,
        [
          `**Kriteria selesai**\n${g.criteria.slice(0, 1200)}`,
          "",
          "Progres goal ini dikabarkan di thread ini. Tulis biasa di sini untuk memberi instruksi ke agen; `/pause` / `/resume` / `/status` juga berlaku untuk goal ini.",
        ].join("\n"),
      );
      return thread;
    })().catch(() => undefined);
    this.goalThreads.set(goalId, p);
    return p;
  }

  /** teruskan pesan ke sesi asisten (outbox DB asisten); balasan dikirim oleh pollReplies */
  private toAssistant(channelId: string, text: string, label: string, mode: "ask" | "new" = "ask"): string | undefined {
    const db = assistantDb(this.h);
    if (!db) return "⚠ Asisten belum pernah dijalankan di mesin ini — jalankan `pralite assistant` dulu.";
    this.ensureOutboxOnce(db);
    const chat = `dc:${channelId}`;
    chatSend(this.h, { chat_id: chat, mode, text: text || "/new" }, "discord");
    try {
      // nama thread dicatat saat !chat; jangan ditimpa label generik
      if (!kvGet(db, `chat:${chat}`)) kvSet(db, `chat:${chat}`, JSON.stringify({ name: label, username: null, type: "discord" }));
    } catch {}
    this.typing(channelId);
    return undefined;
  }

  private ensureOutboxOnce(db: DB) {
    if (this.outboxReady.has(db)) return;
    try { ensureOutbox(db); } catch {}
    this.outboxReady.add(db);
  }

  /** balasan asisten untuk chat Discord (dc:*) yang belum diteruskan → kirim ke thread/DM asalnya */
  async pollReplies() {
    if (this.polling) return;
    const db = assistantDb(this.h);
    if (!db) return;
    this.polling = true;
    try {
      this.ensureOutboxOnce(db);
      const rows = db
        .query("SELECT id, chat_id, mode, text, status, reply, error, source, done_at, buttons FROM outbox WHERE chat_id LIKE 'dc:%' AND delivered_at IS NULL ORDER BY id LIMIT 20")
        .all() as { id: number; chat_id: string; mode: string; text: string; status: string; reply: string | null; error: string | null; source: string | null; done_at: number | null; buttons: string | null }[];
      for (const r of rows) {
        const channel = r.chat_id.slice(3);
        if (r.status === "pending" || r.status === "processing") {
          this.typing(channel);
          continue;
        }
        // klaim dulu supaya dua proses serve tidak mengirim dobel
        if (db.query("UPDATE outbox SET delivered_at=? WHERE id=? AND delivered_at IS NULL").run(Date.now(), r.id).changes !== 1) continue;
        if (Date.now() - (r.done_at ?? 0) > STALE_REPLY_MS) continue;
        if (r.source !== "discord" && r.mode === "ask") await this.send(channel, `💻 dari dashboard: ${r.text}`);
        const msg = r.status === "done" ? (r.reply ?? "") : `⚠ Asisten gagal memproses: ${r.error ?? "?"}`;
        let buttons;
        try { buttons = r.buttons ? JSON.parse(r.buttons) : undefined; } catch {}
        if (msg.trim()) await this.send(channel, msg, undefined, buttons);
        if (r.source === "assistant") await this.learnName(db, channel);
      }
    } catch (e: any) {
      this.h.bus.emit("discord.error", {}, { error: `outbox: ${e?.message ?? e}` });
    } finally {
      this.polling = false;
    }
  }

  /** nama channel/thread tujuan yang belum pernah dipakai mengobrol (mis. tujuan cron) → tampil di dashboard, bukan ID-nya */
  private async learnName(db: DB, channel: string) {
    const key = `chat:dc:${channel}`;
    if (kvGet(db, key)) return;
    const c = await this.api("GET", `/channels/${channel}`).catch(() => null);
    if (typeof c?.name === "string" && c.name) kvSet(db, key, JSON.stringify({ name: `# ${c.name}`, username: null, type: "discord" }));
  }

  // ---------- pesan masuk ----------
  private async onMessage(d: any) {
    if (d.author?.bot) return;
    const dm = !d.guild_id;
    const link = this.threadLink(d.channel_id);
    // perintah lewat slash command; pesan biasa hanya dibaca di thread milik bot dan DM
    if (!link && !dm) return;
    const text: string = (d.content ?? "").trim();
    if (!text || text.startsWith("/")) return;
    const ctx: MsgCtx = { channelId: d.channel_id, messageId: d.id, dm, link };
    const reply = await this.plain(text, d.author, ctx).catch((e) => `⚠ ${e?.message ?? e}`);
    if (reply) await this.send(d.channel_id, reply, d.id);
  }

  // ---------- slash command ----------
  /** daftarkan slash command global (sekali per proses, setelah READY) */
  async registerCommands(appId = this.appId) {
    if (!appId || this.registered) return;
    this.registered = true;
    await this.api("PUT", `/applications/${appId}/commands`, SLASH_COMMANDS).catch(() => { this.registered = false; });
  }

  /** slash command → baris perintah untuk handle() */
  static commandLine(name: string, opts: Record<string, string>): string {
    switch (name) {
      case "goal": return `goal ${opts.ukuran === "ringan" ? "--ringan " : ""}${opts.profile ? `@${opts.profile} ` : ""}${opts.judul ?? ""}${opts.kriteria ? ` | ${opts.kriteria}` : ""}`;
      case "chat": return `chat ${opts.judul ?? ""}`;
      case "pause": case "resume": return `${name} ${opts.id ?? ""}`;
      case "instruksi": return `i ${opts.id ? `${opts.id} ` : ""}${opts.teks ?? ""}`;
      case "followup": return opts.sekarang ? `fu now ${opts.sekarang}` : "fu";
      case "model": return opts.goal ? `model goal ${opts.goal} ${opts.pilihan ?? "default"}` : `model ${opts.pilihan ?? ""}`;
      case "usage": return `usage ${opts.hari ?? ""}`;
      default: return name;
    }
  }

  /** tombol komponen (kartu konfirmasi delegasi): dlg:ok:<id> | dlg:no:<id> → outbox mode action */
  async onButton(d: any) {
    const userId = String(d.member?.user?.id ?? d.user?.id ?? "");
    const id: string = d.data?.custom_id ?? "";
    const callback = `/interactions/${d.id}/${d.token}/callback`;
    if (!this.h.cfg.discord.allowUsers.includes(userId) || !/^dlg:(ok|no):/.test(id))
      return void (await this.api("POST", callback, { type: 4, data: { content: "⛔ Tombol ini hanya untuk pemilik Pralite.", flags: 64 } }).catch(() => {}));
    const ok = id.startsWith("dlg:ok:");
    const content = `${d.message?.content ?? ""}

${ok ? "✅ dikonfirmasi" : "❌ dibatalkan"} oleh <@${userId}>`.slice(0, 1990);
    // ganti kartu: tombol hilang supaya tidak ditekan dua kali
    await this.api("POST", callback, { type: 7, data: { content, components: [], allowed_mentions: { parse: [] } } }).catch(() => {});
    const db = assistantDb(this.h);
    if (!db) return;
    this.ensureOutboxOnce(db);
    chatSend(this.h, { chat_id: `dc:${d.channel_id}`, mode: "action", text: id }, "discord");
  }

  /** INTERACTION_CREATE: jawab dulu "sedang diproses" (batas 3 detik Discord), lalu isi jawabannya */
  async onInteraction(d: any) {
    if (d.type === 3) return this.onButton(d);
    if (d.type !== 2 || !d.data?.name) return;
    const userId = String(d.member?.user?.id ?? d.user?.id ?? "");
    const dm = !d.guild_id;
    const ch = this.h.cfg.discord.channelId;
    const link = this.threadLink(d.channel_id);
    const callback = `/interactions/${d.id}/${d.token}/callback`;
    const quick = (content: string) => this.api("POST", callback, { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } }).catch(() => {});
    if (!this.h.cfg.discord.allowUsers.includes(userId))
      return void (await quick(`⛔ Belum diizinkan. Tambahkan ID Anda (\`${userId}\`) ke \`discord.allowUsers\` di pralite.config.json lalu restart.`));
    if (!dm && ch && d.channel_id !== ch && !link) return void (await quick(`Pakai perintah Pralite di <#${ch}>, thread milik bot, atau DM.`));
    const opts: Record<string, string> = {};
    for (const o of d.data.options ?? []) if (o?.value != null) opts[o.name] = String(o.value).trim();
    await this.api("POST", callback, { type: 5 }).catch(() => {});
    const appId = d.application_id ?? this.appId;
    let text: string | undefined;
    try {
      text = await this.handle(Discord.commandLine(d.data.name, opts), userId, { channelId: d.channel_id, dm, link });
    } catch (e: any) {
      text = `⚠ ${e?.message ?? e}`;
    }
    const content = (text || "✓").slice(0, 1990);
    await this.api("PATCH", `/webhooks/${appId}/${d.token}/messages/@original`, { content, allowed_mentions: { parse: [] } }).catch(() => {});
  }

  /** teks biasa di thread milik bot / DM: instruksi goal, atau pesan ke asisten */
  async plain(text: string, author: { id: string; username?: string; global_name?: string }, ctx: MsgCtx): Promise<string | undefined> {
    if (!this.h.cfg.discord.allowUsers.includes(author.id)) return ctx.dm ? `⛔ Belum diizinkan. Tambahkan ID Anda (\`${author.id}\`) ke \`discord.allowUsers\`.` : undefined;
    if (ctx.link?.kind === "goal") {
      const r = this.h.goals.instruct(ctx.link.goal, text);
      return ended(r) ?? (r.mode === "answer" ? "💬 jawaban diteruskan ke agen, goal dilanjutkan" : r.mode === "inject" ? "📨 diteruskan ke agen yang sedang jalan" : `📨 jadi langkah baru \`${r.bead}\`, goal dilanjutkan`);
    }
    const label = ctx.dm ? `DM ${author.global_name ?? author.username ?? author.id}` : `# ${this.threadName(ctx.channelId)}`;
    return this.toAssistant(ctx.channelId, text, label);
  }

  private threadNames = new Map<string, string>();
  private threadName(id: string) {
    return this.threadNames.get(id) ?? `thread ${id}`;
  }

  /** Jalankan satu perintah (baris perintah hasil terjemahan slash command). Dipisah supaya bisa dites. */
  async handle(cmdline: string, userId: string, ctx?: MsgCtx): Promise<string | undefined> {
    const h = this.h;
    if (!h.cfg.discord.allowUsers.includes(userId))
      return `⛔ Belum diizinkan. Tambahkan ID Anda (\`${userId}\`) ke \`discord.allowUsers\` di pralite.config.json lalu restart.`;
    const [cmd = "help", ...args] = cmdline.split(/\s+/);
    const rest = cmdline.slice(cmd.length).trim();
    const threadGoal = ctx?.link?.kind === "goal" ? ctx.link.goal : undefined;
    /** ID goal dari argumen, atau goal milik thread ini */
    const goalArg = (a?: string) => (a && h.goals.get(a) ? a : threadGoal ?? a ?? "");

    switch (cmd.toLowerCase()) {
      case "goal": {
        if (!rest) return "Pakai: `/goal judul:<judul> kriteria:<kriteria selesai>`";
        const light = /^--ringan\s+/.exec(rest);
        const spec = rest.slice(light?.[0].length ?? 0);
        const pm = /^@([\w-]+)\s+/.exec(spec);
        const [title, criteria] = spec.slice(pm ? pm[0].length : 0).split("|").map((s) => s.trim());
        const g = h.goals.create({ title, criteria: criteria || undefined, profile: pm?.[1], light: !!light });
        void h.goals.start(g.id);
        const threaded = h.cfg.discord.notify && h.cfg.discord.channelId;
        return `🚀 Goal \`${g.id}\` (${g.profile}) dibuat dan mulai dikerjakan: **${title}**${threaded ? " — progresnya di thread goal ini" : ""}`;
      }
      case "chat": {
        if (ctx?.dm) return "Di DM cukup tulis langsung — percakapan di sini sudah tersambung ke asisten. `/new` untuk mulai obrolan baru.";
        if (ctx?.link?.kind === "chat") return "Thread ini sudah tersambung ke asisten — tulis saja di sini.";
        if (ctx?.link?.kind === "goal") return "Ini thread goal. Buat thread chat dari channel utama dengan `/chat`.";
        if (!ctx?.channelId) return "Pakai `/chat` di channel Pralite.";
        const name = `💬 ${rest || `chat ${new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short" })}`}`;
        const thread = await this.createThread(ctx.channelId, name, ctx.messageId);
        this.linkThread(thread, { kind: "chat" });
        this.threadNames.set(thread, name);
        const db = assistantDb(h);
        if (db) try { kvSet(db, `chat:dc:${thread}`, JSON.stringify({ name: `# ${name}`, username: null, type: "discord" })); } catch {}
        await this.send(
          thread,
          db
            ? "💬 Thread ini tersambung ke asisten pribadi — sesi & memorinya sama seperti di Telegram, dan terlihat di halaman Chat dashboard. Tulis saja di sini. `/new` = mulai obrolan baru."
            : "💬 Thread dibuat, tapi asisten belum pernah dijalankan di mesin ini — jalankan `pralite assistant` dulu.",
        );
        return `💬 Thread chat dibuat: <#${thread}> — lanjut ngobrol di sana.`;
      }
      case "new": {
        if (!ctx || !(ctx.dm || ctx.link?.kind === "chat")) return "`/new` berlaku di thread chat atau DM.";
        return this.toAssistant(ctx.channelId, "", ctx.dm ? "DM" : `# ${this.threadName(ctx.channelId)}`, "new") ?? "🧹 Oke, obrolan baru dimulai.";
      }
      case "status": {
        const goals = threadGoal ? [h.goals.get(threadGoal)!].filter(Boolean) : h.goals.list().slice(0, 10);
        if (!goals.length) return "Belum ada goal.";
        return goals
          .map((g) => {
            const p = h.beads.progress(g.epic_id);
            const fu = g.status === "waiting" ? h.followups.pending(g.id)[0] : undefined;
            const t = !threadGoal ? this.goalThread(g.id) : undefined;
            return `\`${g.id}\` **${g.title.slice(0, 60)}** — ${STATUS_TEXT[g.status] ?? g.status} · ${p.closed}/${p.total} bead${p.blocked ? ` (${p.blocked} blocked)` : ""} · ${g.used_tokens.toLocaleString("id-ID")} token${t ? ` · <#${t}>` : ""}${fu ? `\n   ↳ follow-up \`${fu.id}\` ${when(fu.due_at)}` : g.wake_at && g.status === "waiting" ? `\n   ↳ dicoba lagi ${when(g.wake_at)}` : ""}`;
          })
          .join("\n");
      }
      case "pause": {
        const id = goalArg(args[0]);
        if (!h.goals.get(id)) return "goal tidak ditemukan";
        h.goals.pause(id);
        return `⏸ \`${id}\` dijeda`;
      }
      case "resume": {
        const id = goalArg(args[0]);
        if (!h.goals.get(id)) return "goal tidak ditemukan";
        void h.goals.resume(id);
        return `▶ \`${id}\` dilanjutkan`;
      }
      case "model": {
        const { parsePick } = await import("../providers/index.ts");
        if (args[0] === "goal" && args[1]) {
          if (!h.goals.get(args[1])) return "goal tidak ditemukan";
          h.goals.setModel(args[1], args[2] && args[2] !== "default" ? args[2] : null);
          return `🔀 model \`${args[1]}\`: ${args[2] && args[2] !== "default" ? args[2] : "ikut default"}`;
        }
        if (args[0]) {
          h.setModel(args[0] === "auto" ? undefined : parsePick(args[0]));
          return `🔀 model default: ${args[0] === "auto" ? "otomatis" : args[0]}`;
        }
        const list = await h.provider.models();
        return `default: \`${h.state().model ?? "otomatis"}\`\n` + list.map((p) => `${p.available ? "✓" : "✗"} **${p.provider}**: ${p.models.slice(0, 12).join(", ") || "belum login"}`).join("\n");
      }
      case "instruksi":
      case "i": {
        let [id, ...t] = args;
        if (threadGoal && !h.goals.get(id ?? "")) { t = args; id = threadGoal; }
        if (!id || !t.length) return "Pakai: `/instruksi teks:<instruksi> id:<goal_id>` (di thread goal cukup tulis biasa)";
        const r = h.goals.instruct(id, t.join(" "));
        return ended(r) ?? (r.mode === "answer" ? "💬 jawaban diteruskan ke agen, goal dilanjutkan" : r.mode === "inject" ? "📨 instruksi dikirim ke run yang sedang jalan" : `📨 instruksi jadi bead \`${r.bead}\`, goal dilanjutkan`);
      }
      case "usage": {
        const { usageSummary } = await import("../providers/quota.ts");
        return usageSummary(h, Number(/\d+/.exec(args[0] ?? "")?.[0] ?? 1));
      }
      case "whatsnew":
      case "baru": {
        const { whatsNew, whatsNewText } = await import("../whatsnew.ts");
        return whatsNewText(whatsNew({ limit: 1 }).releases, 1800);
      }
      case "fu":
      case "followup": {
        if (args[0] === "now") {
          const f = h.followups.get(args[1] ?? "");
          if (!f || f.status !== "pending") return "follow-up pending tidak ditemukan";
          h.followups.dueNow(f.id);
          await h.scheduler.tick();
          return `⏩ follow-up \`${f.id}\` dijalankan sekarang`;
        }
        const list = h.followups.pending().slice(0, 10);
        return list.map((f) => `\`${f.id}\` ${when(f.due_at)} — ${f.note.slice(0, 150)}`).join("\n") || "Tidak ada follow-up pending.";
      }
      default:
        return [
          "**Perintah Pralite**",
          "`/goal judul kriteria profile` — buat & jalankan goal (profile: coder, researcher, ops, …); progresnya di thread goal",
          "`/chat [judul]` — thread baru yang tersambung ke asisten pribadi (DM ke bot juga bisa langsung)",
          "`/new` — di thread chat/DM: mulai obrolan baru",
          "`/status` — status semua goal (di thread goal: goal itu saja)",
          "`/pause [id]` / `/resume [id]` — ID boleh dikosongkan di thread goal",
          "`/followup` — follow-up pending · `/followup sekarang:<fu_id>` — jalankan sekarang",
          "`/instruksi teks [id]` — beri arahan ke goal (di thread goal cukup tulis biasa)",
          "`/model` — daftar · `/model pilihan:<provider/model>` · `/model pilihan:<provider/model|default> goal:<id>`",
          "`/usage [hari]` — pemakaian, biaya & sisa kuota model",
          "`/whatsnew` — yang baru di versi Pralite ini",
        ].join("\n");
    }
  }

  // ---------- notifikasi ----------
  /** Pesan notifikasi untuk satu event, atau undefined kalau tidak perlu dikirim. */
  format(e: HarnessEvent): string | undefined {
    const h = this.h;
    const d: any = e.data ?? {};
    const g = e.goal_id ? h.goals.get(e.goal_id) : null;
    const name = g ? `**${g.title.slice(0, 80)}** (\`${g.id}\`)` : "";
    if (e.type === "goal.status" && STATUS_TEXT[d.status]) {
      let msg = `${STATUS_TEXT[d.status]} — ${name}`;
      if (d.result) msg += `\n${String(d.result).slice(0, 1200)}`;
      if (d.last_error) msg += `\n⚠ ${String(d.last_error).slice(0, 500)}`;
      if (d.status === "waiting" && g) {
        const fu = h.followups.pending(g.id)[0];
        msg += fu
          ? `\nDilanjutkan ${when(fu.due_at)} · \`/followup sekarang:${fu.id}\` untuk sekarang`
          : g.wake_at
            ? `\nDicoba lagi otomatis ${when(g.wake_at)} · \`/resume\` untuk sekarang`
            : "\nTidak ada bead yang bisa dikerjakan (cek kanban: ada yang blocked?)";
      }
      return msg;
    }
    if (e.type === "goal.question") {
      const opts: string[] = Array.isArray(d.options) ? d.options : [];
      return `❓ **Agen butuh jawabanmu** — ${name}\n${String(d.text ?? "").slice(0, 1500)}${opts.length ? `\nPilihan: ${opts.map((o, i) => `**${i + 1}.** ${o}`).join(" · ")}` : ""}\nBalas di thread goal ini — jawabanmu langsung diteruskan ke agen.`;
    }
    if (e.type === "goal.answered") return `💬 Dijawab: ${String(d.answer ?? "").slice(0, 500)} — agen melanjutkan`;
    if (e.type === "followup.fired") return `⏰ Follow-up jatuh tempo${name ? ` — ${name}` : ""}: ${String(d.note ?? "").slice(0, 300)}`;
    if (e.type === "run.stall_detected") return `🐌 Run \`${e.run_id}\` macet, dilanjutkan ulang otomatis${name ? ` — ${name}` : ""}`;
    if (e.type === "bead.gave_up") return `🧱 Langkah \`${e.bead_id}\` gagal ${d.failures}x dan ditahan — perlu arahan${name ? ` — ${name}` : ""}`;
    if (e.type === "tool.end" && d.name === "bead_close" && d.ok && e.goal_id) {
      const b = e.bead_id ? h.beads.get(e.bead_id) : undefined;
      if (b?.status !== "closed") return undefined;
      return `✔️ Langkah selesai: **${b.title.slice(0, 120)}**${b.close_reason ? `\n${b.close_reason.slice(0, 500)}` : ""}`;
    }
  }

  private async notify(e: HarnessEvent) {
    const ch = this.h.cfg.discord.channelId;
    if (!ch) return;
    try {
      if (e.type === "goal.created" && e.goal_id) return void (await this.openGoalThread(e.goal_id));
      const msg = this.format(e);
      if (!msg) return;
      const thread = e.goal_id ? await (this.goalThreads.get(e.goal_id) ?? Promise.resolve(this.goalThread(e.goal_id))) : undefined;
      if (!thread) {
        // goal tanpa thread (dibuat sebelum fitur ini / gagal buat thread): langkah kecil tidak perlu ramai di channel
        if (e.type === "tool.end") return;
        return void (await this.send(ch, msg));
      }
      await this.send(thread, msg);
      const d: any = e.data ?? {};
      if (e.type === "goal.status" && FINAL.has(d.status)) {
        const g = this.h.goals.get(e.goal_id!);
        await this.send(ch, `${STATUS_TEXT[d.status]} — **${(g?.title ?? e.goal_id!).slice(0, 80)}** · detail di <#${thread}>`);
      }
    } catch {}
  }
}
