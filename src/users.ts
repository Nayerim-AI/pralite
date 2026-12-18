/**
 * Multi-user scoped access tokens untuk Pralite Gateway & Mobile App.
 *
 * - Disimpan di `~/.pralite/users.json` (izin 0600, tulis atomik + file lock).
 * - Token acak 192-bit (24 byte base64url) disimpan sebagai hash SHA-256 dan dicek dengan timingSafeEqual.
 * - Owner tetap memakai gateway-token / PIN utama (kompatibel penuh dengan setup single-owner).
 * - User non-owner (`member` / `collaborator`) terisolasi di server berdasarkan `scopes`:
 *   - Ruang pribadi sendiri: `chat_id = "usr:<id>"` + `~/.pralite/users/<id>/USER.md`
 *   - Grup bersama yang diizinkan: `scopes.groups` (mis. `wa:1203...@g.us`)
 *   - Goals / Usage / System: hanya jika diizinkan secara eksplisit di `scopes`.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import QRCode from "qrcode";
import { withLockSync } from "./filelock.ts";

export type UserRole = "owner" | "member" | "collaborator";

export interface UserScopes {
  personalSpace: boolean;
  groups: string[];
  goals: boolean;
  usage: boolean;
  system: boolean;
}

export interface GatewayUser {
  id: string;
  name: string;
  role: UserRole;
  profile: string;
  scopes: UserScopes;
  tokenHash: string;
  createdAt: number;
  revokedAt?: number | null;
}

export interface AuthActor {
  id: string;
  name: string;
  role: UserRole;
  profile: string;
  scopes: UserScopes;
  isMaster?: boolean;
}

export const USER_ID_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
export const USER_CHAT_RE = /^usr:([a-z0-9][a-z0-9_-]{1,31})$/;

export const userChatId = (userId: string) => `usr:${userId}`;
export const parseUserChatId = (chatId?: string | null): string | null => {
  if (!chatId) return null;
  const m = chatId.match(USER_CHAT_RE);
  return m ? m[1] : null;
};
export const isUserChat = (chatId?: string | null): boolean => parseUserChatId(chatId) !== null;

export const MASTER_OWNER_ACTOR: AuthActor = {
  id: "owner",
  name: "Owner",
  role: "owner",
  profile: "asisten",
  scopes: { personalSpace: true, groups: [], goals: true, usage: true, system: true },
  isMaster: true,
};

function usersFile(homeDir: string) {
  return join(homeDir, "users.json");
}

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function generateToken(): string {
  return `plt_${randomBytes(24).toString("base64url")}`;
}

function sameHex(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function normalizeGroupId(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (s.startsWith("wa:")) return s.endsWith("@g.us") ? s : `${s}@g.us`;
  if (s.endsWith("@g.us")) return `wa:${s}`;
  if (/^[\d-]+$/.test(s)) return `wa:${s}@g.us`;
  return s;
}

function defaultScopesFor(role: UserRole, patch?: Partial<UserScopes>): UserScopes {
  if (role === "owner") {
    return {
      personalSpace: true,
      groups: [],
      goals: true,
      usage: true,
      system: true,
      ...patch,
    };
  }
  if (role === "collaborator") {
    return {
      personalSpace: patch?.personalSpace ?? false,
      groups: [...new Set((patch?.groups ?? []).map(normalizeGroupId).filter(Boolean))],
      goals: patch?.goals ?? true,
      usage: patch?.usage ?? false,
      system: patch?.system ?? false,
    };
  }
  return {
    personalSpace: patch?.personalSpace ?? true,
    groups: [...new Set((patch?.groups ?? []).map(normalizeGroupId).filter(Boolean))],
    goals: patch?.goals ?? false,
    usage: patch?.usage ?? false,
    system: patch?.system ?? false,
  };
}

function readUsersRaw(homeDir: string): GatewayUser[] {
  const f = usersFile(homeDir);
  if (!existsSync(f)) return [];
  try {
    const parsed = JSON.parse(readFileSync(f, "utf8"));
    return Array.isArray(parsed?.users) ? parsed.users : [];
  } catch {
    return [];
  }
}

function writeUsersRaw(homeDir: string, users: GatewayUser[]) {
  const f = usersFile(homeDir);
  mkdirSync(dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ users }, null, 2), { mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch {}
  renameSync(tmp, f);
}

export function listUsers(homeDir: string): GatewayUser[] {
  return readUsersRaw(homeDir);
}

export function getUser(homeDir: string, id: string): GatewayUser | undefined {
  return readUsersRaw(homeDir).find((u) => u.id === id);
}

export function createUser(
  homeDir: string,
  opts: {
    id: string;
    name?: string;
    role?: UserRole;
    profile?: string;
    scopes?: Partial<UserScopes>;
  },
): { user: GatewayUser; token: string } {
  const id = opts.id.trim().toLowerCase();
  if (!USER_ID_RE.test(id)) throw new Error("ID user harus 2–32 karakter huruf kecil/angka/garis bawah/strip (mis. budi)");
  if (id === "owner") throw new Error('ID "owner" dicadangkan untuk pemilik utama');
  const role: UserRole = opts.role === "owner" || opts.role === "collaborator" ? opts.role : "member";
  const profile = (opts.profile?.trim() || (role === "owner" ? "asisten" : "pribadi")).trim();
  const scopes = defaultScopesFor(role, opts.scopes);
  const token = generateToken();
  const user: GatewayUser = {
    id,
    name: opts.name?.trim() || id,
    role,
    profile,
    scopes,
    tokenHash: hashToken(token),
    createdAt: Date.now(),
    revokedAt: null,
  };
  const f = usersFile(homeDir);
  mkdirSync(dirname(f), { recursive: true });
  withLockSync(f, () => {
    const list = readUsersRaw(homeDir);
    if (list.some((u) => u.id === id)) throw new Error(`user "${id}" sudah ada`);
    list.push(user);
    writeUsersRaw(homeDir, list);
  });
  return { user, token };
}

export function updateUser(
  homeDir: string,
  id: string,
  patch: { name?: string; role?: UserRole; profile?: string; scopes?: Partial<UserScopes> },
): GatewayUser {
  const f = usersFile(homeDir);
  mkdirSync(dirname(f), { recursive: true });
  return withLockSync(f, () => {
    const list = readUsersRaw(homeDir);
    const idx = list.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error(`user "${id}" tidak ditemukan`);
    const cur = list[idx];
    const nextRole = patch.role ?? cur.role;
    const next: GatewayUser = {
      ...cur,
      name: patch.name?.trim() || cur.name,
      role: nextRole,
      profile: patch.profile?.trim() || cur.profile,
      scopes: patch.scopes
        ? defaultScopesFor(nextRole, {
            ...cur.scopes,
            ...patch.scopes,
            groups: patch.scopes.groups !== undefined ? patch.scopes.groups : cur.scopes.groups,
          })
        : cur.scopes,
    };
    list[idx] = next;
    writeUsersRaw(homeDir, list);
    return next;
  });
}

export function rotateUserToken(homeDir: string, id: string): { user: GatewayUser; token: string } {
  const token = generateToken();
  const f = usersFile(homeDir);
  mkdirSync(dirname(f), { recursive: true });
  const user = withLockSync(f, () => {
    const list = readUsersRaw(homeDir);
    const idx = list.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error(`user "${id}" tidak ditemukan`);
    list[idx] = { ...list[idx], tokenHash: hashToken(token), revokedAt: null };
    writeUsersRaw(homeDir, list);
    return list[idx];
  });
  return { user, token };
}

export function revokeUser(homeDir: string, id: string): GatewayUser {
  const f = usersFile(homeDir);
  mkdirSync(dirname(f), { recursive: true });
  return withLockSync(f, () => {
    const list = readUsersRaw(homeDir);
    const idx = list.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error(`user "${id}" tidak ditemukan`);
    list[idx] = { ...list[idx], revokedAt: Date.now() };
    writeUsersRaw(homeDir, list);
    return list[idx];
  });
}

export function deleteUser(homeDir: string, id: string): boolean {
  const f = usersFile(homeDir);
  if (!existsSync(f)) return false;
  return withLockSync(f, () => {
    const list = readUsersRaw(homeDir);
    const next = list.filter((u) => u.id !== id);
    if (next.length === list.length) return false;
    writeUsersRaw(homeDir, next);
    return true;
  });
}

export function verifyUserToken(homeDir: string, rawToken: string | undefined): AuthActor | null {
  if (!rawToken) return null;
  const h = hashToken(rawToken.trim());
  for (const u of readUsersRaw(homeDir)) {
    if (u.revokedAt) continue;
    if (sameHex(u.tokenHash, h)) {
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        profile: u.profile,
        scopes: u.scopes,
      };
    }
  }
  return null;
}

/** null = akses ke semua chat (owner); string[] = daftar persis chat_id yang diizinkan */
export function allowedChatIds(actor: AuthActor): string[] | null {
  if (actor.role === "owner") return null;
  const ids: string[] = [];
  if (actor.scopes.personalSpace) ids.push(userChatId(actor.id));
  for (const g of actor.scopes.groups) if (g) ids.push(g);
  return [...new Set(ids)];
}

