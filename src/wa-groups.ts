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
export type GroupAspriMode = "work" | "casual" | "off";
export const GROUP_ASPRI_MODES: readonly GroupAspriMode[] = ["work", "casual", "off"];

export interface GroupMeta {
  alias?: string;
  role?: string;
  /** peran grup untuk Mode Aspri: work (penuh), casual (tanpa fast-alert), off (abaikan dari Aspri) */
  aspriMode?: GroupAspriMode;
  /** alias panggilan pemilik khusus grup ini (jika diisi, menggantikan `ownerAliases` global untuk grup ini) */
  ownerAliases?: string[];
  allowApprovedSend?: boolean;
  botPrefix?: string;
}

const metaFile = (homeDir: string) => join(homeDir, "wa-group-meta.json");
const metaCache = new Map<string, { mtime: number; data: Record<string, GroupMeta> }>();

function parseAliases(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;]+/) : [];
  return [...new Set(list.map((x) => String(x ?? "").trim().slice(0, 40)).filter((x) => x.length >= 2))].slice(0, 12);
}

function cleanMeta(raw: unknown): GroupMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out: GroupMeta = {};
  if (typeof r.alias === "string" && r.alias.trim()) out.alias = r.alias.trim().slice(0, 60);
  if (typeof r.role === "string" && r.role.trim()) out.role = r.role.trim().slice(0, 240);
  if (typeof r.aspriMode === "string" && GROUP_ASPRI_MODES.includes(r.aspriMode as GroupAspriMode)) out.aspriMode = r.aspriMode as GroupAspriMode;
  const oa = parseAliases(r.ownerAliases);
  if (oa.length) out.ownerAliases = oa;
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
    if ("aspriMode" in patch) {
      const v = typeof patch.aspriMode === "string" ? patch.aspriMode.trim() : "";
      if (GROUP_ASPRI_MODES.includes(v as GroupAspriMode) && v !== "work") cur.aspriMode = v as GroupAspriMode;
      else delete cur.aspriMode;
    }
    if ("ownerAliases" in patch) {
      const v = parseAliases(patch.ownerAliases);
      if (v.length) cur.ownerAliases = v;
      else delete cur.ownerAliases;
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

/**
 * Pengaturan runtime mode Aspri WhatsApp dari dashboard: ~/.pralite/wa-aspri.json.
 * Menimpa config.json dan dibaca proses asisten per mtime (berlaku langsung tanpa restart).
 */
export type AspriChannel = "whatsapp" | "telegram" | "default";
export type FastAlertMode = "off" | "escalate_only" | "all";
export const FAST_ALERT_MODES: readonly FastAlertMode[] = ["off", "escalate_only", "all"];
/** jadwal briefing: jam bulat (0–23) atau "HH:MM" (menit > 0) */
export type BriefingSlot = number | string;
export interface WaAspriUser {
  name?: string;
  aliases?: string[];
  triageEnabled?: boolean;
  fastAlertMode?: FastAlertMode;
  briefingHours?: BriefingSlot[];
  aspriChannel?: AspriChannel;
}
export interface WaAspriSettings {
  triageEnabled?: boolean;
  fastAlertMode?: FastAlertMode;
  ownerAliases?: string[];
  briefingHours?: BriefingSlot[];
  aspriChannel?: AspriChannel;
  triageDebounceSec?: number;
  triageMaxWaitSec?: number;
  users?: Record<string, WaAspriUser>;
}
export interface ResolvedAspriProfile {
  /** scope untuk key kv: "" untuk owner utama (kompatibel cursor lama), atau digit nomor untuk profil tambahan */
  scope: string;
  phone: string;
  name?: string;
  aliases: string[];
  triageEnabled: boolean;
  fastAlertMode: FastAlertMode;
  briefingHours: BriefingSlot[];
  aspriChannel: AspriChannel;
  isOwner: boolean;
}

const aspriFile = (homeDir: string) => join(homeDir, "wa-aspri.json");
const aspriCache = new Map<string, { mtime: number; data: WaAspriSettings }>();
const ASPRI_CHANNELS = new Set<AspriChannel>(["whatsapp", "telegram", "default"]);
const FAST_ALERT_SET = new Set<FastAlertMode>(FAST_ALERT_MODES);

/** urai satu slot briefing ("8", 8, "08:00" → {h:8,m:0}; "8:30", "08:30" → {h:8,m:30}) */
export function parseBriefingSlot(raw: unknown): { h: number; m: number } | null {
  if (typeof raw === "number") return Number.isInteger(raw) && raw >= 0 && raw <= 23 ? { h: raw, m: 0 } : null;
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const hm = /^(\d{1,2})[:.](\d{2})$/.exec(s);
  if (hm) {
    const h = Number(hm[1]);
    const m = Number(hm[2]);
    return h >= 0 && h <= 23 && m >= 0 && m <= 59 ? { h, m } : null;
  }
  if (/^\d{1,2}$/.test(s)) {
    const h = Number(s);
    return h >= 0 && h <= 23 ? { h, m: 0 } : null;
  }
  return null;
}

/** format slot briefing kanonik: menit 0 → angka (kompatibel lama), menit > 0 → "HH:MM" */
export function parseBriefingSlots(raw: unknown): BriefingSlot[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;\s]+/) : [];
  const seen = new Map<number, BriefingSlot>();
  for (const x of list) {
    const p = parseBriefingSlot(x);
    if (!p) continue;
    const mins = p.h * 60 + p.m;
    if (!seen.has(mins)) {
      seen.set(mins, p.m === 0 ? p.h : `${String(p.h).padStart(2, "0")}:${String(p.m).padStart(2, "0")}`);
    }
  }
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}

