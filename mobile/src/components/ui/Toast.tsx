import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";

export type ToastTone = "info" | "accent" | "warn" | "danger";

export interface ToastOptions {
  message: string;
  tone?: ToastTone;
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastState extends ToastOptions {
  id: number;
}

interface ToastContextValue {
  show: (opts: ToastOptions | string) => void;
  dismiss: () => void;
}

const ToastContext = createContext<ToastContextValue>({
  show: () => {},
  dismiss: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;

  const dismiss = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    Animated.timing(opacity, { toValue: 0, duration: 150, useNativeDriver: true }).start(() => {
      setToast(null);
    });
  }, [opacity]);

  const show = useCallback(
    (input: ToastOptions | string) => {
      const opts: ToastOptions = typeof input === "string" ? { message: input } : input;
      if (timerRef.current) clearTimeout(timerRef.current);
      const id = Date.now();
      setToast({ ...opts, id });
      opacity.setValue(0);
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
      timerRef.current = setTimeout(() => {
        dismiss();
      }, opts.durationMs ?? (opts.onAction ? 4_500 : 2_800));
    },
    [dismiss, opacity],
  );

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const borderColor =
    toast?.tone === "danger"
      ? palette.danger
      : toast?.tone === "warn"
        ? palette.warn
        : toast?.tone === "accent"
          ? palette.accent
          : palette.borderStrong;

  return (
    <ToastContext.Provider value={{ show, dismiss }}>
      {children}
      {toast ? (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.wrap,
            {
              bottom: Math.max(76, insets.bottom + 68),
              opacity,
            },
          ]}
        >
          <View style={[styles.box, { backgroundColor: palette.surfaceElevated, borderColor }]}>
            <Text style={[styles.msg, { color: palette.text }]} numberOfLines={2}>
              {toast.message}
            </Text>
            {toast.actionLabel && toast.onAction ? (
              <Pressable
                onPress={() => {
                  const fn = toast.onAction;
                  dismiss();
                  fn?.();
                }}
                style={[styles.actionBtn, { backgroundColor: palette.accentDim }]}
              >
                <Text style={[styles.actionText, { color: palette.accent }]}>{toast.actionLabel}</Text>
              </Pressable>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: spacing.lg,
    right: spacing.lg,
    alignItems: "center",
    zIndex: 999,
  },
  box: {
    width: "100%",
    maxWidth: 520,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    elevation: 6,
  },
  msg: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  actionBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.sm,
  },
  actionText: {
    fontSize: 12,
    fontWeight: "700",
  },
});
