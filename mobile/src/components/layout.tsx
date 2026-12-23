import { Children, type ReactNode } from "react";
import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLayout } from "@/hooks/useLayout";
import { colors, radii, spacing } from "@/theme/tokens";

/** Daftar di kiri, detail di kanan. Di layar sempit hanya daftarnya; detail dibuka sebagai layar sendiri. */
export function SplitView({ list, detail }: { list: ReactNode; detail: ReactNode }) {
  const { split } = useLayout();
  return (
    <View style={styles.split}>
      <View style={split ? styles.listPane : styles.fill}>{list}</View>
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
  return (
    <Modal visible={visible} transparent animationType={rail ? "fade" : "slide"} onRequestClose={onClose}>
      <View style={[styles.backdrop, rail && styles.backdropCenter]}>
        <ScrollView
          style={[styles.sheet, rail && styles.dialog]}
          contentContainerStyle={[
            styles.sheetContent,
            !rail && { paddingBottom: Math.max(spacing.xl, insets.bottom + spacing.md) },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.sheetTitle}>{title}</Text>
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  split: { flex: 1, flexDirection: "row", backgroundColor: colors.bg },
  fill: { flex: 1 },
  listPane: { width: 360, borderRightWidth: 1, borderColor: colors.border },
  stack: { gap: spacing.sm },
  columns: { flexDirection: "row", alignItems: "flex-start", gap: spacing.lg },
  column: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  backdropCenter: { justifyContent: "center", alignItems: "center", padding: spacing.xxl },
  sheet: {
    flexGrow: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    borderTopWidth: 1,
    borderColor: colors.borderStrong,
  },
  dialog: { width: "100%", maxWidth: 560, borderRadius: radii.lg, borderWidth: 1 },
  sheetContent: { padding: spacing.xl, gap: spacing.md },
  sheetTitle: { color: colors.text, fontSize: 17, fontWeight: "700" },
});