export function readWaAspri(homeDir: string): WaAspriSettings {
  const f = aspriFile(homeDir);
  let mtime = 0;
  try { mtime = existsSync(f) ? statSync(f).mtimeMs : 0; } catch {}
  const c = aspriCache.get(f);
  if (c && c.mtime === mtime) return c.data;
  const data: WaAspriSettings = {};
  if (mtime) {
    try {
      const r = JSON.parse(readFileSync(f, "utf8")) ?? {};
      if (typeof r.triageEnabled === "boolean") data.triageEnabled = r.triageEnabled;
      if (typeof r.fastAlertMode === "string" && FAST_ALERT_SET.has(r.fastAlertMode as FastAlertMode)) data.fastAlertMode = r.fastAlertMode as FastAlertMode;
      if (Array.isArray(r.ownerAliases)) data.ownerAliases = parseAliases(r.ownerAliases);
      if (Array.isArray(r.briefingHours)) data.briefingHours = parseBriefingSlots(r.briefingHours);
      if (typeof r.aspriChannel === "string" && ASPRI_CHANNELS.has(r.aspriChannel as AspriChannel)) data.aspriChannel = r.aspriChannel as AspriChannel;
      if (typeof r.triageDebounceSec === "number" && Number.isInteger(r.triageDebounceSec) && r.triageDebounceSec >= 0 && r.triageDebounceSec <= 600) data.triageDebounceSec = r.triageDebounceSec;
      if (typeof r.triageMaxWaitSec === "number" && Number.isInteger(r.triageMaxWaitSec) && r.triageMaxWaitSec >= 0 && r.triageMaxWaitSec <= 3600) data.triageMaxWaitSec = r.triageMaxWaitSec;
      if (r.users && typeof r.users === "object" && !Array.isArray(r.users)) {
        const users: Record<string, WaAspriUser> = {};
        for (const [k, raw] of Object.entries(r.users as Record<string, unknown>)) {
          const phone = String(k).replace(/\D/g, "");
          if (phone.length < 5 || phone.length > 25 || !raw || typeof raw !== "object") continue;
          const u = raw as Record<string, unknown>;
          const ent: WaAspriUser = {};
          if (typeof u.name === "string" && u.name.trim()) ent.name = u.name.trim().slice(0, 40);
          if (Array.isArray(u.aliases)) ent.aliases = parseAliases(u.aliases);
          if (typeof u.triageEnabled === "boolean") ent.triageEnabled = u.triageEnabled;
          if (typeof u.fastAlertMode === "string" && FAST_ALERT_SET.has(u.fastAlertMode as FastAlertMode)) ent.fastAlertMode = u.fastAlertMode as FastAlertMode;
          if (Array.isArray(u.briefingHours)) ent.briefingHours = parseBriefingSlots(u.briefingHours);
          if (typeof u.aspriChannel === "string" && ASPRI_CHANNELS.has(u.aspriChannel as AspriChannel)) ent.aspriChannel = u.aspriChannel as AspriChannel;
          users[phone] = ent;
        }
        if (Object.keys(users).length) data.users = users;
      }
    } catch {}
  }
  aspriCache.set(f, { mtime, data });
  return data;
}

