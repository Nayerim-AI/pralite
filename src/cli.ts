#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.ts";
import { serve } from "./gateway.ts";
import { Harness } from "./harness.ts";
import { AuthStore, stampLogin } from "./providers/auth-store.ts";
import { hashPin, resolvePin } from "./pin.ts";
import { listChatgptModels, loginChatgpt, logoutChatgpt } from "./providers/chatgpt.ts";
import { anthropicConfigDir, hasAnthropicCredentials } from "./providers/claude.ts";
import { Discord } from "./integrations/discord.ts";
import { formatLifecycleShort, formatLifecycleShutdown, formatLifecycleStartup, markLifecycleOnline, markLifecycleStopped, readPreviousLifecycle, sendBestEffort, touchLifecycle } from "./lifecycle.ts";
import { checkGalleryFiles, cloneGalleryItem } from "./themes.ts";
import { VERSION } from "./version.ts";
import { effectiveWaAllowNumbers } from "./wa-groups.ts";
import type { MemoryTarget } from "./memory.ts";

const HELP = `pralite ${VERSION} — agent harness ringan

  pralite version                           tampilkan versi
  pralite whatsnew [versi]                  yang baru di versi ini (atau sejak <versi>)
  pralite update [--dry-run] [--tag] [--restart] [--no-backup]   perbarui kode Pralite (git): branch → fast-forward ke
                                            upstream, detached/--tag → tag rilis terbaru; backup data dulu; --restart = restart
                                            unit systemd pralite* lalu cek hidup lagi
  pralite update --rollback [--restart]     kembalikan kode ke versi sebelum update terakhir

  pralite backup [--out DIR] [--keep 7]      arsip .tar.gz: snapshot DB, ~/.pralite, memori & beads semua workspace
  pralite backup list                       daftar backup
  pralite maintenance                       bersihkan percakapan agen lama (retention.days), arsipkan bead, VACUUM
  pralite doctor [--offline]                cek config, DB, login provider (dicoba sungguhan), sandbox, disk, asisten
  pralite serve [--port 18790] [--host H]   gateway + dashboard + watcher + scheduler (+ bot Discord)
                                            --host selain 127.0.0.1 otomatis pakai token
  pralite login chatgpt                     Sign in with ChatGPT (pakai ChatGPT plan)
  pralite login opencode-go [--key K]       simpan API key OpenCode Go (atau env OPENCODE_API_KEY)
           [--from-opencode]                ambil key dari ~/.local/share/opencode/auth.json
  pralite login ollama [--key K]            Ollama Cloud dengan API key (dari ollama.com/settings/keys)
           [--url http://...:11434]         atau Ollama di server sendiri, tanpa key
  pralite login claude                      OAuth Claude Console (menjalankan: ant auth login)
           [--key sk-ant-...]               atau simpan API key Anthropic
  claude auth login --claudeai              login resmi untuk provider claude-code
  pralite login discord --key <bot-token>   bot Discord (atau env DISCORD_BOT_TOKEN)
  pralite login telegram --key <bot-token>  bot Telegram untuk asisten (atau env TELEGRAM_BOT_TOKEN)
  pralite login whatsapp --phone <nomor-bot>   tautkan nomor WhatsApp (sekunder!) untuk asisten via kode pairing
  pralite logout chatgpt | ollama | claude | discord | telegram | whatsapp
  pralite pin [set [PIN] | clear | status]  atur PIN login dashboard (6–12 digit)
  pralite user [list | add <id> [--name N] [--role member|collaborator|owner] [--groups g1,g2] [--no-personal] [--goals] [--url URL] | update <id> ... | rotate <id> | revoke <id> | delete <id>]
  pralite pair [--url https://...] [--cf-id ID --cf-secret SEC]  cetak URI pairing mobile untuk owner
  pralite model [provider/model | auto]     lihat / ganti model default (mis. opencode-go/kimi-k3)
  pralite model goal <id> <provider/model|default>
  pralite effort [low|medium|high|xhigh|max|default] [--profile <nama>]   lihat / ganti effort default (atau per profile)
  pralite theme [list|use|mod|clone|check|reset]  kelola tema, layout, dan mod dashboard
  pralite providers                       status provider & model

  pralite goal add "<judul>" [--criteria ".."] [--check "<cmd>"] [--budget N] [--budget-usd X]
           [--profile coder|reviewer|researcher|ops|<nama>] [--ringan] [--run]
           --ringan: langsung dikerjakan sekali jalan, tanpa dipecah jadi langkah-langkah
  pralite goal run <id>                     jalankan goal di foreground (tanpa server)
  pralite goal list | pause <id> | resume <id> | cancel <id> [alasan] | budget <id> <token> [--budget-usd X]
  pralite goal profile <id> <profile>

  pralite profile list | show <nama>        profile (bawaan + ~/.pralite/profiles/<nama>/profile.json)
  pralite usage [--days 1] [--source S] [--runs N]  token, cache hit, biaya per model/sumber (workspace + asisten), sisa kuota, riwayat run

  pralite assistant                         asisten pribadi (Telegram + reminder + delegasi), proses terpisah
  pralite chat ["pesan"]                    ngobrol dengan asisten dari terminal (tanpa argumen: mode interaktif)
  pralite workspace list | add [path] [--name N] | rm <nama>   registry proyek untuk delegasi

  pralite cron [list]                       skrip terjadwal di ~/.pralite/scripts; hasilnya dikirim asisten ke chat (tanpa LLM)
  pralite cron add "<nama>" --script <file> --schedule "0 20 * * *" [--to dc:<id> | <id Telegram> | wa:<nomor>@s.whatsapp.net]
  pralite cron run | pause | resume | rm | log <nama|id>      jadwal memakai zona waktu config

  pralite bead list [--status s] | ready | show <id>
  pralite followup add "<catatan>" --in 30m [--goal <id>] [--bead <id>]
  pralite memory [add <target> <teks> | search <query> [--target user|profile|project] [--limit N] | pin <aturan> | pins | unpin <n>] [--profile <nama>]
  pralite kb import <folder> | status | search <query> | read <topik> [bagian] | clear   knowledge base riwayat kerja (folder kurasi berisi Proyek/<Topik>.md)
  pralite status

Opsi global: --workspace <dir> (default: folder sekarang)`;

const { values: o, positionals: a } = parseArgs({
  allowPositionals: true,
  options: {
    workspace: { type: "string", short: "w" },
    port: { type: "string" },
    host: { type: "string" },
    key: { type: "string" },
    phone: { type: "string" },
    "from-opencode": { type: "boolean" },
    pin: { type: "string" },
    role: { type: "string" },
    groups: { type: "string" },
    url: { type: "string" },
    "cf-id": { type: "string" },
    "cf-secret": { type: "string" },
    personal: { type: "boolean" },
    "no-personal": { type: "boolean" },
    goals: { type: "boolean" },
    usage: { type: "boolean" },
    system: { type: "boolean" },
    criteria: { type: "string" },
    check: { type: "string" },
    budget: { type: "string" },
    "budget-usd": { type: "string" },
    profile: { type: "string" },
    name: { type: "string" },
    days: { type: "string" },
    source: { type: "string" },
    runs: { type: "string" },
    target: { type: "string" },
    limit: { type: "string" },
    run: { type: "boolean" },
    ringan: { type: "boolean" },
    status: { type: "string" },
    in: { type: "string" },
    script: { type: "string" },
    schedule: { type: "string" },
    to: { type: "string" },
    goal: { type: "string" },
    bead: { type: "string" },
    help: { type: "boolean", short: "h" },
    "dry-run": { type: "boolean" },
    tag: { type: "boolean" },
    restart: { type: "boolean" },
    rollback: { type: "boolean" },
    "no-backup": { type: "boolean" },
    offline: { type: "boolean" },
    keep: { type: "string" },
    out: { type: "string" },
    version: { type: "boolean", short: "v" },
  },
});

