import { useRouter } from "expo-router";
import { ActivityIndicator, Modal, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DiffViewer } from "@/components/content/DiffViewer";
import { ActionButton } from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { useTheme } from "@/theme/ThemeContext";
import { spacing } from "@/theme/tokens";
import { copyOrShareText } from "@/utils/clipboard";

export interface FilePreviewData {
  path: string;
  title: string;
  content: string;
  isDiff?: boolean;
  loading?: boolean;
}

export function FilePreviewModal({
  preview,
  onClose,
}: {
  preview: FilePreviewData | null;
  onClose: () => void;
}) {
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();

  if (!preview) return null;

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View
        style={[
          styles.screen,
          {
            backgroundColor: palette.bg,
            paddingTop: Math.max(44, insets.top + 8),
            paddingBottom: insets.bottom,
          },
        ]}
      >
        <View style={[styles.header, { borderColor: palette.border }]}>
          <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
            {preview.title}
          </Text>
          <ActionButton label="Tutup" compact onPress={onClose} />
        </View>

        <View style={[styles.toolbar, { borderColor: palette.border, backgroundColor: palette.surface }]}>
          <ActionButton
            label="Salin / Bagikan"
            compact
            disabled={preview.loading || !preview.content}
            onPress={async () => {
              const res = await copyOrShareText(preview.content, preview.title);
              if (res === "copied") toast.show({ message: "Isi file disalin", tone: "accent" });
            }}
          />
          <ActionButton
            label="Tanyakan di Chat"
            compact
            tone="primary"
            onPress={() => {
              const targetPath = preview.path;
              onClose();
              router.push({
                pathname: "/chat/[sessionId]",
                params: {
                  sessionId: "new",
                  initialDraft: `Tolong jelaskan atau bantu analisa file \`${targetPath}\`: `,
                },
              });
            }}
          />
        </View>

        {preview.loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={palette.accent} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.body}>
            {preview.isDiff ? (
              <DiffViewer diff={preview.content} />
            ) : (
              <ScrollView horizontal>
                <Text selectable style={[styles.code, { color: palette.text }]}>
                  {preview.content}
                </Text>
              </ScrollView>
            )}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
  },
  title: { fontSize: 14, fontWeight: "700", flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  body: { padding: spacing.lg },
  code: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
});
