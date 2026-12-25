import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import type { RunRecord } from "@/api/types";
import { FilePreviewModal, type FilePreviewData } from "@/components/content/FilePreviewModal";
import { MarkdownRenderer } from "@/components/content/MarkdownRenderer";
import { fmtAgo, fmtTokens, fmtUsd, GOAL_STATUS_LABEL } from "@/components/format";
import { SmartComposer } from "@/components/forms/SmartComposer";
import { Sheet } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner, SectionLabel, type Tone } from "@/components/ui";
import { ConfirmSheet } from "@/components/ui/ConfirmSheet";
import { useToast } from "@/components/ui/Toast";
import { RunInspectorSheet } from "@/features/goals/RunInspectorSheet";
import { useApi } from "@/hooks/useApi";
import { useDraft } from "@/store/drafts";
import { useActiveServer } from "@/store/servers";
import { useSseStore } from "@/store/sse";
import { useTheme } from "@/theme/ThemeContext";
import { contentWidth, radii, spacing } from "@/theme/tokens";
import { copyOrShareText } from "@/utils/clipboard";

type DetailTab = "hasil" | "proses" | "runs";

const BEAD_TONE: Record<string, Tone> = {
  in_progress: "info",
  open: "neutral",
  blocked: "danger",
  closed: "accent",
};

const BEAD_ORDER: Record<string, number> = {
  in_progress: 0,
  blocked: 1,
  open: 2,
  closed: 3,
};

const BUDGET_PRESETS = [
  { label: "+100k tok", tokens: 100_000 },
  { label: "+250k tok", tokens: 250_000 },
  { label: "+500k tok", tokens: 500_000 },
  { label: "+1M tok", tokens: 1_000_000 },
];

