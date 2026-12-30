import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import type { WebConfig } from "./web.ts";
import { join, resolve } from "node:path";
import { parseEffort, type Effort } from "./providers/types.ts";

export type ProviderName = "chatgpt" | "opencode-go" | "ollama" | "claude" | "claude-code" | "mock";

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
    /** PIN opsional 6–12 digit (PIN lama 4–5 digit tetap diterima) untuk login dashboard (atau env PRALITE_PIN / `pralite pin set`) */
    pin?: string;
    /** nama host tambahan yang diizinkan tanpa token (anti DNS rebinding) */
    allowedHosts: string[];
    /** percaya header CF-Connecting-IP / X-Real-IP jika koneksi berasal dari loopback (Cloudflare Tunnel / Nginx lokal) */
    trustProxy?: boolean;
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
    /**
     * grup mode observe: bot diam total (mention diabaikan), hanya mencatat obrolan untuk rangkuman lewat chat pribadi.
     * Menimpa allowGroups. ID grup `1203…@g.us` atau angkanya saja.
     */
    observeGroups?: string[];
    /**
     * grup yang ada nomor allowNumbers di dalamnya otomatis dilayani dalam mode observe, tanpa didaftarkan. Default aktif.
     * Grup tanpa pemilik tetap ditolak.
     */
    autoGroups?: boolean;
    /** catatan obrolan grup disimpan berapa hari (default 7) */
    groupLogDays?: number;
    /** batas rangkuman grup per hari untuk anggota grup yang nomornya tidak di allowNumbers (default 5; 0 = matikan) */
    groupDigestPerDay?: number;
    /** rangkuman otomatis (opt-in anggota): kirim kalau ada ≥ sekian pesan baru dari orang lain sejak dia terakhir nyimak (default 15) */
    groupAutoMin?: number;
    /** rangkuman otomatis baru dikirim setelah obrolan reda sekian menit (default 45) */
    groupQuietMin?: number;
    /** maks rangkuman otomatis per orang per hari (default 2; 0 = matikan fitur otomatis & alert) */
    groupAutoPerDay?: number;
    /** jam tenang [mulai, selesai] (jam lokal) — tidak ada kiriman otomatis (default [22, 7]) */
    groupQuietHours?: [number, number];
    /** rangkuman harian per grup disimpan sekian hari (default 90; 0 = tidak membuat rangkuman harian) */
    groupSummaryDays?: number;
    /** gambar di grup dideskripsikan model (supaya ikut terangkum); maks per grup per hari (default 30; 0 = matikan) */
    groupImagesPerDay?: number;
    /** voice note di grup ditranskrip via STT (opsional, hanya jalan kalau `whatsapp.stt` / key STT diisi); maks per grup per hari (default 20; 0 = matikan) */
    groupVoicePerDay?: number;
    /** alias panggilan pemilik di grup (mis. ["Sir", "Youhan", "Bos"]) untuk deteksi fast-track aspri */
    ownerAliases?: string[];
    /** daftar ID `@lid` pemilik secara eksplisit (selain auto-resolve dari metadata grup & kontak) */
    ownerLids?: string[];
    /** channel utama laporan aspri (briefing harian, fast-alert, kartu 1-klik): "whatsapp" | "telegram" | "default" */
    aspriChannel?: "whatsapp" | "telegram" | "default";
    /** aktifkan mode Aspri proaktif (2-Tier Heuristic + Structured Triage + kartu janji/tugas) */
    triageEnabled?: boolean;
    /** mode fast-alert DM: "off" (hanya rekap/briefing) | "escalate_only" (urgent/approval atau belum dibalas) | "all" */
    fastAlertMode?: "off" | "escalate_only" | "all";
    /** debounce sliding window Tier 1 sebelum panggil Tier 2 (detik, default 90) */
    triageDebounceSec?: number;
    /** batas tunggu maksimum sejak sinyal pertama di grup ramai sebelum paksa Tier 2 (detik, default 300) */
    triageMaxWaitSec?: number;
    /** jam lokal pengiriman Executive Briefing harian lintas grup (mis. [8, "13:30", 18]); [] = mati */
    briefingHours?: Array<number | string>;
    /** konfigurasi STT OpenAI-compatible untuk voice note (opsional; kosong = no-op) */
    stt?: { enabled?: boolean; baseUrl?: string; model?: string; language?: string; maxSeconds?: number; apiKey?: string };
    /** catat juga grup yang belum dilayani (bot diam, tanpa deskripsi gambar/ringkasan harian) → riwayat sudah ada saat grup dinyalakan; pengaturan dashboard "mati" = tidak dicatat */
    logAllGroups?: boolean;
    /** batas pertanyaan ke bot per grup aktif per hari (pemilik tidak dihitung); 0 = tanpa batas */
    groupActivePerDay?: number;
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
    /** alamat & key ada di auth.json. model kosong = yang dipilih saat login; contextTokens = konteks di server sendiri (makin besar makin boros RAM/VRAM) */
    ollama: { model: string; contextTokens: number; effort?: Effort };
    claudeCode: { model: string; cheapModel?: string; effort?: Effort };
    claude: { model: string; effort: Effort; fallbacks: boolean; cheapModel?: string; cacheTtl?: "5m" | "1h" };
    /** model murah per provider untuk ringkasan/klasifikasi (dipakai kalau profile tidak menentukan) */
    opencodeGoCheap?: string;
    ollamaCheap?: string;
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
    /** … asal output yang lebih baru darinya sudah ≥ ini (token): banyak output kecil tidak cepat hilang dari ingatan agen */
    stubKeepTokens: number;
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
    /** paling banyak berapa kali budget token boleh diperpanjang otomatis per goal (0 = tidak pernah) */
    maxBudgetExtensions: number;
    /** goal yang boleh berjalan bersamaan per proses (board kecil gampang kehabisan RAM); 0 = tanpa batas */
    maxConcurrent: number;
    /** batas token LLM per hari (zona waktu user) untuk semua goal di workspace ini; goal menunggu sampai besok. Kosong = tanpa batas */
    dailyTokenLimit?: number;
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
  /** pembersihan data lama (harian): pesan run yang selesai > days hari dihapus, DB di-VACUUM kalau banyak ruang kosong */
  retention: { days: number };
  /** peringatan saat memuat config (kunci tak dikenal, tipe salah, kunci keamanan di config workspace) */
  warnings?: string[];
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
  whatsapp: { allowNumbers: [], allowGroups: [], observeGroups: [], autoGroups: true, groupLogDays: 30, groupDigestPerDay: 20, groupAutoMin: 15, groupQuietMin: 45, groupAutoPerDay: 2, groupQuietHours: [22, 7], groupSummaryDays: 180, groupImagesPerDay: 30, groupVoicePerDay: 20, ownerAliases: [], ownerLids: [], aspriChannel: "whatsapp", triageEnabled: false, fastAlertMode: "escalate_only", triageDebounceSec: 90, triageMaxWaitSec: 300, briefingHours: [], logAllGroups: true, groupActivePerDay: 150, enabled: true },
  assistant: { profile: "asisten", idleResetMin: 180, dailyResetHour: 4, maxMessages: 40, confirmDelegation: true, hostWorkers: true, recapDay: 0, recapHour: 19, nagEveryMin: 10, nagMax: 3 },
  pricing: DEFAULT_PRICING,
  provider: {
    order: ["claude-code", "claude"],
    chatgpt: {},
    opencodeGo: { model: "kimi-k3", baseUrl: "https://opencode.ai/inference/go/openai/v1" },
    ollama: { model: "", contextTokens: 32_768 },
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
    compactTokens: 64_000,
    stubKeepTools: 6,
    stubKeepTokens: 24_000,
    stubBatchTokens: 12_000,
    keepRecent: 8,
  },
  watcher: { heartbeatMs: 5_000, stallMs: 180_000, llmStallMs: 900_000, tickMs: 5_000, leaseMs: 30_000, maxRetriesPerBead: 3 },
  heartbeat: { everyMin: 0 },
  goal: { maxStepsPerRun: 40, maxEvaluations: 3, defaultBudgetTokens: 2_000_000, autoExtendBudget: true, defaultProfile: "coder", reviewProfile: "reviewer", maxBudgetExtensions: 3, maxConcurrent: 3 },
  tools: { shell: true, shellTimeoutMs: 120_000, sandbox: "none", sandboxImage: "oven/bun:1", sandboxNetwork: true },
  beadsPrefix: "hx",
  retention: { days: 30 },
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

