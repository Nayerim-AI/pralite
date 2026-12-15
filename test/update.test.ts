import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyUpdate, exec, planUpdate, praliteUnits, readHistory, recordUpdate, releasesBetween, restartUnits, rollbackUpdate, type Exec } from "../src/update.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-upd-"));
  dirs.push(d);
  return d;
};
const git = (dir: string, ...args: string[]) => {
  const r = exec(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: dir });
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.err}`);
  return r.out;
};
const release = (dir: string, version: string, extra: Record<string, string> = {}) => {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "pralite", version }));
  writeFileSync(join(dir, "CHANGELOG.md"), `# Changelog\n\n## [${version}] — 2026-12-11\n\nRilis ${version}.\n\n## [0.1.0] — 2026-12-01\n\nAwal.\n`);
  for (const [f, c] of Object.entries(extra)) writeFileSync(join(dir, f), c);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", `v${version}`);
};

/** remote bare + clone "server" (yang di-update) + clone "dev" (yang mendorong perubahan) */
function setup() {
  const root = tmp();
  const bare = join(root, "remote.git");
  git(root, "init", "-q", "--bare", "-b", "main", bare);
  const dev = join(root, "dev");
  git(root, "clone", "-q", bare, dev);
  mkdirSync(join(dev, "src"), { recursive: true });
  writeFileSync(join(dev, "src", "cli.ts"), "// cli\n");
  release(dev, "0.1.0");
  git(dev, "tag", "-a", "v0.1.0", "-m", "Pralite 0.1.0");
  git(dev, "push", "-q", "origin", "main", "--tags");
  const server = join(root, "server");
  git(root, "clone", "-q", bare, server);
  return { dev, server };
}

