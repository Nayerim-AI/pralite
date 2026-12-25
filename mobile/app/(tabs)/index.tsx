import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { fmtAgo, fmtUsd, fmtWhen, GOAL_STATUS_LABEL } from "@/components/format";
import { Column, Columns } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner, SectionLabel, StatusDot } from "@/components/ui";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useApi } from "@/hooks/useApi";
import { useLayout } from "@/hooks/useLayout";
import { useMe } from "@/hooks/useMe";
import { useMobileUpdate } from "@/hooks/useMobileUpdate";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { contentWidth, radii, spacing } from "@/theme/tokens";

export default function BerandaScreen() {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const update = useMobileUpdate();
  const router = useRouter();

  const isOwner = !me || me.role === "owner";
  const canGoals = isOwner || !!me?.scopes.goals;
  const canUsage = isOwner || !!me?.scopes.usage;
  const canChat = isOwner || !!me?.scopes.personalSpace || (me?.scopes.groups.length ?? 0) > 0;

  const { data, isLoading, isRefetching, error, refetch } = useQuery({
    queryKey: ["overview", server?.id],
    queryFn: () => api!.overview(),
    enabled: !!api,
    refetchInterval: 30_000,
  });

  const quotaQuery = useQuery({
    queryKey: ["usage-quota", server?.id],
    queryFn: () => api!.usageQuota(),
    enabled: !!api && canUsage,
    staleTime: 60_000,
  });

  if (!server) {
    return (
      <View style={[styles.screen, { backgroundColor: palette.bg }]}>
        <EmptyState title="Belum ada server terhubung" description="Tambahkan URL Cloudflare Tunnel Pralite terlebih dahulu." />
      </View>
    );
  }

  // Ambil meteran kuota tertinggi untuk mini gauge di kartu Biaya 24j
  const topMeter = quotaQuery.data?.providers
    .flatMap((p) => p.meters.map((m) => ({ provider: p.name, used: m.used, label: m.label })))
    .sort((a, b) => b.used - a.used)[0];

  const runningGoals = (data?.goals.recent ?? []).filter((g) => g.status === "active");

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={isRefetching}
          onRefresh={() => {
            void refetch();
            if (canUsage) void quotaQuery.refetch();
          }}
          tintColor={palette.accent}
        />
      }
    >
      <OfflineBanner />
      {error ? <ErrorBanner message={error.message} onRetry={() => void refetch()} /> : null}

      {/* Quick Action Bar */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickRow}>
        {canChat ? (
          <QuickChip
            label="+ Chat Baru"
            onPress={() => router.push({ pathname: "/chat/[sessionId]", params: { sessionId: "new" } })}
          />
        ) : null}
        {canChat ? (
          <QuickChip label="+ Reminder" onPress={() => router.push({ pathname: "/(tabs)/asisten", params: { add: "reminder" } })} />
        ) : null}
        {canChat ? (
          <QuickChip label="+ Catatan" onPress={() => router.push({ pathname: "/(tabs)/asisten", params: { add: "catatan" } })} />
        ) : null}
        {canGoals ? (
          <QuickChip label="+ Goal" onPress={() => router.push({ pathname: "/(tabs)/goals", params: { create: "1" } })} />
        ) : null}
      </ScrollView>

      {update.otaReady ? (
        <Card style={{ borderColor: palette.accent, backgroundColor: palette.accentDim }}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>Update OTA Siap Diterapkan</Text>
              <Text style={[styles.muted, { color: palette.textMuted }]}>Bundle terbaru sudah diunduh dari server</Text>
            </View>
            <ActionButton label="Muat Ulang" compact tone="primary" onPress={() => void update.applyOtaUpdate()} />
          </View>
        </Card>
      ) : update.hasUpdate && update.latest ? (
        <Card style={{ borderColor: palette.accent, backgroundColor: palette.accentDim }}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>Update APK Tersedia</Text>
              <Text style={[styles.muted, { color: palette.textMuted }]}>
                v{update.currentVersion} → v{update.latest.version}
              </Text>
            </View>
            <ActionButton label="Unduh APK" compact tone="primary" onPress={() => void update.openDownload()} />
          </View>
        </Card>
      ) : null}

      {/* Live Activity Card saat ada goal aktif/berjalan */}
      {canGoals && (data?.goals.running ?? 0) > 0 && runningGoals.length > 0 ? (
        <Card style={{ borderColor: palette.info, backgroundColor: palette.infoDim }}>
          <View style={styles.rowBetween}>
            <StatusDot tone="info" label={`${data?.goals.running} Goal Sedang Berjalan`} />
            <ActionButton
              label="Lihat Live"
              compact
              tone="primary"
              onPress={() => router.push({ pathname: "/goal/[goalId]", params: { goalId: runningGoals[0].id } })}
            />
          </View>
          <Text style={[styles.itemTitle, { color: palette.text }]} numberOfLines={1}>
            {runningGoals[0].title}
          </Text>
          {runningGoals[0].progress && runningGoals[0].progress.total > 0 ? (
            <View style={styles.miniTrack}>
              <View
                style={[
                  styles.miniFill,
                  {
                    backgroundColor: palette.info,
                    width: `${Math.min(100, Math.round((runningGoals[0].progress.closed / runningGoals[0].progress.total) * 100))}%`,
                  },
                ]}
              />
            </View>
          ) : null}
        </Card>
      ) : null}

      {isLoading && !data ? (
        <SkeletonList count={4} />
      ) : (
        <>
          <Card>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.title, { color: palette.text }]}>{server.name}</Text>
                <Text style={[styles.muted, { color: palette.textMuted }]} numberOfLines={1}>
                  {data?.workspace ?? server.url}
                </Text>
              </View>
              <StatusDot
                tone={data?.assistant?.alive ? "accent" : "warn"}
                label={data?.assistant?.alive ? "asisten aktif" : "asisten mati"}
              />
            </View>
            {data ? (
              <View style={styles.metaRow}>
                <Badge label={`v${data.version}`} />
                {data.model ? <Badge label={data.model} tone="info" /> : null}
                {data.counts.errors24h > 0 ? <Badge label={`${data.counts.errors24h} error (24j)`} tone="danger" /> : null}
              </View>
            ) : null}
          </Card>

          <View style={styles.kpiGrid}>
            {canGoals ? (
              <KpiCard
                label="Goal Aktif"
                value={String(data?.goals.active ?? 0)}
                sub={`${data?.goals.running ?? 0} berjalan`}
                onPress={() => router.push("/(tabs)/goals")}
              />
            ) : null}
            {canUsage ? (
              <KpiCard
                label="Biaya 24j"
                value={fmtUsd(data?.usage?.cost_usd)}
                sub={`${data?.usage?.calls ?? 0} panggilan`}
                quotaPct={topMeter?.used}
                quotaLabel={topMeter ? `${topMeter.provider} ${topMeter.used}%` : undefined}
                onPress={() => router.push("/usage")}
              />
            ) : null}
            <KpiCard
              label="Chat Hari Ini"
              value={String(data?.counts.msgsToday ?? 0)}
              sub={`${data?.counts.chatToday ?? 0} sesi`}
              onPress={() => router.push("/(tabs)/chat")}
            />
            <KpiCard
              label="Todo & Catatan"
              value={String(data?.counts.todos ?? 0)}
              sub={`${data?.counts.notes ?? 0} catatan`}
              onPress={() => router.push("/(tabs)/asisten")}
            />
          </View>

          <Columns>
            <Column>
              {data && data.goals.attention.length > 0 ? (
                <>
                  <SectionLabel>{`Butuh Tindakan (${data.goals.attentionCount})`}</SectionLabel>
                  <View style={styles.list}>
                    {data.goals.attention.map((g) => (
                      <Pressable key={g.id} onPress={() => router.push({ pathname: "/goal/[goalId]", params: { goalId: g.id } })}>
                        <Card style={{ borderColor: palette.warn }}>
                          <View style={styles.rowBetween}>
                            <Text style={[styles.itemTitle, { color: palette.text }]} numberOfLines={2}>
                              {g.title}
                            </Text>
                            <Badge label={GOAL_STATUS_LABEL[g.status] ?? g.status} tone="warn" />
                          </View>
                          {g.last_error ? (
                            <Text style={[styles.errText, { color: palette.danger }]} numberOfLines={2}>
                              {g.last_error}
                            </Text>
                          ) : null}
                        </Card>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}

              <SectionLabel>Reminder Terdekat</SectionLabel>
              {data && data.reminders.length > 0 ? (
                <View style={styles.list}>
                  {data.reminders.slice(0, 5).map((r) => (
                    <Pressable key={r.id} onPress={() => router.push("/(tabs)/asisten")}>
                      <Card>
                        <View style={styles.rowBetween}>
                          <Text style={[styles.itemTitle, { color: palette.text }]} numberOfLines={1}>
                            {r.title}
                          </Text>
                          <Badge label={fmtWhen(r.due_at)} tone={r.due_at < Date.now() ? "danger" : "accent"} />
                        </View>
                      </Card>
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Card>
                  <Text style={[styles.muted, { color: palette.textMuted }]}>Tidak ada reminder aktif.</Text>
                </Card>
              )}
            </Column>

            <Column>
              <SectionLabel>Aktivitas Terbaru</SectionLabel>
              {data && data.timeline.length > 0 ? (
                <View style={styles.list}>
                  {data.timeline.slice(0, 10).map((item, idx) => (
                    <Pressable
                      key={`${item.kind}-${item.at}-${idx}`}
                      onPress={() => {
                        if (item.kind === "chat") {
                          router.push({
                            pathname: "/chat/[sessionId]",
                            params: { sessionId: item.session_id, title: item.chat.name },
                          });
                        } else if (item.goal_id) {
                          router.push({ pathname: "/goal/[goalId]", params: { goalId: item.goal_id } });
                        }
                      }}
                    >
                      <Card>
                        <View style={styles.rowBetween}>
                          <Badge
                            label={item.kind === "chat" ? `${item.channel} · ${item.chat.name}` : item.type}
                            tone={item.kind === "event" && item.error ? "danger" : item.kind === "chat" ? "info" : "neutral"}
                          />
                          <Text style={[styles.dim, { color: palette.textDim }]}>{fmtAgo(item.at)}</Text>
                        </View>
                        {item.kind === "chat" ? (
                          <Text style={[styles.bodyText, { color: palette.text }]} numberOfLines={2}>
                            {item.text}
                          </Text>
                        ) : item.sourceLabel ? (
                          <Text style={[styles.muted, { color: palette.textMuted }]}>{item.sourceLabel}</Text>
                        ) : null}
                      </Card>
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Card>
                  <Text style={[styles.muted, { color: palette.textMuted }]}>Belum ada aktivitas terbaru.</Text>
                </Card>
              )}
            </Column>
          </Columns>
        </>
      )}
    </ScrollView>
  );
}

function QuickChip({ label, onPress }: { label: string; onPress: () => void }) {
  const palette = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={[styles.quickChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
    >
      <Text style={[styles.quickChipText, { color: palette.accent }]}>{label}</Text>
    </Pressable>
  );
}

function KpiCard({
  label,
  value,
  sub,
  quotaPct,
  quotaLabel,
  onPress,
}: {
  label: string;
  value: string;
  sub: string;
  quotaPct?: number;
  quotaLabel?: string;
  onPress?: () => void;
}) {
  const palette = useTheme();
  const { rail } = useLayout();
  const qColor =
    quotaPct == null ? palette.accent : quotaPct >= 100 ? palette.danger : quotaPct >= 80 ? palette.warn : palette.accent;

  return (
    <Pressable onPress={onPress} style={[styles.kpiWrap, rail && styles.kpiWide]}>
      <Card style={{ gap: 2 }}>
        <Text style={[styles.kpiLabel, { color: palette.textMuted }]}>{label}</Text>
        <Text style={[styles.kpiValue, { color: palette.text }]}>{value}</Text>
        <Text style={[styles.dim, { color: palette.textDim }]}>{sub}</Text>
        {quotaPct != null ? (
          <View style={{ gap: 3, marginTop: 4 }}>
            <View style={[styles.miniTrack, { backgroundColor: palette.surfaceElevated }]}>
              <View style={[styles.miniFill, { width: `${Math.min(100, quotaPct)}%`, backgroundColor: qColor }]} />
            </View>
            {quotaLabel ? <Text style={[styles.dim, { color: qColor }]} numberOfLines={1}>{quotaLabel}</Text> : null}
          </View>
        ) : null}
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { ...contentWidth.page, padding: spacing.lg, paddingBottom: 32, gap: spacing.sm },
  quickRow: { gap: spacing.xs, paddingBottom: 2 },
  quickChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  quickChipText: { fontSize: 12, fontWeight: "700" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  title: { fontSize: 16, fontWeight: "700" },
  itemTitle: { fontSize: 14, fontWeight: "600", flex: 1 },
  bodyText: { fontSize: 13, lineHeight: 19 },
  muted: { fontSize: 12 },
  dim: { fontSize: 11 },
  errText: { fontSize: 12 },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
  kpiWrap: { width: "48.5%" },
  kpiWide: { width: "auto", flex: 1 },
  kpiLabel: { fontSize: 11, fontWeight: "600" },
  kpiValue: { fontSize: 20, fontWeight: "800" },
  miniTrack: { height: 4, borderRadius: radii.full, overflow: "hidden" },
  miniFill: { height: "100%" },
  list: { gap: spacing.sm },
});
