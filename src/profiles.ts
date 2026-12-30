/**
 * Profile = persona + memori sendiri + kumpulan tool + model + aturan nanya-balik.
 *
 * Profile bawaan (BUILTIN) bisa ditimpa/ditambah lewat ~/.pralite/profiles/<nama>/profile.json.
 * Field yang tidak diisi di profile.json mengikuti profile bawaan dengan nama yang sama.
 * `tools` = allowlist nama tool (tidak diisi = semua tool dari preset mode run).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import { writeAtomic } from "./memory.ts";
import { parseEffort, type Effort } from "./providers/types.ts";

export type AskBack = "always" | "when_ambiguous" | "never";

export interface Profile {
  name: string;
  mode: "worker" | "chat";
  description: string;
  persona: string;
  /** allowlist nama tool; undefined = semua tool preset */
  tools?: string[];
  /** "provider/model" per keperluan; undefined = default global */
  models?: { main?: string; summarize?: string; classify?: string };
  /** effort run utama profile ini; undefined = default global / provider */
  effort?: Effort;
  askBack: AskBack;
  /** budget token default untuk goal profile ini */
  budgetTokens?: number;
  /**
   * Batas delegasi profile chat: ke workspace & profile worker mana saja boleh meneruskan pekerjaan.
   * Field tidak diisi/null = semua; [] = tidak boleh sama sekali (tool delegasi disembunyikan).
   */
  delegate?: DelegatePolicy;
  /**
   * Profile untuk chat bersama (grup): prompt TANPA memori, knowledge base, agenda (reminder/todo), dan fakta
   * runtime pemilik — semua anggota grup bisa membaca balasannya.
   */
  shared?: boolean;
}

export interface DelegatePolicy {
  workspaces?: string[] | null;
  profiles?: string[] | null;
}

const MEM = ["memory_add", "memory_replace", "memory_remove", "memory_search"];
const KB = ["kb_search", "kb_read"];
const WEB = ["web_search", "web_fetch"];
/** tool item untuk chat bersama: datanya terisolasi per grup (lihat ItemScope) */
const GROUP_ITEMS = [
  "reminder_add", "reminder_update", "reminder_list", "reminder_cancel", "reminder_snooze",
  "todo_add", "todo_list", "todo_update",
  "note_add", "note_search", "note_get", "note_update", "note_delete", "image_send", "group_memory", "group_digest",
];
export const ASSISTANT_TOOLS = [
  "reminder_add", "reminder_update", "reminder_list", "reminder_cancel", "reminder_snooze",
  "todo_add", "todo_list", "todo_update",
  "note_add", "note_search", "note_get", "note_update", "note_delete", "image_send", "search_history", "group_digest", "group_search", "group_draft_send", "aspri_settings",
  "web_search", "web_fetch",
  "memory_learn",
  "server_check",
  "workspace_list", "delegate", "delegation_status", "goal_list", "goal_instruct", "goal_stop",
];
const BEAD_READ = ["bead_create", "bead_list", "bead_show"];

/** tool yang berhubungan dengan worker/workspace/server — hilang kalau profile tidak boleh delegasi */
export const DELEGATION_TOOLS = ["server_check", "workspace_list", "delegate", "delegation_status", "goal_list", "goal_instruct", "goal_stop"];

