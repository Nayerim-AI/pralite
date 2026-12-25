import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { fmtAgo, GOAL_STATUS_LABEL } from "@/components/format";
import { Sheet } from "@/components/layout";
import { Badge, Card, EmptyState, SectionLabel } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useMe } from "@/hooks/useMe";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";

export function GlobalSearchSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const q = query.trim();

  const isOwner = !me || me.role === "owner";
  const canGoals = isOwner || !!me?.scopes.goals;
  const enabled = visible && !!api && q.length >= 2;

  const chatQuery = useQuery({
    queryKey: ["gsearch-chat", server?.id, q],
    queryFn: () => api!.chatSearch(q),
    enabled,
  });

  const itemsQuery = useQuery({
    queryKey: ["assistant-items", server?.id, ""],
    queryFn: () => api!.assistantItems(),
    enabled: visible && !!api,
  });

  const stateQuery = useQuery({
    queryKey: ["state", server?.id],
    queryFn: () => api!.state(),
    enabled: visible && !!api && canGoals,
  });

  const fsQuery = useQuery({
    queryKey: ["gsearch-fs", server?.id, q],
    queryFn: () => api!.fsSearch(q, "files"),
    enabled: enabled && isOwner,
  });

  const lower = q.toLowerCase();
  const matchedGoals =
    q.length >= 2
      ? (stateQuery.data?.goals ?? []).filter((g) => g.title.toLowerCase().includes(lower)).slice(0, 5)
      : [];
  const allAgenda = [
    ...(itemsQuery.data?.reminders ?? []),
    ...(itemsQuery.data?.todos ?? []),
    ...(itemsQuery.data?.notes ?? []),
  ];
  const matchedAgenda =
    q.length >= 2
      ? allAgenda.filter((it) => `${it.title} ${it.body ?? ""} ${it.tags ?? ""}`.toLowerCase().includes(lower)).slice(0, 6)
      : [];
  const matchedChats = (chatQuery.data ?? []).slice(0, 6);
  const matchedFiles = (fsQuery.data?.matches ?? []).slice(0, 6);

  const isSearching = enabled && (chatQuery.isFetching || (isOwner && fsQuery.isFetching));
  const totalHits = matchedGoals.length + matchedAgenda.length + matchedChats.length + matchedFiles.length;

  return (
    <Sheet visible={visible} title="Pencarian Cepat" onClose={onClose}>
      <TextInput
        style={[
          styles.input,
          { backgroundColor: palette.bg, borderColor: palette.borderStrong, color: palette.text },
        ]}
        value={query}
        onChangeText={setQuery}
        placeholder="Cari chat, agenda, goal, atau file workspace…"
        placeholderTextColor={palette.textDim}
        autoFocus
      />

      {q.length < 2 ? (
        <Text style={[styles.hint, { color: palette.textMuted }]}>Ketik minimal 2 huruf untuk mencari lintas modul.</Text>
      ) : isSearching && totalHits === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator color={palette.accent} />
        </View>
      ) : totalHits === 0 ? (
        <EmptyState title="Tidak ditemukan" description={`Tidak ada hasil untuk "${q}".`} />
      ) : (
        <View style={styles.results}>
          {matchedGoals.length > 0 ? (
            <>
              <SectionLabel>Goals</SectionLabel>
              {matchedGoals.map((g) => (
                <Pressable
                  key={g.id}
                  onPress={() => {
                    onClose();
                    router.push({ pathname: "/goal/[goalId]", params: { goalId: g.id } });
                  }}
                >
                  <Card style={styles.hitCard}>
                    <Text style={[styles.hitTitle, { color: palette.text }]} numberOfLines={1}>
                      {g.title}
                    </Text>
                    <Badge label={GOAL_STATUS_LABEL[g.status] ?? g.status} tone="accent" />
                  </Card>
                </Pressable>
              ))}
            </>
          ) : null}

          {matchedChats.length > 0 ? (
            <>
              <SectionLabel>Chat</SectionLabel>
              {matchedChats.map((c, idx) => (
                <Pressable
                  key={`${c.session_id}-${idx}`}
                  onPress={() => {
                    onClose();
                    router.push({
                      pathname: "/chat/[sessionId]",
                      params: { sessionId: c.session_id, title: c.chat?.name },
                    });
                  }}
                >
                  <Card>
                    <View style={styles.rowBetween}>
                      <Badge label={c.chat?.name ?? c.channel ?? "chat"} tone="info" />
                      <Text style={[styles.dim, { color: palette.textDim }]}>{fmtAgo(c.at)}</Text>
                    </View>
                    <Text style={[styles.snip, { color: palette.textMuted }]} numberOfLines={2}>
                      {c.snip.replace(/[\u0001\u0002]/g, "")}
                    </Text>
                  </Card>
                </Pressable>
              ))}
            </>
          ) : null}

          {matchedAgenda.length > 0 ? (
            <>
              <SectionLabel>Agenda & Catatan</SectionLabel>
              {matchedAgenda.map((it) => (
                <Pressable
                  key={it.id}
                  onPress={() => {
                    onClose();
                    router.push("/(tabs)/asisten");
                  }}
                >
                  <Card style={styles.hitCard}>
                    <Text style={[styles.hitTitle, { color: palette.text }]} numberOfLines={1}>
                      {it.title}
                    </Text>
                    <Badge label={it.kind} tone="neutral" />
                  </Card>
                </Pressable>
              ))}
            </>
          ) : null}

          {matchedFiles.length > 0 ? (
            <>
              <SectionLabel>File Workspace</SectionLabel>
              {matchedFiles.map((f, idx) => (
                <Pressable
                  key={`${f.path}-${idx}`}
                  onPress={() => {
                    onClose();
                    router.push({ pathname: "/workspace", params: { file: f.path } });
                  }}
                >
                  <Card style={styles.hitCard}>
                    <Text style={[styles.hitTitle, { color: palette.accent }]} numberOfLines={1}>
                      {f.path}
                    </Text>
                  </Card>
                </Pressable>
              ))}
            </>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
  },
  hint: { fontSize: 12 },
  center: { paddingVertical: spacing.xl, alignItems: "center" },
  results: { gap: spacing.xs },
  hitCard: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  hitTitle: { fontSize: 13, fontWeight: "600", flex: 1 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  snip: { fontSize: 12, lineHeight: 17 },
  dim: { fontSize: 11 },
});
