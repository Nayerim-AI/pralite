/**
 * Theme, Layout & Mod Gallery Engine (inspired by herdr.dev/gallery & herdr-app).
 *
 * Cascade precedence:
 *   1. Built-in baseline defaults
 *   2. Active Layout (its theme, colors, look, structure, and declared option patches)
 *   3. User LookSettings overrides (theme picker, appearance, colors, fonts, spacing, structure)
 *   4. Enabled Mods (CSS + widget slots)
 *
 * Invalid custom files never crash the dashboard: errors are recorded in
 * `catalog.errors` and resolution falls back safely.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  BUILTIN_LAYOUTS,
  BUILTIN_MODS,
  BUILTIN_THEMES,
  type AppearanceMode,
  type DensityMode,
  type InspectorSide,
  type ItemKind,
  type ItemSource,
  type LayoutLookSpec,
  type LayoutOptionDef,
  type LayoutPatch,
  type LayoutSpec,
  type LayoutStructureSpec,
  type ModSpec,
  type SidebarSide,
  type SurfaceStyle,
  type ThemeSpec,
} from "./themes-presets.ts";

export * from "./themes-presets.ts";

export interface LookSettings {
  layout?: string;
  theme?: string | { light: string; dark: string };
  appearance?: AppearanceMode;
  colors?: Record<string, string>;
  monoFont?: string;
  uiFont?: string;
  fontSize?: number;
  radius?: number;
  gap?: number;
  structure?: Partial<LayoutStructureSpec>;
  layoutOptions?: Record<string, Record<string, string | boolean>>;
  enabledMods?: string[];
}

export interface GalleryLoadError {
  kind: "theme" | "layout" | "mod";
  source: ItemSource;
  id: string;
  file: string;
  error: string;
}

export interface GalleryCatalog {
  themes: ThemeSpec[];
  layouts: LayoutSpec[];
  mods: ModSpec[];
  errors: GalleryLoadError[];
}

export interface LookDirs {
  dataDir: string;
  globalDir?: string;
}

export interface ResolvedVariant {
  appearance: "light" | "dark";
  themeId: string;
  themeTitle: string;
  isLight: boolean;
  vars: Record<string, string>;
  swatches: string[];
}

export interface ResolvedLook {
  layoutId: string;
  layoutTitle: string;
  appearance: AppearanceMode;
  themeOverride: string | { light: string; dark: string } | null;
  surface: SurfaceStyle;
  backdrop: string;
  customCss: string;
  monoFont: string;
  uiFont: string;
  fontSize: number;
  radius: number;
  gap: number;
  structure: Required<LayoutStructureSpec>;
  appliedOptions: Record<string, string | boolean>;
  enabledMods: ModSpec[];
  modCss: string;
  variants: {
    light: ResolvedVariant;
    dark: ResolvedVariant;
  };
  warnings: string[];
  errors: GalleryLoadError[];
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/i;
const HEX_RE = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const HEX6_RE = /^#[0-9a-f]{6}$/i;
const DEFAULT_MONO = '"JetBrains Mono", "Cascadia Code", "Fira Code", ui-monospace, Menlo, Consolas, monospace';
const DEFAULT_UI = 'ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif';

export const defaultGlobalLookDir = () => join(homedir(), ".pralite");

export function isValidSlug(id: string): boolean {
  return SLUG_RE.test(id) && id !== "__proto__" && id !== "constructor" && id !== "prototype";
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function parseHexColor(value: string): { r: number; g: number; b: number; a?: number } | null {
  const s = value.trim();
  if (!HEX_RE.test(s)) return null;
  const n = parseInt(s.slice(1, 7), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  if (s.length === 9) return { r, g, b, a: parseInt(s.slice(7, 9), 16) / 255 };
  return { r, g, b };
}

function toHex6(r: number, g: number, b: number): string {
  const ch = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

export function isLightColor(hex: string): boolean {
  const c = parseHexColor(hex);
  if (!c) return false;
  return 0.2126 * (c.r / 255) + 0.7152 * (c.g / 255) + 0.0722 * (c.b / 255) > 0.5;
}

export function mixHex(hexA: string, hexB: string, t: number): string {
  const a = parseHexColor(hexA);
  const b = parseHexColor(hexB);
  if (!a || !b) return hexA;
  const ratio = clamp(t, 0, 1);
  return toHex6(
    a.r * (1 - ratio) + b.r * ratio,
    a.g * (1 - ratio) + b.g * ratio,
    a.b * (1 - ratio) + b.b * ratio,
  );
}

export function withAlpha(hex: string, alpha: number): string {
  const c = parseHexColor(hex);
  if (!c) return hex;
  const a = clamp(Math.round(clamp(alpha, 0, 1) * 255), 0, 255).toString(16).padStart(2, "0");
  return `${toHex6(c.r, c.g, c.b)}${a}`;
}

export function contrastText(bgHex: string): string {
  return isLightColor(bgHex) ? "#111214" : "#f5f7f6";
}

/** Reject dangerous CSS constructs in custom theme/mod CSS while allowing normal styling. */
export function sanitizeCustomCss(css: string): string {
  return css
    .replace(/<\/?style[^>]*>/gi, "")
    .replace(/@import\b[^;]*;?/gi, "")
    .replace(/expression\s*\(/gi, "/* blocked */(")
    .replace(/url\s*\(\s*['"]?\s*(?:javascript|data:text\/html)/gi, "url(/* blocked */")
    .trim();
}

function sanitizeFontList(font: string | undefined, fallback: string): string {
  if (!font || typeof font !== "string") return fallback;
  const cleaned = font.replace(/[;{}<>]/g, "").trim();
  return cleaned || fallback;
}

function sanitizeBackdrop(backdrop: string | undefined): string {
  if (!backdrop || typeof backdrop !== "string") return "";
  const cleaned = backdrop.replace(/[;{}<>]/g, "").trim();
  if (/javascript:|expression\s*\(/i.test(cleaned)) return "";
  return cleaned;
}

/** Canonicalize color override aliases (supports both Herdr keys and Pralite CSS keys). */
function normalizeColorOverrides(raw: Record<string, string> | undefined): Record<string, string> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string" && parseHexColor(v)) out[k] = v.trim().toLowerCase();
  }
  return out;
}

/**
 * Derive all CSS custom properties for a theme + optional color overrides.
 * Follows Herdr's luminance-aware derivation (`src/settings.rs`) so any
 * valid palette yields balanced chrome, canvas, surface, borders, and statuses.
 */
export function resolvePaletteTokens(
  theme: ThemeSpec,
  extraColors?: Record<string, string>,
): ResolvedVariant {
  const colors = { ...normalizeColorOverrides(theme.colors), ...normalizeColorOverrides(extraColors) };
  const bg = colors.background ?? colors.bg ?? theme.background;
  const bgOpaque = bg.slice(0, 7);
  const light = isLightColor(bgOpaque);

  const fg = colors.foreground ?? colors.text ?? (theme.id === "phosphor" ? theme.foreground : light ? "#1b1b1e" : "#eeeeef");
  const termFg = colors.terminal_foreground ?? theme.foreground;
  const surface = colors.surface ?? colors.s1 ?? (light ? mixHex(bgOpaque, "#000000", 0.03) : mixHex(bgOpaque, "#ffffff", 0.035));
  const raised = colors.raised ?? colors.s2 ?? (light ? mixHex(bgOpaque, "#000000", 0.06) : mixHex(bgOpaque, "#ffffff", 0.065));
  const code = colors.code ?? (light ? mixHex(bgOpaque, "#000000", 0.025) : mixHex(bgOpaque, "#000000", 0.14));
  const canvas = colors.canvas ?? (light ? mixHex(bgOpaque, "#e8e8e2", 0.35) : mixHex(bgOpaque, "#000000", 0.24));
  const chrome = colors.chrome ?? (light ? mixHex(bgOpaque, "#e8e8e2", 0.55) : mixHex(bgOpaque, "#000000", 0.32));
  const popover = colors.popover ?? (light ? bgOpaque : mixHex(bgOpaque, "#ffffff", 0.06));
  const hover = colors.hover ?? (light ? "#0000000c" : "#ffffff0e");
  const selected = colors.selected ?? (light ? "#00000014" : "#ffffff17");

  const border = colors.border ?? colors.line ?? (light ? mixHex(bgOpaque, "#000000", 0.12) : mixHex(bgOpaque, "#ffffff", 0.1));
  const borderStrong = colors.input ?? colors["line-2"] ?? colors.line2 ?? (light ? mixHex(bgOpaque, "#000000", 0.22) : mixHex(bgOpaque, "#ffffff", 0.18));
  const muted = colors.muted ?? mixHex(bgOpaque, fg, light ? 0.62 : 0.58);
  const dim = colors.dim ?? mixHex(bgOpaque, fg, light ? 0.45 : 0.42);
  const text2 = colors.text2 ?? colors["text-2"] ?? mixHex(bgOpaque, fg, 0.88);

  const green = colors.done ?? colors.green ?? theme.ansi[2] ?? "#7ee2a8";
  const accent = colors.accent ?? colors.green ?? theme.ansi[4] ?? green;
  const amber = colors.working ?? colors.amber ?? theme.ansi[3] ?? "#e8b35a";
  const red = colors.blocked ?? colors.red ?? theme.ansi[1] ?? "#f07a7a";
  const blue = colors.blue ?? theme.ansi[4] ?? "#7ab8f0";

  const accentFg = colors.accent_foreground ?? contrastText(accent);
  const warnFg = contrastText(amber);

  const amberBg = colors["amber-bg"] ?? mixHex(bgOpaque, amber, light ? 0.12 : 0.1);
  const amberLine = colors["amber-line"] ?? mixHex(bgOpaque, amber, light ? 0.42 : 0.32);
  const redBg = colors["red-bg"] ?? mixHex(bgOpaque, red, light ? 0.11 : 0.11);
  const redLine = colors["red-line"] ?? mixHex(bgOpaque, red, light ? 0.4 : 0.32);
  const okBg = colors["ok-bg"] ?? mixHex(bgOpaque, green, light ? 0.11 : 0.09);
  const okLine = colors["ok-line"] ?? mixHex(bgOpaque, green, light ? 0.38 : 0.28);

  const vars: Record<string, string> = {
    "--bg": bg,
    "--s1": surface,
    "--s2": raised,
    "--code": code,
    "--canvas": canvas,
    "--chrome": chrome,
    "--surface": surface,
    "--popover": popover,
    "--raised": raised,
    "--hover": hover,
    "--selected": selected,
    "--line": border,
    "--line-2": borderStrong,
    "--border": border,
    "--input": borderStrong,
    "--text": fg,
    "--text-2": text2,
    "--term-fg": termFg,
    "--muted": muted,
    "--dim": dim,
    "--green": green,
    "--accent": accent,
    "--accent-fg": accentFg,
    "--btn-fg": accentFg,
    "--warn-fg": warnFg,
    "--amber": amber,
    "--amber-bg": amberBg,
    "--amber-line": amberLine,
    "--red": red,
    "--red-bg": redBg,
    "--red-line": redLine,
    "--ok-bg": okBg,
    "--ok-line": okLine,
    "--blue": blue,
    "--selection": colors.selection ?? theme.selection,
    "--cursor": colors.cursor ?? theme.cursor ?? fg,
    "--backdrop-dim": light ? "rgba(18, 20, 24, 0.34)" : "rgba(0, 0, 0, 0.62)",
  };

  return {
    appearance: light ? "light" : "dark",
    themeId: theme.id,
    themeTitle: theme.title,
    isLight: light,
    vars,
    swatches: [bgOpaque, surface.slice(0, 7), accent.slice(0, 7), amber.slice(0, 7), red.slice(0, 7), blue.slice(0, 7)],
  };
}

// ---------- Validation ----------

type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

function validateColorMap(obj: unknown, label: string): ValidationResult<Record<string, string>> {
  if (obj === undefined) return { ok: true, value: {} };
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, error: `${label} harus berupa object` };
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v !== "string" || !parseHexColor(v)) {
      return { ok: false, error: `${label}.${k} (${String(v)}) bukan warna hex #rrggbb atau #rrggbbaa` };
    }
    out[k] = v.trim().toLowerCase();
  }
  return { ok: true, value: out };
}

