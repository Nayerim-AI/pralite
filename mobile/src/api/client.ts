import type {
  AssistantItemsResponse,
  ChannelsResponse,
  ChatPulseResponse,
  ChatSearchHit,
  ChatSessionsResponse,
  ChatTranscriptResponse,
  DelegationRecord,
  FsListResponse,
  FsReadResponse,
  GatewayUserView,
  GitChangesResponse,
  GitDiffResponse,
  GoalHasilResponse,
  GoalRecord,
  HealthzResponse,
  LoginProviderId,
  LoginSession,
  MemoryResponse,
  MeResponse,
  MobileLatestResponse,
  ModelsResponse,
  OverviewResponse,
  ProviderLoginsResponse,
  QuotaResponse,
  RunMessageRecord,
  ServerProfile,
  StateResponse,
  UsageReportResponse,
  UsageTotals,
  WaLimitsPatch,
  WebKeyId,
  WebKeysResponse,
} from "./types";

/** nama kolom di laporan server (tin/tout/cost) → nama yang dipakai layar */
const usageTotals = (t: any): UsageTotals => ({
  calls: t.calls,
  tokens_in: t.tin,
  tokens_out: t.tout,
  tokens_cache_read: t.tcr,
  tokens_cache_write: t.tcw,
  cost_usd: t.cost,
  billed_usd: t.costBilled,
  equiv_usd: t.costSubscription,
  saved_usd: t.savings,
});

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function buildAuthHeaders(server: Pick<ServerProfile, "token" | "cfClientId" | "cfClientSecret">): Record<string, string> {
  const headers: Record<string, string> = {};
  if (server.token?.trim()) {
    headers.Authorization = `Bearer ${server.token.trim()}`;
  }
  if (server.cfClientId?.trim() && server.cfClientSecret?.trim()) {
    headers["CF-Access-Client-Id"] = server.cfClientId.trim();
    headers["CF-Access-Client-Secret"] = server.cfClientSecret.trim();
  }
  return headers;
}

export class PraliteApiClient {
  readonly baseUrl: string;
  private readonly authHeaders: Record<string, string>;

  constructor(private readonly server: Pick<ServerProfile, "url" | "token" | "cfClientId" | "cfClientSecret">) {
    this.baseUrl = normalizeBaseUrl(server.url);
    this.authHeaders = buildAuthHeaders(server);
  }