/** config rusak tidak boleh mengunci perintah perbaikan (update/version/doctor): pakai default + tampilkan errornya */
let configError: string | null = null;
const cfg = (() => {
  try {
    return loadConfig(o.workspace ?? process.cwd());
  } catch (e: any) {
    configError = e?.message ?? String(e);
    if (!["version", "update", "whatsnew", "doctor", "backup", undefined].includes(a[0]) && !o.version && !o.help) {
      console.error(`✗ ${configError}`);
      process.exit(2);
    }
    return loadConfig(o.workspace ?? process.cwd(), {}, { ignoreFiles: true });
  }
})();
/** peringatan config dicetak sekali di proses jangka panjang (masuk journald) */
const warnConfig = () => { for (const w of cfg.warnings ?? []) console.error(`⚠ config: ${w}`); };
const store = new AuthStore(cfg.authFile);
const [cmd, sub, ...rest] = a;
// proses jangka panjang: satu promise yang lupa di-catch (provider, Discord, kirim Telegram) tidak boleh
// mematikan gateway/asisten — dicatat ke stderr (journald) lalu jalan terus
if (cmd === "serve" || cmd === "assistant") {
  process.on("unhandledRejection", (e: any) => console.error(`⚠ unhandled rejection: ${e?.stack ?? e}`));
  process.on("uncaughtException", (e: any) => console.error(`⚠ uncaught exception: ${e?.stack ?? e}`));
}

async function update() {
  const { CODE_DIR } = await import("./sysinfo.ts");
  const { applyUpdate, planUpdate, praliteUnits, recordUpdate, releasesBetween, restartUnits, rollbackUpdate } = await import("./update.ts");
  const { whatsNewText } = await import("./whatsnew.ts");
  const short = (c: string) => c.slice(0, 7);
  const histFile = join(cfg.homeDir, "update-history.json");
  const restart = () => {
    const units = praliteUnits();
    if (!units.length) return console.log("Restart semua proses Pralite (serve & assistant) supaya kode baru dipakai.");
    if (!o.restart)
      return console.log(`Restart supaya kode baru dipakai: pralite update --restart, atau\n  ${units.map((u) => (u.scope === "user" ? `systemctl --user restart ${u.unit}` : `sudo systemctl restart ${u.unit}`)).join("\n  ")}`);
    const r = restartUnits(units);
    if (r.ok.length) console.log(`✓ Direstart: ${r.ok.join(", ")}`);
    if (r.failed.length) {
      console.log(`✗ Tidak hidup lagi setelah restart: ${r.failed.join(", ")} — cek: journalctl -u ${r.failed[0]} -n 50 (rollback: pralite update --rollback --restart)`);
      process.exitCode = 1;
    }
    if (r.manual.length) {
      console.log(`Belum bisa direstart otomatis (butuh sudo) — jalankan:\n  ${r.manual.join("\n  ")}`);
      process.exitCode = 1;
    }
  };
  if (o.rollback) {
    try {
      const r = rollbackUpdate(histFile, CODE_DIR);
      console.log(`✓ Kode dikembalikan ke v${r.record.from.version} (${short(r.record.from.commit)})${r.installed ? " · dependensi dipasang ulang" : ""}`);
      if (r.record.backup) console.log(`  Data tidak diubah. Kalau perlu memulihkan data sebelum update: ${r.record.backup} (lihat README → Backup & pulihkan)`);
    } catch (e: any) {
      console.error(`✗ ${e.message}`);
      process.exitCode = 1;
      return;
    }
    return restart();
  }
  let p;
  try {
    p = planUpdate(CODE_DIR, { tag: !!o.tag });
  } catch (e: any) {
    console.error(`✗ ${e.message}`);
    process.exitCode = 1;
    return;
  }
  const where = p.mode === "branch" ? `branch ${p.branch} ← ${p.target}` : `tag rilis ${p.target}`;
  if (p.upToDate) return console.log(`✓ Sudah terbaru: v${p.from.version} (${short(p.from.commit)}, ${where}).`);
  console.log(`Update tersedia (${where}): v${p.from.version} ${short(p.from.commit)} → v${p.to.version} ${short(p.to.commit)} · ${p.behind} commit baru`);
  if (o["dry-run"]) return console.log("Jalankan `pralite update` untuk memasang.");
  // snapshot data dulu: migrasi DB versi baru tidak bisa dibatalkan dengan rollback kode saja
  let snapshot: string | undefined;
  if (!o["no-backup"]) {
    try {
      const { backup } = await import("./backup.ts");
      const { listWorkspaces } = await import("./assistant/workspaces.ts");
      let workspaces: Record<string, string> = {};
      try { workspaces = listWorkspaces(cfg); } catch {}
      snapshot = backup(cfg, { workspaces, label: `pre-${p.from.version}`, keep: Number(o.keep ?? 7) }).file;
      console.log(`✓ Backup sebelum update: ${snapshot}`);
    } catch (e: any) {
      console.error(`✗ backup sebelum update gagal: ${e.message} — update dibatalkan (lewati dengan --no-backup)`);
      process.exitCode = 1;
      return;
    }
  }
  let installed = false;
  try {
    installed = applyUpdate(p).installed;
  } catch (e: any) {
    console.error(`✗ ${e.message}`);
    process.exitCode = 1;
    return;
  }
  try {
    recordUpdate(histFile, { at: new Date().toISOString(), dir: CODE_DIR, mode: p.mode, ...(p.branch ? { branch: p.branch } : {}), from: p.from, to: p.to, ...(snapshot ? { backup: snapshot } : {}) });
  } catch {}
  console.log(`✓ Kode diperbarui ke v${p.to.version} (${short(p.to.commit)})${installed ? " · dependensi dipasang ulang (bun install)" : ""} · batalkan: pralite update --rollback`);
  if (p.to.version !== p.from.version) {
    const rel = releasesBetween(CODE_DIR, p.from.version, p.to.version);
    if (rel.length) console.log(`\n${whatsNewText(rel, 6000)}\n`);
  }
  restart();
}

