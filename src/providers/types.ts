/**
 * Tingkat effort/penalaran, satu skala untuk semua provider. Tiap provider memetakannya sendiri:
 * Claude API & Claude Code memakai nilainya langsung; ChatGPT (`reasoning.effort`) memetakan max → xhigh;
 * OpenCode Go (`reasoning_effort`) memetakan xhigh/max → high; Ollama (`think`) memakai tingkat terdekat yang dikenal modelnya.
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
  /** model yang menulisnya: penalaran hanya bisa dibaca lagi oleh model yang sama */
  model?: string;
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
  /** apakah model ini mendukung input gambar (default true jika tidak diimplementasikan) */
  supportsImages?(model?: string): boolean | Promise<boolean>;
  /** ukuran konteks model (token) kalau diketahui & bisa sempit; undefined = anggap cukup besar */
  contextTokens?(model?: string): number | undefined | Promise<number | undefined>;
}

/** model = model yang dipilih sudah dihentikan / tidak dikenal provider (login-nya sendiri baik-baik saja) */
export type ProviderErrorKind = "auth" | "limit" | "transient" | "model" | "fatal";

export class ProviderError extends Error {
  constructor(message: string, readonly kind: ProviderErrorKind, readonly provider?: string) {
    super(message);
  }
}

const NET_CODES = /^(ECONNRESET|ECONNREFUSED|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|ENETUNREACH|EHOSTUNREACH|UND_ERR_\w+|ConnectionRefused|ConnectionClosed|FailedToOpenSocket|ConnectionReset)$/;
const NET_TEXT = /fetch failed|socket hang ?up|network ?error|connection (error|closed|reset|refused)|unable to connect|socket connection was closed|ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|getaddrinfo|timed? ?out|premature close|terminated|unexpected end of json|stream (ended|closed)/i;

/**
 * Error jaringan (internet putus, DNS gagal, koneksi diputus di tengah stream) = sementara: goal menunggu lalu
 * dicoba lagi, bukan dihitung gagal. Abort dari user/watchdog BUKAN error jaringan.
 */
export function isNetworkError(e: any): boolean {
  if (!e || e.name === "AbortError") return false;
  if (e instanceof ProviderError) return e.kind === "transient";
  if (NET_CODES.test(String(e.code ?? ""))) return true;
  if (e.name === "TimeoutError") return true;
  const msg = `${e.message ?? ""} ${e.cause?.message ?? ""} ${e.cause?.code ?? ""}`;
  return (e.name === "TypeError" || e.name === "SyntaxError" || e.name === "Error" || e.name === "DOMException") && NET_TEXT.test(msg);
}

/** pesan provider yang berarti nama modelnya yang bermasalah, bukan isi permintaannya */
const MODEL_GONE =
  /ModelDeprecated|ModelNotFound|model_not_found|(unknown|invalid) model\b|model:? ['"`]?[\w./:-]+['"`]? (?:(?:is|was|has been) )?(?:deprecated|retired|not found|not available|no longer (?:available|supported)|does not exist)|['"`][\w./:-]+['"`] model is not supported/i;
export const isModelGone = (status: number, body = "") => status === 410 || ((status === 400 || status === 404) && MODEL_GONE.test(body));

export function classifyHttp(status: number, body = ""): ProviderErrorKind {
  if (isModelGone(status, body)) return "model";
  if (status === 401 || status === 403) return "auth";
  if (status === 429 || status === 402) return "limit";
  if (status >= 500 || status === 408) return "transient";
  return "fatal";
}
