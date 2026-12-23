import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SplitView } from "@/components/layout";
import { ActionButton, Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useLayout } from "@/hooks/useLayout";
import { useActiveServer } from "@/store/servers";
import { colors, radii, spacing } from "@/theme/tokens";

type TabKey = "files" | "git";

export default function WorkspaceScreen() {
  const api = useApi();
  const server = useActiveServer();
  const insets = useSafeAreaInsets();
  const { split } = useLayout();
  const [tab, setTab] = useState<TabKey>("files");
  const [dirPath, setDirPath] = useState("");
  const [preview, setPreview] = useState<{ title: string; content: string } | null>(null);

  const fsQuery = useQuery({
    queryKey: ["fs-list", server?.id, dirPath],
    queryFn: () => api!.fsList(dirPath),
    enabled: !!api && tab === "files",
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
        title: path,
        content: res.binary ? "(File biner — tidak dapat ditampilkan sebagai teks)" : res.content,
      });
    } catch (e) {
      setPreview({ title: path, content: e instanceof Error ? e.message : "Gagal membaca file" });
    }
  }

  async function openDiff(path: string) {
    if (!api) return;
    try {
      const res = await api.gitDiff(path);
      setPreview({
        title: `diff: ${path}`,
        content: res.binary ? "(File biner)" : res.diff || res.patch || "(Tidak ada perubahan diff)",
      });
    } catch (e) {
      setPreview({ title: path, content: e instanceof Error ? e.message : "Gagal membaca diff" });
    }
  }

  const gitItems = [
    ...(gitQuery.data?.changes ?? []),
    ...(gitQuery.data?.staged ?? []),
    ...(gitQuery.data?.unstaged ?? []),
    ...(gitQuery.data?.untracked ?? []),
  ];

  const parentPath = dirPath.includes("/") ? dirPath.split("/").slice(0, -1).join("/") : "";

  const previewBody = (
    <>
      <View style={styles.previewHeader}>
        <Text style={styles.previewTitle} numberOfLines={1}>
          {preview?.title}
        </Text>
        <ActionButton label="Tutup" compact onPress={() => setPreview(null)} />
      </View>
      <ScrollView contentContainerStyle={styles.previewBody}>
        <ScrollView horizontal>
          <Text style={styles.codeText}>{preview?.content}</Text>
        </ScrollView>
      </ScrollView>
    </>
  );

  const list = (
    <View style={styles.screen}>
      <View style={styles.segment}>
        <Pressable onPress={() => setTab("files")} style={[styles.segBtn, tab === "files" && styles.segActive]}>
          <Text style={[styles.segText, tab === "files" && styles.segTextActive]}>Files</Text>
        </Pressable>
        <Pressable onPress={() => setTab("git")} style={[styles.segBtn, tab === "git" && styles.segActive]}>
          <Text style={[styles.segText, tab === "git" && styles.segTextActive]}>Git Changes</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={fsQuery.isRefetching || gitQuery.isRefetching}
            onRefresh={() => void (tab === "files" ? fsQuery.refetch() : gitQuery.refetch())}
            tintColor={colors.accent}
          />
        }
      >
        {tab === "files" ? (
          <>
            {fsQuery.error ? <ErrorBanner message={fsQuery.error.message} onRetry={() => void fsQuery.refetch()} /> : null}
            <View style={styles.pathBar}>
              <Text style={styles.mono} numberOfLines={1}>
                /{dirPath}
              </Text>
              {dirPath ? <ActionButton label="← Naik" compact onPress={() => setDirPath(parentPath)} /> : null}
            </View>
            {(fsQuery.data?.entries ?? []).length === 0 ? (
              <EmptyState title="Folder kosong" />
            ) : (
              (fsQuery.data?.entries ?? []).map((entry) => (
                <Pressable
                  key={entry.path}
                  onPress={() => (entry.kind === "dir" ? setDirPath(entry.path) : void openFile(entry.path))}
                >
                  <Card style={styles.rowCard}>
                    <Text style={styles.entryIcon}>{entry.kind === "dir" ? "📁" : "📄"}</Text>
                    <Text style={styles.entryName} numberOfLines={1}>
                      {entry.name}
                    </Text>
                    {entry.size != null && entry.kind === "file" ? (
                      <Text style={styles.dim}>{Math.ceil(entry.size / 1024)} KB</Text>
                    ) : null}
                  </Card>
                </Pressable>
              ))
            )}
          </>
        ) : (
          <>
            {gitQuery.error ? <ErrorBanner message={gitQuery.error.message} onRetry={() => void gitQuery.refetch()} /> : null}
            {gitQuery.data?.branch ? <Badge label={`branch: ${gitQuery.data.branch}`} tone="info" /> : null}
            {gitItems.length === 0 ? (
              <EmptyState title="Working tree bersih" description="Tidak ada perubahan file yang belum di-commit." />
            ) : (
              gitItems.map((item, idx) => (
                <Pressable key={`${item.path}-${idx}`} onPress={() => void openDiff(item.path)}>
                  <Card style={styles.rowCard}>
                    <Badge label={item.status || "M"} tone="warn" />
                    <Text style={styles.entryName} numberOfLines={1}>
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
        <View style={[styles.previewScreen, { paddingTop: Math.max(44, insets.top + 8), paddingBottom: insets.bottom }]}>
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
  screen: { flex: 1, backgroundColor: colors.bg },
  segment: {
    flexDirection: "row",
    margin: spacing.lg,
    marginBottom: spacing.xs,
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
  content: { padding: spacing.lg, gap: spacing.xs, paddingBottom: 32 },
  pathBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  mono: { color: colors.accent, fontSize: 12, flex: 1, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  rowCard: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md },
  entryIcon: { fontSize: 15 },
  entryName: { color: colors.text, fontSize: 13, flex: 1 },
  dim: { color: colors.textDim, fontSize: 11 },
  previewScreen: { flex: 1, backgroundColor: colors.bg, paddingTop: 44 },
  previewPane: { flex: 1, paddingTop: spacing.lg },
  previewHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  previewTitle: { color: colors.text, fontSize: 14, fontWeight: "700", flex: 1 },
  previewBody: { padding: spacing.lg },
  codeText: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
});
