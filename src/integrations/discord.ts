/**
 * Integrasi Discord (bot, tanpa dependency): Gateway WebSocket v10 + REST.
 *
 * - Notifikasi ke `discord.channelId`: goal selesai / gagal / perlu review / budget habis /
 *   menunggu follow-up (beserta jam follow-up), follow-up jatuh tempo, run macet.
 * - Perintah (di channel itu atau DM ke bot), awali `!` atau mention bot:
 *     !goal <judul> [| kriteria selesai]    !status    !pause <id>    !resume <id>
 *     !fu                                   !fu now <fu_id>           !help
 * - Hanya user di `discord.allowUsers` yang boleh memberi perintah: perintah = akses agen
 *   (yang bisa menjalankan shell di mesin ini).
 *
 * Setup bot: Discord Developer Portal → New Application → Bot → Reset Token, aktifkan
 * "Message Content Intent", undang bot ke server (scope bot, izin Send Messages + Read Message History).
 */
import type { HarnessEvent } from "../events.ts";
import { setChannelState } from "../channels.ts";
import type { Harness } from "../harness.ts";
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
  waiting: "⏳ menunggu follow-up",
};

const when = (ms: number) => `<t:${Math.floor(ms / 1000)}:f> (<t:${Math.floor(ms / 1000)}:R>)`;

export class Discord {
  private ws?: WebSocket;
  private hb?: ReturnType<typeof setInterval>;
  private seq: number | null = null;
  private stopped = false;
  private botId?: string;
  private off?: () => void;

  constructor(
    private h: Harness,
    private token: string,
    private fetcher: typeof fetch = fetch,
  ) {}

  start() {
    this.connect();
    if (this.h.cfg.discord.notify && this.h.cfg.discord.channelId) this.off = this.h.bus.on((e) => void this.notify(e));
  }

  stop() {
    this.stopped = true;
    this.off?.();
    setChannelState(this.h.db, "discord", { status: "stopped" });
    clearInterval(this.hb);
    this.ws?.close(1000);
  }

