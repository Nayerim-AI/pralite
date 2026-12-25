import { StyleSheet, Text, View } from "react-native";
import { useMe } from "@/hooks/useMe";
import { useSseStore } from "@/store/sse";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";

export function OfflineBanner() {
  const palette = useTheme();
  const status = useSseStore((s) => s.status);
  const lastError = useSseStore((s) => s.lastError);
  const { data: me } = useMe();

  const canStream = !me || me.role === "owner" || me.scopes.goals;
  if (!canStream || (status !== "reconnecting" && status !== "error")) return null;

  return (
    <View style={[styles.banner, { backgroundColor: palette.warnDim, borderColor: palette.warn }]}>
      <Text style={[styles.text, { color: palette.warn }]}>
        {status === "reconnecting"
          ? "Koneksi live terputus — menyambung ulang (menampilkan data cache)…"
          : `Koneksi live terputus${lastError ? `: ${lastError}` : ""}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  text: {
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 17,
  },
});
