/**
 * Shipped Themes, Layouts, and Mods for Pralite's Herdr-inspired Gallery system.
 *
 * Built-ins stay read-only; users and agents clone them into `~/.pralite/` or
 * `<workspace>/.pralite/` to customize without touching shipped presets.
 */

export type ItemSource = "builtin" | "global" | "workspace";
export type ItemKind = "example" | "community" | "custom";
export type AppearanceMode = "auto" | "light" | "dark";
export type SurfaceStyle = "flat" | "sheet" | "islands" | "glass" | "retro" | "editorial" | "console";
export type SidebarSide = "left" | "right" | "hidden";
export type InspectorSide = "right" | "bottom" | "hidden";
export type DensityMode = "compact" | "comfortable" | "spacious";

export interface ThemeSpec {
  id: string;
  title: string;
  author: string;
  kind: ItemKind;
  source: ItemSource;
  description: string;
  tags: string[];
  updated: string;
  background: string;
  foreground: string;
  selection: string;
  cursor?: string;
  ansi: string[];
  colors?: Record<string, string>;
}

export interface LayoutLookSpec {
  monoFont?: string;
  uiFont?: string;
  fontSize?: number;
  radius?: number;
  gap?: number;
  surface?: SurfaceStyle;
  backdrop?: string;
  customCss?: string;
}

export interface LayoutStructureSpec {
  sidebar?: SidebarSide;
  inspector?: InspectorSide;
  rail?: boolean;
  statusBar?: boolean;
  density?: DensityMode;
  defaultView?: "hasil" | "proses";
  office?: boolean;
  officeWeather?: boolean;
  stage?: "none" | "office" | "pixel-hq" | "eva" | "pokedex";
  pixelHqMusic?: boolean;
  evaMotion?: boolean;
  evaTopo?: boolean;
  evaHud?: boolean;
  pokedexHud?: boolean;
  pokedexHardMode?: boolean;
  tabPills?: "default" | "pills" | "joined";
  cardOpacity?: "solid" | "translucent";
}

export interface LayoutPatch {
  theme?: string | { light: string; dark: string };
  colors?: Record<string, string>;
  look?: Partial<LayoutLookSpec>;
  structure?: Partial<LayoutStructureSpec>;
}

export type LayoutOptionDef =
  | {
      kind: "switch";
      label: string;
      description?: string;
      default: boolean;
      set?: { on?: LayoutPatch; off?: LayoutPatch };
    }
  | {
      kind: "choice";
      label: string;
      description?: string;
      default: string;
      choices: Array<{ value: string; label: string }>;
      set?: Record<string, LayoutPatch>;
    };

export interface LayoutSpec {
  id: string;
  title: string;
  author: string;
  kind: ItemKind;
  source: ItemSource;
  description: string;
  tags: string[];
  updated: string;
  clonedFrom?: { id: string; source?: ItemSource };
  theme?: string | { light: string; dark: string };
  colors?: Record<string, string>;
  look?: LayoutLookSpec;
  structure?: LayoutStructureSpec;
  options?: Record<string, LayoutOptionDef>;
  preview?: string;
  recipe?: string;
  /** mods this layout turns on by itself (added before the user's own enabledMods) */
  mods?: string[];
}

export interface ModSpec {
  id: string;
  title: string;
  author: string;
  kind: ItemKind;
  source: ItemSource;
  description: string;
  slot: "header" | "sidebar" | "footer" | "style" | "overlay" | "stage";
  tags: string[];
  updated: string;
  clonedFrom?: { id: string; source?: ItemSource };
  widget?: string;
  css?: string;
  recipe?: string;
}