async function main() {
  if (o.version || cmd === "version") return console.log(`pralite ${VERSION}`);
  if (cmd === "whatsnew") {
    const { whatsNew, whatsNewText } = await import("./whatsnew.ts");
    return console.log(whatsNewText(whatsNew({ since: sub, limit: sub ? 20 : 1 }).releases, 20_000));
  }
  if (cmd === "update") return update();
  if (!cmd || o.help) return console.log(HELP);
  if (cmd === "backup") {
    const { backup, backupDir, listBackups } = await import("./backup.ts");
    if (sub === "list") return console.log(listBackups(o.out ?? backupDir(cfg)).join("\n") || "(belum ada backup)");
    const { listWorkspaces } = await import("./assistant/workspaces.ts");
    let workspaces: Record<string, string> = {};
    try { workspaces = listWorkspaces(cfg); } catch {}
    const r = backup(cfg, { out: o.out, keep: o.keep ? Number(o.keep) : undefined, workspaces });
    console.log(`✓ ${r.file} (${(r.bytes / 1e6).toFixed(1)} MB) · workspace: ${r.workspaces.length}${r.removed.length ? ` · ${r.removed.length} backup lama dihapus` : ""}`);
    return console.log("  Berisi kredensial (auth.json) — simpan di tempat aman. Pulihkan: lihat README → Backup & pulihkan.");
  }
  if (cmd === "maintenance") {
    const { maintain } = await import("./maintenance.ts");
    const hm = new Harness(cfg);
    try {
      const r = maintain(hm);
      return console.log(`✓ perawatan: ${r.messages} pesan agen lama dihapus · ${r.outbox} outbox · ${r.archived} bead diarsipkan · ${r.vacuumed ? "DB dipadatkan (VACUUM)" : "VACUUM tidak perlu"}`);
    } finally {
      hm.db.close();
    }
  }
  if (cmd === "doctor") {
    const { doctor, formatChecks } = await import("./doctor.ts");
    const checks = await doctor(cfg, { configError: configError ?? undefined, online: !o.offline });
    console.log(formatChecks(checks));
    if (checks.some((c) => c.level === "fail")) process.exitCode = 1;
    return;
  }

  if (cmd === "login") {
    if (sub === "chatgpt") {
      const r = await loginChatgpt(store);
      return console.log(`✓ ChatGPT login${r.email ? ` sebagai ${r.email}` : ""}. Model default: ${r.model ?? "(tidak terdeteksi)"}`);
    }
    if (sub === "opencode-go") {
      let key = o.key;
      if (o["from-opencode"]) {
        const f = join(homedir(), ".local", "share", "opencode", "auth.json");
        key = existsSync(f) ? JSON.parse(readFileSync(f, "utf8"))["opencode-go"]?.key : undefined;
        if (!key) throw new Error("key opencode-go tidak ditemukan di auth.json opencode");
      }
      key ??= prompt("API key OpenCode Go:") ?? undefined;
      if (!key) throw new Error("key kosong");
      store.update((d) => ((d.opencodeGo = { key: key! }), stampLogin(d, "opencode-go")));
      return console.log("✓ key OpenCode Go disimpan di", cfg.authFile);
    }
    if (sub === "ollama") {
      const { connectOllama } = await import("./providers/ollama.ts");
      const raw = o.url ?? o.key ?? prompt("API key Ollama Cloud, atau alamat server Ollama (mis. http://127.0.0.1:11434):") ?? "";
      if (!raw.trim()) throw new Error("alamat / key kosong");
      const r = await connectOllama(raw, store.read().ollama);
      store.update((d) => ((d.ollama = r.auth), stampLogin(d, "ollama")));
      if (r.warning) console.log(`⚠ ${r.warning}`);
      return console.log(`✓ Ollama tersambung ke ${r.auth.url}. Model default: ${cfg.provider.ollama.model || r.auth.model} (ganti: pralite model ollama/<model>)`);
    }
    if (sub === "claude") return loginClaude();
    if (sub === "discord") {
      const token = o.key ?? prompt("Token bot Discord:") ?? "";
      if (!token) throw new Error("token kosong");
      store.update((d) => (d.discord = { token }));
      return console.log("✓ token bot Discord disimpan. Set discord.channelId & discord.allowUsers di pralite.config.json");
    }
    if (sub === "telegram") {
      const token = o.key ?? prompt("Token bot Telegram (dari @BotFather):") ?? "";
      if (!token) throw new Error("token kosong");
      store.update((d) => (d.telegram = { token }));
      return console.log(`✓ token bot Telegram disimpan. Isi telegram.allowUsers (ID user Telegram kamu) di ${join(cfg.homeDir, "config.json")}, lalu: pralite assistant`);
    }
  }
  if (cmd === "login" && sub === "whatsapp") {
    const { loginWhatsApp } = await import("./integrations/whatsapp.ts");
    const phone = o.phone ?? prompt("Nomor WhatsApp bot (format 628…):") ?? "";
    const who = await loginWhatsApp(cfg, phone);
    console.log(`✓ WhatsApp tertaut sebagai ${who}. Isi whatsapp.allowNumbers (nomor kamu, mis. ["628…"]) di ${join(cfg.homeDir, "config.json")}, lalu restart: pralite assistant`);
    return process.exit(0);
  }
  if (cmd === "logout" && sub === "whatsapp") {
    const { waLogout } = await import("./integrations/whatsapp.ts");
    waLogout(cfg);
    return console.log("✓ logout whatsapp (sesi lokal dihapus; hapus juga perangkat tertaut di HP kalau masih ada)");
  }
  if (cmd === "logout" && sub === "telegram") return (store.update((d) => delete d.telegram), console.log("✓ logout telegram"));

  if (cmd === "workspace") {
    const { addWorkspace, listWorkspaces, removeWorkspace } = await import("./assistant/workspaces.ts");
    if (sub === "add") {
      const w = addWorkspace(cfg, rest[0] ?? cfg.workspace, o.name);
      return console.log(`✓ workspace ${w.name} → ${w.path}`);
    }
    if (sub === "rm") return (removeWorkspace(cfg, rest[0]), console.log("✓ dihapus"));
    const all = listWorkspaces(cfg);
    return console.table(Object.entries(all).map(([name, path]) => ({ name, path })));
  }

  if (cmd === "cron") return cronCommand();

  if (cmd === "profile") {
    const { listProfiles, loadProfile, profileDir } = await import("./profiles.ts");
    if (sub === "show") {
      const p = loadProfile(cfg, rest[0] ?? cfg.goal.defaultProfile);
      console.log(JSON.stringify(p, null, 2));
      return console.log(`(timpa/ubah: ${join(profileDir(cfg, p.name), "profile.json")})`);
    }
    return console.table(listProfiles(cfg).map((p) => ({ name: p.name, mode: p.mode, tools: p.tools ? p.tools.length : "semua", model: p.models?.main ?? "default", description: p.description })));
  }

  if (cmd === "kb") {
    const { KnowledgeBase } = await import("./kb.ts");
    const kb = new KnowledgeBase(cfg);
    if (sub === "import") {
      if (!rest[0]) throw new Error("pakai: pralite kb import <folder>");
      const r = kb.import(rest[0]);
      console.log(`✓ ${r.topics} topik diimpor ke ${kb.dir}${r.extras.length ? ` (+ ${r.extras.join(", ")})` : ""}`);
      if (r.redacted) console.log(`⚠ ${r.redacted} baris disensor karena tampak berisi kredensial — periksa catatan sumbernya.`);
      if (r.skipped.length) console.log(`dilewati (kosong/duplikat): ${r.skipped.join(", ")}`);
      return;
    }
    if (sub === "clear") return (kb.clear(), console.log("✓ knowledge base dihapus"));
    if (sub === "search") {
      const hits = kb.search(rest.join(" "), Number(o.limit ?? 6));
      return console.log(hits.length ? hits.map((x) => `[${x.topik} › ${x.bagian}] ${x.cuplikan}`).join("\n\n") : "(tidak ditemukan)");
    }
    if (sub === "read") return console.log(kb.read(rest[0] ?? "", rest.slice(1).join(" ") || undefined));
    const idx = kb.index();
    if (!idx) return console.log("Knowledge base belum diimpor. Pakai: pralite kb import <folder>");
    const ws = kb.workspaceTopic();
    console.log(`${idx.topics.length} topik · diimpor ${idx.importedAt} dari ${idx.source}${ws ? `\nworkspace ini → ${ws.topik}` : ""}`);
    return console.table(idx.topics.map((t) => ({ topik: t.topik, periode: t.periode ?? "", sumber: t.sumber ?? "" })));
  }
  if (cmd === "assistant" || cmd === "chat") return runAssistant(cmd);
  if (cmd === "logout" && sub === "chatgpt") return (await logoutChatgpt(store), console.log("✓ logout"));
  if (cmd === "logout" && sub === "ollama") return (store.update((d) => delete d.ollama), console.log("✓ logout ollama"));
  if (cmd === "logout" && sub === "discord") return (store.update((d) => delete d.discord), console.log("✓ logout discord"));
  if (cmd === "logout" && sub === "claude") {
    store.update((d) => delete d.claude);
    if (Bun.which("ant")) await Bun.spawn(["ant", "auth", "logout"], { stdio: ["inherit", "inherit", "inherit"] }).exited;
    return console.log("✓ logout claude");
  }
  if (cmd === "pin") {
    if (sub === "set") {
      const raw = o.pin ?? rest[0] ?? prompt("Masukkan PIN baru (6–12 digit):") ?? "";
      const rec = hashPin(raw);
      store.update((d) => (d.gatewayPin = rec));
      return console.log("✓ PIN login dashboard disimpan di", cfg.authFile, "(semua sesi PIN lama otomatis dicabut)");
    }
    if (sub === "clear" || sub === "off") {
      store.update((d) => { delete d.gatewayPin; });
      return console.log("✓ PIN login dashboard dihapus");
    }
    const st = resolvePin(cfg, store);
    return console.log(st.enabled ? `✓ PIN aktif (sumber: ${st.source})` : "✗ PIN belum diatur — jalankan: pralite pin set");
  }
  if (cmd === "user") {
    const { buildPairingUri, createUser, deleteUser, listUsers, revokeUser, rotateUserToken, updateUser } = await import("./users.ts");
    const parseGroups = (v?: string) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : undefined);
    if (sub === "add") {
      const id = rest[0] ?? "";
      const role = (o.role as any) || "member";
      const { user, token } = createUser(cfg.homeDir, {
        id,
        name: o.name,
        role,
        profile: o.profile,
        scopes: {
          ...(o["no-personal"] ? { personalSpace: false } : {}),
          ...(parseGroups(o.groups) ? { groups: parseGroups(o.groups) } : {}),
          ...(o.goals ? { goals: true } : {}),
          ...(o.usage ? { usage: true } : {}),
          ...(o.system ? { system: true } : {}),
        },
      });
      console.log(`✓ user "${user.id}" (${user.role}) dibuat · profile=${user.profile}`);
      console.log(`  token (simpan sekarang, tidak ditampilkan lagi): ${token}`);
      if (o.url) {
        const uri = buildPairingUri({ url: o.url, token, name: user.name, cfClientId: o["cf-id"], cfClientSecret: o["cf-secret"] });
        console.log(`  pairing URI: ${uri}`);
      }
      return;
    }
    if (sub === "update") {
      const id = rest[0] ?? "";
      const u = updateUser(cfg.homeDir, id, {
        name: o.name,
        role: o.role as any,
        profile: o.profile,
        scopes: {
          ...(o.personal ? { personalSpace: true } : o["no-personal"] ? { personalSpace: false } : {}),
          ...(o.groups !== undefined ? { groups: parseGroups(o.groups) ?? [] } : {}),
          ...(o.goals ? { goals: true } : {}),
          ...(o.usage ? { usage: true } : {}),
          ...(o.system ? { system: true } : {}),
        },
      });
      return console.log(`✓ user "${u.id}" diperbarui:`, JSON.stringify(u.scopes));
    }
    if (sub === "rotate") {
      const { user, token } = rotateUserToken(cfg.homeDir, rest[0] ?? "");
      console.log(`✓ token baru untuk "${user.id}": ${token}`);
      if (o.url) console.log(`  pairing URI: ${buildPairingUri({ url: o.url, token, name: user.name, cfClientId: o["cf-id"], cfClientSecret: o["cf-secret"] })}`);
      return;
    }
    if (sub === "revoke") {
      const u = revokeUser(cfg.homeDir, rest[0] ?? "");
      return console.log(`✓ akses user "${u.id}" dicabut`);
    }
    if (sub === "delete" || sub === "rm") {
      const ok = deleteUser(cfg.homeDir, rest[0] ?? "");
      return console.log(ok ? `✓ user "${rest[0]}" dihapus` : `✗ user "${rest[0]}" tidak ditemukan`);
    }
    const users = listUsers(cfg.homeDir);
    if (!users.length) return console.log("Belum ada user tambahan. Buat dengan: pralite user add <id> --groups <wa-group-id> --url https://...");
    return console.table(
      users.map((u) => ({
        id: u.id,
        name: u.name,
        role: u.role,
        profile: u.profile,
        personal: u.scopes.personalSpace,
        groups: u.scopes.groups.join(","),
        goals: u.scopes.goals,
        status: u.revokedAt ? "revoked" : "aktif",
      })),
    );
  }
  if (cmd === "pair") {
    const { buildPairingUri, renderQrTerminal } = await import("./users.ts");
    const { gatewayToken } = await import("./gateway.ts");
    const h0 = new Harness(cfg);
    const tok = gatewayToken(h0, "0.0.0.0") ?? "";
    const url = o.url ?? rest[0] ?? `http://127.0.0.1:${cfg.port}`;
    const uri = buildPairingUri({ url, token: tok, name: o.name ?? "Pralite Owner", cfClientId: o["cf-id"], cfClientSecret: o["cf-secret"] });
    console.log("Pairing URI (scan QR / paste ke Pralite Mobile):\n");
    console.log(await renderQrTerminal(uri));
    console.log(uri);
    return;
  }

  const h = new Harness(cfg);

  if (cmd === "providers") {
    console.table(h.provider.status().map(({ cooldownUntil, ...p }) => p));
    const c = store.read().chatgpt;
    if (c) {
      try { console.log("Model ChatGPT tersedia:", (await listChatgptModels(c.access)).join(", ")); } catch {}
    }
    return;
  }

  if (cmd === "effort") {
    const { parseEffort } = await import("./providers/index.ts");
    if (o.profile) {
      if (!sub) return console.log(`effort profile ${o.profile}: ${(await import("./profiles.ts")).loadProfile(cfg, o.profile).effort ?? "(ikut default)"}`);
      const { updateProfileModels } = await import("./profiles.ts");
      const p = updateProfileModels(cfg, o.profile, { effort: sub });
      return console.log(`✓ effort profile ${p.name}: ${p.effort ?? "(ikut default)"}`);
    }
    if (sub) {
      h.setEffort(parseEffort(sub));
      return console.log(`✓ effort default: ${h.state().effort ?? "ikut masing-masing provider"}`);
    }
    console.log(`default: ${h.state().effort ?? "ikut masing-masing provider"}`);
    const pc = cfg.provider;
    return console.log(`provider: claude=${pc.claude.effort} · claude-code=${pc.claudeCode.effort ?? "-"} · chatgpt=${pc.chatgpt.effort ?? "-"} · opencode-go=${pc.opencodeGo.effort ?? "-"} · ollama=${pc.ollama.effort ?? "-"}`);
  }

  if (cmd === "model") {
    const { parsePick } = await import("./providers/index.ts");
    if (sub === "goal") {
      h.goals.setModel(rest[0], rest[1] && rest[1] !== "default" ? rest[1] : null);
      return console.log(`✓ model goal ${rest[0]}: ${rest[1] && rest[1] !== "default" ? rest[1] : "(ikut default)"}`);
    }
    if (sub) {
      h.setModel(sub === "auto" ? undefined : parsePick(sub));
      return console.log(`✓ model default: ${sub === "auto" ? "otomatis (urutan failover)" : sub}`);
    }
    console.log(`default: ${h.state().model ?? "otomatis"}`);
    for (const p of await h.provider.models())
      console.log(`${p.available ? "✓" : "✗"} ${p.provider}: ${p.models.join(", ") || "(belum login)"}${p.error ? `  [${p.error}]` : ""}`);
    return;
  }

  if (cmd === "serve") {
    const { sendTelegramMessage } = await import("./integrations/telegram.ts");
    const lifecycleStartedAt = Date.now();
    const lifecyclePrev = readPreviousLifecycle(h.db, "gateway", lifecycleStartedAt);
    markLifecycleOnline(h.db, "gateway", lifecycleStartedAt);
    const lifecycleHeartbeat = setInterval(() => touchLifecycle(h.db, "gateway"), 30_000);
    warnConfig();
    (await import("./events.ts")).Bus.logToStderr = true;
    h.start();
    try {
      const { addWorkspace } = await import("./assistant/workspaces.ts");
      addWorkspace(cfg, cfg.workspace);
    } catch {}
    const s = serve(h, o.port ? Number(o.port) : cfg.port, o.host ?? cfg.gateway.host);
    const shown = s.hostname === "0.0.0.0" || s.hostname === "::" ? "<ip-mesin>" : s.hostname;
    // token hanya dicetak ke terminal interaktif — di systemd/docker stdout masuk log (journalctl) dan token jadi bocor
    const showToken = !!s.token && !!process.stdout.isTTY;
    console.log(`pralite jalan → http://${shown}:${s.port}/${showToken ? `?token=${s.token}` : ""}  (workspace ${cfg.workspace})`);
    if (s.token && !showToken && !s.pinEnabled()) console.log(`  token akses tidak dicetak ke log — ambil dari ${join(cfg.dataDir, "gateway-token")} (atau gateway.token / PRALITE_TOKEN)`);
    if (s.pinEnabled()) console.log(`  login PIN aktif → http://${shown}:${s.port}/login  (nonaktifkan: pralite pin clear)`);
    else if (s.token) console.log("  login: token atau atur PIN lewat `bun src/cli.ts pin set`. Token: " + join(cfg.dataDir, "gateway-token"));
    const dtoken = process.env.DISCORD_BOT_TOKEN ?? store.read().discord?.token;
    let discord: Discord | undefined;
    if (dtoken) {
      discord = new Discord(h, dtoken);
      discord.start();
      console.log(`discord: aktif${cfg.discord.channelId ? ` (channel ${cfg.discord.channelId})` : " (belum ada channelId → hanya DM)"}${cfg.discord.allowUsers.length ? "" : " — PERINGATAN: discord.allowUsers kosong, semua perintah ditolak"}`);
    }
    console.log(`provider: ${h.provider.status().map((p) => `${p.name}${p.available ? "✓" : "✗"}`).join(" ")}`);
    // notif lifecycle gateway: Telegram ke telegram.allowUsers (kirim langsung, proses ini tidak polling)
    // + Discord ke discord.channelId mengikuti discord.notify — penerima mengikuti setting yang ada
    const lifecycleSinks = (text: string) => {
      const sinks: Array<() => Promise<unknown>> = [];
      const tgToken = process.env.TELEGRAM_BOT_TOKEN ?? store.read().telegram?.token;
      if (tgToken && cfg.telegram.notifyLifecycle !== false) {
        for (const chatId of new Set(cfg.telegram.allowUsers)) sinks.push(() => sendTelegramMessage(tgToken, chatId, text));
      }
      if (discord && cfg.discord.notify && cfg.discord.channelId) {
        const ch = cfg.discord.channelId;
        const d = discord;
        sinks.push(() => d.send(ch, text));
      }
      return sinks;
    };
    void sendBestEffort(lifecycleSinks(formatLifecycleStartup({
      kind: "gateway",
      at: lifecycleStartedAt,
      tz: cfg.timezone,
      prev: lifecyclePrev,
      workspace: cfg.workspace,
      dashboardUrl: shown === "<ip-mesin>" ? undefined : `http://${shown}:${s.port}/`,
    })));
    // peringatan operasional (provider ditolak, semua provider gagal, batas harian, asisten mati) → Telegram/Discord
    const { alertDue, alertFor } = await import("./alerts.ts");
    h.bus.on((e) => {
      const al = alertFor(e);
      if (al && alertDue(h.db, al.key, Date.now(), al.every)) void sendBestEffort(lifecycleSinks(al.text));
    });
    const { getChannelState } = await import("./channels.ts");
    const { assistantDb } = await import("./monitor.ts");
    let asstDown = false;
    const asstWatch = setInterval(() => {
      try {
        const hb = getChannelState(assistantDb(h), "assistant");
        if (!hb || hb.status === "stopped") return void (asstDown = false); // tidak dipakai / dimatikan sengaja
        const age = Date.now() - hb.at;
        if (age > 5 * 60_000 && !asstDown) {
          asstDown = true;
          h.bus.emit("assistant.down", {}, { age_min: Math.round(age / 60_000) });
        } else if (age < 120_000) asstDown = false;
      } catch {}
    }, 60_000);
    let byeStarted = false;
    const bye = async (signal: string) => {
      if (byeStarted) return;
      byeStarted = true;
      clearInterval(lifecycleHeartbeat);
      clearInterval(asstWatch);
      markLifecycleStopped(h.db, "gateway", lifecycleStartedAt, signal);
      await sendBestEffort(lifecycleSinks(formatLifecycleShutdown({
        kind: "gateway",
        at: Date.now(),
        tz: cfg.timezone,
        startedAt: lifecycleStartedAt,
        signal,
        workspace: cfg.workspace,
      })));
      discord?.stop();
      h.stop();
      s.logins.close();
      s.stop();
      process.exit(0);
    };
    process.on("SIGINT", () => void bye("SIGINT"));
    process.on("SIGTERM", () => void bye("SIGTERM"));
    return new Promise(() => {});
  }

  if (cmd === "goal") {
    if (sub === "add") {
      const title = rest.join(" ");
      if (!title) throw new Error('judul wajib: pralite goal add "..."');
      const g = h.goals.create({
        title, criteria: o.criteria, check_cmd: o.check, profile: o.profile,
        budget_tokens: o.budget ? Number(o.budget) : undefined, budget_usd: o["budget-usd"] ? Number(o["budget-usd"]) : undefined,
        light: o.ringan,
      });
      console.log(`✓ goal ${g.id} (epic ${g.epic_id}, profile ${g.profile}) dibuat.`);
      if (o.run) return runForeground(h, g.id);
      return console.log("Server (pralite serve) akan mengambilnya otomatis, atau: pralite goal run", g.id);
    }
    if (sub === "run") return runForeground(h, rest[0]);
    if (sub === "pause") return (h.goals.pause(rest[0]), console.log("paused"));
    if (sub === "cancel") return (h.goals.cancel(rest[0], rest.slice(1).join(" ") || undefined), console.log(`✓ goal ${rest[0]} dibatalkan`));
    if (sub === "resume") {
      if (h.goals.get(rest[0])?.status === "cancelled") throw new Error(`goal ${rest[0]} sudah dibatalkan — buat goal baru`);
      h.db.query("UPDATE goals SET status='active' WHERE id=?").run(rest[0]);
      return runForeground(h, rest[0]);
    }
    if (sub === "budget") return (h.goals.setBudget(rest[0], Number(rest[1]), o["budget-usd"] ? Number(o["budget-usd"]) : undefined), console.log("ok"));
    if (sub === "profile") return (h.goals.setProfile(rest[0], rest[1]), console.log(`✓ profile ${rest[0]}: ${rest[1]}`));
    return console.table(h.goals.list().map((g) => ({ id: g.id, status: g.status, profile: g.profile ?? "-", title: g.title.slice(0, 40), progress: `${h.beads.progress(g.epic_id).closed}/${h.beads.progress(g.epic_id).total}`, tokens: `${g.used_tokens}/${g.budget_tokens}`, usd: g.used_cost_usd ? g.used_cost_usd.toFixed(3) : "-" })));
  }

  if (cmd === "bead") {
    if (sub === "show") return console.log(JSON.stringify(h.beads.must(rest[0]), null, 2));
    const list = sub === "ready" ? h.beads.ready() : h.beads.all().filter((b) => !o.status || b.status === o.status);
    return console.table(list.map((b) => ({ id: b.id, status: b.status, p: b.priority, type: b.issue_type, title: b.title.slice(0, 50) })));
  }

  if (cmd === "followup" && sub === "add") {
    const { parseWhen } = await import("./followups.ts");
    const f = h.followups.schedule({ dueAt: parseWhen(o.in ?? "15m", cfg.timezone), note: rest.join(" "), goalId: o.goal, beadId: o.bead, by: "user" });
    return console.log(`✓ follow-up ${f.id} pada ${new Date(f.due_at).toLocaleString()}`);
  }

  if (cmd === "memory") {
    const m = h.memory.forProfile(o.profile ?? cfg.goal.defaultProfile);
    if (sub === "add") return console.log(m.add(rest[0], rest.slice(1).join(" ")));
    if (sub === "search") {
      const target = o.target === undefined ? undefined : String(o.target) as MemoryTarget;
      const hits = m.search(rest.join(" "), target, Number(o.limit ?? 5));
      return console.log(hits.length ? JSON.stringify(hits, null, 2) : "(tidak ditemukan)");
    }
    if (sub === "pin") return console.log(`Instruksi dipin (${m.pin(rest.join(" "))} total).`);
    if (sub === "pins") return console.log(m.standingEntries().map((entry, i) => `${i + 1}. ${entry}`).join("\n") || "(kosong)");
    if (sub === "unpin") return console.log(`Instruksi tersisa: ${m.unpin(Number(rest[0]))}.`);
    return console.log(m.render());
  }

  if (cmd === "usage") {
    const { usageReport, usageText, usageRuns, shortNum } = await import("./usage.ts");
    const { providerQuotas, quotaText } = await import("./providers/quota.ts");
    const r = usageReport(h, { days: Number(o.days ?? 1), source: o.source });
    console.log(usageText(r));
    const quota = quotaText(await providerQuotas(h), cfg.timezone);
    if (quota) console.log(`\n⏳ Sisa kuota:\n${quota}\n`);
    if (r.byKind.length) console.table(r.byKind.map((k) => ({ jenis: k.kind, tujuan: k.purpose, panggilan: k.calls, token: shortNum(k.tokens), usd: k.cost.toFixed(4) })));
    if (o.runs) console.table(usageRuns(h, { days: Number(o.days ?? 1), source: o.source, limit: Number(o.runs) || 20 }).map((x) => ({ waktu: x.last_at.slice(0, 16), sumber: x.source, jenis: x.kind, model: `${x.provider}/${x.model}`, panggilan: x.calls, token: shortNum(x.tin + x.tout + x.tcr + x.tcw), usd: x.cost.toFixed(4) })));
    const u = h.usageSince(Date.now() - Number(o.days ?? 1) * 864e5);
    if (u.byTool.length) console.table(u.byTool);
    return;
  }

  if (cmd === "theme" || cmd === "look") {
    const { catalog, settings, resolved } = h.look();
    if (!sub || sub === "status") {
      console.log(`layout: ${resolved.layoutId} (${resolved.layoutTitle}) · surface: ${resolved.surface} · appearance: ${resolved.appearance}`);
      console.log(`theme: dark=${resolved.variants.dark.themeId} · light=${resolved.variants.light.themeId}${settings.theme ? " (override)" : ""}`);
      console.log(`mods aktif: ${resolved.enabledMods.map((m) => m.id).join(", ") || "(tidak ada)"}`);
      if (resolved.warnings.length) console.log("peringatan:", resolved.warnings.join(" | "));
      if (resolved.errors.length) console.log("error file:", resolved.errors.map((e) => `${e.file}: ${e.error}`).join("\n"));
      return;
    }
    if (sub === "list") {
      console.log("LAYOUTS:");
      console.table(catalog.layouts.map((l) => ({ id: l.id, title: l.title, surface: l.look?.surface ?? "flat", source: l.source, active: l.id === resolved.layoutId })));
      console.log("THEMES:");
      console.table(catalog.themes.map((t) => ({ id: t.id, title: t.title, bg: t.background, source: t.source })));
      console.log("MODS:");
      const on = new Set(resolved.enabledMods.map((m) => m.id));
      console.table(catalog.mods.map((m) => ({ id: m.id, title: m.title, slot: m.slot, source: m.source, enabled: on.has(m.id) })));
      return;
    }
    if (sub === "use") {
      const target = rest[0];
      if (!target) throw new Error("pakai: pralite theme use <layout-atau-tema-id>");
      const isLayout = catalog.layouts.some((l) => l.id === target);
      const isTheme = catalog.themes.some((t) => t.id === target);
      if (isLayout) {
        const res = h.updateLook({ layout: target });
        return console.log(`✓ layout aktif: ${res.resolved.layoutId} (${res.resolved.layoutTitle})`);
      }
      if (isTheme) {
        const res = h.updateLook({ theme: target });
        return console.log(`✓ tema override: ${target} (layout: ${res.resolved.layoutId})`);
      }
      throw new Error(`layout atau tema "${target}" tidak ditemukan`);
    }
    if (sub === "mod") {
      const action = rest[0];
      const modId = rest[1];
      if (!["on", "off"].includes(action ?? "") || !modId) throw new Error("pakai: pralite theme mod <on|off> <id>");
      if (!catalog.mods.some((m) => m.id === modId)) throw new Error(`mod "${modId}" tidak ditemukan`);
      const cur = new Set(settings.enabledMods ?? []);
      if (action === "on") cur.add(modId); else cur.delete(modId);
      h.updateLook({ enabledMods: [...cur] });
      return console.log(`✓ mod ${modId}: ${action}`);
    }
    if (sub === "clone") {
      const [kind, id, as] = rest;
      if (kind !== "theme" && kind !== "layout" && kind !== "mod") throw new Error("pakai: pralite theme clone <theme|layout|mod> <id> [nama-baru]");
      if (!id) throw new Error("id wajib diisi");
      const res = cloneGalleryItem(h.lookDirs(), { kind, id, as, scope: "workspace" });
      h.notifyLookChanged("cli");
      return console.log(`✓ diduplikat ke ${res.file} (id: ${res.id})`);
    }
    if (sub === "reset") {
      h.updateLook({ op: "reset" });
      return console.log("✓ tampilan dikembalikan ke default (pralite)");
    }
    if (sub === "check") {
      const chk = checkGalleryFiles(h.lookDirs());
      console.log(`✓ diperiksa: ${chk.counts.layouts} layout, ${chk.counts.themes} tema, ${chk.counts.mods} mod`);
      if (!chk.ok) {
        for (const e of chk.errors) console.error(`✗ [${e.kind}] ${e.file}: ${e.error}`);
        process.exitCode = 1;
      }
      return;
    }
    throw new Error(`subperintah theme tidak dikenal: ${sub}`);
  }

  if (cmd === "status") {
    const s = h.state();
    console.log(`workspace ${s.workspace}`);
    console.table(s.providers.map(({ cooldownUntil, ...p }) => p));
    console.table(s.goals.map((g) => ({ id: g.id, status: g.status, progress: `${g.progress.closed}/${g.progress.total}`, title: g.title.slice(0, 40) })));
    return;
  }
  console.log(HELP);
}

