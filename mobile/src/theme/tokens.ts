export const colors = {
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
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

/** Batas lebar isi di layar besar; tidak berpengaruh di HP. */
export const contentWidth = {
  /** satu kolom teks: percakapan, detail goal */
  reading: { width: "100%", maxWidth: 760, alignSelf: "center" },
  /** halaman berisi dua kolom kartu */
  page: { width: "100%", maxWidth: 1200, alignSelf: "center" },
} as const;

export const radii = {
  sm: 6,
  md: 10,
  lg: 14,
  full: 999,
} as const;
