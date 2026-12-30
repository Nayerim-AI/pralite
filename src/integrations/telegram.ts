/**
 * Telegram (channel utama asisten), tanpa dependency: Bot API lewat long polling.
 *
 * - Hanya user di `telegram.allowUsers` yang dilayani; chat grup hanya kalau ada di
 *   `telegram.allowChats` (default: chat pribadi saja). Pesan dari luar allowlist di chat pribadi
 *   dibalas dengan ID-nya (untuk setup), di grup diabaikan.
 * - Perintah: /start /help /new /today /todo /usage — selain itu diteruskan ke asisten.
 * - Status koneksi ditulis ke kv `channel:telegram` (dibaca dashboard).
 * - Tombol inline: reminder (selesai / tunda) dan konfirmasi delegasi.
 * - Lampiran: laporan akhir delegasi dikirim sebagai dokumen (sendDocument).
 *
 * Setup: chat @BotFather → /newbot → token → `pralite login telegram --key <token>`
 * (atau env TELEGRAM_BOT_TOKEN), lalu isi telegram.allowUsers di ~/.pralite/config.json.
 */
import type { Assistant, Button, Notifier } from "../assistant/assistant.ts";
import { setChannelState } from "../channels.ts";
import { kvGet, kvSet } from "../db.ts";
import { usageSummary } from "../providers/quota.ts";
import { mdToTelegramHtml, splitMarkdown } from "./tg-format.ts";

/** batas aman per potongan markdown (HTML hasil konversi tetap di bawah 4096 karakter teks) */
const MAX = 3500;
const TYPING_REFRESH_MS = 4000;

/**
 * Kirim satu pesan Telegram langsung tanpa polling — dipakai proses `serve` untuk notif
 * lifecycle gateway, yang tidak menjalankan loop `getUpdates` (loop hanya milik asisten).
 *
 * Markdown dirender jadi HTML Telegram (tebal, kode, daftar, tabel) seperti di dashboard. Kalau Telegram
 * menolak HTML-nya (entitas tidak valid), potongan itu dikirim ulang sebagai teks polos — pesan tidak hilang.
 */
export async function sendTelegramMessage(token: string, chatId: string, text: string, buttons?: Button[][], fetcher: typeof fetch = fetch): Promise<void> {
  const parts = splitMarkdown(text, MAX);
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const base = {
      chat_id: chatId,
      disable_web_page_preview: true,
      ...(last && buttons?.length ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } } : {}),
    };
    const post = async (body: object) => {
      const r = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...base, ...body }) });
      const j: any = await r.json().catch(() => ({}));
      return { ok: r.ok && j.ok !== false, status: r.status, description: String(j.description ?? "") };
    };
    const html = mdToTelegramHtml(parts[i]);
    let res = await post({ text: html || "…", parse_mode: "HTML" });
    if (!res.ok && res.status === 400) res = await post({ text: parts[i] || "…" });
    if (!res.ok) throw new Error(`Telegram sendMessage: HTTP ${res.status} ${res.description}`.trim());
  }
}
/** menu "/" di Telegram; didaftarkan saat asisten start (menimpa menu lama bot ini) */
export const BOT_COMMANDS = [
  { command: "today", description: "Agenda & reminder hari ini" },
  { command: "todo", description: "Daftar todo someday" },
  { command: "new", description: "Mulai obrolan baru (reminder & todo tetap)" },
  { command: "usage", description: "Pemakaian, biaya & sisa kuota model, mis. /usage 7" },
  { command: "whatsnew", description: "Yang baru di versi Pralite ini" },
  { command: "help", description: "Cara pakai asisten" },
];

export class Telegram implements Notifier {
  private offset = 0;
  private stopped = false;
  private poll?: AbortController;
  private typing = new Map<string, { pending: number; timer: Timer }>();
  /** dipanggil sekali setelah getMe sukses (token valid & Telegram terjangkau) */
  onOnline?: () => void;

  constructor(
    private a: Assistant,
    private token: string,
    private fetcher: typeof fetch = fetch,
  ) {}

