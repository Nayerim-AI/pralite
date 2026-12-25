/** Penyimpanan kredensial global: ~/.pralite/auth.json (izin 0600, di luar repo). */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { withLock, withLockSync } from "../filelock.ts";
import { dirname } from "node:path";

export interface ChatgptAuth {
  clientId: string;
  access: string;
  refresh: string;
  idToken?: string;
  expiresAt: number; // epoch ms
  scope: string;
  sub?: string;
  email?: string;
  model?: string;
}

/** server Ollama yang dipakai; `key` hanya untuk Ollama Cloud */
export interface OllamaAuth {
  url: string;
  key?: string;
  /** model default (diganti lewat provider.ollama.model atau pilihan model di dashboard) */
  model: string;
}

export interface GatewayPinAuth {
  hash: string;
  salt: string;
  updatedAt: number;
}

export interface AuthData {
  hostId?: string;
  gatewayPin?: GatewayPinAuth;
  chatgpt?: ChatgptAuth;
  opencodeGo?: { key: string };
  ollama?: OllamaAuth;
  /** opsional; default pakai profil OAuth `ant auth login` */
  claude?: { apiKey?: string };
  /** key pencarian & baca web, diisi dari dashboard (lihat web-keys.ts) */
  web?: { braveKey?: string; jinaKey?: string };
  /** konfigurasi & API key STT voice note (opsional, lihat assistant/stt.ts) */
  stt?: { apiKey?: string; baseUrl?: string; model?: string; language?: string };
  discord?: { token: string };
  telegram?: { token: string };
  /** waktu login terakhir per provider (epoch ms) — lihat stampLogin() */
  loginAt?: Record<string, number>;
}

/**
 * Catat login baru. Proses lain (asisten, worker) membaca auth.json yang sama: jeda karena "login ditolak" dan
 * daftar model yang di-cache sebelum waktu ini dianggap basi, jadi login dari dashboard berlaku tanpa restart.
 */
export function stampLogin(d: AuthData, provider: string) {
  d.loginAt = { ...d.loginAt, [provider]: Date.now() };
}

export class AuthStore {
  constructor(readonly file: string) {}

  /** isi auth.json; file rusak → {} (provider dianggap belum login) — tapi tidak akan ditimpa, lihat update() */
  read(): AuthData {
    try {
      return this.readStrict();
    } catch {
      return {};
    }
  }

  /** seperti read(), tapi JSON rusak = error (supaya kredensial lain tidak terhapus oleh penulisan berikutnya) */
  readStrict(): AuthData {
    if (!existsSync(this.file)) return {};
    const raw = readFileSync(this.file, "utf8");
    if (!raw.trim()) return {};
    try {
      return JSON.parse(raw);
    } catch (e: any) {
      throw new Error(`${this.file} rusak (${e?.message ?? e}) — perbaiki atau pulihkan dari backup; tidak ditimpa supaya kredensial lain tidak hilang`);
    }
  }

  /** tulis atomik (file sementara 0600 → rename): proses mati di tengah tidak meninggalkan auth.json setengah jadi */
  write(data: AuthData) {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch {}
    renameSync(tmp, this.file);
  }

  /** baca-ubah-tulis di bawah kunci file (serve, assistant & CLI bisa menulis bersamaan) */
  update(fn: (d: AuthData) => void) {
    mkdirSync(dirname(this.file), { recursive: true });
    return withLockSync(this.file, () => {
      const d = this.readStrict();
      fn(d);
      this.write(d);
      return d;
    });
  }

  /** jalankan fn (async) sambil memegang kunci auth.json — mis. refresh token yang berotasi */
  locked<T>(fn: () => Promise<T>): Promise<T> {
    mkdirSync(dirname(this.file), { recursive: true });
    return withLock(this.file, fn);
  }

  /** ID host persisten untuk Sign in with ChatGPT (opaque, bukan kredensial). */
  hostId(): string {
    const d = this.read();
    if (d.hostId) return d.hostId;
    const id = `urn:uuid:${crypto.randomUUID()}`;
    this.update((x) => (x.hostId = id));
    return id;
  }
}