/** Asisten pribadi: `pralite assistant` (Telegram) atau `pralite chat` (terminal). */
async function cronCommand() {
  const { Crons, scriptsDir } = await import("./assistant/crons.ts");
  const { describeCron } = await import("./cron-expr.ts");
  const { assistantHome } = await import("./assistant/assistant.ts");
  const { CHAT_ID_RE } = await import("./monitor.ts");
  const { openDb } = await import("./db.ts");
  const { fmtLocal } = await import("./time.ts");
  const acfg = loadConfig(assistantHome(cfg), { homeDir: cfg.homeDir });
  const crons = new Crons(openDb(acfg.dataDir), acfg);
  const tz = acfg.timezone;
  const ref = rest.join(" ");
  const when = (c: { enabled: number; next_at: number | null }) => (c.enabled && c.next_at ? `${fmtLocal(c.next_at, tz)} (${tz})` : "dijeda");
  if (sub === "add") {
    if (!ref || !o.script || !o.schedule) throw new Error('pakai: pralite cron add "<nama>" --script <file di ' + scriptsDir(acfg) + '> --schedule "0 20 * * *" [--to <chat>]');
    if (o.to && !CHAT_ID_RE.test(o.to)) throw new Error(`tujuan "${o.to}" tidak dikenal (mis. dc:<id channel/thread>, ID Telegram, wa:<nomor>@s.whatsapp.net)`);
    const c = crons.add({ name: ref, script: o.script, schedule: o.schedule, chatId: o.to });
    return console.log(`✓ cron "${c.name}" (${c.id}) — ${describeCron(c.schedule)}, berikutnya ${when(c)}. Dijalankan proses \`pralite assistant\`.`);
  }
  if (sub === "run") return console.log(`✓ "${crons.request(crons.must(ref).id).name}" diminta jalan sekarang; hasilnya dikirim proses \`pralite assistant\``);
  if (sub === "pause" || sub === "resume") {
    const c = crons.update(crons.must(ref).id, { enabled: sub === "resume" });
    return console.log(`✓ cron "${c.name}": ${c.enabled ? `berikutnya ${when(c)}` : "dijeda"}`);
  }
  if (sub === "rm") return console.log(`✓ cron "${crons.remove(crons.must(ref).id).name}" dihapus (skripnya tetap ada)`);
  if (sub === "log") {
    const runs = crons.runs(crons.must(ref).id, Number(o.limit ?? 5));
    return console.log(runs.map((r) => `── ${fmtLocal(r.at, tz)} · ${r.status}${r.manual ? " · manual" : ""}\n${r.error ?? r.output ?? "(tanpa output)"}`).join("\n\n") || "(belum pernah jalan)");
  }
  if (sub && sub !== "list") throw new Error(`perintah tidak dikenal: pralite cron ${sub}`);
  if (!crons.list().length) return console.log(`belum ada cron — taruh skrip di ${scriptsDir(acfg)} lalu: pralite cron add`);
  return console.table(crons.list().map((c) => ({ id: c.id, nama: c.name, jadwal: describeCron(c.schedule), berikutnya: when(c), tujuan: c.chat_id ?? "default", terakhir: crons.runs(c.id, 1)[0]?.status ?? "-" })));
}

