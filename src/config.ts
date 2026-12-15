import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import type { WebConfig } from "./web.ts";
import { join, resolve } from "node:path";
import { parseEffort, type Effort } from "./providers/types.ts";

export type ProviderName = "chatgpt" | "opencode-go" | "claude" | "claude-code" | "mock";

export interface Config {
  workspace: string;
  dataDir: string; // <workspace>/.pralite
  globalLookDir: string; // ~/.pralite (tema, layout, mod global user)
  authFile: string; // ~/.pralite/auth.json (global, di luar repo)
  /** folder global: USER.md, profiles/, workspaces.json, assistant/ (default ~/.pralite, env PRALITE_HOME) */
  homeDir: string;
  /** zona waktu user (IANA) untuk waktu tanpa offset, reminder, reset harian */
  timezone: string;
  port: number;
  gateway: {
    /** alamat bind; selain loopback wajib token (dibuat otomatis) */
    host: string;
    /** token dashboard/API (atau env PRALITE_TOKEN) */
    token?: string;
    /** PIN opsional 4–12 digit untuk login dashboard (atau env PRALITE_PIN / `pralite pin set`) */
    pin?: string;
    /** nama host tambahan yang diizinkan tanpa token (anti DNS rebinding) */
    allowedHosts: string[];
  };
  /** bot Discord: token dari env DISCORD_BOT_TOKEN atau `pralite login discord` */
  discord: {
    /** channel untuk notifikasi & perintah (DM ke bot juga diterima) */
    channelId?: string;
    /** ID user Discord yang boleh memberi perintah (wajib; perintah = akses agen) */
    allowUsers: string[];
    /** kirim notifikasi status goal + lifecycle gateway (nyala/mati) ke channel */
    notify: boolean;
  };
  /** bot Telegram (channel asisten): token dari env TELEGRAM_BOT_TOKEN atau `pralite login telegram` */
  telegram: {
    /** ID user Telegram yang boleh memakai asisten (wajib) */
    allowUsers: string[];
    /** chat grup yang diizinkan (default: hanya chat pribadi dengan user di allowUsers) */
    allowChats: string[];
    /** notif lifecycle proses asisten & gateway (`serve`) ke semua allowUsers: nyala, mau berhenti, mati mendadak terdeteksi saat nyala lagi. Default aktif; undefined dianggap aktif supaya config lama tetap jalan */
    notifyLifecycle?: boolean;
  };
  /**
   * WhatsApp (channel asisten, lewat Baileys = WhatsApp Web tidak resmi; pakai nomor sekunder).
   * Aktif di proses `pralite assistant` setelah `pralite login whatsapp --phone <nomor-bot>`.
   */
  whatsapp: {
    /** nomor yang boleh memakai asisten (format internasional tanpa +, mis. 628123456789); ID @lid juga boleh */
    allowNumbers: string[];
    /**
     * grup yang dilayani (ID grup `1203…@g.us`; daftar grup tempat bot berada terlihat di status channel).
     * Siapa pun di grup itu bisa bertanya, tapi bot hanya menjawab kalau di-@mention. Profile default: `grup`.
     */
    allowGroups: string[];
    /** notif lifecycle asisten ke allowNumbers (teks lengkap: nyala, mau berhenti, mati mendadak). Default aktif */
    notifyLifecycle?: boolean;
    /** notif singkat ke allowGroups saat bot nyala / mau berhenti (berguna kalau anggota grup mengandalkan bot). Default mati */
    notifyLifecycleGroups?: boolean;
    /** false = jangan sambungkan WhatsApp walau sudah login */
    enabled: boolean;
  };
  /** asisten pribadi (proses `pralite assistant`) */
  assistant: {
    profile: string;
    /** sesi chat ditutup kalau diam lebih lama dari ini (menit) */
    idleResetMin: number;
    /** jam reset harian (0–23, zona waktu user) */
    dailyResetHour: number;
    /** sesi diringkas kalau pesan lebih dari ini; sisakan keepRecent pesan terakhir */
    maxMessages: number;
    /** delegasi ke profile yang punya shell butuh konfirmasi tombol */
    confirmDelegation: boolean;
    /**
     * Follow-up reminder yang belum direspon: kirim ulang tiap `nagEveryMin` menit, paling banyak `nagMax` kali,
     * sampai user menekan tombol atau membalas apa pun di chat itu. nagMax 0 = mati. Bisa ditimpa per reminder.
     */
    nagEveryMin?: number;
    nagMax?: number;
    /** asisten menjalankan worker workspace tujuan di prosesnya sendiri (lease mencegah dobel) */
    hostWorkers: boolean;
    /** rekap todo "someday": hari (0=Minggu) dan jam, zona waktu user; hari -1 = mati */
    recapDay: number;
    recapHour: number;
  };
  /** harga per 1 juta token (USD), kunci "provider/model" atau "model" */
  pricing: Record<string, { in: number; out: number; cacheRead?: number; cacheWrite?: number }>;
  provider: {
    /** urutan provider; yang pertama yang punya kredensial dipakai, sisanya failover */
    order: ProviderName[];
    chatgpt: { model?: string; effort?: Effort };
    opencodeGo: { model: string; baseUrl: string; effort?: Effort };
    claudeCode: { model: string; cheapModel?: string; effort?: Effort };
    claude: { model: string; effort: Effort; fallbacks: boolean; cheapModel?: string; cacheTtl?: "5m" | "1h" };
    /** model murah per provider untuk ringkasan/klasifikasi (dipakai kalau profile tidak menentukan) */
    opencodeGoCheap?: string;
    chatgptCheap?: string;
  };
  memory: {
    /** full = masukkan seluruh catatan; search = ambil saat dibutuhkan */
    promptMode: "full" | "search";
    /** batas karakter fakta proyek (<workspace>/.pralite/memory/PROJECT.md) */
    memoryChars: number;
    /** batas karakter profil user global (~/.pralite/USER.md) */
    userChars: number;
    /** batas karakter memori per profile (~/.pralite/profiles/<nama>/MEMORY.md) */
    profileChars: number;
    /** ukuran context window model (token) */
    contextTokens: number;
    /** alokasi context window per bagian (fraksi, total = 1) */
    alloc: { system: number; memory: number; brief: number; history: number };
    /** compaction jalan kalau history > compactAt * jatah history */
    compactAt: number;
    /** batas absolut: compaction jalan kalau history > ini (token), apa pun ukuran window */
    compactTokens: number;
    /** output tool lebih tua dari N pesan tool terakhir boleh dipangkas jadi stub */
    stubKeepTools: number;
    /** pangkas per batch: baru jalan kalau output yang bisa dipangkas sudah ≥ ini (token) */
    stubBatchTokens: number;
    /** jumlah pesan terakhir yang selalu disimpan utuh saat compaction */
    keepRecent: number;
  };
  /** llmStallMs: batas macet selama menunggu jawaban model (effort tinggi bisa berpikir lama) */
  watcher: { heartbeatMs: number; stallMs: number; llmStallMs?: number; tickMs: number; leaseMs: number; maxRetriesPerBead: number };
  heartbeat: { everyMin: number };
  goal: {
    maxStepsPerRun: number;
    maxEvaluations: number;
    defaultBudgetTokens: number;
    /**
     * Budget token habis tapi goal masih maju (ada langkah selesai sejak jatah terakhir) → tambah satu jatah lagi
     * (defaultBudgetTokens) dan lanjut, supaya goal sampai beres. Goal yang tidak maju tetap berhenti. Default true.
     * Batas USD (budget_usd) tetap batas keras.
     */
    autoExtendBudget: boolean;
    /** profile default goal baru */
    defaultProfile: string;
    /** profile untuk run evaluasi (coder → reviewer); null = pakai profile goal */
    reviewProfile: string | null;
  };
  tools: {
    shell: boolean;
    shellTimeoutMs: number;
    /** isolasi shell agen: none | bwrap (bubblewrap) | docker */
    sandbox: "none" | "bwrap" | "docker";
    /** image docker untuk sandbox=docker */
    sandboxImage: string;
    /** sandbox bwrap/docker: izinkan jaringan */
    sandboxNetwork: boolean;
    /** tool web_search/web_fetch (lihat src/web.ts); field kosong ikut WEB_DEFAULTS */
    web?: Partial<WebConfig>;
  };
  beadsPrefix: string;
}

