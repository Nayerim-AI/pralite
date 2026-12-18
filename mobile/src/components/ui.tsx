import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radii, spacing } from "@/theme/tokens";

export type Tone = "neutral" | "accent" | "info" | "warn" | "danger";

const TONE_MAP: Record<Tone, { bg: string; fg: string }> = {
  neutral: { bg: colors.surfaceElevated, fg: colors.textMuted },
  accent: { bg: colors.accentDim, fg: colors.accent },
  info: { bg: colors.infoDim, fg: colors.info },
  warn: { bg: colors.warnDim, fg: colors.warn },
  danger: { bg: colors.dangerDim, fg: colors.danger },
};

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionLabel({ children, right }: { children: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionLabel}>{children.toUpperCase()}</Text>
      {right}
    </View>
  );
}

export function Badge({ label, tone = "neutral" }: { label: string; tone?: Tone }) {
  const palette = TONE_MAP[tone];
  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <Text style={[styles.badgeText, { color: palette.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function StatusDot({ tone = "neutral", label }: { tone?: Tone; label?: string }) {
  const palette = TONE_MAP[tone];
  return (
    <View style={styles.dotRow}>
      <View style={[styles.dot, { backgroundColor: palette.fg }]} />
      {label ? <Text style={[styles.dotLabel, { color: palette.fg }]}>{label}</Text> : null}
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
}: {
  label: string;
  onPress: () => void;
  tone?: "primary" | "neutral" | "danger";
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
}) {
  const bg =
    tone === "primary" ? colors.accent : tone === "danger" ? colors.dangerDim : colors.surfaceElevated;
  const fg =
    tone === "primary" ? colors.accentText : tone === "danger" ? colors.danger : colors.text;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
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
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {description ? <Text style={styles.emptyDesc}>{description}</Text> : null}
      {action ? <View style={{ marginTop: spacing.md }}>{action}</View> : null}
    </View>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.errorBanner}>
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? <ActionButton label="Coba lagi" onPress={onRetry} compact /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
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
    color: colors.textDim,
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
    borderColor: colors.border,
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
    color: colors.text,
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
  emptyDesc: {
    color: colors.textMuted,
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  errorBanner: {
    backgroundColor: colors.dangerDim,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radii.md,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    flex: 1,
  },
});
