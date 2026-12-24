/**
 * Cek kondisi server langsung dari chat (tool `server_check`): layanan systemd, docker, log, jadwal, beban, dan Pralite.
 *
 * Baca saja, karena itu tidak butuh konfirmasi maupun goal. Yang dijalankan hanya perintah tetap di file ini, tanpa
 * shell; `nama` dari model cuma dipakai menyaring daftar layanan yang benar-benar ada, tidak pernah masuk ke perintah.
 * Baris perintah proses dan environment layanan tidak pernah ditampilkan, dan rahasia di log disensor.
 */
import { closeSync, fstatSync, openSync, readFileSync, readSync, statfsSync } from "node:fs";
import { cpus, freemem, hostname, loadavg, totalmem, uptime } from "node:os";
import { runArgv } from "../agent/tools.ts";
import { getChannelState } from "../channels.ts";
import { describeCron } from "../cron-expr.ts";
import { formatDuration } from "../lifecycle.ts";
import { providerQuotas, quotaText, usageSummary } from "../providers/quota.ts";
import { gitState, staleCode, CODE_DIR } from "../sysinfo.ts";
import { fmtLocal } from "../time.ts";
import { usageSources } from "../usage.ts";
import { VERSION } from "../version.ts";
import type { Assistant } from "./assistant.ts";
import { redactSecrets } from "./group-log.ts";

export const CHECK_TOPICS = ["ringkas", "layanan", "log", "jadwal", "proses", "kuota"] as const;
export type CheckTopic = (typeof CHECK_TOPICS)[number];
export interface CheckRequest { about: CheckTopic; name?: string; lines?: number; days?: number }

export type Runner = (argv: string[]) => Promise<{ code: number; out: string; err?: string }>;
type Scope = "user" | "system";

export interface Unit {
  id: string;
  scope: Scope;
  description: string;
  active: string;
  sub: string;
  /** enabled | disabled | static | … (kosong kalau tidak diketahui) */
  enabled: string;
  result: string;
  restarts: number;
  /** epoch ms perubahan status terakhir; undefined = tidak tercatat (systemd melupakan unit mati yang sudah tidak dimuat) */
  since?: number;
  file?: string;
}

const OUT_MAX = 7000;