export const BUILTIN_THEMES: ThemeSpec[] = [
  {
    id: "phosphor",
    title: "Phosphor",
    author: "pralite",
    kind: "example",
    source: "builtin",
    description: "Palet asli Pralite: obsidian pekat dengan aksen hijau fosfor dan kuning hangat.",
    tags: ["dark", "terminal", "default"],
    updated: "2026-12-07",
    background: "#0e0f0f",
    foreground: "#d9dedb",
    selection: "#263830",
    cursor: "#7ee2a8",
    ansi: [
      "#262a29", "#f07a7a", "#7ee2a8", "#e8b35a", "#7ab8f0", "#c39cf0", "#6fd4c4", "#d9dedb",
      "#6b746f", "#f59898", "#9beec0", "#f2c679", "#98caf7", "#d5b8f7", "#91e3d6", "#f2f5f3",
    ],
    colors: {
      surface: "#151717",
      raised: "#1b1e1d",
      code: "#121414",
      canvas: "#0a0b0b",
      chrome: "#0e0f0f",
      border: "#262a29",
      input: "#3a403e",
      muted: "#8a938f",
      dim: "#6b746f",
      accent: "#7ee2a8",
      done: "#7ee2a8",
      working: "#e8b35a",
      blocked: "#f07a7a",
      blue: "#7ab8f0",
    },
  },
  {
    id: "graphite",
    title: "Graphite",
    author: "herdrdev",
    kind: "example",
    source: "builtin",
    description: "Abu-abu gelap netral bawaan Herdr — tenang, kontras seimbang untuk sesi panjang.",
    tags: ["dark", "neutral", "herdr"],
    updated: "2026-12-07",
    background: "#17191d",
    foreground: "#d2d4d9",
    selection: "#394454",
    ansi: [
      "#45484f", "#dc8c95", "#a6bd91", "#d8be87", "#96b2d7", "#b5a2ce", "#8cbdc3", "#d2d4d9",
      "#818793", "#f0a5ad", "#bad5a2", "#ead2a1", "#b0cbef", "#cbb7e6", "#a4d5db", "#f0f0f2",
    ],
    colors: {
      working: "#e5c07b",
      blocked: "#f0705f",
      done: "#a6bd91",
      accent: "#76a8ff",
      blue: "#76a8ff",
    },
  },
  {
    id: "ink",
    title: "Ink",
    author: "herdrdev",
    kind: "example",
    source: "builtin",
    description: "Biru tinta malam ala Herdr dengan aksen kobalt lembut.",
    tags: ["dark", "blue", "herdr"],
    updated: "2026-12-07",
    background: "#111720",
    foreground: "#cdd6e4",
    selection: "#344861",
    ansi: [
      "#414b5a", "#e58c9a", "#89c5aa", "#d9be82", "#91b6ee", "#b9a0e2", "#85c4d0", "#cdd6e4",
      "#7f91a7", "#f5a5b2", "#a5dec3", "#edd39c", "#accbfa", "#d0b7f4", "#a0dce5", "#f0f5fc",
    ],
    colors: {
      working: "#e5c07b",
      blocked: "#f0705f",
      done: "#89c5aa",
      accent: "#91b6ee",
      blue: "#76a8ff",
    },
  },
  {
    id: "moss",
    title: "Moss",
    author: "herdrdev",
    kind: "example",
    source: "builtin",
    description: "Hijau lumut gelap yang teduh di mata, nyaman untuk fokus lama.",
    tags: ["dark", "green", "herdr"],
    updated: "2026-12-07",
    background: "#151c19",
    foreground: "#cdd7ce",
    selection: "#354a40",
    ansi: [
      "#435248", "#df978d", "#a0c4a2", "#d4bc8b", "#99b9cd", "#bba4c8", "#8bbdb5", "#cdd7ce",
      "#82968a", "#f1afa3", "#b8dab9", "#e9d2a5", "#b1d0e2", "#d1bddc", "#a4d6ca", "#eff5ee",
    ],
    colors: {
      working: "#e5c07b",
      blocked: "#f0705f",
      done: "#a0c4a2",
      accent: "#a0c4a2",
      blue: "#99b9cd",
    },
  },
  {
    id: "paper",
    title: "Paper",
    author: "herdrdev",
    kind: "example",
    source: "builtin",
    description: "Kertas putih terang dengan tinta gelap tajam, cocok di ruang terang.",
    tags: ["light", "clean", "herdr"],
    updated: "2026-12-07",
    background: "#ffffff",
    foreground: "#25272c",
    selection: "#cfdcf5",
    cursor: "#25272c",
    ansi: [
      "#25272c", "#c62a2a", "#1a7f37", "#8f5d00", "#1f62d0", "#7a45c8", "#0f6f74", "#5f6068",
      "#7b7e87", "#d1242f", "#1f883d", "#9a6700", "#0969da", "#8250df", "#1b7c83", "#111214",
    ],
    colors: {
      working: "#9a6700",
      blocked: "#c93c2c",
      done: "#1a7f37",
      accent: "#1f62d0",
      blue: "#2f6fe4",
    },
  },
  {
    id: "looseleaf",
    title: "Looseleaf",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Meja kertas krem hangat dengan tinta arang dan aksen hijau botol.",
    tags: ["light", "warm", "editorial"],
    updated: "2026-12-07",
    background: "#faf6ec",
    foreground: "#26231e",
    selection: "#e4dcc9",
    cursor: "#2d6a4f",
    ansi: [
      "#26231e", "#b93829", "#2d6a4f", "#a36207", "#2c5e8a", "#7a4a82", "#1f6f6d", "#5c564b",
      "#787164", "#c94637", "#3a8363", "#b8710b", "#3972a6", "#915d99", "#2b8683", "#191714",
    ],
    colors: {
      canvas: "#ede7d9",
      chrome: "#e6dfd0",
      surface: "#faf6ec",
      raised: "#f2ece0",
      code: "#f4efe4",
      border: "#d8cfbd",
      input: "#bfb39d",
      muted: "#6b6356",
      dim: "#8c8272",
      accent: "#2d6a4f",
      done: "#2d6a4f",
      working: "#a36207",
      blocked: "#b93829",
      blue: "#2c5e8a",
    },
  },
  {
    id: "atom-one-dark",
    title: "Atom One Dark",
    author: "herdrdev",
    kind: "example",
    source: "builtin",
    description: "Palet klasik Atom One Dark dengan warna sintaks kontras tinggi.",
    tags: ["dark", "classic", "editor"],
    updated: "2026-12-07",
    background: "#21252b",
    foreground: "#abb2bf",
    selection: "#323844",
    cursor: "#abb2bf",
    ansi: [
      "#454c59", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#abb2bf",
      "#767676", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#abb2bf",
    ],
    colors: {
      accent: "#98c379",
      done: "#98c379",
      working: "#e5c07b",
      blocked: "#e06c75",
      blue: "#61afef",
    },
  },
  {
    id: "catppuccin-mocha",
    title: "Catppuccin Mocha",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Nuansa pastel gelap Mocha yang lembut dengan aksen hijau mint dan lavender.",
    tags: ["dark", "pastel", "catppuccin"],
    updated: "2026-12-07",
    background: "#1e1e2e",
    foreground: "#cdd6f4",
    selection: "#45475a",
    cursor: "#f5e0dc",
    ansi: [
      "#45475a", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#cba6f7", "#94e2d5", "#bac2de",
      "#585b70", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#cba6f7", "#94e2d5", "#cdd6f4",
    ],
    colors: {
      canvas: "#11111b",
      chrome: "#181825",
      surface: "#1e1e2e",
      raised: "#313244",
      code: "#181825",
      border: "#313244",
      input: "#45475a",
      muted: "#a6adc8",
      dim: "#7f849c",
      accent: "#cba6f7",
      done: "#a6e3a1",
      working: "#f9e2af",
      blocked: "#f38ba8",
      blue: "#89b4fa",
    },
  },
  {
    id: "amber-crt",
    title: "Amber Phosphor",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Terminal CRT fosfor amber retro-futurist ala konsol kapal luar angkasa.",
    tags: ["dark", "retro", "amber", "crt"],
    updated: "2026-12-07",
    background: "#0b0906",
    foreground: "#f4cfa0",
    selection: "#4c3214",
    cursor: "#ffb454",
    ansi: [
      "#2d2112", "#f06858", "#9cd17e", "#e8912a", "#78a9d6", "#d498c8", "#74c2b2", "#f4cfa0",
      "#7d603a", "#ff8475", "#b5e69a", "#ffb454", "#98c4eb", "#e3b3da", "#93d8c9", "#fff0d8",
    ],
    colors: {
      canvas: "#070503",
      chrome: "#0e0b07",
      surface: "#14100a",
      raised: "#1c160e",
      code: "#0f0c08",
      border: "#3b2a14",
      input: "#5c401c",
      muted: "#b38d5e",
      dim: "#82643f",
      accent: "#e8912a",
      done: "#9cd17e",
      working: "#ffb454",
      blocked: "#f06858",
      blue: "#78a9d6",
    },
  },
  {
    id: "dracula",
    title: "Dracula",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Gelap dramatis dengan kontras violet, cyan, dan hijau neon khas Dracula.",
    tags: ["dark", "vivid", "dracula"],
    updated: "2026-12-07",
    background: "#282a36",
    foreground: "#f8f8f2",
    selection: "#44475a",
    cursor: "#f8f8f2",
    ansi: [
      "#21222c", "#ff5555", "#50fa7b", "#f1fa8c", "#bd93f9", "#ff79c6", "#8be9fd", "#f8f8f2",
      "#6272a4", "#ff6e6e", "#69ff94", "#ffffa5", "#d6acff", "#ff92df", "#a4ffff", "#ffffff",
    ],
    colors: {
      canvas: "#1e1f29",
      chrome: "#21222c",
      surface: "#282a36",
      raised: "#343746",
      code: "#21222c",
      border: "#44475a",
      input: "#6272a4",
      muted: "#aeb6d4",
      dim: "#7a88b8",
      accent: "#50fa7b",
      done: "#50fa7b",
      working: "#f1fa8c",
      blocked: "#ff5555",
      blue: "#8be9fd",
    },
  },
  {
    id: "win98",
    title: "Windows 98",
    author: "herdrdev",
    kind: "example",
    source: "builtin",
    description: "Krom abu klasik #c0c0c0, meja teal #008080, dan bar aktif biru navy.",
    tags: ["light", "retro", "win98"],
    updated: "2026-12-07",
    background: "#dfdfdf",
    foreground: "#000000",
    selection: "#000080",
    cursor: "#000000",
    ansi: [
      "#000000", "#aa0000", "#008000", "#806000", "#000080", "#800080", "#008080", "#808080",
      "#404040", "#d40000", "#009a00", "#9e7700", "#1040b0", "#aa00aa", "#009a9a", "#000000",
    ],
    colors: {
      canvas: "#008080",
      chrome: "#c0c0c0",
      surface: "#c0c0c0",
      raised: "#dfdfdf",
      code: "#ffffff",
      popover: "#c0c0c0",
      border: "#808080",
      input: "#ffffff",
      text: "#000000",
      muted: "#333333",
      dim: "#555555",
      accent: "#000080",
      accent_foreground: "#ffffff",
      done: "#008000",
      working: "#806000",
      blocked: "#cc0000",
      blue: "#0000aa",
    },
  },
  {
    id: "office-cream",
    title: "Office Cream",
    author: "DustyPolk · pralite",
    kind: "community",
    source: "builtin",
    description: "Palet krem hangat ala dinding kantor pixel, kayu oak muda, dan tinta ungu-kopi yang teduh.",
    tags: ["light", "warm", "pastel", "office"],
    updated: "2026-12-08",
    background: "#fdf8ee",
    foreground: "#3b2f3d",
    selection: "#eddcc4",
    cursor: "#2f9a50",
    ansi: [
      "#3b2f3d", "#c94545", "#2f9a50", "#b87414", "#3d78c8", "#8b64b8", "#2b8a88", "#6d5c69",
      "#8b7982", "#e05252", "#4fb477", "#d9922b", "#5b98e8", "#a882d6", "#3da8a4", "#241b26",
    ],
    colors: {
      canvas: "#efe2cd",
      chrome: "#f5ead7",
      surface: "#fbf3e4",
      raised: "#f3e6cf",
      code: "#f7efe0",
      border: "#dcc6aa",
      input: "#c3a682",
      muted: "#7a6872",
      dim: "#9b8a90",
      accent: "#3d8e5c",
      accent_foreground: "#fffaf2",
      done: "#2f9a50",
      working: "#d9822b",
      blocked: "#d94f4f",
      blue: "#3d8be0",
    },
  },
  {
    id: "pixel-hq",
    title: "Pixel HQ Night",
    author: "bnhan2710 · pralite",
    kind: "community",
    source: "builtin",
    description: "Palet Catppuccin gelap bergaya kantor malam engineering dari Pixel HQ dengan aksen biru safir, merah muda pastel, dan dinding slate.",
    tags: ["dark", "pixel-hq", "catppuccin", "night", "office"],
    updated: "2026-12-09",
    background: "#1e1e2e",
    foreground: "#cdd6f4",
    selection: "#585b70",
    cursor: "#89b4fa",
    ansi: [
      "#45475a", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#bac2de",
      "#585b70", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#a6adc8",
    ],
    colors: {
      canvas: "#11111b",
      chrome: "#181825",
      surface: "#1e1e2e",
      raised: "#252639",
      code: "#141524",
      border: "#313244",
      input: "#45475a",
      muted: "#a6adc8",
      dim: "#6c7086",
      accent: "#89b4fa",
      accent_foreground: "#11111b",
      done: "#a6e3a1",
      working: "#f9e2af",
      blocked: "#f38ba8",
      blue: "#89b4fa",
    },
  },
  {
    id: "slate-dark",
    title: "Slate Dark",
    author: "CodeyPacker · pralite",
    kind: "community",
    source: "builtin",
    description: "Palet abu slate netral dari CodeyPacker Islands dengan aksen biru kobalt lembut dan keterbacaan tinggi.",
    tags: ["dark", "slate", "islands", "minimal"],
    updated: "2026-12-09",
    background: "#2b2e36",
    foreground: "#e6e8ec",
    selection: "#3a3f4c",
    cursor: "#8ab4f8",
    ansi: [
      "#343842", "#ee4447", "#18b47a", "#f5a524", "#8ab4f8", "#b894f6", "#4fd1c5", "#cdd2dc",
      "#5c6272", "#ff6b6e", "#3dd69c", "#fbbf24", "#a8c7fa", "#d0b7ff", "#7de2d1", "#ffffff",
    ],
    colors: {
      canvas: "#1e2026",
      chrome: "#262930",
      surface: "#2b2e36",
      raised: "#343842",
      code: "#21242b",
      border: "#343842",
      input: "#424754",
      muted: "#a0a6b2",
      dim: "#7a8090",
      accent: "#8ab4f8",
      accent_foreground: "#141820",
      done: "#18b47a",
      working: "#f5a524",
      blocked: "#ee4447",
      blue: "#8ab4f8",
    },
  },
  {
    id: "aurora-islands",
    title: "Islands Violet",
    author: "CodeyPacker · pralite",
    kind: "community",
    source: "builtin",
    description: "Palet malam obsidian dengan aksen ungu elektrik terinspirasi pratinjau CodeyPacker Islands.",
    tags: ["dark", "purple", "violet", "islands", "glow"],
    updated: "2026-12-09",
    background: "#12131c",
    foreground: "#ebe8ff",
    selection: "#3b2c63",
    cursor: "#c084fc",
    ansi: [
      "#2d2a4a", "#f43f5e", "#34d399", "#fbbf24", "#60a5fa", "#c084fc", "#22d3ee", "#d8d4f2",
      "#4c4775", "#fb7185", "#6ee7b7", "#fde047", "#93c5fd", "#d8b4fe", "#67e8f9", "#ffffff",
    ],
    colors: {
      canvas: "#08080e",
      chrome: "#11121c",
      surface: "#151624",
      raised: "#1e2033",
      code: "#0e0f18",
      border: "#2d2a4a",
      input: "#3d3766",
      muted: "#9d9ab8",
      dim: "#6c698a",
      accent: "#a855f7",
      accent_foreground: "#ffffff",
      done: "#34d399",
      working: "#fbbf24",
      blocked: "#f43f5e",
      blue: "#818cf8",
    },
  },
  {
    id: "eva",
    title: "NERV Command / EVA",
    author: "Dylan0203 · pralite",
    kind: "community",
    source: "builtin",
    description: "Palet pusat komando akhir 90-an dari herdr-layout-eva: ungu tua & obsidian dengan sorotan oranye instrumen, hijau telemetry, dan merah peringatan.",
    tags: ["dark", "eva", "hud", "orange", "purple"],
    updated: "2026-12-09",
    background: "#0a0a0a",
    foreground: "#e8e4f0",
    selection: "#3b2560",
    cursor: "#ff6a00",
    ansi: [
      "#141019", "#e0002a", "#8fd14f", "#ffb000", "#5b8cff", "#9a6bd6", "#3fd0c9", "#d8d2e4",
      "#4a4258", "#ff3355", "#b4ef7a", "#ffd060", "#8fb0ff", "#c39cf0", "#7fe8e2", "#ffffff",
    ],
    colors: {
      canvas: "#07060b",
      chrome: "#0f0a18",
      surface: "#110c1a",
      raised: "#1b1328",
      code: "#0a080f",
      border: "#3a2a55",
      input: "#4a3670",
      muted: "#b8aed0",
      dim: "#7d7590",
      accent: "#ff6a00",
      accent_foreground: "#0a0a0a",
      done: "#8fd14f",
      working: "#8fd14f",
      blocked: "#e0002a",
      blue: "#5b8cff",
    },
  },
  {
    id: "pokedex",
    title: "Kanto MK-I / Pokédex",
    author: "anthonymq · pralite",
    kind: "community",
    source: "builtin",
    description: "Palet perangkat Kanto Pokédex dari anthonymq/pokemon-herdr: sasis merah delima (#b81933), layar hijau hutan dalam (#0c1713), lensa pemindai sian (#2cc8ff), dan kartu LCD krem retro.",
    tags: ["dark", "pokedex", "retro", "crimson", "green"],
    updated: "2026-12-09",
    background: "#0c1713",
    foreground: "#f8f2e4",
    selection: "#1e3a2f",
    cursor: "#2cc8ff",
    ansi: [
      "#173026", "#e02944", "#4ce68a", "#ffc845", "#2cc8ff", "#d6ecb6", "#9bb5a5", "#f8f2e4",
      "#29483b", "#ff5c72", "#7ef2aa", "#ffe07d", "#68dbff", "#e9f7d4", "#b8d4c4", "#ffffff",
    ],
    colors: {
      canvas: "#9c142b",
      chrome: "#11201a",
      surface: "#13221c",
      raised: "#1c3329",
      code: "#0a1410",
      border: "#2b4d3e",
      input: "#0e1a15",
      muted: "#9bb5a5",
      dim: "#658072",
      accent: "#2cc8ff",
      accent_foreground: "#0c1713",
      done: "#4ce68a",
      working: "#2cc8ff",
      blocked: "#ffc845",
      blue: "#2cc8ff",
    },
  },
  {
    // From Code Garden by jparkerweb (Apache-2.0): https://github.com/jparkerweb/herdr-layout--code-garden
    id: "code-garden",
    title: "Code Garden",
    author: "jparkerweb",
    kind: "community",
    source: "builtin",
    description: "Hutan gelap yang hangat: hijau daun, langit pixel, dan status berwarna kebun (biru tumbuh, oranye haus, pink mekar).",
    tags: ["dark", "green", "cozy", "pixel"],
    updated: "2026-12-09",
    background: "#18221d",
    foreground: "#e6ecd9",
    selection: "#3a5641",
    cursor: "#a9e07e",
    ansi: [
      "#26342c", "#ec7a6f", "#8fcf6a", "#f2cc6b", "#6eb3e6", "#e49ad6", "#6fd0b4", "#c9d4bf",
      "#4c5e52", "#f6988c", "#b5e08a", "#f7dc8f", "#93c9ef", "#f0b9e6", "#97e2cb", "#f1f5e9",
    ],
    colors: {
      accent: "#8fcf6a",
      accent_foreground: "#122016",
      canvas: "#0f1712",
      chrome: "#131d17",
      surface: "#1d2a22",
      popover: "#1d2a22",
      raised: "#26372c",
      hover: "#26372c",
      selected: "#2c4633",
      border: "#ffffff12",
      input: "#ffffff26",
      muted: "#b3c2ab",
      dim: "#7d8f7f",
      working: "#7cc4f0",
      blocked: "#f5a35c",
      done: "#f29cc8",
    },
  },
];

