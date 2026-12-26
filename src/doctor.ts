/**
 * `pralite doctor`: pemeriksaan cepat sebelum/ sesudah deploy — config, DB, kredensial provider (benar-benar
 * dicoba), program pendukung, keamanan gateway, ruang disk, proses asisten. Exit 1 kalau ada yang ✗.
 */
import { existsSync, statfsSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import { openDb } from "./db.ts";
import { AuthStore } from "./providers/auth-store.ts";
import { waLoggedIn } from "./integrations/whatsapp.ts";
import { effectiveWaAllowNumbers } from "./wa-groups.ts";
import { VERSION } from "./version.ts";

type Level = "ok" | "warn" | "fail";
export interface Check {
  level: Level;
  name: string;
  detail: string;
}

const mark: Record<Level, string> = { ok: "✓", warn: "⚠", fail: "✗" };

function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`tidak ada jawaban dalam ${ms / 1000} dtk`)), ms))]);
}

export async function doctor(cfg: Config, opts: { configError?: string; online?: boolean } = {}): Promise<Check[]> {
  const out: Check[] = [];
  const add = (level: Level, name: string, detail: string) => out.push({ level, name, detail });

  add("ok", "versi", `pralite ${VERSION} · bun ${Bun.version} · ${process.platform}/${process.arch}`);

  // config
  if (opts.configError) add("fail", "config", opts.configError);
  else add(cfg.warnings?.length ? "warn" : "ok", "config", cfg.warnings?.length ? cfg.warnings.join("; ") : "valid");

  // DB
  for (const [name, dir] of [["db workspace", cfg.dataDir], ["db asisten", join(cfg.homeDir, "assistant", ".pralite")]] as const) {
    if (!existsSync(join(dir, "pralite.db"))) {
      add(name === "db asisten" ? "warn" : "ok", name, name === "db asisten" ? "belum ada (pralite assistant belum pernah jalan)" : "belum ada (dibuat saat pertama jalan)");
      continue;
    }
    try {
      const db = openDb(dir);
      const r = db.query("PRAGMA quick_check").get() as any;
      const pages = (db.query("PRAGMA page_count").get() as any).page_count;
      const free = (db.query("PRAGMA freelist_count").get() as any).freelist_count;
      const size = (db.query("PRAGMA page_size").get() as any).page_size * pages;
      db.close();
      const okDb = Object.values(r)[0] === "ok";
      add(okDb ? "ok" : "fail", name, `${okDb ? "utuh" : `RUSAK: ${Object.values(r)[0]}`} · ${(size / 1e6).toFixed(1)} MB${free > pages / 4 ? ` (${Math.round((free / pages) * 100)}% kosong — pralite maintenance akan VACUUM)` : ""}`);
    } catch (e: any) {
      add("fail", name, e?.message ?? String(e));
    }
  }

  // disk
  try {
    const st = statfsSync(cfg.dataDir.startsWith(cfg.workspace) && existsSync(cfg.dataDir) ? cfg.dataDir : existsSync(cfg.homeDir) ? cfg.homeDir : ".");
    const freeGb = (st.bavail * st.bsize) / 1e9;
    add(freeGb < 1 ? "fail" : freeGb < 5 ? "warn" : "ok", "disk", `${freeGb.toFixed(1)} GB kosong`);
  } catch {}

  // kredensial & provider
  const store = new AuthStore(cfg.authFile);
  try {
    store.readStrict();
    add("ok", "auth.json", existsSync(cfg.authFile) ? cfg.authFile : "belum ada");
  } catch (e: any) {
    add("fail", "auth.json", e?.message ?? String(e));
  }
  if (opts.online !== false) {
    const { buildProvider } = await import("./providers/index.ts");
    const fp = buildProvider(cfg);
    let anyOk = false;
    for (const p of fp.status()) {
      if (!p.available) {
        add("warn", `provider ${p.name}`, "belum login / tidak terpasang");
        continue;
      }
      const prov = (fp as any).chain?.find((x: any) => x.name === p.name);
      try {
        const models = prov?.listModels ? await timeout(prov.listModels() as Promise<string[]>, 15_000) : [];
        anyOk = true;
        add("ok", `provider ${p.name}`, `terhubung${models.length ? ` · ${models.length} model` : ""}`);
      } catch (e: any) {
        add("fail", `provider ${p.name}`, String(e?.message ?? e).slice(0, 200));
      }
    }
    if (!anyOk) add("fail", "provider", "tidak ada provider yang bisa dipakai — pralite login chatgpt | opencode-go | ollama | claude");
  }

  // program pendukung
  add(Bun.which("git") ? "ok" : "warn", "git", Bun.which("git") ?? "tidak ada (git inspector & pralite update tidak jalan)");
  if (cfg.tools.sandbox === "bwrap") add(Bun.which("bwrap") ? "ok" : "fail", "bwrap", Bun.which("bwrap") ?? "sandbox bwrap dipilih tapi bubblewrap tidak terpasang — shell agen ditolak (apt install bubblewrap)");
  else if (cfg.tools.sandbox === "docker") add(Bun.which("docker") ? "ok" : "fail", "docker", Bun.which("docker") ?? "sandbox docker dipilih tapi docker tidak terpasang");
  else if (cfg.tools.shell) add("warn", "sandbox", "tools.sandbox=none — shell agen jalan langsung di host (disarankan: bwrap)");
  if (cfg.provider.order.includes("claude-code")) add(Bun.which("claude") ? "ok" : "warn", "claude CLI", Bun.which("claude") ?? "tidak terpasang (provider claude-code dilewati)");

  // gateway
  const auth = store.read();
  const exposed = !["127.0.0.1", "localhost", "::1"].includes(cfg.gateway.host ?? "127.0.0.1");
  if (exposed && !auth.gatewayPin) add("warn", "gateway", `listen di ${cfg.gateway.host} tanpa PIN — login pakai token; disarankan: pralite pin set`);
  else add("ok", "gateway", `${cfg.gateway.host ?? "127.0.0.1"}:${cfg.port}${auth.gatewayPin ? " · PIN aktif" : ""}`);
  const tg = process.env.TELEGRAM_BOT_TOKEN ?? auth.telegram?.token;
  add(tg ? (cfg.telegram.allowUsers.length ? "ok" : "warn") : "ok", "telegram", tg ? (cfg.telegram.allowUsers.length ? `allowUsers: ${cfg.telegram.allowUsers.length}` : "token ada tapi telegram.allowUsers kosong — semua pesan ditolak") : "tidak dipakai");
  const wa = cfg.whatsapp?.enabled !== false && waLoggedIn(cfg);
  const waAllow = effectiveWaAllowNumbers(cfg);
  const waN = waAllow.length + (cfg.whatsapp?.allowGroups?.length ?? 0);
  add(wa ? (waN ? "ok" : "warn") : "ok", "whatsapp", wa ? (waN ? `allowNumbers: ${waAllow.length}, allowGroups: ${cfg.whatsapp.allowGroups.length}` : "sudah login tapi whatsapp.allowNumbers/allowGroups kosong — semua pesan ditolak") : "tidak dipakai");
  const dc = process.env.DISCORD_BOT_TOKEN ?? auth.discord?.token;
  add(dc ? (cfg.discord.allowUsers.length ? "ok" : "warn") : "ok", "discord", dc ? (cfg.discord.allowUsers.length ? `allowUsers: ${cfg.discord.allowUsers.length}` : "token ada tapi discord.allowUsers kosong") : "tidak dipakai");

  // proses asisten
  try {
    const dir = join(cfg.homeDir, "assistant", ".pralite");
    if (existsSync(join(dir, "pralite.db"))) {
      const db = openDb(dir);
      const { getChannelState } = await import("./channels.ts");
      const hb = getChannelState(db, "assistant");
      db.close();
      if (hb) {
        const age = Math.round((Date.now() - hb.at) / 1000);
        add(hb.status === "online" && age < 120 ? "ok" : hb.status === "stopped" ? "warn" : "fail", "proses asisten", `${hb.status} · kabar terakhir ${age} dtk lalu`);
      }
    }
  } catch {}

  // systemd
  if (process.platform === "linux") {
    try {
      const { praliteUnits } = await import("./update.ts");
      const units = praliteUnits();
      add(units.length ? "ok" : "warn", "systemd", units.length ? units.map((u) => `${u.unit} (${u.scope})`).join(", ") : "tidak ada unit pralite* — lihat contrib/systemd/ supaya jalan otomatis & restart sendiri");
    } catch {}
  }
  return out;
}

export function formatChecks(checks: Check[]): string {
  const w = Math.max(...checks.map((c) => c.name.length));
  return checks.map((c) => `${mark[c.level]} ${c.name.padEnd(w)}  ${c.detail}`).join("\n");
}
