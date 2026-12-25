import { StyleSheet, Text, View } from "react-native";
import { Sheet } from "@/components/layout";
import { ActionButton } from "@/components/ui";
import { useTheme } from "@/theme/ThemeContext";
import { spacing } from "@/theme/tokens";

export function ConfirmSheet({
  visible,
  title,
  message,
  confirmLabel = "Ya, Lanjutkan",
  cancelLabel = "Batal",
  tone = "danger",
  loading = false,
  onConfirm,
  onClose,
}: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger" | "neutral";
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const palette = useTheme();
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <Text style={[styles.msg, { color: palette.textMuted }]}>{message}</Text>
      <View style={styles.actions}>
        <ActionButton label={cancelLabel} onPress={onClose} disabled={loading} />
        <ActionButton label={confirmLabel} tone={tone} loading={loading} onPress={onConfirm} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  msg: { fontSize: 13, lineHeight: 20 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm, marginTop: spacing.xs },
});
