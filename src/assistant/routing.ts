/**
 * Channel → profile asisten. Tiap channel (Telegram, WhatsApp, Discord, dashboard, terminal) bisa memakai
 * profile chat yang berbeda — mis. WhatsApp cuma asisten pribadi tanpa delegasi, Telegram asisten penuh.
 *
 * Disimpan di ~/.pralite/channel-profiles.json ({ "<channel>": "<profile>" }) dan dibaca tiap giliran chat,
 * jadi perubahan dari dashboard langsung berlaku tanpa restart. Channel yang tidak diisi memakai
 * DEFAULT_CHANNEL_PROFILES, lalu `assistant.profile`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config.ts";
import { writeAtomic } from "../memory.ts";
import { delegationScope, isValidName, listProfiles, loadProfile, workerProfiles } from "../profiles.ts";
import { listWorkspaces } from "./workspaces.ts";

export const CHAT_CHANNELS = ["telegram", "whatsapp", "whatsapp_group", "discord", "dashboard", "mobile", "cli"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

/** WhatsApp (nomor pribadi, rawan pesan terusan) & mobile user non-owner default-nya tanpa akses ke proyek */
export const DEFAULT_CHANNEL_PROFILES: Partial<Record<ChatChannel, string>> = { whatsapp: "pribadi", whatsapp_group: "grup", mobile: "pribadi" };

/** channel yang dibaca banyak orang: kalau profilenya rusak, JANGAN jatuh ke profile asisten penuh */
export const SHARED_CHANNELS: readonly ChatChannel[] = ["whatsapp_group"];

export function channelOfChat(chatId: string): ChatChannel {
  if (chatId === "cli") return "cli";
  if (chatId === "web") return "dashboard";
  if (chatId.startsWith("usr:")) return "mobile";
  if (chatId.startsWith("dc:")) return "discord";
  if (chatId.startsWith("wa:")) return chatId.endsWith("@g.us") ? "whatsapp_group" : "whatsapp";
  return "telegram";
}

const file = (cfg: Pick<Config, "homeDir">) => join(cfg.homeDir, "channel-profiles.json");

/** isi file apa adanya (hanya entri yang valid) */
export function readChannelProfiles(cfg: Pick<Config, "homeDir">): Partial<Record<ChatChannel, string>> {
  const f = file(cfg);
  if (!existsSync(f)) return {};
  try {
    const raw = JSON.parse(readFileSync(f, "utf8"));
    const out: Partial<Record<ChatChannel, string>> = {};
    for (const c of CHAT_CHANNELS) if (typeof raw?.[c] === "string" && isValidName(raw[c])) out[c] = raw[c];
    return out;
  } catch {
    return {};
  }
}

/** nama profile yang dipakai sebuah channel */
export function channelProfileName(cfg: Pick<Config, "homeDir" | "assistant">, channel: ChatChannel): string {
  return readChannelProfiles(cfg)[channel] ?? DEFAULT_CHANNEL_PROFILES[channel] ?? cfg.assistant.profile;
}

/** semua channel + profile efektif + asal pengaturannya */
export function channelProfiles(cfg: Pick<Config, "homeDir" | "assistant">) {
  const set = readChannelProfiles(cfg);
  return CHAT_CHANNELS.map((channel) => ({
    channel,
    profile: set[channel] ?? DEFAULT_CHANNEL_PROFILES[channel] ?? cfg.assistant.profile,
    source: set[channel] ? ("custom" as const) : DEFAULT_CHANNEL_PROFILES[channel] ? ("default" as const) : ("global" as const),
  }));
}

/** atur profile satu channel; null = kembali ke default */
export function setChannelProfile(cfg: Config, channel: string, profile: string | null) {
  if (!(CHAT_CHANNELS as readonly string[]).includes(channel)) throw new Error(`channel tidak dikenal: ${channel} (yang ada: ${CHAT_CHANNELS.join(", ")})`);
  const all: Record<string, string> = readChannelProfiles(cfg);
  if (profile) {
    const p = loadProfile(cfg, profile);
    if (p.mode !== "chat") throw new Error(`profile "${profile}" bukan profile chat (mode ${p.mode}) — channel hanya bisa memakai profile asisten`);
    all[channel] = profile;
  } else delete all[channel];
  writeAtomic(file(cfg), JSON.stringify(all, null, 2));
  return channelProfiles(cfg);
}

/** data tab "Akses" dashboard: channel → profile, kebijakan delegasi tiap profile chat, pilihan worker & workspace */
export function routingReport(cfg: Config) {
  const workspaces = Object.keys(listWorkspaces(cfg)).sort();
  const workers = workerProfiles(cfg);
  const profiles = listProfiles(cfg)
    .filter((p) => p.mode === "chat")
    .map((p) => ({
      name: p.name,
      description: p.description,
      delegate: p.delegate ?? null,
      delegationTool: !p.tools || p.tools.includes("delegate"),
      scope: delegationScope(p, { workspaces, workers }),
    }));
  return { channels: channelProfiles(cfg), profiles, workers, workspaces, defaultProfile: cfg.assistant.profile };
}