describe("pralite update", () => {
  test("branch main: fast-forward ke upstream, catatan rilis di antaranya, sudah terbaru setelahnya", () => {
    const { dev, server } = setup();
    expect(planUpdate(server).upToDate).toBe(true);
    release(dev, "0.2.0");
    git(dev, "push", "-q", "origin", "main");
    const p = planUpdate(server);
    expect(p).toMatchObject({ mode: "branch", branch: "main", target: "origin/main", behind: 1, upToDate: false, from: { version: "0.1.0" }, to: { version: "0.2.0" } });
    const calls: string[][] = [];
    const spy: Exec = (cmd, o) => { calls.push(cmd); return cmd[1] === "install" ? { code: 0, out: "", err: "" } : exec(cmd, o); };
    expect(applyUpdate(p, spy)).toEqual({ installed: true }); // package.json berubah → bun install
    expect(calls.some((c) => c[1] === "install")).toBe(true);
    expect(git(server, "rev-parse", "HEAD")).toBe(git(dev, "rev-parse", "HEAD"));
    expect(releasesBetween(server, "0.1.0", "0.2.0").map((r) => r.version)).toEqual(["0.2.0"]);
    expect(planUpdate(server).upToDate).toBe(true);
  }, 30_000);

  test("detached di tag → tag rilis terbaru; --tag dari branch; tidak pernah mundur", () => {
    const { dev, server } = setup();
    git(server, "checkout", "-q", "--detach", "v0.1.0");
    release(dev, "0.2.0");
    git(dev, "tag", "-a", "v0.2.0", "-m", "Pralite 0.2.0");
    release(dev, "0.3.0-dev"); // commit di main sesudah rilis, belum di-tag
    git(dev, "push", "-q", "origin", "main", "--tags");
    const p = planUpdate(server);
    expect(p).toMatchObject({ mode: "tag", target: "v0.2.0", upToDate: false, to: { version: "0.2.0" } });
    applyUpdate(p, (cmd, o) => (cmd[1] === "install" ? { code: 0, out: "", err: "" } : exec(cmd, o)));
    expect(git(server, "describe", "--tags", "--exact-match", "HEAD")).toBe("v0.2.0");
    // server di main terbaru (lebih baru dari tag) + --tag → tidak turun ke tag
    git(server, "checkout", "-q", "main");
    git(server, "merge", "-q", "--ff-only", "origin/main");
    expect(planUpdate(server, { tag: true })).toMatchObject({ mode: "tag", upToDate: true });
  }, 30_000);

  test("menolak perubahan lokal dan branch yang menyimpang; bukan folder kode → arahkan ke rilis", () => {
    const { dev, server } = setup();
    writeFileSync(join(server, "src", "cli.ts"), "// diubah lokal\n");
    expect(() => planUpdate(server)).toThrow(/perubahan lokal/);
    git(server, "checkout", "-q", "--", "src/cli.ts");
    release(server, "0.1.1-lokal");
    release(dev, "0.2.0");
    git(dev, "push", "-q", "origin", "main");
    expect(() => planUpdate(server)).toThrow(/menyimpang/);
    expect(() => planUpdate(tmp())).toThrow(/releases/);
  }, 30_000);

  test("rollback: kembali ke commit sebelum update terakhir, riwayat dibersihkan, upstream tetap bisa diambil lagi", () => {
    const { dev, server } = setup();
    release(dev, "0.2.0");
    git(dev, "push", "-q", "origin", "main");
    const p = planUpdate(server);
    const noInstall: Exec = (cmd, o) => (cmd[1] === "install" ? { code: 0, out: "", err: "" } : exec(cmd, o));
    applyUpdate(p, noInstall);
    const hist = join(tmp(), "update-history.json");
    recordUpdate(hist, { at: new Date().toISOString(), dir: server, mode: p.mode, branch: p.branch, from: p.from, to: p.to });
    const r = rollbackUpdate(hist, server, noInstall);
    expect(r.record.from.version).toBe("0.1.0");
    expect(git(server, "rev-parse", "HEAD")).toBe(p.from.commit);
    expect(git(server, "symbolic-ref", "--short", "HEAD")).toBe("main"); // tetap di branch
    expect(readHistory(hist)).toEqual([]);
    expect(() => rollbackUpdate(hist, server, noInstall)).toThrow(/belum ada riwayat/);
    expect(planUpdate(server, { fetch: false }).behind).toBe(1);
  }, 30_000);

  test("restart unit systemd pralite*: user langsung, sistem lewat sudo -n, gagal → perintah manual", () => {
    const fake: Exec = (cmd) => {
      const s = cmd.join(" ");
      if (s.includes("--user list-units")) return { code: 0, out: "pralite-serve.service loaded active running Pralite", err: "" };
      if (s.includes("list-units")) return { code: 0, out: "pralite-assistant.service loaded active running X\n", err: "" };
      if (s.startsWith("sudo -n")) return { code: 1, out: "", err: "sudo: a password is required" };
      if (s.includes("is-active")) return { code: 0, out: "active", err: "" };
      return { code: 0, out: "", err: "" };
    };
    const units = praliteUnits(fake);
    expect(units).toEqual([{ scope: "user", unit: "pralite-serve.service" }, { scope: "system", unit: "pralite-assistant.service" }]);
    expect(restartUnits(units, fake, { own: "" })).toEqual({ ok: ["pralite-serve.service"], manual: ["sudo systemctl restart pralite-assistant.service"], failed: [] });
    // semua unit satu panggilan; unit sendiri terakhir & --no-block; unit yang tidak hidup lagi dilaporkan
    const calls: string[] = [];
    const fake2: Exec = (cmd) => {
      const s = cmd.join(" ");
      calls.push(s);
      if (s.includes("is-active pralite-worker")) return { code: 3, out: "failed", err: "" };
      if (s.includes("is-active")) return { code: 0, out: "active", err: "" };
      return { code: 0, out: "", err: "" };
    };
    const three = ["pralite-serve.service", "pralite-assistant.service", "pralite-worker.service"].map((unit) => ({ scope: "user" as const, unit }));
    const r = restartUnits(three, fake2, { own: "pralite-serve.service" });
    expect(calls[0]).toBe("systemctl --user restart pralite-assistant.service pralite-worker.service");
    expect(calls[1]).toBe("systemctl --user restart --no-block pralite-serve.service");
    expect(r).toEqual({ ok: ["pralite-assistant.service", "pralite-serve.service"], manual: [], failed: ["pralite-worker.service"] });
  }, 30_000);
});
