/**
 * `pralite update`: perbarui kode Pralite (git clone) tanpa pull manual.
 *
 * - Di branch (mis. main) → fast-forward ke upstream-nya (`git merge --ff-only @{u}`).
 * - Detached di tag rilis, atau `--tag` → pindah ke tag rilis terbaru (vX.Y.Z).
 * - Tidak pernah menimpa perubahan lokal: working tree kotor atau branch yang menyimpang → berhenti dengan pesan jelas.
 * - package.json / bun.lock berubah → `bun install`.
 * - `--restart` → restart unit systemd `pralite*` (user dulu, lalu sistem lewat `sudo -n`); tanpa itu, cetak perintahnya.
 *
 * Binary hasil `bun build --compile` tidak punya folder kode → arahkan ke halaman rilis.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compareVersion, parseChangelog, type Release } from "./whatsnew.ts";

export interface Exec {
  (cmd: string[], opts?: { cwd?: string }): { code: number; out: string; err: string };
}

export const exec: Exec = (cmd, opts = {}) => {
  try {
    const p = Bun.spawnSync(cmd, { cwd: opts.cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    return { code: p.exitCode ?? 1, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
  } catch (e: any) {
    return { code: 127, out: "", err: e?.message ?? String(e) };
  }
};

export interface UpdatePlan {
  dir: string;
  mode: "branch" | "tag";
  /** branch lokal (mode branch) */
  branch?: string;
  /** upstream (mode branch) atau tag tujuan (mode tag) */
  target: string;
  from: { commit: string; version: string };
  to: { commit: string; version: string };
  /** jumlah commit baru yang akan diambil */
  behind: number;
  upToDate: boolean;
}

const versionAt = (x: Exec, dir: string, rev: string) => {
  const r = x(["git", "show", `${rev}:package.json`], { cwd: dir });
  try {
    return r.code === 0 ? String(JSON.parse(r.out).version ?? "?") : "?";
  } catch {
    return "?";
  }
};

function must(x: Exec, dir: string, args: string[], what: string): string {
  const r = x(["git", ...args], { cwd: dir });
  if (r.code !== 0) throw new Error(`${what} gagal: ${r.err || r.out || `git ${args.join(" ")}`}`);
  return r.out;
}

/** Ambil info terbaru dari remote dan hitung apa yang akan dilakukan (belum mengubah apa pun). */
export function planUpdate(dir: string, opts: { tag?: boolean; fetch?: boolean } = {}, x: Exec = exec): UpdatePlan {
  if (!existsSync(join(dir, "package.json")) || !existsSync(join(dir, "src", "cli.ts")))
    throw new Error("Pralite ini bukan dari folder kode (mungkin binary) — unduh versi terbaru di https://github.com/Nayerim-AI/pralite/releases");
  if (x(["git", "rev-parse", "--is-inside-work-tree"], { cwd: dir }).code !== 0)
    throw new Error(`${dir} bukan repo git — pasang ulang dengan git clone supaya bisa di-update`);
  const dirty = x(["git", "status", "--porcelain", "--untracked-files=no"], { cwd: dir }).out;
  if (dirty) throw new Error(`ada perubahan lokal di kode Pralite (${dir}) — commit/stash dulu:\n${dirty}`);

  const branch = x(["git", "symbolic-ref", "--short", "-q", "HEAD"], { cwd: dir }).out || undefined;
  const upstream = branch ? x(["git", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], { cwd: dir }).out || undefined : undefined;
  const remote = upstream?.split("/")[0] ?? "origin";
  if (opts.fetch !== false) must(x, dir, ["fetch", "--quiet", "--tags", "--prune", "--force", remote], `git fetch ${remote}`);

  const head = must(x, dir, ["rev-parse", "HEAD"], "membaca HEAD");
  const from = { commit: head, version: versionAt(x, dir, "HEAD") };

  if (branch && !opts.tag) {
    if (!upstream) throw new Error(`branch ${branch} tidak punya upstream — set dulu: git -C ${dir} branch -u origin/${branch}`);
    const [ahead, behind] = must(x, dir, ["rev-list", "--left-right", "--count", `HEAD...${upstream}`], "membandingkan dengan upstream").split(/\s+/).map(Number);
    if (ahead > 0 && behind > 0) throw new Error(`branch ${branch} menyimpang dari ${upstream} (${ahead} commit lokal, ${behind} commit baru) — selesaikan manual`);
    const target = must(x, dir, ["rev-parse", upstream], "membaca upstream");
    return { dir, mode: "branch", branch, target: upstream, from, to: { commit: target, version: versionAt(x, dir, upstream) }, behind, upToDate: behind === 0 };
  }

  const tags = x(["git", "tag", "-l", "v*", "--sort=-v:refname"], { cwd: dir }).out.split("\n").filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
  if (!tags.length) throw new Error("belum ada tag rilis (vX.Y.Z) di repo ini");
  const tag = tags[0];
  const target = must(x, dir, ["rev-parse", `${tag}^{commit}`], `membaca ${tag}`);
  // tag sudah termasuk di HEAD (HEAD sama atau lebih baru) → tidak mundur
  const contained = x(["git", "merge-base", "--is-ancestor", target, "HEAD"], { cwd: dir }).code === 0;
  const behind = contained ? 0 : Number(must(x, dir, ["rev-list", "--count", `HEAD..${target}`], "menghitung commit baru"));
  return { dir, mode: "tag", ...(branch ? { branch } : {}), target: tag, from, to: { commit: contained ? head : target, version: contained ? from.version : versionAt(x, dir, tag) }, behind, upToDate: contained };
}