/** `embedded`: tampil di panel kanan tablet, jadi tidak menyentuh header layar. */
export function GoalDetail({ goalId, embedded = false }: { goalId: string; embedded?: boolean }) {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const toast = useToast();
  const queryClient = useQueryClient();
  const recentEvents = useSseStore((s) => s.recentEvents);

  const [tab, setTab] = useState<DetailTab>("hasil");
  const [instruction, setInstruction] = useDraft(`goal/${goalId}`);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [inspectedRun, setInspectedRun] = useState<RunRecord | null>(null);
  const [filePreview, setFilePreview] = useState<FilePreviewData | null>(null);

  const stateQuery = useQuery({
    queryKey: ["state", server?.id],
    queryFn: () => api!.state(),
    enabled: !!api,
  });

  const hasilQuery = useQuery({
    queryKey: ["goal-hasil", server?.id, goalId],
    queryFn: () => api!.goalHasil(goalId!),
    enabled: !!api && !!goalId,
  });

  const goal = stateQuery.data?.goals.find((g) => g.id === goalId);
  const beads = (stateQuery.data?.beads ?? [])
    .filter((b) => goal && (b.parent === goal.epic_id || b.id.startsWith(`${goal.epic_id}.`)))
    .sort((a, b) => (BEAD_ORDER[a.status] ?? 9) - (BEAD_ORDER[b.status] ?? 9));
  const runs = (stateQuery.data?.runs ?? []).filter((r) => r.goal_id === goalId);
  const goalEvents = recentEvents.filter((e) => e.goal_id === goalId).slice(0, 20);

  const actionMut = useMutation({
    mutationFn: (action: "pause" | "resume" | "cancel") => api!.goalAction(goalId!, action),
    onSuccess: (_r, action) => {
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
      toast.show({
        message: action === "pause" ? "Goal dijeda" : action === "resume" ? "Goal dilanjutkan" : "Goal dibatalkan",
        tone: action === "cancel" ? "warn" : "accent",
      });
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Aksi gagal", tone: "danger" }),
  });

  const budgetMut = useMutation({
    mutationFn: (nextTokens: number) => api!.goalAction(goalId!, "budget", { budget_tokens: nextTokens }),
    onSuccess: () => {
      setBudgetOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
      toast.show({ message: "Budget token diperbarui", tone: "accent" });
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Gagal menambah budget", tone: "danger" }),
  });

  const instructMut = useMutation({
    mutationFn: (text: string) => api!.goalInstruct(goalId!, text),
    onSuccess: () => {
      setInstruction("");
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
      toast.show({ message: "Instruksi dikirim ke agen", tone: "accent" });
    },
  });

  const beadMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api!.beadUpdate(id, { status }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
      toast.show("Status langkah diperbarui");
    },
  });

  const stopRunMut = useMutation({
    mutationFn: (runId: string) => api!.runStop(runId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
      toast.show({ message: "Run dihentikan", tone: "warn" });
    },
  });

  async function openOutputFile(path: string, mode: "file" | "diff") {
    if (!api) return;
    setFilePreview({ path, title: mode === "diff" ? `diff: ${path}` : path, content: "", isDiff: mode === "diff", loading: true });
    try {
      if (mode === "diff") {
        const res = await api.gitDiff(path);
        setFilePreview({
          path,
          title: `diff: ${path}`,
          content: res.binary ? "(File biner)" : res.diff || res.patch || "(Tidak ada perubahan diff)",
          isDiff: true,
        });
      } else {
        const res = await api.fsRead(path);
        setFilePreview({
          path,
          title: path,
          content: res.binary ? "(File biner — tidak dapat ditampilkan sebagai teks)" : res.content,
          isDiff: false,
        });
      }
    } catch (e) {
      setFilePreview({
        path,
        title: path,
        content: e instanceof Error ? e.message : "Gagal membuka file",
        isDiff: false,
      });
    }
  }

  const total = goal?.progress?.total ?? beads.length;
  const closed = goal?.progress?.closed ?? beads.filter((b) => b.status === "closed").length;
  const pct = total > 0 ? Math.min(100, Math.round((closed / total) * 100)) : 0;
  const hasilText = hasilQuery.data?.final || hasilQuery.data?.draft || "";

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={90}
    >
      {embedded ? null : <Stack.Screen options={{ title: goal?.title ?? goalId ?? "Detail Goal" }} />}

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={stateQuery.isRefetching || hasilQuery.isRefetching}
            onRefresh={() => {
              void stateQuery.refetch();
              void hasilQuery.refetch();
            }}
            tintColor={palette.accent}
          />
        }
      >
        {stateQuery.error ? <ErrorBanner message={stateQuery.error.message} onRetry={() => void stateQuery.refetch()} /> : null}

        {goal ? (
          <Card>
            <View style={styles.rowBetween}>
              <Text style={[styles.title, { color: palette.text }]}>{goal.title}</Text>
              <Badge
                label={GOAL_STATUS_LABEL[goal.status] ?? goal.status}
                tone={goal.status === "done" || goal.status === "active" ? "accent" : goal.status === "failed" ? "danger" : "warn"}
              />
            </View>
            {goal.criteria ? <Text style={[styles.muted, { color: palette.textMuted }]}>{goal.criteria}</Text> : null}
            {total > 0 ? (
              <View style={{ gap: 4 }}>
                <View style={[styles.track, { backgroundColor: palette.surfaceElevated }]}>
                  <View style={[styles.fill, { width: `${pct}%`, backgroundColor: palette.accent }]} />
                </View>
                <Text style={[styles.dim, { color: palette.textDim }]}>
                  {closed}/{total} langkah ({pct}%) · {fmtTokens(goal.used_tokens)}/{fmtTokens(goal.budget_tokens)} tok ·{" "}
                  {fmtUsd(goal.used_cost_usd)}
                </Text>
              </View>
            ) : null}
            {goal.last_error ? <Text style={[styles.errText, { color: palette.danger }]}>{goal.last_error}</Text> : null}
            <View style={styles.actions}>
              {goal.status === "active" ? (
                <ActionButton label="Jeda" compact onPress={() => actionMut.mutate("pause")} />
              ) : null}
              {["paused", "waiting", "failed", "budget_exhausted", "needs_review"].includes(goal.status) ? (
                <ActionButton label="Lanjutkan" compact tone="primary" onPress={() => actionMut.mutate("resume")} />
              ) : null}
              {goal.status !== "done" && goal.status !== "cancelled" ? (
                <ActionButton label="+ Budget" compact onPress={() => setBudgetOpen(true)} />
              ) : null}
              {goal.status !== "done" && goal.status !== "cancelled" ? (
                <ActionButton label="Batalkan" compact tone="danger" onPress={() => setConfirmCancel(true)} />
              ) : null}
            </View>
          </Card>
        ) : null}

        <View style={[styles.segment, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          {(
            [
              ["hasil", "Hasil"],
              ["proses", `Proses (${beads.length})`],
              ["runs", `Runs (${runs.length})`],
            ] as [DetailTab, string][]
          ).map(([k, label]) => (
            <Pressable
              key={k}
              onPress={() => setTab(k)}
              style={[styles.segBtn, tab === k && { backgroundColor: palette.surfaceElevated }]}
            >
              <Text style={[styles.segText, { color: tab === k ? palette.accent : palette.textMuted }]}>{label}</Text>
            </Pressable>
          ))}
        </View>

        {tab === "hasil" ? (
          <>
            {hasilText ? (
              <Card>
                <View style={styles.rowBetween}>
                  <Badge label={hasilQuery.data?.final ? "Hasil Akhir" : "Draf Terakhir"} tone="accent" />
                  <ActionButton
                    label="Salin"
                    compact
                    onPress={async () => {
                      const res = await copyOrShareText(hasilText, goal?.title ?? "Hasil Goal");
                      if (res === "copied") toast.show({ message: "Hasil disalin", tone: "accent" });
                    }}
                  />
                </View>
                <MarkdownRenderer content={hasilText} />
              </Card>
            ) : (
              <EmptyState title="Belum ada ringkasan hasil" description="Hasil kerja agen akan tampil di sini begitu tersedia." />
            )}

            {hasilQuery.data?.files && hasilQuery.data.files.length > 0 ? (
              <>
                <SectionLabel>{`File Output (${hasilQuery.data.files.length})`}</SectionLabel>
                {hasilQuery.data.files.map((f) => (
                  <Card key={f.path}>
                    <Pressable onPress={() => void openOutputFile(f.path, "file")}>
                      <Text style={[styles.mono, { color: palette.accent }]}>{f.path}</Text>
                    </Pressable>
                    <View style={styles.actions}>
                      <ActionButton label="Lihat Isi" compact onPress={() => void openOutputFile(f.path, "file")} />
                      <ActionButton label="Git Diff" compact onPress={() => void openOutputFile(f.path, "diff")} />
                    </View>
                  </Card>
                ))}
              </>
            ) : null}
          </>
        ) : null}

        {tab === "proses" ? (
          beads.length === 0 ? (
            <EmptyState title="Belum ada langkah (beads)" description="Planner akan memecah goal menjadi beberapa langkah kerja." />
          ) : (
            beads.map((b) => (
              <Card key={b.id}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.itemTitle, { color: palette.text }]}>{b.title}</Text>
                  <Badge label={b.status} tone={BEAD_TONE[b.status] ?? "neutral"} />
                </View>
                <Text style={[styles.dim, { color: palette.textDim }]}>{b.id}</Text>
                {b.description ? <Text style={[styles.muted, { color: palette.textMuted }]}>{b.description}</Text> : null}
                <View style={styles.actions}>
                  {b.status !== "closed" ? (
                    <ActionButton
                      label="Tandai Selesai"
                      compact
                      tone="primary"
                      onPress={() => beadMut.mutate({ id: b.id, status: "closed" })}
                    />
                  ) : (
                    <ActionButton
                      label="Buka Lagi"
                      compact
                      onPress={() => beadMut.mutate({ id: b.id, status: "open" })}
                    />
                  )}
                </View>
              </Card>
            ))
          )
        ) : null}

        {tab === "runs" ? (
          <>
            {runs.length === 0 ? (
              <EmptyState title="Belum ada riwayat run" />
            ) : (
              runs.map((r) => (
                <Pressable key={r.id} onPress={() => setInspectedRun(r)}>
                  <Card>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.itemTitle, { color: palette.text }]}>
                        {r.kind} · step {r.step}
                      </Text>
                      <Badge
                        label={r.status}
                        tone={r.status === "running" ? "info" : r.status === "done" ? "accent" : "danger"}
                      />
                    </View>
                    <Text style={[styles.dim, { color: palette.textDim }]}>
                      {r.provider}/{r.model} · {fmtTokens(r.tokens_in + r.tokens_out)} tok · {fmtUsd(r.cost_usd)} ·{" "}
                      {fmtAgo(r.started_at)}
                    </Text>
                    {r.error ? (
                      <Text style={[styles.errText, { color: palette.danger }]} numberOfLines={3}>
                        {r.error}
                      </Text>
                    ) : null}
                    <View style={styles.actions}>
                      <ActionButton label="Inspect Log" compact onPress={() => setInspectedRun(r)} />
                      {r.status === "running" ? (
                        <ActionButton label="Stop Run" compact tone="danger" onPress={() => stopRunMut.mutate(r.id)} />
                      ) : null}
                    </View>
                  </Card>
                </Pressable>
              ))
            )}
            {goalEvents.length > 0 ? (
              <>
                <SectionLabel>Event Live (SSE)</SectionLabel>
                {goalEvents.map((ev, idx) => (
                  <Card key={`${ev.ts}-${idx}`}>
                    <View style={styles.rowBetween}>
                      <Badge label={ev.type} tone="info" />
                      <Text style={[styles.dim, { color: palette.textDim }]}>{ev.ts.slice(11, 19)}</Text>
                    </View>
                  </Card>
                ))}
              </>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {instructMut.error ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xs }}>
          <ErrorBanner message={instructMut.error.message} />
        </View>
      ) : null}

      <SmartComposer
        value={instruction}
        onChangeText={setInstruction}
        onSend={() => {
          if (instruction.trim()) instructMut.mutate(instruction.trim());
        }}
        placeholder="Kirim instruksi ke agen goal ini…"
        sending={instructMut.isPending}
      />

      <ConfirmSheet
        visible={confirmCancel}
        title="Batalkan Goal?"
        message={`Goal "${goal?.title ?? goalId}" akan dihentikan dan ditandai dibatalkan.`}
        confirmLabel="Ya, Batalkan"
        loading={actionMut.isPending}
        onClose={() => setConfirmCancel(false)}
        onConfirm={() => {
          setConfirmCancel(false);
          actionMut.mutate("cancel");
        }}
      />

      <Sheet visible={budgetOpen} title="Tambah Budget Token" onClose={() => setBudgetOpen(false)}>
        <Text style={[styles.muted, { color: palette.textMuted }]}>
          Terpakai saat ini: {fmtTokens(goal?.used_tokens)} / {fmtTokens(goal?.budget_tokens)} token. Pilih tambahan
          budget untuk melanjutkan pengerjaan goal:
        </Text>
        <View style={styles.actions}>
          {BUDGET_PRESETS.map((p) => (
            <ActionButton
              key={p.label}
              label={p.label}
              tone="primary"
              compact
              loading={budgetMut.isPending}
              onPress={() => budgetMut.mutate((goal?.budget_tokens ?? 0) + p.tokens)}
            />
          ))}
        </View>
      </Sheet>

      <RunInspectorSheet run={inspectedRun} onClose={() => setInspectedRun(null)} />
      <FilePreviewModal preview={filePreview} onClose={() => setFilePreview(null)} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { ...contentWidth.reading, padding: spacing.lg, gap: spacing.sm, paddingBottom: 32 },
  rowBetween: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  title: { fontSize: 16, fontWeight: "700", flex: 1 },
  itemTitle: { fontSize: 14, fontWeight: "600", flex: 1 },
  muted: { fontSize: 12, lineHeight: 18 },
  dim: { fontSize: 11 },
  errText: { fontSize: 12 },
  mono: { fontSize: 12, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  track: { height: 6, borderRadius: radii.full, overflow: "hidden" },
  fill: { height: "100%" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  segment: {
    flexDirection: "row",
    padding: 4,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: radii.sm, alignItems: "center" },
  segText: { fontSize: 12, fontWeight: "600" },
});
