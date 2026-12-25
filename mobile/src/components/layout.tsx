import { Children, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLayout } from "@/hooks/useLayout";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";

/** Daftar di kiri, detail di kanan. Di layar sempit hanya daftarnya; detail dibuka sebagai layar sendiri. */
export function SplitView({ list, detail }: { list: ReactNode; detail: ReactNode }) {
  const { split } = useLayout();
  const palette = useTheme();
  return (
    <View style={[styles.split, { backgroundColor: palette.bg }]}>
      <View style={split ? [styles.listPane, { borderColor: palette.border }] : styles.fill}>{list}</View>
      {split ? <View style={styles.fill}>{detail}</View> : null}
    </View>
  );
}

/** Dua <Column> berdampingan di layar lebar, bertumpuk di layar sempit (tanpa memasang ulang isinya). */
export function Columns({ children }: { children: ReactNode }) {
  const { split } = useLayout();
  return <View style={split ? styles.columns : styles.stack}>{children}</View>;
}

export function Column({ children }: { children: ReactNode }) {
  const { split } = useLayout();
  return <View style={[styles.stack, split && styles.column]}>{children}</View>;
}

/** Kartu-kartu sejenis: dua kolom di layar lebar, urut dari kiri ke kanan. */
export function CardGrid({ children }: { children: ReactNode }) {
  const { split } = useLayout();
  if (!split) return children;
  const cards = Children.toArray(children);
  return (
    <Columns>
      <Column>{cards.filter((_, i) => i % 2 === 0)}</Column>
      <Column>{cards.filter((_, i) => i % 2 === 1)}</Column>
    </Columns>
  );
}

/** Form tambah: naik dari bawah di HP, dialog di tengah di tablet. */
export function Sheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { rail } = useLayout();
  const palette = useTheme();
  return (
    <Modal visible={visible} transparent animationType={rail ? "fade" : "slide"} onRequestClose={onClose}>
      <View style={[styles.backdrop, rail && styles.backdropCenter]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Tutup dialog" />
        <ScrollView
          style={[
            styles.sheet,
            { backgroundColor: palette.surface, borderColor: palette.borderStrong },
            rail && styles.dialog,
          ]}
          contentContainerStyle={[
            styles.sheetContent,
            !rail && { paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.headerRow}>
            <Text style={[styles.sheetTitle, { color: palette.text }]}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Tutup">
              <Text style={[styles.closeText, { color: palette.textMuted }]}>✕</Text>
            </Pressable>
          </View>
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  split: { flex: 1, flexDirection: "row" },
  fill: { flex: 1 },
  listPane: { width: 360, borderRightWidth: 1 },
  stack: { gap: spacing.sm },
  columns: { flexDirection: "row", alignItems: "flex-start", gap: spacing.lg },
  column: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  backdropCenter: { justifyContent: "center", alignItems: "center", padding: spacing.xxl },
  sheet: {
    flexGrow: 0,
    maxHeight: "88%",
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    borderTopWidth: 1,
  },
  dialog: { width: "100%", maxWidth: 560, borderRadius: radii.lg, borderWidth: 1 },
  sheetContent: { padding: spacing.xl, gap: spacing.md },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  sheetTitle: { fontSize: 17, fontWeight: "700", flex: 1 },
  closeText: { fontSize: 16, fontWeight: "600", paddingHorizontal: 4 },
});
