/**
 * Tool mode chat (profile asisten). Konteks: ctx.assistant (instance Assistant) + ctx.chatId.
 * Waktu dari LLM wajib ISO dengan offset (atau relatif "15m") — ISO tanpa offset ditolak supaya
 * tidak ada tebakan zona waktu.
 */
import { memoryToolsFor, type Tool, type ToolCtx } from "../agent/tools.ts";
import { parseWhen } from "../followups.ts";
import { hasOffset, lastBoundary } from "../time.ts";
import type { Assistant } from "./assistant.ts";
import type { Item } from "./items.ts";
import { listWorkspaces } from "./workspaces.ts";

type Ctx = ToolCtx & { assistant: Assistant; chatId?: string; userText?: string; preferencePrompt?: boolean };

const obj = (props: Record<string, any>, required: string[] = []) => ({ type: "object", properties: props, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });

const RELATIVE = /^\s*\d+(?:\.\d+)?\s*(s|m|min|h|d)?\s*$/i;

/** waktu dari LLM → epoch ms; ISO tanpa offset ditolak */
export function parseUserTime(when: string, tz: string, at = Date.now()): number {
  if (!RELATIVE.test(when) && !hasOffset(when))
    throw new Error(`waktu "${when}" tidak punya offset zona waktu. Kirim ISO lengkap, mis. 2026-12-09T10:00:00+07:00, atau relatif (15m, 2h).`);
  const t = parseWhen(when, tz);
  if (t < at - 60_000) throw new Error(`waktu ${new Date(t).toISOString()} sudah lewat — cek lagi tanggalnya`);
  return t;
}

const view = (a: Assistant, it: Item) => ({
  id: it.id,
  title: it.title,
  ...(it.due_at ? { when_local: a.fmt(it.due_at) } : {}),
  ...(it.repeat ? { repeat: it.repeat } : {}),
  ...(it.progress ? { progress: it.progress } : {}),
  ...(it.body ? { body: it.body.slice(0, 300) } : {}),
  status: it.status,
});

const reminderTools: Tool[] = [
  {
    def: {
      name: "reminder_add",
      description:
        "Pasang reminder. when = ISO 8601 DENGAN offset (mis. 2026-12-09T10:00:00+07:00) atau relatif ('15m', '2h'). " +
        "repeat opsional: daily | weekdays | weekly:mon,thu | monthly:15. Beberapa hal di jam yang sama boleh satu reminder (title berisi daftar).",
      parameters: obj({ when: str("kapan"), title: str("isi pengingat"), repeat: str("aturan ulang (opsional)"), body: str("detail (opsional)") }, ["when", "title"]),
    },
    sideEffect: true,
    run(a, ctx: Ctx) {
      const as = ctx.assistant;
      const r = as.items.addReminder({ title: a.title, body: a.body, dueAt: parseUserTime(a.when, as.tz), tz: as.tz, repeat: a.repeat || null, chatId: ctx.chatId });
      return JSON.stringify(view(as, r));
    },
  },
  {
    def: {
      name: "reminder_list",
      description: "Daftar reminder yang akan datang. range: today | tomorrow | week | all (default week).",
      parameters: obj({ range: { type: "string", enum: ["today", "tomorrow", "week", "all"] } }),
    },
    run(a, ctx: Ctx) {
      const as = ctx.assistant;
      const t = Date.now();
      const start = startOfDay(as, t);
      const [from, to] =
        a.range === "today" ? [start, start + 864e5]
        : a.range === "tomorrow" ? [start + 864e5, start + 2 * 864e5]
        : a.range === "all" ? [0, 8.64e15]
        : [start, start + 7 * 864e5];
      const list = as.items.reminders({ from, to });
      return JSON.stringify(list.map((r) => view(as, r)));
    },
  },
  {
    def: { name: "reminder_cancel", description: "Batalkan reminder (termasuk yang berulang).", parameters: obj({ id: str("id reminder") }, ["id"]) },
    sideEffect: true,
    run(a, ctx: Ctx) {
      const it = ctx.assistant.items.must(a.id, "reminder");
      ctx.assistant.items.update(it.id, { status: "cancelled" });
      return `dibatalkan: ${it.title}`;
    },
  },
  {
    def: { name: "reminder_snooze", description: "Tunda reminder N menit dari sekarang.", parameters: obj({ id: str("id reminder"), minutes: num("menit") }, ["id", "minutes"]) },
    sideEffect: true,
    run(a, ctx: Ctx) {
      const it = ctx.assistant.items.snooze(a.id, a.minutes);
      return JSON.stringify(view(ctx.assistant, it));
    },
  },
];

/** tengah malam lokal hari ini */
const startOfDay = (as: Assistant, t: number) => lastBoundary(t, as.tz, 0);

