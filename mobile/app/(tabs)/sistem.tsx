import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import {
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { fmtTokens, fmtUsd } from "@/components/format";
import type { WaLimitKey, WaLimitsPatch } from "@/api/types";
import { LimitInput } from "@/components/fields";
import { Column, Columns, Sheet } from "@/components/layout";
import { ProviderLoginSection } from "@/components/ProviderLoginSection";
import { WebKeysSection } from "@/components/WebKeysSection";
import { ActionButton, Badge, Card, ErrorBanner, SectionLabel, StatusDot } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useMe } from "@/hooks/useMe";
import { useMobileUpdate } from "@/hooks/useMobileUpdate";
import { useActiveServer } from "@/store/servers";
import { useSseStore } from "@/store/sse";
import { colors, contentWidth, radii, spacing } from "@/theme/tokens";

const EFFORTS = [
  { label: "default", value: null },
  { label: "low", value: "low" },
  { label: "medium", value: "medium" },
  { label: "high", value: "high" },
  { label: "xhigh", value: "xhigh" },
  { label: "max", value: "max" },
];

const WA_MODES = [
  { label: "config", value: null },
  { label: "aktif", value: "active" },
  { label: "observe", value: "observe" },
  { label: "mati", value: "off" },
];

const WA_LIMITS: { key: WaLimitKey; label: string; hint: string }[] = [
  { key: "groupActivePerDay", label: "Tanya di grup aktif /grup/hari", hint: "0 = tanpa batas; bisa beda per grup di atas" },
  { key: "groupDigestPerDay", label: "Chat pribadi anggota grup /orang/hari", hint: "0 = anggota tidak bisa pakai" },
];

