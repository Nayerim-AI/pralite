import { createContext, useContext, type ReactNode } from "react";
import { usePreferencesStore, type ThemeMode } from "@/store/preferences";

export interface ThemePalette {
  mode: ThemeMode;
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textDim: string;
  accent: string;
  accentDim: string;
  accentText: string;
  info: string;
  infoDim: string;
  warn: string;
  warnDim: string;
  danger: string;
  dangerDim: string;
}

export const PALETTES: Record<ThemeMode, ThemePalette> = {
  carbon: {
    mode: "carbon",
    isDark: true,
    bg: "#0e0f0f",
    surface: "#151718",
    surfaceElevated: "#1c1f21",
    border: "#262a2d",
    borderStrong: "#343a3f",
    text: "#eef1f2",
    textMuted: "#9aa3a9",
    textDim: "#6c747a",
    accent: "#7ee2a8",
    accentDim: "rgba(126, 226, 168, 0.14)",
    accentText: "#0a1f14",
    info: "#74b9ff",
    infoDim: "rgba(116, 185, 255, 0.14)",
    warn: "#f6c177",
    warnDim: "rgba(246, 193, 119, 0.15)",
    danger: "#eb6f92",
    dangerDim: "rgba(235, 111, 146, 0.15)",
  },
  oled: {
    mode: "oled",
    isDark: true,
    bg: "#000000",
    surface: "#0b0c0d",
    surfaceElevated: "#141618",
    border: "#1f2326",
    borderStrong: "#2d3338",
    text: "#f4f6f7",
    textMuted: "#9aa3a9",
    textDim: "#687076",
    accent: "#7ee2a8",
    accentDim: "rgba(126, 226, 168, 0.16)",
    accentText: "#06150d",
    info: "#74b9ff",
    infoDim: "rgba(116, 185, 255, 0.16)",
    warn: "#f6c177",
    warnDim: "rgba(246, 193, 119, 0.16)",
    danger: "#eb6f92",
    dangerDim: "rgba(235, 111, 146, 0.16)",
  },
  light: {
    mode: "light",
    isDark: false,
    bg: "#f5f6f7",
    surface: "#ffffff",
    surfaceElevated: "#eceff1",
    border: "#dfe3e6",
    borderStrong: "#c5ccd1",
    text: "#11181c",
    textMuted: "#5a646b",
    textDim: "#7c868e",
    accent: "#168a4e",
    accentDim: "rgba(22, 138, 78, 0.12)",
    accentText: "#ffffff",
    info: "#1d6fd6",
    infoDim: "rgba(29, 111, 214, 0.12)",
    warn: "#b96a00",
    warnDim: "rgba(185, 106, 0, 0.13)",
    danger: "#c92a54",
    dangerDim: "rgba(201, 42, 84, 0.12)",
  },
};

const ThemeContext = createContext<ThemePalette>(PALETTES.carbon);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = usePreferencesStore((s) => s.theme);
  return <ThemeContext.Provider value={PALETTES[mode]}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemePalette {
  return useContext(ThemeContext);
}