/** log layanan lain bisa memuat apa saja: sensor token/password sebelum masuk ke model atau chat */
export const scrubLog = (text: string) =>
  redactSecrets(text)
    .replace(/(?<!\d)\d{8,10}:[A-Za-z0-9_-]{30,}/g, "[disensor]") // token bot Telegram (juga di URL api.telegram.org/bot…)
    .replace(/(\w+:\/\/[^\s:/@]+:)[^\s@/]+@/g, "$1[disensor]@")
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [disensor]")
    .replace(/([\w-]*(?:api[_-]?key|token|secret|passw(?:or)?d|cookie|authorization)["']?\s*[:=]\s*["']?)(?!\[disensor\]|bearer\b|basic\b)[^\s"',;&]{6,}/gi, "$1[disensor]");

const run: Runner = async (argv) => {
  if (!Bun.which(argv[0])) return { code: 127, out: "" };
  try {
    const r = await runArgv(argv, "/", 10_000);
    return { code: r.code, out: r.stdout, err: r.stderr };
  } catch (e: any) {
    return { code: 1, out: String(e?.message ?? e) };
  }
};

const ctl = (scope: Scope, ...args: string[]) => ["systemctl", ...(scope === "user" ? ["--user"] : []), "--no-pager", ...args];
const SHOW = "Id,Description,ActiveState,SubState,UnitFileState,Result,NRestarts,StateChangeTimestampMonotonic,FragmentPath";
/** nama unit yang boleh diteruskan ke systemctl/journalctl (hanya dari daftar systemd sendiri) */
const UNIT_RE = /^[\w@.:\\-]+\.(service|timer)$/;
const CONTAINER_RE = /^[a-zA-Z0-9][\w.-]*$/;

/** keluaran `systemctl show` (blok dipisah baris kosong) → unit */
export function parseUnits(out: string, scope: Scope, now = Date.now(), upSec = uptime()): Unit[] {
  return out.split(/\n\s*\n/).flatMap((block) => {
    const v = Object.fromEntries(block.split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
    if (!v.Id) return [];
    const mono = Number(v.StateChangeTimestampMonotonic) || 0;
    return [{
      id: v.Id, scope, description: v.Description ?? "", active: v.ActiveState ?? "", sub: v.SubState ?? "", enabled: v.UnitFileState ?? "",
      result: v.Result ?? "", restarts: Number(v.NRestarts) || 0,
      ...(mono ? { since: Math.round(now - upSec * 1000 + mono / 1000) } : {}),
      ...(v.FragmentPath ? { file: v.FragmentPath } : {}),
    }];
  });
}

/** layanan yang tidak sehat: gagal, atau terus-menerus dinyalakan ulang */
export const unhealthy = (u: Unit) => u.active === "failed" || u.sub === "auto-restart";

export function unitLine(u: Unit, tz: string): string {
  const state =
    u.active === "failed" ? `🔴 GAGAL (${u.result})`
    : u.sub === "auto-restart" ? `🔴 mati-nyala terus, sudah ${u.restarts}x dinyalakan ulang (${u.result})`
    : u.active === "active" ? `🟢 jalan${u.sub === "running" ? "" : ` (${u.sub})`}`
    : u.active === "inactive" ? `⚪ mati${u.enabled === "disabled" ? ", dinonaktifkan (tidak ikut nyala saat boot)" : u.enabled === "static" || u.id.endsWith(".timer") ? "" : u.enabled === "enabled" ? ", padahal diset nyala saat boot" : ""}`
    : `🟡 ${u.active}/${u.sub}`;
  const since = u.since ? ` sejak ${fmtLocal(u.since, tz)}` : u.active === "inactive" ? " (kapan matinya tidak tercatat)" : "";
  const flaky = u.active === "active" && u.restarts > 0 ? `, pernah restart otomatis ${u.restarts}x` : "";
  return `${u.id}${u.scope === "system" ? " [sistem]" : ""}: ${state}${since}${flaky}${u.description && u.description !== u.id ? ` — ${u.description}` : ""}`;
}

async function units(r: Runner, scope: Scope, pick: (id: string, description: string) => boolean, type = "service"): Promise<Unit[]> {
  const [live, files] = await Promise.all([
    r(ctl(scope, "list-units", `--type=${type}`, "--all", "--no-legend", "--plain")),
    r(ctl(scope, "list-unit-files", `--type=${type}`, "--no-legend")),
  ]);
  const ids = new Set<string>();
  if (live.code === 0)
    for (const l of live.out.split("\n")) {
      const m = /^\s*(\S+)\s+(\S+)\s+\S+\s+\S+\s*(.*)$/.exec(l);
      if (m && m[2] !== "not-found" && UNIT_RE.test(m[1]) && pick(m[1], m[3])) ids.add(m[1]);
    }
  if (files.code === 0)
    for (const l of files.out.split("\n")) {
      const id = l.trim().split(/\s+/)[0] ?? "";
      if (UNIT_RE.test(id) && !id.includes("@.") && pick(id, "")) ids.add(id);
    }
  if (!ids.size) return [];
  const show = await r(ctl(scope, "show", "-p", SHOW, "--", ...[...ids].slice(0, 200)));
  return show.code === 0 ? parseUnits(show.out, scope) : [];
}

interface Container { name: string; status: string }
async function containers(r: Runner): Promise<Container[] | null> {
  const d = await r(["docker", "ps", "-a", "--format", "{{.Names}}\t{{.Status}}"]);
  if (d.code !== 0) return null;
  return d.out.split("\n").filter(Boolean).map((l) => ({ name: l.split("\t")[0], status: l.split("\t")[1] ?? "" })).filter((c) => CONTAINER_RE.test(c.name));
}
/** keluar dengan 0/130/143 = dihentikan orang, bukan rusak */
const containerBad = (c: Container) => /^(Restarting|Dead)|unhealthy|^Exited \((?!(?:0|130|143)\))/.test(c.status);

const gb = (n: number) => (n / 1024 ** 3).toFixed(1);
/** RAM terpakai yang benar di Linux (cache tidak dihitung) */
function memory() {
  const total = totalmem();
  let free = freemem();
  try { free = Number(/^MemAvailable:\s+(\d+)/m.exec(readFileSync("/proc/meminfo", "utf8"))![1]) * 1024; } catch {}
  return `RAM ${gb(total - free)}/${gb(total)} GB (${Math.round(((total - free) / total) * 100)}%)`;
}
function disk(path: string) {
  try {
    const s = statfsSync(path);
    const used = (s.blocks - s.bfree) * s.bsize;
    const usable = used + s.bavail * s.bsize;
    return `disk ${gb(used)}/${gb(usable)} GB (${Math.ceil((used / usable) * 100)}%)`;
  } catch {
    return "disk ?";
  }
}

/** status Pralite sendiri: versi, channel, goal yang butuh perhatian, cron, error 24 jam terakhir */
function praliteFacts(a: Assistant): string[] {
  const at = Date.now();
  const lines = [`Versi v${VERSION} (${gitState(CODE_DIR) ?? "binary"})`];
  const stale = staleCode();
  if (stale) lines.push(`⚠ ${stale}`);
  const names: Record<string, string> = { telegram: "Telegram", discord: "Discord", whatsapp: "WhatsApp" };
  const day = new Date(at - 864e5).toISOString();
  const goals: string[] = [];
  const errors: string[] = [];
  for (const s of usageSources(a.h)) {
    for (const [id, label] of Object.entries(names)) {
      const c = getChannelState(s.db, id);
      if (!c || at - c.at > 7 * 864e5) continue;
      lines.push(`${label}: ${c.status}${c.detail ? ` (${scrubLog(String(c.detail)).slice(0, 160)})` : ""}, terakhir ${fmtLocal(c.at, a.tz)}`);
    }
    try {
      for (const g of s.db.query("SELECT id, title, status, last_error FROM goals WHERE status NOT IN ('done','cancelled') ORDER BY updated_at DESC LIMIT 8").all() as any[])
        goals.push(`- [${g.status}] ${g.title} (${g.id})${g.last_error ? `: ${String(g.last_error).replace(/\s+/g, " ").slice(0, 160)}` : ""}`);
    } catch {}
    try {
      const rows = s.db.query("SELECT type, COUNT(*) n, MAX(ts) last FROM events WHERE ts >= ? AND (type LIKE '%error%' OR type LIKE '%.failed') GROUP BY type ORDER BY n DESC LIMIT 5").all(day) as any[];
      for (const e of rows) errors.push(`${e.type} ${e.n}x (terakhir ${fmtLocal(Date.parse(e.last), a.tz)})`);
    } catch {}
  }
  lines.push(goals.length ? `Goal belum selesai:\n${goals.join("\n")}` : "Goal belum selesai: tidak ada");
  if (errors.length) lines.push(`Error 24 jam: ${errors.join("; ")}`);
  return lines;
}

function cronLines(a: Assistant): string[] {
  return a.crons.list().map((c) => {
    const last = a.crons.runs(c.id, 1)[0];
    return `- ${c.name}: ${describeCron(c.schedule)}${c.enabled ? (c.next_at ? `, berikutnya ${fmtLocal(c.next_at, a.tz)}` : "") : ", dijeda"}${last ? `, terakhir ${fmtLocal(last.started_at, a.tz)} ${last.status}` : ", belum pernah jalan"}`;
  });
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const matcher = (name: string) => {
  const q = norm(name.replace(/\.(service|timer)$/, ""));
  if (!q) throw new Error("`nama` wajib diisi, mis. pralite");
  return (id: string, description = "") => norm(id).includes(q) || norm(description).includes(q);
};

/** `journalctl -o short-unix` memakai epoch → jam di zona waktu user, supaya tidak tertukar dengan zona server */
export const localizeJournal = (text: string, tz: string) =>
  text.split("\n").map((l) => l.replace(/^(\d{9,})\.\d+ \S+ /, (_m, s) => `${fmtLocal(Number(s) * 1000, tz)} `)).join("\n");

/** ekor file log yang disebut unit systemd (StandardOutput=append:…) */
function tailFile(path: string, lines: number): string {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, 200_000));
    readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString("utf8").trimEnd().split("\n").slice(-lines).join("\n");
  } finally {
    closeSync(fd);
  }
}

