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
  if (!/^[\w.-]+@g\.us$/.test(gid)) throw new Error(`ID grup tidak valid: ${gid}`);
  if (mode !== null && !GROUP_SETTINGS.includes(mode)) throw new Error(`mode tidak dikenal: ${mode} (pilih ${GROUP_SETTINGS.join(", ")})`);
  const all = { ...readGroupSettings(homeDir) };
  if (mode) all[gid] = mode;
  else delete all[gid];
  writeAtomic(file(homeDir), JSON.stringify(all, null, 2));
  cache.delete(file(homeDir));
  return readGroupSettings(homeDir);
}
