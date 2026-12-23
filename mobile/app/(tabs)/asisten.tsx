import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import {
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
import { fmtUsd, fmtWhen, GOAL_STATUS_LABEL } from "@/components/format";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import type { ItemSource } from "@/api/types";
import { useApi } from "@/hooks/useApi";
import { useMe } from "@/hooks/useMe";
import { useActiveServer } from "@/store/servers";
import { colors, radii, spacing } from "@/theme/tokens";

type TabKey = "reminder" | "todo" | "catatan" | "memori" | "delegasi";

function formatItemSource(s?: ItemSource): string | null {
  if (!s) return null;
  if (s.scope_type === "group") return `${s.platform_label} · Grup: ${s.name}`;
  if (s.scope_type === "channel") return `${s.platform_label} · ${s.name}`;
  if (s.scope_type === "default") return s.delivery ? `Dashboard → ${s.delivery.platform_label}` : "Dashboard · Pribadi";
  return `${s.platform_label} · ${s.name}`;
}

const DUE_PRESETS = [
  { label: "+15 mnt", getMs: () => Date.now() + 15 * 60_000 },
  { label: "+1 jam", getMs: () => Date.now() + 60 * 60_000 },
  { label: "+3 jam", getMs: () => Date.now() + 3 * 60 * 60_000 },
  {
    label: "Besok 09:00",
    getMs: () => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
      return d.getTime();
    },
  },
];

