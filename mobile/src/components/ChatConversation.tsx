import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChatItem } from "@/api/types";
import { fmtAgo } from "@/components/format";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useMe } from "@/hooks/useMe";
import { useDraft } from "@/store/drafts";
import { useActiveServer } from "@/store/servers";
import { colors, contentWidth, radii, spacing } from "@/theme/tokens";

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
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const focused = useIsFocused();

  const isNew = params.sessionId === "new";
  const targetChatId =
    params.chatId || (me && me.role !== "owner" && me.scopes.personalSpace ? `usr:${me.id}` : "web");

  const [draft, setDraft, moveDraft] = useDraft(`chat/${isNew ? `new/${targetChatId}` : params.sessionId}`);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [awaitingNewSince, setAwaitingNewSince] = useState<number | null>(null);
  const lastPulseKey = useRef<string>("");
  const listRef = useRef<FlatList<ChatItem>>(null);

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
    enabled: !!api && focused, // di tablet percakapan tetap terpasang saat pindah menu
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

  function handleSend() {
    const text = draft.trim();
    if (!text || !api) return;
    setDraft("");
    const now = Date.now();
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

  const screenTitle =
    params.title ||
    transcriptQuery.data?.session.chat?.name ||
    (isNew ? `Obrolan Baru (${activeChatId})` : "Chat Asisten");

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={90}
    >
      {embedded ? (
        <View style={styles.paneHeader}>
          <Text style={styles.paneTitle} numberOfLines={1}>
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

      <FlatList
        ref={listRef}
        data={items}
        keyExtractor={(it) => String(it.id)}
        contentContainerStyle={styles.messages}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={
          transcriptQuery.isLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.accent} />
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
              <Card style={styles.systemCard}>
                <Badge label={item.kind === "summary" ? "Ringkasan sesi" : "Info"} tone="info" />
                <Text style={styles.systemText}>{item.text}</Text>
              </Card>
            );
          }

          return (
            <View style={[styles.bubbleWrap, isUser ? styles.alignRight : styles.alignLeft]}>
              <View style={[styles.bubble, isUser ? styles.userBubble : styles.asstBubble]}>
                {item.text ? (
                  <Text style={[styles.msgText, isUser && styles.userMsgText]}>{item.text}</Text>
                ) : null}

                {item.tools && item.tools.length > 0 ? (
                  <View style={styles.toolsWrap}>
                    {item.tools.map((t) => {
                      const open = !!expandedTools[t.id];
                      return (
                        <Pressable
                          key={t.id}
                          onPress={() => setExpandedTools((prev) => ({ ...prev, [t.id]: !open }))}
                          style={styles.toolBox}
                        >
                          <Text style={styles.toolTitle}>
                            {open ? "▾" : "▸"} tool: {t.name}
                          </Text>
                          {open ? (
                            <View style={{ gap: 4, marginTop: 4 }}>
                              {t.args ? <Text style={styles.toolMono}>{t.args}</Text> : null}
                              {t.result ? <Text style={styles.toolResult}>{t.result}</Text> : null}
                            </View>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                <View style={styles.bubbleFooter}>
                  <Text style={[styles.timeText, isUser && styles.userTimeText]}>
                    {item.status === "sending" ? "mengirim…" : fmtAgo(item.at)}
                  </Text>
                  {item.error ? <Text style={styles.errSmall}>{item.error}</Text> : null}
                </View>
              </View>
            </View>
          );
        }}
        ListFooterComponent={
          isWaiting ? (
            <View style={styles.typingRow}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={styles.typingText}>Asisten sedang memproses…</Text>
            </View>
          ) : undefined
        }
      />

      {sendMut.error ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xs }}>
          <ErrorBanner message={sendMut.error.message} />
        </View>
      ) : null}

      <View style={[styles.composer, { paddingBottom: Math.max(spacing.md, insets.bottom + spacing.xs) }]}>
        <View style={styles.composerRow}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Tulis pesan ke asisten…"
            placeholderTextColor={colors.textDim}
            multiline
            maxLength={8000}
          />
          <ActionButton
            label="Kirim"
            tone="primary"
            compact
            onPress={handleSend}
            disabled={!draft.trim()}
            loading={sendMut.isPending}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { padding: spacing.xxl, alignItems: "center" },
  paneHeader: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderColor: colors.border },
  paneTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  messages: { ...contentWidth.reading, padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xl },
  bubbleWrap: { flexDirection: "row", width: "100%" },
  alignRight: { justifyContent: "flex-end" },
  alignLeft: { justifyContent: "flex-start" },
  bubble: {
    maxWidth: "86%",
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 6,
  },
  userBubble: {
    backgroundColor: colors.accent,
    borderBottomRightRadius: 4,
  },
  asstBubble: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 4,
  },
  msgText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  userMsgText: { color: colors.accentText, fontWeight: "500" },
  bubbleFooter: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 6 },
  timeText: { color: colors.textDim, fontSize: 10 },
  userTimeText: { color: "rgba(10,31,20,0.65)" },
  errSmall: { color: colors.danger, fontSize: 11 },
  systemCard: { backgroundColor: colors.surfaceElevated, gap: 6 },
  systemText: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  toolsWrap: { gap: 6, marginTop: 4 },
  toolBox: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    padding: spacing.sm,
  },
  toolTitle: { color: colors.info, fontSize: 11, fontWeight: "700" },
  toolMono: { color: colors.textMuted, fontSize: 11, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  toolResult: { color: colors.textDim, fontSize: 11, lineHeight: 16 },
  typingRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingTop: spacing.sm },
  typingText: { color: colors.textMuted, fontSize: 12 },
  composer: {
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  composerRow: { ...contentWidth.reading, flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    color: colors.text,
    fontSize: 14,
  },
});