/** atur sebagian pengaturan runtime Aspri; nilai null = kembali ikut config.json */
export function setWaAspri(homeDir: string, patch: Record<string, unknown>): WaAspriSettings {
  const all: WaAspriSettings = { ...readWaAspri(homeDir) };
  if ("triageEnabled" in patch) {
    if (patch.triageEnabled === null) delete all.triageEnabled;
    else if (typeof patch.triageEnabled === "boolean") all.triageEnabled = patch.triageEnabled;
    else throw new Error("triageEnabled harus boolean atau null");
  }
  if ("fastAlertMode" in patch) {
    if (patch.fastAlertMode === null || patch.fastAlertMode === "") delete all.fastAlertMode;
    else if (typeof patch.fastAlertMode === "string" && FAST_ALERT_SET.has(patch.fastAlertMode as FastAlertMode)) all.fastAlertMode = patch.fastAlertMode as FastAlertMode;
    else throw new Error("fastAlertMode harus off | escalate_only | all");
  }
  if ("ownerAliases" in patch) {
    if (patch.ownerAliases === null) delete all.ownerAliases;
    else all.ownerAliases = parseAliases(patch.ownerAliases);
  }
  if ("briefingHours" in patch) {
    if (patch.briefingHours === null) delete all.briefingHours;
    else all.briefingHours = parseBriefingSlots(patch.briefingHours);
  }
  if ("aspriChannel" in patch) {
    if (patch.aspriChannel === null || patch.aspriChannel === "") delete all.aspriChannel;
    else if (typeof patch.aspriChannel === "string" && ASPRI_CHANNELS.has(patch.aspriChannel as AspriChannel)) all.aspriChannel = patch.aspriChannel as AspriChannel;
    else throw new Error("aspriChannel harus whatsapp | telegram | default");
  }
  if ("triageDebounceSec" in patch) {
    if (patch.triageDebounceSec === null || patch.triageDebounceSec === "") delete all.triageDebounceSec;
    else {
      const n = Number(patch.triageDebounceSec);
      if (!Number.isInteger(n) || n < 0 || n > 600) throw new Error("triageDebounceSec harus bilangan bulat 0–600");
      all.triageDebounceSec = n;
    }
  }
  if ("triageMaxWaitSec" in patch) {
    if (patch.triageMaxWaitSec === null || patch.triageMaxWaitSec === "") delete all.triageMaxWaitSec;
    else {
      const n = Number(patch.triageMaxWaitSec);
      if (!Number.isInteger(n) || n < 0 || n > 3600) throw new Error("triageMaxWaitSec harus bilangan bulat 0–3600");
      all.triageMaxWaitSec = n;
    }
  }
  if ("deleteUser" in patch && patch.deleteUser) {
    const phone = String(patch.deleteUser).replace(/\D/g, "");
    if (all.users && phone) {
      const next = { ...all.users };
      delete next[phone];
      if (Object.keys(next).length) all.users = next;
      else delete all.users;
    }
  }
  if ("user" in patch && patch.user && typeof patch.user === "object") {
    const u = patch.user as Record<string, unknown>;
    const phone = String(u.phone ?? "").replace(/\D/g, "");
    if (phone.length < 5 || phone.length > 25) throw new Error("nomor telepon user Aspri tidak valid (5–25 digit)");
    const prev = all.users?.[phone] ?? {};
    const ent: WaAspriUser = { ...prev };
    if ("name" in u) {
      const s = String(u.name ?? "").trim().slice(0, 40);
      if (s) ent.name = s; else delete ent.name;
    }
    if ("aliases" in u) ent.aliases = parseAliases(u.aliases);
    if ("triageEnabled" in u) ent.triageEnabled = Boolean(u.triageEnabled);
    if ("fastAlertMode" in u) {
      if (u.fastAlertMode === null || u.fastAlertMode === "") delete ent.fastAlertMode;
      else if (typeof u.fastAlertMode === "string" && FAST_ALERT_SET.has(u.fastAlertMode as FastAlertMode)) ent.fastAlertMode = u.fastAlertMode as FastAlertMode;
      else throw new Error("fastAlertMode user harus off | escalate_only | all");
    }
    if ("briefingHours" in u) ent.briefingHours = parseBriefingSlots(u.briefingHours);
    if ("aspriChannel" in u) {
      if (typeof u.aspriChannel === "string" && ASPRI_CHANNELS.has(u.aspriChannel as AspriChannel)) ent.aspriChannel = u.aspriChannel as AspriChannel;
    }
    all.users = { ...(all.users ?? {}), [phone]: ent };
  }
  writeAtomic(aspriFile(homeDir), JSON.stringify(all, null, 2));
  aspriCache.delete(aspriFile(homeDir));
  return readWaAspri(homeDir);
}

