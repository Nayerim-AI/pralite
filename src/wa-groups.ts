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

/**
 * Metadata per grup WhatsApp yang diatur dari dashboard / config tambahan: ~/.pralite/wa-group-meta.json
 * Terpisah dari wa-groups.json agar format lama `{ "<gid>": "active"|"observe"|"off" }` tetap 100% kompatibel.
 * - alias: nama pendek grup (mis. "Klien Alpha", "Tim Dev")
 * - role: 1 kalimat peran grup untuk konteks aspri & koordinasi lintas grup
 * - allowApprovedSend: izinkan bot mengirim draf yang sudah di-ACC pemilik ke grup ini (default false = copy-paste)
 * - botPrefix: prefiks opsional saat bot mengirim draf terotorisasi (mis. "📌 [Info dari Sir]\n")
 */
export interface GroupMeta {
  alias?: string;
  role?: string;
  allowApprovedSend?: boolean;
  botPrefix?: string;
}

const metaFile = (homeDir: string) => join(homeDir, "wa-group-meta.json");
const metaCache = new Map<string, { mtime: number; data: Record<string, GroupMeta> }>();

function cleanMeta(raw: unknown): GroupMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out: GroupMeta = {};
  if (typeof r.alias === "string" && r.alias.trim()) out.alias = r.alias.trim().slice(0, 60);
  if (typeof r.role === "string" && r.role.trim()) out.role = r.role.trim().slice(0, 240);
  if (typeof r.allowApprovedSend === "boolean") out.allowApprovedSend = r.allowApprovedSend;
  if (typeof r.botPrefix === "string" && r.botPrefix.length) out.botPrefix = r.botPrefix.slice(0, 120);
  return Object.keys(out).length ? out : null;
}

export function readGroupMeta(homeDir: string): Record<string, GroupMeta> {
  const f = metaFile(homeDir);
  let mtime = 0;
  try { mtime = existsSync(f) ? statSync(f).mtimeMs : 0; } catch {}
  const c = metaCache.get(f);
  if (c && c.mtime === mtime) return c.data;
  const data: Record<string, GroupMeta> = {};
  if (mtime) {
    try {
      const raw = JSON.parse(readFileSync(f, "utf8"));
      for (const [k, v] of Object.entries(raw ?? {})) {
        if (!GROUP_ID.test(k)) continue;
        const m = cleanMeta(v);
        if (m) data[k] = m;
      }
    } catch {}
  }
  metaCache.set(f, { mtime, data });
  return data;
}

/** atur metadata satu grup; patch null atau kosong = hapus entri grup */
export function setGroupMeta(homeDir: string, gid: string, patch: Partial<GroupMeta> | null): Record<string, GroupMeta> {
  if (!GROUP_ID.test(gid)) throw new Error(`ID grup tidak valid: ${gid}`);
  const all = { ...readGroupMeta(homeDir) };
  if (patch === null) {
    delete all[gid];
  } else {
    const cur = { ...(all[gid] ?? {}) };
    if ("alias" in patch) {
      const v = typeof patch.alias === "string" ? patch.alias.trim().slice(0, 60) : "";
      if (v) cur.alias = v;
      else delete cur.alias;
    }
    if ("role" in patch) {
      const v = typeof patch.role === "string" ? patch.role.trim().slice(0, 240) : "";
      if (v) cur.role = v;
      else delete cur.role;
    }
    if ("allowApprovedSend" in patch) {
      if (patch.allowApprovedSend === true) cur.allowApprovedSend = true;
      else delete cur.allowApprovedSend;
    }
    if ("botPrefix" in patch) {
      const v = typeof patch.botPrefix === "string" ? patch.botPrefix.slice(0, 120) : "";
      if (v) cur.botPrefix = v;
      else delete cur.botPrefix;
    }
    const cleaned = cleanMeta(cur);
    if (cleaned) all[gid] = cleaned;
    else delete all[gid];
  }
  writeAtomic(metaFile(homeDir), JSON.stringify(all, null, 2));
  metaCache.delete(metaFile(homeDir));
  return readGroupMeta(homeDir);
}