export default function SistemScreen() {
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const update = useMobileUpdate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const sseStatus = useSseStore((s) => s.status);
  const sseError = useSseStore((s) => s.lastError);

  const isOwner = !me || me.role === "owner";
  const canUsage = isOwner || !!me?.scopes.usage;
  const canSystem = isOwner || !!me?.scopes.system;

  // Modal buat user baru (khusus owner)
  const [userModal, setUserModal] = useState(false);
  const [newUserId, setNewUserId] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserGroups, setNewUserGroups] = useState("");
  const [newUserPersonal, setNewUserPersonal] = useState(true);
  const [newUserGoals, setNewUserGoals] = useState(false);
  const [createdResult, setCreatedResult] = useState<{ token: string; pairingUri?: string } | null>(null);
  const [userFormErr, setUserFormErr] = useState<string | null>(null);

  const usageQuery = useQuery({
    queryKey: ["usage-report", server?.id, 7],
    queryFn: () => api!.usageReport(7),
    enabled: !!api && canUsage,
  });

  const channelsQuery = useQuery({
    queryKey: ["channels", server?.id],
    queryFn: () => api!.channels(),
    enabled: !!api && canSystem,
  });

  const modelsQuery = useQuery({
    queryKey: ["models", server?.id],
    queryFn: () => api!.models(),
    enabled: !!api && canSystem,
  });

  const usersQuery = useQuery({
    queryKey: ["users", server?.id],
    queryFn: () => api!.usersList(),
    enabled: !!api && isOwner,
  });

  const effortMut = useMutation({
    mutationFn: (effort: string | null) => api!.setEffort(effort),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["models", server?.id] }),
  });

  const waGroupMut = useMutation({
    mutationFn: ({ id, mode }: { id: string; mode: string | null }) => api!.setWhatsappGroup(id, mode),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["channels", server?.id] }),
  });

  const waLimitMut = useMutation({
    mutationFn: (patch: WaLimitsPatch) => api!.setWhatsappLimits(patch),
    // balasannya laporan channel terbaru → langsung tampil tanpa berkedip ke nilai lama
    onSuccess: (report) => queryClient.setQueryData(["channels", server?.id], report),
  });

  const overviewQuery = useQuery({
    queryKey: ["overview", server?.id],
    queryFn: () => api!.overview(),
    enabled: !!api,
  });

  const createUserMut = useMutation({
    mutationFn: () =>
      api!.userCreate({
        id: newUserId.trim().toLowerCase(),
        name: newUserName.trim() || undefined,
        role: newUserGoals ? "collaborator" : "member",
        url: server?.url,
        cfClientId: server?.cfClientId,
        cfClientSecret: server?.cfClientSecret,
        scopes: {
          personalSpace: newUserPersonal,
          groups: newUserGroups
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
          goals: newUserGoals,
        },
      }),
    onSuccess: (res) => {
      setCreatedResult({ token: res.token, pairingUri: res.pairingUri });
      setNewUserId("");
      setNewUserName("");
      setNewUserGroups("");
      void queryClient.invalidateQueries({ queryKey: ["users", server?.id] });
    },
    onError: (e) => setUserFormErr(e instanceof Error ? e.message : "Gagal membuat user"),
  });

  const revokeMut = useMutation({
    mutationFn: (id: string) => api!.userRevoke(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["users", server?.id] }),
  });

  const isRefreshing =
    usageQuery.isRefetching || channelsQuery.isRefetching || modelsQuery.isRefetching || usersQuery.isRefetching;
  const err = usageQuery.error ?? channelsQuery.error ?? modelsQuery.error ?? usersQuery.error;

  const totals = usageQuery.data?.totals;
  const totalTokens =
    (totals?.tokens_in ?? 0) +
    (totals?.tokens_out ?? 0) +
    (totals?.tokens_cache_read ?? 0) +
    (totals?.tokens_cache_write ?? 0);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={() => {
            if (canUsage) void usageQuery.refetch();
            if (canSystem) {
              void channelsQuery.refetch();
              void modelsQuery.refetch();
            }
            if (isOwner) void usersQuery.refetch();
          }}
          tintColor={colors.accent}
        />
      }
    >
      {err ? <ErrorBanner message={err.message} onRetry={() => void usageQuery.refetch()} /> : null}

      <Columns>
        <Column>
          <SectionLabel>Akun Aktif</SectionLabel>
          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.title}>{me?.name ?? "Owner"}</Text>
              <Badge label={me?.role ?? "owner"} tone="accent" />
            </View>
            <Text style={styles.muted}>
              Profile: {me?.profile ?? "asisten"}
              {me?.scopes.personalSpace ? " · Ruang pribadi aktif" : ""}
            </Text>
            {me && me.scopes.groups.length > 0 ? (
              <View style={styles.metaRow}>
                {me.scopes.groups.map((g) => (
                  <Badge key={g.id} label={g.name || g.id} tone="info" />
                ))}
              </View>
            ) : null}
          </Card>

          {canUsage ? (
            <>
              <SectionLabel
                right={
                  <Pressable onPress={() => router.push("/usage")}>
                    <Text style={styles.link}>Detail →</Text>
                  </Pressable>
                }
              >
                Pemakaian (7 Hari)
              </SectionLabel>
              <Pressable onPress={() => router.push("/usage")}>
                <Card>
                  <View style={styles.rowBetween}>
                    <View>
                      <Text style={styles.dim}>Total Biaya</Text>
                      <Text style={styles.bigVal}>{fmtUsd(totals?.cost_usd)}</Text>
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <Text style={styles.dim}>Total Token</Text>
                      <Text style={styles.medVal}>{fmtTokens(totalTokens)}</Text>
                    </View>
                  </View>
                  <View style={styles.metaRow}>
                    <Badge label={`${totals?.calls ?? 0} panggilan`} />
                    {totals?.saved_usd ? <Badge label={`Hemat cache ${fmtUsd(totals.saved_usd)}`} tone="accent" /> : null}
                  </View>
                </Card>
              </Pressable>
            </>
          ) : null}

          {isOwner ? (
            <>
              <SectionLabel>Model & Effort Default</SectionLabel>
              <Card>
                <Text style={styles.muted}>Model: {modelsQuery.data?.current ?? "otomatis (failover)"}</Text>
                <View style={styles.presetRow}>
                  {EFFORTS.map((ef) => {
                    const active = (modelsQuery.data?.effort ?? null) === ef.value;
                    return (
                      <Pressable
                        key={ef.label}
                        onPress={() => effortMut.mutate(ef.value)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>{ef.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={{ marginTop: spacing.xs }}>
                  <ActionButton label="Buka Workspace & Git Explorer" onPress={() => router.push("/workspace")} />
                </View>
              </Card>
            </>
          ) : null}

          {isOwner ? <ProviderLoginSection /> : null}
        </Column>

        <Column>
          {canSystem ? (
            <>
              <SectionLabel>Koneksi & Channel</SectionLabel>
              <View style={styles.list}>
                {(channelsQuery.data?.channels ?? []).map((ch) => (
                  <Card key={ch.id}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.title}>{ch.label || ch.id}</Text>
                      <StatusDot
                        tone={
                          ch.status === "online" || ch.status === "connected"
                            ? "accent"
                            : ch.status === "disabled"
                              ? "neutral"
                              : "warn"
                        }
                        label={ch.status}
                      />
                    </View>
                    {ch.bot ? <Text style={styles.muted}>{ch.bot}</Text> : null}
                    {ch.detail ? <Text style={styles.muted}>{ch.detail}</Text> : null}
                    {isOwner && ch.groups && ch.groups.length > 0 ? (
                      <View style={styles.groupList}>
                        {ch.groups.map((g) => (
                          <View key={g.id} style={styles.groupItem}>
                            <Text style={styles.groupName} numberOfLines={1}>
                              {g.subject || g.name || g.id}
                            </Text>
                            <View style={styles.presetRow}>
                              {WA_MODES.map((m) => {
                                const active = (g.setting ?? null) === m.value;
                                return (
                                  <Pressable
                                    key={m.label}
                                    onPress={() => waGroupMut.mutate({ id: g.id, mode: m.value })}
                                    style={[styles.miniChip, active && styles.chipActive]}
                                  >
                                    <Text style={[styles.miniChipText, active && styles.chipTextActive]}>{m.label}</Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                            {g.mode === "active" && g.limit !== undefined ? (
                              <LimitInput
                                label="Tanya/hari di grup ini"
                                hint="kosong = ikut jatah umum, 0 = tanpa batas"
                                value={g.limit}
                                fallback={ch.limits?.groupActivePerDay.value ?? 0}
                                disabled={waLimitMut.isPending}
                                onSave={(n) => waLimitMut.mutateAsync({ groups: { [g.id]: n } })}
                              />
                            ) : null}
                          </View>
                        ))}
                      </View>
                    ) : null}
                    {isOwner && ch.limits ? (
                      <View style={styles.groupList}>
                        <Text style={styles.groupName}>Jatah harian</Text>
                        {WA_LIMITS.map((l) => (
                          <LimitInput
                            key={l.key}
                            label={l.label}
                            hint={l.hint}
                            value={ch.limits![l.key].set}
                            fallback={ch.limits![l.key].config}
                            disabled={waLimitMut.isPending}
                            onSave={(n) => waLimitMut.mutateAsync({ [l.key]: n })}
                          />
                        ))}
                        {waLimitMut.error ? <ErrorBanner message={waLimitMut.error.message} /> : null}
                      </View>
                    ) : null}
                  </Card>
                ))}
              </View>
            </>
          ) : null}

          {isOwner ? <WebKeysSection /> : null}

          {isOwner ? (
            <>
              <SectionLabel
                right={
                  <Pressable
                    onPress={() => {
                      setCreatedResult(null);
                      setUserFormErr(null);
                      setUserModal(true);
                    }}
                  >
                    <Text style={styles.link}>+ Tambah User</Text>
                  </Pressable>
                }
              >
                {`Akses Multi-User (${usersQuery.data?.users.length ?? 0})`}
              </SectionLabel>
              {(usersQuery.data?.users ?? []).length === 0 ? (
                <Card>
                  <Text style={styles.muted}>
                    Belum ada user tambahan. Tambahkan member untuk memberi akses ruang pribadi atau grup tertentu.
                  </Text>
                </Card>
              ) : (
                <View style={styles.list}>
                  {(usersQuery.data?.users ?? []).map((u) => (
                    <Card key={u.id}>
                      <View style={styles.rowBetween}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.title}>
                            {u.name} <Text style={styles.dim}>({u.id})</Text>
                          </Text>
                          <Text style={styles.dim}>
                            role: {u.role} · {u.scopes.personalSpace ? "pribadi" : "tanpa pribadi"} ·{" "}
                            {u.scopes.groups.length} grup
                          </Text>
                        </View>
                        {u.revokedAt ? (
                          <Badge label="dicabut" tone="danger" />
                        ) : (
                          <ActionButton label="Cabut" compact tone="danger" onPress={() => revokeMut.mutate(u.id)} />
                        )}
                      </View>
                    </Card>
                  ))}
                </View>
              )}
            </>
          ) : null}

          <SectionLabel>Server Tunnel Aktif</SectionLabel>
          <Card>
            <Text style={styles.title}>{server?.name ?? "Belum dipilih"}</Text>
            <Text style={styles.muted}>{server?.url ?? "—"}</Text>
            {overviewQuery.data?.version ? <Text style={styles.muted}>Pralite server v{overviewQuery.data.version}</Text> : null}
            {isOwner || me?.scopes.goals ? (
              <Text style={styles.dim}>
                Stream SSE: {sseStatus}
                {sseError ? ` (${sseError})` : ""}
              </Text>
            ) : null}
            <View style={{ marginTop: spacing.xs }}>
              <ActionButton label="Kelola / Ganti Server" onPress={() => router.push("/connect")} />
            </View>
          </Card>

          <SectionLabel>Aplikasi &amp; Update (OTA)</SectionLabel>
          <Card>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.title}>
                  Pralite Mobile v{update.currentVersion} <Text style={styles.dim}>(rv {update.runtimeVersion})</Text>
                </Text>
                <Text style={styles.muted}>
                  {update.otaReady
                    ? "Update OTA terbaru siap diterapkan!"
                    : update.otaPhase === "downloading"
                      ? "Mengunduh update OTA dari server…"
                      : update.otaPhase === "up_to_date"
                        ? "Bundle OTA sudah paling baru"
                        : update.hasUpdate && update.latest
                          ? `Update APK tersedia: v${update.latest.version}`
                          : "Terhubung ke OTA server Pralite"}
                </Text>
                {update.updateId ? (
                  <Text style={styles.dim}>
                    Build: {update.isEmbedded ? "embedded" : "OTA"} · {update.updateId.slice(0, 8)}
                  </Text>
                ) : null}
              </View>
              {update.otaReady ? (
                <Badge label="OTA Siap" tone="accent" />
              ) : update.hasUpdate ? (
                <Badge label="APK Baru" tone="info" />
              ) : null}
            </View>
            {update.otaPhase === "error" && update.otaMessage ? (
              <Text style={styles.dim}>OTA: {update.otaMessage}</Text>
            ) : null}
            <View style={styles.presetRow}>
              <ActionButton
                label="Cek Update"
                compact
                loading={update.isChecking}
                onPress={() => void update.checkNow()}
              />
              {update.otaReady ? (
                <ActionButton
                  label="Terapkan & Muat Ulang"
                  compact
                  tone="primary"
                  onPress={() => void update.applyOtaUpdate()}
                />
              ) : null}
              {update.hasUpdate ? (
                <ActionButton
                  label={`Unduh APK v${update.latest?.version}`}
                  compact
                  tone={update.otaReady ? "neutral" : "primary"}
                  onPress={() => void update.openDownload()}
                />
              ) : null}
            </View>
          </Card>
        </Column>
      </Columns>

      <Sheet visible={userModal} title="Tambah User Mobile" onClose={() => setUserModal(false)}>
        {createdResult ? (
          <>
            <Text style={styles.muted}>
              Bagikan URI pairing atau token di bawah ini ke perangkat user (hanya tampil sekali):
            </Text>
            <Card>
              <Text selectable style={styles.mono}>
                {createdResult.pairingUri ?? createdResult.token}
              </Text>
            </Card>
            <ActionButton label="Selesai" tone="primary" onPress={() => setUserModal(false)} />
          </>
        ) : (
          <>
            <TextInput
              style={styles.input}
              value={newUserId}
              onChangeText={setNewUserId}
              placeholder="ID user (huruf kecil, mis. budi)"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
            />
            <TextInput
              style={styles.input}
              value={newUserName}
              onChangeText={setNewUserName}
              placeholder="Nama tampilan (mis. Budi)"
              placeholderTextColor={colors.textDim}
            />
            <TextInput
              style={styles.input}
              value={newUserGroups}
              onChangeText={setNewUserGroups}
              placeholder="ID Grup WA dipisah koma (opsional)"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
            />
            <View style={styles.presetRow}>
              <Pressable
                onPress={() => setNewUserPersonal((v) => !v)}
                style={[styles.chip, newUserPersonal && styles.chipActive]}
              >
                <Text style={[styles.chipText, newUserPersonal && styles.chipTextActive]}>
                  {newUserPersonal ? "✓ " : ""}Ruang Pribadi
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setNewUserGoals((v) => !v)}
                style={[styles.chip, newUserGoals && styles.chipActive]}
              >
                <Text style={[styles.chipText, newUserGoals && styles.chipTextActive]}>
                  {newUserGoals ? "✓ " : ""}Akses Goals
                </Text>
              </Pressable>
            </View>
            {userFormErr ? <ErrorBanner message={userFormErr} /> : null}
            <View style={styles.modalActions}>
              <ActionButton label="Batal" onPress={() => setUserModal(false)} />
              <ActionButton
                label="Buat Token"
                tone="primary"
                loading={createUserMut.isPending}
                onPress={() => {
                  if (!newUserId.trim()) {
                    setUserFormErr("ID user wajib diisi.");
                    return;
                  }
                  createUserMut.mutate();
                }}
              />
            </View>
          </>
        )}
      </Sheet>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { ...contentWidth.page, padding: spacing.lg, paddingBottom: 36, gap: spacing.sm },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  list: { gap: spacing.sm },
  title: { color: colors.text, fontSize: 14, fontWeight: "600" },
  bigVal: { color: colors.accent, fontSize: 22, fontWeight: "800" },
  medVal: { color: colors.text, fontSize: 18, fontWeight: "700" },
  muted: { color: colors.textMuted, fontSize: 12 },
  dim: { color: colors.textDim, fontSize: 11 },
  link: { color: colors.accent, fontSize: 12, fontWeight: "600" },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: colors.accent },
  groupList: { gap: spacing.sm, marginTop: spacing.xs, paddingTop: spacing.xs, borderTopWidth: 1, borderColor: colors.border },
  groupItem: { gap: 6 },
  groupName: { color: colors.text, fontSize: 13, fontWeight: "500" },
  miniChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  miniChipText: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  mono: { color: colors.accent, fontSize: 12, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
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
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm },
});
