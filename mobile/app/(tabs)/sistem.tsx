import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { WaLimitKey, WaLimitsPatch } from "@/api/types";
import { LimitInput } from "@/components/fields";
import { fmtTokens, fmtUsd } from "@/components/format";
import { Column, Columns, Sheet } from "@/components/layout";
import { ProviderLoginSection } from "@/components/ProviderLoginSection";
import { ActionButton, Badge, Card, ErrorBanner, SectionLabel, StatusDot } from "@/components/ui";
import { ConfirmSheet } from "@/components/ui/ConfirmSheet";
import { useToast } from "@/components/ui/Toast";
import { WebKeysSection } from "@/components/WebKeysSection";
import { ModelPickerSheet } from "@/features/system/ModelPickerSheet";
import { useApi } from "@/hooks/useApi";
import { useMe } from "@/hooks/useMe";
import { useMobileUpdate } from "@/hooks/useMobileUpdate";
import { usePreferencesStore, type ThemeMode } from "@/store/preferences";
import { useActiveServer } from "@/store/servers";
import { useSseStore } from "@/store/sse";
import { useTheme } from "@/theme/ThemeContext";
import { contentWidth, radii, spacing } from "@/theme/tokens";
import { copyOrShareText } from "@/utils/clipboard";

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

const THEME_OPTIONS: { id: ThemeMode; label: string }[] = [
  { id: "carbon", label: "Carbon Dark" },
  { id: "oled", label: "OLED Black" },
  { id: "light", label: "Clean Light" },
];