export const DEFAULT_PRICING: Config["pricing"] = {
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { in: 2, out: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-fable-5-2": { in: 8, out: 40, cacheRead: 0.2, cacheWrite: 10 },
};

export const DEFAULTS: Omit<Config, "workspace" | "dataDir" | "globalLookDir" | "authFile" | "homeDir"> = {
  port: 18790,
  timezone: "Asia/Jakarta",
  gateway: { host: "127.0.0.1", allowedHosts: [] },
  discord: { allowUsers: [], notify: true },
  telegram: { allowUsers: [], allowChats: [], notifyLifecycle: true },
  whatsapp: { allowNumbers: [], allowGroups: [], enabled: true },
  assistant: { profile: "asisten", idleResetMin: 180, dailyResetHour: 4, maxMessages: 20, confirmDelegation: true, hostWorkers: true, recapDay: 0, recapHour: 19, nagEveryMin: 10, nagMax: 3 },
  pricing: DEFAULT_PRICING,
  provider: {
    order: ["claude-code", "claude"],
    chatgpt: {},
    opencodeGo: { model: "kimi-k3", baseUrl: "https://opencode.ai/inference/go/openai/v1" },
    claudeCode: { model: "sonnet", cheapModel: "haiku" },
    claude: { model: "claude-opus-5-5", effort: "high", fallbacks: true, cheapModel: "claude-haiku-5-5", cacheTtl: "5m" },
  },
  memory: {
    promptMode: "full",
    memoryChars: 4000,
    userChars: 2000,
    profileChars: 3000,
    contextTokens: 128_000,
    alloc: { system: 0.1, memory: 0.05, brief: 0.15, history: 0.7 },
    compactAt: 0.85,
    compactTokens: 40_000,
    stubKeepTools: 6,
    stubBatchTokens: 6_000,
    keepRecent: 8,
  },
  watcher: { heartbeatMs: 5_000, stallMs: 180_000, llmStallMs: 900_000, tickMs: 5_000, leaseMs: 30_000, maxRetriesPerBead: 3 },
  heartbeat: { everyMin: 0 },
  goal: { maxStepsPerRun: 40, maxEvaluations: 3, defaultBudgetTokens: 2_000_000, autoExtendBudget: true, defaultProfile: "coder", reviewProfile: "reviewer" },
  tools: { shell: true, shellTimeoutMs: 120_000, sandbox: "none", sandboxImage: "oven/bun:1", sandboxNetwork: true },
  beadsPrefix: "hx",
};

function deepMerge<T>(base: T, over: any): T {
  if (!over || typeof over !== "object" || Array.isArray(over)) return (over ?? base) as T;
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...(base as any) };
  for (const [k, v] of Object.entries(over)) {
    const b = (base as any)?.[k];
    out[k] = b && typeof b === "object" && !Array.isArray(b) ? deepMerge(b, v) : v;
  }
  return out;
}

