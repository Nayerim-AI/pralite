/**
 * Mode grup WhatsApp yang diatur dari dashboard: ~/.pralite/wa-groups.json ({ "<id>@g.us": "active" | "observe" | "off" }).
 * Mengalahkan whatsapp.allowGroups / observeGroups / autoGroups di config; grup tanpa entri tetap ikut config.
 * Dibaca proses asisten (cache per mtime, jadi berlaku tanpa restart) dan ditulis proses dashboard.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./memory.ts";

export type GroupSetting = "active" | "observe" | "off";
export const GROUP_SETTINGS: readonly GroupSetting[] = ["active", "observe", "off"];

const GROUP_ID = /^[\w.-]+@g\.us$/;
const file = (homeDir: string) => join(homeDir, "wa-groups.json");
const cache = new Map<string, { mtime: number; data: Record<string, GroupSetting> }>();

export function readGroupSettings(homeDir: string): Record<string, GroupSetting> {
  const f = file(homeDir);
  let mtime = 0;
  try { mtime = existsSync(f) ? statSync(f).mtimeMs : 0; } catch {}
  const c = cache.get(f);
  if (c && c.mtime === mtime) return c.data;
  const data: Record<string, GroupSetting> = {};
  if (mtime) {
    try {
      const raw = JSON.parse(readFileSync(f, "utf8"));
      for (const [k, v] of Object.entries(raw ?? {})) if (/@g\.us$/.test(k) && GROUP_SETTINGS.includes(v as any)) data[k] = v as GroupSetting;
    } catch {}
  }
  cache.set(f, { mtime, data });
  return data;
}

/** atur mode satu grup; null = kembali ikut config */
export function setGroupSetting(homeDir: string, gid: string, mode: GroupSetting | null): Record<string, GroupSetting> {
  if (!GROUP_ID.test(gid)) throw new Error(`ID grup tidak valid: ${gid}`);
  if (mode !== null && !GROUP_SETTINGS.includes(mode)) throw new Error(`mode tidak dikenal: ${mode} (pilih ${GROUP_SETTINGS.join(", ")})`);
  const all = { ...readGroupSettings(homeDir) };
  if (mode) all[gid] = mode;
  else delete all[gid];
  writeAtomic(file(homeDir), JSON.stringify(all, null, 2));
  cache.delete(file(homeDir));
  return readGroupSettings(homeDir);
}

/**
 * Jatah harian WhatsApp yang diatur dari dashboard: ~/.pralite/wa-limits.json
 * ({ "groupDigestPerDay": 20, "groupActivePerDay": 150, "groups": { "<id>@g.us": 30 } }).
 * Mengalahkan nilai di config; kunci yang tidak ada = ikut config. `groups` = batas tanya khusus satu grup aktif,
 * mengalahkan groupActivePerDay (0 = tanpa batas). Dibaca proses asisten per mtime (tanpa restart).
 */
export const WA_LIMIT_KEYS = ["groupDigestPerDay", "groupActivePerDay"] as const;
export type WaLimitKey = (typeof WA_LIMIT_KEYS)[number];
export type WaLimits = Partial<Record<WaLimitKey, number>> & { groups?: Record<string, number> };
const LIMIT_MAX = 100_000;

const limitsFile = (homeDir: string) => join(homeDir, "wa-limits.json");
const limitsCache = new Map<string, { mtime: number; data: WaLimits }>();

const validLimit = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= LIMIT_MAX;

export function readWaLimits(homeDir: string): WaLimits {
  const f = limitsFile(homeDir);
  let mtime = 0;
  try { mtime = existsSync(f) ? statSync(f).mtimeMs : 0; } catch {}
  const c = limitsCache.get(f);
  if (c && c.mtime === mtime) return c.data;
  const data: WaLimits = {};
  if (mtime) {
    try {
      const raw = JSON.parse(readFileSync(f, "utf8")) ?? {};
      for (const k of WA_LIMIT_KEYS) if (validLimit(raw[k])) data[k] = raw[k];
      const groups = Object.entries(raw.groups ?? {}).filter((e): e is [string, number] => GROUP_ID.test(e[0]) && validLimit(e[1]));
      if (groups.length) data.groups = Object.fromEntries(groups);
    } catch {}
  }
  limitsCache.set(f, { mtime, data });
  return data;
}

/** angka jatah dari form; null/"" = kembali ikut yang lebih umum */
function parseLimit(name: string, v: unknown): number | null {
  if (v === null || v === "") return null;
  const n = typeof v === "string" ? Number(v) : v;
  if (!validLimit(n)) throw new Error(`${name} harus bilangan bulat 0–${LIMIT_MAX}`);
  return n;
}

/** atur sebagian jatah (`groups` digabung per grup); null/"" = kembali ikut config */
export function setWaLimits(homeDir: string, patch: Record<string, unknown>): WaLimits {
  const all: WaLimits = { ...readWaLimits(homeDir) };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (k === "groups") {
      if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("groups harus objek { \"<id>@g.us\": angka }");
      const groups = { ...all.groups };
      for (const [gid, x] of Object.entries(v)) {
        if (!GROUP_ID.test(gid)) throw new Error(`ID grup tidak valid: ${gid}`);
        const n = parseLimit("batas grup", x);
        if (n === null) delete groups[gid];
        else groups[gid] = n;
      }
      if (Object.keys(groups).length) all.groups = groups;
      else delete all.groups;
      continue;
    }
    if (!WA_LIMIT_KEYS.includes(k as WaLimitKey)) throw new Error(`jatah tidak dikenal: ${k} (pilih ${WA_LIMIT_KEYS.join(", ")})`);
    const n = parseLimit(k, v);
    if (n === null) delete all[k as WaLimitKey];
    else all[k as WaLimitKey] = n;
  }
  writeAtomic(limitsFile(homeDir), JSON.stringify(all, null, 2));
  limitsCache.delete(limitsFile(homeDir));
  return readWaLimits(homeDir);
}
