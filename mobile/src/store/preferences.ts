import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { create } from "zustand";

export type ThemeMode = "carbon" | "oled" | "light";

const PREFS_KEY = "pralite_mobile_prefs_v1";

interface PersistedPrefs {
  theme: ThemeMode;
}

async function readPrefs(): Promise<PersistedPrefs> {
  try {
    const raw =
      Platform.OS === "web"
        ? typeof localStorage !== "undefined"
          ? localStorage.getItem(PREFS_KEY)
          : null
        : await SecureStore.getItemAsync(PREFS_KEY);
    if (!raw) return { theme: "carbon" };
    const parsed = JSON.parse(raw) as Partial<PersistedPrefs>;
    const theme: ThemeMode =
      parsed.theme === "oled" || parsed.theme === "light" || parsed.theme === "carbon" ? parsed.theme : "carbon";
    return { theme };
  } catch {
    return { theme: "carbon" };
  }
}

async function writePrefs(data: PersistedPrefs): Promise<void> {
  const raw = JSON.stringify(data);
  if (Platform.OS === "web") {
    if (typeof localStorage !== "undefined") localStorage.setItem(PREFS_KEY, raw);
    return;
  }
  await SecureStore.setItemAsync(PREFS_KEY, raw);
}

interface PreferencesState {
  hydrated: boolean;
  theme: ThemeMode;
  hydrate: () => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
}

export const usePreferencesStore = create<PreferencesState>((set, get) => ({
  hydrated: false,
  theme: "carbon",
  hydrate: async () => {
    if (get().hydrated) return;
    const data = await readPrefs();
    set({ ...data, hydrated: true });
  },
  setTheme: async (theme) => {
    set({ theme });
    await writePrefs({ theme });
  },
}));
