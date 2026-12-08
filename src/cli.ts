#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.ts";
import { serve } from "./gateway.ts";
import { Harness } from "./harness.ts";
import { AuthStore } from "./providers/auth-store.ts";
import { listChatgptModels, loginChatgpt, logoutChatgpt } from "./providers/chatgpt.ts";
import { anthropicConfigDir, hasAnthropicCredentials } from "./providers/claude.ts";
import { Discord } from "./integrations/discord.ts";
import { checkGalleryFiles, cloneGalleryItem } from "./themes.ts";

const HELP = `pralite — agent harness ringan

  pralite serve [--port 18790] [--host H]   gateway + dashboard + watcher + scheduler (+ bot Discord)
                                            --host selain 127.0.0.1 otomatis pakai token
  pralite login chatgpt                     Sign in with ChatGPT (pakai ChatGPT plan)
  pralite login opencode-go [--key K]       simpan API key OpenCode Go (atau env OPENCODE_API_KEY)
           [--from-opencode]                ambil key dari ~/.local/share/opencode/auth.json
  pralite login claude                      OAuth Claude Console (menjalankan: ant auth login)
           [--key sk-ant-...]               atau simpan API key Anthropic
  pralite login discord --key <bot-token>   bot Discord (atau env DISCORD_BOT_TOKEN)
  pralite logout chatgpt | claude | discord
  pralite model [provider/model | auto]     lihat / ganti model default (mis. opencode-go/kimi-k3)
  pralite model goal <id> <provider/model|default>
  pralite theme [list|use|mod|clone|check|reset]  kelola tema, layout, dan mod dashboard
  pralite providers                       status provider & model

  pralite goal add "<judul>" [--criteria ".."] [--check "<cmd>"] [--budget N] [--run]
  pralite goal run <id>                     jalankan goal di foreground (tanpa server)
  pralite goal list | pause <id> | resume <id> | budget <id> <token>

  pralite bead list [--status s] | ready | show <id>
  pralite followup add "<catatan>" --in 30m [--goal <id>] [--bead <id>]
  pralite memory [add <memory|user> "<teks>"]
  pralite status

Opsi global: --workspace <dir> (default: folder sekarang)`;

