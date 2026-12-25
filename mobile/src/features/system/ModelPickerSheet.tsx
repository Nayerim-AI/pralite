import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ModelsResponse } from "@/api/types";
import { Sheet } from "@/components/layout";
import { Badge, Card, SectionLabel } from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { spacing } from "@/theme/tokens";

export function ModelPickerSheet({
  visible,
  target,
  data,
  onClose,
}: {
  visible: boolean;
  target: "worker" | "assistant";
  data?: ModelsResponse;
  onClose: () => void;
}) {
  const palette = useTheme();
  const api = useApi();
  const server = useActiveServer();
  const toast = useToast();
  const queryClient = useQueryClient();

  const currentModel = target === "worker" ? (data?.current ?? null) : (data?.assistant?.model ?? null);

  const mut = useMutation({
    mutationFn: (model: string | null) => (target === "worker" ? api!.setModel(model) : api!.setAssistantModel(model)),
    onSuccess: (_r, model) => {
      void queryClient.invalidateQueries({ queryKey: ["models", server?.id] });
      void queryClient.invalidateQueries({ queryKey: ["overview", server?.id] });
      toast.show({
        message: model ? `Model ${target} diubah ke ${model}` : `Model ${target} kembali otomatis`,
        tone: "accent",
      });
      onClose();
    },
    onError: (e) => toast.show({ message: e instanceof Error ? e.message : "Gagal mengganti model", tone: "danger" }),
  });

  const providers = (data?.providers ?? []).filter((p) => p.available && p.models.length > 0);

  return (
    <Sheet
      visible={visible}
      title={target === "worker" ? "Pilih Model Worker Default" : "Pilih Model Asisten"}
      onClose={onClose}
    >
      <Pressable disabled={mut.isPending} onPress={() => mut.mutate(null)}>
        <Card style={currentModel === null ? { borderColor: palette.accent } : undefined}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.name, { color: palette.text }]}>Otomatis (failover / bawaan)</Text>
              <Text style={[styles.dim, { color: palette.textMuted }]}>Mengikuti urutan provider di config server</Text>
            </View>
            {currentModel === null ? <Badge label="aktif" tone="accent" /> : null}
          </View>
        </Card>
      </Pressable>

      {providers.map((prov) => (
        <View key={prov.provider} style={styles.group}>
          <SectionLabel>{prov.provider}</SectionLabel>
          <View style={styles.list}>
            {prov.models.map((m) => {
              const full = m.includes("/") ? m : `${prov.provider}/${m}`;
              const active = currentModel === full || currentModel === m;
              return (
                <Pressable key={full} disabled={mut.isPending} onPress={() => mut.mutate(full)}>
                  <Card style={active ? { borderColor: palette.accent } : undefined}>
                    <View style={styles.row}>
                      <Text style={[styles.name, { color: palette.text }]} numberOfLines={1}>
                        {m}
                      </Text>
                      {active ? <Badge label="aktif" tone="accent" /> : null}
                    </View>
                  </Card>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.xs },
  list: { gap: spacing.xs },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  name: { fontSize: 13, fontWeight: "600", flex: 1 },
  dim: { fontSize: 11 },
});
