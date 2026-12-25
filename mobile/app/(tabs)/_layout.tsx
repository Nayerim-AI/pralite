import { Ionicons } from "@expo/vector-icons";
import { Tabs, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusDot, type Tone } from "@/components/ui";
import { ServerSwitcherSheet } from "@/features/auth-servers/ServerSwitcherSheet";
import { GlobalSearchSheet } from "@/features/home/GlobalSearchSheet";
import { useLayout } from "@/hooks/useLayout";
import { useMe } from "@/hooks/useMe";
import { useActiveServer, useServersStore } from "@/store/servers";
import { useSseStore } from "@/store/sse";
import { useTheme } from "@/theme/ThemeContext";
import { spacing } from "@/theme/tokens";

function ServerHeaderLeft({ onQuickSwitch }: { onQuickSwitch: () => void }) {
  const palette = useTheme();
  const router = useRouter();
  const server = useActiveServer();
  const serversCount = useServersStore((s) => s.servers.length);
  const { data: me } = useMe();
  const subtitle = server
    ? me && me.role !== "owner"
      ? `· ${me.name}`
      : `· ${server.name}`
    : "· pilih server";

  return (
    <Pressable
      onPress={() => (serversCount > 1 ? onQuickSwitch() : router.push("/connect"))}
      onLongPress={onQuickSwitch}
      style={styles.serverBtn}
      accessibilityLabel="Ganti atau kelola server"
    >
      <Text style={[styles.brand, { color: palette.accent }]}>pralite</Text>
      <Text style={[styles.serverName, { color: palette.textMuted }]} numberOfLines={1}>
        {subtitle}
      </Text>
      <Ionicons name="chevron-down" size={14} color={palette.textMuted} />
    </Pressable>
  );
}

function LiveHeaderRight({ onOpenSearch }: { onOpenSearch: () => void }) {
  const palette = useTheme();
  const status = useSseStore((s) => s.status);
  const { data: me } = useMe();

  const statusNode =
    me && me.role !== "owner" && !me.scopes.goals ? (
      <StatusDot tone="accent" label={me.role} />
    ) : (() => {
        const map: Record<typeof status, { tone: Tone; label: string }> = {
          live: { tone: "accent", label: "live" },
          connecting: { tone: "info", label: "konek…" },
          reconnecting: { tone: "warn", label: "ulang…" },
          error: { tone: "danger", label: "putus" },
          idle: { tone: "neutral", label: "idle" },
        };
        const cfg = map[status];
        return <StatusDot tone={cfg.tone} label={cfg.label} />;
      })();

  return (
    <View style={styles.rightWrap}>
      <Pressable onPress={onOpenSearch} hitSlop={8} style={styles.searchBtn} accessibilityLabel="Pencarian cepat">
        <Ionicons name="search-outline" size={18} color={palette.textMuted} />
      </Pressable>
      {statusNode}
    </View>
  );
}

export default function TabsLayout() {
  const palette = useTheme();
  const { data: me } = useMe();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(10, insets.bottom);
  const { rail } = useLayout();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const isOwner = !me || me.role === "owner";
  const canGoals = isOwner || !!me?.scopes.goals;
  const canChat = isOwner || !!me?.scopes.personalSpace || (me?.scopes.groups.length ?? 0) > 0;
  const canSystem = isOwner || !!me?.scopes.system || !!me?.scopes.usage;

  return (
    <>
      <Tabs
        screenOptions={{
          headerStyle: { backgroundColor: palette.bg },
          headerTintColor: palette.text,
          headerShadowVisible: false,
          headerTitle: "",
          headerLeft: () => <ServerHeaderLeft onQuickSwitch={() => setSwitcherOpen(true)} />,
          headerRight: () => <LiveHeaderRight onOpenSearch={() => setSearchOpen(true)} />,
          ...(rail
            ? {
                tabBarPosition: "left",
                tabBarVariant: "material",
                tabBarLabelPosition: "below-icon",
                tabBarActiveBackgroundColor: palette.accentDim,
                tabBarStyle: {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  minWidth: 92 + insets.left,
                },
              }
            : {
                tabBarStyle: {
                  backgroundColor: palette.surface,
                  borderTopColor: palette.border,
                  height: 58 + bottomPad,
                  paddingBottom: bottomPad,
                  paddingTop: 6,
                },
              }),
          tabBarActiveTintColor: palette.accent,
          tabBarInactiveTintColor: palette.textDim,
          tabBarLabelStyle: {
            fontSize: 11,
            fontWeight: "600",
          },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: "Beranda",
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="grid-outline" size={size} color={typeof color === "string" ? color : palette.textDim} />
            ),
          }}
        />
        <Tabs.Screen
          name="chat"
          options={{
            title: "Chat",
            href: canChat ? undefined : null,
            tabBarIcon: ({ color, size }) => (
              <Ionicons
                name="chatbubble-ellipses-outline"
                size={size}
                color={typeof color === "string" ? color : palette.textDim}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="asisten"
          options={{
            title: isOwner ? "Asisten" : "Agenda",
            href: canChat ? undefined : null,
            tabBarIcon: ({ color, size }) => (
              <Ionicons
                name="checkbox-outline"
                size={size}
                color={typeof color === "string" ? color : palette.textDim}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="goals"
          options={{
            title: "Goals",
            href: canGoals ? undefined : null,
            tabBarIcon: ({ color, size }) => (
              <Ionicons
                name="rocket-outline"
                size={size}
                color={typeof color === "string" ? color : palette.textDim}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="sistem"
          options={{
            title: canSystem ? "Sistem" : "Akun",
            tabBarIcon: ({ color, size }) => (
              <Ionicons
                name={canSystem ? "pulse-outline" : "person-circle-outline"}
                size={size}
                color={typeof color === "string" ? color : palette.textDim}
              />
            ),
          }}
        />
      </Tabs>

      <ServerSwitcherSheet visible={switcherOpen} onClose={() => setSwitcherOpen(false)} />
      <GlobalSearchSheet visible={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  serverBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingLeft: spacing.lg,
    maxWidth: 220,
  },
  brand: {
    fontSize: 16,
    fontWeight: "800",
  },
  serverName: {
    fontSize: 13,
    flexShrink: 1,
  },
  rightWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingRight: spacing.lg,
  },
  searchBtn: {
    padding: 4,
  },
});