async function runAssistant(mode: "assistant" | "chat") {
  const { Assistant } = await import("./assistant/assistant.ts");
  const a = Assistant.load();
  if (mode === "assistant") (await import("./events.ts")).Bus.logToStderr = true;
  if (mode === "assistant") for (const w of [...(cfg.warnings ?? []), ...(a.cfg.warnings ?? [])].filter((x, i, arr) => arr.indexOf(x) === i)) console.error(`⚠ config: ${w}`);
  const consoleNotifier = { send: async (_chat: string, text: string, buttons?: { text: string; data: string }[][]) => console.log(`\n${text}${buttons?.length ? `\n  [tombol] ${buttons.flat().map((b) => `${b.text} → /act ${b.data}`).join("  ")}` : ""}`) };
  a.notifier = consoleNotifier;
  if (mode === "chat") {
    const chatId = "cli";
    const one = [sub, ...rest].filter(Boolean).join(" ");
    const handle = async (line: string) => {
      if (line.startsWith("/act ")) return console.log(await a.action(chatId, line.slice(5).trim()));
      if (line === "/new") return (await a.newSession(chatId), console.log("🧹 obrolan baru"));
      console.log(`\n${await a.chat(chatId, line, "cli")}`);
    };
    a.start();
    if (one) {
      await handle(one);
    } else {
      console.log("asisten (ketik pesan; /new obrolan baru; /act <data> tekan tombol; Ctrl+D keluar)");
      process.stdout.write("> ");
      for await (const line of console) {
        if (line.trim()) await handle(line.trim());
        process.stdout.write("> ");
      }
    }
    a.close();
    process.exit(0);
  }
  const token = process.env.TELEGRAM_BOT_TOKEN ?? store.read().telegram?.token;
  const lifecycleStartedAt = Date.now();
  const lifecyclePrev = readPreviousLifecycle(a.h.db, "assistant", lifecycleStartedAt);
  markLifecycleOnline(a.h.db, "assistant", lifecycleStartedAt);
  const lifecycleHeartbeat = setInterval(() => touchLifecycle(a.h.db, "assistant"), 30_000);
  a.runsCrons = true;
  a.start();
  let tg: import("./integrations/telegram.ts").Telegram | undefined;
  const lifecycleSinks = (text: string) => {
    const t = tg;
    if (!t || a.cfg.telegram.notifyLifecycle === false) return [] as Array<() => Promise<unknown>>;
    return [...new Set(a.cfg.telegram.allowUsers)].map((chatId) => () => t.send(chatId, text));
  };
  // WhatsApp: teks lengkap ke allowNumbers, teks singkat ke allowGroups (opt-in)
  const waLifecycleSinks = (text: string, short: string | undefined) => {
    const w = wa;
    const c = a.cfg.whatsapp;
    if (!w) return [] as Array<() => Promise<unknown>>;
    const allowNums = effectiveWaAllowNumbers(a.cfg);
    const nums = c.notifyLifecycle === false ? [] : [...new Set(allowNums)].map((n) => `wa:${n.replace(/\D/g, "")}@s.whatsapp.net`);
    // grup observe tidak pernah dikirimi pesan (bot diam di sana)
    const gnum = (g: string) => String(g).trim().replace(/@g\.us$/, "");
    const observe = new Set((c.observeGroups ?? []).map(gnum));
    const groups = c.notifyLifecycleGroups && short ? [...new Set(c.allowGroups ?? [])].filter((g) => !observe.has(gnum(g))).map((g) => `wa:${g}`) : [];
    return [...nums.map((id) => () => w.send(id, text)), ...groups.map((id) => () => w.send(id, short!))];
  };
  if (token) {
    const { Telegram } = await import("./integrations/telegram.ts");
    tg = new Telegram(a, token);
    // notif nyala hanya setelah getMe sukses (onOnline), supaya token mati tidak menghasilkan klaim palsu
    tg.onOnline = () => {
      void sendBestEffort(lifecycleSinks(formatLifecycleStartup({
        kind: "assistant",
        at: lifecycleStartedAt,
        tz: a.cfg.timezone,
        prev: lifecyclePrev,
        profile: a.cfg.assistant.profile,
      })));
    };
    tg.start();
    console.log(`telegram: aktif${a.cfg.telegram.allowUsers.length ? "" : " — PERINGATAN: telegram.allowUsers kosong, semua pesan ditolak"}`);
  } else console.log("telegram: belum ada token (pralite login telegram) — reminder hanya dicetak ke konsol");
  let wa: import("./integrations/whatsapp.ts").WhatsApp | undefined;
  {
    const { WhatsApp, waLoggedIn } = await import("./integrations/whatsapp.ts");
    if (a.cfg.whatsapp.enabled === false) console.log("whatsapp: dimatikan (whatsapp.enabled=false)");
    else if (!waLoggedIn(a.cfg)) console.log("whatsapp: belum tertaut (pralite login whatsapp --phone <nomor-bot>)");
    else {
      wa = new WhatsApp(a);
      wa.onOnline = () => {
        void sendBestEffort(waLifecycleSinks(formatLifecycleStartup({
          kind: "assistant",
          at: lifecycleStartedAt,
          tz: a.cfg.timezone,
          prev: lifecyclePrev,
          profile: a.cfg.assistant.profile,
        }), formatLifecycleShort(lifecyclePrev)), 15_000);
      };
      await wa.start();
      const w = a.cfg.whatsapp;
      const allowNums = effectiveWaAllowNumbers(a.cfg);
      console.log(`whatsapp: menyambung (${allowNums.length} nomor, ${(w.allowGroups ?? []).filter((g) => !w.observeGroups?.includes(g)).length} grup aktif, ${w.observeGroups?.length ?? 0} grup observe${w.autoGroups === false ? "" : ", grup berisi pemilik otomatis observe"})${allowNums.length || w.allowGroups?.length ? "" : " — PERINGATAN: allowNumbers & allowGroups kosong, semua pesan ditolak"}`);
    }
  }
  console.log(`asisten jalan (data: ${a.cfg.workspace}, zona waktu ${a.cfg.timezone}, profile ${a.cfg.assistant.profile})`);
  a.h.bus.on((e) => {
    if (e.type.startsWith("reminder.") || e.type.startsWith("cron.") || e.type.startsWith("assistant.") || e.type.startsWith("telegram.") || e.type.startsWith("whatsapp.")) console.log(`• ${e.type} ${JSON.stringify(e.data ?? {})}`);
  });
  let byeStarted = false;
  const bye = async (signal: string) => {
    if (byeStarted) return;
    byeStarted = true;
    clearInterval(lifecycleHeartbeat);
    markLifecycleStopped(a.h.db, "assistant", lifecycleStartedAt, signal);
    const downText = formatLifecycleShutdown({
      kind: "assistant",
      at: Date.now(),
      tz: a.cfg.timezone,
      startedAt: lifecycleStartedAt,
      signal,
      profile: a.cfg.assistant.profile,
    });
    await sendBestEffort([...lifecycleSinks(downText), ...(wa?.online ? waLifecycleSinks(downText, formatLifecycleShort()) : [])]);
    tg?.stop();
    wa?.stop();
    a.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void bye("SIGINT"));
  process.on("SIGTERM", () => void bye("SIGTERM"));
  return new Promise(() => {});
}