const todoTools: Tool[] = [
  {
    def: {
      name: "todo_add",
      description: "Catat todo tanpa waktu (\"someday\"), mis. 'baca One Piece ch.10'. Direkap mingguan dan ditawarkan saat user senggang.",
      parameters: obj({ title: str("todo"), body: str("detail (opsional)"), tags: str("tag dipisah koma (opsional)") }, ["title"]),
    },
    sideEffect: true,
    run: (a, ctx: Ctx) => JSON.stringify(view(ctx.assistant, ctx.assistant.items.addTodo({ title: a.title, body: a.body, tags: a.tags, chatId: ctx.chatId }))),
  },
  {
    def: { name: "todo_list", description: "Daftar todo yang belum selesai (status=all untuk semua).", parameters: obj({ status: { type: "string", enum: ["open", "all"] } }) },
    run: (a, ctx: Ctx) => JSON.stringify(ctx.assistant.items.todos(a.status ?? "open").map((t) => view(ctx.assistant, t))),
  },
  {
    def: {
      name: "todo_update",
      description: "Update todo: progress (mis. 'udah sampai ch.12'), status done/cancelled.",
      parameters: obj({ id: str("id todo"), progress: str("progres terbaru"), status: { type: "string", enum: ["pending", "done", "cancelled"] } }, ["id"]),
    },
    sideEffect: true,
    run(a, ctx: Ctx) {
      ctx.assistant.items.must(a.id, "todo");
      return JSON.stringify(view(ctx.assistant, ctx.assistant.items.update(a.id, { progress: a.progress, status: a.status })));
    },
  },
  {
    def: { name: "note_add", description: "Simpan catatan/info untuk dicari nanti.", parameters: obj({ title: str("judul/isi singkat"), body: str("isi lengkap (opsional)"), tags: str("tag (opsional)") }, ["title"]) },
    sideEffect: true,
    run: (a, ctx: Ctx) => JSON.stringify(view(ctx.assistant, ctx.assistant.items.addNote({ title: a.title, body: a.body, tags: a.tags, chatId: ctx.chatId }))),
  },
  {
    def: { name: "note_search", description: "Cari catatan & todo berdasarkan kata kunci.", parameters: obj({ query: str("kata kunci") }, ["query"]) },
    run: (a, ctx: Ctx) => JSON.stringify(ctx.assistant.items.searchNotes(a.query).map((n) => view(ctx.assistant, n))),
  },
  {
    def: { name: "search_history", description: "Cari obrolan lama (\"minggu lalu gua bilang apa soal X?\").", parameters: obj({ query: str("kata kunci") }, ["query"]) },
    run(a, ctx: Ctx) {
      const rows = ctx.assistant.searchHistory(a.query);
      if (!rows.length) return "tidak ditemukan";
      return JSON.stringify(rows.map((r) => ({ when: ctx.assistant.fmt(Number(r.at)), role: r.role, text: String(r.content).slice(0, 500) })));
    },
  },
];

const delegateTools: Tool[] = [
  {
    def: { name: "workspace_list", description: "Daftar workspace/proyek yang bisa diberi pekerjaan.", parameters: obj({}) },
    run: (_a, ctx: Ctx) => JSON.stringify(listWorkspaces(ctx.cfg)),
  },
  {
    def: {
      name: "delegate",
      description:
        "Teruskan pekerjaan teknis ke worker di sebuah workspace. profile: coder (kode, default) | researcher (riset/dokumen, tanpa shell) | ops (server). " +
        "Hasil kerja diperiksa reviewer otomatis. Profile dengan shell butuh konfirmasi tombol dari user.",
      parameters: obj(
        {
          workspace: str("nama workspace (lihat workspace_list)"),
          title: str("judul pekerjaan, jelas & spesifik"),
          criteria: str("kriteria selesai yang bisa diverifikasi"),
          profile: { type: "string", enum: ["coder", "researcher", "ops"] },
          check_cmd: str("perintah cek otomatis, mis. 'bun test' (opsional)"),
        },
        ["workspace", "title"],
      ),
    },
    sideEffect: true,
    async run(a, ctx: Ctx) {
      const r = await ctx.assistant.delegate(ctx.chatId, a);
      return JSON.stringify(
        r.status === "pending_confirm"
          ? { ...r, note: "MENUNGGU KONFIRMASI user lewat tombol yang sudah dikirim. Belum berjalan." }
          : { ...r, note: "goal dibuat dan mulai dikerjakan; user akan dikabari otomatis." },
      );
    },
  },
  {
    def: { name: "delegation_status", description: "Status pekerjaan yang didelegasikan (terbaru dulu, atau satu id).", parameters: obj({ id: str("id delegasi (opsional)") }) },
    run(a, ctx: Ctx) {
      const as = ctx.assistant;
      const list = a.id ? [as.delegation(a.id)].filter(Boolean) : as.delegations(8);
      return JSON.stringify(
        list.map((d) => {
          const s = as.delegationStatus(d!);
          return { id: s.id, title: s.title, workspace: s.workspace, profile: s.profile, delegation: s.status, goal: s.goal ? { id: s.goal.id, status: s.goal.status, result: s.goal.result?.slice(0, 300), error: s.goal.last_error?.slice(0, 200) } : null };
        }),
      );
    },
  },
];
const memoryLearnTool: Tool = {
  def: {
    name: "memory_learn",
    description:
      "Simpan hanya preferensi berkelanjutan atau koreksi eksplisit dari pesan user saat ini. Sertakan kutipan literal sebagai evidence, key stabil, dan value singkat. Pakai key yang sama untuk memperbarui preferensi lama; jangan simpan permintaan sesaat atau kesimpulanmu sendiri.",
    parameters: obj({
      kind: { type: "string", enum: ["preference", "correction"] },
      key: str("key stabil, mis. response_style atau reminder_lead"),
      value: str("nilai preferensi/koreksi yang sudah dinormalisasi"),
      evidence: str("kutipan literal dari pesan user saat ini"),
    }, ["kind", "key", "value", "evidence"]),
  },
  run(a, ctx: Ctx) {
    if (!ctx.userText) throw new Error("Pesan user saat ini tidak tersedia.");
    return JSON.stringify(ctx.memory.learnUserSignal(
      a.kind, a.key, a.value, a.evidence, ctx.userText, ctx.preferencePrompt === true,
    ));
  },
};


export function assistantTools(): Tool[] {
  const allMemory = memoryToolsFor(["user", "profile"]);
  const search = allMemory.filter((tool) => tool.def.name === "memory_search");
  const profileMemory = memoryToolsFor(["profile"]).filter((tool) => tool.def.name !== "memory_search");
  return [...reminderTools, ...todoTools, ...search, ...profileMemory, memoryLearnTool, ...delegateTools];
}
