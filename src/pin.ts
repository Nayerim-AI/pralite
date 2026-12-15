/**
 * Autentikasi PIN gateway (terinspirasi Roamgate & 9Router):
 * - PIN (baru: 6–12 digit; lama 4–5 digit tetap diterima) disimpan sebagai hash scrypt di AuthStore (~/.pralite/auth.json).
 * - Session cookie ditandatangani HMAC-SHA256 + versi PIN agar ganti/hapus PIN langsung mencabut sesi lama.
 * - Rate limit per-IP memblokir brute force (429 + Retry-After).
 */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Config } from "./config.ts";
import type { AuthStore, GatewayPinAuth } from "./providers/auth-store.ts";

/** PIN yang diterima saat login (PIN lama 4–5 digit tetap berlaku) */
export const PIN_RE = /^\d{4,12}$/;
/** PIN baru minimal 6 digit: 4 digit terlalu mudah ditebak walau ada rate limit */
export const NEW_PIN_RE = /^\d{6,12}$/;
const SESSION_TTL_MS = 30 * 86_400_000;

export function validatePin(raw: string): string {
  const pin = String(raw ?? "").trim();
  if (!NEW_PIN_RE.test(pin)) throw new Error("PIN harus berupa 6–12 digit angka (0–9)");
  return pin;
}

const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
export const sameText = (a: string, b: string) => sameBytes(Buffer.from(a), Buffer.from(b));
const sha16 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

export function hashPin(raw: string): GatewayPinAuth {
  const pin = validatePin(raw);
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 32).toString("hex");
  return { hash, salt, updatedAt: Date.now() };
}

export function verifyPinRecord(raw: string, rec: GatewayPinAuth): boolean {
  const got = scryptSync(String(raw ?? ""), rec.salt, 32);
  const exp = Buffer.from(rec.hash, "hex");
  return sameBytes(got, exp);
}

export interface PinState {
  enabled: boolean;
  source: "config" | "env" | "store" | null;
  version: string;
  plain?: string;
  record?: GatewayPinAuth;
}

export function resolvePin(cfg: Config, store: AuthStore): PinState {
  const cfgPin = cfg.gateway.pin?.trim();
  if (cfgPin) return { enabled: true, source: "config", version: sha16(`cfg:${cfgPin}`), plain: cfgPin };
  const envPin = process.env.PRALITE_PIN?.trim();
  if (envPin) return { enabled: true, source: "env", version: sha16(`env:${envPin}`), plain: envPin };
  const rec = store.read().gatewayPin;
  if (rec?.hash && rec?.salt) return { enabled: true, source: "store", version: sha16(`${rec.salt}:${rec.hash}`), record: rec };
  return { enabled: false, source: null, version: "none" };
}

export function checkPin(raw: string, state: PinState): boolean {
  const pin = String(raw ?? "").trim();
  if (!state.enabled || !PIN_RE.test(pin)) return false;
  if (state.plain !== undefined) return sameText(pin, state.plain);
  if (state.record) return verifyPinRecord(pin, state.record);
  return false;
}

export function signSessionCookie(secret: string, version: string, ttlMs = SESSION_TTL_MS): string {
  const exp = Date.now() + ttlMs;
  const nonce = randomBytes(12).toString("base64url");
  const payload = `${exp}.${nonce}`;
  const mac = createHmac("sha256", `${secret}:${version}`).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function verifySessionCookie(raw: string | undefined, secret: string, version: string): boolean {
  if (!raw) return false;
  const parts = raw.split(".");
  if (parts.length !== 3) return false;
  const [expStr, nonce, mac] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() >= exp || !nonce || !mac) return false;
  const expected = createHmac("sha256", `${secret}:${version}`).update(`${expStr}.${nonce}`).digest("base64url");
  return sameText(mac, expected);
}

/** Rate limiter per-IP untuk percobaan login (PIN/token). */
export class LoginRateLimiter {
  private entries = new Map<string, { fails: number; blockedUntil: number; lastSeen: number }>();
  /** waktu gagal terakhir lintas IP — penyerang di LAN bisa berganti-ganti alamat */
  private global: number[] = [];
  private globalBlockedUntil = 0;
  constructor(private globalMax = 30, private globalWindowMs = 3_600_000, private globalBlockMs = 15 * 60_000) {}

  check(ip: string, now = Date.now()): number {
    if (this.globalBlockedUntil > now) return Math.ceil((this.globalBlockedUntil - now) / 1000);
    const e = this.entries.get(ip);
    if (!e) return 0;
    if (e.blockedUntil > now) return Math.ceil((e.blockedUntil - now) / 1000);
    if (e.blockedUntil && e.blockedUntil <= now) e.blockedUntil = 0;
    return 0;
  }

  fail(ip: string, now = Date.now()): number {
    if (this.entries.size > 500) {
      for (const [k, v] of this.entries) if (now - v.lastSeen > 3_600_000 && v.blockedUntil <= now) this.entries.delete(k);
    }
    this.global = this.global.filter((t) => now - t < this.globalWindowMs);
    this.global.push(now);
    if (this.global.length >= this.globalMax) {
      this.globalBlockedUntil = now + this.globalBlockMs;
      this.global = [];
      return Math.ceil(this.globalBlockMs / 1000);
    }
    const cur = this.entries.get(ip) ?? { fails: 0, blockedUntil: 0, lastSeen: now };
    cur.fails += 1;
    cur.lastSeen = now;
    if (cur.fails >= 5) {
      const waitSec = cur.fails >= 10 ? 3600 : cur.fails >= 7 ? 300 : 60;
      cur.blockedUntil = now + waitSec * 1000;
      this.entries.set(ip, cur);
      return waitSec;
    }
    this.entries.set(ip, cur);
    return 0;
  }

  ok(ip: string) {
    this.entries.delete(ip);
  }
}
