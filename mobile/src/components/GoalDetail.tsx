import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fmtAgo, fmtTokens, fmtUsd, GOAL_STATUS_LABEL } from "@/components/format";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner, SectionLabel, type Tone } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useDraft } from "@/store/drafts";
import { useActiveServer } from "@/store/servers";
import { useSseStore } from "@/store/sse";
import { colors, contentWidth, radii, spacing } from "@/theme/tokens";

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

/** `embedded`: tampil di panel kanan tablet, jadi tidak menyentuh header layar. */
export function GoalDetail({ goalId, embedded = false }: { goalId: string; embedded?: boolean }) {
  const api = useApi();
  const server = useActiveServer();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const recentEvents = useSseStore((s) => s.recentEvents);

  const [tab, setTab] = useState<DetailTab>("hasil");
  const [instruction, setInstruction] = useDraft(`goal/${goalId}`);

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
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["state", server?.id] }),
  });

  const instructMut = useMutation({
    mutationFn: (text: string) => api!.goalInstruct(goalId!, text),
    onSuccess: () => {
      setInstruction("");
      void queryClient.invalidateQueries({ queryKey: ["state", server?.id] });
    },
  });

  const beadMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api!.beadUpdate(id, { status }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["state", server?.id] }),
  });

  const stopRunMut = useMutation({
    mutationFn: (runId: string) => api!.runStop(runId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["state", server?.id] }),
  });

  const total = goal?.progress?.total ?? beads.length;
  const closed = goal?.progress?.closed ?? beads.filter((b) => b.status === "closed").length;
  const pct = total > 0 ? Math.min(100, Math.round((closed / total) * 100)) : 0;

  return (
    <KeyboardAvoidingView
      style={styles.screen}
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
            tintColor={colors.accent}
          />
        }
      >
        {stateQuery.error ? <ErrorBanner message={stateQuery.error.message} onRetry={() => void stateQuery.refetch()} /> : null}

        {goal ? (
          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.title}>{goal.title}</Text>
              <Badge
                label={GOAL_STATUS_LABEL[goal.status] ?? goal.status}
                tone={goal.status === "done" || goal.status === "active" ? "accent" : goal.status === "failed" ? "danger" : "warn"}
              />
            </View>
            {goal.criteria ? <Text style={styles.muted}>{goal.criteria}</Text> : null}
            {total > 0 ? (
              <View style={{ gap: 4 }}>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${pct}%` }]} />
                </View>
                <Text style={styles.dim}>
                  {closed}/{total} langkah ({pct}%) · {fmtTokens(goal.used_tokens)}/{fmtTokens(goal.budget_tokens)} tok ·{" "}
                  {fmtUsd(goal.used_cost_usd)}
                </Text>
              </View>
            ) : null}
            {goal.last_error ? <Text style={styles.errText}>{goal.last_error}</Text> : null}
            <View style={styles.actions}>
              {goal.status === "active" ? (
                <ActionButton label="Jeda" compact onPress={() => actionMut.mutate("pause")} />
              ) : null}
              {["paused", "waiting", "failed", "budget_exhausted", "needs_review"].includes(goal.status) ? (
                <ActionButton label="Lanjutkan" compact tone="primary" onPress={() => actionMut.mutate("resume")} />
              ) : null}
              {goal.status !== "done" && goal.status !== "cancelled" ? (
                <ActionButton label="Batalkan" compact tone="danger" onPress={() => actionMut.mutate("cancel")} />
              ) : null}
            </View>
          </Card>
        ) : null}

        <View style={styles.segment}>
          {(
            [
              ["hasil", "Hasil"],
              ["proses", `Proses (${beads.length})`],
              ["runs", `Runs (${runs.length})`],
            ] as [DetailTab, string][]
          ).map(([k, label]) => (
            <Pressable key={k} onPress={() => setTab(k)} style={[styles.segBtn, tab === k && styles.segActive]}>
              <Text style={[styles.segText, tab === k && styles.segTextActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>

        {tab === "hasil" ? (
          <>
            {hasilQuery.data?.final || hasilQuery.data?.draft ? (
              <Card>
                <Badge label={hasilQuery.data.final ? "Hasil Akhir" : "Draf Terakhir"} tone="accent" />
                <Text style={styles.bodyText}>{hasilQuery.data.final || hasilQuery.data.draft}</Text>
              </Card>
            ) : (
              <EmptyState title="Belum ada ringkasan hasil" description="Hasil kerja agen akan tampil di sini begitu tersedia." />
            )}

            {hasilQuery.data?.files && hasilQuery.data.files.length > 0 ? (
              <>
                <SectionLabel>{`File Output (${hasilQuery.data.files.length})`}</SectionLabel>
                {hasilQuery.data.files.map((f) => (
                  <Card key={f.path}>
                    <Text style={styles.mono}>{f.path}</Text>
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
                  <Text style={styles.itemTitle}>{b.title}</Text>
                  <Badge label={b.status} tone={BEAD_TONE[b.status] ?? "neutral"} />
                </View>
                <Text style={styles.dim}>{b.id}</Text>
                {b.description ? <Text style={styles.muted}>{b.description}</Text> : null}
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
                <Card key={r.id}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.itemTitle}>
                      {r.kind} · step {r.step}
                    </Text>
                    <Badge
                      label={r.status}
                      tone={r.status === "running" ? "info" : r.status === "done" ? "accent" : "danger"}
                    />
                  </View>
                  <Text style={styles.dim}>
                    {r.provider}/{r.model} · {fmtTokens(r.tokens_in + r.tokens_out)} tok · {fmtUsd(r.cost_usd)} ·{" "}
                    {fmtAgo(r.started_at)}
                  </Text>
                  {r.error ? <Text style={styles.errText}>{r.error}</Text> : null}
                  {r.status === "running" ? (
                    <View style={styles.actions}>
                      <ActionButton label="Stop Run" compact tone="danger" onPress={() => stopRunMut.mutate(r.id)} />
                    </View>
                  ) : null}
                </Card>
              ))
            )}
            {goalEvents.length > 0 ? (
              <>
                <SectionLabel>Event Live (SSE)</SectionLabel>
                {goalEvents.map((ev, idx) => (
                  <Card key={`${ev.ts}-${idx}`}>
                    <View style={styles.rowBetween}>
                      <Badge label={ev.type} tone="info" />
                      <Text style={styles.dim}>{ev.ts.slice(11, 19)}</Text>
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

      <View style={[styles.composer, { paddingBottom: Math.max(spacing.md, insets.bottom + spacing.xs) }]}>
        <View style={styles.composerRow}>
          <TextInput
            style={styles.input}
            value={instruction}
            onChangeText={setInstruction}
            placeholder="Kirim instruksi ke agen goal ini…"
            placeholderTextColor={colors.textDim}
          />
          <ActionButton
            label="Kirim"
            tone="primary"
            compact
            disabled={!instruction.trim()}
            loading={instructMut.isPending}
            onPress={() => instructMut.mutate(instruction.trim())}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { ...contentWidth.reading, padding: spacing.lg, gap: spacing.sm, paddingBottom: 32 },
  rowBetween: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  title: { color: colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
  itemTitle: { color: colors.text, fontSize: 14, fontWeight: "600", flex: 1 },
  bodyText: { color: colors.text, fontSize: 13, lineHeight: 20 },
  muted: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  dim: { color: colors.textDim, fontSize: 11 },
  errText: { color: colors.danger, fontSize: 12 },
  mono: { color: colors.accent, fontSize: 12, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  track: { height: 6, borderRadius: radii.full, backgroundColor: colors.surfaceElevated, overflow: "hidden" },
  fill: { height: "100%", backgroundColor: colors.accent },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  segment: {
    flexDirection: "row",
    padding: 4,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: radii.sm, alignItems: "center" },
  segActive: { backgroundColor: colors.surfaceElevated },
  segText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  segTextActive: { color: colors.accent },
  composer: {
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  composerRow: { ...contentWidth.reading, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  input: {
    flex: 1,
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
