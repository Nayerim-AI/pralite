import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { ChatConversation, type ChatTarget } from "@/components/ChatConversation";
import { CHANNEL_LABEL, fmtAgo, fmtUsd } from "@/components/format";
import { SplitView } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useLayout, useSelection } from "@/hooks/useLayout";
import { useMe } from "@/hooks/useMe";
import { useActiveServer } from "@/store/servers";
import { colors, radii, spacing } from "@/theme/tokens";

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
    split && selected?.sessionId === sessionId ? styles.activeCard : undefined;

  const memberSpaces = !isOwner && me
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
    <View style={styles.screen}>
      <View style={styles.topControls}>
        <TextInput
          style={styles.searchInput}
          value={queryText}
          onChangeText={setQueryText}
          placeholder="Cari isi percakapan…"
          placeholderTextColor={colors.textDim}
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
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{item.label}</Text>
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
        <FlatList
          data={searchQuery.data ?? []}
          keyExtractor={(item, idx) => `${item.session_id}-${item.at}-${idx}`}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <EmptyState
              title={searchQuery.isLoading ? "Mencari…" : "Tidak ditemukan"}
              description={`Tidak ada hasil chat untuk "${trimmedQ}".`}
            />
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => openChat({ sessionId: item.session_id, title: item.chat?.name })}>
              <Card style={activeStyle(item.session_id)}>
                <View style={styles.rowBetween}>
                  <Badge label={item.chat?.name ?? item.channel ?? "chat"} tone="info" />
                  <Text style={styles.dim}>{fmtAgo(item.at)}</Text>
                </View>
                <Text style={styles.preview} numberOfLines={3}>
                  {item.snip.replace(/[\u0001\u0002]/g, "")}
                </Text>
              </Card>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={sessionsQuery.data?.sessions ?? []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void sessionsQuery.refetch()}
              tintColor={colors.accent}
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
                    <Text style={styles.name} numberOfLines={1}>
                      {item.chat.name}
                    </Text>
                  </View>
                  <Text style={styles.dim}>{fmtAgo(item.last_at)}</Text>
                </View>
                {item.last?.text ? (
                  <Text style={styles.preview} numberOfLines={2}>
                    {item.last.role === "user" ? "Kamu: " : ""}
                    {item.last.text}
                  </Text>
                ) : null}
                <View style={styles.metaRow}>
                  <Text style={styles.dim}>{item.n} pesan</Text>
                  {isOwner ? (
                    <>
                      <Text style={styles.dim}>·</Text>
                      <Text style={styles.dim}>{fmtUsd(item.cost)}</Text>
                    </>
                  ) : null}
                  {item.model ? (
                    <>
                      <Text style={styles.dim}>·</Text>
                      <Text style={styles.dim} numberOfLines={1}>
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
  screen: { flex: 1, backgroundColor: colors.bg },
  topControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  searchInput: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    color: colors.text,
    fontSize: 13,
  },
  chipsWrap: { maxHeight: 48, flexGrow: 0, flexShrink: 0 },
  chips: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs, alignItems: "center" },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: colors.accent },
  list: { padding: spacing.lg, paddingTop: spacing.xs, gap: spacing.sm },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  activeCard: { borderColor: colors.accent },
  rowGap: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flex: 1 },
  name: { color: colors.text, fontSize: 14, fontWeight: "600", flex: 1 },
  preview: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  dim: { color: colors.textDim, fontSize: 11 },
});