export default function SistemScreen() {
  const palette = useTheme();
  const themeMode = usePreferencesStore((s) => s.theme);
  const setTheme = usePreferencesStore((s) => s.setTheme);
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const update = useMobileUpdate();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const sseStatus = useSseStore((s) => s.status);
  const sseError = useSseStore((s) => s.lastError);

  const isOwner = !me || me.role === "owner";
  const canUsage = isOwner || !!me?.scopes.usage;
  const canSystem = isOwner || !!me?.scopes.system;

  // Picker model worker / asisten
  const [modelPicker, setModelPicker] = useState<"worker" | "assistant" | null>(null);

  // Modal buat user baru / hasil rotasi token (khusus owner)
  const [userModal, setUserModal] = useState(false);
  const [newUserId, setNewUserId] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserGroups, setNewUserGroups] = useState("");
  const [newUserPersonal, setNewUserPersonal] = useState(true);
  const [newUserGoals, setNewUserGoals] = useState(false);
  const [createdResult, setCreatedResult] = useState<{ title?: string; token: string; pairingUri?: string } | null>(null);
  const [userFormErr, setUserFormErr] = useState<string | null>(null);

  // Konfirmasi aksi berisiko pada user
  const [userConfirm, setUserConfirm] = useState<{ kind: "revoke" | "delete" | "rotate"; id: string; name: string } | null>(null);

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
    onSuccess: (_r, effort) => {
      void queryClient.invalidateQueries({ queryKey: ["models", server?.id] });
      toast.show({ message: `Effort diubah ke ${effort ?? "default"}`, tone: "accent" });
    },
  });

  const waGroupMut = useMutation({
    mutationFn: ({ id, mode }: { id: string; mode: string | null }) => api!.setWhatsappGroup(id, mode),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["channels", server?.id] });
      toast.show("Mode grup diperbarui");
    },
  });

  const waLimitMut = useMutation({
    mutationFn: (patch: WaLimitsPatch) => api!.setWhatsappLimits(patch),
    onSuccess: (report) => {
      queryClient.setQueryData(["channels", server?.id], report);
      toast.show("Jatah harian disimpan");
    },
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
      setCreatedResult({ title: "User Mobile Dibuat", token: res.token, pairingUri: res.pairingUri });
      setNewUserId("");
      setNewUserName("");
      setNewUserGroups("");
      void queryClient.invalidateQueries({ queryKey: ["users", server?.id] });
    },
    onError: (e) => setUserFormErr(e instanceof Error ? e.message : "Gagal membuat user"),
  });

  const revokeMut = useMutation({
    mutationFn: (id: string) => api!.userRevoke(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["users", server?.id] });
      toast.show({ message: "Akses user dicabut", tone: "warn" });
    },
  });

  const rotateMut = useMutation({
    mutationFn: (id: string) => api!.userRotate(id),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["users", server?.id] });
      const pairingUri = server?.url
        ? `pralite://connect?url=${encodeURIComponent(server.url)}&token=${encodeURIComponent(res.token)}&name=${encodeURIComponent(res.user.name)}`
        : undefined;
      setCreatedResult({ title: `Token Baru · ${res.user.name}`, token: res.token, pairingUri });
      setUserModal(true);
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Gagal rotasi token", tone: "danger" }),
  });

  const deleteUserMut = useMutation({
    mutationFn: (id: string) => api!.userDelete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["users", server?.id] });
      toast.show({ message: "User dihapus permanen", tone: "warn" });
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Gagal menghapus user", tone: "danger" }),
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
      style={[styles.screen, { backgroundColor: palette.bg }]}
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
          tintColor={palette.accent}
        />
      }
    >
      {err ? <ErrorBanner message={err.message} onRetry={() => void usageQuery.refetch()} /> : null}

      <Columns>
        <Column>
          <SectionLabel>Akun Aktif</SectionLabel>
          <Card>
            <View style={styles.rowBetween}>
              <Text style={[styles.title, { color: palette.text }]}>{me?.name ?? "Owner"}</Text>
              <Badge label={me?.role ?? "owner"} tone="accent" />
            </View>
            <Text style={[styles.muted, { color: palette.textMuted }]}>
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

          <SectionLabel>Tampilan</SectionLabel>
          <Card>
            <Text style={[styles.muted, { color: palette.textMuted }]}>Tema Warna</Text>
            <View style={styles.presetRow}>
              {THEME_OPTIONS.map((t) => {
                const active = themeMode === t.id;
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => void setTheme(t.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? palette.accentDim : palette.bg,
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </Card>

          {canUsage ? (
            <>
              <SectionLabel
                right={
                  <Pressable onPress={() => router.push("/usage")}>
                    <Text style={[styles.link, { color: palette.accent }]}>Detail →</Text>
                  </Pressable>
                }
              >
                Pemakaian (7 Hari)
              </SectionLabel>
              <Pressable onPress={() => router.push("/usage")}>
                <Card>
                  <View style={styles.rowBetween}>
                    <View>
                      <Text style={[styles.dim, { color: palette.textDim }]}>Total Biaya</Text>
                      <Text style={[styles.bigVal, { color: palette.accent }]}>{fmtUsd(totals?.cost_usd)}</Text>
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <Text style={[styles.dim, { color: palette.textDim }]}>Total Token</Text>
                      <Text style={[styles.medVal, { color: palette.text }]}>{fmtTokens(totalTokens)}</Text>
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
                <Text style={[styles.muted, { color: palette.textMuted }]}>
                  Worker: {modelsQuery.data?.current ?? "otomatis (failover)"}
                </Text>
                <Text style={[styles.muted, { color: palette.textMuted }]}>
                  Asisten: {modelsQuery.data?.assistant?.model ?? modelsQuery.data?.assistant?.profileModel ?? "otomatis"}
                </Text>
                <View style={styles.presetRow}>
                  <ActionButton label="Pilih Model Worker" compact onPress={() => setModelPicker("worker")} />
                  <ActionButton label="Pilih Model Asisten" compact onPress={() => setModelPicker("assistant")} />
                </View>
                <Text style={[styles.dim, { color: palette.textDim, marginTop: 4 }]}>Effort Default</Text>
                <View style={styles.presetRow}>
                  {EFFORTS.map((ef) => {
                    const active = (modelsQuery.data?.effort ?? null) === ef.value;
                    return (
                      <Pressable
                        key={ef.label}
                        onPress={() => effortMut.mutate(ef.value)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? palette.accentDim : palette.bg,
                            borderColor: active ? palette.accent : palette.border,
                          },
                        ]}
                      >
                        <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>
                          {ef.label}
                        </Text>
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
                      <Text style={[styles.title, { color: palette.text }]}>{ch.label || ch.id}</Text>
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
                    {ch.bot ? <Text style={[styles.muted, { color: palette.textMuted }]}>{ch.bot}</Text> : null}
                    {ch.detail ? <Text style={[styles.muted, { color: palette.textMuted }]}>{ch.detail}</Text> : null}
                    {isOwner && ch.groups && ch.groups.length > 0 ? (
                      <View style={[styles.groupList, { borderColor: palette.border }]}>
                        {ch.groups.map((g) => (
                          <View key={g.id} style={styles.groupItem}>
                            <Text style={[styles.groupName, { color: palette.text }]} numberOfLines={1}>
                              {g.subject || g.name || g.id}
                            </Text>
                            <View style={styles.presetRow}>
                              {WA_MODES.map((m) => {
                                const active = (g.setting ?? null) === m.value;
                                return (
                                  <Pressable
                                    key={m.label}
                                    onPress={() => waGroupMut.mutate({ id: g.id, mode: m.value })}
                                    style={[
                                      styles.miniChip,
                                      {
                                        backgroundColor: active ? palette.accentDim : palette.bg,
                                        borderColor: active ? palette.accent : palette.border,
                                      },
                                    ]}
                                  >
                                    <Text style={[styles.miniChipText, { color: active ? palette.accent : palette.textMuted }]}>
                                      {m.label}
                                    </Text>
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
                      <View style={[styles.groupList, { borderColor: palette.border }]}>
                        <Text style={[styles.groupName, { color: palette.text }]}>Jatah harian</Text>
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
                    <Text style={[styles.link, { color: palette.accent }]}>+ Tambah User</Text>
                  </Pressable>
                }
              >
                {`Akses Multi-User (${usersQuery.data?.users.length ?? 0})`}
              </SectionLabel>
              {(usersQuery.data?.users ?? []).length === 0 ? (
                <Card>
                  <Text style={[styles.muted, { color: palette.textMuted }]}>
                    Belum ada user tambahan. Tambahkan member untuk memberi akses ruang pribadi atau grup tertentu.
                  </Text>
                </Card>
              ) : (
                <View style={styles.list}>
                  {(usersQuery.data?.users ?? []).map((u) => (
                    <Card key={u.id}>
                      <View style={styles.rowBetween}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.title, { color: palette.text }]}>
                            {u.name} <Text style={[styles.dim, { color: palette.textDim }]}>({u.id})</Text>
                          </Text>
                          <Text style={[styles.dim, { color: palette.textDim }]}>
                            role: {u.role} · {u.scopes.personalSpace ? "pribadi" : "tanpa pribadi"} ·{" "}
                            {u.scopes.groups.length} grup
                          </Text>
                        </View>
                        {u.revokedAt ? <Badge label="dicabut" tone="danger" /> : null}
                      </View>
                      <View style={styles.presetRow}>
                        {!u.revokedAt ? (
                          <>
                            <ActionButton
                              label="Rotasi Token"
                              compact
                              onPress={() => setUserConfirm({ kind: "rotate", id: u.id, name: u.name })}
                            />
                            <ActionButton
                              label="Cabut"
                              compact
                              tone="danger"
                              onPress={() => setUserConfirm({ kind: "revoke", id: u.id, name: u.name })}
                            />
                          </>
                        ) : null}
                        <ActionButton
                          label="Hapus"
                          compact
                          tone="danger"
                          onPress={() => setUserConfirm({ kind: "delete", id: u.id, name: u.name })}
                        />
                      </View>
                    </Card>
                  ))}
                </View>
              )}
            </>
          ) : null}

          <SectionLabel>Server Tunnel Aktif</SectionLabel>
          <Card>
            <Text style={[styles.title, { color: palette.text }]}>{server?.name ?? "Belum dipilih"}</Text>
            <Text style={[styles.muted, { color: palette.textMuted }]}>{server?.url ?? "—"}</Text>
            {overviewQuery.data?.version ? (
              <Text style={[styles.muted, { color: palette.textMuted }]}>Pralite server v{overviewQuery.data.version}</Text>
            ) : null}
            {isOwner || me?.scopes.goals ? (
              <Text style={[styles.dim, { color: palette.textDim }]}>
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
                <Text style={[styles.title, { color: palette.text }]}>
                  Pralite Mobile v{update.currentVersion}{" "}
                  <Text style={[styles.dim, { color: palette.textDim }]}>(rv {update.runtimeVersion})</Text>
                </Text>
                <Text style={[styles.muted, { color: palette.textMuted }]}>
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
                  <Text style={[styles.dim, { color: palette.textDim }]}>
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
              <Text style={[styles.dim, { color: palette.textDim }]}>OTA: {update.otaMessage}</Text>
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

      <Sheet
        visible={userModal}
        title={createdResult?.title ?? "Tambah User Mobile"}
        onClose={() => setUserModal(false)}
      >
        {createdResult ? (
          <>
            <Text style={[styles.muted, { color: palette.textMuted }]}>
              Bagikan URI pairing atau token di bawah ini ke perangkat user (hanya tampil sekali):
            </Text>
            <Card>
              <Text selectable style={[styles.mono, { color: palette.accent }]}>
                {createdResult.pairingUri ?? createdResult.token}
              </Text>
            </Card>
            <View style={styles.presetRow}>
              <ActionButton
                label="Salin / Bagikan URI"
                tone="primary"
                compact
                onPress={async () => {
                  const res = await copyOrShareText(
                    createdResult.pairingUri ?? createdResult.token,
                    "Pairing URI Pralite",
                  );
                  if (res === "copied") toast.show({ message: "Pairing URI disalin", tone: "accent" });
                }}
              />
              <ActionButton label="Selesai" compact onPress={() => setUserModal(false)} />
            </View>
          </>
        ) : (
          <>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: palette.bg, borderColor: palette.borderStrong, color: palette.text },
              ]}
              value={newUserId}
              onChangeText={setNewUserId}
              placeholder="ID user (huruf kecil, mis. budi)"
              placeholderTextColor={palette.textDim}
              autoCapitalize="none"
            />
            <TextInput
              style={[
                styles.input,
                { backgroundColor: palette.bg, borderColor: palette.borderStrong, color: palette.text },
              ]}
              value={newUserName}
              onChangeText={setNewUserName}
              placeholder="Nama tampilan (mis. Budi)"
              placeholderTextColor={palette.textDim}
            />
            <TextInput
              style={[
                styles.input,
                { backgroundColor: palette.bg, borderColor: palette.borderStrong, color: palette.text },
              ]}
              value={newUserGroups}
              onChangeText={setNewUserGroups}
              placeholder="ID Grup WA dipisah koma (opsional)"
              placeholderTextColor={palette.textDim}
              autoCapitalize="none"
            />
            <View style={styles.presetRow}>
              <Pressable
                onPress={() => setNewUserPersonal((v) => !v)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: newUserPersonal ? palette.accentDim : palette.bg,
                    borderColor: newUserPersonal ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text style={[styles.chipText, { color: newUserPersonal ? palette.accent : palette.textMuted }]}>
                  {newUserPersonal ? "✓ " : ""}Ruang Pribadi
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setNewUserGoals((v) => !v)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: newUserGoals ? palette.accentDim : palette.bg,
                    borderColor: newUserGoals ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text style={[styles.chipText, { color: newUserGoals ? palette.accent : palette.textMuted }]}>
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

      <ConfirmSheet
        visible={!!userConfirm}
        title={
          userConfirm?.kind === "rotate"
            ? "Rotasi Token User?"
            : userConfirm?.kind === "delete"
              ? "Hapus User Permanen?"
              : "Cabut Akses User?"
        }
        message={
          userConfirm?.kind === "rotate"
            ? `Token lama milik ${userConfirm.name} akan langsung tidak berlaku dan diganti token baru.`
            : userConfirm?.kind === "delete"
              ? `Akun ${userConfirm.name} (${userConfirm.id}) akan dihapus permanen dari daftar.`
              : `Akses perangkat milik ${userConfirm?.name ?? ""} akan langsung dicabut (401).`
        }
        confirmLabel={
          userConfirm?.kind === "rotate" ? "Rotasi Token" : userConfirm?.kind === "delete" ? "Hapus" : "Cabut Akses"
        }
        tone={userConfirm?.kind === "rotate" ? "primary" : "danger"}
        loading={revokeMut.isPending || rotateMut.isPending || deleteUserMut.isPending}
        onClose={() => setUserConfirm(null)}
        onConfirm={() => {
          const target = userConfirm;
          setUserConfirm(null);
          if (!target) return;
          if (target.kind === "revoke") revokeMut.mutate(target.id);
          else if (target.kind === "rotate") rotateMut.mutate(target.id);
          else deleteUserMut.mutate(target.id);
        }}
      />

      <ModelPickerSheet
        visible={!!modelPicker}
        target={modelPicker ?? "worker"}
        data={modelsQuery.data}
        onClose={() => setModelPicker(null)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { ...contentWidth.page, padding: spacing.lg, paddingBottom: 36, gap: spacing.sm },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  list: { gap: spacing.sm },
  title: { fontSize: 14, fontWeight: "600" },
  bigVal: { fontSize: 22, fontWeight: "800" },
  medVal: { fontSize: 18, fontWeight: "700" },
  muted: { fontSize: 12 },
  dim: { fontSize: 11 },
  link: { fontSize: 12, fontWeight: "600" },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: "600" },
  groupList: { gap: spacing.sm, marginTop: spacing.xs, paddingTop: spacing.xs, borderTopWidth: 1 },
  groupItem: { gap: 6 },
  groupName: { fontSize: 13, fontWeight: "500" },
  miniChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  miniChipText: { fontSize: 11, fontWeight: "600" },
  mono: { fontSize: 12, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  input: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
  },
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm },
});
