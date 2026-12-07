export interface ToolCall {
  id: string;
  name: string;
  /** argumen JSON (string) */
  args: string;
}

export type Msg =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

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
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
  usage: { input: number; output: number };
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  /** apakah kredensial tersedia */
  available(): boolean;
  chat(req: ChatRequest): Promise<ChatResponse>;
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
