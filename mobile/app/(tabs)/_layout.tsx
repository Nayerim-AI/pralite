import { Ionicons } from "@expo/vector-icons";
import { Tabs, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusDot, type Tone } from "@/components/ui";
import { useLayout } from "@/hooks/useLayout";
import { useMe } from "@/hooks/useMe";
import { useActiveServer } from "@/store/servers";
import { useSseStore } from "@/store/sse";
import { colors, spacing } from "@/theme/tokens";

function ServerHeaderLeft() {
  const router = useRouter();
  const server = useActiveServer();
  const { data: me } = useMe();
  const subtitle = server
    ? me && me.role !== "owner"
      ? `· ${me.name}`
      : `· ${server.name}`
    : "· pilih server";

  return (
    <Pressable onPress={() => router.push("/connect")} style={styles.serverBtn}>
      <Text style={styles.brand}>pralite</Text>
      <Text style={styles.serverName} numberOfLines={1}>
        {subtitle}
      </Text>
      <Ionicons name="chevron-down" size={14} color={colors.textMuted} />
    </Pressable>
  );
}

function LiveHeaderRight() {
  const status = useSseStore((s) => s.status);
  const { data: me } = useMe();
  if (me && me.role !== "owner" && !me.scopes.goals) {
    return (
      <View style={styles.rightWrap}>
        <StatusDot tone="accent" label={me.role} />
      </View>
    );
  }
  const map: Record<typeof status, { tone: Tone; label: string }> = {
    live: { tone: "accent", label: "live" },
    connecting: { tone: "info", label: "konek…" },
    reconnecting: { tone: "warn", label: "ulang…" },
    error: { tone: "danger", label: "putus" },
    idle: { tone: "neutral", label: "idle" },
  };
  const cfg = map[status];
  return (
    <View style={styles.rightWrap}>
      <StatusDot tone={cfg.tone} label={cfg.label} />
    </View>
  );
}

export default function TabsLayout() {
  const { data: me } = useMe();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(10, insets.bottom);
  const { rail } = useLayout();
  const isOwner = !me || me.role === "owner";
  const canGoals = isOwner || !!me?.scopes.goals;
  const canChat = isOwner || !!me?.scopes.personalSpace || (me?.scopes.groups.length ?? 0) > 0;
  const canSystem = isOwner || !!me?.scopes.system || !!me?.scopes.usage;

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        headerTitle: "",
        headerLeft: () => <ServerHeaderLeft />,
        headerRight: () => <LiveHeaderRight />,
        ...(rail
          ? {
              tabBarPosition: "left",
              tabBarVariant: "material",
              tabBarLabelPosition: "below-icon",
              tabBarActiveBackgroundColor: colors.accentDim,
              tabBarStyle: { backgroundColor: colors.surface, borderColor: colors.border, minWidth: 92 + insets.left },
            }
          : {
              tabBarStyle: {
                backgroundColor: colors.surface,
                borderTopColor: colors.border,
                height: 58 + bottomPad,
                paddingBottom: bottomPad,
                paddingTop: 6,
              },
            }),
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textDim,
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
            <Ionicons name="grid-outline" size={size} color={typeof color === "string" ? color : colors.textDim} />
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
              color={typeof color === "string" ? color : colors.textDim}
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
            <Ionicons name="checkbox-outline" size={size} color={typeof color === "string" ? color : colors.textDim} />
          ),
        }}
      />
      <Tabs.Screen
        name="goals"
        options={{
          title: "Goals",
          href: canGoals ? undefined : null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="rocket-outline" size={size} color={typeof color === "string" ? color : colors.textDim} />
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
              color={typeof color === "string" ? color : colors.textDim}
            />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  serverBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingLeft: spacing.lg,
    maxWidth: 230,
  },
  brand: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: "800",
  },
  serverName: {
    color: colors.textMuted,
    fontSize: 13,
    flexShrink: 1,
  },
  rightWrap: {
    paddingRight: spacing.lg,
  },
});