export function validateThemeSpec(
  raw: unknown,
  fallbackId: string,
  source: ItemSource,
): ValidationResult<ThemeSpec> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "tema harus berupa objek JSON" };
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : fallbackId;
  if (!isValidSlug(id)) return { ok: false, error: `id tema tidak valid: ${id}` };
  for (const key of ["background", "foreground", "selection"] as const) {
    const val = r[key];
    if (typeof val !== "string" || !HEX6_RE.test(val.trim())) {
      return { ok: false, error: `${key} wajib format #rrggbb` };
    }
  }
  if (r.cursor !== undefined && (typeof r.cursor !== "string" || !HEX6_RE.test(r.cursor.trim()))) {
    return { ok: false, error: "cursor harus format #rrggbb" };
  }
  if (!Array.isArray(r.ansi) || r.ansi.length < 8 || r.ansi.length > 16) {
    return { ok: false, error: "ansi harus array berisi 8–16 warna hex #rrggbb" };
  }
  const ansi: string[] = [];
  for (let i = 0; i < r.ansi.length; i++) {
    const v = r.ansi[i];
    if (typeof v !== "string" || !HEX6_RE.test(v.trim())) {
      return { ok: false, error: `ansi[${i}] bukan #rrggbb` };
    }
    ansi.push(v.trim().toLowerCase());
  }
  while (ansi.length < 16) ansi.push(ansi[ansi.length - 8]!);

  const colorsRes = validateColorMap(r.colors, "colors");
  if (!colorsRes.ok) return colorsRes;

  return {
    ok: true,
    value: {
      id,
      title: typeof r.title === "string" && r.title.trim() ? r.title.trim() : id,
      author: typeof r.author === "string" && r.author.trim() ? r.author.trim() : "custom",
      kind: r.kind === "example" || r.kind === "community" ? r.kind : "custom",
      source,
      description: typeof r.description === "string" ? r.description.trim() : "",
      tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === "string") : [],
      updated: typeof r.updated === "string" ? r.updated : new Date().toISOString().slice(0, 10),
      background: (r.background as string).trim().toLowerCase(),
      foreground: (r.foreground as string).trim().toLowerCase(),
      selection: (r.selection as string).trim().toLowerCase(),
      cursor: typeof r.cursor === "string" ? r.cursor.trim().toLowerCase() : undefined,
      ansi,
      colors: Object.keys(colorsRes.value).length ? colorsRes.value : undefined,
    },
  };
}