const { values: o, positionals: a } = parseArgs({
  allowPositionals: true,
  options: {
    workspace: { type: "string", short: "w" },
    port: { type: "string" },
    host: { type: "string" },
    key: { type: "string" },
    "from-opencode": { type: "boolean" },
    criteria: { type: "string" },
    check: { type: "string" },
    budget: { type: "string" },
    run: { type: "boolean" },
    status: { type: "string" },
    in: { type: "string" },
    goal: { type: "string" },
    bead: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

const cfg = loadConfig(o.workspace ?? process.cwd());
const store = new AuthStore(cfg.authFile);
const [cmd, sub, ...rest] = a;

async function main() {
  if (!cmd || o.help) return console.log(HELP);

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
      store.update((d) => (d.opencodeGo = { key: key! }));
      return console.log("✓ key OpenCode Go disimpan di", cfg.authFile);
    }
    if (sub === "claude") return loginClaude();
    if (sub === "discord") {
      const token = o.key ?? prompt("Token bot Discord:") ?? "";
      if (!token) throw new Error("token kosong");
      store.update((d) => (d.discord = { token }));
      return console.log("✓ token bot Discord disimpan. Set discord.channelId & discord.allowUsers di pralite.config.json");
    }
  }
  if (cmd === "logout" && sub === "chatgpt") return (await logoutChatgpt(store), console.log("✓ logout"));
  if (cmd === "logout" && sub === "discord") return (store.update((d) => delete d.discord), console.log("✓ logout discord"));
  if (cmd === "logout" && sub === "claude") {
    store.update((d) => delete d.claude);
    if (Bun.which("ant")) await Bun.spawn(["ant", "auth", "logout"], { stdio: ["inherit", "inherit", "inherit"] }).exited;
    return console.log("✓ logout claude");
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
    h.start();
    const s = serve(h, o.port ? Number(o.port) : cfg.port, o.host ?? cfg.gateway.host);
    const shown = s.hostname === "0.0.0.0" || s.hostname === "::" ? "<ip-mesin>" : s.hostname;
    console.log(`pralite jalan → http://${shown}:${s.port}/${s.token ? `?token=${s.token}` : ""}  (workspace ${cfg.workspace})`);
    if (s.token) console.log("  dashboard butuh token (buka URL di atas sekali; tersimpan sebagai cookie). Token: " + join(cfg.dataDir, "gateway-token"));
    const dtoken = process.env.DISCORD_BOT_TOKEN ?? store.read().discord?.token;
    let discord: Discord | undefined;
    if (dtoken) {
      discord = new Discord(h, dtoken);
      discord.start();
      console.log(`discord: aktif${cfg.discord.channelId ? ` (channel ${cfg.discord.channelId})` : " (belum ada channelId → hanya DM)"}${cfg.discord.allowUsers.length ? "" : " — PERINGATAN: discord.allowUsers kosong, semua perintah ditolak"}`);
    }
    console.log(`provider: ${h.provider.status().map((p) => `${p.name}${p.available ? "✓" : "✗"}`).join(" ")}`);
    const bye = () => { discord?.stop(); h.stop(); s.stop(); process.exit(0); };
    process.on("SIGINT", bye);
    process.on("SIGTERM", bye);
    return new Promise(() => {});
  }

  if (cmd === "goal") {
    if (sub === "add") {
      const title = rest.join(" ");
      if (!title) throw new Error('judul wajib: pralite goal add "..."');
      const g = h.goals.create({ title, criteria: o.criteria, check_cmd: o.check, budget_tokens: o.budget ? Number(o.budget) : undefined });
      console.log(`✓ goal ${g.id} (epic ${g.epic_id}) dibuat.`);
      if (o.run) return runForeground(h, g.id);
      return console.log("Server (pralite serve) akan mengambilnya otomatis, atau: pralite goal run", g.id);
    }
    if (sub === "run") return runForeground(h, rest[0]);
    if (sub === "pause") return (h.goals.pause(rest[0]), console.log("paused"));
    if (sub === "resume") {
      h.db.query("UPDATE goals SET status='active' WHERE id=?").run(rest[0]);
      return runForeground(h, rest[0]);
    }
    if (sub === "budget") return (h.goals.setBudget(rest[0], Number(rest[1])), console.log("ok"));
    return console.table(h.goals.list().map((g) => ({ id: g.id, status: g.status, title: g.title.slice(0, 40), progress: `${h.beads.progress(g.epic_id).closed}/${h.beads.progress(g.epic_id).total}`, tokens: `${g.used_tokens}/${g.budget_tokens}` })));
  }

  if (cmd === "bead") {
    if (sub === "show") return console.log(JSON.stringify(h.beads.must(rest[0]), null, 2));
    const list = sub === "ready" ? h.beads.ready() : h.beads.all().filter((b) => !o.status || b.status === o.status);
    return console.table(list.map((b) => ({ id: b.id, status: b.status, p: b.priority, type: b.issue_type, title: b.title.slice(0, 50) })));
  }

  if (cmd === "followup" && sub === "add") {
    const { parseWhen } = await import("./followups.ts");
    const f = h.followups.schedule({ dueAt: parseWhen(o.in ?? "15m"), note: rest.join(" "), goalId: o.goal, beadId: o.bead, by: "user" });
    return console.log(`✓ follow-up ${f.id} pada ${new Date(f.due_at).toLocaleString()}`);
  }

  if (cmd === "memory") {
    if (sub === "add") console.log(h.memory.add(rest[0] === "user" ? "user" : "memory", rest.slice(1).join(" ")));
    return console.log(h.memory.render());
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

/** OAuth Claude Console via CLI resmi `ant` (token disimpan oleh ant, dibaca SDK). */
async function loginClaude() {
  if (o.key) {
    store.update((d) => (d.claude = { apiKey: o.key }));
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