/** OAuth Claude Console via CLI resmi `ant` (token disimpan oleh ant, dibaca SDK). */
async function loginClaude() {
  if (o.key) {
    store.update((d) => ((d.claude = { apiKey: o.key }), stampLogin(d, "claude")));
    return console.log("✓ API key Anthropic disimpan di", cfg.authFile);
  }
  if (!Bun.which("ant")) {
    console.log(
      [
        "CLI `ant` belum terpasang. Pasang salah satu:",
        "  go install github.com/anthropics/anthropic-cli/v2/cmd/ant@latest   (Go 1.25+)",
        "  brew install anthropics/tap/ant                                    (macOS)",
        "  rilis biner: https://github.com/anthropics/anthropic-cli/releases",
        "lalu jalankan lagi: pralite login claude",
        "Alternatif: set ANTHROPIC_API_KEY, atau: pralite login claude --key <key>",
      ].join("\n"),
    );
    process.exitCode = 1;
    return;
  }
  const code = await Bun.spawn(["ant", "auth", "login"], { stdio: ["inherit", "inherit", "inherit"] }).exited;
  if (code !== 0) throw new Error(`ant auth login gagal (exit ${code})`);
  store.update((d) => stampLogin(d, "claude"));
  console.log(
    hasAnthropicCredentials(store)
      ? `✓ Claude siap (profil di ${anthropicConfigDir()}). Pemakaian ditagih ke organisasi Claude Console.`
      : "! login selesai tapi kredensial tidak ditemukan — cek: ant auth status",
  );
}

