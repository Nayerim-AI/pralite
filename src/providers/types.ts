export interface ToolCall {
  id: string;
  name: string;
  /** argumen JSON (string) */
  args: string;
}

export type Msg =
  | { role: "user"; content: string }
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
  messages: Msg[];
  tools: ToolDef[];
  sessionId: string;
  /** ganti model untuk request ini (default: model provider) */
  model?: string;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
  usage: { input: number; output: number };
  raw?: RawContent;
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  /** provider sudah melakukan retry sendiri (failover tidak perlu retry lagi) */
  readonly handlesRetries?: boolean;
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
