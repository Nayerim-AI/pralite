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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

/** riwayat update (untuk --rollback): ~/.pralite/update-history.json, 20 terakhir */
export interface UpdateRecord {
  at: string;
  dir: string;
  mode: "branch" | "tag";
  branch?: string;
  from: { commit: string; version: string };
  to: { commit: string; version: string };
  backup?: string;
}

export function readHistory(file: string): UpdateRecord[] {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  } catch {
    return [];
  }
}

export function recordUpdate(file: string, r: UpdateRecord) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify([...readHistory(file), r].slice(-20), null, 2));
}

/**
 * Kembalikan kode ke commit sebelum update terakhir. Branch: `git reset --keep` (menolak kalau ada perubahan lokal
 * yang bentrok); detached: checkout commit lama. Dependensi dipasang ulang kalau berubah. Data (DB) tidak disentuh —
 * pulihkan dari backup pra-update kalau perlu (path-nya ada di riwayat).
 */
export function rollbackUpdate(file: string, dir: string, x: Exec = exec): { record: UpdateRecord; installed: boolean } {
  const hist = readHistory(file).filter((r) => r.dir === dir);
  const last = hist[hist.length - 1];
  if (!last) throw new Error("belum ada riwayat update untuk di-rollback");
  const head = must(x, dir, ["rev-parse", "HEAD"], "membaca HEAD");
  if (head !== last.to.commit) throw new Error(`HEAD (${head.slice(0, 7)}) bukan hasil update terakhir (${last.to.commit.slice(0, 7)}) — rollback manual: git -C ${dir} checkout ${last.from.commit.slice(0, 7)}`);
  const dirty = x(["git", "status", "--porcelain", "--untracked-files=no"], { cwd: dir }).out;
  if (dirty) throw new Error(`ada perubahan lokal di kode Pralite (${dir}) — commit/stash dulu:\n${dirty}`);
  const branch = x(["git", "symbolic-ref", "--short", "-q", "HEAD"], { cwd: dir }).out;
  if (branch) must(x, dir, ["reset", "--keep", "--quiet", last.from.commit], `kembali ke ${last.from.commit.slice(0, 7)}`);
  else must(x, dir, ["checkout", "--quiet", "--detach", last.from.commit], `checkout ${last.from.commit.slice(0, 7)}`);
  const changed = x(["git", "diff", "--name-only", last.to.commit, "HEAD", "--", "package.json", "bun.lock", "bun.lockb"], { cwd: dir }).out;
  let installed = false;
  if (changed) {
    const r = x([process.execPath, "install"], { cwd: dir });
    if (r.code !== 0) throw new Error(`kode sudah dikembalikan, tapi bun install gagal — jalankan manual di ${dir}:\n${r.err || r.out}`);
    installed = true;
  }
  writeFileSync(file, JSON.stringify(readHistory(file).filter((r) => !(r.at === last.at && r.dir === last.dir)), null, 2));
  return { record: last, installed };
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

/** unit systemd tempat proses ini sendiri berjalan (dari /proc/self/cgroup), kalau ada */
export function ownUnit(): string | undefined {
  try {
    const cg = readFileSync("/proc/self/cgroup", "utf8");
    return cg.match(/\/(pralite[^/\s]*\.service)/)?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Restart semua unit pralite* dalam satu panggilan per scope. Unit tempat perintah ini berjalan (mis. update dipicu
 * dari dalam layanan) di-restart paling akhir dengan --no-block supaya prosesnya tidak terbunuh di tengah jalan.
 * Setelah itu dicek `is-active` — unit yang gagal hidup lagi dilaporkan (lihat journalctl).
 */
export function restartUnits(units: { scope: "user" | "system"; unit: string }[], x: Exec = exec, opts: { own?: string; waitMs?: number } = {}): { ok: string[]; manual: string[]; failed: string[] } {
  const ok: string[] = [], manual: string[] = [], failed: string[] = [];
  const own = opts.own ?? ownUnit();
  for (const scope of ["user", "system"] as const) {
    const list = units.filter((u) => u.scope === scope).map((u) => u.unit);
    const others = list.filter((u) => u !== own);
    const self = list.filter((u) => u === own);
    const base = scope === "user" ? ["systemctl", "--user"] : ["sudo", "-n", "systemctl"];
    const manualCmd = (us: string[]) => (scope === "user" ? `systemctl --user restart ${us.join(" ")}` : `sudo systemctl restart ${us.join(" ")}`);
    if (others.length) {
      if (x([...base, "restart", ...others]).code === 0) ok.push(...others);
      else manual.push(manualCmd(others));
    }
    if (self.length) {
      if (x([...base, "restart", "--no-block", ...self]).code === 0) ok.push(...self);
      else manual.push(manualCmd(self));
    }
  }
  // cek hidup lagi (unit sendiri di-restart --no-block: tidak bisa dicek dari proses yang akan mati)
  const deadline = Date.now() + (opts.waitMs ?? 8_000);
  for (const u of units.filter((u) => ok.includes(u.unit) && u.unit !== own)) {
    const cmd = u.scope === "user" ? ["systemctl", "--user", "is-active", u.unit] : ["systemctl", "is-active", u.unit];
    let active = false;
    while (true) {
      const r = x(cmd);
      if (r.out.trim() === "active") { active = true; break; }
      if (r.out.trim() === "failed" || Date.now() > deadline) break;
      Bun.sleepSync(500);
    }
    if (!active) failed.push(u.unit);
  }
  return { ok: ok.filter((u) => !failed.includes(u)), manual, failed };
}
