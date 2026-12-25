import * as Linking from "expo-linking";
import { Fragment } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useToast } from "@/components/ui/Toast";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";
import { copyOrShareText } from "@/utils/clipboard";

type Block =
  | { kind: "code"; lang: string; content: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "quote"; text: string }
  | { kind: "list"; items: { bullet: string; text: string }[] }
  | { kind: "paragraph"; text: string };

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const fence = line.match(/^```([\w.+-]*)\s*$/);
    if (fence) {
      const lang = fence[1] || "code";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? "")) {
        codeLines.push(lines[i] ?? "");
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: "code", lang, content: codeLines.join("\n") });
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2].trim() });
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? "")) {
        qLines.push((lines[i] ?? "").replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ kind: "quote", text: qLines.join("\n") });
      continue;
    }

    if (/^\s*([-*•]|\d+\.)\s+/.test(line)) {
      const items: { bullet: string; text: string }[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+\.)\s+/.test(lines[i] ?? "")) {
        const m = (lines[i] ?? "").match(/^\s*([-*•]|\d+\.)\s+(.*)$/);
        if (m) {
          items.push({ bullet: m[1] === "-" || m[1] === "*" ? "•" : m[1], text: m[2] });
        }
        i++;
      }
      blocks.push({ kind: "list", items });
      continue;
    }

    const pLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !/^```/.test(lines[i] ?? "") &&
      !/^#{1,3}\s+/.test(lines[i] ?? "") &&
      !/^>\s?/.test(lines[i] ?? "") &&
      !/^\s*([-*•]|\d+\.)\s+/.test(lines[i] ?? "")
    ) {
      pLines.push(lines[i] ?? "");
      i++;
    }
    blocks.push({ kind: "paragraph", text: pLines.join("\n") });
  }

  return blocks;
}

function renderInline(
  text: string,
  baseColor: string,
  accentColor: string,
  codeBg: string,
  codeFg: string,
) {
  // Tokenize inline: `code`, **bold**, *italic*, [label](url), bare https://url
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s)]+)/g;
  const parts: { text: string; type: "plain" | "code" | "bold" | "italic" | "link"; url?: string }[] = [];
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      parts.push({ text: text.slice(last, match.index), type: "plain" });
    }
    const tok = match[0];
    if (tok.startsWith("`") && tok.endsWith("`")) {
      parts.push({ text: tok.slice(1, -1), type: "code" });
    } else if (tok.startsWith("**") && tok.endsWith("**")) {
      parts.push({ text: tok.slice(2, -2), type: "bold" });
    } else if (tok.startsWith("*") && tok.endsWith("*")) {
      parts.push({ text: tok.slice(1, -1), type: "italic" });
    } else if (tok.startsWith("[")) {
      const m = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (m) parts.push({ text: m[1], type: "link", url: m[2] });
      else parts.push({ text: tok, type: "plain" });
    } else {
      parts.push({ text: tok, type: "link", url: tok });
    }
    last = regex.lastIndex;
  }
  if (last < text.length) {
    parts.push({ text: text.slice(last), type: "plain" });
  }

  return parts.map((p, idx) => {
    if (p.type === "code") {
      return (
        <Text key={idx} style={[styles.inlineCode, { backgroundColor: codeBg, color: codeFg }]}>
          {` ${p.text} `}
        </Text>
      );
    }
    if (p.type === "bold") {
      return (
        <Text key={idx} style={{ fontWeight: "700", color: baseColor }}>
          {p.text}
        </Text>
      );
    }
    if (p.type === "italic") {
      return (
        <Text key={idx} style={{ fontStyle: "italic", color: baseColor }}>
          {p.text}
        </Text>
      );
    }
    if (p.type === "link" && p.url) {
      const target = p.url;
      return (
        <Text
          key={idx}
          style={{ color: accentColor, textDecorationLine: "underline" }}
          onPress={() => void Linking.openURL(target)}
        >
          {p.text}
        </Text>
      );
    }
    return <Fragment key={idx}>{p.text}</Fragment>;
  });
}

