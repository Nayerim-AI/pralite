import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Sheet } from "@/components/layout";
import { ActionButton, Badge, Card } from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { useServersStore } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { spacing } from "@/theme/tokens";

export function ServerSwitcherSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const palette = useTheme();
  const router = useRouter();
  const toast = useToast();
  const servers = useServersStore((s) => s.servers);
  const activeId = useServersStore((s) => s.activeId);
  const setActiveServer = useServersStore((s) => s.setActiveServer);

  return (
    <Sheet visible={visible} title="Ganti Server Cepat" onClose={onClose}>
      <View style={styles.list}>
        {servers.map((srv) => {
          const active = srv.id === activeId;
          return (
            <Pressable
              key={srv.id}
              onPress={async () => {
                if (!active) {
                  await setActiveServer(srv.id);
                  toast.show({ message: `Pindah ke ${srv.name}`, tone: "accent" });
                }
                onClose();
              }}
            >
              <Card style={active ? { borderColor: palette.accent } : undefined}>
                <View style={styles.row}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.name, { color: palette.text }]} numberOfLines={1}>
                      {srv.name}
                    </Text>
                    <Text style={[styles.url, { color: palette.textMuted }]} numberOfLines={1}>
                      {srv.url}
                    </Text>
                  </View>
                  {active ? <Badge label="aktif" tone="accent" /> : null}
                </View>
              </Card>
            </Pressable>
          );
        })}
      </View>
      <ActionButton
        label="Kelola / Tambah Server"
        onPress={() => {
          onClose();
          router.push("/connect");
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  name: { fontSize: 14, fontWeight: "700" },
  url: { fontSize: 12 },
});
