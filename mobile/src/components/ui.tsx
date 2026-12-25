import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme, type ThemePalette } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";

export type Tone = "neutral" | "accent" | "info" | "warn" | "danger";

function toneColors(palette: ThemePalette, tone: Tone): { bg: string; fg: string } {
  switch (tone) {
    case "accent":
      return { bg: palette.accentDim, fg: palette.accent };
    case "info":
      return { bg: palette.infoDim, fg: palette.info };
    case "warn":
      return { bg: palette.warnDim, fg: palette.warn };
    case "danger":
      return { bg: palette.dangerDim, fg: palette.danger };
    default:
      return { bg: palette.surfaceElevated, fg: palette.textMuted };
  }
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const palette = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }, style]}>
      {children}
    </View>
  );
}

export function SectionLabel({ children, right }: { children: string; right?: ReactNode }) {
  const palette = useTheme();
  return (
    <View style={styles.sectionRow}>
      <Text style={[styles.sectionLabel, { color: palette.textDim }]}>{children.toUpperCase()}</Text>
      {right}
    </View>
  );
}

export function Badge({ label, tone = "neutral" }: { label: string; tone?: Tone }) {
  const palette = useTheme();
  const c = toneColors(palette, tone);
  return (
    <View style={[styles.badge, { backgroundColor: c.bg }]}>
      <Text style={[styles.badgeText, { color: c.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function StatusDot({ tone = "neutral", label }: { tone?: Tone; label?: string }) {
  const palette = useTheme();
  const c = toneColors(palette, tone);
  return (
    <View style={styles.dotRow}>
      <View style={[styles.dot, { backgroundColor: c.fg }]} />
      {label ? <Text style={[styles.dotLabel, { color: c.fg }]}>{label}</Text> : null}
    </View>
  );
}

export function ActionButton({
  label,
  onPress,
  tone = "neutral",
  loading = false,
  disabled = false,
  compact = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  tone?: "primary" | "neutral" | "danger";
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
  accessibilityLabel?: string;
}) {
  const palette = useTheme();
  const bg =
    tone === "primary" ? palette.accent : tone === "danger" ? palette.dangerDim : palette.surfaceElevated;
  const fg =
    tone === "primary" ? palette.accentText : tone === "danger" ? palette.danger : palette.text;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        { backgroundColor: bg, borderColor: palette.border, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : (
        <Text style={[styles.buttonText, compact && styles.buttonTextCompact, { color: fg }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  const palette = useTheme();
  return (
    <View style={styles.empty}>
      <Text style={[styles.emptyTitle, { color: palette.text }]}>{title}</Text>
      {description ? <Text style={[styles.emptyDesc, { color: palette.textMuted }]}>{description}</Text> : null}
      {action ? <View style={{ marginTop: spacing.md }}>{action}</View> : null}
    </View>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const palette = useTheme();
  return (
    <View style={[styles.errorBanner, { backgroundColor: palette.dangerDim, borderColor: palette.danger }]}>
      <Text style={[styles.errorText, { color: palette.danger }]}>{message}</Text>
      {onRetry ? <ActionButton label="Coba lagi" onPress={onRetry} compact /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  sectionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.9,
  },
  badge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.full,
    alignSelf: "flex-start",
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  dotRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: radii.full,
  },
  dotLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  button: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  buttonCompact: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  buttonText: {
    fontSize: 14,
    fontWeight: "600",
  },
  buttonTextCompact: {
    fontSize: 12,
  },
  empty: {
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    alignItems: "center",
    gap: spacing.xs,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  errorBanner: {
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  errorText: {
    fontSize: 13,
    flex: 1,
  },
});
