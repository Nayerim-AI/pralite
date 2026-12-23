import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { fmtAgo, fmtUsd, fmtWhen, GOAL_STATUS_LABEL } from "@/components/format";
import { Column, Columns } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner, SectionLabel, StatusDot } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useLayout } from "@/hooks/useLayout";
import { useMe } from "@/hooks/useMe";
import { useMobileUpdate } from "@/hooks/useMobileUpdate";
import { useActiveServer } from "@/store/servers";
import { colors, contentWidth, spacing } from "@/theme/tokens";

export default function BerandaScreen() {
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const update = useMobileUpdate();
  const router = useRouter();
  const isOwner = !me || me.role === "owner";

  const { data, isLoading, isRefetching, error, refetch } = useQuery({
    queryKey: ["overview", server?.id],
    queryFn: () => api!.overview(),
    enabled: !!api,
    refetchInterval: 30_000,
  });

  if (!server) {
    return (
      <View style={styles.screen}>
        <EmptyState title="Belum ada server terhubung" description="Tambahkan URL Cloudflare Tunnel Pralite terlebih dahulu." />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={colors.accent} />}
    >
      {error ? <ErrorBanner message={error.message} onRetry={() => void refetch()} /> : null}

      {update.otaReady ? (
        <Card style={styles.updateCard}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.itemTitle}>Update OTA Siap Diterapkan</Text>
              <Text style={styles.muted}>Bundle terbaru sudah diunduh dari server</Text>
            </View>
            <ActionButton label="Muat Ulang" compact tone="primary" onPress={() => void update.applyOtaUpdate()} />
          </View>
        </Card>
      ) : update.hasUpdate && update.latest ? (
        <Card style={styles.updateCard}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.itemTitle}>Update APK Tersedia</Text>
              <Text style={styles.muted}>
                v{update.currentVersion} → v{update.latest.version}
              </Text>
            </View>
            <ActionButton label="Unduh APK" compact tone="primary" onPress={() => void update.openDownload()} />
          </View>
        </Card>
      ) : null}

      <Card>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.title}>{server.name}</Text>
            <Text style={styles.muted} numberOfLines={1}>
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
        {isOwner || me?.scopes.goals ? (
          <KpiCard label="Goal Aktif" value={isLoading ? "…" : String(data?.goals.active ?? 0)} sub={`${data?.goals.running ?? 0} berjalan`} />
        ) : null}
        {isOwner || me?.scopes.usage ? (
          <KpiCard label="Biaya 24j" value={isLoading ? "…" : fmtUsd(data?.usage?.cost_usd)} sub={`${data?.usage?.calls ?? 0} panggilan`} />
        ) : null}
        <KpiCard label="Chat Hari Ini" value={isLoading ? "…" : String(data?.counts.msgsToday ?? 0)} sub={`${data?.counts.chatToday ?? 0} sesi`} />
        <KpiCard label="Todo & Catatan" value={isLoading ? "…" : String(data?.counts.todos ?? 0)} sub={`${data?.counts.notes ?? 0} catatan`} />
      </View>

      <Columns>
        <Column>
          {data && data.goals.attention.length > 0 ? (
            <>
              <SectionLabel>{`Butuh Tindakan (${data.goals.attentionCount})`}</SectionLabel>
              <View style={styles.list}>
                {data.goals.attention.map((g) => (
                  <Pressable key={g.id} onPress={() => router.push({ pathname: "/goal/[goalId]", params: { goalId: g.id } })}>
                    <Card style={styles.warnCard}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.itemTitle} numberOfLines={2}>
                          {g.title}
                        </Text>
                        <Badge label={GOAL_STATUS_LABEL[g.status] ?? g.status} tone="warn" />
                      </View>
                      {g.last_error ? (
                        <Text style={styles.errText} numberOfLines={2}>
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
                <Card key={r.id}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {r.title}
                    </Text>
                    <Badge label={fmtWhen(r.due_at)} tone={r.due_at < Date.now() ? "danger" : "accent"} />
                  </View>
                </Card>
              ))}
            </View>
          ) : (
            <Card>
              <Text style={styles.muted}>Tidak ada reminder aktif.</Text>
            </Card>
          )}
        </Column>

        <Column>
          <SectionLabel>Aktivitas Terbaru</SectionLabel>
          {data && data.timeline.length > 0 ? (
            <View style={styles.list}>
              {data.timeline.slice(0, 10).map((item, idx) => (
                <Card key={`${item.kind}-${item.at}-${idx}`}>
                  <View style={styles.rowBetween}>
                    <Badge
                      label={item.kind === "chat" ? `${item.channel} · ${item.chat.name}` : item.type}
                      tone={item.kind === "event" && item.error ? "danger" : item.kind === "chat" ? "info" : "neutral"}
                    />
                    <Text style={styles.dim}>{fmtAgo(item.at)}</Text>
                  </View>
                  {item.kind === "chat" ? (
                    <Text style={styles.bodyText} numberOfLines={2}>
                      {item.text}
                    </Text>
                  ) : item.sourceLabel ? (
                    <Text style={styles.muted}>{item.sourceLabel}</Text>
                  ) : null}
                </Card>
              ))}
            </View>
          ) : (
            <Card>
              <Text style={styles.muted}>Belum ada aktivitas terbaru.</Text>
            </Card>
          )}
        </Column>
      </Columns>
    </ScrollView>
  );
}

function KpiCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  const { rail } = useLayout();
  return (
    <Card style={[styles.kpi, rail && styles.kpiWide]}>
      <Text style={styles.kpiLabel}>{label}</Text>
      <Text style={styles.kpiValue}>{value}</Text>
      <Text style={styles.dim}>{sub}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { ...contentWidth.page, padding: spacing.lg, paddingBottom: 32, gap: spacing.sm },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  itemTitle: { color: colors.text, fontSize: 14, fontWeight: "600", flex: 1 },
  bodyText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  muted: { color: colors.textMuted, fontSize: 12 },
  dim: { color: colors.textDim, fontSize: 11 },
  errText: { color: colors.danger, fontSize: 12 },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
  kpi: { width: "48.5%", gap: 2 },
  /** semua angka sebaris */
  kpiWide: { width: "auto", flex: 1 },
  kpiLabel: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  kpiValue: { color: colors.text, fontSize: 20, fontWeight: "800" },
  list: { gap: spacing.sm },
  warnCard: { borderColor: colors.warn },
  updateCard: { borderColor: colors.accent, backgroundColor: colors.accentDim },
});
