import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fmtTokens, fmtUsd, GOAL_STATUS_LABEL } from "@/components/format";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner, type Tone } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";
import { colors, radii, spacing } from "@/theme/tokens";

type FilterKey = "all" | "active" | "attention" | "done";

function statusTone(status: string): Tone {
  if (status === "active" || status === "done") return "accent";
  if (status === "failed" || status === "budget_exhausted") return "danger";
  if (status === "needs_review" || status === "waiting" || status === "paused") return "warn";
  return "neutral";
}

export default function GoalsScreen() {
  const api = useApi();
  const server = useActiveServer();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [filter, setFilter] = useState<FilterKey>("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [criteria, setCriteria] = useState("");
  const [checkCmd, setCheckCmd] = useState("");
  const [profile, setProfile] = useState("");
  const [formErr, setFormErr] = useState<string | null>(null);

  const { data, isRefetching, error, refetch } = useQuery({
    queryKey: ["state", server?.id],
    queryFn: () => api!.state(),
    enabled: !!api,
    refetchInterval: 20_000,
  });

  const goalMut = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "pause" | "resume" }) => api!.goalAction(id, action),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["state", server?.id] }),
  });

  const createMut = useMutation({
    mutationFn: () =>
      api!.goalCreate({
        title: title.trim(),
        criteria: criteria.trim() || undefined,
        check_cmd: checkCmd.trim() || undefined,
        profile: profile || undefined,
      }),
    onSuccess: (created) => {
      setModalOpen(false);
      setTitle("");
      setCriteria("");
      setCheckCmd("");
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
      router.push({ pathname: "/goal/[goalId]", params: { goalId: created.id } });
    },
    onError: (e) => setFormErr(e instanceof Error ? e.message : "Gagal membuat goal"),
  });

  const workerProfiles = (data?.profiles ?? []).filter((p) => p.mode !== "chat");
  const goals = (data?.goals ?? []).filter((g) => {
    if (filter === "active") return g.status === "active" || g.status === "waiting";
    if (filter === "attention") return ["needs_review", "failed", "budget_exhausted", "paused"].includes(g.status);
    if (filter === "done") return g.status === "done" || g.status === "cancelled";
    return true;
  });

  return (
    <View style={styles.screen}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        style={styles.chipsWrap}
      >
        {(
          [
            ["all", "Semua"],
            ["active", "Berjalan"],
            ["attention", "Perlu Aksi"],
            ["done", "Selesai"],
          ] as [FilterKey, string][]
        ).map(([k, label]) => (
          <Pressable
            key={k}
            onPress={() => setFilter(k)}
            style={[styles.chip, filter === k && styles.chipActive]}
          >
            <Text style={[styles.chipText, filter === k && styles.chipTextActive]}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {error ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xs }}>
          <ErrorBanner message={error.message} onRetry={() => void refetch()} />
        </View>
      ) : null}

      <FlatList
        data={goals}
        keyExtractor={(g) => g.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={colors.accent} />
        }
        ListEmptyComponent={
          <EmptyState
            title="Tidak ada goal"
            description="Tekan + di kanan bawah untuk membuat goal baru untuk agen worker."
          />
        }
        renderItem={({ item }) => {
          const total = item.progress?.total ?? 0;
          const closed = item.progress?.closed ?? 0;
          const pct = total > 0 ? Math.min(100, Math.round((closed / total) * 100)) : 0;
          return (
            <Pressable
              onPress={() => router.push({ pathname: "/goal/[goalId]", params: { goalId: item.id } })}
            >
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.title} numberOfLines={2}>
                    {item.title}
                  </Text>
                  <Badge label={GOAL_STATUS_LABEL[item.status] ?? item.status} tone={statusTone(item.status)} />
                </View>

                {total > 0 ? (
                  <View style={styles.progressWrap}>
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${pct}%` }]} />
                    </View>
                    <Text style={styles.dim}>
                      {closed}/{total} langkah ({pct}%)
                    </Text>
                  </View>
                ) : null}

                <View style={styles.metaRow}>
                  {item.profile ? <Badge label={item.profile} /> : null}
                  <Text style={styles.dim}>
                    {fmtTokens(item.used_tokens)}/{fmtTokens(item.budget_tokens)} tok · {fmtUsd(item.used_cost_usd)}
                  </Text>
                </View>

                {item.last_error ? (
                  <Text style={styles.errText} numberOfLines={2}>
                    {item.last_error}
                  </Text>
                ) : null}

                <View style={styles.actions}>
                  {item.status === "active" ? (
                    <ActionButton
                      label="Jeda"
                      compact
                      onPress={() => goalMut.mutate({ id: item.id, action: "pause" })}
                    />
                  ) : null}
                  {item.status === "paused" || item.status === "waiting" || item.status === "failed" ? (
                    <ActionButton
                      label="Lanjutkan"
                      compact
                      tone="primary"
                      onPress={() => goalMut.mutate({ id: item.id, action: "resume" })}
                    />
                  ) : null}
                </View>
              </Card>
            </Pressable>
          );
        }}
      />

      <Pressable
        onPress={() => {
          setFormErr(null);
          setModalOpen(true);
        }}
        style={styles.fab}
      >
        <Text style={styles.fabText}>+</Text>
      </Pressable>

      <Modal visible={modalOpen} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) }]}>
            <Text style={styles.modalTitle}>Goal Baru</Text>
            <TextInput
              style={styles.input}
              value={title}
              onChangeText={setTitle}
              placeholder="Judul goal (mis. Tambah endpoint export CSV)"
              placeholderTextColor={colors.textDim}
            />
            <TextInput
              style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]}
              value={criteria}
              onChangeText={setCriteria}
              placeholder="Kriteria selesai (opsional)"
              placeholderTextColor={colors.textDim}
              multiline
            />
            <TextInput
              style={styles.input}
              value={checkCmd}
              onChangeText={setCheckCmd}
              placeholder="Perintah cek, mis. bun test (opsional)"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
            />
            {workerProfiles.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.dim}>Profile Worker</Text>
                <View style={styles.presetRow}>
                  {workerProfiles.map((p) => (
                    <Pressable
                      key={p.name}
                      onPress={() => setProfile(profile === p.name ? "" : p.name)}
                      style={[styles.chip, profile === p.name && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, profile === p.name && styles.chipTextActive]}>{p.name}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
            {formErr ? <ErrorBanner message={formErr} /> : null}
            <View style={styles.modalActions}>
              <ActionButton label="Batal" onPress={() => setModalOpen(false)} />
              <ActionButton
                label="Mulai Goal"
                tone="primary"
                loading={createMut.isPending}
                onPress={() => {
                  if (!title.trim()) {
                    setFormErr("Judul goal wajib diisi.");
                    return;
                  }
                  createMut.mutate();
                }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  chipsWrap: { maxHeight: 48, flexGrow: 0 },
  chips: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs, alignItems: "center" },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: colors.accent },
  list: { padding: spacing.lg, paddingTop: spacing.xs, gap: spacing.sm, paddingBottom: 92 },
  rowBetween: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  title: { color: colors.text, fontSize: 15, fontWeight: "600", flex: 1 },
  progressWrap: { gap: 4 },
  progressTrack: {
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceElevated,
    overflow: "hidden",
  },
  progressFill: { height: "100%", backgroundColor: colors.accent },
  metaRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  dim: { color: colors.textDim, fontSize: 11 },
  errText: { color: colors.danger, fontSize: 12 },
  actions: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.xs },
  fab: {
    position: "absolute",
    right: spacing.xl,
    bottom: spacing.xl,
    width: 54,
    height: 54,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  fabText: { color: colors.accentText, fontSize: 28, fontWeight: "700", lineHeight: 30 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  modalCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    borderTopWidth: 1,
    borderColor: colors.borderStrong,
    padding: spacing.xl,
    gap: spacing.md,
  },
  modalTitle: { color: colors.text, fontSize: 17, fontWeight: "700" },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 14,
  },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm },
});