  private async request<T>(path: string, init: RequestInit = {}, withAuth = true, timeoutMs = 15_000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        Accept: "application/json",
        ...(withAuth ? this.authHeaders : {}),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      };
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: init.signal ?? controller.signal,
      });
      const text = await res.text();
      let data: unknown = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      if (!res.ok) {
        const errMsg =
          typeof data === "object" && data !== null && "error" in data && typeof (data as { error: unknown }).error === "string"
            ? (data as { error: string }).error
            : `HTTP ${res.status}`;
        throw new ApiError(errMsg, res.status, data);
      }
      return data as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ApiError(`Koneksi timeout (${timeoutMs / 1000} detik)`, 0);
      }
      throw new ApiError(err instanceof Error ? err.message : "Gagal terhubung ke server", 0);
    } finally {
      clearTimeout(timer);
    }
  }

  /** fitur yang belum ada di server versi lama (404) atau bukan hak user ini (403) → null, supaya bagiannya disembunyikan */
  private async optional<T>(req: Promise<T>): Promise<T | null> {
    try {
      return await req;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return null;
      throw e;
    }
  }

  private post<T>(path: string, body: unknown, timeoutMs?: number): Promise<T> {
    return this.request<T>(path, { method: "POST", body: JSON.stringify(body) }, true, timeoutMs);
  }

  healthz(): Promise<HealthzResponse> {
    return this.request<HealthzResponse>("/healthz", { method: "GET" }, false);
  }

  me(): Promise<MeResponse> {
    return this.request<MeResponse>("/api/me");
  }

  mobileLatest(refresh = false): Promise<MobileLatestResponse> {
    return this.request<MobileLatestResponse>(`/api/mobile/latest${refresh ? "?refresh=1" : ""}`);
  }

  overview(): Promise<OverviewResponse> {
    return this.request<any>("/api/overview").then((r): OverviewResponse => ({ ...r, usage: r.usage ? usageTotals(r.usage) : null }));
  }

  state(): Promise<StateResponse> {
    return this.request<StateResponse>("/api/state");
  }

  channels(): Promise<ChannelsResponse> {
    return this.request<ChannelsResponse>("/api/channels");
  }

  usageReport(days = 7): Promise<UsageReportResponse> {
    return this.request<any>(`/api/usage/report?days=${days}`).then((r): UsageReportResponse => {
      const byDay = new Map<string, { day: string; cost_usd: number; tokens: number }>((r.dayList ?? []).map((day: string) => [day, { day, cost_usd: 0, tokens: 0 }]));
      for (const d of r.daily ?? []) {
        const row = byDay.get(d.day);
        if (row) { row.cost_usd += d.cost; row.tokens += d.tokens; }
      }
      return {
        days: r.days,
        totals: usageTotals(r.totals),
        byDay: [...byDay.values()],
        byModel: (r.byModel ?? []).map((m: any) => ({ model: `${m.provider}/${m.model}`, calls: m.calls, cost_usd: m.cost, tokens: m.tin + m.tout + m.tcr + m.tcw })),
      };
    });
  }

  /** sisa kuota langganan per provider; server lama belum punya → null */
  usageQuota(): Promise<QuotaResponse | null> {
    return this.request<QuotaResponse>("/api/usage/quota").catch(() => null);
  }

  models(refresh = false): Promise<ModelsResponse> {
    return this.request<ModelsResponse>(`/api/models${refresh ? "?refresh=1" : ""}`);
  }

  setModel(model: string | null) {
    return this.request("/api/model", { method: "POST", body: JSON.stringify({ model }) });
  }

  setEffort(effort: string | null) {
    return this.request("/api/effort", { method: "POST", body: JSON.stringify({ effort }) });
  }

  setAssistantModel(model: string | null) {
    return this.request("/api/assistant/model", { method: "POST", body: JSON.stringify({ model }) });
  }

  setWhatsappGroup(id: string, mode: string | null): Promise<ChannelsResponse> {
    return this.request<ChannelsResponse>("/api/whatsapp/group", {
      method: "POST",
      body: JSON.stringify({ id, mode }),
    });
  }

  setWhatsappLimits(patch: WaLimitsPatch): Promise<ChannelsResponse> {
    return this.post("/api/whatsapp/limits", patch);
  }

  webKeys(): Promise<WebKeysResponse | null> {
    return this.optional(this.request<WebKeysResponse>("/api/web/keys"));
  }

  /** key diuji server ke layanannya dulu, jadi bisa lebih lama dari permintaan biasa */
  webKeySave(id: WebKeyId, key: string): Promise<WebKeysResponse & { warning?: string }> {
    return this.post("/api/web/keys", { id, op: "save", key }, 45_000);
  }

  webKeyClear(id: WebKeyId): Promise<WebKeysResponse & { warning?: string }> {
    return this.post("/api/web/keys", { id, op: "clear" });
  }

  providerLogins(): Promise<ProviderLoginsResponse | null> {
    return this.optional(this.request<ProviderLoginsResponse>("/api/providers/login"));
  }

  providerLoginStart(id: LoginProviderId): Promise<{ session: LoginSession }> {
    return this.post(`/api/providers/${id}/login`, { op: "start" }, 60_000);
  }

  providerLoginSession(id: LoginProviderId): Promise<{ session: LoginSession | null }> {
    return this.request(`/api/providers/${id}/login`);
  }

  /** server menunggu jawaban provider sampai 45 detik */
  providerLoginFinish(id: LoginProviderId, session: string, value: string): Promise<{ session: LoginSession | null }> {
    return this.post(`/api/providers/${id}/login`, { op: "finish", id: session, value }, 60_000);
  }

  providerLoginCancel(id: LoginProviderId): Promise<unknown> {
    return this.post(`/api/providers/${id}/login`, { op: "cancel" });
  }

  providerLoginKey(id: LoginProviderId, key: string): Promise<{ warning?: string }> {
    return this.post(`/api/providers/${id}/login`, { op: "key", key }, 45_000);
  }

  providerLogout(id: LoginProviderId): Promise<unknown> {
    return this.post(`/api/providers/${id}/login`, { op: "logout" });
  }

  chatSessions(opts: { channel?: string; chat?: string; limit?: number } = {}): Promise<ChatSessionsResponse> {
    const params = new URLSearchParams();
    params.set("limit", String(opts.limit ?? 100));
    if (opts.channel) params.set("channel", opts.channel);
    if (opts.chat) params.set("chat", opts.chat);
    return this.request<ChatSessionsResponse>(`/api/chat/sessions?${params.toString()}`);
  }

  chatSearch(q: string): Promise<ChatSearchHit[]> {
    return this.request<ChatSearchHit[]>(`/api/chat/search?q=${encodeURIComponent(q)}`);
  }

  chatTranscript(sessionId: string): Promise<ChatTranscriptResponse> {
    return this.request<ChatTranscriptResponse>(`/api/chat/sessions/${encodeURIComponent(sessionId)}`);
  }

  chatPulse(): Promise<ChatPulseResponse> {
    return this.request<ChatPulseResponse>("/api/chat/pulse");
  }

  chatSend(body: { chat_id?: string; text: string; mode?: "ask" | "send" | "new" | "action"; fresh?: boolean }) {
    return this.request("/api/chat/send", { method: "POST", body: JSON.stringify(body) });
  }

  assistantItems(chat?: string | null): Promise<AssistantItemsResponse> {
    const qs = chat ? `?chat=${encodeURIComponent(chat)}` : "";
    return this.request<AssistantItemsResponse>(`/api/assistant/items${qs}`);
  }

  assistantItemAction(body: Record<string, unknown>) {
    return this.request("/api/assistant/items", { method: "POST", body: JSON.stringify(body) });
  }

  delegations(): Promise<DelegationRecord[]> {
    return this.request<DelegationRecord[]>("/api/assistant/delegations");
  }

  memory(profile?: string): Promise<MemoryResponse> {
    const qs = profile ? `?profile=${encodeURIComponent(profile)}&project=0` : "?project=0";
    return this.request<MemoryResponse>(`/api/memory${qs}`);
  }

  memoryAdd(target: "user" | "profile" | "project", text: string, profile?: string) {
    return this.request("/api/memory", { method: "POST", body: JSON.stringify({ target, text, profile }) });
  }

  memoryRemove(target: "user" | "profile" | "project", old: string, profile?: string) {
    return this.request("/api/memory", { method: "POST", body: JSON.stringify({ op: "remove", target, old, profile }) });
  }

  goalCreate(body: {
    title: string;
    criteria?: string;
    check_cmd?: string;
    profile?: string;
    budget_tokens?: number;
    model?: string;
  }): Promise<GoalRecord> {
    return this.request<GoalRecord>("/api/goals", { method: "POST", body: JSON.stringify(body) });
  }

  goalHasil(goalId: string): Promise<GoalHasilResponse> {
    return this.request<GoalHasilResponse>(`/api/goals/${encodeURIComponent(goalId)}/hasil`);
  }

  goalAction(goalId: string, action: "pause" | "resume" | "cancel" | "budget", body: Record<string, unknown> = {}) {
    return this.request(`/api/goals/${encodeURIComponent(goalId)}/${action}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  goalInstruct(goalId: string, text: string) {
    return this.request(`/api/goals/${encodeURIComponent(goalId)}/instruct`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  }

  beadUpdate(beadId: string, body: { status?: string; note?: string; reason?: string }) {
    return this.request(`/api/beads/${encodeURIComponent(beadId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }

  runMessages(runId: string): Promise<RunMessageRecord[]> {
    return this.request<RunMessageRecord[]>(`/api/runs/${encodeURIComponent(runId)}/messages`);
  }

  runStop(runId: string) {
    return this.request(`/api/runs/${encodeURIComponent(runId)}/stop`, { method: "POST", body: JSON.stringify({}) });
  }

  fsList(path = ""): Promise<FsListResponse> {
    return this.request<FsListResponse>(`/api/fs/list?path=${encodeURIComponent(path)}`);
  }

  fsSearch(q: string, mode: "files" | "content" = "files"): Promise<{ matches: { path: string; line?: number; text?: string }[] }> {
    return this.request(`/api/fs/search?q=${encodeURIComponent(q)}&mode=${mode}`);
  }

  fsRead(path: string): Promise<FsReadResponse> {
    return this.request<FsReadResponse>(`/api/fs/read?path=${encodeURIComponent(path)}`);
  }

  gitChanges(): Promise<GitChangesResponse> {
    return this.request<GitChangesResponse>("/api/git/changes");
  }

  gitDiff(path: string): Promise<GitDiffResponse> {
    return this.request<GitDiffResponse>(`/api/git/diff?path=${encodeURIComponent(path)}`);
  }

  usersList(): Promise<{ users: GatewayUserView[] }> {
    return this.request<{ users: GatewayUserView[] }>("/api/users");
  }

  userCreate(body: {
    id: string;
    name?: string;
    role?: string;
    profile?: string;
    url?: string;
    cfClientId?: string;
    cfClientSecret?: string;
    scopes?: { personalSpace?: boolean; groups?: string[]; goals?: boolean; usage?: boolean; system?: boolean };
  }): Promise<{ user: GatewayUserView; token: string; pairingUri?: string }> {
    return this.request("/api/users", { method: "POST", body: JSON.stringify(body) });
  }

  userRevoke(id: string) {
    return this.request(`/api/users/${encodeURIComponent(id)}/revoke`, { method: "POST", body: JSON.stringify({}) });
  }

  userRotate(id: string): Promise<{ user: GatewayUserView; token: string }> {
    return this.request(`/api/users/${encodeURIComponent(id)}/rotate`, { method: "POST", body: JSON.stringify({}) });
  }

  userDelete(id: string) {
    return this.request(`/api/users/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
}