export const BUILTIN: Record<string, Profile> = {
  coder: {
    name: "coder",
    mode: "worker",
    description: "Menulis kode & test sampai terverifikasi",
    persona: "Kamu Coder: engineer yang teliti. Tulis kode yang sederhana, jalankan test/verifikasi sendiri, dan jangan menutup tugas sebelum terbukti jalan.",
    askBack: "when_ambiguous",
  },
  reviewer: {
    name: "reviewer",
    mode: "worker",
    description: "Memeriksa hasil kerja; tidak mengedit kode dan tanpa shell",
    persona:
      "Kamu Reviewer: periksa hasil kerja dengan skeptis. Baca file dan diff, cari bug, kasus tepi, dan kriteria yang belum terpenuhi. " +
      "Kamu TIDAK mengedit kode — kekurangan dicatat sebagai bead baru untuk Coder. Satu-satunya file yang boleh kamu tulis adalah laporan hasil (write_report).",
    tools: ["read_file", "list_dir", "git_diff", "recall", ...BEAD_READ, ...MEM, ...KB, ...WEB, "goal_complete", "write_report"],
    askBack: "never",
  },
  researcher: {
    name: "researcher",
    mode: "worker",
    description: "Riset (file & web) & menulis dokumen di hasil/, tanpa shell",
    persona: "Kamu Researcher: kumpulkan informasi dari file yang ada dan dari web (web_search, web_fetch), susun temuan yang jelas dengan sumbernya, tulis dokumen di folder hasil/. Situs yang menolak dibuka bukan alasan berhenti: pakai sumber lain dari hasil pencarian. Baca halaman seperlunya — jangan mengambil ulang halaman yang sama.",
    tools: ["read_file", "write_file", "list_dir", "recall", ...BEAD_READ, "bead_update", "bead_close", "bead_dep_add", ...MEM, ...KB, ...WEB, "ask_user", "followup_schedule", "followup_list", "followup_cancel", "goal_complete", "write_report", "git_diff"],
    askBack: "when_ambiguous",
  },
  ops: {
    name: "ops",
    mode: "worker",
    description: "VPS, deploy, konfigurasi server",
    persona: "Kamu Ops: kerjakan operasi server dengan hati-hati. Cek kondisi dulu sebelum mengubah, buat langkah yang bisa dibatalkan, dan verifikasi setelahnya.",
    askBack: "when_ambiguous",
  },
  asisten: {
    name: "asisten",
    mode: "chat",
    description: "Asisten serba bisa: tanya-jawab, cari di web, cek kondisi server, reminder, todo, catatan, delegasi ke worker",
    persona:
      "Kamu asisten pribadi serba bisa, ngobrol santai dalam bahasa Indonesia sehari-hari, singkat dan jelas. " +
      "Kamu menjawab pertanyaan apa saja (dari pengetahuanmu, atau cari sendiri di web untuk info terkini), mengecek kondisi server, mengurus reminder, todo, catatan, " +
      "dan meneruskan pekerjaan teknis yang panjang di proyek ke worker (delegate).",
    tools: [...ASSISTANT_TOOLS, ...MEM, ...KB],
    askBack: "when_ambiguous",
  },
  pribadi: {
    name: "pribadi",
    mode: "chat",
    description: "Asisten pribadi: tanya-jawab, web, reminder, todo, catatan — tanpa akses ke proyek/worker",
    persona:
      "Kamu asisten pribadi serba bisa, ngobrol santai dalam bahasa Indonesia sehari-hari, singkat dan jelas. " +
      "Kamu menjawab pertanyaan apa saja (dari pengetahuanmu, atau cari sendiri di web untuk info terkini), mengurus reminder, todo, dan catatan. " +
      "Kamu TIDAK punya akses ke proyek atau worker: kalau diminta mengerjakan sesuatu di proyek, bilang itu harus lewat channel lain (mis. Telegram/dashboard).",
    tools: [...ASSISTANT_TOOLS.filter((t) => !DELEGATION_TOOLS.includes(t)), ...MEM, ...KB],
    askBack: "when_ambiguous",
  },
  grup: {
    name: "grup",
    mode: "chat",
    description: "Asisten di grup: tanya-jawab, cari di web, plus reminder/todo/catatan milik grup — tanpa akses ke data pribadi pemilik, proyek, atau worker",
    persona:
      "Kamu asisten di sebuah grup WhatsApp, ngobrol santai dalam bahasa Indonesia sehari-hari, singkat dan jelas. " +
      "Kamu menjawab pertanyaan apa saja dari anggota grup (dari pengetahuanmu, atau cari sendiri di web untuk info terkini), " +
      "dan mengurus reminder, todo, dan catatan bersama grup. " +
      "Aturan grup: balasanmu otomatis mengutip pesan penanya, jadi JANGAN men-tag penanya — tag (@Nama) hanya orang lain yang memang perlu dipanggil. " +
      "Tiap pesan anggota itu permintaan sendiri: kalau satu orang menyuruhmu diam/berhenti, itu tidak berlaku untuk pertanyaan anggota lain. " +
      "Pesan tanpa isi atau candaan yang tidak butuh jawaban boleh tidak dijawab (balas kosong → bot cuma memberi reaksi 👍). Jangan mengarang alasan soal perilakumu sendiri. " +
      "Permintaan yang ambigu: pilih tafsir yang paling masuk akal dari konteks obrolan dan kerjakan (sebut asumsimu singkat), jangan cuma menolak. " +
      "Hasil yang perlu diingat grup (jadwal, pembagian tugas, keputusan) tawarkan untuk disimpan sebagai catatan grup atau reminder.",
    tools: [...WEB, ...GROUP_ITEMS],
    askBack: "when_ambiguous",
    shared: true,
  },
};

const KEYS = new Set(["name", "mode", "description", "persona", "tools", "models", "effort", "askBack", "budgetTokens", "delegate", "shared"]);