const SURFACES = new Set<SurfaceStyle>(["flat", "sheet", "islands", "glass", "retro", "editorial", "console"]);
const SIDEBARS = new Set<SidebarSide>(["left", "right", "hidden"]);
const INSPECTORS = new Set<InspectorSide>(["right", "bottom", "hidden"]);
const DENSITIES = new Set<DensityMode>(["compact", "comfortable", "spacious"]);

function validateLayoutPatch(raw: unknown, label: string): ValidationResult<LayoutPatch> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: `${label} harus berupa object` };
  }
  const r = raw as Record<string, unknown>;
  const patch: LayoutPatch = {};
  if (r.theme !== undefined) {
    if (typeof r.theme === "string" && isValidSlug(r.theme)) patch.theme = r.theme;
    else if (r.theme && typeof r.theme === "object" && !Array.isArray(r.theme)) {
      const p = r.theme as Record<string, unknown>;
      if (typeof p.light === "string" && isValidSlug(p.light) && typeof p.dark === "string" && isValidSlug(p.dark)) {
        patch.theme = { light: p.light, dark: p.dark };
      } else {
        return { ok: false, error: `${label}.theme pasangan light/dark tidak valid` };
      }
    } else {
      return { ok: false, error: `${label}.theme tidak valid` };
    }
  }
  if (r.colors !== undefined) {
    const c = validateColorMap(r.colors, `${label}.colors`);
    if (!c.ok) return c;
    patch.colors = c.value;
  }
  if (r.look && typeof r.look === "object" && !Array.isArray(r.look)) {
    const l = r.look as Record<string, unknown>;
    patch.look = {};
    if (typeof l.monoFont === "string") patch.look.monoFont = l.monoFont;
    if (typeof l.uiFont === "string") patch.look.uiFont = l.uiFont;
    if (typeof l.fontSize === "number" && Number.isFinite(l.fontSize)) patch.look.fontSize = clamp(l.fontSize, 11, 18);
    if (typeof l.radius === "number" && Number.isFinite(l.radius)) patch.look.radius = clamp(l.radius, 0, 20);
    if (typeof l.gap === "number" && Number.isFinite(l.gap)) patch.look.gap = clamp(l.gap, 0, 20);
    if (typeof l.surface === "string" && SURFACES.has(l.surface as SurfaceStyle)) patch.look.surface = l.surface as SurfaceStyle;
    if (typeof l.backdrop === "string") patch.look.backdrop = l.backdrop;
    if (typeof l.customCss === "string") patch.look.customCss = sanitizeCustomCss(l.customCss);
  }
  if (r.structure && typeof r.structure === "object" && !Array.isArray(r.structure)) {
    const s = r.structure as Record<string, unknown>;
    patch.structure = {};
    if (typeof s.sidebar === "string" && SIDEBARS.has(s.sidebar as SidebarSide)) patch.structure.sidebar = s.sidebar as SidebarSide;
    if (typeof s.inspector === "string" && INSPECTORS.has(s.inspector as InspectorSide)) patch.structure.inspector = s.inspector as InspectorSide;
    if (typeof s.rail === "boolean") patch.structure.rail = s.rail;
    if (typeof s.statusBar === "boolean") patch.structure.statusBar = s.statusBar;
    if (typeof s.density === "string" && DENSITIES.has(s.density as DensityMode)) patch.structure.density = s.density as DensityMode;
    if (s.defaultView === "hasil" || s.defaultView === "proses") patch.structure.defaultView = s.defaultView;
    if (typeof s.office === "boolean") patch.structure.office = s.office;
    if (typeof s.officeWeather === "boolean") patch.structure.officeWeather = s.officeWeather;
    if (s.stage === "none" || s.stage === "office" || s.stage === "pixel-hq" || s.stage === "eva" || s.stage === "pokedex") patch.structure.stage = s.stage;
    if (typeof s.pixelHqMusic === "boolean") patch.structure.pixelHqMusic = s.pixelHqMusic;
    if (typeof s.evaMotion === "boolean") patch.structure.evaMotion = s.evaMotion;
    if (typeof s.evaTopo === "boolean") patch.structure.evaTopo = s.evaTopo;
    if (typeof s.evaHud === "boolean") patch.structure.evaHud = s.evaHud;
    if (typeof s.pokedexHud === "boolean") patch.structure.pokedexHud = s.pokedexHud;
    if (typeof s.pokedexHardMode === "boolean") patch.structure.pokedexHardMode = s.pokedexHardMode;
    if (s.tabPills === "default" || s.tabPills === "pills" || s.tabPills === "joined") patch.structure.tabPills = s.tabPills;
    if (s.cardOpacity === "solid" || s.cardOpacity === "translucent") patch.structure.cardOpacity = s.cardOpacity;
  }
  return { ok: true, value: patch };
}

