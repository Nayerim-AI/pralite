import { useEffect, useState } from "react";
import { Keyboard, Platform, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActionButton } from "@/components/ui";
import { useTheme } from "@/theme/ThemeContext";
import { contentWidth, radii, spacing } from "@/theme/tokens";

/**
 * Input composer yang aman dari tertutup keyboard di iOS maupun Android (termasuk edge-to-edge),
 * dengan auto-grow multiline dan batas lebar membaca di tablet.
 */
export function SmartComposer({
  value,
  onChangeText,
  onSend,
  placeholder,
  sending = false,
  maxLength = 8000,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  placeholder: string;
  sending?: boolean;
  maxLength?: number;
}) {
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const [androidKbHeight, setAndroidKbHeight] = useState(0);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      setAndroidKbHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setAndroidKbHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const bottomPad =
    Platform.OS === "android" && androidKbHeight > 0
      ? spacing.sm
      : Math.max(spacing.md, insets.bottom + spacing.xs);

  return (
    <View
      style={[
        styles.composer,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
          paddingBottom: bottomPad,
          marginBottom: Platform.OS === "android" && androidKbHeight > 0 ? 4 : 0,
        },
      ]}
    >
      <View style={styles.row}>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: palette.bg,
              borderColor: palette.borderStrong,
              color: palette.text,
            },
          ]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={palette.textDim}
          multiline
          maxLength={maxLength}
        />
        <ActionButton
          label="Kirim"
          tone="primary"
          compact
          onPress={onSend}
          disabled={!value.trim()}
          loading={sending}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  composer: {
    padding: spacing.md,
    borderTopWidth: 1,
  },
  row: {
    ...contentWidth.reading,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    fontSize: 14,
  },
});
