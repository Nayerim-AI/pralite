import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  Modal,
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
import { DiffViewer } from "@/components/content/DiffViewer";
import { SplitView } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { useApi } from "@/hooks/useApi";
import { useLayout } from "@/hooks/useLayout";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";
import { copyOrShareText } from "@/utils/clipboard";

type TabKey = "files" | "git";
type GitFilter = "all" | "modified" | "untracked";

export default function WorkspaceScreen() {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { split } = useLayout();
  const routeParams = useLocalSearchParams<{ file?: string }>();

  const [tab, setTab] = useState<TabKey>("files");
  const [dirPath, setDirPath] = useState("");
  const [fileQuery, setFileQuery] = useState("");
  const [gitFilter, setGitFilter] = useState<GitFilter>("all");
  const [preview, setPreview] = useState<{ path: string; title: string; content: string; isDiff?: boolean } | null>(
    null,
  );

  const trimmedQ = fileQuery.trim();

  const fsQuery = useQuery({
    queryKey: ["fs-list", server?.id, dirPath],
    queryFn: () => api!.fsList(dirPath),
    enabled: !!api && tab === "files" && trimmedQ.length < 2,
  });

  const searchQuery = useQuery({
    queryKey: ["fs-search", server?.id, trimmedQ],
    queryFn: () => api!.fsSearch(trimmedQ, "files"),
    enabled: !!api && tab === "files" && trimmedQ.length >= 2,
  });

  const gitQuery = useQuery({
    queryKey: ["git-changes", server?.id],
    queryFn: () => api!.gitChanges(),
    enabled: !!api && tab === "git",
  });

  async function openFile(path: string) {
    if (!api) return;
    try {
      const res = await api.fsRead(path);
      setPreview({
        path,
        title: path,
        content: res.binary ? "(File biner — tidak dapat ditampilkan sebagai teks)" : res.content,
        isDiff: false,
      });
    } catch (e) {
      setPreview({ path, title: path, content: e instanceof Error ? e.message : "Gagal membaca file" });
    }
  }

  async function openDiff(path: string) {
    if (!api) return;
    try {
      const res = await api.gitDiff(path);
      setPreview({
        path,
        title: `diff: ${path}`,
        content: res.binary ? "(File biner)" : res.diff || res.patch || "(Tidak ada perubahan diff)",
        isDiff: true,
      });
    } catch (e) {
      setPreview({ path, title: path, content: e instanceof Error ? e.message : "Gagal membaca diff" });
    }
  }

  // Buka file langsung jika dikirim dari Global Search (?file=...)
  useEffect(() => {
    if (routeParams.file && api) {
      void openFile(routeParams.file);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeParams.file, api]);

  const rawGitItems = [
    ...(gitQuery.data?.changes ?? []),
    ...(gitQuery.data?.staged ?? []),
    ...(gitQuery.data?.unstaged ?? []),
    ...(gitQuery.data?.untracked ?? []),
  ];

  const gitItems = rawGitItems.filter((item) => {
    if (gitFilter === "untracked") return item.untracked || item.status === "?" || item.status === "??";
    if (gitFilter === "modified") return !item.untracked && item.status !== "?" && item.status !== "??";
    return true;
  });

  const parentPath = dirPath.includes("/") ? dirPath.split("/").slice(0, -1).join("/") : "";

  const previewBody = (
    <>
      <View style={[styles.previewHeader, { borderColor: palette.border }]}>
        <Text style={[styles.previewTitle, { color: palette.text }]} numberOfLines={1}>
          {preview?.title}
        </Text>
        <ActionButton label="Tutup" compact onPress={() => setPreview(null)} />
      </View>
      <View style={[styles.previewToolbar, { borderColor: palette.border, backgroundColor: palette.surface }]}>
        <ActionButton
          label="Salin / Bagikan"
          compact
          onPress={async () => {
            if (!preview) return;
            const res = await copyOrShareText(preview.content, preview.title);
            if (res === "copied") toast.show({ message: "Isi disalin", tone: "accent" });
          }}
        />
        <ActionButton
          label="Tanyakan di Chat"
          compact
          tone="primary"
          onPress={() => {
            const targetPath = preview?.path;
            setPreview(null);
            if (targetPath) {
              router.push({
                pathname: "/chat/[sessionId]",
                params: {
                  sessionId: "new",
                  initialDraft: `Tolong jelaskan atau bantu analisa file \`${targetPath}\`: `,
                },
              });
            }
          }}
        />
      </View>
      <ScrollView contentContainerStyle={styles.previewBody}>
        {preview?.isDiff ? (
          <DiffViewer diff={preview.content} />
        ) : (
          <ScrollView horizontal>
            <Text selectable style={[styles.codeText, { color: palette.text }]}>
              {preview?.content}
            </Text>
          </ScrollView>
        )}
      </ScrollView>
    </>
  );

  const list = (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
      <View style={[styles.segment, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Pressable
          onPress={() => setTab("files")}
          style={[styles.segBtn, tab === "files" && { backgroundColor: palette.surfaceElevated }]}
        >
          <Text style={[styles.segText, { color: tab === "files" ? palette.accent : palette.textMuted }]}>Files</Text>
        </Pressable>
        <Pressable
          onPress={() => setTab("git")}
          style={[styles.segBtn, tab === "git" && { backgroundColor: palette.surfaceElevated }]}
        >
          <Text style={[styles.segText, { color: tab === "git" ? palette.accent : palette.textMuted }]}>Git Changes</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={fsQuery.isRefetching || gitQuery.isRefetching}
            onRefresh={() => void (tab === "files" ? fsQuery.refetch() : gitQuery.refetch())}
            tintColor={palette.accent}
          />
        }
      >
        {tab === "files" ? (
          <>
            <TextInput
              style={[
                styles.searchInput,
                { backgroundColor: palette.surface, borderColor: palette.border, color: palette.text },
              ]}
              value={fileQuery}
              onChangeText={setFileQuery}
              placeholder="Cari nama file di workspace…"
              placeholderTextColor={palette.textDim}
              autoCapitalize="none"
            />
            {trimmedQ.length >= 2 ? (
              searchQuery.isLoading ? (
                <SkeletonList count={4} />
              ) : (searchQuery.data?.matches ?? []).length === 0 ? (
                <EmptyState title="File tidak ditemukan" description={`Tidak ada file cocok dengan "${trimmedQ}".`} />
              ) : (
                (searchQuery.data?.matches ?? []).slice(0, 60).map((m, idx) => (
                  <Pressable key={`${m.path}-${idx}`} onPress={() => void openFile(m.path)}>
                    <Card style={styles.rowCard}>
                      <Text style={styles.entryIcon}>📄</Text>
                      <Text style={[styles.entryName, { color: palette.text }]} numberOfLines={1}>
                        {m.path}
                      </Text>
                    </Card>
                  </Pressable>
                ))
              )
            ) : (
              <>
                {fsQuery.error ? (
                  <ErrorBanner message={fsQuery.error.message} onRetry={() => void fsQuery.refetch()} />
                ) : null}
                <View style={styles.pathBar}>
                  <Text style={[styles.mono, { color: palette.accent }]} numberOfLines={1}>
                    /{dirPath}
                  </Text>
                  {dirPath ? <ActionButton label="← Naik" compact onPress={() => setDirPath(parentPath)} /> : null}
                </View>
                {fsQuery.isLoading && !fsQuery.data ? (
                  <SkeletonList count={5} />
                ) : (fsQuery.data?.entries ?? []).length === 0 ? (
                  <EmptyState title="Folder kosong" />
                ) : (
                  (fsQuery.data?.entries ?? []).map((entry) => (
                    <Pressable
                      key={entry.path}
                      onPress={() => (entry.kind === "dir" ? setDirPath(entry.path) : void openFile(entry.path))}
                    >
                      <Card style={styles.rowCard}>
                        <Text style={styles.entryIcon}>{entry.kind === "dir" ? "📁" : "📄"}</Text>
                        <Text style={[styles.entryName, { color: palette.text }]} numberOfLines={1}>
                          {entry.name}
                        </Text>
                        {entry.size != null && entry.kind === "file" ? (
                          <Text style={[styles.dim, { color: palette.textDim }]}>{Math.ceil(entry.size / 1024)} KB</Text>
                        ) : null}
                      </Card>
                    </Pressable>
                  ))
                )}
              </>
            )}
          </>
        ) : (
          <>
            {gitQuery.error ? (
              <ErrorBanner message={gitQuery.error.message} onRetry={() => void gitQuery.refetch()} />
            ) : null}
            <View style={styles.filterRow}>
              {gitQuery.data?.branch ? <Badge label={`branch: ${gitQuery.data.branch}`} tone="info" /> : null}
              {(
                [
                  ["all", "Semua"],
                  ["modified", "Modified"],
                  ["untracked", "Untracked"],
                ] as [GitFilter, string][]
              ).map(([k, label]) => {
                const active = gitFilter === k;
                return (
                  <Pressable
                    key={k}
                    onPress={() => setGitFilter(k)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? palette.accentDim : palette.surface,
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {gitQuery.isLoading && !gitQuery.data ? (
              <SkeletonList count={4} />
            ) : gitItems.length === 0 ? (
              <EmptyState title="Working tree bersih" description="Tidak ada perubahan file yang cocok." />
            ) : (
              gitItems.map((item, idx) => (
                <Pressable key={`${item.path}-${idx}`} onPress={() => void openDiff(item.path)}>
                  <Card style={styles.rowCard}>
                    <Badge label={item.status || "M"} tone="warn" />
                    <Text style={[styles.entryName, { color: palette.text }]} numberOfLines={1}>
                      {item.path}
                    </Text>
                  </Card>
                </Pressable>
              ))
            )}
          </>
        )}
      </ScrollView>

      <Modal visible={!!preview && !split} animationType="slide" onRequestClose={() => setPreview(null)}>
        <View
          style={[
            styles.previewScreen,
            { backgroundColor: palette.bg, paddingTop: Math.max(44, insets.top + 8), paddingBottom: insets.bottom },
          ]}
        >
          {previewBody}
        </View>
      </Modal>
    </View>
  );

  return (
    <SplitView
      list={list}
      detail={
        preview ? (
          <View style={[styles.previewPane, { paddingBottom: insets.bottom }]}>{previewBody}</View>
        ) : (
          <EmptyState title="Pilih file" description="Isi file atau perubahannya terbuka di sini." />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  segment: {
    flexDirection: "row",
    margin: spacing.lg,
    marginBottom: spacing.xs,
    padding: 4,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: radii.sm, alignItems: "center" },
  segText: { fontSize: 12, fontWeight: "600" },
  content: { padding: spacing.lg, gap: spacing.xs, paddingBottom: 32 },
  searchInput: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    fontSize: 13,
    marginBottom: spacing.xs,
  },
  filterRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.xs, marginBottom: spacing.xs },
  chip: { paddingHorizontal: spacing.md, paddingVertical: 5, borderRadius: radii.full, borderWidth: 1 },
  chipText: { fontSize: 11, fontWeight: "600" },
  pathBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  mono: { fontSize: 12, flex: 1, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  rowCard: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md },
  entryIcon: { fontSize: 15 },
  entryName: { fontSize: 13, flex: 1 },
  dim: { fontSize: 11 },
  previewScreen: { flex: 1, paddingTop: 44 },
  previewPane: { flex: 1, paddingTop: spacing.lg },
  previewHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
  },
  previewToolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
  },
  previewTitle: { fontSize: 14, fontWeight: "700", flex: 1 },
  previewBody: { padding: spacing.lg },
  codeText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
});
