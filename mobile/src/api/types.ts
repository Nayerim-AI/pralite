/**
 * Kontrak tipe API Pralite (sinkron dengan src/gateway.ts, src/monitor.ts, src/harness.ts).
 */

export interface ServerProfile {
  id: string;
  name: string;
  url: string;
  token: string;
  cfClientId?: string;
  cfClientSecret?: string;
  addedAt: number;
}

export interface HealthzResponse {
  ok: boolean;
  version: string;
  uptime_s: number;
  assistant: {
    alive: boolean;
    age_s: number;
  } | null;
}

export type UserRole = "owner" | "member" | "collaborator";

export interface MeResponse {
  id: string;
  name: string;
  role: UserRole;
  profile: string;
  scopes: {
    personalSpace: boolean;
    groups: { id: string; name?: string }[];
    goals: boolean;
    usage: boolean;
    system: boolean;
  };
}

export interface HarnessEvent {
  id?: number;
  ts: string;
  type: string;
  goal_id?: string | null;
  run_id?: string | null;
  bead_id?: string | null;
  data?: Record<string, unknown>;
}

export type GoalStatus =
  | "active"
  | "waiting"
  | "paused"
  | "done"
  | "failed"
  | "budget_exhausted"
  | "needs_review"
  | "cancelled";

export type BeadStatus = "open" | "in_progress" | "blocked" | "closed";

export interface GoalProgress {
  total: number;
  closed: number;
  open: number;
  in_progress: number;
  blocked: number;
}

export interface GoalRecord {
  id: string;
  epic_id: string;
  title: string;
  criteria?: string | null;
  check_cmd?: string | null;
  status: GoalStatus;
  profile?: string | null;
  model?: string | null;
  budget_tokens: number;
  budget_usd?: number | null;
  used_tokens: number;
  used_cost_usd: number;
  last_error?: string | null;
  created_at?: number;
  updated_at?: number;
  running?: boolean;
  progress?: GoalProgress;
}

export interface BeadRecord {
  id: string;
  title: string;
  status: BeadStatus;
  priority?: number;
  parent?: string;
  description?: string;
}

export interface RunRecord {
  id: string;
  goal_id: string | null;
  bead_id: string | null;
  kind: string;
  status: string;
  provider: string | null;
  model: string | null;
  profile: string | null;
  attempt: number;
  step: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  cost_usd: number;
  error: string | null;
  started_at: number;
  ended_at: number | null;
}

export interface FollowupRecord {
  id: string;
  due_at: number;
  note: string;
  status: string;
  goal_id?: string | null;
  bead_id?: string | null;
}

export interface StateResponse {
  now: number;
  owner: string;
  uptimeSec: number;
  version: string;
  workspace: string;
  model: string | null;
  effort: string | null;
  goals: GoalRecord[];
  beads: BeadRecord[];
  runs: RunRecord[];
  followups: FollowupRecord[];
  profiles: {
    name: string;
    mode: string;
    description?: string;
    effort?: string | null;
  }[];
}

export interface UsageTotals {
  calls: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  cost_usd: number;
  billed_usd?: number;
  equiv_usd?: number;
  saved_usd?: number;
}

export interface QuotaResponse {
  providers: {
    provider: string;
    name: string;
    meters: { label: string; used: number; resetsAt?: number }[];
    note?: string;
    error?: string;
    pausedUntil?: number;
  }[];
}

export interface UsageReportResponse {
  days: number;
  totals: UsageTotals;
  byDay?: { day: string; cost_usd: number; tokens: number }[];
  byModel?: { model: string; calls: number; cost_usd: number; tokens: number }[];
}

export interface ChannelStatusItem {
  id: string;
  label: string;
  status: string;
  bot?: string;
  detail?: string;
  groups?: {
    id: string;
    subject?: string;
    name?: string;
    mode?: string | null;
    setting?: string | null;
    /** batas tanya/hari khusus grup ini; null = ikut jatah umum, undefined = server lama */
    limit?: number | null;
  }[];
  /** jatah harian WhatsApp: `value` = yang berlaku, `config` = bawaan server, `set` = yang diatur dari dashboard/aplikasi */
  limits?: Record<WaLimitKey, { value: number; config: number; set: number | null }>;
}