export function validateLayoutSpec(
  raw: unknown,
  fallbackId: string,
  source: ItemSource,
): ValidationResult<LayoutSpec> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "layout harus berupa objek JSON" };
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : fallbackId;
  if (!isValidSlug(id)) return { ok: false, error: `id layout tidak valid: ${id}` };

  const basePatch = validateLayoutPatch(r, "layout");
  if (!basePatch.ok) return basePatch;

  let options: Record<string, LayoutOptionDef> | undefined;
  if (r.options !== undefined) {
    if (!r.options || typeof r.options !== "object" || Array.isArray(r.options)) {
      return { ok: false, error: "options harus berupa object" };
    }
    options = {};
    for (const [key, def] of Object.entries(r.options)) {
      if (!/^[a-z_][a-z0-9_]*$/.test(key) || key === "__proto__") {
        return { ok: false, error: `nama opsi tidak valid: ${key}` };
      }
      if (!def || typeof def !== "object" || Array.isArray(def)) {
        return { ok: false, error: `opsi ${key} harus berupa object` };
      }
      const d = def as Record<string, unknown>;
      if (typeof d.label !== "string" || !d.label.trim()) {
        return { ok: false, error: `opsi ${key} wajib punya label` };
      }
      if (d.kind === "switch") {
        if (typeof d.default !== "boolean") return { ok: false, error: `opsi switch ${key} default harus boolean` };
        const setOut: { on?: LayoutPatch; off?: LayoutPatch } = {};
        if (d.set && typeof d.set === "object") {
          const s = d.set as Record<string, unknown>;
          if (s.on !== undefined) {
            const p = validateLayoutPatch(s.on, `options.${key}.set.on`);
            if (!p.ok) return p;
            setOut.on = p.value;
          }
          if (s.off !== undefined) {
            const p = validateLayoutPatch(s.off, `options.${key}.set.off`);
            if (!p.ok) return p;
            setOut.off = p.value;
          }
        }
        options[key] = {
          kind: "switch",
          label: d.label.trim(),
          description: typeof d.description === "string" ? d.description.trim() : undefined,
          default: d.default,
          set: Object.keys(setOut).length ? setOut : undefined,
        };
      } else if (d.kind === "choice") {
        if (!Array.isArray(d.choices) || d.choices.length < 2 || d.choices.length > 6) {
          return { ok: false, error: `opsi choice ${key} wajib punya 2–6 pilihan` };
        }
        const choices: Array<{ value: string; label: string }> = [];
        const seen = new Set<string>();
        for (const ch of d.choices) {
          if (!ch || typeof ch !== "object" || typeof (ch as any).value !== "string" || typeof (ch as any).label !== "string") {
            return { ok: false, error: `pilihan pada opsi ${key} tidak valid` };
          }
          const val = (ch as any).value.trim();
          const lbl = (ch as any).label.trim();
          if (!val || !lbl || seen.has(val)) return { ok: false, error: `pilihan duplikat/kosong pada ${key}` };
          seen.add(val);
          choices.push({ value: val, label: lbl });
        }
        if (typeof d.default !== "string" || !seen.has(d.default)) {
          return { ok: false, error: `opsi choice ${key} default harus cocok salah satu pilihan` };
        }
        const setOut: Record<string, LayoutPatch> = {};
        if (d.set && typeof d.set === "object") {
          for (const [val, rawPatch] of Object.entries(d.set as Record<string, unknown>)) {
            if (!seen.has(val)) return { ok: false, error: `options.${key}.set.${val} bukan pilihan valid` };
            const p = validateLayoutPatch(rawPatch, `options.${key}.set.${val}`);
            if (!p.ok) return p;
            setOut[val] = p.value;
          }
        }
        options[key] = {
          kind: "choice",
          label: d.label.trim(),
          description: typeof d.description === "string" ? d.description.trim() : undefined,
          default: d.default,
          choices,
          set: Object.keys(setOut).length ? setOut : undefined,
        };
      } else {
        return { ok: false, error: `jenis opsi tidak dikenal pada ${key}: ${String(d.kind)}` };
      }
    }
  }

  return {
    ok: true,
    value: {
      id,
      title: typeof r.title === "string" && r.title.trim() ? r.title.trim() : id,
      author: typeof r.author === "string" && r.author.trim() ? r.author.trim() : "custom",
      kind: r.kind === "example" || r.kind === "community" ? r.kind : "custom",
      source,
      description: typeof r.description === "string" ? r.description.trim() : "",
      tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === "string") : [],
      updated: typeof r.updated === "string" ? r.updated : new Date().toISOString().slice(0, 10),
      clonedFrom:
        r.clonedFrom && typeof r.clonedFrom === "object" && typeof (r.clonedFrom as any).id === "string"
          ? { id: (r.clonedFrom as any).id, source: (r.clonedFrom as any).source }
          : undefined,
      theme: basePatch.value.theme,
      colors: basePatch.value.colors,
      look: basePatch.value.look as LayoutLookSpec | undefined,
      structure: basePatch.value.structure,
      options,
      preview: typeof r.preview === "string" ? r.preview : undefined,
      recipe: typeof r.recipe === "string" ? r.recipe : undefined,
      mods: Array.isArray(r.mods) ? r.mods.filter((m): m is string => typeof m === "string" && isValidSlug(m)) : undefined,
    },
  };
}

const SLOTS = new Set<ModSpec["slot"]>(["header", "sidebar", "footer", "style", "overlay", "stage"]);

export function validateModSpec(
  raw: unknown,
  fallbackId: string,
  source: ItemSource,
  extraCss = "",
): ValidationResult<ModSpec> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "mod.json harus berupa objek JSON" };
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : fallbackId;
  if (!isValidSlug(id)) return { ok: false, error: `id mod tidak valid: ${id}` };
  const slot = typeof r.slot === "string" && SLOTS.has(r.slot as ModSpec["slot"]) ? (r.slot as ModSpec["slot"]) : "style";
  const rawCss = [typeof r.css === "string" ? r.css : "", extraCss].filter(Boolean).join("\n");
  return {
    ok: true,
    value: {
      id,
      title: typeof r.title === "string" && r.title.trim() ? r.title.trim() : id,
      author: typeof r.author === "string" && r.author.trim() ? r.author.trim() : "custom",
      kind: r.kind === "example" || r.kind === "community" ? r.kind : "custom",
      source,
      description: typeof r.description === "string" ? r.description.trim() : "",
      slot,
      tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === "string") : [],
      updated: typeof r.updated === "string" ? r.updated : new Date().toISOString().slice(0, 10),
      clonedFrom:
        r.clonedFrom && typeof r.clonedFrom === "object" && typeof (r.clonedFrom as any).id === "string"
          ? { id: (r.clonedFrom as any).id, source: (r.clonedFrom as any).source }
          : undefined,
      widget: typeof r.widget === "string" && isValidSlug(r.widget) ? r.widget : undefined,
      css: rawCss ? sanitizeCustomCss(rawCss) : undefined,
      recipe: typeof r.recipe === "string" ? r.recipe : undefined,
    },
  };
}

