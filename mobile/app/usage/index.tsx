import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { fmtTokens, fmtUsd, fmtWhen } from "@/components/format";
import { Column, Columns } from "@/components/layout";
import { Badge, Card, EmptyState, ErrorBanner, SectionLabel } from "@/components/ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { colors, contentWidth, radii, spacing } from "@/theme/tokens";

const PERIODS = [1, 7, 14, 30];

export default function UsageScreen() {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const [days, setDays] = useState(7);

  const { data, isLoading, isRefetching, error, refetch } = useQuery({
    queryKey: ["usage-report", server?.id, days],
    queryFn: () => api!.usageReport(days),
    enabled: !!api,
  });

  const quota = useQuery({ queryKey: ["usage-quota", server?.id], queryFn: () => api!.usageQuota(), enabled: !!api });

  const totals = data?.totals;
  const totalTokens =
    (totals?.tokens_in ?? 0) +
    (totals?.tokens_out ?? 0) +
    (totals?.tokens_cache_read ?? 0) +
    (totals?.tokens_cache_write ?? 0);

  const byDay = data?.byDay ?? [];
  const maxDayCost = Math.max(0.0001, ...byDay.map((d) => d.cost_usd || 0));

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={isRefetching} onRefresh={() => { void refetch(); void quota.refetch(); }} tintColor={palette.accent} />
      }
    >
      <View style={styles.periodRow}>
        {PERIODS.map((d) => (
          <Pressable key={d} onPress={() => setDays(d)} style={[styles.chip, days === d && styles.chipActive]}>
            <Text style={[styles.chipText, days === d && styles.chipTextActive]}>{d} hari</Text>
          </Pressable>
        ))}
      </View>

      {error ? <ErrorBanner message={error.message} onRetry={() => void refetch()} /> : null}
      {isLoading && !data ? <SkeletonList count={4} /> : null}

      {quota.data?.providers.length ? (
        <>
          <SectionLabel>Sisa Kuota</SectionLabel>
          {quota.data.providers.map((q) => (
            <Card key={q.provider}>
              <Text style={styles.title}>{q.name}</Text>
              {q.meters.map((m) => {
                const color = m.used >= 100 ? colors.danger : m.used >= 80 ? colors.warn : colors.accent;
                return (
                  <View key={m.label} style={styles.quotaRow}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.dim}>
                        {m.label}
                        {m.resetsAt ? ` · reset ${fmtWhen(m.resetsAt)}` : ""}
                      </Text>
                      <Text style={[styles.cost, { color }]}>{m.used >= 100 ? "habis" : `sisa ${100 - m.used}%`}</Text>
                    </View>
                    <View style={styles.quotaTrack}>
                      <View style={[styles.barFill, { width: `${m.used}%`, backgroundColor: color }]} />
                    </View>
                  </View>
                );
              })}
              {q.note ? <Text style={styles.dim}>{q.note}</Text> : null}
              {q.error ? <Text style={styles.warn}>{q.error}</Text> : null}
              {q.pausedUntil ? <Text style={styles.warn}>Tidak dipakai sampai {fmtWhen(q.pausedUntil)} (login ditolak atau batasnya tercapai)</Text> : null}
            </Card>
          ))}
        </>
      ) : null}

      <Card>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.dim}>Total Biaya ({days} hari)</Text>
            <Text style={styles.bigVal}>{fmtUsd(totals?.cost_usd)}</Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={styles.dim}>Total Token</Text>
            <Text style={styles.medVal}>{fmtTokens(totalTokens)}</Text>
          </View>
        </View>
        <View style={styles.metaRow}>
          <Badge label={`${totals?.calls ?? 0} panggilan`} />
          <Badge label={`In ${fmtTokens(totals?.tokens_in)}`} />
          <Badge label={`Out ${fmtTokens(totals?.tokens_out)}`} />
          <Badge label={`Cache ${fmtTokens(totals?.tokens_cache_read)}`} tone="info" />
          {totals?.saved_usd ? <Badge label={`Hemat ${fmtUsd(totals.saved_usd)}`} tone="accent" /> : null}
        </View>
      </Card>

      <Columns>
        <Column>
          <SectionLabel>Biaya Harian</SectionLabel>
          {byDay.length === 0 ? (
            <EmptyState title="Belum ada data harian" />
          ) : (
            <Card>
              <View style={styles.chart}>
                {byDay.slice(-14).map((d) => {
                  const pct = Math.max(4, Math.round(((d.cost_usd || 0) / maxDayCost) * 100));
                  return (
                    <View key={d.day} style={styles.barRow}>
                      <Text style={styles.barDay}>{d.day.slice(5)}</Text>
                      <View style={styles.barTrack}>
                        <View style={[styles.barFill, { width: `${pct}%` }]} />
                      </View>
                      <Text style={styles.barVal}>{fmtUsd(d.cost_usd)}</Text>
                    </View>
                  );
                })}
              </View>
            </Card>
          )}
        </Column>

        <Column>
          <SectionLabel>Per Model</SectionLabel>
          {(data?.byModel ?? []).length === 0 ? (
            <EmptyState title="Belum ada pemakaian model" />
          ) : (
            (data?.byModel ?? []).map((m) => (
              <Card key={m.model}>
                <View style={styles.rowBetween}>
                  <Text style={styles.title} numberOfLines={1}>
                    {m.model}
                  </Text>
                  <Text style={styles.cost}>{fmtUsd(m.cost_usd)}</Text>
                </View>
                <Text style={styles.dim}>
                  {m.calls} panggilan · {fmtTokens(m.tokens)} token
                </Text>
              </Card>
            ))
          )}
        </Column>
      </Columns>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { ...contentWidth.page, padding: spacing.lg, gap: spacing.sm, paddingBottom: 32 },
  periodRow: { flexDirection: "row", gap: spacing.xs },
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
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  bigVal: { color: colors.accent, fontSize: 24, fontWeight: "800" },
  medVal: { color: colors.text, fontSize: 18, fontWeight: "700" },
  title: { color: colors.text, fontSize: 13, fontWeight: "600", flex: 1 },
  cost: { color: colors.accent, fontSize: 13, fontWeight: "700" },
  dim: { color: colors.textDim, fontSize: 11 },
  warn: { color: colors.warn, fontSize: 12 },
  quotaRow: { gap: 4, marginTop: spacing.xs },
  quotaTrack: { height: 6, backgroundColor: colors.surfaceElevated, borderRadius: radii.full, overflow: "hidden" },
  chart: { gap: 8 },
  barRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  barDay: { color: colors.textMuted, fontSize: 11, width: 42 },
  barTrack: { flex: 1, height: 8, backgroundColor: colors.surfaceElevated, borderRadius: radii.full, overflow: "hidden" },
  barFill: { height: "100%", backgroundColor: colors.accent },
  barVal: { color: colors.text, fontSize: 11, width: 52, textAlign: "right" },
});
