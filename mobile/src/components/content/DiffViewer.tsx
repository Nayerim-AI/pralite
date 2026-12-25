import { Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useTheme } from "@/theme/ThemeContext";
import { spacing } from "@/theme/tokens";

const MONO = Platform.OS === "ios" ? "Menlo" : "monospace";

export function DiffViewer({ diff }: { diff: string }) {
  const palette = useTheme();
  const lines = diff.replace(/\r\n/g, "\n").split("\n");

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={styles.wrap}>
        {lines.map((line, idx) => {
          const isAdd = line.startsWith("+") && !line.startsWith("+++");
          const isDel = line.startsWith("-") && !line.startsWith("---");
          const isHunk = line.startsWith("@@");
          const bg = isAdd
            ? palette.accentDim
            : isDel
              ? palette.dangerDim
              : isHunk
                ? palette.infoDim
                : "transparent";
          const color = isAdd
            ? palette.accent
            : isDel
              ? palette.danger
              : isHunk
                ? palette.info
                : palette.text;

          return (
            <View key={idx} style={[styles.line, { backgroundColor: bg }]}>
              <Text selectable style={[styles.code, { color }]}>
                {line || " "}
              </Text>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { minWidth: "100%", paddingVertical: spacing.xs },
  line: { paddingHorizontal: spacing.sm, paddingVertical: 1 },
  code: { fontFamily: MONO, fontSize: 12, lineHeight: 18 },
});
