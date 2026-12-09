import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { Harness } from "../src/harness.ts";
import { CODE_DIR, describeWorkspace, gitState, runtimeFacts } from "../src/sysinfo.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-sys-"));
  dirs.push(d);
  return d;
};
const git = (dir: string, ...args: string[]) => Bun.spawnSync(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe" });

describe("sysinfo", () => {
  test("workspace yang isinya cuma state Pralite (+ git kosong) dikenali BUKAN repo kode", () => {
    const d = tmp();
    for (const x of [".pralite", ".beads", "hasil"]) mkdirSync(join(d, x));
    git(d, "init", "-q");
    expect(gitState(d)).toMatch(/tanpa commit/);
    expect(describeWorkspace(d)).toMatch(/BUKAN repo kode/);
  });

  test("folder proyek: ada file lain → folder proyek + state git", () => {
    const d = tmp();
    writeFileSync(join(d, "main.go"), "package main\n");
    expect(describeWorkspace(d)).toBe("folder proyek (bukan repo git)");
    git(d, "init", "-q", "-b", "main");
    git(d, "-c", "user.email=t@t", "-c", "user.name=t", "add", ".");
    git(d, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
    git(d, "tag", "v1.0.0");
    expect(describeWorkspace(d)).toMatch(/^folder proyek — branch main @ \w+ \(tag v1\.0\.0\)$/);
  });

  test("workspace = kode Pralite sendiri", () => {
    expect(describeWorkspace(CODE_DIR)).toBe("repo kode Pralite itu sendiri");
  });

  test("prompt worker memuat lokasi kode, sifat workspace, dan aturan restart semua proses", () => {
    const d = tmp();
    const home = tmp(); // di luar workspace: workspace harus berisi state Pralite saja
    const h = new Harness(loadConfig(d, { homeDir: join(home, "home"), authFile: join(home, "auth.json"), provider: { order: ["mock"] } as any }));
    try {
      const s = h.goals.prompt("work").system;
      expect(s).toContain("# SISTEM PRALITE");
      expect(s).toContain(`Kode Pralite yang menjalankan kamu: ${CODE_DIR}`);
      expect(s).toContain(`Workspace (cwd kerja kamu): ${d}`);
      expect(s).toMatch(/BUKAN repo kode/);
      expect(s).toMatch(/restart SEMUA proses Pralite/);
      expect(s).toMatch(/jangan diblok hanya karena path/);
    } finally {
      h.stop();
      h.db.close();
    }
  });

  test("blok asisten menyebut folder data asisten, bukan workspace kerja", () => {
    const d = tmp();
    const s = runtimeFacts({ workspace: d, dataDir: join(d, ".pralite"), homeDir: join(d, "home") }, "assistant");
    expect(s).toContain(`Folder data asisten: ${d}`);
    expect(s).not.toContain("cwd kerja");
  });
});