function readJson(f: string): any {
  if (!existsSync(f)) return {};
  try {
    const v = JSON.parse(readFileSync(f, "utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("isi harus objek JSON {…}");
    return v;
  } catch (e: any) {
    throw new Error(`config tidak valid (${f}): ${e?.message ?? e}`);
  }
}

/**
 * Kunci yang TIDAK boleh diatur dari <workspace>/pralite.config.json: file itu ada di folder kerja agen (bisa ditulis
 * agen / ikut repo kloningan), jadi tidak boleh melonggarkan keamanan, mengganti kanal/kredensial, atau mengalihkan
 * request model ke server lain. Atur di ~/.pralite/config.json.
 */
const WORKSPACE_PROTECTED = [
  "gateway", "discord", "telegram", "whatsapp", "assistant", "pricing", "homeDir", "dataDir", "authFile", "globalLookDir",
  "tools.sandbox", "tools.sandboxImage", "tools.sandboxNetwork", "tools.web.allowPrivate", "tools.web.searxngUrl", "tools.web.braveKey",
  "provider.opencodeGo.baseUrl",
];

function stripProtected(local: any, warnings: string[], file: string) {
  for (const path of WORKSPACE_PROTECTED) {
    const keys = path.split(".");
    let o = local;
    for (const k of keys.slice(0, -1)) o = o && typeof o === "object" ? o[k] : undefined;
    const last = keys[keys.length - 1];
    if (o && typeof o === "object" && last in o) {
      delete o[last];
      warnings.push(`${file}: "${path}" diabaikan — kunci keamanan hanya boleh di ~/.pralite/config.json`);
    }
  }
  // config workspace boleh mematikan shell, tapi tidak menyalakannya kalau global mematikan
  if (local?.tools?.shell === true) delete local.tools.shell;
  return local;
}

/** kunci opsional yang tidak ada di DEFAULTS (subtree bebas ditandai "*") */
const OPTIONAL: Record<string, "*" | true> = {
  "gateway.token": true, "gateway.pin": true, "discord.channelId": true, "whatsapp.notifyLifecycle": true, "whatsapp.notifyLifecycleGroups": true, "whatsapp.stt": "*", "assistant.nagEveryMin": true, "assistant.nagMax": true,
  "provider.chatgpt": "*", "provider.opencodeGo.effort": true, "provider.ollama.effort": true, "provider.ollamaCheap": true, "provider.claudeCode.effort": true, "provider.opencodeGoCheap": true,
  "provider.chatgptCheap": true, "watcher.llmStallMs": true, "tools.web": "*", "pricing": "*", "goal.dailyTokenLimit": true,
  "goal.budgetUsd": true, "workspace": true, "dataDir": true, "authFile": true, "homeDir": true, "globalLookDir": true,
};
const PROVIDERS = ["chatgpt", "opencode-go", "ollama", "claude", "claude-code", "mock"];

/**
 * Cek config pengguna terhadap DEFAULTS: salah ketik kunci, tipe salah (angka berupa teks dikonversi), nama provider
 * tidak dikenal. Nilai yang tidak bisa dipakai dibuang (kembali ke default) + peringatan — proses tetap jalan.
 */
export function validateConfig(user: any, file: string, warnings: string[], base: any = DEFAULTS, prefix = ""): any {
  if (!user || typeof user !== "object" || Array.isArray(user)) return user;
  for (const [k, v] of Object.entries(user)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (OPTIONAL[path] === "*") continue;
    const def = base && typeof base === "object" ? (base as any)[k] : undefined;
    if (def === undefined) {
      if (!OPTIONAL[path]) warnings.push(`${file}: kunci tidak dikenal "${path}" (salah ketik?) — diabaikan`);
      continue;
    }
    if (def === null || v === null) continue;
    if (typeof def === "number") {
      if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) {
        user[k] = Number(v);
        warnings.push(`${file}: "${path}" seharusnya angka, bukan teks — dipakai sebagai ${Number(v)}`);
      } else if (typeof v !== "number" || !Number.isFinite(v)) {
        delete user[k];
        warnings.push(`${file}: "${path}" harus angka (dapat ${JSON.stringify(v)}) — pakai default ${def}`);
      }
    } else if (typeof def === "boolean") {
      if (v === "true" || v === "false") user[k] = v === "true";
      else if (typeof v !== "boolean") {
        delete user[k];
        warnings.push(`${file}: "${path}" harus true/false (dapat ${JSON.stringify(v)}) — pakai default ${def}`);
      }
    } else if (typeof def === "string") {
      if (typeof v !== "string") {
        delete user[k];
        warnings.push(`${file}: "${path}" harus teks (dapat ${JSON.stringify(v)}) — pakai default "${def}"`);
      }
    } else if (Array.isArray(def)) {
      if (!Array.isArray(v)) {
        delete user[k];
        warnings.push(`${file}: "${path}" harus daftar [...] — pakai default`);
      } else if (path === "provider.order") {
        const bad = v.filter((x) => !PROVIDERS.includes(String(x)));
        if (bad.length) {
          user[k] = v.filter((x) => PROVIDERS.includes(String(x)));
          warnings.push(`${file}: provider tidak dikenal di provider.order: ${bad.join(", ")} (pilihan: ${PROVIDERS.join(", ")})`);
        }
      }
    } else if (typeof def === "object") {
      if (typeof v !== "object" || Array.isArray(v)) {
        delete user[k];
        warnings.push(`${file}: "${path}" harus objek {…} — pakai default`);
      } else validateConfig(v, file, warnings, def, path);
    }
  }
  return user;
}

/** DEFAULTS ← ~/.pralite/config.json (global) ← <workspace>/pralite.config.json ← overrides */
export function loadConfig(workspace = process.cwd(), overrides: Partial<Config> = {}, opts: { ignoreFiles?: boolean } = {}): Config {
  const ws = resolve(workspace);
  const home = overrides.homeDir ?? process.env.PRALITE_HOME ?? join(homedir(), ".pralite");
  const warnings: string[] = [];
  const globalFile = join(home, "config.json");
  const localFile = join(ws, "pralite.config.json");
  const global = opts.ignoreFiles ? {} : validateConfig(readJson(globalFile), globalFile, warnings);
  const local = opts.ignoreFiles ? {} : validateConfig(stripProtected(readJson(localFile), warnings, localFile), localFile, warnings);
  const merged = deepMerge(deepMerge(deepMerge(DEFAULTS, global), local), overrides) as Config;
  merged.warnings = warnings;
  merged.workspace = ws;
  // salah ketik effort langsung ketahuan saat start, bukan saat request ke provider
  merged.provider.claude.effort = parseEffort(merged.provider.claude.effort, "provider.claude.effort") ?? "high";
  for (const k of ["chatgpt", "opencodeGo", "ollama", "claudeCode"] as const) merged.provider[k].effort = parseEffort(merged.provider[k].effort, `provider.${k}.effort`);
  merged.homeDir = home;
  merged.dataDir = overrides.dataDir ?? join(ws, ".pralite");
  merged.globalLookDir = overrides.globalLookDir ?? process.env.PRALITE_LOOK_DIR ?? home;
  merged.authFile = overrides.authFile ?? process.env.PRALITE_AUTH_FILE ?? join(home, "auth.json");
  mkdirSync(merged.dataDir, { recursive: true });
  mkdirSync(home, { recursive: true });
  return merged;
}
