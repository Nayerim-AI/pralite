import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { create } from "zustand";
import { normalizeBaseUrl } from "@/api/client";
import type { ServerProfile } from "@/api/types";

const STORAGE_KEY = "pralite_mobile_servers_v1";

interface PersistedServers {
  servers: ServerProfile[];
  activeId: string | null;
}

async function readStorage(): Promise<PersistedServers> {
  try {
    const raw =
      Platform.OS === "web"
        ? typeof localStorage !== "undefined"
          ? localStorage.getItem(STORAGE_KEY)
          : null
        : await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) return { servers: [], activeId: null };
    const parsed = JSON.parse(raw) as Partial<PersistedServers>;
    const servers = Array.isArray(parsed.servers) ? parsed.servers : [];
    const activeId =
      typeof parsed.activeId === "string" && servers.some((s) => s.id === parsed.activeId)
        ? parsed.activeId
        : (servers[0]?.id ?? null);
    return { servers, activeId };
  } catch {
    return { servers: [], activeId: null };
  }
}

async function writeStorage(data: PersistedServers): Promise<void> {
  const raw = JSON.stringify(data);
  if (Platform.OS === "web") {
    if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, raw);
    return;
  }
  await SecureStore.setItemAsync(STORAGE_KEY, raw);
}

export interface PairingPayload {
  url: string;
  token: string;
  name?: string;
  cfClientId?: string;
  cfClientSecret?: string;
}

/**
 * Parse QR payload baik dalam format URI (`pralite://connect?url=...&token=...`)
 * maupun JSON (`{ "url": "...", "token": "..." }`).
 */
export function parsePairingPayload(raw: string): PairingPayload | null {
  const text = raw.trim();
  if (!text) return null;

  if (text.startsWith("{")) {
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      if (typeof j.url === "string" && typeof j.token === "string") {
        return {
          url: normalizeBaseUrl(j.url),
          token: j.token.trim(),
          name: typeof j.name === "string" ? j.name.trim() : undefined,
          cfClientId: typeof j.cfClientId === "string" ? j.cfClientId.trim() : undefined,
          cfClientSecret: typeof j.cfClientSecret === "string" ? j.cfClientSecret.trim() : undefined,
        };
      }
    } catch {
      return null;
    }
  }

  if (/^pralite:\/\/connect\b/i.test(text)) {
    try {
      const u = new URL(text);
      const url = u.searchParams.get("url");
      const token = u.searchParams.get("token");
      if (!url || !token) return null;
      return {
        url: normalizeBaseUrl(url),
        token: token.trim(),
        name: u.searchParams.get("name")?.trim() || undefined,
        cfClientId: u.searchParams.get("cfId")?.trim() || u.searchParams.get("cfClientId")?.trim() || undefined,
        cfClientSecret: u.searchParams.get("cfSecret")?.trim() || u.searchParams.get("cfClientSecret")?.trim() || undefined,
      };
    } catch {
      return null;
    }
  }

  return null;
}

interface ServersState {
  hydrated: boolean;
  servers: ServerProfile[];
  activeId: string | null;
  hydrate: () => Promise<void>;
  addServer: (input: Omit<ServerProfile, "id" | "addedAt">) => Promise<ServerProfile>;
  removeServer: (id: string) => Promise<void>;
  setActiveServer: (id: string) => Promise<void>;
}

export const useServersStore = create<ServersState>((set, get) => ({
  hydrated: false,
  servers: [],
  activeId: null,

  hydrate: async () => {
    if (get().hydrated) return;
    const data = await readStorage();
    set({ ...data, hydrated: true });
  },

  addServer: async (input) => {
    const profile: ServerProfile = {
      ...input,
      url: normalizeBaseUrl(input.url),
      name: input.name.trim() || normalizeBaseUrl(input.url).replace(/^https?:\/\//, ""),
      id: `srv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      addedAt: Date.now(),
    };
    const nextServers = [profile, ...get().servers.filter((s) => s.url !== profile.url)];
    const next: PersistedServers = { servers: nextServers, activeId: profile.id };
    set(next);
    await writeStorage(next);
    return profile;
  },

  removeServer: async (id) => {
    const nextServers = get().servers.filter((s) => s.id !== id);
    const nextActive = get().activeId === id ? (nextServers[0]?.id ?? null) : get().activeId;
    const next: PersistedServers = { servers: nextServers, activeId: nextActive };
    set(next);
    await writeStorage(next);
  },

  setActiveServer: async (id) => {
    const exists = get().servers.some((s) => s.id === id);
    if (!exists) return;
    const next: PersistedServers = { servers: get().servers, activeId: id };
    set({ activeId: id });
    await writeStorage(next);
  },
}));

export function useActiveServer(): ServerProfile | null {
  return useServersStore((s) => s.servers.find((x) => x.id === s.activeId) ?? null);
}