export type WaLimitKey = "groupDigestPerDay" | "groupActivePerDay";
export type WaLimitsPatch = Partial<Record<WaLimitKey, number | null>> & { groups?: Record<string, number | null> };

export type WebKeyId = "brave" | "jina";
export interface WebKeysResponse {
  enabled: boolean;
  order: string[];
  keys: { id: WebKeyId; name: string; configured: boolean; editable: boolean; searching: boolean }[];
}

export type LoginProviderId = "chatgpt" | "claude-code" | "opencode-go" | "ollama" | "claude";
export interface LoginSession {
  id: string;
  state: "waiting" | "done" | "error";
  url?: string;
  error?: string;
}
export interface ProviderLoginsResponse {
  providers: {
    provider: LoginProviderId;
    method: "oauth" | "key";
    loggedIn: boolean;
    account?: string;
    used: boolean;
    editable: boolean;
    canLogout: boolean;
    note?: string;
  }[];
}

export interface ChannelsResponse {
  assistant: {
    alive: boolean;
    ageSec?: number;
    profile?: string;
  } | null;
  channels: ChannelStatusItem[];
  sessions: { id: string; open: boolean }[];
}

export interface OverviewResponse {
  now: number;
  version: string;
  workspace: string;
  assistant: ChannelsResponse["assistant"];
  channels: ChannelStatusItem[];
  model: string | null;
  assistantModel: string | null;
  usage: UsageTotals | null;
  goals: {
    total: number;
    active: number;
    running: number;
    attention: { id: string; title: string; status: GoalStatus; last_error?: string | null }[];
    attentionCount: number;
    recent: {
      id: string;
      title: string;
      status: GoalStatus;
      progress?: GoalProgress;
      used_cost_usd?: number;
    }[];
  };
  followups: FollowupRecord[];
  reminders: { id: string; title: string; due_at: number; repeat?: string | null; status: string; chat_id?: string | null; source?: ItemSource }[];
  counts: {
    todos: number;
    notes: number;
    chatToday: number;
    msgsToday: number;
    errors24h: number;
    sessionsOpen: number;
  };
  errors: { ts: string; type: string; sourceLabel?: string; data?: unknown }[];
  timeline: (
    | {
        kind: "chat";
        at: number;
        role: string;
        text: string;
        session_id: string;
        chat: { name: string; username: string | null };
        channel: string;
      }
    | {
        kind: "event";
        at: number;
        type: string;
        goal_id?: string | null;
        sourceLabel?: string;
        error?: boolean;
      }
  )[];
}

export interface ChatSessionSummary {
  id: string;
  chat_id: string;
  channel: string;
  run_id: string;
  started_at: number;
  last_at: number;
  closed_at: number | null;
  open: boolean;
  n: number;
  cost: number;
  tokens: number;
  model: string | null;
  summary: string | null;
  last: { role: string; text: string } | null;
  chat: { name: string; username: string | null };
}

export interface ChatSessionsResponse {
  found: boolean;
  sessions: ChatSessionSummary[];
  chats: { id: string; name: string; username: string | null; channel: string }[];
}

export interface ChatItem {
  id: number | string;
  kind: "user" | "assistant" | "summary" | "tool" | "outbox" | "action" | "notice";
  text: string;
  at: number;
  compacted?: boolean;
  tools?: { id: string; name: string; args: string; result: string | null }[];
  status?: string;
  error?: string | null;
  via?: string;
}

export interface ChatTranscriptResponse {
  session: ChatSessionSummary & { busy?: boolean };
  items: ChatItem[];
}

export interface ChatPulseResponse {
  key: string;
  lastMsg?: number;
  lastAt: number | null;
  open?: number;
  pending?: number;
}

