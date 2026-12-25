import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useIsFocused, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import type { ChatItem } from "@/api/types";
import { MarkdownRenderer } from "@/components/content/MarkdownRenderer";
import { fmtAgo } from "@/components/format";
import { SmartComposer } from "@/components/forms/SmartComposer";
import { Sheet } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { useApi } from "@/hooks/useApi";
import { useMe } from "@/hooks/useMe";
import { useDraft } from "@/store/drafts";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { contentWidth, radii, spacing } from "@/theme/tokens";
import { copyOrShareText } from "@/utils/clipboard";

interface PendingMessage {
  id: string;
  text: string;
  at: number;
}

/** `sessionId` "new" = obrolan yang belum punya sesi; `onOpened` dipanggil begitu server membukanya. */
export interface ChatTarget {
  sessionId: string;
  chatId?: string;
  title?: string;
  initialDraft?: string;
}

export function ChatConversation({
  onOpened,
  embedded = false,
  ...params
}: ChatTarget & {
  onOpened: (next: ChatTarget) => void;
  /** tampil di panel kanan tablet: judulnya di dalam panel, bukan di header layar */
  embedded?: boolean;
}) {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const focused = useIsFocused();

  const isOwner = !me || me.role === "owner";
  const canGoals = isOwner || !!me?.scopes.goals;
  const isNew = params.sessionId === "new";
  const targetChatId =
    params.chatId || (me && me.role !== "owner" && me.scopes.personalSpace ? `usr:${me.id}` : "web");

  const [draft, setDraft, moveDraft] = useDraft(`chat/${isNew ? `new/${targetChatId}` : params.sessionId}`);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [awaitingNewSince, setAwaitingNewSince] = useState<number | null>(null);
  const [actionItem, setActionItem] = useState<ChatItem | null>(null);
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);

  const lastPulseKey = useRef<string>("");
  const listRef = useRef<FlatList<ChatItem>>(null);
  const nearBottomRef = useRef(true);
  const prevCountRef = useRef(0);
  const appliedInitialDraftRef = useRef(false);

  // Terapkan initialDraft dari lintas-modul (mis. Workspace -> Tanyakan di Chat)
  useEffect(() => {
    if (params.initialDraft && !appliedInitialDraftRef.current && !draft.trim()) {
      appliedInitialDraftRef.current = true;
      setDraft(params.initialDraft);
    }
  }, [params.initialDraft, draft, setDraft]);

  const transcriptQuery = useQuery({
    queryKey: ["chat-transcript", server?.id, params.sessionId],
    queryFn: () => api!.chatTranscript(params.sessionId),
    enabled: !!api && !isNew && !!params.sessionId,
  });

  const activeChatId = transcriptQuery.data?.session.chat_id ?? targetChatId;
  const isWaiting = pending.length > 0 || !!transcriptQuery.data?.session?.busy || awaitingNewSince !== null;

  // Polling ringan /api/chat/pulse (1.5 detik saat menunggu balasan, 6 detik saat idle)
  const pulseQuery = useQuery({
    queryKey: ["chat-pulse", server?.id, params.sessionId],
    queryFn: () => api!.chatPulse(),
    enabled: !!api && focused,
    refetchInterval: isWaiting ? 1_500 : 6_000,
  });

  useEffect(() => {
    const key = pulseQuery.data?.key;
    if (!key || key === lastPulseKey.current) return;
    lastPulseKey.current = key;
    if (!isNew) {
      void transcriptQuery.refetch();
    } else if (awaitingNewSince && api) {
      void api.chatSessions({ chat: targetChatId, limit: 5 }).then((res) => {
        const opened = res.sessions.find((s) => s.started_at >= awaitingNewSince - 3_000);
        if (opened) {
          setAwaitingNewSince(null);
          setPending([]);
          moveDraft(`chat/${opened.id}`);
          onOpened({ sessionId: opened.id, chatId: opened.chat_id, title: opened.chat.name });
        }
      });
    }
  }, [pulseQuery.data?.key, isNew, awaitingNewSince, api, targetChatId, moveDraft, onOpened, transcriptQuery]);

  // Bersihkan pesan pending lokal jika sudah muncul di transkrip
  useEffect(() => {
    const items = transcriptQuery.data?.items;
    if (!items || pending.length === 0) return;
    setPending((prev) =>
      prev.filter((p) => !items.some((it) => (it.kind === "user" || it.kind === "outbox") && it.text.trim() === p.text.trim())),
    );
  }, [transcriptQuery.data?.items, pending.length]);

  const sendMut = useMutation({
    mutationFn: (payload: { text: string; mode?: "ask" | "action"; fresh?: boolean }) =>
      api!.chatSend({
        chat_id: activeChatId,
        text: payload.text,
        mode: payload.mode ?? "ask",
        fresh: payload.fresh,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["chat-sessions", server?.id] });
      void pulseQuery.refetch();
    },
  });

  const saveAgendaMut = useMutation({
    mutationFn: (payload: { kind: "note" | "todo"; text: string }) => {
      const firstLine = payload.text.split("\n")[0]?.replace(/^[#*\-\s]+/, "").trim() || "Dari Chat";
      const title = firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;
      return api!.assistantItemAction({
        op: "create",
        kind: payload.kind,
        title,
        body: payload.text,
        ...(activeChatId && activeChatId !== "web" ? { chat_id: activeChatId } : {}),
      });
    },
    onSuccess: (_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["assistant-items", server?.id] });
      toast.show({
        message: vars.kind === "note" ? "Disimpan ke Catatan" : "Ditambahkan ke Todo",
        tone: "accent",
      });
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Gagal menyimpan", tone: "danger" }),
  });

  const createGoalMut = useMutation({
    mutationFn: (text: string) => {
      const firstLine = text.split("\n")[0]?.replace(/^[#*\-\s]+/, "").trim() || "Goal dari Chat";
      return api!.goalCreate({
        title: firstLine.slice(0, 90),
        criteria: text,
      });
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
      toast.show({
        message: "Goal dibuat dari pesan",
        tone: "accent",
        actionLabel: "Buka",
        onAction: () => router.push({ pathname: "/goal/[goalId]", params: { goalId: created.id } }),
      });
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Gagal membuat goal", tone: "danger" }),
  });

  function handleSend() {
    const text = draft.trim();
    if (!text || !api) return;
    setDraft("");
    const now = Date.now();
    nearBottomRef.current = true;
    setHasUnreadBelow(false);
    setPending((p) => [...p, { id: `local_${now}`, text, at: now }]);
    if (isNew) setAwaitingNewSince(now);
    sendMut.mutate({ text, fresh: isNew });
  }

  const items: ChatItem[] = [
    ...(transcriptQuery.data?.items ?? []),
    ...pending.map<ChatItem>((p) => ({
      id: p.id,
      kind: "user",
      text: p.text,
      at: p.at,
      status: "sending",
    })),
  ];

  // Smart Auto-Scroll: hanya gulir ke bawah bila jumlah pesan bertambah & user dekat bawah
  useEffect(() => {
    const prev = prevCountRef.current;
    prevCountRef.current = items.length;
    if (items.length > prev) {
      if (nearBottomRef.current || prev === 0) {
        requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: prev > 0 }));
      } else {
        setHasUnreadBelow(true);
      }
    }
  }, [items.length]);

  function handleScroll(ev: NativeSyntheticEvent<NativeScrollEvent>) {
    const { layoutMeasurement, contentOffset, contentSize } = ev.nativeEvent;
    const distanceFromBottom = contentSize.height - (layoutMeasurement.height + contentOffset.y);
    const isNear = distanceFromBottom < 80;
    nearBottomRef.current = isNear;
    if (isNear && hasUnreadBelow) setHasUnreadBelow(false);
  }

  const screenTitle =
    params.title ||
    transcriptQuery.data?.session.chat?.name ||
    (isNew ? `Obrolan Baru (${activeChatId})` : "Chat Asisten");

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={90}
    >
      {embedded ? (
        <View style={[styles.paneHeader, { borderColor: palette.border }]}>
          <Text style={[styles.paneTitle, { color: palette.text }]} numberOfLines={1}>
            {screenTitle}
          </Text>
        </View>
      ) : (
        <Stack.Screen options={{ title: screenTitle }} />
      )}

      {transcriptQuery.error ? (
        <View style={{ padding: spacing.lg }}>
          <ErrorBanner message={transcriptQuery.error.message} onRetry={() => void transcriptQuery.refetch()} />
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(it) => String(it.id)}
          contentContainerStyle={styles.messages}
          onScroll={handleScroll}
          scrollEventThrottle={120}
          ListEmptyComponent={
            transcriptQuery.isLoading ? (
              <View style={styles.center}>
                <ActivityIndicator color={palette.accent} />
              </View>
            ) : (
              <EmptyState
                title={isNew ? "Mulai obrolan baru" : "Belum ada pesan"}
                description={`Pesan akan dikirim ke ruang ${activeChatId}.`}
              />
            )
          }
          renderItem={({ item }) => {
            const isUser = item.kind === "user" || item.kind === "outbox";
            if (item.kind === "summary" || item.kind === "notice") {
              return (
                <Card style={{ backgroundColor: palette.surfaceElevated, gap: 6 }}>
                  <Badge label={item.kind === "summary" ? "Ringkasan sesi" : "Info"} tone="info" />
                  <Text selectable style={[styles.systemText, { color: palette.textMuted }]}>
                    {item.text}
                  </Text>
                </Card>
              );
            }

            return (
              <View style={[styles.bubbleWrap, isUser ? styles.alignRight : styles.alignLeft]}>
                <Pressable
                  onLongPress={() => {
                    if (item.text?.trim()) setActionItem(item);
                  }}
                  style={[
                    styles.bubble,
                    isUser
                      ? { backgroundColor: palette.accent, borderBottomRightRadius: 4 }
                      : {
                          backgroundColor: palette.surface,
                          borderWidth: 1,
                          borderColor: palette.border,
                          borderBottomLeftRadius: 4,
                        },
                  ]}
                >
                  {item.text ? (
                    <MarkdownRenderer content={item.text} inverted={isUser} />
                  ) : null}

                  {item.tools && item.tools.length > 0 ? (
                    <View style={styles.toolsWrap}>
                      {item.tools.map((t) => {
                        const open = !!expandedTools[t.id];
                        return (
                          <Pressable
                            key={t.id}
                            onPress={() => setExpandedTools((prev) => ({ ...prev, [t.id]: !open }))}
                            style={[styles.toolBox, { backgroundColor: palette.bg, borderColor: palette.border }]}
                          >
                            <Text style={[styles.toolTitle, { color: palette.info }]}>
                              {open ? "▾" : "▸"} tool: {t.name}
                            </Text>
                            {open ? (
                              <View style={{ gap: 4, marginTop: 4 }}>
                                {t.args ? (
                                  <Text selectable style={[styles.toolMono, { color: palette.textMuted }]}>
                                    {t.args}
                                  </Text>
                                ) : null}
                                {t.result ? (
                                  <Text selectable style={[styles.toolResult, { color: palette.textDim }]}>
                                    {t.result}
                                  </Text>
                                ) : null}
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}

                  <View style={styles.bubbleFooter}>
                    <Text
                      style={[
                        styles.timeText,
                        { color: isUser ? "rgba(10,31,20,0.68)" : palette.textDim },
                      ]}
                    >
                      {item.status === "sending" ? "mengirim…" : fmtAgo(item.at)}
                    </Text>
                    {item.error ? <Text style={[styles.errSmall, { color: palette.danger }]}>{item.error}</Text> : null}
                  </View>
                </Pressable>
              </View>
            );
          }}
          ListFooterComponent={
            isWaiting ? (
              <View style={styles.typingRow}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={[styles.typingText, { color: palette.textMuted }]}>Asisten sedang memproses…</Text>
              </View>
            ) : undefined
          }
        />

        {hasUnreadBelow ? (
          <Pressable
            onPress={() => {
              nearBottomRef.current = true;
              setHasUnreadBelow(false);
              listRef.current?.scrollToEnd({ animated: true });
            }}
            style={[styles.jumpBtn, { backgroundColor: palette.accent }]}
          >
            <Text style={[styles.jumpText, { color: palette.accentText }]}>↓ Pesan baru</Text>
          </Pressable>
        ) : null}
      </View>

      {sendMut.error ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xs }}>
          <ErrorBanner message={sendMut.error.message} />
        </View>
      ) : null}

      <SmartComposer
        value={draft}
        onChangeText={setDraft}
        onSend={handleSend}
        placeholder="Tulis pesan ke asisten…"
        sending={sendMut.isPending}
      />

      <Sheet visible={!!actionItem} title="Aksi Pesan" onClose={() => setActionItem(null)}>
        <Text style={[styles.previewQuote, { color: palette.textMuted }]} numberOfLines={3}>
          {actionItem?.text}
        </Text>
        <View style={{ gap: spacing.sm }}>
          <ActionButton
            label="Salin / Bagikan Teks"
            tone="primary"
            onPress={async () => {
              const txt = actionItem?.text ?? "";
              setActionItem(null);
              const res = await copyOrShareText(txt, "Pesan Pralite");
              if (res === "copied") toast.show({ message: "Pesan disalin", tone: "accent" });
            }}
          />
          <ActionButton
            label="Simpan ke Catatan"
            onPress={() => {
              const txt = actionItem?.text ?? "";
              setActionItem(null);
              saveAgendaMut.mutate({ kind: "note", text: txt });
            }}
          />
          <ActionButton
            label="Jadikan Todo"
            onPress={() => {
              const txt = actionItem?.text ?? "";
              setActionItem(null);
              saveAgendaMut.mutate({ kind: "todo", text: txt });
            }}
          />
          {canGoals ? (
            <ActionButton
              label="Buat Goal dari Pesan Ini"
              onPress={() => {
                const txt = actionItem?.text ?? "";
                setActionItem(null);
                createGoalMut.mutate(txt);
              }}
            />
          ) : null}
        </View>
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { padding: spacing.xxl, alignItems: "center" },
  paneHeader: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1 },
  paneTitle: { fontSize: 15, fontWeight: "700" },
  messages: { ...contentWidth.reading, padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xl },
  bubbleWrap: { flexDirection: "row", width: "100%" },
  alignRight: { justifyContent: "flex-end" },
  alignLeft: { justifyContent: "flex-start" },
  bubble: {
    maxWidth: "88%",
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 6,
  },
  bubbleFooter: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 6 },
  timeText: { fontSize: 10 },
  errSmall: { fontSize: 11 },
  systemText: { fontSize: 12, lineHeight: 18 },
  toolsWrap: { gap: 6, marginTop: 4 },
  toolBox: {
    borderWidth: 1,
    borderRadius: radii.sm,
    padding: spacing.sm,
  },
  toolTitle: { fontSize: 11, fontWeight: "700" },
  toolMono: { fontSize: 11, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  toolResult: { fontSize: 11, lineHeight: 16 },
  typingRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingTop: spacing.sm },
  typingText: { fontSize: 12 },
  jumpBtn: {
    position: "absolute",
    alignSelf: "center",
    bottom: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.full,
    elevation: 4,
  },
  jumpText: { fontSize: 12, fontWeight: "700" },
  previewQuote: { fontSize: 12, lineHeight: 17 },
});