/** pengaturan Aspri efektif: runtime dashboard (`wa-aspri.json`) menimpa `config.json` */
export function effectiveWaAspri(cfg: { homeDir: string; whatsapp: { triageEnabled?: boolean; fastAlertMode?: FastAlertMode; ownerAliases?: string[]; briefingHours?: BriefingSlot[]; aspriChannel?: AspriChannel; triageDebounceSec?: number; triageMaxWaitSec?: number; allowNumbers?: string[] } }) {
  const rt = readWaAspri(cfg.homeDir);
  const w = cfg.whatsapp;
  return {
    triageEnabled: rt.triageEnabled ?? !!w.triageEnabled,
    fastAlertMode: rt.fastAlertMode ?? w.fastAlertMode ?? ("escalate_only" as FastAlertMode),
    ownerAliases: rt.ownerAliases ?? w.ownerAliases ?? [],
    briefingHours: parseBriefingSlots(rt.briefingHours ?? w.briefingHours ?? []),
    aspriChannel: rt.aspriChannel ?? w.aspriChannel ?? "whatsapp",
    triageDebounceSec: rt.triageDebounceSec ?? w.triageDebounceSec ?? 90,
    triageMaxWaitSec: rt.triageMaxWaitSec ?? w.triageMaxWaitSec ?? 300,
    users: rt.users ?? {},
    runtime: rt,
  };
}

/** nomor telepon Owner utama (entri pertama di allowNumbers) */
export function primaryOwnerPhone(cfg: { homeDir: string; whatsapp: { allowNumbers?: string[] } }): string {
  return effectiveWaAllowNumbers(cfg).map((n) => n.replace(/\D/g, "")).find(Boolean) ?? "";
}

/** cari profil user Aspri tambahan di `wa-aspri.json -> users` yang cocok dengan salah satu ID (nomor/LID) */
export function findAspriUser(cfg: { homeDir: string; whatsapp: { allowNumbers?: string[] } }, ids: Iterable<string>): { phone: string; user: WaAspriUser } | null {
  const users = readWaAspri(cfg.homeDir).users ?? {};
  const idSet = new Set<string>();
  for (const x of ids) {
    const d = String(x ?? "").replace(/\D/g, "");
    if (d) idSet.add(d);
  }
  for (const [phone, user] of Object.entries(users)) {
    if (idSet.has(phone)) return { phone, user };
  }
  return null;
}

/**
 * Daftar profil Aspri aktif (multi-nomor):
 * - Owner utama (`allowNumbers[0]`) memakai setting global kecuali punya entri khusus di `wa-aspri.json -> users`.
 * - Setiap entri di `users` (selain Owner utama) berjalan dengan scope, alias, grup, dan jadwal briefing sendiri
 *   sebagai user Aspri terisolasi (`isOwner: false`, selalu ke WA pribadinya sendiri).
 */