export function canAccessChat(actor: AuthActor, chatId: string): boolean {
  const allowed = allowedChatIds(actor);
  if (allowed === null) return true;
  return allowed.includes(chatId);
}

/** URI pairing yang langsung bisa dipindai kamera di Pralite Mobile (`mobile/app/connect.tsx`) */
export function buildPairingUri(opts: {
  url: string;
  token: string;
  name?: string;
  cfClientId?: string;
  cfClientSecret?: string;
}): string {
  const u = new URL("pralite://connect");
  u.searchParams.set("url", opts.url.trim().replace(/\/+$/, ""));
  u.searchParams.set("token", opts.token.trim());
  if (opts.name?.trim()) u.searchParams.set("name", opts.name.trim());
  if (opts.cfClientId?.trim()) u.searchParams.set("cfId", opts.cfClientId.trim());
  if (opts.cfClientSecret?.trim()) u.searchParams.set("cfSecret", opts.cfClientSecret.trim());
  return u.toString();
}

export async function renderQrSvg(text: string): Promise<string> {
  return QRCode.toString(text, {
    type: "svg",
    margin: 2,
    width: 240,
    errorCorrectionLevel: "M",
    color: { dark: "#0e0f0f", light: "#ffffff" },
  });
}

export async function renderQrTerminal(text: string): Promise<string> {
  return await (QRCode.toString(text, { type: "utf8" }) as Promise<string>);
}
