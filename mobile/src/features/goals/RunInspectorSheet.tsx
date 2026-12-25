import { useQuery } from "@tanstack/react-query";
import { ActivityIndicator, Platform, StyleSheet, Text, View } from "react-native";
import type { RunMessageRecord, RunRecord } from "@/api/types";
import { fmtAgo, fmtTokens, fmtUsd } from "@/components/format";
import { Sheet } from "@/components/layout";
import { Badge, Card, EmptyState, ErrorBanner } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { spacing } from "@/theme/tokens";

function extractContent(msg: RunMessageRecord): string {
  const c = msg.body?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    return c
      .map((part) => (typeof part === "string" ? part : part?.text ?? ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export function RunInspectorSheet({ run, onClose }: { run: RunRecord | null; onClose: () => void }) {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();

  const msgsQuery = useQuery({
    queryKey: ["run-messages", server?.id, run?.id],
    queryFn: () => api!.runMessages(run!.id),
    enabled: !!api && !!run,
  });

  const durSec =
    run && run.ended_at && run.started_at ? Math.max(1, Math.round((run.ended_at - run.started_at) / 1000)) : null;

  return (
    <Sheet visible={!!run} title={run ? `Run Inspector · ${run.kind} #${run.step}` : "Run Inspector"} onClose={onClose}>
      {run ? (
        <Card>
          <View style={styles.rowBetween}>
            <Badge
              label={run.status}
              tone={run.status === "running" ? "info" : run.status === "done" ? "accent" : "danger"}
            />
            <Text style={[styles.dim, { color: palette.textDim }]}>
              {fmtAgo(run.started_at)}
              {durSec != null ? ` · ${durSec}d` : ""}
            </Text>
          </View>
          <Text style={[styles.dim, { color: palette.textMuted }]}>
            {run.provider}/{run.model} · {fmtTokens(run.tokens_in + run.tokens_out)} tok · {fmtUsd(run.cost_usd)}
          </Text>
          {run.error ? (
            <Text selectable style={[styles.err, { color: palette.danger }]}>
              {run.error}
            </Text>
          ) : null}
        </Card>
      ) : null}

      {msgsQuery.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={palette.accent} />
        </View>
      ) : msgsQuery.error ? (
        <ErrorBanner message={msgsQuery.error.message} onRetry={() => void msgsQuery.refetch()} />
      ) : (msgsQuery.data ?? []).length === 0 ? (
        <EmptyState title="Belum ada log pesan" description="Log percakapan worker untuk run ini tidak tersedia." />
      ) : (
        <View style={styles.list}>
          {(msgsQuery.data ?? []).slice(-40).map((m) => {
            const text = extractContent(m);
            const tools = m.body?.toolCalls ?? [];
            return (
              <Card key={m.id}>
                <View style={styles.rowBetween}>
                  <Badge
                    label={m.body?.name ? `${m.role}:${m.body.name}` : m.role}
                    tone={m.role === "assistant" ? "accent" : m.role === "tool" ? "info" : "neutral"}
                  />
                  <Text style={[styles.dim, { color: palette.textDim }]}>{m.created_at.slice(11, 19)}</Text>
                </View>
                {tools.length > 0 ? (
                  <View style={{ gap: 4 }}>
                    {tools.map((t) => (
                      <Text key={t.id} selectable style={[styles.mono, { color: palette.info }]}>
                        ▸ {t.name}({t.args ?? ""})
                      </Text>
                    ))}
                  </View>
                ) : null}
                {text ? (
                  <Text selectable style={[styles.body, { color: palette.text }]} numberOfLines={16}>
                    {text}
                  </Text>
                ) : null}
              </Card>
            );
          })}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  center: { paddingVertical: spacing.xl, alignItems: "center" },
  list: { gap: spacing.sm },
  dim: { fontSize: 11 },
  err: { fontSize: 12, lineHeight: 17 },
  body: { fontSize: 12, lineHeight: 18 },
  mono: { fontSize: 11, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
});
