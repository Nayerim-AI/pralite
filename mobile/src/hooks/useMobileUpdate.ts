import { useQuery } from "@tanstack/react-query";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import * as Updates from "expo-updates";
import { useEffect, useRef } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { create } from "zustand";
import { buildAuthHeaders, normalizeBaseUrl } from "@/api/client";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";

export const APP_VERSION = Constants.expoConfig?.version ?? "0.2.0";

export function isNewerVersion(latest: string, current: string): boolean {
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(latest);
  const b = parse(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv;
  }
  return false;
}

type OtaPhase = "idle" | "checking" | "downloading" | "ready" | "up_to_date" | "error";

interface OtaStore {
  phase: OtaPhase;
  message: string | null;
  lastCheckedAt: number | null;
  setPhase: (phase: OtaPhase, message?: string | null) => void;
}

const useOtaStore = create<OtaStore>((set) => ({
  phase: "idle",
  message: null,
  lastCheckedAt: null,
  setPhase: (phase, message = null) =>
    set((s) => ({
      phase,
      message,
      lastCheckedAt: phase === "up_to_date" || phase === "ready" ? Date.now() : s.lastCheckedAt,
    })),
}));

async function runOtaCheck(server: { url: string; token: string; cfClientId?: string; cfClientSecret?: string }): Promise<void> {
  if (!Updates.isEnabled) return;
  const { setPhase } = useOtaStore.getState();
  try {
    Updates.setUpdateURLAndRequestHeadersOverride({
      updateUrl: `${normalizeBaseUrl(server.url)}/api/mobile/ota/manifest`,
      requestHeaders: buildAuthHeaders(server),
    });
    setPhase("checking");
    const res = await Updates.checkForUpdateAsync();
    if (!res.isAvailable) {
      setPhase("up_to_date");
      return;
    }
    setPhase("downloading", "Mengunduh update OTA dari server…");
    const fetched = await Updates.fetchUpdateAsync();
    if (fetched.isNew) {
      setPhase("ready", "Update OTA sudah terunduh & siap diterapkan.");
    } else {
      setPhase("up_to_date");
    }
  } catch (e) {
    setPhase("error", e instanceof Error ? e.message : "Gagal memeriksa update OTA");
  }
}

/**
 * Dipasang sekali di root layout: otomatis arahkan expo-updates ke server Pralite yang terhubung
 * dan cek update OTA saat launch maupun kembali ke foreground (dibatasi tiap 5 menit).
 */
export function useOtaAutoSync() {
  const server = useActiveServer();
  const lastRunRef = useRef(0);

  useEffect(() => {
    if (!server || !Updates.isEnabled) return;

    const trigger = (force = false) => {
      const now = Date.now();
      if (!force && now - lastRunRef.current < 5 * 60_000) return;
      lastRunRef.current = now;
      void runOtaCheck(server);
    };

    trigger(true);
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state === "active") trigger(false);
    });
    return () => sub.remove();
  }, [server]);
}

export function useMobileUpdate() {
  const api = useApi();
  const server = useActiveServer();
  const otaPhase = useOtaStore((s) => s.phase);
  const otaMessage = useOtaStore((s) => s.message);

  const query = useQuery({
    queryKey: ["mobile-latest", server?.id],
    queryFn: () => api!.mobileLatest(false),
    enabled: !!api,
    staleTime: 10 * 60_000,
    refetchInterval: 15 * 60_000,
  });

  const latest = query.data?.latest ?? null;
  const hasApkUpdate = !!latest && isNewerVersion(latest.version, APP_VERSION);

  async function checkNow() {
    if (!api || !server) return;
    await Promise.allSettled([
      api.mobileLatest(true).then(() => query.refetch()),
      runOtaCheck(server),
    ]);
  }

  async function applyOtaUpdate() {
    if (!Updates.isEnabled) return;
    await Updates.reloadAsync();
  }

  async function openDownload() {
    const url = latest?.apkUrl || latest?.releaseUrl;
    if (url) {
      await Linking.openURL(url);
    }
  }

  return {
    currentVersion: APP_VERSION,
    runtimeVersion: Updates.runtimeVersion ?? "1.0.0",
    updateId: Updates.updateId,
    isEmbedded: Updates.isEmbeddedLaunch,
    otaEnabled: Updates.isEnabled,
    otaPhase,
    otaMessage,
    otaReady: otaPhase === "ready",
    latest,
    hasUpdate: hasApkUpdate,
    isChecking: query.isFetching || otaPhase === "checking" || otaPhase === "downloading",
    error: query.data?.error ?? (query.error instanceof Error ? query.error.message : null),
    checkNow,
    applyOtaUpdate,
    openDownload,
  };
}