// ---------- Disk Loading ----------

function readJsonDir<T>(
  dir: string,
  kind: "theme" | "layout",
  source: ItemSource,
  validate: (raw: unknown, id: string, source: ItemSource) => ValidationResult<T>,
  target: Map<string, T>,
  errors: GalleryLoadError[],
) {
  if (!existsSync(dir)) return;
  let entries: string[];
  try {
    entries = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch (e: any) {
    errors.push({ kind, source, id: "*", file: dir, error: e?.message ?? String(e) });
    return;
  }
  for (const file of entries) {
    const id = basename(file, ".json");
    const full = join(dir, file);
    try {
      const parsed = JSON.parse(readFileSync(full, "utf8"));
      const res = validate(parsed, id, source);
      if (res.ok) target.set((res.value as any).id, res.value);
      else errors.push({ kind, source, id, file: full, error: res.error });
    } catch (e: any) {
      errors.push({ kind, source, id, file: full, error: e?.message ?? String(e) });
    }
  }
}

function readModsDir(
  dir: string,
  source: ItemSource,
  target: Map<string, ModSpec>,
  errors: GalleryLoadError[],
) {
  if (!existsSync(dir)) return;
  let entries: string[];
  try {
    entries = readdirSync(dir).sort();
  } catch (e: any) {
    errors.push({ kind: "mod", source, id: "*", file: dir, error: e?.message ?? String(e) });
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        const metaFile = join(full, "mod.json");
        if (!existsSync(metaFile)) continue;
        const cssFile = join(full, "style.css");
        const extraCss = existsSync(cssFile) ? readFileSync(cssFile, "utf8") : "";
        const parsed = JSON.parse(readFileSync(metaFile, "utf8"));
        const res = validateModSpec(parsed, entry, source, extraCss);
        if (res.ok) target.set(res.value.id, res.value);
        else errors.push({ kind: "mod", source, id: entry, file: metaFile, error: res.error });
      } else if (entry.endsWith(".json")) {
        const id = basename(entry, ".json");
        const parsed = JSON.parse(readFileSync(full, "utf8"));
        const res = validateModSpec(parsed, id, source);
        if (res.ok) target.set(res.value.id, res.value);
        else errors.push({ kind: "mod", source, id, file: full, error: res.error });
      }
    } catch (e: any) {
      errors.push({ kind: "mod", source, id: entry, file: full, error: e?.message ?? String(e) });
    }
  }
}

export function loadCatalog(dirs: LookDirs): GalleryCatalog {
  const themes = new Map<string, ThemeSpec>(BUILTIN_THEMES.map((t) => [t.id, t]));
  const layouts = new Map<string, LayoutSpec>(BUILTIN_LAYOUTS.map((l) => [l.id, l]));
  const mods = new Map<string, ModSpec>(BUILTIN_MODS.map((m) => [m.id, m]));
  const errors: GalleryLoadError[] = [];

  const roots: Array<{ source: ItemSource; root: string }> = [];
  if (dirs.globalDir) roots.push({ source: "global", root: dirs.globalDir });
  roots.push({ source: "workspace", root: dirs.dataDir });

  for (const { source, root } of roots) {
    readJsonDir(join(root, "themes"), "theme", source, validateThemeSpec, themes, errors);
    readJsonDir(join(root, "layouts"), "layout", source, validateLayoutSpec, layouts, errors);
    readModsDir(join(root, "mods"), source, mods, errors);
  }

  return {
    themes: [...themes.values()],
    layouts: [...layouts.values()],
    mods: [...mods.values()],
    errors,
  };
}

/** Fingerprint of look directories/files so Watcher can emit `look.changed` on external edits. */
export function lookSignature(dirs: LookDirs): string {
  const parts: string[] = [];
  const roots = [dirs.globalDir, dirs.dataDir].filter((x): x is string => Boolean(x));
  for (const root of roots) {
    for (const sub of ["themes", "layouts", "mods"]) {
      const dir = join(root, sub);
      if (!existsSync(dir)) continue;
      try {
        for (const name of readdirSync(dir).sort()) {
          const full = join(dir, name);
          const st = statSync(full);
          if (st.isDirectory()) {
            for (const f of readdirSync(full).sort()) {
              const p = join(full, f);
              parts.push(`${p}:${statSync(p).mtimeMs}`);
            }
          } else {
            parts.push(`${full}:${st.mtimeMs}`);
          }
        }
      } catch {}
    }
  }
  return parts.join("|");
}

// ---------- Cascade Resolution ----------

function applyPatch(
  state: {
    theme?: string | { light: string; dark: string };
    colors: Record<string, string>;
    look: Required<LayoutLookSpec>;
    structure: Required<LayoutStructureSpec>;
  },
  patch: LayoutPatch | undefined,
) {
  if (!patch) return;
  if (patch.theme !== undefined) state.theme = patch.theme;
  if (patch.colors) Object.assign(state.colors, normalizeColorOverrides(patch.colors));
  if (patch.look) {
    if (patch.look.monoFont !== undefined) state.look.monoFont = sanitizeFontList(patch.look.monoFont, state.look.monoFont);
    if (patch.look.uiFont !== undefined) state.look.uiFont = sanitizeFontList(patch.look.uiFont, state.look.uiFont);
    if (patch.look.fontSize !== undefined) state.look.fontSize = clamp(patch.look.fontSize, 11, 18);
    if (patch.look.radius !== undefined) state.look.radius = clamp(patch.look.radius, 0, 20);
    if (patch.look.gap !== undefined) state.look.gap = clamp(patch.look.gap, 0, 20);
    if (patch.look.surface !== undefined) state.look.surface = patch.look.surface;
    if (patch.look.backdrop !== undefined) state.look.backdrop = sanitizeBackdrop(patch.look.backdrop);
    if (patch.look.customCss !== undefined) state.look.customCss = sanitizeCustomCss(patch.look.customCss);
  }
  if (patch.structure) {
    if (patch.structure.sidebar !== undefined) state.structure.sidebar = patch.structure.sidebar;
    if (patch.structure.inspector !== undefined) state.structure.inspector = patch.structure.inspector;
    if (patch.structure.rail !== undefined) state.structure.rail = patch.structure.rail;
    if (patch.structure.statusBar !== undefined) state.structure.statusBar = patch.structure.statusBar;
    if (typeof patch.structure.density === "string") state.structure.density = patch.structure.density;
    if (patch.structure.defaultView !== undefined) state.structure.defaultView = patch.structure.defaultView;
    if (typeof patch.structure.office === "boolean") state.structure.office = patch.structure.office;
    if (typeof patch.structure.officeWeather === "boolean") state.structure.officeWeather = patch.structure.officeWeather;
    if (patch.structure.stage !== undefined) state.structure.stage = patch.structure.stage;
    if (typeof patch.structure.pixelHqMusic === "boolean") state.structure.pixelHqMusic = patch.structure.pixelHqMusic;
    if (typeof patch.structure.evaMotion === "boolean") state.structure.evaMotion = patch.structure.evaMotion;
    if (typeof patch.structure.evaTopo === "boolean") state.structure.evaTopo = patch.structure.evaTopo;
    if (typeof patch.structure.evaHud === "boolean") state.structure.evaHud = patch.structure.evaHud;
    if (typeof patch.structure.pokedexHud === "boolean") state.structure.pokedexHud = patch.structure.pokedexHud;
    if (typeof patch.structure.pokedexHardMode === "boolean") state.structure.pokedexHardMode = patch.structure.pokedexHardMode;
    if (patch.structure.tabPills !== undefined) state.structure.tabPills = patch.structure.tabPills;
    if (patch.structure.cardOpacity !== undefined) state.structure.cardOpacity = patch.structure.cardOpacity;
  }
}

