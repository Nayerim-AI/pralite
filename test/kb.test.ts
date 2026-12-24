import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toolsFor } from "../src/agent/tools.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { KnowledgeBase, redactSecrets } from "../src/kb.ts";
import { BUILTIN } from "../src/profiles.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
function tmp() {
  const d = mkdtempSync(join(tmpdir(), "pralite-kb-"));
  dirs.push(d);
  return d;
}
function cfgFor(workspaceName = "proyek-lain"): Config {
  const d = tmp();
  const ws = join(d, workspaceName);
  mkdirSync(ws, { recursive: true });
  return loadConfig(ws, { authFile: join(d, "auth.json"), homeDir: join(d, "home"), provider: { order: ["mock"] } as any });
}

function vault() {
  const v = tmp();
  mkdirSync(join(v, "Proyek"));
  writeFileSync(join(v, "Proyek", "RAMOS NVR.md"), [
    "---", "topik: RAMOS NVR", "sumber: 35 sesi", "periode: 2026-06-29 → 2026-12-03", "aliases: [ramos-nvr, Hermes-ramos]", "---",
    "# RAMOS NVR", "", "> Counting pengunjung RAMOS di edge Pi 5 + Hailo.", "",
    "## Server, perangkat & lokasi", "- edge KG di 10.0.0.5, service `ramos-edge`", "- password: Rahasia12345", "",
    "## Pelajaran", "- **Masalah:** relay NVR putus → **Solusi:** restart watchdog FortiVPN", "",
  ].join("\n"));
  writeFileSync(join(v, "Proyek", "Server, VPS & Jaringan.md"), "---\ntopik: Server, VPS & Jaringan\n---\n# Server\n\n> Infrastruktur.\n\n## Host\n- svr: Tailscale 100.1.2.3, backup restic\n");
  writeFileSync(join(v, "Pelajaran.md"), "---\ntags: [kb]\n---\n# Pelajaran\n\n## Masalah → solusi\n- watchdog FortiVPN\n");
  return v;
}

describe("knowledge base", () => {
  test("import menyensor kredensial, membuat indeks, dan alias", () => {
    const cfg = cfgFor();
    const kb = new KnowledgeBase(cfg);
    const r = kb.import(vault());
    expect(r.topics).toBe(2);
    expect(r.extras).toEqual(["Pelajaran"]);
    expect(r.redacted).toBe(1);
    const text = readFileSync(join(kb.dir, "topik", "ramos-nvr.md"), "utf8");
    expect(text).not.toContain("Rahasia12345");
    expect(text).toContain("10.0.0.5");
    expect(kb.find("Hermes-ramos")?.topik).toBe("RAMOS NVR");
    expect(kb.index()?.topics[0].ringkas).toContain("Counting pengunjung");
  });

  test("read per bagian, search, dan topik khusus", () => {
    const kb = new KnowledgeBase(cfgFor());
    kb.import(vault());
    expect(kb.read("ramos nvr", "server")).toContain("ramos-edge");
    expect(() => kb.read("tidak-ada")).toThrow(/Topik tersedia/);
    expect(kb.read("Pelajaran")).toContain("watchdog");
    const hits = kb.search("fortivpn watchdog");
    expect(hits.map((h) => h.topik)).toContain("RAMOS NVR");
    expect(hits[0]).not.toHaveProperty("cocok");
    expect(kb.search("tidakadasamasekali")).toEqual([]);
    // satu kata yang tidak ada tidak mengosongkan hasil; kata umum diabaikan
    const near = kb.search("cara restart watchdog fortivpn yang mounted");
    expect(near[0]).toMatchObject({ topik: "RAMOS NVR", bagian: "Pelajaran", cocok: "sebagian: restart, watchdog, fortivpn" });
  });

  test("prompt hanya katalog, menandai topik workspace, kosong tanpa KB", () => {
    const none = new KnowledgeBase(cfgFor());
    expect(none.renderPrompt()).toBe("");
    const kb = new KnowledgeBase(cfgFor("ramos-nvr"));
    kb.import(vault());
    const p = kb.renderPrompt();
    expect(p).toContain("RAMOS NVR · Server, VPS & Jaringan");
    expect(p).toContain('Workspace ini terkait topik "RAMOS NVR"');
    expect(p).not.toContain("10.0.0.5");
  });

  test("import ulang mengganti isi lama", () => {
    const cfg = cfgFor();
    const kb = new KnowledgeBase(cfg);
    kb.import(vault());
    const v2 = tmp();
    mkdirSync(join(v2, "Proyek"));
    writeFileSync(join(v2, "Proyek", "Baru.md"), "# Baru\n\n> isi\n");
    kb.import(v2);
    expect(kb.index()?.topics.map((t) => t.topik)).toEqual(["Baru"]);
    expect(existsSync(join(kb.dir, "topik", "ramos-nvr.md"))).toBe(false);
  });

  test("redactSecrets membiarkan placeholder dan lokasi kredensial", () => {
    expect(redactSecrets("rtsp://USER:PASS@1.2.3.4/ch1").redacted).toBe(0);
    expect(redactSecrets("kredensial ada di `.env` (password: ***)").redacted).toBe(0);
    expect(redactSecrets("rtsp://admin:hunter22@1.2.3.4/").redacted).toBe(1);
  });

  test("tool kb tersedia untuk worker & profile bawaan", () => {
    const cfg = cfgFor();
    const names = toolsFor("work", cfg).map((t) => t.def.name);
    expect(names).toContain("kb_search");
    expect(names).toContain("kb_read");
    expect(toolsFor("review", cfg, BUILTIN.reviewer).map((t) => t.def.name)).toContain("kb_read");
    expect(BUILTIN.asisten.tools).toContain("kb_search");
  });
});
