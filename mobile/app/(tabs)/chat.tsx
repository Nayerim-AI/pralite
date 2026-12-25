import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { ChatConversation, type ChatTarget } from "@/components/ChatConversation";
import { CHANNEL_LABEL, fmtAgo, fmtUsd } from "@/components/format";
import { SplitView } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useApi } from "@/hooks/useApi";
import { useLayout, useSelection } from "@/hooks/useLayout";
import { useMe } from "@/hooks/useMe";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";

const OWNER_CHANNELS = [
  { id: "", label: "Semua" },
  { id: "dashboard", label: "Dashboard" },
  { id: "mobile", label: "Mobile" },
  { id: "telegram", label: "Telegram" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "whatsapp_group", label: "WA Grup" },
  { id: "discord", label: "Discord" },
  { id: "cli", label: "Terminal" },
];

export default function ChatScreen() {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const router = useRouter();

  const isOwner = !me || me.role === "owner";
  const [channel, setChannel] = useState("");
  const [spaceChatId, setSpaceChatId] = useState<string>("");
  const [queryText, setQueryText] = useState("");
  const trimmedQ = queryText.trim();

  const { split } = useLayout();
  const [selected, select] = useSelection<ChatTarget>();
  const openChat = (target: ChatTarget) =>
    split ? select(target) : router.push({ pathname: "/chat/[sessionId]", params: { ...target } });
  const activeStyle = (sessionId: string) =>
    split && selected?.sessionId === sessionId ? { borderColor: palette.accent } : undefined;

  const memberSpaces =
    !isOwner && me
      ? [
          { id: "", label: "Semua" },
          ...(me.scopes.personalSpace ? [{ id: `usr:${me.id}`, label: "Pribadi" }] : []),
          ...me.scopes.groups.map((g) => ({ id: g.id, label: g.name || g.id })),
        ]
      : [];

  const defaultNewChatId = isOwner
    ? "web"
    : spaceChatId || (me?.scopes.personalSpace ? `usr:${me.id}` : (me?.scopes.groups[0]?.id ?? "web"));

  const sessionsQuery = useQuery({
    queryKey: ["chat-sessions", server?.id, channel, spaceChatId],
    queryFn: () =>
      api!.chatSessions({
        channel: isOwner && channel ? channel : undefined,
        chat: !isOwner && spaceChatId ? spaceChatId : undefined,
        limit: 80,
      }),
    enabled: !!api && !trimmedQ,
    refetchInterval: 15_000,
  });

  const searchQuery = useQuery({
    queryKey: ["chat-search", server?.id, trimmedQ],
    queryFn: () => api!.chatSearch(trimmedQ),
    enabled: !!api && trimmedQ.length >= 2,
  });

  const isRefreshing = sessionsQuery.isRefetching || searchQuery.isRefetching;
  const err = trimmedQ.length >= 2 ? searchQuery.error : sessionsQuery.error;

  const list = (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
      <View style={styles.topControls}>
        <TextInput
          style={[
            styles.searchInput,
            { backgroundColor: palette.surface, borderColor: palette.border, color: palette.text },
          ]}
          value={queryText}
          onChangeText={setQueryText}
          placeholder="Cari isi percakapan…"
          placeholderTextColor={palette.textDim}
          clearButtonMode="while-editing"
        />
        <ActionButton
          label="+ Baru"
          tone="primary"
          compact
          onPress={() => openChat({ sessionId: "new", chatId: defaultNewChatId })}
        />
      </View>

      {!trimmedQ ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          style={styles.chipsWrap}
        >
          {(isOwner ? OWNER_CHANNELS : memberSpaces).map((item) => {
            const active = isOwner ? channel === item.id : spaceChatId === item.id;
            return (
              <Pressable
                key={item.id || "all"}
                onPress={() => (isOwner ? setChannel(item.id) : setSpaceChatId(item.id))}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? palette.accentDim : palette.surface,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {err ? (
        <View style={{ paddingHorizontal: spacing.lg, marginBottom: spacing.sm }}>
          <ErrorBanner message={err.message} onRetry={() => void sessionsQuery.refetch()} />
        </View>
      ) : null}

      {trimmedQ.length >= 2 ? (
        searchQuery.isLoading ? (
          <View style={styles.list}>
            <SkeletonList count={4} />
          </View>
        ) : (
          <FlatList
            data={searchQuery.data ?? []}
            keyExtractor={(item, idx) => `${item.session_id}-${item.at}-${idx}`}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <EmptyState title="Tidak ditemukan" description={`Tidak ada hasil chat untuk "${trimmedQ}".`} />
            }
            renderItem={({ item }) => (
              <Pressable onPress={() => openChat({ sessionId: item.session_id, title: item.chat?.name })}>
                <Card style={activeStyle(item.session_id)}>
                  <View style={styles.rowBetween}>
                    <Badge label={item.chat?.name ?? item.channel ?? "chat"} tone="info" />
                    <Text style={[styles.dim, { color: palette.textDim }]}>{fmtAgo(item.at)}</Text>
                  </View>
                  <Text style={[styles.preview, { color: palette.textMuted }]} numberOfLines={3}>
                    {item.snip.replace(/[\u0001\u0002]/g, "")}
                  </Text>
                </Card>
              </Pressable>
            )}
          />
        )
      ) : sessionsQuery.isLoading && !sessionsQuery.data ? (
        <View style={styles.list}>
          <SkeletonList count={5} />
        </View>
      ) : (
        <FlatList
          data={sessionsQuery.data?.sessions ?? []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void sessionsQuery.refetch()}
              tintColor={palette.accent}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title="Belum ada sesi chat"
              description="Tekan + Baru untuk mulai mengobrol langsung dengan asisten."
            />
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => openChat({ sessionId: item.id, chatId: item.chat_id, title: item.chat.name })}>
              <Card style={activeStyle(item.id)}>
                <View style={styles.rowBetween}>
                  <View style={styles.rowGap}>
                    <Badge
                      label={CHANNEL_LABEL[item.channel] ?? item.channel}
                      tone={item.open ? "accent" : "neutral"}
                    />
                    <Text style={[styles.name, { color: palette.text }]} numberOfLines={1}>
                      {item.chat.name}
                    </Text>
                  </View>
                  <Text style={[styles.dim, { color: palette.textDim }]}>{fmtAgo(item.last_at)}</Text>
                </View>
                {item.last?.text ? (
                  <Text style={[styles.preview, { color: palette.textMuted }]} numberOfLines={2}>
                    {item.last.role === "user" ? "Kamu: " : ""}
                    {item.last.text}
                  </Text>
                ) : null}
                <View style={styles.metaRow}>
                  <Text style={[styles.dim, { color: palette.textDim }]}>{item.n} pesan</Text>
                  {isOwner ? (
                    <>
                      <Text style={[styles.dim, { color: palette.textDim }]}>·</Text>
                      <Text style={[styles.dim, { color: palette.textDim }]}>{fmtUsd(item.cost)}</Text>
                    </>
                  ) : null}
                  {item.model ? (
                    <>
                      <Text style={[styles.dim, { color: palette.textDim }]}>·</Text>
                      <Text style={[styles.dim, { color: palette.textDim }]} numberOfLines={1}>
                        {item.model}
                      </Text>
                    </>
                  ) : null}
                </View>
              </Card>
            </Pressable>
          )}
        />
      )}
    </View>
  );

  return (
    <SplitView
      list={list}
      detail={
        selected ? (
          <ChatConversation
            key={`${selected.sessionId}/${selected.chatId}`}
            {...selected}
            embedded
            onOpened={select}
          />
        ) : (
          <EmptyState title="Pilih percakapan" description="Percakapan yang dipilih di kiri terbuka di sini." />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    fontSize: 13,
  },
  chipsWrap: { maxHeight: 48, flexGrow: 0, flexShrink: 0 },
  chips: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs, alignItems: "center" },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: "600" },
  list: { padding: spacing.lg, paddingTop: spacing.xs, gap: spacing.sm },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  rowGap: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flex: 1 },
  name: { fontSize: 14, fontWeight: "600", flex: 1 },
  preview: { fontSize: 13, lineHeight: 19 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  dim: { fontSize: 11 },
});