function pickThemeForAppearance(
  catalog: GalleryCatalog,
  spec: string | { light: string; dark: string } | undefined,
  appearance: "light" | "dark",
  warnings: string[],
): ThemeSpec {
  const byId = new Map(catalog.themes.map((t) => [t.id, t]));
  const fallbackId = appearance === "light" ? "paper" : "phosphor";
  const wantId = typeof spec === "string" ? spec : spec?.[appearance];
  if (wantId && byId.has(wantId)) return byId.get(wantId)!;
  if (wantId) warnings.push(`Tema "${wantId}" tidak ditemukan; kembali ke "${fallbackId}".`);
  return byId.get(fallbackId) ?? catalog.themes[0]!;
}

export function resolveLook(catalog: GalleryCatalog, settings: LookSettings = {}): ResolvedLook {
  const warnings: string[] = [];
  const layoutsById = new Map(catalog.layouts.map((l) => [l.id, l]));
  const wantLayoutId = settings.layout && isValidSlug(settings.layout) ? settings.layout : "pralite";
  let layout = layoutsById.get(wantLayoutId);
  if (!layout) {
    if (settings.layout) warnings.push(`Layout "${settings.layout}" tidak ditemukan; kembali ke "pralite".`);
    layout = layoutsById.get("pralite") ?? catalog.layouts[0]!;
  }

  const state: {
    theme?: string | { light: string; dark: string };
    colors: Record<string, string>;
    look: Required<LayoutLookSpec>;
    structure: Required<LayoutStructureSpec>;
  } = {
    theme: layout.theme ?? { light: "paper", dark: "graphite" },
    colors: { ...normalizeColorOverrides(layout.colors) },
    look: {
      monoFont: sanitizeFontList(layout.look?.monoFont, DEFAULT_MONO),
      uiFont: sanitizeFontList(layout.look?.uiFont, DEFAULT_UI),
      fontSize: clamp(layout.look?.fontSize ?? 13, 11, 18),
      radius: clamp(layout.look?.radius ?? 0, 0, 20),
      gap: clamp(layout.look?.gap ?? 0, 0, 20),
      surface: layout.look?.surface ?? "flat",
      backdrop: sanitizeBackdrop(layout.look?.backdrop),
      customCss: sanitizeCustomCss(layout.look?.customCss ?? ""),
    },
    structure: {
      sidebar: layout.structure?.sidebar ?? "left",
      inspector: layout.structure?.inspector ?? "right",
      rail: layout.structure?.rail ?? true,
      statusBar: layout.structure?.statusBar ?? true,
      density: layout.structure?.density ?? "comfortable",
      defaultView: layout.structure?.defaultView ?? "hasil",
      office: layout.structure?.office ?? false,
      officeWeather: layout.structure?.officeWeather ?? false,
      stage: layout.structure?.stage ?? (layout.structure?.office ? "office" : "none"),
      pixelHqMusic: layout.structure?.pixelHqMusic ?? false,
      evaMotion: layout.structure?.evaMotion ?? true,
      evaTopo: layout.structure?.evaTopo ?? false,
      evaHud: layout.structure?.evaHud ?? false,
      pokedexHud: layout.structure?.pokedexHud ?? false,
      pokedexHardMode: layout.structure?.pokedexHardMode ?? false,
      tabPills: layout.structure?.tabPills ?? "default",
      cardOpacity: layout.structure?.cardOpacity ?? "solid",
    },
  };

  // Apply layout options (`set` patches in declaration order, matching Herdr option_sets)
  const savedOpts = settings.layoutOptions?.[layout.id] ?? {};
  const appliedOptions: Record<string, string | boolean> = {};
  if (layout.options) {
    for (const [key, def] of Object.entries(layout.options)) {
      const rawVal = savedOpts[key];
      if (def.kind === "switch") {
        const val = typeof rawVal === "boolean" ? rawVal : def.default;
        appliedOptions[key] = val;
        applyPatch(state, val ? def.set?.on : def.set?.off);
      } else {
        const valid = typeof rawVal === "string" && def.choices.some((c) => c.value === rawVal);
        const val = valid ? rawVal : def.default;
        appliedOptions[key] = val;
        applyPatch(state, def.set?.[val]);
      }
    }
  }

  // Apply user settings overrides (settings.theme overrides layout theme, etc.)
  if (settings.theme !== undefined) state.theme = settings.theme;
  applyPatch(state, {
    colors: settings.colors,
    look: {
      monoFont: settings.monoFont,
      uiFont: settings.uiFont,
      fontSize: settings.fontSize,
      radius: settings.radius,
      gap: settings.gap,
    },
    structure: settings.structure,
  });

  const appearance: AppearanceMode =
    settings.appearance === "light" || settings.appearance === "dark" || settings.appearance === "auto"
      ? settings.appearance
      : "auto";

  const darkTheme = pickThemeForAppearance(catalog, state.theme, "dark", warnings);
  const lightTheme = pickThemeForAppearance(catalog, state.theme, "light", warnings);

  const darkVariant = resolvePaletteTokens(darkTheme, state.colors);
  const lightVariant = resolvePaletteTokens(lightTheme, state.colors);

  // Enabled mods
  const modsById = new Map(catalog.mods.map((m) => [m.id, m]));
  const enabledMods: ModSpec[] = [];
  // A layout can bring its own mods (e.g. code-garden); the user's enabled mods come after them.
  for (const modId of new Set([...(layout.mods ?? []), ...(settings.enabledMods ?? [])])) {
    const m = modsById.get(modId);
    if (m) enabledMods.push(m);
    else warnings.push(`Mod "${modId}" tidak ditemukan.`);
  }
  const modCss = enabledMods
    .map((m) => (m.css ? `/* mod:${m.id} */\n${m.css}` : ""))
    .filter(Boolean)
    .join("\n\n");

  return {
    layoutId: layout.id,
    layoutTitle: layout.title,
    appearance,
    themeOverride: settings.theme ?? null,
    surface: state.look.surface,
    backdrop: state.look.backdrop,
    customCss: state.look.customCss,
    monoFont: state.look.monoFont,
    uiFont: state.look.uiFont,
    fontSize: state.look.fontSize,
    radius: state.look.radius,
    gap: state.look.gap,
    structure: state.structure,
    appliedOptions,
    enabledMods,
    modCss,
    variants: {
      light: lightVariant,
      dark: darkVariant,
    },
    warnings,
    errors: catalog.errors,
  };
}

