/**
 * Tingkat effort/penalaran, satu skala untuk semua provider. Tiap provider memetakannya sendiri:
 * Claude API & Claude Code memakai nilainya langsung; ChatGPT (`reasoning.effort`) memetakan max → xhigh;
 * OpenCode Go (`reasoning_effort`) memetakan xhigh/max → high.
 */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];
export function parseEffort(v: unknown, where = "effort"): Effort | undefined {
  if (v === undefined || v === null || v === "" || v === "default" || v === "auto") return undefined;
  if (typeof v === "string" && (EFFORTS as readonly string[]).includes(v)) return v as Effort;
  throw new Error(`${where} tidak valid: ${String(v)} (pilih ${EFFORTS.join(" | ")}, atau default)`);
}

export interface ToolCall {
  id: string;
  name: string;
  /** argumen JSON (string) */
  args: string;
}

/** gambar terlampir di pesan user (file lokal; isinya dibaca provider saat request) */
export interface ImageRef {
  id: string;
  path: string;
  mime: string;
}

export type Msg =
  | { role: "user"; content: string; images?: ImageRef[] }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[]; raw?: RawContent }
  | { role: "tool"; toolCallId: string; name: string; content: string };

/** Blok konten asli provider (mis. thinking block Claude) untuk diputar ulang tanpa diubah ke provider yang sama. */
export interface RawContent {
  provider: string;
  content: unknown[];
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema
}

export interface ChatRequest {
  system: string;
  /**
   * Posisi karakter di `system` tempat bagian yang sering berubah dimulai (brief goal/bead).
   * Bagian sebelum posisi ini stabil antar-run → diberi breakpoint cache (Claude).
   */
  systemStableChars?: number;
  messages: Msg[];
  tools: ToolDef[];
  sessionId: string;
  /** ganti model untuk request ini (default: model provider) */
  model?: string;
  /** tingkat effort/penalaran untuk request ini (default: effort provider) */
  effort?: Effort;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
  usage: Usage;
  raw?: RawContent;
  /** model sebenarnya yang menjawab (mis. alias "sonnet" → "claude-sonnet-5-5"); default: model yang diminta */
  model?: string;
  /** biaya yang dilaporkan provider sendiri (USD, harga API); dipakai kalau tabel harga tidak punya modelnya */
  costUsd?: number;
}

/** Usage ternormalisasi: `input` = token input yang TIDAK ter-cache. */
export interface Usage {
  input: number;
  output: number;
  /** token dibaca dari cache (murah) */
  cacheRead?: number;
  /** token ditulis ke cache (sedikit lebih mahal dari input) */
  cacheWrite?: number;
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  /** provider sudah melakukan retry sendiri (failover tidak perlu retry lagi) */
  readonly handlesRetries?: boolean;
  /** model murah untuk ringkasan/klasifikasi (opsional) */
  readonly cheapModel?: string;
  /** apakah kredensial tersedia */
  available(): boolean;
  chat(req: ChatRequest): Promise<ChatResponse>;
  /** daftar model yang bisa dipilih */
  listModels?(): Promise<string[]>;
}

export type ProviderErrorKind = "auth" | "limit" | "transient" | "fatal";

export class ProviderError extends Error {
  constructor(message: string, readonly kind: ProviderErrorKind, readonly provider?: string) {
    super(message);
  }
}

export function classifyHttp(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 429 || status === 402) return "limit";
  if (status >= 500 || status === 408) return "transient";
  return "fatal";
}