export const BUILTIN_LAYOUTS: LayoutSpec[] = [
  {
    id: "pralite",
    title: "Pralite Classic",
    author: "pralite",
    kind: "example",
    source: "builtin",
    description: "Tampilan bawaan Pralite: notebook monospace gelap, border tipis tajam, aksen hijau fosfor.",
    tags: ["dark", "minimal", "monospace", "default"],
    updated: "2026-12-07",
    theme: "phosphor",
    look: {
      monoFont: '"JetBrains Mono", "Cascadia Code", "Fira Code", ui-monospace, Menlo, Consolas, monospace',
      uiFont: 'ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif',
      fontSize: 13,
      radius: 0,
      gap: 0,
      surface: "flat",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
      defaultView: "hasil",
    },
    options: {
      compact: {
        kind: "switch",
        label: "Mode padat",
        description: "Kurangi padding agar lebih banyak sel muat di layar.",
        default: false,
        set: {
          on: { structure: { density: "compact" } },
          off: { structure: { density: "comfortable" } },
        },
      },
      sidebar_pos: {
        kind: "choice",
        label: "Posisi sidebar sesi",
        default: "left",
        choices: [
          { value: "left", label: "Kiri" },
          { value: "right", label: "Kanan" },
          { value: "hidden", label: "Sembunyi" },
        ],
        set: {
          left: { structure: { sidebar: "left" } },
          right: { structure: { sidebar: "right" } },
          hidden: { structure: { sidebar: "hidden" } },
        },
      },
    },
    recipe: "Tampilan default 3 kolom Pralite dengan warna fosfor hijau di atas obsidian #0e0f0f dan sudut siku 0px.",
  },
  {
    id: "herdr-sheet",
    title: "Herdr Sheet",
    author: "herdrdev",
    kind: "example",
    source: "builtin",
    description: "Lembar kerja ala Herdr default: otomatis ikut gelap/terang sistem (Graphite / Paper) dengan panel membulat lembut.",
    tags: ["auto", "dark", "light", "herdr", "rounded"],
    updated: "2026-12-07",
    theme: { light: "paper", dark: "graphite" },
    look: {
      monoFont: '"JetBrains Mono", "Geist Mono", ui-monospace, Menlo, monospace',
      uiFont: '"Geist", system-ui, -apple-system, sans-serif',
      fontSize: 13,
      radius: 11,
      gap: 8,
      surface: "sheet",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
    },
    options: {
      pane_gaps: {
        kind: "choice",
        label: "Jarak antar panel",
        description: "Spasi di antara sidebar, notebook, dan inspektur.",
        default: "8",
        choices: [
          { value: "0", label: "Rapat" },
          { value: "4", label: "4 px" },
          { value: "8", label: "8 px" },
          { value: "12", label: "12 px" },
        ],
        set: {
          "0": { look: { gap: 0, radius: 0, surface: "flat" } },
          "4": { look: { gap: 4, radius: 8, surface: "sheet" } },
          "8": { look: { gap: 8, radius: 11, surface: "sheet" } },
          "12": { look: { gap: 12, radius: 13, surface: "islands" } },
        },
      },
      sidebar_pos: {
        kind: "choice",
        label: "Sidebar",
        default: "left",
        choices: [
          { value: "left", label: "Kiri" },
          { value: "right", label: "Kanan" },
          { value: "hidden", label: "Tutup" },
        ],
        set: {
          left: { structure: { sidebar: "left" } },
          right: { structure: { sidebar: "right" } },
          hidden: { structure: { sidebar: "hidden" } },
        },
      },
    },
    recipe: "Layout sheet khas Herdr: palet Graphite (dark) & Paper (light) otomatis, sudut 11px, dan celah antar-panel yang bisa diatur.",
  },
  {
    id: "islands",
    title: "Islands",
    author: "CodeyPacker · herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Setiap panel mengambang sebagai kartu membulat 14px di atas kanvas dengan tab bar pill transparan, sudut bersih, dan pilihan palet Slate Dark atau Aurora Violet.",
    tags: ["dark", "cards", "islands", "floating", "pills"],
    updated: "2026-12-09",
    theme: { light: "paper", dark: "slate-dark" },
    look: {
      monoFont: '"JetBrains Mono", ui-monospace, monospace',
      uiFont: '"Geist", system-ui, sans-serif',
      fontSize: 13,
      radius: 14,
      gap: 12,
      surface: "islands",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
      tabPills: "pills",
      cardOpacity: "solid",
    },
    options: {
      palette_mode: {
        kind: "choice",
        label: "Suasana & kanvas",
        default: "slate",
        choices: [
          { value: "slate", label: "Slate Dark / Paper (Default)" },
          { value: "aurora", label: "Aurora Violet (Preview)" },
          { value: "ink", label: "Ink (Biru Malam)" },
        ],
        set: {
          slate: { theme: { light: "paper", dark: "slate-dark" }, look: { backdrop: "" } },
          aurora: {
            theme: "aurora-islands",
            look: {
              backdrop: "radial-gradient(115% 85% at 88% -8%, rgba(168, 85, 247, 0.24), transparent 55%), radial-gradient(85% 75% at 10% 106%, rgba(129, 140, 248, 0.16), transparent 55%), #08080e",
            },
          },
          ink: { theme: "ink", look: { backdrop: "" } },
        },
      },
      tab_bar: {
        kind: "choice",
        label: "Gaya tab atas",
        default: "pills",
        choices: [
          { value: "pills", label: "Pill terpisah" },
          { value: "joined", label: "Pill gabung (divider)" },
          { value: "default", label: "Bilah utuh" },
        ],
        set: {
          pills: { structure: { tabPills: "pills" } },
          joined: { structure: { tabPills: "joined" } },
          default: { structure: { tabPills: "default" } },
        },
      },
      card_opacity: {
        kind: "choice",
        label: "Opasitas kartu",
        default: "solid",
        choices: [
          { value: "solid", label: "Solid (100%)" },
          { value: "translucent", label: "Kaca transparan" },
        ],
        set: {
          solid: { structure: { cardOpacity: "solid" } },
          translucent: { structure: { cardOpacity: "translucent" } },
        },
      },
      island_gap: {
        kind: "choice",
        label: "Udara antar pulau",
        default: "12",
        choices: [
          { value: "8", label: "8 px" },
          { value: "12", label: "12 px" },
          { value: "16", label: "16 px" },
        ],
        set: {
          "8": { look: { gap: 8 } },
          "12": { look: { gap: 12 } },
          "16": { look: { gap: 16 } },
        },
      },
      show_status: {
        kind: "switch",
        label: "Tampilkan status bar",
        default: true,
        set: {
          on: { structure: { statusBar: true } },
          off: { structure: { statusBar: false } },
        },
      },
    },
    recipe: "Adaptasi MIT dari CodeyPacker/herdr-mods/islands: seluruh panel terpisah sebagai kartu 14px dengan header transparan ber-tab pill, pilihan palet Slate Dark/Paper atau Aurora Violet, serta mode pill gabung & kartu transparan.",
  },
  {
    id: "looseleaf",
    title: "Looseleaf",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Meja kertas krem hangat dengan lembar kerja putih gading, tipografi editorial lega, dan kontras tinta yang nyaman.",
    tags: ["light", "paper", "editorial", "warm"],
    updated: "2026-12-07",
    theme: "looseleaf",
    look: {
      monoFont: '"JetBrains Mono", ui-monospace, monospace',
      uiFont: 'Georgia, "Charter", "Iowan Old Style", serif',
      fontSize: 13.5,
      radius: 8,
      gap: 10,
      surface: "editorial",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "spacious",
    },
    options: {
      inspector_pos: {
        kind: "choice",
        label: "Posisi inspektur",
        default: "right",
        choices: [
          { value: "right", label: "Kanan" },
          { value: "bottom", label: "Bawah" },
          { value: "hidden", label: "Sembunyi" },
        ],
        set: {
          right: { structure: { inspector: "right" } },
          bottom: { structure: { inspector: "bottom" } },
          hidden: { structure: { inspector: "hidden" } },
        },
      },
    },
    recipe: "Terinspirasi Looseleaf di herdr.dev/gallery/: latar meja krem #ede7d9, lembar kertas #faf6ec, aksen hijau hutan #2d6a4f.",
  },
  {
    id: "herdr-glass",
    title: "Herdr Glass",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Kartu kaca buram transparan mengapung di atas gradien aurora malam dengan efek backdrop blur.",
    tags: ["dark", "glass", "translucent", "gradient"],
    updated: "2026-12-07",
    theme: "ink",
    colors: {
      surface: "#151c28b5",
      raised: "#1e2838cc",
      chrome: "#0e141eb8",
      code: "#0b1019b5",
      border: "#ffffff1e",
      input: "#ffffff30",
      accent: "#7ee2ff",
      done: "#7ee2a8",
    },
    look: {
      monoFont: '"JetBrains Mono", ui-monospace, monospace',
      uiFont: '"Geist", system-ui, sans-serif',
      fontSize: 13,
      radius: 14,
      gap: 10,
      surface: "glass",
      backdrop: "radial-gradient(110% 85% at 15% 10%, #1d3557 0%, #111827 52%, #070a10 100%)",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
    },
    options: {
      aurora: {
        kind: "choice",
        label: "Latar belakang kaca",
        default: "midnight",
        choices: [
          { value: "midnight", label: "Aurora Biru" },
          { value: "emerald", label: "Hutan Malam" },
          { value: "ember", label: "Senja Bara" },
        ],
        set: {
          midnight: { look: { backdrop: "radial-gradient(110% 85% at 15% 10%, #1d3557 0%, #111827 52%, #070a10 100%)" } },
          emerald: { look: { backdrop: "radial-gradient(110% 85% at 20% 10%, #14453d 0%, #0d1b18 52%, #060b0a 100%)" } },
          ember: { look: { backdrop: "radial-gradient(110% 85% at 80% 12%, #4a2511 0%, #181016 55%, #09080c 100%)" } },
        },
      },
    },
    recipe: "Kartu translucent dengan backdrop-filter blur di atas gradien radial yang dapat dipilih.",
  },
  {
    id: "win98",
    title: "Pralite 98",
    author: "herdrdev",
    kind: "example",
    source: "builtin",
    description: "Desktop klasik ala Herdr 98: meja teal #008080, panel abu #c0c0c0 berbevel 3D, title bar biru navy.",
    tags: ["light", "retro", "win98", "bevel"],
    updated: "2026-12-07",
    theme: "win98",
    look: {
      monoFont: '"PxPlus IBM VGA 8x16", "JetBrains Mono", "Courier New", monospace',
      uiFont: '"Tahoma", "MS Sans Serif", sans-serif',
      fontSize: 13,
      radius: 0,
      gap: 6,
      surface: "retro",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "compact",
    },
    options: {
      desk_color: {
        kind: "choice",
        label: "Warna meja desktop",
        default: "teal",
        choices: [
          { value: "teal", label: "Teal 98 (#008080)" },
          { value: "slate", label: "Slate 2000 (#3a6ea5)" },
        ],
        set: {
          teal: { colors: { canvas: "#008080" } },
          slate: { colors: { canvas: "#3a6ea5" } },
        },
      },
    },
    recipe: "Terinspirasi defaults/layouts/win98.json Herdr: bevel outset/inset klasik, sudut 0px, dan strip biru #000080.",
  },
  {
    id: "romulus",
    title: "Ship Console",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Konsol kapal futuristik kaset-retro: layar phosphor amber di atas sasis obsidian dengan garis presisi.",
    tags: ["dark", "retro", "sci-fi", "amber", "crt"],
    updated: "2026-12-07",
    theme: "amber-crt",
    look: {
      monoFont: '"JetBrains Mono", "Share Tech Mono", ui-monospace, monospace',
      uiFont: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 12.5,
      radius: 2,
      gap: 6,
      surface: "console",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "compact",
    },
    options: {
      amber_glow: {
        kind: "switch",
        label: "Pendar fosfor amber",
        default: true,
        set: {
          on: { look: { customCss: "body[data-layout='romulus'] .brand, body[data-layout='romulus'] .gh h1 { text-shadow: 0 0 12px color-mix(in srgb, var(--green) 45%, transparent); }" } },
          off: { look: { customCss: "" } },
        },
      },
    },
    recipe: "Terinspirasi Alien: Romulus di herdr.dev/gallery/: sasis hitam kecoklatan, garis batas amber gelap, kepadatan tinggi.",
  },
  {
    id: "catppuccin",
    title: "Catppuccin Studio",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Studio nyaman berpalet Catppuccin Mocha dengan kartu lembut dan pilihan aksen pastel.",
    tags: ["dark", "pastel", "catppuccin", "studio"],
    updated: "2026-12-07",
    theme: "catppuccin-mocha",
    look: {
      monoFont: '"JetBrains Mono", ui-monospace, monospace',
      uiFont: '"Geist", system-ui, sans-serif',
      fontSize: 13,
      radius: 12,
      gap: 8,
      surface: "islands",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
    },
    options: {
      accent_flavor: {
        kind: "choice",
        label: "Warna aksen utama",
        default: "mauve",
        choices: [
          { value: "mauve", label: "Mauve" },
          { value: "green", label: "Mint Green" },
          { value: "sapphire", label: "Sapphire" },
          { value: "peach", label: "Peach" },
        ],
        set: {
          mauve: { colors: { accent: "#cba6f7" } },
          green: { colors: { accent: "#a6e3a1" } },
          sapphire: { colors: { accent: "#74c7ec" } },
          peach: { colors: { accent: "#fab387" } },
        },
      },
    },
    recipe: "Palet Catppuccin Mocha di atas layout pulau membulat 12px dengan aksen yang bisa dipilih.",
  },
  {
    id: "kanso",
    title: "Kanso Focus",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Minimalis tenang untuk membaca dan mengarahkan agen tanpa gangguan: inspektur tersembunyi, garis lega, tanpa status bar.",
    tags: ["auto", "dark", "light", "minimal", "focus"],
    updated: "2026-12-07",
    theme: { light: "paper", dark: "moss" },
    look: {
      monoFont: '"JetBrains Mono", ui-monospace, monospace',
      uiFont: '"Geist", system-ui, sans-serif',
      fontSize: 14,
      radius: 6,
      gap: 0,
      surface: "flat",
    },
    structure: {
      sidebar: "left",
      inspector: "hidden",
      rail: true,
      statusBar: false,
      density: "spacious",
      defaultView: "hasil",
    },
    options: {
      hide_sidebar: {
        kind: "switch",
        label: "Sembunyikan sidebar sesi",
        default: false,
        set: {
          on: { structure: { sidebar: "hidden" } },
          off: { structure: { sidebar: "left" } },
        },
      },
      show_status_bar: {
        kind: "switch",
        label: "Tampilkan status bar",
        default: false,
        set: {
          on: { structure: { statusBar: true } },
          off: { structure: { statusBar: false } },
        },
      },
    },
    recipe: "Terinspirasi Kanso & Control Panel: ruang baca lapang 14px, palet Moss/Paper otomatis, inspektur disembunyikan secara default.",
  },
  {
    id: "office",
    title: "Pixel Office",
    author: "DustyPolk · pralite",
    kind: "community",
    source: "builtin",
    description: "Kantor pixel-art hidup di atas workspace: agen mengetik di meja, ngopi, tidur siang, confetti saat selesai, + intern hewan & kucing kantor.",
    tags: ["office", "pixel", "light", "dark", "fun"],
    updated: "2026-12-08",
    theme: { light: "office-cream", dark: "catppuccin-mocha" },
    look: {
      monoFont: '"JetBrains Mono", ui-monospace, monospace',
      uiFont: '"Geist", system-ui, sans-serif',
      fontSize: 13,
      radius: 10,
      gap: 8,
      surface: "sheet",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
      stage: "office",
      office: true,
      officeWeather: false,
    },
    options: {
      palette_mode: {
        kind: "choice",
        label: "Suasana ruang kerja",
        default: "auto",
        choices: [
          { value: "auto", label: "Auto (Cream / Mocha)" },
          { value: "cream", label: "Krem Hangat" },
          { value: "mocha", label: "Malam Nyaman" },
        ],
        set: {
          auto: { theme: { light: "office-cream", dark: "catppuccin-mocha" } },
          cream: { theme: "office-cream" },
          mocha: { theme: "catppuccin-mocha" },
        },
      },
      office_weather: {
        kind: "switch",
        label: "Cuaca asli di jendela",
        description: "Aktifkan untuk meminta kondisi cuaca lokal via ipapi.co & Open-Meteo (default mati).",
        default: false,
        set: {
          on: { structure: { officeWeather: true } },
          off: { structure: { officeWeather: false } },
        },
      },
    },
    recipe: "Adaptasi MIT dari DustyPolk/herdr-office: strip pixel-art office interaktif di atas ruang kerja dengan palet hangat dan animasi status agen real-time.",
  },
  {
    id: "pixel-hq",
    title: "Pixel HQ",
    author: "bnhan2710 · pralite",
    kind: "community",
    source: "builtin",
    description: "Kantor malam engineering bergaya bnhan2710/pixel-hq: skyline jendela waktu nyata, server rack berkedip, tumpukan kertas konteks, bar HP/SP, dan pet piksel prosedural.",
    tags: ["pixel-hq", "office", "pixel", "dark", "night", "agents"],
    updated: "2026-12-09",
    theme: "pixel-hq",
    look: {
      monoFont: '"JetBrains Mono", ui-monospace, monospace',
      uiFont: '"JetBrains Mono", "Inter", system-ui, sans-serif',
      fontSize: 13,
      radius: 0,
      gap: 0,
      surface: "console",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
      stage: "pixel-hq",
      office: false,
      officeWeather: false,
      pixelHqMusic: true,
    },
    options: {
      palette_mode: {
        kind: "choice",
        label: "Suasana Pixel HQ",
        default: "night",
        choices: [
          { value: "night", label: "Malam HQ (Default)" },
          { value: "mocha", label: "Catppuccin Lavender" },
          { value: "auto", label: "Auto (Cream Siang / HQ Malam)" },
        ],
        set: {
          night: { theme: "pixel-hq" },
          mocha: { theme: "catppuccin-mocha" },
          auto: { theme: { light: "office-cream", dark: "pixel-hq" } },
        },
      },
      music_corner: {
        kind: "switch",
        label: "Boombox di sudut server",
        description: "Nyalakan animasi kaset boombox & not musik melayang di sudut server rack.",
        default: true,
        set: {
          on: { structure: { pixelHqMusic: true } },
          off: { structure: { pixelHqMusic: false } },
        },
      },
    },
    recipe: "Adaptasi MIT dari bnhan2710/pixel-hq: markas malam engineering Catppuccin dengan pet piksel prosedural (crab, bot, penguin, agy, herald, sheep), skyline kota, tumpukan kertas konteks, dan bar HP/SP.",
  },
  {
    id: "eva",
    title: "EVA Command HUD",
    author: "Dylan0203 · pralite",
    kind: "community",
    source: "builtin",
    description: "Pusat komando akhir 90-an bergaya Dylan0203/herdr-layout-eva: dek atas 中央管制, gelombang Signal Field oranye/ungu, telemetri HOST, penghitung 7-segment ACTIVE/HOLD/STANDBY, bingkai peringatan hazard, dan peta kontur topografi.",
    tags: ["eva", "hud", "dark", "command", "orange", "purple"],
    updated: "2026-12-09",
    theme: "eva",
    look: {
      monoFont: '"JetBrains Mono", ui-monospace, monospace',
      uiFont: '"Shippori Mincho", "Hiragino Mincho ProN", "Noto Serif JP", Georgia, serif',
      fontSize: 13,
      radius: 0,
      gap: 0,
      surface: "console",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
      stage: "eva",
      evaMotion: true,
      evaTopo: true,
      evaHud: true,
    },
    options: {
      show_deck: {
        kind: "switch",
        label: "Command Deck 中央管制",
        description: "Tampilkan dek komando animasi di atas workspace.",
        default: true,
        set: {
          on: { structure: { stage: "eva" } },
          off: { structure: { stage: "none" } },
        },
      },
      hud_motion: {
        kind: "switch",
        label: "Animasi Signal Field & peringatan",
        description: "Matikan untuk menghentikan seluruh animasi gelombang & kedip peringatan.",
        default: true,
        set: {
          on: { structure: { evaMotion: true } },
          off: { structure: { evaMotion: false } },
        },
      },
      topo_backdrop: {
        kind: "switch",
        label: "Peta kontur topografi",
        description: "Latar kontur topografi ungu tipis di belakang panel transparan.",
        default: true,
        set: {
          on: { structure: { evaTopo: true } },
          off: { structure: { evaTopo: false } },
        },
      },
    },
    recipe: "Adaptasi dari Dylan0203/herdr-layout-eva: tata letak command-center NERV dengan palet ungu/oranye/hijau, tipografi Mincho + digit 7-segment, Signal Field interaktif, telemetri HOST, dan bingkai hazard untuk item blocked.",
  },
  {
    id: "pokedex",
    title: "Pokédex MK-I",
    author: "anthonymq · pralite",
    kind: "community",
    source: "builtin",
    description: "Perangkat Kanto MK-I Pokédex bergaya anthonymq/pokemon-herdr: bodi merah delima, lensa sian berdenyut, kartu partner LCD hijau-krem per goal & asisten, leveling XP/evolusi piksel, serta radar tangkap makhluk liar.",
    tags: ["pokedex", "retro", "pokemon", "dark", "pixel", "game"],
    updated: "2026-12-09",
    theme: "pokedex",
    look: {
      monoFont: '"JetBrains Mono", "Cascadia Code", "Fira Code", ui-monospace, Menlo, Consolas, monospace',
      uiFont: 'ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif',
      fontSize: 13,
      radius: 8,
      gap: 0,
      surface: "sheet",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
      stage: "pokedex",
      pokedexHud: true,
      pokedexHardMode: false,
    },
    options: {
      show_deck: {
        kind: "switch",
        label: "Dek Kanto MK-I & Partner",
        description: "Tampilkan dek atas bergambar lensa Pokédex & kartu partner LCD.",
        default: true,
        set: {
          on: { structure: { stage: "pokedex" } },
          off: { structure: { stage: "none" } },
        },
      },
      device_bezel: {
        kind: "switch",
        label: "Sasis merah perangkat Kanto",
        description: "Bingkai merah perangkat keras Pokédex & engsel mekanis di sidebar.",
        default: true,
        set: {
          on: { structure: { pokedexHud: true } },
          off: { structure: { pokedexHud: false } },
        },
      },
      hard_mode: {
        kind: "switch",
        label: "Hard Mode (Siaga ketahanan)",
        description: "Partner yang lama menunggu di NEEDS YOU menampilkan peringatan kritis.",
        default: false,
        set: {
          on: { structure: { pokedexHardMode: true } },
          off: { structure: { pokedexHardMode: false } },
        },
      },
    },
    recipe: "Adaptasi terinspirasi anthonymq/pokemon-herdr (Apache-2.0): sasis Kanto MK-I merah delima, kartu partner LCD krem #d6ecb6, sprite makhluk piksel prosedural berevolusi, sistem XP/level trainer, dan tangkap makhluk liar di rumput tinggi.",
  },
  {
    // Port of Code Garden by jparkerweb (Apache-2.0): https://github.com/jparkerweb/herdr-layout--code-garden
    id: "code-garden",
    title: "Code Garden",
    author: "jparkerweb",
    kind: "community",
    source: "builtin",
    description: "Kebun pixel yang nyaman untuk agenmu: tiap goal jadi tanaman pot berwajah yang bergoyang saat bekerja, layu minta disiram saat butuh kamu, dan mekar saat selesai — di bawah langit pixel siang/malam.",
    tags: ["dark", "pixel", "cozy", "garden", "animated"],
    updated: "2026-12-09",
    theme: "code-garden",
    look: {
      monoFont: '"JetBrains Mono", "Cascadia Code", ui-monospace, monospace',
      uiFont: 'ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif',
      fontSize: 13,
      radius: 8,
      gap: 0,
      surface: "flat",
      backdrop: "linear-gradient(180deg, #0f1712 0%, #142219 100%)",
    },
    structure: {
      sidebar: "left",
      inspector: "right",
      rail: true,
      statusBar: true,
      density: "comfortable",
    },
    mods: ["garden-sky", "garden-plants", "garden-bed"],
    recipe:
      "Port dari layout Herdr *Code Garden* (jparkerweb, Apache-2.0). Sprite tanaman, langit, dan 70 adegan kebun dijalankan apa adanya lewat pengganti DOM untuk API builder Herdr (dashboard/garden/). " +
      "Mood tanaman mengikuti status goal: berjalan → tumbuh, waiting/needs_review/failed/budget habis → haus, selesai → mekar (10 menit) lalu istirahat, diam lama → tidur. " +
      "Tanaman tumbuh dari Benih sampai Dewasa mengikuti progres bead. Klik pot untuk memilih satu dari 16 tanaman.",
  },
];