export function MarkdownRenderer({
  content,
  inverted = false,
}: {
  content: string;
  /** true untuk bubble user dengan latar aksen terang */
  inverted?: boolean;
}) {
  const palette = useTheme();
  const toast = useToast();
  const blocks = parseBlocks(content);
  const textColor = inverted ? palette.accentText : palette.text;
  const mutedColor = inverted ? palette.accentText : palette.textMuted;
  const linkColor = inverted ? palette.accentText : palette.info;
  const inlineBg = inverted ? "rgba(0,0,0,0.12)" : palette.bg;
  const inlineFg = inverted ? palette.accentText : palette.accent;

  return (
    <View style={styles.wrap}>
      {blocks.map((b, idx) => {
        if (b.kind === "code") {
          return (
            <View
              key={idx}
              style={[styles.codeBox, { backgroundColor: palette.bg, borderColor: palette.border }]}
            >
              <View style={[styles.codeHeader, { borderColor: palette.border }]}>
                <Text style={[styles.codeLang, { color: palette.textDim }]}>{b.lang}</Text>
                <Pressable
                  onPress={async () => {
                    const res = await copyOrShareText(b.content, `Kode (${b.lang})`);
                    if (res === "copied") toast.show({ message: "Kode disalin", tone: "accent" });
                  }}
                  hitSlop={6}
                >
                  <Text style={[styles.copyBtn, { color: palette.accent }]}>Salin</Text>
                </Pressable>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <Text selectable style={[styles.codeText, { color: palette.text }]}>
                  {b.content}
                </Text>
              </ScrollView>
            </View>
          );
        }

        if (b.kind === "heading") {
          const size = b.level === 1 ? 17 : b.level === 2 ? 15.5 : 14.5;
          return (
            <Text key={idx} selectable style={[styles.heading, { fontSize: size, color: textColor }]}>
              {renderInline(b.text, textColor, linkColor, inlineBg, inlineFg)}
            </Text>
          );
        }

        if (b.kind === "quote") {
          return (
            <View key={idx} style={[styles.quote, { borderLeftColor: palette.accent }]}>
              <Text selectable style={[styles.para, { color: mutedColor }]}>
                {renderInline(b.text, mutedColor, linkColor, inlineBg, inlineFg)}
              </Text>
            </View>
          );
        }

        if (b.kind === "list") {
          return (
            <View key={idx} style={styles.list}>
              {b.items.map((it, i2) => (
                <View key={i2} style={styles.listRow}>
                  <Text style={[styles.bullet, { color: inverted ? palette.accentText : palette.accent }]}>
                    {it.bullet}
                  </Text>
                  <Text selectable style={[styles.para, { color: textColor, flex: 1 }]}>
                    {renderInline(it.text, textColor, linkColor, inlineBg, inlineFg)}
                  </Text>
                </View>
              ))}
            </View>
          );
        }

        return (
          <Text key={idx} selectable style={[styles.para, { color: textColor }]}>
            {renderInline(b.text, textColor, linkColor, inlineBg, inlineFg)}
          </Text>
        );
      })}
    </View>
  );
}

const MONO = Platform.OS === "ios" ? "Menlo" : "monospace";

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  para: { fontSize: 14, lineHeight: 20 },
  heading: { fontWeight: "700", lineHeight: 22, marginTop: 2 },
  quote: { borderLeftWidth: 3, paddingLeft: spacing.sm, opacity: 0.9 },
  list: { gap: 3 },
  listRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  bullet: { fontSize: 13, fontWeight: "700", lineHeight: 20, minWidth: 14 },
  inlineCode: { fontFamily: MONO, fontSize: 12.5, borderRadius: 4 },
  codeBox: {
    borderWidth: 1,
    borderRadius: radii.sm,
    overflow: "hidden",
    marginVertical: 2,
  },
  codeHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderBottomWidth: 1,
  },
  codeLang: { fontSize: 11, fontWeight: "600" },
  copyBtn: { fontSize: 11, fontWeight: "700" },
  codeText: {
    fontFamily: MONO,
    fontSize: 12,
    lineHeight: 18,
    padding: spacing.sm,
  },
});
