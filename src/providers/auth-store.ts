/** Penyimpanan kredensial global: ~/.pralite/auth.json (izin 0600, di luar repo). */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  /** opsional; default pakai profil OAuth `ant auth login` */
  claude?: { apiKey?: string };
  discord?: { token: string };
  telegram?: { token: string };
}

export class AuthStore {
  constructor(readonly file: string) {}

  read(): AuthData {
    if (!existsSync(this.file)) return {};
    try {
      return JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return {};
    }
  }

  write(data: AuthData) {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(data, null, 2), { mode: 0o600 });
    try { chmodSync(this.file, 0o600); } catch {}
  }

  update(fn: (d: AuthData) => void) {
    const d = this.read();
    fn(d);
    this.write(d);
    return d;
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