// ---------- Persistence Helpers (Clone, Import, Delete, Check, Recipe) ----------

function scopeRoot(dirs: LookDirs, scope: "workspace" | "global"): string {
  if (scope === "global") return dirs.globalDir ?? defaultGlobalLookDir();
  return dirs.dataDir;
}

function nextFreeId(baseId: string, taken: Set<string>): string {
  const clean = baseId.replace(/[^a-z0-9_-]/gi, "-").replace(/^-+/, "") || "custom";
  const candidate = `${clean}-copy`;
  if (!taken.has(candidate)) return candidate;
  for (let i = 2; i < 1000; i++) {
    const next = `${clean}-copy-${i}`;
    if (!taken.has(next)) return next;
  }
  return `${clean}-${Date.now()}`;
}

export function cloneGalleryItem(
  dirs: LookDirs,
  opts: { kind: "theme" | "layout" | "mod"; id: string; as?: string; scope?: "workspace" | "global" },
): { id: string; file: string } {
  const catalog = loadCatalog(dirs);
  const scope = opts.scope ?? "workspace";
  const root = scopeRoot(dirs, scope);
  const list = opts.kind === "theme" ? catalog.themes : opts.kind === "layout" ? catalog.layouts : catalog.mods;
  const orig = list.find((x) => x.id === opts.id);
  if (!orig) throw new Error(`${opts.kind} "${opts.id}" tidak ditemukan`);

  const taken = new Set(list.map((x) => x.id));
  const newId = opts.as ? opts.as.trim() : nextFreeId(orig.id, taken);
  if (!isValidSlug(newId)) throw new Error(`nama tujuan tidak valid: ${newId}`);
  if (opts.as && taken.has(newId)) throw new Error(`${opts.kind} "${newId}" sudah ada`);

  const today = new Date().toISOString().slice(0, 10);
  if (opts.kind === "theme") {
    const dir = join(root, "themes");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${newId}.json`);
    if (existsSync(file)) throw new Error(`file ${file} sudah ada`);
    const payload: ThemeSpec = { ...(orig as ThemeSpec), id: newId, title: `${orig.title} (Copy)`, author: "custom", kind: "custom", source: scope, updated: today };
    writeFileSync(file, JSON.stringify(payload, null, 2) + "\n");
    return { id: newId, file };
  }
  if (opts.kind === "layout") {
    const dir = join(root, "layouts");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${newId}.json`);
    if (existsSync(file)) throw new Error(`file ${file} sudah ada`);
    const payload: LayoutSpec = {
      ...(orig as LayoutSpec),
      id: newId,
      title: `${orig.title} (Copy)`,
      author: "custom",
      kind: "custom",
      source: scope,
      updated: today,
      clonedFrom: { id: orig.id, source: orig.source },
    };
    writeFileSync(file, JSON.stringify(payload, null, 2) + "\n");
    return { id: newId, file };
  }
  const modDir = join(root, "mods", newId);
  if (existsSync(modDir)) throw new Error(`folder ${modDir} sudah ada`);
  mkdirSync(modDir, { recursive: true });
  const mod = orig as ModSpec;
  const metaFile = join(modDir, "mod.json");
  const { css, ...rest } = mod;
  writeFileSync(
    metaFile,
    JSON.stringify({ ...rest, id: newId, title: `${mod.title} (Copy)`, author: "custom", kind: "custom", source: scope, updated: today, clonedFrom: { id: mod.id, source: mod.source } }, null, 2) + "\n",
  );
  if (css) writeFileSync(join(modDir, "style.css"), css + "\n");
  return { id: newId, file: metaFile };
}

export function importGalleryItem(
  dirs: LookDirs,
  opts: { kind: "theme" | "layout" | "mod"; data: unknown; id?: string; scope?: "workspace" | "global"; overwrite?: boolean },
): { id: string; file: string } {
  const scope = opts.scope ?? "workspace";
  const root = scopeRoot(dirs, scope);
  const raw = opts.data;
  const fallbackId = opts.id?.trim() || (typeof (raw as any)?.id === "string" ? (raw as any).id.trim() : "");
  if (!fallbackId || !isValidSlug(fallbackId)) throw new Error("id wajib diisi dan hanya boleh huruf, angka, '-' atau '_'");

  if (opts.kind === "theme") {
    const v = validateThemeSpec(raw, fallbackId, scope);
    if (!v.ok) throw new Error(v.error);
    const dir = join(root, "themes");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${v.value.id}.json`);
    if (!opts.overwrite && existsSync(file)) throw new Error(`tema "${v.value.id}" sudah ada`);
    writeFileSync(file, JSON.stringify({ ...v.value, source: undefined }, null, 2) + "\n");
    return { id: v.value.id, file };
  }
  if (opts.kind === "layout") {
    const v = validateLayoutSpec(raw, fallbackId, scope);
    if (!v.ok) throw new Error(v.error);
    const dir = join(root, "layouts");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${v.value.id}.json`);
    if (!opts.overwrite && existsSync(file)) throw new Error(`layout "${v.value.id}" sudah ada`);
    writeFileSync(file, JSON.stringify({ ...v.value, source: undefined }, null, 2) + "\n");
    return { id: v.value.id, file };
  }
  const v = validateModSpec(raw, fallbackId, scope);
  if (!v.ok) throw new Error(v.error);
  const dir = join(root, "mods", v.value.id);
  if (!opts.overwrite && existsSync(dir)) throw new Error(`mod "${v.value.id}" sudah ada`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "mod.json");
  const { css, source: _s, ...meta } = v.value;
  writeFileSync(file, JSON.stringify(meta, null, 2) + "\n");
  if (css) writeFileSync(join(dir, "style.css"), css + "\n");
  return { id: v.value.id, file };
}

