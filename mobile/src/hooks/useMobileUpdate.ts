import { useQuery } from "@tanstack/react-query";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";

export const APP_VERSION = Constants.expoConfig?.version ?? "0.1.1";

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

export function useMobileUpdate() {
  const api = useApi();
  const server = useActiveServer();

  const query = useQuery({
    queryKey: ["mobile-latest", server?.id],
    queryFn: () => api!.mobileLatest(false),
    enabled: !!api,
    staleTime: 10 * 60_000,
    refetchInterval: 15 * 60_000,
  });

  const latest = query.data?.latest ?? null;
  const hasUpdate = !!latest && isNewerVersion(latest.version, APP_VERSION);

  async function checkNow() {
    if (!api) return;
    await api.mobileLatest(true);
    await query.refetch();
  }

  async function openDownload() {
    const url = latest?.apkUrl || latest?.releaseUrl;
    if (url) {
      await Linking.openURL(url);
    }
  }

  return {
    currentVersion: APP_VERSION,
    latest,
    hasUpdate,
    isChecking: query.isFetching,
    error: query.data?.error ?? (query.error instanceof Error ? query.error.message : null),
    checkNow,
    openDownload,
  };
}
