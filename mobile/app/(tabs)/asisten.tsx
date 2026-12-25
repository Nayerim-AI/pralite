import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { AssistantItem, ItemSource } from "@/api/types";
import { MarkdownRenderer } from "@/components/content/MarkdownRenderer";
import { fmtUsd, fmtWhen, GOAL_STATUS_LABEL } from "@/components/format";
import { ReminderSchedulePicker } from "@/components/forms/DateTimeSheet";
import { CardGrid, Sheet } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import { ConfirmSheet } from "@/components/ui/ConfirmSheet";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { useApi } from "@/hooks/useApi";
import { useMe } from "@/hooks/useMe";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { contentWidth, radii, spacing } from "@/theme/tokens";

type TabKey = "reminder" | "todo" | "catatan" | "memori" | "delegasi";

function formatItemSource(s?: ItemSource): string | null {
  if (!s) return null;
  if (s.scope_type === "group") return `${s.platform_label} · Grup: ${s.name}`;
  if (s.scope_type === "channel") return `${s.platform_label} · ${s.name}`;
  if (s.scope_type === "default") return s.delivery ? `Dashboard → ${s.delivery.platform_label}` : "Dashboard · Pribadi";
  return `${s.platform_label} · ${s.name}`;
}

export default function AsistenScreen() {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const { data: me } = useMe();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const routeParams = useLocalSearchParams<{ add?: string }>();

  const isOwner = !me || me.role === "owner";
  const [tab, setTab] = useState<TabKey>("reminder");
  const [spaceFilter, setSpaceFilter] = useState<string>("");
  const [noteQuery, setNoteQuery] = useState("");
  const [activeTag, setActiveTag] = useState<string>("");
  const [showDoneTodos, setShowDoneTodos] = useState(false);

  // Modal Tambah / Edit Item
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<AssistantItem | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formBody, setFormBody] = useState("");
  const [formTags, setFormTags] = useState("");
  const [formDueMs, setFormDueMs] = useState(() => Date.now() + 60 * 60_000);
  const [formRepeat, setFormRepeat] = useState("");
  const [formErr, setFormErr] = useState<string | null>(null);

  // Konfirmasi hapus permanen (Catatan / Memori)
  const [confirmDelete, setConfirmDelete] = useState<
    | { kind: "note"; id: string; title: string }
    | { kind: "memory"; text: string }
    | null
  >(null);

  // Tangkap quick action dari Beranda (?add=reminder atau ?add=catatan)
  useEffect(() => {
    if (routeParams.add === "reminder" || routeParams.add === "catatan" || routeParams.add === "todo") {
      setTab(routeParams.add);
      setEditingItem(null);
      setFormTitle("");
      setFormBody("");
      setFormTags("");
      setFormDueMs(Date.now() + 60 * 60_000);
      setFormRepeat("");
      setFormErr(null);
      setModalOpen(true);
      router.setParams({ add: undefined });
    }
  }, [routeParams.add, router]);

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
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Aksi gagal", tone: "danger" }),
  });

  const memMut = useMutation({
    mutationFn: (payload: { op: "add" | "remove"; text: string }) =>
      payload.op === "add"
        ? api!.memoryAdd("user", payload.text, me?.profile)
        : api!.memoryRemove("user", payload.text, me?.profile),
    onSuccess: (_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["memory", server?.id] });
      toast.show({
        message: vars.op === "add" ? "Memori ditambahkan" : "Memori dihapus",
        tone: "accent",
      });
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Gagal mengubah memori", tone: "danger" }),
  });

  const reminders = itemsQuery.data?.reminders ?? [];
  const todos = itemsQuery.data?.todos ?? [];
  const todosDone = itemsQuery.data?.todosDone ?? [];
  const rawNotes = itemsQuery.data?.notes ?? [];

  const allNoteTags = Array.from(
    new Set(
      rawNotes
        .flatMap((n) => (n.tags ? n.tags.split(/[,\s]+/) : []))
        .map((t) => t.replace(/^#/, "").trim())
        .filter(Boolean),
    ),
  ).slice(0, 12);

  const notes = rawNotes.filter((n) => {
    if (activeTag && !(n.tags ?? "").toLowerCase().includes(activeTag.toLowerCase())) return false;
    const q = noteQuery.trim().toLowerCase();
    return !q || `${n.title} ${n.body ?? ""} ${n.tags ?? ""}`.toLowerCase().includes(q);
  });

  const tabs: [TabKey, string][] = [
    ["reminder", `Reminder (${reminders.length})`],
    ["todo", `Todo (${todos.length})`],
    ["catatan", `Catatan (${rawNotes.length})`],
    ...(isOwner || me?.scopes.personalSpace ? ([["memori", "Memori"]] as [TabKey, string][]) : []),
    ...(isOwner ? ([["delegasi", "Delegasi"]] as [TabKey, string][]) : []),
  ];

  function openAddModal() {
    setEditingItem(null);
    setFormTitle("");
    setFormBody("");
    setFormTags("");
    setFormDueMs(Date.now() + 60 * 60_000);
    setFormRepeat("");
    setFormErr(null);
    setModalOpen(true);
  }

  function openEditModal(item: AssistantItem) {
    setEditingItem(item);
    setFormTitle(item.title);
    setFormBody(item.body ?? "");
    setFormTags(item.tags ?? "");
    setFormDueMs(item.due_at ?? Date.now() + 60 * 60_000);
    setFormRepeat(item.repeat ?? "");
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
      } else if (editingItem) {
        await itemMut.mutateAsync({
          op: "update",
          id: editingItem.id,
          title,
          body: formBody.trim(),
          tags: formTags.trim(),
          ...(editingItem.kind === "reminder" ? { due_at: formDueMs, repeat: formRepeat } : {}),
        });
        toast.show({ message: "Perubahan disimpan", tone: "accent" });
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
        toast.show({ message: "Item ditambahkan", tone: "accent" });
      }
      setModalOpen(false);
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "Gagal menyimpan");
    }
  }

  function runUndoableAction(id: string, op: "done" | "cancel", label: string) {
    itemMut.mutate(
      { op, id },
      {
        onSuccess: () => {
          toast.show({
            message: label,
            tone: op === "done" ? "accent" : "warn",
            actionLabel: "Urungkan",
            onAction: () => itemMut.mutate({ op: "reopen", id }),
          });
        },
      },
    );
  }

  const isRefreshing = itemsQuery.isRefetching || memoryQuery.isRefetching || delegationsQuery.isRefetching;
  const activeErr =
    tab === "memori" ? memoryQuery.error : tab === "delegasi" ? delegationsQuery.error : itemsQuery.error;
  const isInitialLoading =
    (tab === "memori" && memoryQuery.isLoading && !memoryQuery.data) ||
    (tab === "delegasi" && delegationsQuery.isLoading && !delegationsQuery.data) ||
    (tab !== "memori" && tab !== "delegasi" && itemsQuery.isLoading && !itemsQuery.data);

  return (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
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
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? palette.accentDim : palette.surface,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>
                  {sp.label}
                </Text>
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
              style={[
                styles.tabBtn,
                {
                  backgroundColor: active ? palette.surfaceElevated : palette.surface,
                  borderColor: active ? palette.accent : palette.border,
                },
              ]}
            >
              <Text style={[styles.tabText, { color: active ? palette.accent : palette.textMuted }]}>{label}</Text>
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
            tintColor={palette.accent}
          />
        }
      >
        {activeErr ? <ErrorBanner message={activeErr.message} onRetry={() => void itemsQuery.refetch()} /> : null}

        {isInitialLoading ? (
          <SkeletonList count={4} />
        ) : (
          <>
            {tab === "reminder" ? (
              reminders.length === 0 ? (
                <EmptyState
                  title="Tidak ada reminder aktif"
                  description="Tekan tombol + di kanan bawah untuk membuat reminder baru."
                />
              ) : (
                <CardGrid>
                  {reminders.map((r) => {
                    const late = (r.due_at ?? 0) < Date.now();
                    return (
                      <Pressable key={r.id} onPress={() => openEditModal(r)}>
                        <Card style={late ? { borderColor: palette.danger } : undefined}>
                          <View style={styles.rowBetween}>
                            <Text style={[styles.title, { color: palette.text }]}>{r.title}</Text>
                            <Badge label={fmtWhen(r.due_at)} tone={late ? "danger" : "accent"} />
                          </View>
                          <View style={styles.metaRow}>
                            {formatItemSource(r.source) ? (
                              <Badge
                                label={formatItemSource(r.source)!}
                                tone={r.source?.scope_type === "group" ? "accent" : "info"}
                              />
                            ) : null}
                            {r.repeat_label ? <Badge label={`Ulang: ${r.repeat_label}`} tone="info" /> : null}
                          </View>
                          {r.body ? <Text style={[styles.body, { color: palette.textMuted }]}>{r.body}</Text> : null}
                          <View style={styles.actions}>
                            <ActionButton
                              label="+10m"
                              compact
                              onPress={() =>
                                itemMut.mutate(
                                  { op: "snooze", id: r.id, minutes: 10 },
                                  { onSuccess: () => toast.show("Ditunda 10 menit") },
                                )
                              }
                            />
                            <ActionButton
                              label="+1j"
                              compact
                              onPress={() =>
                                itemMut.mutate(
                                  { op: "snooze", id: r.id, minutes: 60 },
                                  { onSuccess: () => toast.show("Ditunda 1 jam") },
                                )
                              }
                            />
                            {!r.repeat ? (
                              <ActionButton
                                label="Selesai"
                                compact
                                tone="primary"
                                onPress={() => runUndoableAction(r.id, "done", "Reminder ditandai selesai")}
                              />
                            ) : null}
                            <ActionButton
                              label="Batal"
                              compact
                              tone="danger"
                              onPress={() => runUndoableAction(r.id, "cancel", "Reminder dibatalkan")}
                            />
                          </View>
                        </Card>
                      </Pressable>
                    );
                  })}
                </CardGrid>
              )
            ) : null}

            {tab === "todo" ? (
              <>
                {todos.length === 0 ? (
                  <EmptyState title="Todo kosong" description="Semua daftar tugas sudah beres." />
                ) : (
                  <CardGrid>
                    {todos.map((t) => (
                      <Pressable key={t.id} onPress={() => openEditModal(t)}>
                        <Card>
                          <View style={styles.rowBetween}>
                            <Text style={[styles.title, { color: palette.text }]}>{t.title}</Text>
                            <ActionButton
                              label="Selesai"
                              compact
                              tone="primary"
                              onPress={() => runUndoableAction(t.id, "done", "Todo selesai")}
                            />
                          </View>
                          <View style={styles.metaRow}>
                            {formatItemSource(t.source) ? (
                              <Badge
                                label={formatItemSource(t.source)!}
                                tone={t.source?.scope_type === "group" ? "accent" : "info"}
                              />
                            ) : null}
                            {t.progress ? <Badge label={t.progress} tone="info" /> : null}
                          </View>
                          {t.body ? <Text style={[styles.body, { color: palette.textMuted }]}>{t.body}</Text> : null}
                          <View style={styles.actions}>
                            <ActionButton label="Edit" compact onPress={() => openEditModal(t)} />
                            <ActionButton
                              label="Batal"
                              compact
                              tone="danger"
                              onPress={() => runUndoableAction(t.id, "cancel", "Todo dibatalkan")}
                            />
                          </View>
                        </Card>
                      </Pressable>
                    ))}
                  </CardGrid>
                )}
                {todosDone.length > 0 ? (
                  <Pressable onPress={() => setShowDoneTodos((v) => !v)} style={{ paddingVertical: spacing.sm }}>
                    <Text style={[styles.link, { color: palette.accent }]}>
                      {showDoneTodos ? "▾" : "▸"} Riwayat selesai / batal ({todosDone.length})
                    </Text>
                  </Pressable>
                ) : null}
                {showDoneTodos ? (
                  <CardGrid>
                    {todosDone.map((t) => (
                      <Card key={t.id} style={{ opacity: 0.72 }}>
                        <View style={styles.rowBetween}>
                          <Text style={[styles.muted, { color: palette.textMuted }]}>{t.title}</Text>
                          <ActionButton
                            label="Buka lagi"
                            compact
                            onPress={() =>
                              itemMut.mutate(
                                { op: "reopen", id: t.id },
                                { onSuccess: () => toast.show("Todo dibuka kembali") },
                              )
                            }
                          />
                        </View>
                      </Card>
                    ))}
                  </CardGrid>
                ) : null}
              </>
            ) : null}

            {tab === "catatan" ? (
              <>
                <TextInput
                  style={[
                    styles.searchInput,
                    { backgroundColor: palette.surface, borderColor: palette.border, color: palette.text },
                  ]}
                  value={noteQuery}
                  onChangeText={setNoteQuery}
                  placeholder="Saring catatan (judul, isi, tag)…"
                  placeholderTextColor={palette.textDim}
                />
                {allNoteTags.length > 0 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tagRow}>
                    <Pressable
                      onPress={() => setActiveTag("")}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: !activeTag ? palette.accentDim : palette.surface,
                          borderColor: !activeTag ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: !activeTag ? palette.accent : palette.textMuted }]}>
                        Semua tag
                      </Text>
                    </Pressable>
                    {allNoteTags.map((tag) => {
                      const active = activeTag === tag;
                      return (
                        <Pressable
                          key={tag}
                          onPress={() => setActiveTag(active ? "" : tag)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? palette.accentDim : palette.surface,
                              borderColor: active ? palette.accent : palette.border,
                            },
                          ]}
                        >
                          <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>
                            #{tag}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}
                {notes.length === 0 ? (
                  <EmptyState title="Belum ada catatan" description="Tekan + untuk menyimpan catatan baru." />
                ) : (
                  <CardGrid>
                    {notes.map((n) => (
                      <Pressable key={n.id} onPress={() => openEditModal(n)}>
                        <Card>
                          <View style={styles.rowBetween}>
                            <Text style={[styles.title, { color: palette.text }]}>{n.title}</Text>
                            <ActionButton
                              label="Hapus"
                              compact
                              tone="danger"
                              onPress={() => setConfirmDelete({ kind: "note", id: n.id, title: n.title })}
                            />
                          </View>
                          {formatItemSource(n.source) ? (
                            <View style={styles.metaRow}>
                              <Badge
                                label={formatItemSource(n.source)!}
                                tone={n.source?.scope_type === "group" ? "accent" : "info"}
                              />
                            </View>
                          ) : null}
                          {n.body ? <MarkdownRenderer content={n.body} /> : null}
                          {n.tags ? <Text style={[styles.dim, { color: palette.textDim }]}>#{n.tags}</Text> : null}
                        </Card>
                      </Pressable>
                    ))}
                  </CardGrid>
                )}
              </>
            ) : null}

            {tab === "memori" ? (
              <>
                <Card>
                  <Text style={[styles.title, { color: palette.text }]}>Memori Preferensi User</Text>
                  <Text style={[styles.muted, { color: palette.textMuted }]}>
                    {isOwner
                      ? "Disimpan di ~/.pralite/USER.md (terpisah dari user non-owner)."
                      : "Memori pribadimu terisolasi khusus untuk akunmu sendiri."}
                  </Text>
                </Card>
                {(memoryQuery.data?.entries.user ?? []).length === 0 ? (
                  <EmptyState
                    title="Memori masih kosong"
                    description="Tambahkan preferensi agar asisten selalu mengingatnya."
                  />
                ) : (
                  <CardGrid>
                    {(memoryQuery.data?.entries.user ?? []).map((entry, idx) => (
                      <Card key={`${idx}-${entry.slice(0, 16)}`}>
                        <Text selectable style={[styles.body, { color: palette.text }]}>
                          {entry}
                        </Text>
                        <View style={styles.actions}>
                          <ActionButton
                            label="Hapus"
                            compact
                            tone="danger"
                            onPress={() => setConfirmDelete({ kind: "memory", text: entry })}
                          />
                        </View>
                      </Card>
                    ))}
                  </CardGrid>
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
                <CardGrid>
                  {(delegationsQuery.data ?? []).map((d) => (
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
                          <Text style={[styles.title, { color: palette.text }]}>{d.title}</Text>
                          <Badge
                            label={d.goal ? (GOAL_STATUS_LABEL[d.goal.status] ?? d.goal.status) : d.status}
                            tone={d.goal?.status === "done" ? "accent" : d.goal?.status === "failed" ? "danger" : "warn"}
                          />
                        </View>
                        <View style={styles.metaRow}>
                          <Badge label={d.workspace} tone="info" />
                          <Badge label={d.profile} />
                          {d.goal?.used_cost_usd ? (
                            <Text style={[styles.dim, { color: palette.textDim }]}>{fmtUsd(d.goal.used_cost_usd)}</Text>
                          ) : null}
                        </View>
                        {d.goal?.last_error ? (
                          <Text style={[styles.errText, { color: palette.danger }]}>{d.goal.last_error}</Text>
                        ) : null}
                      </Card>
                    </Pressable>
                  ))}
                </CardGrid>
              )
            ) : null}
          </>
        )}
      </ScrollView>

      {tab !== "delegasi" ? (
        <Pressable
          onPress={openAddModal}
          style={[styles.fab, { backgroundColor: palette.accent }]}
          accessibilityLabel="Tambah item baru"
          accessibilityRole="button"
        >
          <Text style={[styles.fabText, { color: palette.accentText }]}>+</Text>
        </Pressable>
      ) : null}

      <Sheet
        visible={modalOpen}
        title={
          editingItem
            ? `Edit ${editingItem.kind === "note" ? "Catatan" : editingItem.kind === "todo" ? "Todo" : "Reminder"}`
            : tab === "reminder"
              ? "Tambah Reminder"
              : tab === "todo"
                ? "Tambah Todo"
                : tab === "catatan"
                  ? "Tambah Catatan"
                  : "Tambah Memori User"
        }
        onClose={() => setModalOpen(false)}
      >
        <TextInput
          style={[
            styles.input,
            { backgroundColor: palette.bg, borderColor: palette.borderStrong, color: palette.text },
          ]}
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
          placeholderTextColor={palette.textDim}
        />

        {(editingItem ? editingItem.kind === "reminder" : tab === "reminder") ? (
          <ReminderSchedulePicker
            dueMs={formDueMs}
            onChangeDueMs={setFormDueMs}
            repeat={formRepeat}
            onChangeRepeat={setFormRepeat}
          />
        ) : null}

        {tab !== "memori" ? (
          <TextInput
            style={[
              styles.input,
              {
                minHeight: 80,
                textAlignVertical: "top",
                backgroundColor: palette.bg,
                borderColor: palette.borderStrong,
                color: palette.text,
              },
            ]}
            value={formBody}
            onChangeText={setFormBody}
            placeholder="Detail / isi (mendukung Markdown untuk catatan)"
            placeholderTextColor={palette.textDim}
            multiline
          />
        ) : null}

        {(editingItem ? editingItem.kind !== "reminder" : tab === "catatan" || tab === "todo") ? (
          <TextInput
            style={[
              styles.input,
              { backgroundColor: palette.bg, borderColor: palette.borderStrong, color: palette.text },
            ]}
            value={formTags}
            onChangeText={setFormTags}
            placeholder="Tag opsional (mis. kantor, pribadi)"
            placeholderTextColor={palette.textDim}
          />
        ) : null}

        {formErr ? <ErrorBanner message={formErr} /> : null}

        <View style={styles.modalActions}>
          <ActionButton label="Batal" onPress={() => setModalOpen(false)} />
          <ActionButton
            label={editingItem ? "Simpan Perubahan" : "Simpan"}
            tone="primary"
            onPress={() => void submitModal()}
            loading={itemMut.isPending || memMut.isPending}
          />
        </View>
      </Sheet>

      <ConfirmSheet
        visible={!!confirmDelete}
        title={confirmDelete?.kind === "note" ? "Hapus Catatan?" : "Hapus Memori?"}
        message={
          confirmDelete?.kind === "note"
            ? `Catatan "${confirmDelete.title}" akan dihapus permanen.`
            : `Entri memori "${confirmDelete?.text.slice(0, 80) ?? ""}" akan dihapus permanen.`
        }
        confirmLabel="Hapus Permanen"
        loading={itemMut.isPending || memMut.isPending}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          const target = confirmDelete;
          setConfirmDelete(null);
          if (!target) return;
          if (target.kind === "note") {
            itemMut.mutate(
              { op: "cancel", id: target.id },
              { onSuccess: () => toast.show({ message: "Catatan dihapus", tone: "warn" }) },
            );
          } else {
            memMut.mutate({ op: "remove", text: target.text });
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  chipsWrap: { maxHeight: 46, flexGrow: 0, flexShrink: 0 },
  chips: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.xs, alignItems: "center" },
  tagRow: { gap: spacing.xs, paddingVertical: 2 },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: "600" },
  tabBarWrap: { maxHeight: 48, flexGrow: 0, flexShrink: 0 },
  tabRow: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs, alignItems: "center" },
  tabBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  tabText: { fontSize: 12, fontWeight: "600" },
  content: { ...contentWidth.page, padding: spacing.lg, paddingTop: spacing.xs, gap: spacing.sm, paddingBottom: 92 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  metaRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  title: { fontSize: 14, fontWeight: "600", flex: 1 },
  body: { fontSize: 13, lineHeight: 19 },
  muted: { fontSize: 12 },
  dim: { fontSize: 11 },
  errText: { fontSize: 12 },
  link: { fontSize: 13, fontWeight: "600" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  searchInput: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    fontSize: 13,
  },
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
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm, marginTop: spacing.xs },
});