export const BUILTIN_MODS: ModSpec[] = [
  {
    id: "token-meter",
    title: "Token & Budget Meter",
    author: "pralite",
    kind: "example",
    source: "builtin",
    description: "Menampilkan indikator pemakaian token goal aktif (%) langsung di bilah atas.",
    slot: "header",
    tags: ["telemetry", "budget", "header"],
    updated: "2026-12-07",
    widget: "token-meter",
    recipe: "Menghitung used_tokens / budget_tokens goal terpilih dan menampilkannya sebagai bar mini di header.",
  },
  {
    id: "session-timers",
    title: "Live Run Timers",
    author: "herdr-guide",
    kind: "example",
    source: "builtin",
    description: "Timer durasi berjalan real-time (mm:ss) pada setiap sesi yang sedang aktif.",
    slot: "sidebar",
    tags: ["timer", "sessions", "productivity"],
    updated: "2026-12-07",
    widget: "session-timers",
    recipe: "Terinspirasi panduan Herdr 'A timer on every tab': menampilkan waktu berjalan dari run aktif di daftar sesi.",
  },
  {
    id: "attention-spotlight",
    title: "Attention Spotlight",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Lencana khusus di header untuk goal yang butuh keputusan (waiting, needs_review, failed) — klik untuk lompat langsung.",
    slot: "header",
    tags: ["inbox", "attention", "workflow"],
    updated: "2026-12-07",
    widget: "attention-spotlight",
    recipe: "Menghitung goal berstatus waiting/needs_review/failed/budget_exhausted dan menyediakan tombol lompat cepat.",
  },
  {
    id: "crt-scanlines",
    title: "Phosphor CRT Scanlines",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Lapisan tekstur scanline CRT tipis di seluruh jendela tanpa mengganggu klik.",
    slot: "style",
    tags: ["retro", "crt", "fx"],
    updated: "2026-12-07",
    css: `body::after {
  content: "";
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 90;
  background: repeating-linear-gradient(
    to bottom,
    rgba(255, 255, 255, 0) 0px,
    rgba(255, 255, 255, 0) 2px,
    rgba(0, 0, 0, 0.14) 3px
  );
  opacity: 0.45;
}`,
    recipe: "Overlay CSS pointer-events:none untuk sensasi monitor CRT pada tema gelap mana pun.",
  },
  {
    id: "command-strip",
    title: "Quick Command Strip",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Deretan tombol pintasan cepat yang bisa diklik di bilah status untuk aksi notebook & galeri.",
    slot: "footer",
    tags: ["shortcuts", "footer", "accessibility"],
    updated: "2026-12-07",
    widget: "command-strip",
    recipe: "Menambahkan tombol interaktif untuk Sesi Baru (n), Hasil (h), Proses (p), Panel (\\), dan Galeri (g).",
  },
  {
    id: "zen-typewriter",
    title: "Zen Reading Focus",
    author: "herdr-gallery",
    kind: "community",
    source: "builtin",
    description: "Memusatkan kolom notebook ke lebar baca nyaman 76ch dan meredupkan sel yang sudah selesai.",
    slot: "style",
    tags: ["minimal", "focus", "reading"],
    updated: "2026-12-07",
    css: `.nb-body > * { max-width: 76ch; margin-left: auto; margin-right: auto; }
.instr .row { max-width: 76ch; margin-left: auto; margin-right: auto; }
.cell.closed:not(.expanded) { opacity: 0.68; transition: opacity .15s ease; }
.cell.closed:hover { opacity: 1; }`,
    recipe: "Mempersempit lebar baca menjadi 76ch rata tengah dan meredupkan sel berstatus closed.",
  },
  {
    id: "office",
    title: "Pixel Office Strip",
    author: "DustyPolk · pralite",
    kind: "community",
    source: "builtin",
    description: "Tambahkan kantor pixel-art animasi ke layout mana saja: tiap agen & asisten punya meja, intern hewan untuk bead aktif, dan kucing kantor.",
    slot: "stage",
    tags: ["office", "pixel", "agents", "widget"],
    updated: "2026-12-08",
    widget: "office",
    recipe: "Memasang strip #officeStage (ctrl+shift+i untuk buka/tutup) di atas workspace menggunakan sprite pixel MIT dari DustyPolk/herdr-office.",
  },
  {
    id: "pixel-hq",
    title: "Pixel HQ Company",
    author: "bnhan2710 · pralite",
    kind: "community",
    source: "builtin",
    description: "Tambahkan markas malam engineering bnhan2710/pixel-hq ke layout mana saja: pet piksel di meja, tumpukan kertas konteks, bar HP/SP, skyline waktu nyata, dan server rack berkedip.",
    slot: "stage",
    tags: ["pixel-hq", "office", "pixel", "agents", "widget"],
    updated: "2026-12-09",
    widget: "pixel-hq",
    recipe: "Memasang panggung Pixel HQ (#officeStage, ctrl+shift+i untuk buka/tutup) dengan renderer piksel prosedural MIT dari bnhan2710/pixel-hq.",
  },
  {
    id: "islands-pills",
    title: "Islands Pill Chrome",
    author: "CodeyPacker · pralite",
    kind: "community",
    source: "builtin",
    description: "Terapkan bilah atas transparan dengan tab berbentuk pill beraksen serta kartu kaki sidebar ala CodeyPacker/herdr-mods/islands di atas layout mana saja.",
    slot: "style",
    tags: ["islands", "pills", "chrome", "tabs"],
    updated: "2026-12-09",
    recipe: "Mengubah bilah atas menjadi kanvas transparan dengan tab pill & lencana brand mengambang ala CodeyPacker/herdr-mods/islands.",
  },
  {
    id: "eva-deck",
    title: "EVA Command Deck 中央管制",
    author: "Dylan0203 · pralite",
    kind: "community",
    source: "builtin",
    description: "Pasang dek komando EVA (中央管制, Signal Field oranye/ungu, telemetri HOST, triad 7-segment ACTIVE/HOLD/STANDBY) di atas layout mana saja.",
    slot: "stage",
    tags: ["eva", "hud", "command", "widget", "telemetry"],
    updated: "2026-12-09",
    widget: "eva",
    recipe: "Memasang panggung Command Deck EVA (#officeStage, ctrl+shift+i untuk buka/tutup) ala Dylan0203/herdr-layout-eva.",
  },
  {
    id: "eva-hud",
    title: "EVA NERV Frame & Hazard Strip",
    author: "Dylan0203 · pralite",
    kind: "community",
    source: "builtin",
    description: "Terapkan estetika panel EVA (banner oranye miring, sorotan ungu + garis oranye sidebar, bingkai hazard 警告, lencana kanji 稼働/完了/待機) ke layout mana saja.",
    slot: "style",
    tags: ["eva", "hud", "hazard", "kanji"],
    updated: "2026-12-09",
    recipe: "Mengaktifkan gaya HUD EVA pada panel & status bar tanpa mengganti layout aktif.",
  },
  {
    id: "pokedex-deck",
    title: "Pokédex MK-I Deck & Radar",
    author: "anthonymq · pralite",
    kind: "community",
    source: "builtin",
    description: "Pasang dek Kanto MK-I Pokédex di atas layout mana saja: lensa sian berdenyut, kartu partner LCD per agen, Trainer Card, dan mini-game tangkap di rumput tinggi.",
    slot: "stage",
    tags: ["pokedex", "retro", "pixel", "game", "widget"],
    updated: "2026-12-09",
    widget: "pokedex",
    recipe: "Memasang panggung Pokédex MK-I (#officeStage, ctrl+shift+i untuk buka/tutup) ala anthonymq/pokemon-herdr.",
  },
  {
    id: "pokedex-bezel",
    title: "Pokédex Kanto Red Casing",
    author: "anthonymq · pralite",
    kind: "community",
    source: "builtin",
    description: "Pasang bingkai sasis merah delima & tombol mekanis abu-abu arang ala perangkat Kanto MK-I di atas layout mana saja.",
    slot: "style",
    tags: ["pokedex", "crimson", "retro", "chassis"],
    updated: "2026-12-09",
    recipe: "Menerapkan bingkai perangkat keras Kanto MK-I (#b81933) & tombol mekanis tanpa mengganti layout.",
  },
  {
    id: "garden-sky",
    title: "Garden Sky",
    author: "jparkerweb",
    kind: "community",
    source: "builtin",
    description: "Langit pixel di atas sidebar yang mengikuti jam (fajar, siang, senja, malam berbintang) dengan 70 adegan kebun kecil, plus rumput di bawah sidebar.",
    slot: "sidebar",
    tags: ["pixel", "animated", "garden"],
    updated: "2026-12-09",
    widget: "garden-sky",
    recipe: "Dari Code Garden (garden-chrome, Apache-2.0). Satu adegan diputar acak tiap 2–4 menit; klik strip adegan untuk memutar sekarang.",
  },
  {
    id: "garden-plants",
    title: "Garden Plants",
    author: "jparkerweb",
    kind: "community",
    source: "builtin",
    description: "Daftar sesi jadi kebun: satu tanaman pot per goal, dikelompokkan Butuh kamu · Tumbuh · Mekar · Istirahat. Klik pot untuk ganti tanaman.",
    slot: "sidebar",
    tags: ["pixel", "animated", "garden", "sessions"],
    updated: "2026-12-09",
    widget: "garden-plants",
    recipe: "Dari Code Garden (garden-agents, Apache-2.0). Pilihan tanaman disimpan per browser (localStorage).",
  },
  {
    id: "garden-bed",
    title: "Garden Bed",
    author: "jparkerweb",
    kind: "community",
    source: "builtin",
    description: "Bedeng kebun di status bar: satu tunas kecil per goal sesuai warna statusnya, plus hitungan tanaman.",
    slot: "footer",
    tags: ["pixel", "garden", "footer"],
    updated: "2026-12-09",
    widget: "garden-bed",
    recipe: "Dari Code Garden (garden-status, Apache-2.0).",
  },
];