  private async api(method: string, body: unknown, signal?: AbortSignal): Promise<any> {
    const r = await this.fetcher(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(`Telegram ${method}: HTTP ${r.status} ${j.description ?? ""}`.trim());
    return j.result;
  }

  private bot?: string;
  private startupTimers: ReturnType<typeof setTimeout>[] = [];
  /** jeda retry startup (ms) bila getMe / setMyCommands gagal saat boot sebelum NTP sync */
  startupRetryDelaysMs = [5_000, 15_000, 30_000, 60_000];

  /** notifier sebelumnya (konsol) — untuk chat non-Telegram seperti "cli" */
  private fallback?: Notifier;

  start() {
    if (this.a.notifier !== this) this.fallback = this.a.notifier;
    this.a.notifier = this;
    void this.initBotWithRetry(0);
    void this.registerCommandsWithRetry(0);
    void this.loop();
  }

  private scheduleStartup(fn: () => void, ms: number) {
    if (this.stopped) return;
    const t = setTimeout(() => {
      this.startupTimers = this.startupTimers.filter((x) => x !== t);
      if (!this.stopped) fn();
    }, ms);
    (t as any).unref?.();
    this.startupTimers.push(t);
  }

  private async initBotWithRetry(attempt: number) {
    try {
      const me = await this.api("getMe", {});
      if (this.stopped) return;
      this.bot = me?.username ? `@${me.username}` : undefined;
      setChannelState(this.a.h.db, "telegram", { status: "online", bot: this.bot });
      try { this.onOnline?.(); } catch {}
    } catch {
      const delay = this.startupRetryDelaysMs[attempt];
      if (delay !== undefined && !this.stopped) this.scheduleStartup(() => void this.initBotWithRetry(attempt + 1), delay);
    }
  }

  private async registerCommandsWithRetry(attempt: number) {
    try {
      await this.registerCommands();
    } catch (e: any) {
      this.a.h.bus.emit("telegram.error", {}, { error: `setMyCommands: ${e?.message ?? e}` });
      const delay = this.startupRetryDelaysMs[attempt];
      if (delay !== undefined && !this.stopped) this.scheduleStartup(() => void this.registerCommandsWithRetry(attempt + 1), delay);
    }
  }

  /**
   * Pasang menu "/" milik Pralite, dan hapus menu per-scope (chat pribadi / grup) yang mungkin
   * ditinggalkan bot lain dengan token yang sama — menu per-scope menang atas menu default.
   */
  async registerCommands() {
    await this.api("setMyCommands", { commands: BOT_COMMANDS });
    for (const type of ["all_private_chats", "all_group_chats", "all_chat_administrators"]) {
      await this.api("deleteMyCommands", { scope: { type } }).catch(() => {});
    }
  }

  stop() {
    this.stopped = true;
    this.poll?.abort();
    for (const t of this.startupTimers) clearTimeout(t);
    this.startupTimers = [];
    for (const { timer } of this.typing.values()) clearInterval(timer);
    this.typing.clear();
    setChannelState(this.a.h.db, "telegram", { status: "stopped", bot: this.bot });
  }

  private async loop() {
    while (!this.stopped) {
      try {
        this.poll = new AbortController();
        const ups = await this.api("getUpdates", { offset: this.offset, timeout: 30, allowed_updates: ["message", "callback_query"] }, this.poll.signal);
        setChannelState(this.a.h.db, "telegram", { status: "online", bot: this.bot }, 20_000);
        for (const u of ups ?? []) {
          this.offset = u.update_id + 1;
          void this.handle(u).catch((e) => this.a.h.bus.emit("telegram.error", {}, { error: e?.message ?? String(e) }));
        }
      } catch (e: any) {
        if (this.stopped) return;
        this.a.h.bus.emit("telegram.error", {}, { error: e?.message ?? String(e) });
        setChannelState(this.a.h.db, "telegram", { status: "error", bot: this.bot, detail: String(e?.message ?? e).slice(0, 200) });
        if (/HTTP 401|HTTP 404/.test(e?.message ?? "")) return; // token salah: berhenti, jangan spam
        await Bun.sleep(5000);
      }
    }
  }

  /** boleh dilayani? (user di allowlist, dan chat pribadi atau grup yang diizinkan) */
  allowed(userId: string, chat: { id: number | string; type?: string }) {
    const cfg = this.a.cfg.telegram;
    if (!cfg.allowUsers.includes(userId)) return false;
    return chat.type === "private" || cfg.allowChats.includes(String(chat.id));
  }

  async send(chatId: string, text: string, buttons?: Button[][]) {
    // chat non-Telegram (mis. "cli" dari `pralite chat`/outbox) tidak punya ID Telegram → jangan ke API (400 "chat not found",
    // kabar delegasinya dicoba ulang terus); teruskan ke notifier sebelumnya (konsol)
    if (!/^-?\d+$/.test(chatId)) return this.fallback?.send(chatId, text, buttons);
    return sendTelegramMessage(this.token, chatId, text, buttons, this.fetcher);
  }

  /** kirim file lokal sebagai dokumen (multipart, maks 50 MB menurut Bot API) */
  async sendFile(chatId: string, path: string, caption?: string) {
    if (!/^-?\d+$/.test(chatId)) return;
    const f = Bun.file(path);
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append("document", f, path.split("/").pop() || "laporan.md");
    if (caption) form.append("caption", caption.slice(0, 1000));
    const r = await this.fetcher(`https://api.telegram.org/bot${this.token}/sendDocument`, { method: "POST", body: form });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(`Telegram sendDocument: HTTP ${r.status} ${j.description ?? ""}`.trim());
  }

  /** satu update (dipisah supaya bisa dites tanpa jaringan polling) */
  async handle(u: any) {
    if (u.callback_query) return this.onCallback(u.callback_query);
    const m = u.message;
    if (!m?.text || !m.from || m.from.is_bot) return;
    const chatId = String(m.chat.id);
    const userId = String(m.from.id);
    if (!this.allowed(userId, m.chat)) {
      if (m.chat.type === "private") await this.send(chatId, `⛔ Belum diizinkan. Tambahkan ID kamu (${userId}) ke telegram.allowUsers di ~/.pralite/config.json lalu restart asisten.`);
      return;
    }
    this.remember(chatId, m);
    const text = String(m.text).trim();
    const cmd = /^\/(\w+)(?:@\w+)?\s*(.*)$/s.exec(text);
    if (cmd) {
      const reply = await this.command(chatId, cmd[1].toLowerCase(), cmd[2]);
      if (reply !== undefined) return this.send(chatId, reply);
    }
    let typing = this.typing.get(chatId);
    if (typing) {
      typing.pending++;
    } else {
      const refreshTyping = () => {
        void this.api("sendChatAction", { chat_id: chatId, action: "typing" }, AbortSignal.timeout(TYPING_REFRESH_MS - 500)).catch(() => {});
      };
      refreshTyping();
      typing = { pending: 1, timer: setInterval(refreshTyping, TYPING_REFRESH_MS) };
      this.typing.set(chatId, typing);
    }
    try {
      const reply = await this.a.chat(chatId, text, "telegram");
      if (reply) await this.send(chatId, reply); // kosong = sudah dibalas lewat kartu konfirmasi delegasi
    } finally {
      if (--typing.pending === 0 && this.typing.get(chatId) === typing) {
        clearInterval(typing.timer);
        this.typing.delete(chatId);
      }
    }
  }

  /** nama chat untuk dashboard (kv `chat:<id>`), ditulis hanya kalau berubah */
  private remember(chatId: string, m: any) {
    try {
      const f = m.from ?? {};
      const name = m.chat.type === "private" ? [f.first_name, f.last_name].filter(Boolean).join(" ") : m.chat.title;
      const v = JSON.stringify({ name: name || null, username: (m.chat.type === "private" ? f.username : m.chat.username) || null, type: m.chat.type });
      if (kvGet(this.a.h.db, `chat:${chatId}`) !== v) kvSet(this.a.h.db, `chat:${chatId}`, v);
    } catch {}
  }

  private async command(chatId: string, cmd: string, arg: string): Promise<string | undefined> {
    const a = this.a;
    switch (cmd) {
      case "start":
      case "help":
        return [
          "Halo! Gua asisten pribadimu. Ngobrol biasa aja, contoh:",
          "• jam 10 ingetin a, b, c; jam 12 ada meeting",
          "• catat: mau baca One Piece ch.10, nggak tau kapan",
          "• tolong benerin bug login di proyek X",
          "",
          "/today — agenda hari ini · /todo — todo someday · /new — mulai obrolan baru",
          "/usage [hari] — pemakaian, biaya & sisa kuota model (default 1 hari, mis. /usage 7)",
          "/whatsnew — yang baru di versi Pralite ini",
        ].join("\n");
      case "new":
        await a.newSession(chatId);
        return "🧹 Oke, obrolan baru. Reminder & todo tetap tersimpan.";
      case "today": {
        const { lastBoundary, fmtLocal } = await import("../time.ts");
        const start = lastBoundary(Date.now(), a.tz, 0);
        const list = a.items.reminders({ from: start, to: start + 864e5, scope: "private" });
        return list.length ? `📅 Hari ini:\n${list.map((r) => `• ${fmtLocal(r.due_at!, a.tz, false)} ${r.title}`).join("\n")}` : "📅 Tidak ada reminder hari ini.";
      }
      case "usage": {
        const days = Number(/\d+/.exec(arg)?.[0] ?? 1);
        return usageSummary(a.h, days);
      }
      case "whatsnew":
      case "baru": {
        const { whatsNew, whatsNewText } = await import("../whatsnew.ts");
        return whatsNewText(whatsNew({ limit: 1 }).releases);
      }
      case "todo": {
        const list = a.items.todos("open", "private");
        return list.length ? `📋 Todo:\n${list.map((t) => `• ${t.title}${t.progress ? ` (${t.progress})` : ""}`).join("\n")}` : "📋 Todo kosong.";
      }
    }
    return undefined; // perintah lain diteruskan ke asisten
  }

  private async onCallback(q: any) {
    const chat = q.message?.chat;
    const chatId = String(chat?.id ?? q.from.id);
    if (!this.allowed(String(q.from.id), chat ?? { id: q.from.id, type: "private" })) {
      await this.api("answerCallbackQuery", { callback_query_id: q.id, text: "⛔ tidak diizinkan" }).catch(() => {});
      return;
    }
    let text: string;
    try {
      text = await this.a.action(chatId, String(q.data ?? ""));
    } catch (e: any) {
      text = `⚠ ${e?.message ?? e}`;
    }
    await this.api("answerCallbackQuery", { callback_query_id: q.id, text: text.slice(0, 190) }).catch(() => {});
    // hapus tombol supaya tidak ditekan dua kali, lalu kirim hasilnya
    if (q.message) await this.api("editMessageReplyMarkup", { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    await this.send(chatId, text);
  }
}