/** Goal di foreground: watcher + scheduler ikut jalan supaya follow-up & resume tetap bekerja. */
async function runForeground(h: Harness, id: string) {
  if (!h.goals.get(id)) throw new Error(`goal ${id} tidak ada`);
  h.bus.on((e) => {
    const d: any = e.data ?? {};
    const line =
      e.type === "llm.response" ? `🤖 ${d.provider}/${d.model} step ${d.step}${d.tools?.length ? ` → ${d.tools.join(", ")}` : ""}${d.text ? `\n   ${String(d.text).slice(0, 200).replace(/\n/g, " ")}` : ""}`
      : e.type === "tool.end" ? `   ${d.ok ? "✓" : "✗"} ${d.name}: ${String(d.result).slice(0, 120).replace(/\n/g, " ")}`
      : e.type.startsWith("tool.") ? null
      : `• ${e.type}${e.bead_id ? ` [${e.bead_id}]` : ""}${d.status ? ` → ${d.status}` : ""}${d.error ? ` (${d.error})` : ""}`;
    if (line) console.log(line);
  });
  h.start();
  await h.goals.start(id);
  // tunggu kalau goal menunggu follow-up
  while (h.goals.get(id)?.status === "waiting" || h.goals.isRunningHere(id)) await Bun.sleep(2000);
  const g = h.goals.get(id)!;
  h.stop();
  console.log(`\nGoal ${g.id}: ${g.status}${g.result ? `\n${g.result}` : ""}${g.last_error ? `\n! ${g.last_error}` : ""}`);
  process.exit(0);
}

main().catch((e) => {
  console.error("error:", e?.message ?? e);
  process.exit(1);
});
