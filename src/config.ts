import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type ProviderName = "chatgpt" | "opencode-go" | "claude" | "mock";

export interface Config {
  workspace: string;
  dataDir: string; // <workspace>/.pralite
  globalLookDir: string; // ~/.pralite (tema, layout, mod global user)
  authFile: string; // ~/.pralite/auth.json (global, di luar repo)
  port: number;
  gateway: {
    /** alamat bind; selain loopback wajib token (dibuat otomatis) */
    host: string;
    /** token dashboard/API (atau env PRALITE_TOKEN) */
    token?: string;
    /** nama host tambahan yang diizinkan tanpa token (anti DNS rebinding) */
    allowedHosts: string[];
  };
  /** bot Discord: token dari env DISCORD_BOT_TOKEN atau `pralite login discord` */
  discord: {
    /** channel untuk notifikasi & perintah (DM ke bot juga diterima) */
    channelId?: string;
    /** ID user Discord yang boleh memberi perintah (wajib; perintah = akses agen) */
    allowUsers: string[];
    /** kirim notifikasi status goal ke channel */
    notify: boolean;
  };
  provider: {
    /** urutan provider; yang pertama yang punya kredensial dipakai, sisanya failover */
    order: ProviderName[];
    chatgpt: { model?: string };
    opencodeGo: { model: string; baseUrl: string };
    claude: { model: string; effort: "low" | "medium" | "high" | "xhigh" | "max"; fallbacks: boolean };
  };
  memory: {
    /** batas karakter memori agen (MEMORY.md) */
    memoryChars: number;
    /** batas karakter profil user (USER.md) */
    userChars: number;
    /** ukuran context window model (token) */
    contextTokens: number;
    /** alokasi context window per bagian (fraksi, total = 1) */
    alloc: { system: number; memory: number; brief: number; history: number };
    /** compaction jalan kalau history > compactAt * jatah history */
    compactAt: number;
    /** jumlah pesan terakhir yang selalu disimpan utuh saat compaction */
    keepRecent: number;
  };
  watcher: { heartbeatMs: number; stallMs: number; tickMs: number; leaseMs: number; maxRetriesPerBead: number };
  heartbeat: { everyMin: number };
  goal: { maxStepsPerRun: number; maxEvaluations: number; defaultBudgetTokens: number };
  tools: { shell: boolean; shellTimeoutMs: number };
  beadsPrefix: string;
}

export const DEFAULTS: Omit<Config, "workspace" | "dataDir" | "globalLookDir" | "authFile"> = {
  port: 18790,
  gateway: { host: "127.0.0.1", allowedHosts: [] },
  discord: { allowUsers: [], notify: true },
  provider: {
    order: ["chatgpt", "opencode-go", "claude"],
    chatgpt: {},
    opencodeGo: { model: "kimi-k3", baseUrl: "https://opencode.ai/inference/go/openai/v1" },
    claude: { model: "claude-opus-5-5", effort: "high", fallbacks: true },
  },
  memory: {
    memoryChars: 4000,
    userChars: 2000,
    contextTokens: 128_000,
    alloc: { system: 0.1, memory: 0.05, brief: 0.15, history: 0.7 },
    compactAt: 0.85,
    keepRecent: 8,
  },
  watcher: { heartbeatMs: 5_000, stallMs: 180_000, tickMs: 5_000, leaseMs: 30_000, maxRetriesPerBead: 3 },
  heartbeat: { everyMin: 0 },
  goal: { maxStepsPerRun: 40, maxEvaluations: 3, defaultBudgetTokens: 2_000_000 },
  tools: { shell: true, shellTimeoutMs: 120_000 },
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

export function loadConfig(workspace = process.cwd(), overrides: Partial<Config> = {}): Config {
  const ws = resolve(workspace);
  const file = join(ws, "pralite.config.json");
  const fromFile = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const merged = deepMerge(deepMerge(DEFAULTS, fromFile), overrides) as Config;
  merged.workspace = ws;
  merged.dataDir = overrides.dataDir ?? join(ws, ".pralite");
  merged.globalLookDir = overrides.globalLookDir ?? process.env.PRALITE_LOOK_DIR ?? join(homedir(), ".pralite");
  merged.authFile = overrides.authFile ?? process.env.PRALITE_AUTH_FILE ?? join(homedir(), ".pralite", "auth.json");
  mkdirSync(merged.dataDir, { recursive: true });
  return merged;
}
