import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { fmtTokens, fmtUsd, GOAL_STATUS_LABEL } from "@/components/format";
import { GoalDetail } from "@/components/GoalDetail";
import { Sheet, SplitView } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner, type Tone } from "@/components/ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { useApi } from "@/hooks/useApi";
import { useLayout, useSelection } from "@/hooks/useLayout";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";

type FilterKey = "all" | "active" | "attention" | "done";

const GOAL_TEMPLATES = [
  {
    label: "Audit & Fix Bug",
    criteria: "Temukan akar masalah, perbaiki bug secara bersih, dan pastikan seluruh unit test lulus.",
    checkCmd: "bun test",
  },
  {
    label: "Riset & Ringkas",
    criteria: "Telusuri codebase/dokumen terkait dan tulis ringkasan temuan beserta rekomendasi konkret.",
    checkCmd: "",
  },
  {
    label: "Refactor Modul",
    criteria: "Rapikan struktur modul tanpa mengubah perilaku publik, pastikan typecheck & test tetap hijau.",
    checkCmd: "bunx tsc --noEmit && bun test",
  },
];

function statusTone(status: string): Tone {
  if (status === "active" || status === "done") return "accent";
  if (status === "failed" || status === "budget_exhausted") return "danger";
  if (status === "needs_review" || status === "waiting" || status === "paused") return "warn";
  return "neutral";
}