const REPEAT_PRESETS = [
  { label: "Sekali", value: "" },
  { label: "Tiap hari", value: "FREQ=DAILY" },
  { label: "Hari kerja", value: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
  { label: "Tiap minggu", value: "FREQ=WEEKLY" },
];

export default function AsistenScreen() {
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const isOwner = !me || me.role === "owner";
  const [tab, setTab] = useState<TabKey>("reminder");
  const [spaceFilter, setSpaceFilter] = useState<string>("");
  const [noteQuery, setNoteQuery] = useState("");
  const [showDoneTodos, setShowDoneTodos] = useState(false);

  // Modal Tambah Item (Reminder / Todo / Catatan / Memori)
  const [modalOpen, setModalOpen] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formBody, setFormBody] = useState("");
  const [formTags, setFormTags] = useState("");
  const [formDueMs, setFormDueMs] = useState(() => Date.now() + 60 * 60_000);
  const [formRepeat, setFormRepeat] = useState("");
  const [formErr, setFormErr] = useState<string | null>(null);

  const spaces = isOwner
    ? [
        { id: "", label: "Semua" },
        { id: "private", label: "Pribadi" },
      ]
    : [
        { id: "", label: "Semua" },
        ...(me?.scopes.personalSpace ? [{ id: `usr:${me.id}`, label: "Pribadi" }] : []),
        ...(me?.scopes.groups.map((g) => ({ id: g.id, label: g.name || g.id })) ?? []),
      ];

  const itemsQuery = useQuery({
    queryKey: ["assistant-items", server?.id, spaceFilter],
    queryFn: () => api!.assistantItems(spaceFilter || undefined),
    enabled: !!api,
    refetchInterval: 30_000,
  });

  const memoryQuery = useQuery({
    queryKey: ["memory", server?.id, me?.profile],
    queryFn: () => api!.memory(me?.profile),
    enabled: !!api && tab === "memori" && (isOwner || !!me?.scopes.personalSpace),
  });

  const delegationsQuery = useQuery({
    queryKey: ["delegations", server?.id],
    queryFn: () => api!.delegations(),
    enabled: !!api && tab === "delegasi" && isOwner,
  });

  const itemMut = useMutation({
    mutationFn: (body: Record<string, unknown>) => api!.assistantItemAction(body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["assistant-items", server?.id] });
      void queryClient.invalidateQueries({ queryKey: ["overview", server?.id] });
    },
  });

  const memMut = useMutation({
    mutationFn: (payload: { op: "add" | "remove"; text: string }) =>
      payload.op === "add"
        ? api!.memoryAdd("user", payload.text, me?.profile)
        : api!.memoryRemove("user", payload.text, me?.profile),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["memory", server?.id] }),
  });

  const reminders = itemsQuery.data?.reminders ?? [];
  const todos = itemsQuery.data?.todos ?? [];
  const todosDone = itemsQuery.data?.todosDone ?? [];
  const notes = (itemsQuery.data?.notes ?? []).filter((n) => {
    const q = noteQuery.trim().toLowerCase();
    return !q || `${n.title} ${n.body ?? ""} ${n.tags ?? ""}`.toLowerCase().includes(q);
  });

  const tabs: [TabKey, string][] = [
    ["reminder", `Reminder (${reminders.length})`],
    ["todo", `Todo (${todos.length})`],
    ["catatan", `Catatan (${itemsQuery.data?.notes.length ?? 0})`],
    ...(isOwner || me?.scopes.personalSpace ? ([["memori", "Memori"]] as [TabKey, string][]) : []),
    ...(isOwner ? ([["delegasi", "Delegasi"]] as [TabKey, string][]) : []),
  ];

  function openAddModal() {
    setFormTitle("");
    setFormBody("");
    setFormTags("");
    setFormDueMs(Date.now() + 60 * 60_000);
    setFormRepeat("");
    setFormErr(null);
    setModalOpen(true);
  }

  async function submitModal() {
    setFormErr(null);
    const title = formTitle.trim();
    if (!title) {
      setFormErr(tab === "memori" ? "Isi memori wajib diisi." : "Judul wajib diisi.");
      return;
    }
    try {
      if (tab === "memori") {
        await memMut.mutateAsync({ op: "add", text: title });
      } else {
        const targetChatId =
          spaceFilter && spaceFilter !== "private"
            ? spaceFilter
            : !isOwner && me
              ? me.scopes.personalSpace
                ? `usr:${me.id}`
                : me.scopes.groups[0]?.id
              : undefined;
        await itemMut.mutateAsync({
          op: "create",
          kind: tab === "catatan" ? "note" : tab,
          title,
          body: formBody.trim() || undefined,
          tags: formTags.trim() || undefined,
          ...(tab === "reminder" ? { due_at: formDueMs, repeat: formRepeat || undefined } : {}),
          ...(targetChatId ? { chat_id: targetChatId } : {}),
        });
      }
      setModalOpen(false);
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "Gagal menyimpan");
    }
  }

  const isRefreshing = itemsQuery.isRefetching || memoryQuery.isRefetching || delegationsQuery.isRefetching;
  const activeErr =
    tab === "memori" ? memoryQuery.error : tab === "delegasi" ? delegationsQuery.error : itemsQuery.error;

  return (
    <View style={styles.screen}>
      {spaces.length > 1 && tab !== "memori" && tab !== "delegasi" ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          style={styles.chipsWrap}
        >
          {spaces.map((sp) => {
            const active = spaceFilter === sp.id;
            return (
              <Pressable
                key={sp.id || "all"}
                onPress={() => setSpaceFilter(sp.id)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{sp.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabRow}
        style={styles.tabBarWrap}
      >
        {tabs.map(([key, label]) => {
          const active = tab === key;
          return (
            <Pressable
              key={key}
              onPress={() => setTab(key)}
              style={[styles.tabBtn, active && styles.tabBtnActive]}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void itemsQuery.refetch();
              if (tab === "memori") void memoryQuery.refetch();
              if (tab === "delegasi") void delegationsQuery.refetch();
            }}
            tintColor={colors.accent}
          />
        }
      >
        {activeErr ? <ErrorBanner message={activeErr.message} onRetry={() => void itemsQuery.refetch()} /> : null}

        {tab === "reminder" ? (
          reminders.length === 0 ? (
            <EmptyState
              title="Tidak ada reminder aktif"
              description="Tekan tombol + di kanan bawah untuk membuat reminder baru."
            />
          ) : (
            reminders.map((r) => {
              const late = (r.due_at ?? 0) < Date.now();
              return (
                <Card key={r.id} style={late ? styles.lateCard : undefined}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.title}>{r.title}</Text>
                    <Badge label={fmtWhen(r.due_at)} tone={late ? "danger" : "accent"} />
                  </View>
                  <View style={styles.metaRow}>
                    {formatItemSource(r.source) ? (
                      <Badge label={formatItemSource(r.source)!} tone={r.source?.scope_type === "group" ? "accent" : "info"} />
                    ) : null}
                    {r.repeat_label ? <Badge label={`Ulang: ${r.repeat_label}`} tone="info" /> : null}
                  </View>
                  {r.body ? <Text style={styles.body}>{r.body}</Text> : null}
                  <View style={styles.actions}>
                    <ActionButton
                      label="+10m"
                      compact
                      onPress={() => itemMut.mutate({ op: "snooze", id: r.id, minutes: 10 })}
                    />
                    <ActionButton
                      label="+1j"
                      compact
                      onPress={() => itemMut.mutate({ op: "snooze", id: r.id, minutes: 60 })}
                    />
                    {!r.repeat ? (
                      <ActionButton
                        label="Selesai"
                        compact
                        tone="primary"
                        onPress={() => itemMut.mutate({ op: "done", id: r.id })}
                      />
                    ) : null}
                    <ActionButton
                      label="Batal"
                      compact
                      tone="danger"
                      onPress={() => itemMut.mutate({ op: "cancel", id: r.id })}
                    />
                  </View>
                </Card>
              );
            })
          )
        ) : null}

        {tab === "todo" ? (
          <>
            {todos.length === 0 ? (
              <EmptyState title="Todo kosong" description="Semua daftar tugas sudah beres." />
            ) : (
              todos.map((t) => (
                <Card key={t.id}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.title}>{t.title}</Text>
                    <ActionButton
                      label="Selesai"
                      compact
                      tone="primary"
                      onPress={() => itemMut.mutate({ op: "done", id: t.id })}
                    />
                  </View>
                  <View style={styles.metaRow}>
                    {formatItemSource(t.source) ? (
                      <Badge label={formatItemSource(t.source)!} tone={t.source?.scope_type === "group" ? "accent" : "info"} />
                    ) : null}
                    {t.progress ? <Badge label={t.progress} tone="info" /> : null}
                  </View>
                  {t.body ? <Text style={styles.body}>{t.body}</Text> : null}
                  <View style={styles.actions}>
                    <ActionButton
                      label="Hapus"
                      compact
                      tone="danger"
                      onPress={() => itemMut.mutate({ op: "cancel", id: t.id })}
                    />
                  </View>
                </Card>
              ))
            )}
            {todosDone.length > 0 ? (
              <Pressable onPress={() => setShowDoneTodos((v) => !v)} style={{ paddingVertical: spacing.sm }}>
                <Text style={styles.link}>
                  {showDoneTodos ? "▾" : "▸"} Riwayat selesai / batal ({todosDone.length})
                </Text>
              </Pressable>
            ) : null}
            {showDoneTodos
              ? todosDone.map((t) => (
                  <Card key={t.id} style={{ opacity: 0.72 }}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.muted}>{t.title}</Text>
                      <ActionButton
                        label="Buka lagi"
                        compact
                        onPress={() => itemMut.mutate({ op: "reopen", id: t.id })}
                      />
                    </View>
                  </Card>
                ))
              : null}
          </>
        ) : null}

        {tab === "catatan" ? (
          <>
            <TextInput
              style={styles.searchInput}
              value={noteQuery}
              onChangeText={setNoteQuery}
              placeholder="Saring catatan (judul, isi, tag)…"
              placeholderTextColor={colors.textDim}
            />
            {notes.length === 0 ? (
              <EmptyState title="Belum ada catatan" description="Tekan + untuk menyimpan catatan baru." />
            ) : (
              notes.map((n) => (
                <Card key={n.id}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.title}>{n.title}</Text>
                    <ActionButton
                      label="Hapus"
                      compact
                      tone="danger"
                      onPress={() => itemMut.mutate({ op: "cancel", id: n.id })}
                    />
                  </View>
                  {formatItemSource(n.source) ? (
                    <View style={styles.metaRow}>
                      <Badge label={formatItemSource(n.source)!} tone={n.source?.scope_type === "group" ? "accent" : "info"} />
                    </View>
                  ) : null}
                  {n.body ? <Text style={styles.body}>{n.body}</Text> : null}
                  {n.tags ? <Text style={styles.dim}>#{n.tags}</Text> : null}
                </Card>
              ))
            )}
          </>
        ) : null}

        {tab === "memori" ? (
          <>
            <Card>
              <Text style={styles.title}>Memori Preferensi User</Text>
              <Text style={styles.muted}>
                {isOwner
                  ? "Disimpan di ~/.pralite/USER.md (terpisah dari user non-owner)."
                  : "Memori pribadimu terisolasi khusus untuk akunmu sendiri."}
              </Text>
            </Card>
            {(memoryQuery.data?.entries.user ?? []).length === 0 ? (
              <EmptyState title="Memori masih kosong" description="Tambahkan preferensi agar asisten selalu mengingatnya." />
            ) : (
              (memoryQuery.data?.entries.user ?? []).map((entry, idx) => (
                <Card key={`${idx}-${entry.slice(0, 16)}`}>
                  <Text style={styles.body}>{entry}</Text>
                  <View style={styles.actions}>
                    <ActionButton
                      label="Hapus"
                      compact
                      tone="danger"
                      onPress={() => memMut.mutate({ op: "remove", text: entry })}
                    />
                  </View>
                </Card>
              ))
            )}
          </>
        ) : null}

        {tab === "delegasi" && isOwner ? (
          (delegationsQuery.data ?? []).length === 0 ? (
            <EmptyState
              title="Belum ada delegasi"
              description="Delegasi pekerjaan dari chat asisten ke worker proyek akan muncul di sini."
            />
          ) : (
            (delegationsQuery.data ?? []).map((d) => (
              <Pressable
                key={d.id}
                disabled={!d.goal || !d.local}
                onPress={() => {
                  if (d.goal && d.local) {
                    router.push({ pathname: "/goal/[goalId]", params: { goalId: d.goal.id } });
                  }
                }}
              >
                <Card>
                  <View style={styles.rowBetween}>
                    <Text style={styles.title}>{d.title}</Text>
                    <Badge
                      label={d.goal ? (GOAL_STATUS_LABEL[d.goal.status] ?? d.goal.status) : d.status}
                      tone={d.goal?.status === "done" ? "accent" : d.goal?.status === "failed" ? "danger" : "warn"}
                    />
                  </View>
                  <View style={styles.metaRow}>
                    <Badge label={d.workspace} tone="info" />
                    <Badge label={d.profile} />
                    {d.goal?.used_cost_usd ? <Text style={styles.dim}>{fmtUsd(d.goal.used_cost_usd)}</Text> : null}
                  </View>
                  {d.goal?.last_error ? <Text style={styles.errText}>{d.goal.last_error}</Text> : null}
                </Card>
              </Pressable>
            ))
          )
        ) : null}
      </ScrollView>

      {tab !== "delegasi" ? (
        <Pressable onPress={openAddModal} style={styles.fab}>
          <Text style={styles.fabText}>+</Text>
        </Pressable>
      ) : null}

      <Modal visible={modalOpen} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) }]}>
            <Text style={styles.modalTitle}>
              {tab === "reminder"
                ? "Tambah Reminder"
                : tab === "todo"
                  ? "Tambah Todo"
                  : tab === "catatan"
                    ? "Tambah Catatan"
                    : "Tambah Memori User"}
            </Text>

            <TextInput
              style={styles.input}
              value={formTitle}
              onChangeText={setFormTitle}
              placeholder={
                tab === "reminder"
                  ? "Ingetin apa? mis. Bayar listrik"
                  : tab === "todo"
                    ? "Hal yang mau dikerjakan…"
                    : tab === "catatan"
                      ? "Judul catatan"
                      : "mis. Panggil saya Bos, gunakan bahasa Indonesia"
              }
              placeholderTextColor={colors.textDim}
            />

            {tab === "reminder" ? (
              <>
                <Text style={styles.dim}>Jadwal: {fmtWhen(formDueMs)}</Text>
                <View style={styles.presetRow}>
                  {DUE_PRESETS.map((p) => (
                    <Pressable
                      key={p.label}
                      onPress={() => setFormDueMs(p.getMs())}
                      style={styles.chip}
                    >
                      <Text style={styles.chipText}>{p.label}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.dim}>Pengulangan</Text>
                <View style={styles.presetRow}>
                  {REPEAT_PRESETS.map((rp) => (
                    <Pressable
                      key={rp.label}
                      onPress={() => setFormRepeat(rp.value)}
                      style={[styles.chip, formRepeat === rp.value && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, formRepeat === rp.value && styles.chipTextActive]}>
                        {rp.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            {tab !== "memori" ? (
              <TextInput
                style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]}
                value={formBody}
                onChangeText={setFormBody}
                placeholder="Detail / isi (opsional)"
                placeholderTextColor={colors.textDim}
                multiline
              />
            ) : null}

            {tab === "catatan" || tab === "todo" ? (
              <TextInput
                style={styles.input}
                value={formTags}
                onChangeText={setFormTags}
                placeholder="Tag opsional (mis. kantor, pribadi)"
                placeholderTextColor={colors.textDim}
              />
            ) : null}

            {formErr ? <ErrorBanner message={formErr} /> : null}

            <View style={styles.modalActions}>
              <ActionButton label="Batal" onPress={() => setModalOpen(false)} />
              <ActionButton
                label="Simpan"
                tone="primary"
                onPress={() => void submitModal()}
                loading={itemMut.isPending || memMut.isPending}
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
  chipsWrap: { maxHeight: 46, flexGrow: 0 },
  chips: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.xs, alignItems: "center" },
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
  tabBarWrap: { maxHeight: 48, flexGrow: 0 },
  tabRow: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs, alignItems: "center" },
  tabBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabBtnActive: { backgroundColor: colors.surfaceElevated, borderColor: colors.accent },
  tabText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  tabTextActive: { color: colors.accent },
  content: { padding: spacing.lg, paddingTop: spacing.xs, gap: spacing.sm, paddingBottom: 92 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  metaRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  title: { color: colors.text, fontSize: 14, fontWeight: "600", flex: 1 },
  body: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  muted: { color: colors.textMuted, fontSize: 12 },
  dim: { color: colors.textDim, fontSize: 11 },
  errText: { color: colors.danger, fontSize: 12 },
  link: { color: colors.accent, fontSize: 13, fontWeight: "600" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  lateCard: { borderColor: colors.danger },
  searchInput: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    color: colors.text,
    fontSize: 13,
  },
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "flex-end",
  },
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
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm, marginTop: spacing.xs },
});