export interface ItemSource {
  platform: "telegram" | "whatsapp" | "discord" | "dashboard" | "mobile" | "cli";
  platform_label: string;
  channel: string;
  scope_type: "group" | "private" | "channel" | "default";
  name: string;
  username: string | null;
  chat_id: string | null;
  delivery?: {
    platform: string;
    platform_label: string;
    channel: string;
    name: string;
    chat_id: string;
  } | null;
}

export interface AssistantItem {
  id: string;
  kind: "reminder" | "todo" | "note";
  title: string;
  body?: string | null;
  tags?: string | null;
  progress?: string | null;
  status: string;
  chat_id?: string | null;
  source?: ItemSource;
  due_at?: number | null;
  sent_at?: number | null;
  repeat?: string | null;
  repeat_label?: string;
  alerts?: string | null;
  alerts_label?: string;
  created_at: number;
  updated_at: number;
}

export interface AssistantItemsResponse {
  found: boolean;
  reminders: AssistantItem[];
  sent: AssistantItem[];
  todos: AssistantItem[];
  todosDone: AssistantItem[];
  notes: AssistantItem[];
  targets?: ItemSource[];
}

export interface ChatSearchHit {
  snip: string;
  role: string;
  session_id: string;
  at: number;
  chat: { name: string; username: string | null } | null;
  channel: string | null;
}

export interface DelegationRecord {
  id: string;
  workspace: string;
  path: string;
  title: string;
  criteria?: string | null;
  profile: string;
  status: string;
  goal_id?: string | null;
  local?: boolean;
  created_at: string | number;
  goal?: {
    id: string;
    title: string;
    status: GoalStatus;
    last_error?: string | null;
    used_cost_usd?: number;
  } | null;
}

export interface MemoryResponse {
  profile: string;
  usage: Record<string, { used: number; cap: number }>;
  entries: Partial<Record<"user" | "profile" | "project", string[]>>;
}

export interface GoalHasilResponse {
  final?: string | null;
  draft?: string | null;
  files?: { path: string; size?: number; modified?: number }[];
}

export interface RunMessageRecord {
  id: number;
  role: string;
  body: {
    role?: string;
    content?: string | { text?: string }[];
    toolCalls?: { id: string; name: string; args?: string }[];
    name?: string;
  };
  compacted: number;
  created_at: string;
}

export interface ModelsResponse {
  current: string | null;
  effort: string | null;
  assistant: {
    model: string | null;
    profile: string;
    profileModel: string | null;
  } | null;
  providers: {
    provider: string;
    available: boolean;
    models: string[];
    error?: string;
  }[];
  profiles: StateResponse["profiles"];
}

export interface FsEntry {
  name: string;
  path: string;
  kind: "dir" | "file";
  size?: number;
}

export interface FsListResponse {
  path: string;
  entries: FsEntry[];
}

export interface FsReadResponse {
  path: string;
  content: string;
  binary?: boolean;
  truncated?: boolean;
  size?: number;
}

export interface GitChangeItem {
  path: string;
  status: string;
  staged?: boolean;
  unstaged?: boolean;
  untracked?: boolean;
}

export interface GitChangesResponse {
  isRepo?: boolean;
  branch?: string;
  changes?: GitChangeItem[];
  staged?: GitChangeItem[];
  unstaged?: GitChangeItem[];
  untracked?: GitChangeItem[];
}

export interface GitDiffResponse {
  path: string;
  diff?: string;
  patch?: string;
  binary?: boolean;
}

export interface MobileReleaseInfo {
  version: string;
  tag: string;
  apkUrl: string | null;
  apkName: string | null;
  apkSize: number | null;
  releaseUrl: string;
  notes: string;
  publishedAt: string | null;
}

export interface MobileLatestResponse {
  latest: MobileReleaseInfo | null;
  error?: string;
}

export interface GatewayUserView {
  id: string;
  name: string;
  role: UserRole;
  profile: string;
  scopes: {
    personalSpace: boolean;
    groups: string[];
    goals: boolean;
    usage: boolean;
    system: boolean;
  };
  createdAt: number;
  revokedAt?: number | null;
}