const readJson = (f: string) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {});

/** DEFAULTS ← ~/.pralite/config.json (global) ← <workspace>/pralite.config.json ← overrides */
export function loadConfig(workspace = process.cwd(), overrides: Partial<Config> = {}): Config {
  const ws = resolve(workspace);
  const home = overrides.homeDir ?? process.env.PRALITE_HOME ?? join(homedir(), ".pralite");
  const global = readJson(join(home, "config.json"));
  const local = readJson(join(ws, "pralite.config.json"));
  const merged = deepMerge(deepMerge(deepMerge(DEFAULTS, global), local), overrides) as Config;
  merged.workspace = ws;
  // salah ketik effort langsung ketahuan saat start, bukan saat request ke provider
  merged.provider.claude.effort = parseEffort(merged.provider.claude.effort, "provider.claude.effort") ?? "high";
  for (const k of ["chatgpt", "opencodeGo", "claudeCode"] as const) merged.provider[k].effort = parseEffort(merged.provider[k].effort, `provider.${k}.effort`);
  merged.homeDir = home;
  merged.dataDir = overrides.dataDir ?? join(ws, ".pralite");
  merged.globalLookDir = overrides.globalLookDir ?? process.env.PRALITE_LOOK_DIR ?? home;
  merged.authFile = overrides.authFile ?? process.env.PRALITE_AUTH_FILE ?? join(home, "auth.json");
  mkdirSync(merged.dataDir, { recursive: true });
  mkdirSync(home, { recursive: true });
  return merged;
}