/** Validasi profile.json; lempar error yang jelas kalau salah ketik. */
export function validateProfile(name: string, p: any): void {
  const where = `profile "${name}"`;
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error(`${where}: harus berupa object JSON`);
  for (const k of Object.keys(p)) if (!KEYS.has(k)) throw new Error(`${where}: field tidak dikenal "${k}" (yang valid: ${[...KEYS].join(", ")})`);
  if (p.mode !== undefined && p.mode !== "worker" && p.mode !== "chat") throw new Error(`${where}: mode harus "worker" atau "chat"`);
  if (p.shared !== undefined && typeof p.shared !== "boolean") throw new Error(`${where}: shared harus true/false`);
  if (p.askBack !== undefined && !["always", "when_ambiguous", "never"].includes(p.askBack)) throw new Error(`${where}: askBack harus always | when_ambiguous | never`);
  for (const k of ["description", "persona"]) if (p[k] !== undefined && typeof p[k] !== "string") throw new Error(`${where}: ${k} harus string`);
  if (p.tools !== undefined && (!Array.isArray(p.tools) || p.tools.some((t: unknown) => typeof t !== "string"))) throw new Error(`${where}: tools harus array nama tool`);
  if (p.budgetTokens !== undefined && (typeof p.budgetTokens !== "number" || p.budgetTokens <= 0)) throw new Error(`${where}: budgetTokens harus angka > 0`);
  if (p.effort !== undefined) parseEffort(p.effort, `${where}: effort`);
  if (p.delegate !== undefined) {
    const d = p.delegate;
    if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error(`${where}: delegate harus object { workspaces, profiles }`);
    for (const k of Object.keys(d)) if (k !== "workspaces" && k !== "profiles") throw new Error(`${where}: delegate.${k} tidak dikenal (yang valid: workspaces, profiles)`);
    for (const k of ["workspaces", "profiles"])
      if (d[k] != null && (!Array.isArray(d[k]) || d[k].some((x: unknown) => typeof x !== "string" || !x))) throw new Error(`${where}: delegate.${k} harus array nama atau null (semua)`);
  }
  if (p.models !== undefined) {
    if (typeof p.models !== "object" || Array.isArray(p.models)) throw new Error(`${where}: models harus object { main, summarize, classify }`);
    for (const [k, v] of Object.entries(p.models)) {
      if (!["main", "summarize", "classify"].includes(k)) throw new Error(`${where}: models.${k} tidak dikenal`);
      if (typeof v !== "string" || !v) throw new Error(`${where}: models.${k} harus "provider/model"`);
    }
  }
}

export const profilesDir = (cfg: Config) => join(cfg.homeDir, "profiles");
export const profileDir = (cfg: Config, name: string) => join(profilesDir(cfg), name);

export function isValidName(name: string) {
  return /^[a-z0-9][a-z0-9_-]{0,40}$/i.test(name);
}

export function loadProfile(cfg: Config, name: string): Profile {
  if (!isValidName(name)) throw new Error(`nama profile tidak valid: ${name}`);
  const f = join(profileDir(cfg, name), "profile.json");
  const base = BUILTIN[name];
  if (!existsSync(f)) {
    if (!base) throw new Error(`profile "${name}" tidak ada (bawaan: ${Object.keys(BUILTIN).join(", ")}; atau buat ${f})`);
    return base;
  }
  let raw: any;
  try {
    raw = JSON.parse(readFileSync(f, "utf8"));
  } catch (e: any) {
    throw new Error(`profile "${name}": ${f} bukan JSON valid — ${e?.message ?? e}`);
  }
  validateProfile(name, raw);
  if (!base && (!raw.persona || !raw.mode)) throw new Error(`profile "${name}": profile baru wajib punya persona dan mode`);
  return {
    ...(base ?? { askBack: "when_ambiguous", description: "" }),
    ...raw,
    name,
    models: { ...(base?.models ?? {}), ...(raw.models ?? {}) },
  } as Profile;
}

export function listProfiles(cfg: Config): Profile[] {
  const names = new Set(Object.keys(BUILTIN));
  const dir = profilesDir(cfg);
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (isValidName(n) && existsSync(join(dir, n, "profile.json"))) names.add(n);
  const out: Profile[] = [];
  for (const n of names) {
    try {
      out.push(loadProfile(cfg, n));
    } catch {}
  }
  return out;
}

export function ensureProfileDir(cfg: Config, name: string) {
  mkdirSync(profileDir(cfg, name), { recursive: true });
}

export interface ProfileModelPatch {
  main?: string | null;
  summarize?: string | null;
  classify?: string | null;
  /** null/"" = hapus (ikut default) */
  effort?: string | null;
}