  // ---------- gateway ----------
  private connect() {
    const ws = new WebSocket(GATEWAY);
    this.ws = ws;
    ws.onmessage = (m) => {
      const p = JSON.parse(String(m.data));
      if (p.s != null) this.seq = p.s;
      if (p.op === 10) {
        const every = p.d.heartbeat_interval as number;
        clearInterval(this.hb);
        setTimeout(() => this.beat(), every * Math.random());
        this.hb = setInterval(() => this.beat(), every);
        ws.send(JSON.stringify({ op: 2, d: { token: this.token, intents: INTENTS, properties: { os: process.platform, browser: "pralite", device: "pralite" } } }));
      } else if (p.op === 1) this.beat();
      else if (p.op === 7 || p.op === 9) ws.close(4000);
      else if (p.op === 0 && p.t === "READY") {
        this.botId = p.d.user.id;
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
      setTimeout(() => this.connect(), 5_000);
    };
    ws.onerror = () => {};
  }

  private beat() {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ op: 1, d: this.seq }));
      if (this.botId) setChannelState(this.h.db, "discord", { status: "online" }, 30_000);
    }
  }

  // ---------- REST ----------
  async send(channelId: string, content: string, replyTo?: string) {
    for (let i = 0; i < content.length || i === 0; i += 1900) {
      const r = await this.fetcher(`${API}/channels/${channelId}/messages`, {
        method: "POST",
        headers: { authorization: `Bot ${this.token}`, "content-type": "application/json", "user-agent": `DiscordBot (https://github.com/Nayerim-AI/pralite, ${VERSION})` },
        body: JSON.stringify({
          content: content.slice(i, i + 1900),
          allowed_mentions: { parse: [] },
          ...(replyTo && i === 0 ? { message_reference: { message_id: replyTo, fail_if_not_exists: false } } : {}),
        }),
      });
      if (!r.ok) this.h.bus.emit("discord.error", {}, { error: `HTTP ${r.status}: ${(await r.text()).slice(0, 200)}` });
    }
  }

  private async onMessage(d: any) {
    if (d.author?.bot) return;
    const dm = !d.guild_id;
    const ch = this.h.cfg.discord.channelId;
    if (!dm && ch && d.channel_id !== ch) return;
    let text: string = d.content ?? "";
    const mention = this.botId && new RegExp(`^<@!?${this.botId}>\\s*`);
    if (mention && mention.test(text)) text = text.replace(mention, "!");
    if (!text.startsWith("!")) return;
    const reply = await this.handle(text.slice(1).trim(), d.author.id).catch((e) => `⚠ ${e?.message ?? e}`);
    if (reply) await this.send(d.channel_id, reply, d.id);
  }

  /** Jalankan satu perintah (tanpa awalan `!`). Dipisah supaya bisa dites. */
  async handle(cmdline: string, userId: string): Promise<string | undefined> {
    const h = this.h;
    if (!h.cfg.discord.allowUsers.includes(userId))
      return `⛔ Belum diizinkan. Tambahkan ID Anda (\`${userId}\`) ke \`discord.allowUsers\` di pralite.config.json lalu restart.`;
    const [cmd = "help", ...args] = cmdline.split(/\s+/);
    const rest = cmdline.slice(cmd.length).trim();

    switch (cmd.toLowerCase()) {
      case "goal": {
        if (!rest) return "Pakai: `!goal [@profile] <judul> | <kriteria selesai>`";
        const pm = /^@([\w-]+)\s+/.exec(rest);
        const [title, criteria] = rest.slice(pm ? pm[0].length : 0).split("|").map((s) => s.trim());
        const g = h.goals.create({ title, criteria: criteria || undefined, profile: pm?.[1] });
        void h.goals.start(g.id);
        return `🚀 Goal \`${g.id}\` (${g.profile}) dibuat dan mulai dikerjakan: **${title}**`;
      }
      case "status": {
        const goals = h.goals.list().slice(0, 10);
        if (!goals.length) return "Belum ada goal.";
        return goals
          .map((g) => {
            const p = h.beads.progress(g.epic_id);
            const fu = g.status === "waiting" ? h.followups.pending(g.id)[0] : undefined;
            return `\`${g.id}\` **${g.title.slice(0, 60)}** — ${STATUS_TEXT[g.status] ?? g.status} · ${p.closed}/${p.total} bead${p.blocked ? ` (${p.blocked} blocked)` : ""} · ${g.used_tokens.toLocaleString("id-ID")} token${fu ? `\n   ↳ follow-up \`${fu.id}\` ${when(fu.due_at)}` : ""}`;
          })
          .join("\n");
      }
      case "pause":
        if (!h.goals.get(args[0] ?? "")) return "goal tidak ditemukan";
        h.goals.pause(args[0]);
        return `⏸ \`${args[0]}\` dijeda`;
      case "resume":
        if (!h.goals.get(args[0] ?? "")) return "goal tidak ditemukan";
        void h.goals.resume(args[0]);
        return `▶ \`${args[0]}\` dilanjutkan`;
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
        const [id, ...t] = args;
        if (!id || !t.length) return "Pakai: `!i <goal_id> <instruksi>`";
        const r = h.goals.instruct(id, t.join(" "));
        return r.mode === "inject" ? "📨 instruksi dikirim ke run yang sedang jalan" : `📨 instruksi jadi bead \`${r.bead}\`, goal dilanjutkan`;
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
          "`!goal [@profile] <judul> | <kriteria>` — buat & jalankan goal (profile: coder, researcher, ops, …)",
          "`!status` — status semua goal",
          "`!pause <id>` / `!resume <id>`",
          "`!fu` — follow-up pending · `!fu now <fu_id>` — jalankan sekarang",
          "`!i <goal_id> <instruksi>` — beri arahan ke goal",
          "`!model` — daftar · `!model <provider/model>` · `!model goal <id> <provider/model|default>`",
        ].join("\n");
    }
  }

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
        msg += fu ? `\nDilanjutkan ${when(fu.due_at)} · \`!fu now ${fu.id}\` untuk sekarang` : "\nTidak ada bead yang bisa dikerjakan (cek kanban: ada yang blocked?)";
      }
      return msg;
    }
    if (e.type === "followup.fired") return `⏰ Follow-up jatuh tempo${name ? ` — ${name}` : ""}: ${String(d.note ?? "").slice(0, 300)}`;
    if (e.type === "run.stall_detected") return `🐌 Run \`${e.run_id}\` macet, dilanjutkan ulang otomatis${name ? ` — ${name}` : ""}`;
  }

  private async notify(e: HarnessEvent) {
    const ch = this.h.cfg.discord.channelId;
    const msg = ch && this.format(e);
    if (msg) await this.send(ch, msg).catch(() => {});
  }
}