/** Jalankan rencana: pindah ke commit baru, lalu `bun install` kalau dependensi berubah. */
export function applyUpdate(p: UpdatePlan, x: Exec = exec): { installed: boolean } {
  if (p.upToDate) return { installed: false };
  if (p.mode === "branch") must(x, p.dir, ["merge", "--ff-only", "--quiet", p.target], "fast-forward");
  else must(x, p.dir, ["checkout", "--quiet", "--detach", p.target], `checkout ${p.target}`);
  const changed = x(["git", "diff", "--name-only", p.from.commit, "HEAD", "--", "package.json", "bun.lock", "bun.lockb"], { cwd: p.dir }).out;
  if (!changed) return { installed: false };
  const r = x([process.execPath, "install", "--frozen-lockfile"], { cwd: p.dir });
  if (r.code !== 0) {
    const r2 = x([process.execPath, "install"], { cwd: p.dir });
    if (r2.code !== 0) throw new Error(`kode sudah diperbarui, tapi bun install gagal — jalankan manual di ${p.dir}:\n${r2.err || r2.out}`);
  }
  return { installed: true };
}

/** catatan rilis di antara versi lama (eksklusif) dan baru (inklusif), dari CHANGELOG yang baru */
export function releasesBetween(dir: string, from: string, to: string): Release[] {
  const f = join(dir, "CHANGELOG.md");
  if (!existsSync(f)) return [];
  return parseChangelog(readFileSync(f, "utf8")).filter((r) => compareVersion(r.version, from) > 0 && compareVersion(r.version, to) <= 0);
}

/** unit systemd pralite* yang ada (user & sistem) */
export function praliteUnits(x: Exec = exec): { scope: "user" | "system"; unit: string }[] {
  const out: { scope: "user" | "system"; unit: string }[] = [];
  for (const scope of ["user", "system"] as const) {
    const r = x(["systemctl", ...(scope === "user" ? ["--user"] : []), "list-units", "pralite*", "--type=service", "--all", "--no-legend", "--plain"]);
    if (r.code !== 0) continue;
    for (const line of r.out.split("\n")) {
      const unit = line.trim().split(/\s+/)[0];
      if (unit?.endsWith(".service")) out.push({ scope, unit });
    }
  }
  return out;
}

/** restart semua unit pralite*; yang gagal (mis. butuh sudo) dikembalikan sebagai perintah manual */
export function restartUnits(units: { scope: "user" | "system"; unit: string }[], x: Exec = exec): { ok: string[]; manual: string[] } {
  const ok: string[] = [], manual: string[] = [];
  for (const u of units) {
    const cmd = u.scope === "user" ? ["systemctl", "--user", "restart", u.unit] : ["sudo", "-n", "systemctl", "restart", u.unit];
    if (x(cmd).code === 0) ok.push(u.unit);
    else manual.push(u.scope === "user" ? `systemctl --user restart ${u.unit}` : `sudo systemctl restart ${u.unit}`);
  }
  return { ok, manual };
}