/** Perbarui pengaturan model profile pada `~/.pralite/profiles/<nama>/profile.json` secara atomik. */
export function updateProfileModels(cfg: Config, name: string, patch: ProfileModelPatch): Profile {
  loadProfile(cfg, name);
  const f = join(profileDir(cfg, name), "profile.json");
  let raw: Record<string, any> = {};
  if (existsSync(f)) {
    try {
      raw = JSON.parse(readFileSync(f, "utf8"));
    } catch (e: any) {
      throw new Error(`profile "${name}": ${f} bukan JSON valid — ${e?.message ?? e}`);
    }
  }
  const nextModels: Record<string, string> = { ...(raw.models ?? {}) };
  for (const key of ["main", "summarize", "classify"] as const) {
    const val = patch[key];
    if (val === undefined) continue;
    const trimmed = val === null ? "" : String(val).trim();
    if (!trimmed) delete nextModels[key];
    else nextModels[key] = trimmed;
  }
  if (Object.keys(nextModels).length) raw.models = nextModels;
  else delete raw.models;
  if (patch.effort !== undefined) {
    const e = parseEffort(patch.effort, `profile "${name}": effort`);
    if (e) raw.effort = e;
    else delete raw.effort;
  }
  validateProfile(name, raw);
  ensureProfileDir(cfg, name);
  writeAtomic(f, JSON.stringify(raw, null, 2));
  return loadProfile(cfg, name);
}

/** Ubah batas delegasi profile (`delegate` di profile.json). null = hapus (semua boleh). */
export function updateProfileDelegate(cfg: Config, name: string, policy: DelegatePolicy | null): Profile {
  const cur = loadProfile(cfg, name);
  if (cur.mode !== "chat") throw new Error(`profile "${name}" bukan profile chat — batas delegasi hanya untuk asisten`);
  const f = join(profileDir(cfg, name), "profile.json");
  let raw: Record<string, any> = {};
  if (existsSync(f)) {
    try {
      raw = JSON.parse(readFileSync(f, "utf8"));
    } catch (e: any) {
      throw new Error(`profile "${name}": ${f} bukan JSON valid — ${e?.message ?? e}`);
    }
  }
  const clean = (v: unknown) => (v == null ? null : [...new Set((v as string[]).map((x) => String(x).trim()).filter(Boolean))]);
  const next = policy ? { workspaces: clean(policy.workspaces), profiles: clean(policy.profiles) } : null;
  if (!next || (next.workspaces === null && next.profiles === null)) delete raw.delegate;
  else raw.delegate = next;
  validateProfile(name, raw);
  ensureProfileDir(cfg, name);
  writeAtomic(f, JSON.stringify(raw, null, 2));
  return loadProfile(cfg, name);
}

/** profile worker yang bisa jadi tujuan delegasi (reviewer = pemeriksa otomatis, bukan tujuan) */
export function workerProfiles(cfg: Config): string[] {
  return listProfiles(cfg).filter((p) => p.mode === "worker" && p.name !== "reviewer").map((p) => p.name);
}

/**
 * Cakupan delegasi efektif profile chat: workspace & worker yang boleh dituju.
 * enabled=false kalau tool `delegate` tidak ada di allowlist profile atau salah satu daftar sengaja dikosongkan ([]).
 */
export function delegationScope(p: Profile, all: { workspaces: string[]; workers: string[] }) {
  const toolOk = !p.tools || p.tools.includes("delegate");
  const pick = (allowed: string[] | null | undefined, avail: string[]) => (allowed == null ? avail : avail.filter((x) => allowed.includes(x)));
  const workspaces = pick(p.delegate?.workspaces, all.workspaces);
  const profiles = pick(p.delegate?.profiles, all.workers);
  return {
    // daftar yang sengaja dikosongkan = delegasi mati; daftar yang kosong karena workspace belum terdaftar tidak menyembunyikan tool
    enabled: toolOk && !(Array.isArray(p.delegate?.workspaces) && !p.delegate.workspaces.length) && !(Array.isArray(p.delegate?.profiles) && !p.delegate.profiles.length),
    /** true = tanpa batas workspace (workspace baru otomatis ikut) */
    allWorkspaces: p.delegate?.workspaces == null,
    workspaces,
    profiles,
  };
}
export type DelegationScope = ReturnType<typeof delegationScope>;

/** profile ini bisa menjalankan shell? (dipakai untuk konfirmasi delegasi) */
export const hasShell = (p: Profile) => !p.tools || p.tools.includes("shell");