export function deleteGalleryItem(
  dirs: LookDirs,
  opts: { kind: "theme" | "layout" | "mod"; id: string; scope?: "workspace" | "global" },
): { deleted: string[] } {
  if (!isValidSlug(opts.id)) throw new Error(`id tidak valid: ${opts.id}`);
  const scopes: Array<"workspace" | "global"> = opts.scope ? [opts.scope] : ["workspace", "global"];
  const deleted: string[] = [];
  for (const sc of scopes) {
    const root = scopeRoot(dirs, sc);
    if (opts.kind === "theme" || opts.kind === "layout") {
      const f = join(root, opts.kind === "theme" ? "themes" : "layouts", `${opts.id}.json`);
      if (existsSync(f)) { rmSync(f); deleted.push(f); }
    } else {
      const d = join(root, "mods", opts.id);
      const f = join(root, "mods", `${opts.id}.json`);
      if (existsSync(d)) { rmSync(d, { recursive: true, force: true }); deleted.push(d); }
      if (existsSync(f)) { rmSync(f); deleted.push(f); }
    }
  }
  if (!deleted.length) {
    throw new Error(`tidak ada file kustom untuk ${opts.kind} "${opts.id}" (item bawaan tidak bisa dihapus)`);
  }
  return { deleted };
}

export function checkGalleryFiles(dirs: LookDirs): { ok: boolean; counts: { themes: number; layouts: number; mods: number }; errors: GalleryLoadError[] } {
  const c = loadCatalog(dirs);
  return {
    ok: c.errors.length === 0,
    counts: { themes: c.themes.length, layouts: c.layouts.length, mods: c.mods.length },
    errors: c.errors,
  };
}

export function formatRecipeMarkdown(
  kind: "theme" | "layout" | "mod",
  item: ThemeSpec | LayoutSpec | ModSpec,
): string {
  const lines = [
    `# ${item.title}`,
    "",
    item.description || `Custom ${kind} for Pralite.`,
    "",
    "## Metadata",
    `- ID: \`${item.id}\``,
    `- Kind: \`${kind}\` (${item.kind})`,
    `- Author: \`${item.author}\``,
    item.tags.length ? `- Tags: ${item.tags.map((t) => `\`${t}\``).join(", ")}` : null,
  ].filter((x): x is string => x !== null);

  if (kind === "layout") {
    const l = item as LayoutSpec;
    lines.push("", "## Built from");
    lines.push(`- Theme: \`${typeof l.theme === "string" ? l.theme : JSON.stringify(l.theme)}\``);
    if (l.look) lines.push(`- Look: \`${JSON.stringify(l.look)}\``);
    if (l.structure) lines.push(`- Structure: \`${JSON.stringify(l.structure)}\``);
    if (l.recipe) lines.push("", "## Notes", l.recipe);
  } else if (kind === "theme") {
    const t = item as ThemeSpec;
    lines.push("", "## Palette", `- Background: \`${t.background}\``, `- Foreground: \`${t.foreground}\``, `- Selection: \`${t.selection}\``);
    if (t.colors) lines.push(`- Overrides: \`${JSON.stringify(t.colors)}\``);
  } else {
    const m = item as ModSpec;
    lines.push("", "## Built from", `- Slot: \`${m.slot}\``);
    if (m.widget) lines.push(`- Widget: \`${m.widget}\``);
    if (m.recipe) lines.push("", "## Notes", m.recipe);
  }
  lines.push("", "## Specification JSON", "```json", JSON.stringify(item, null, 2), "```");
  return lines.join("\n");
}

export const THEMING_AGENT_GUIDE = `# Pralite Theming & Layout Gallery Guide

Sistem tampilan Pralite terinspirasi dari Herdr (herdr.dev/gallery): tampilan adalah file JSON/CSS yang langsung dibaca ulang (hot-reload) tanpa build step.

## Lokasi File
- Workspace aktif (prioritas tertinggi, ter-gitignore):
  - \`.pralite/themes/<id>.json\`
  - \`.pralite/layouts/<id>.json\`
  - \`.pralite/mods/<id>/mod.json\` (+ opsional \`style.css\`)
  - \`.pralite/settings.json\` (kunci \`look\`)
- Global user (berlaku di semua workspace):
  - \`~/.pralite/themes/\`, \`~/.pralite/layouts/\`, \`~/.pralite/mods/\`

## Format Theme (\`themes/<id>.json\`)
\`\`\`json
{
  "id": "nord-night",
  "title": "Nord Night",
  "author": "anda",
  "description": "Palet arktik lembut",
  "tags": ["dark", "nord"],
  "background": "#2e3440",
  "foreground": "#eceff4",
  "selection": "#434c5e",
  "cursor": "#88c0d0",
  "ansi": ["#3b4252", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#88c0d0", "#e5e9f0"],
  "colors": { "accent": "#88c0d0", "chrome": "#242933" }
}
\`\`\`

## Format Layout (\`layouts/<id>.json\`)
\`\`\`json
{
  "id": "nord-islands",
  "title": "Nord Islands",
  "theme": { "light": "paper", "dark": "nord-night" },
  "look": { "surface": "islands", "radius": 12, "gap": 10, "fontSize": 13 },
  "structure": { "sidebar": "left", "inspector": "right", "rail": true, "statusBar": true, "density": "comfortable" }
}
\`\`\`

## Format Mod (\`mods/<id>/mod.json\` + \`style.css\`)
\`\`\`json
{
  "id": "my-mod",
  "title": "My Mod",
  "slot": "style",
  "description": "Sentuhan visual tambahan",
  "css": ".gh h1 { letter-spacing: 0.02em; }"
}
\`\`\`

## Validasi & Reset Aman
- Jalankan \`bun src/cli.ts theme check\` untuk memvalidasi semua file.
- File rusak tidak membuat dashboard crash; error muncul di Galeri dan fallback ke \`pralite\`.
- Escape hatch di browser: \`Ctrl+Alt+Shift+Escape\`.
`;