export default function GoalsScreen() {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const routeParams = useLocalSearchParams<{ create?: string }>();

  const { split } = useLayout();
  const [selectedId, select] = useSelection<string>();
  const openGoal = (goalId: string) =>
    split ? select(goalId) : router.push({ pathname: "/goal/[goalId]", params: { goalId } });

  const [filter, setFilter] = useState<FilterKey>("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [criteria, setCriteria] = useState("");
  const [checkCmd, setCheckCmd] = useState("");
  const [profile, setProfile] = useState("");
  const [formErr, setFormErr] = useState<string | null>(null);

  useEffect(() => {
    if (routeParams.create === "1") {
      setFormErr(null);
      setModalOpen(true);
      router.setParams({ create: undefined });
    }
  }, [routeParams.create, router]);

  const { data, isLoading, isRefetching, error, refetch } = useQuery({
    queryKey: ["state", server?.id],
    queryFn: () => api!.state(),
    enabled: !!api,
    refetchInterval: 20_000,
  });

  const goalMut = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "pause" | "resume" }) => api!.goalAction(id, action),
    onSuccess: (_r, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
      toast.show({ message: vars.action === "pause" ? "Goal dijeda" : "Goal dilanjutkan", tone: "accent" });
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Aksi gagal", tone: "danger" }),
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
      toast.show({ message: "Goal baru dimulai", tone: "accent" });
      openGoal(created.id);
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

  const list = (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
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
        ).map(([k, label]) => {
          const active = filter === k;
          return (
            <Pressable
              key={k}
              onPress={() => setFilter(k)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? palette.accentDim : palette.surface,
                  borderColor: active ? palette.accent : palette.border,
                },
              ]}
            >
              <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>{label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {error ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xs }}>
          <ErrorBanner message={error.message} onRetry={() => void refetch()} />
        </View>
      ) : null}

      {isLoading && !data ? (
        <View style={styles.list}>
          <SkeletonList count={4} />
        </View>
      ) : (
        <FlatList
          data={goals}
          keyExtractor={(g) => g.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={palette.accent} />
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
              <Pressable onPress={() => openGoal(item.id)}>
                <Card style={split && selectedId === item.id ? { borderColor: palette.accent } : undefined}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.title, { color: palette.text }]} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <Badge label={GOAL_STATUS_LABEL[item.status] ?? item.status} tone={statusTone(item.status)} />
                  </View>

                  {total > 0 ? (
                    <View style={styles.progressWrap}>
                      <View style={[styles.progressTrack, { backgroundColor: palette.surfaceElevated }]}>
                        <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: palette.accent }]} />
                      </View>
                      <Text style={[styles.dim, { color: palette.textDim }]}>
                        {closed}/{total} langkah ({pct}%)
                      </Text>
                    </View>
                  ) : null}

                  <View style={styles.metaRow}>
                    {item.profile ? <Badge label={item.profile} /> : null}
                    <Text style={[styles.dim, { color: palette.textDim }]}>
                      {fmtTokens(item.used_tokens)}/{fmtTokens(item.budget_tokens)} tok · {fmtUsd(item.used_cost_usd)}
                    </Text>
                  </View>

                  {item.last_error ? (
                    <Text style={[styles.errText, { color: palette.danger }]} numberOfLines={2}>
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
      )}

      <Pressable
        onPress={() => {
          setFormErr(null);
          setModalOpen(true);
        }}
        style={[styles.fab, { backgroundColor: palette.accent }]}
        accessibilityLabel="Buat goal baru"
        accessibilityRole="button"
      >
        <Text style={[styles.fabText, { color: palette.accentText }]}>+</Text>
      </Pressable>

      <Sheet visible={modalOpen} title="Goal Baru" onClose={() => setModalOpen(false)}>
        <View style={{ gap: 6 }}>
          <Text style={[styles.dim, { color: palette.textDim }]}>Template Cepat</Text>
          <View style={styles.presetRow}>
            {GOAL_TEMPLATES.map((tpl) => (
              <Pressable
                key={tpl.label}
                onPress={() => {
                  setCriteria(tpl.criteria);
                  setCheckCmd(tpl.checkCmd);
                }}
                style={[styles.chip, { backgroundColor: palette.bg, borderColor: palette.border }]}
              >
                <Text style={[styles.chipText, { color: palette.textMuted }]}>{tpl.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: palette.bg, borderColor: palette.borderStrong, color: palette.text },
          ]}
          value={title}
          onChangeText={setTitle}
          placeholder="Judul goal (mis. Tambah endpoint export CSV)"
          placeholderTextColor={palette.textDim}
        />
        <TextInput
          style={[
            styles.input,
            {
              minHeight: 72,
              textAlignVertical: "top",
              backgroundColor: palette.bg,
              borderColor: palette.borderStrong,
              color: palette.text,
            },
          ]}
          value={criteria}
          onChangeText={setCriteria}
          placeholder="Kriteria selesai (opsional)"
          placeholderTextColor={palette.textDim}
          multiline
        />
        <TextInput
          style={[
            styles.input,
            { backgroundColor: palette.bg, borderColor: palette.borderStrong, color: palette.text },
          ]}
          value={checkCmd}
          onChangeText={setCheckCmd}
          placeholder="Perintah cek, mis. bun test (opsional)"
          placeholderTextColor={palette.textDim}
          autoCapitalize="none"
        />
        {workerProfiles.length > 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={[styles.dim, { color: palette.textDim }]}>Profile Worker</Text>
            <View style={styles.presetRow}>
              {workerProfiles.map((p) => {
                const active = profile === p.name;
                return (
                  <Pressable
                    key={p.name}
                    onPress={() => setProfile(active ? "" : p.name)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? palette.accentDim : palette.bg,
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>
                      {p.name}
                    </Text>
                  </Pressable>
                );
              })}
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
      </Sheet>
    </View>
  );

  return (
    <SplitView
      list={list}
      detail={
        selectedId ? (
          <GoalDetail key={selectedId} goalId={selectedId} embedded />
        ) : (
          <EmptyState title="Pilih goal" description="Hasil, proses, dan riwayat goal yang dipilih terbuka di sini." />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  chipsWrap: { maxHeight: 48, flexGrow: 0, flexShrink: 0 },
  chips: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs, alignItems: "center" },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: "600" },
  list: { padding: spacing.lg, paddingTop: spacing.xs, gap: spacing.sm, paddingBottom: 92 },
  rowBetween: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  title: { fontSize: 15, fontWeight: "600", flex: 1 },
  progressWrap: { gap: 4 },
  progressTrack: {
    height: 6,
    borderRadius: radii.full,
    overflow: "hidden",
  },
  progressFill: { height: "100%" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  dim: { fontSize: 11 },
  errText: { fontSize: 12 },
  actions: { flexDirection: "row", gap: spacing.xs, marginTop: spacing.xs },
  fab: {
    position: "absolute",
    right: spacing.xl,
    bottom: spacing.xl,
    width: 54,
    height: 54,
    borderRadius: radii.full,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  fabText: { fontSize: 28, fontWeight: "700", lineHeight: 30 },
  input: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
  },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm },
});