export function effectiveWaAspriProfiles(cfg: { homeDir: string; whatsapp: { triageEnabled?: boolean; fastAlertMode?: FastAlertMode; ownerAliases?: string[]; briefingHours?: BriefingSlot[]; aspriChannel?: AspriChannel; triageDebounceSec?: number; triageMaxWaitSec?: number; allowNumbers?: string[] } }): ResolvedAspriProfile[] {
  const eff = effectiveWaAspri(cfg);
  const primary = primaryOwnerPhone(cfg);
  const out: ResolvedAspriProfile[] = [];
  const seen = new Set<string>();

  if (primary) {
    const ov = eff.users[primary];
    seen.add(primary);
    out.push({
      scope: "",
      phone: primary,
      name: ov?.name,
      aliases: ov?.aliases !== undefined ? ov.aliases : eff.ownerAliases,
      triageEnabled: ov?.triageEnabled !== undefined ? ov.triageEnabled : eff.triageEnabled,
      fastAlertMode: ov?.fastAlertMode ?? eff.fastAlertMode,
      briefingHours: ov?.briefingHours !== undefined ? ov.briefingHours : eff.briefingHours,
      aspriChannel: ov?.aspriChannel ?? eff.aspriChannel,
      isOwner: true,
    });
  }

  for (const [phone, u] of Object.entries(eff.users)) {
    if (seen.has(phone)) continue;
    seen.add(phone);
    out.push({
      scope: phone,
      phone,
      name: u.name,
      aliases: u.aliases ?? [],
      triageEnabled: !!u.triageEnabled,
      fastAlertMode: u.fastAlertMode ?? eff.fastAlertMode,
      briefingHours: u.briefingHours ?? [],
      aspriChannel: "whatsapp",
      isOwner: false,
    });
  }

  return out;
}

/** alias panggilan pemilik efektif untuk satu grup: khusus grup (jika diisi) menimpa global */
export function groupOwnerAliases(cfg: Parameters<typeof effectiveWaAspri>[0], gid: string): string[] {
  const perGroup = readGroupMeta(cfg.homeDir)[gid]?.ownerAliases;
  if (perGroup?.length) return perGroup;
  return effectiveWaAspri(cfg).ownerAliases;
}

/**
 * Pengaturan runtime daftar nomor pemilik WhatsApp (`allowNumbers`) dari dashboard: ~/.pralite/wa-allow.json.
 * Menimpa `whatsapp.allowNumbers` di config.json dan dibaca proses asisten per mtime (berlaku langsung tanpa restart).
 */
export interface WaAllowSettings {
  allowNumbers?: string[];
}

const allowFile = (homeDir: string) => join(homeDir, "wa-allow.json");
const allowCache = new Map<string, { mtime: number; data: WaAllowSettings }>();

/** normalisasi daftar nomor/LID pemilik: pisah koma/titik-koma/baris baru, ambil digit saja (5–25 digit), dedup, maks 20 */
export function parseAllowNumbers(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;\n]+/) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of list) {
    const d = String(x ?? "").replace(/\D/g, "");
    if (d.length < 5 || d.length > 25 || seen.has(d)) continue;
    seen.add(d);
    out.push(d);
    if (out.length >= 20) break;
  }
  return out;
}

export function readWaAllow(homeDir: string): WaAllowSettings {
  const f = allowFile(homeDir);
  let mtime = 0;
  try { mtime = existsSync(f) ? statSync(f).mtimeMs : 0; } catch {}
  const c = allowCache.get(f);
  if (c && c.mtime === mtime) return c.data;
  const data: WaAllowSettings = {};
  if (mtime) {
    try {
      const r = JSON.parse(readFileSync(f, "utf8")) ?? {};
      if (Array.isArray(r.allowNumbers)) data.allowNumbers = parseAllowNumbers(r.allowNumbers);
    } catch {}
  }
  allowCache.set(f, { mtime, data });
  return data;
}

/** atur daftar nomor pemilik runtime; `allowNumbers: null` = kembali ikut config.json */
export function setWaAllow(homeDir: string, patch: Record<string, unknown>): WaAllowSettings {
  const all: WaAllowSettings = { ...readWaAllow(homeDir) };
  if ("allowNumbers" in patch) {
    if (patch.allowNumbers === null) delete all.allowNumbers;
    else if (Array.isArray(patch.allowNumbers) || typeof patch.allowNumbers === "string") all.allowNumbers = parseAllowNumbers(patch.allowNumbers);
    else throw new Error("allowNumbers harus array, string, atau null");
  }
  writeAtomic(allowFile(homeDir), JSON.stringify(all, null, 2));
  allowCache.delete(allowFile(homeDir));
  return readWaAllow(homeDir);
}

/** daftar nomor pemilik WhatsApp efektif: runtime dashboard (`wa-allow.json`) menimpa `config.json` */
export function effectiveWaAllowNumbers(cfg: { homeDir: string; whatsapp?: { allowNumbers?: string[] } }): string[] {
  const rt = readWaAllow(cfg.homeDir);
  if (rt.allowNumbers !== undefined) return rt.allowNumbers;
  return cfg.whatsapp?.allowNumbers ?? [];
}