async function unitLog(r: Runner, u: Unit, lines: number, tz: string): Promise<string> {
  if (u.file) {
    try {
      const m = /^Standard(?:Output|Error)=(?:append|file|truncate):(\/\S+)/m.exec(readFileSync(u.file, "utf8"));
      if (m) return tailFile(m[1], lines);
    } catch {}
  }
  const j = await r(["journalctl", u.scope === "user" ? `_SYSTEMD_USER_UNIT=${u.id}` : `_SYSTEMD_UNIT=${u.id}`, "-n", String(lines), "--no-pager", "-q", "-o", "short-unix"]);
  return j.code === 0 ? localizeJournal(j.out.trimEnd(), tz) : "";
}

const tail = (s: string, max = OUT_MAX) => (s.length > max ? `…${s.slice(-max)}` : s);
const NO_SYSTEMD = "systemd tidak tersedia di mesin ini, jadi status layanan tidak bisa dicek";

export async function serverCheck(a: Assistant, req: CheckRequest, r: Runner = run): Promise<string> {
  const tz = a.tz;
  const both = async (pick: (id: string, d: string) => boolean, type?: string) => (await Promise.all([units(r, "user", pick, type), units(r, "system", pick, type)])).flat();
  switch (req.about) {
    case "ringkas": {
      const [all, docker, quota] = await Promise.all([both(() => true), containers(r), Promise.race([providerQuotas(a.h).then((q) => quotaText(q, tz, true), () => ""), Bun.sleep(4_000).then(() => "")])]);
      const bad = all.filter(unhealthy);
      const own = all.filter((u) => u.scope === "user" && u.active === "active" && u.sub === "running" && !/^(dbus|gpg-agent|pipewire|pulseaudio)/.test(u.id));
      const crons = cronLines(a);
      return tail([
        `# Mesin ${hostname()}`,
        `Hidup ${formatDuration(uptime() * 1000)} · beban CPU ${loadavg().map((x) => x.toFixed(1)).join("/")} (${cpus().length} inti) · ${memory()} · ${disk("/")}`,
        "",
        "# Layanan",
        !all.length ? NO_SYSTEMD : bad.length ? `Bermasalah:\n${bad.map((u) => `- ${unitLine(u, tz)}`).join("\n")}` : "Tidak ada yang gagal.",
        own.length ? `Jalan: ${own.map((u) => u.id.replace(/\.service$/, "")).join(", ")}` : "",
        docker ? `Docker: ${docker.filter((c) => c.status.startsWith("Up")).length} dari ${docker.length} kontainer jalan${docker.some(containerBad) ? `; bermasalah: ${docker.filter(containerBad).map((c) => `${c.name} (${c.status})`).join(", ")}` : ""}` : "",
        "",
        "# Pralite",
        ...all.filter((u) => /^pralite/.test(u.id)).map((u) => unitLine(u, tz)),
        ...praliteFacts(a),
        crons.length ? `Cron Pralite:\n${crons.join("\n")}` : "",
        quota ? `Kuota AI:\n${quota}` : "",
      ].filter((l, i, arr) => l || arr[i - 1]).join("\n"));
    }
    case "layanan": {
      const match = matcher(req.name ?? "");
      const [found, timers, docker] = await Promise.all([both(match), both(match, "timer"), containers(r)]);
      const list = [...found, ...timers].slice(0, 25).map((u) => `- ${unitLine(u, tz)}`);
      for (const c of (docker ?? []).filter((c) => match(c.name))) list.push(`- kontainer ${c.name}: ${containerBad(c) ? "🔴 " : ""}${c.status}`);
      for (const c of a.crons.list().filter((c) => match(c.name))) list.push(cronLines(a).find((l) => l.startsWith(`- ${c.name}:`))!.replace("- ", "- cron Pralite "));
      return list.length ? tail(list.join("\n")) : `tidak ada layanan, timer, kontainer, atau cron Pralite yang namanya mengandung "${req.name}"`;
    }
    case "log": {
      const match = matcher(req.name ?? "");
      const lines = Math.min(200, Math.max(5, Math.round(req.lines ?? 40)));
      const [found, docker] = await Promise.all([both((id) => match(id)), containers(r)]);
      const boxes = (docker ?? []).filter((c) => match(c.name));
      const rank = (u: Unit) => (unhealthy(u) ? 0 : u.active === "active" ? 1 : 2);
      const u = found.sort((x, y) => rank(x) - rank(y))[0];
      const others = [...found.slice(1).map((x) => x.id), ...boxes.slice(u ? 0 : 1).map((c) => c.name)];
      const also = others.length ? `\n(yang juga cocok: ${others.slice(0, 10).join(", ")})` : "";
      if (u) return `${unitLine(u, tz)}${also}\n\nLog terakhir:\n${tail(scrubLog(await unitLog(r, u, lines, tz))) || "(kosong — log dari sebelum mesin restart mungkin tidak disimpan)"}`;
      if (boxes[0]) {
        const l = await r(["docker", "logs", "--tail", String(lines), boxes[0].name]);
        return `kontainer ${boxes[0].name}: ${boxes[0].status}${also}\n\nLog terakhir:\n${tail(scrubLog([l.out, l.err].filter(Boolean).join("\n").trimEnd())) || "(kosong)"}`;
      }
      return `tidak ada layanan atau kontainer yang namanya mengandung "${req.name}"`;
    }
    case "jadwal": {
      const [timers, tab] = await Promise.all([both(() => true, "timer"), r(["crontab", "-l"])]);
      const crons = cronLines(a);
      const mine = tab.code === 0 ? tab.out.split("\n").filter((l) => l.trim() && !/^\s*(#|\w+\s*=)/.test(l)) : [];
      return tail([
        crons.length ? `Cron Pralite:\n${crons.join("\n")}` : "Cron Pralite: belum ada",
        `Timer systemd (user):\n${timers.filter((u) => u.scope === "user").map((u) => `- ${unitLine(u, tz)}`).join("\n") || "- tidak ada"}`,
        mine.length ? `Crontab:\n${mine.map((l) => `- ${scrubLog(l).slice(0, 200)}`).join("\n")}` : "Crontab: kosong",
      ].join("\n\n"));
    }
    case "kuota": return usageSummary(a.h, Math.min(90, Math.max(1, Math.round(req.days ?? 1))));
    case "proses": {
      // hanya nama program: argumen bisa memuat token
      const p = await r(["ps", "-eo", "pid,pcpu,pmem,etime,comm", "--sort=-pmem"]);
      if (p.code !== 0) return "daftar proses tidak tersedia di mesin ini";
      return `${memory()} · beban CPU ${loadavg().map((x) => x.toFixed(1)).join("/")}\n${p.out.split("\n").slice(0, 16).join("\n")}`;
    }
  }
}
