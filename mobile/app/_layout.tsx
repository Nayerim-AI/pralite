import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ToastProvider } from "@/components/ui/Toast";
import { useOtaAutoSync } from "@/hooks/useMobileUpdate";
import { usePraliteSse } from "@/hooks/usePraliteSse";
import { usePreferencesStore } from "@/store/preferences";
import { useActiveServer, useServersStore } from "@/store/servers";
import { ThemeProvider, useTheme } from "@/theme/ThemeContext";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
    },
  },
});

function RootNavigator() {
  const palette = useTheme();
  const hydrated = useServersStore((s) => s.hydrated);
  const hydrate = useServersStore((s) => s.hydrate);
  const hydratePrefs = usePreferencesStore((s) => s.hydrate);
  const activeServer = useActiveServer();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    void hydrate();
    void hydratePrefs();
  }, [hydrate, hydratePrefs]);

  usePraliteSse();
  useOtaAutoSync();

  useEffect(() => {
    if (!hydrated) return;
    const onConnectScreen = segments[0] === "connect";
    if (!activeServer && !onConnectScreen) {
      router.replace("/connect");
    }
  }, [hydrated, activeServer, segments, router]);

  if (!hydrated) {
    return (
      <View style={[styles.boot, { backgroundColor: palette.bg }]}>
        <ActivityIndicator color={palette.accent} size="large" />
      </View>
    );
  }

  return (
    <>
      <StatusBar style={palette.isDark ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: palette.bg },
          headerTintColor: palette.text,
          contentStyle: { backgroundColor: palette.bg },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="connect"
          options={{
            title: "Koneksi Server",
            presentation: "modal",
          }}
        />
        <Stack.Screen name="chat/[sessionId]" options={{ title: "Chat Asisten" }} />
        <Stack.Screen name="goal/[goalId]" options={{ title: "Detail Goal" }} />
        <Stack.Screen name="usage/index" options={{ title: "Pemakaian & Biaya" }} />
        <Stack.Screen name="workspace/index" options={{ title: "Workspace & Git" }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <ToastProvider>
              <RootNavigator />
            </ToastProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  boot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
