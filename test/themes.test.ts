import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, type Config } from "../src/config.ts";
import { serve } from "../src/gateway.ts";
import { Harness } from "../src/harness.ts";
import {
  BUILTIN_LAYOUTS,
  BUILTIN_MODS,
  BUILTIN_THEMES,
  checkGalleryFiles,
  cloneGalleryItem,
  contrastText,
  deleteGalleryItem,
  formatRecipeMarkdown,
  importGalleryItem,
  isLightColor,
  loadCatalog,
  resolveLook,
  resolvePaletteTokens,
  sanitizeCustomCss,
  validateLayoutSpec,
  validateThemeSpec,
} from "../src/themes.ts";

const dirs: string[] = [];
const hs: Harness[] = [];
afterEach(() => {
  for (const h of hs.splice(0)) { h.stop(); h.db.close(); }
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});

function ws(over: Partial<Config> = {}): Config {
  const d = mkdtempSync(join(tmpdir(), "pralite-theme-test-"));
  dirs.push(d);
  return loadConfig(d, {
    authFile: join(d, "auth.json"),
    globalLookDir: join(d, "global-look"),
    provider: { order: ["mock"] } as any,
    ...over,
  });
}

describe("theme & layout engine", () => {
  test("semua preset bawaan valid dan menyelesaikan varian light/dark tanpa warning", () => {
    const cfg = ws();
    const cat = loadCatalog({ dataDir: cfg.dataDir, globalDir: cfg.globalLookDir });
    expect(cat.errors).toEqual([]);
    expect(cat.themes.length).toBe(BUILTIN_THEMES.length);
    expect(cat.layouts.length).toBe(BUILTIN_LAYOUTS.length);
    expect(cat.mods.length).toBe(BUILTIN_MODS.length);

    for (const l of cat.layouts) {
      const r = resolveLook(cat, { layout: l.id });
      expect(r.warnings).toEqual([]);
      expect(r.variants.dark.vars["--bg"]).toMatch(/^#[0-9a-f]{6}/i);
      expect(r.variants.light.vars["--bg"]).toMatch(/^#[0-9a-f]{6}/i);
    }
  });

  test("luminansi & kontras tombol bekerja untuk tema terang dan gelap", () => {
    expect(isLightColor("#ffffff")).toBe(true);
    expect(isLightColor("#0e0f0f")).toBe(false);
    expect(contrastText("#7ee2a8")).toBe("#111214");
    expect(contrastText("#000080")).toBe("#f5f7f6");

    const paper = BUILTIN_THEMES.find((t) => t.id === "paper")!;
    const resolved = resolvePaletteTokens(paper);
    expect(resolved.isLight).toBe(true);
    expect(resolved.vars["--text"]).toBe("#1b1b1e");
    expect(resolved.vars["--btn-fg"]).toBe("#f5f7f6");
  });

  test("cascade: option patches + user overrides + enabled mods diterapkan berurutan", () => {
    const cfg = ws();
    const cat = loadCatalog({ dataDir: cfg.dataDir, globalDir: cfg.globalLookDir });
    const r = resolveLook(cat, {
      layout: "herdr-sheet",
      appearance: "light",
      layoutOptions: { "herdr-sheet": { pane_gaps: "12", sidebar_pos: "right" } },
      fontSize: 15,
      colors: { accent: "#ff5500" },
      enabledMods: ["token-meter", "crt-scanlines"],
    });
    expect(r.surface).toBe("islands");
    expect(r.gap).toBe(12);
    expect(r.radius).toBe(13);
    expect(r.structure.sidebar).toBe("right");
    expect(r.fontSize).toBe(15);
    expect(r.variants.light.themeId).toBe("paper");
    expect(r.variants.dark.themeId).toBe("graphite");
    expect(r.variants.light.vars["--accent"]).toBe("#ff5500");
    expect(r.enabledMods.map((m) => m.id)).toEqual(["token-meter", "crt-scanlines"]);
    expect(r.modCss).toContain("mod:crt-scanlines");

    // layout bisa membawa mod sendiri: dipasang lebih dulu, tanpa dobel dengan pilihan user
    const garden = resolveLook(cat, { layout: "code-garden", enabledMods: ["garden-bed", "token-meter"] });
    expect(garden.enabledMods.map((m) => m.id)).toEqual(["garden-sky", "garden-plants", "garden-bed", "token-meter"]);
    expect(garden.warnings).toEqual([]);
    // Code Garden opsional: tampilan default & layout lain tidak pernah menyalakannya sendiri
    const bawaan = resolveLook(cat);
    expect([bawaan.layoutId, bawaan.enabledMods]).toEqual(["pralite", []]);
    for (const l of cat.layouts.filter((x) => x.id !== "code-garden")) expect(resolveLook(cat, { layout: l.id }).enabledMods).toEqual([]);

    const office = resolveLook(cat, {
      layout: "office",
      appearance: "light",
      layoutOptions: { office: { palette_mode: "cream", office_weather: true } },
    });
    expect(office.warnings).toEqual([]);
    expect(office.structure.office).toBe(true);
    expect(office.structure.stage).toBe("office");
    expect(office.structure.officeWeather).toBe(true);
    expect(office.variants.light.themeId).toBe("office-cream");

    const phq = resolveLook(cat, {
      layout: "pixel-hq",
      appearance: "dark",
      layoutOptions: { "pixel-hq": { palette_mode: "night", music_corner: true } },
    });
    expect(phq.warnings).toEqual([]);
    expect(phq.structure.stage).toBe("pixel-hq");
    expect(phq.structure.pixelHqMusic).toBe(true);
    expect(phq.variants.dark.themeId).toBe("pixel-hq");
    expect(phq.variants.dark.vars["--accent"]).toBe("#89b4fa");
    expect(phq.radius).toBe(0);
    expect(phq.gap).toBe(0);

    const phqMod = resolveLook(cat, {
      layout: "pralite",
      enabledMods: ["pixel-hq"],
    });
    expect(phqMod.warnings).toEqual([]);
    expect(phqMod.enabledMods.map((m) => m.id)).toEqual(["pixel-hq"]);
    expect(phqMod.enabledMods[0]?.widget).toBe("pixel-hq");

    const isl = resolveLook(cat, {
      layout: "islands",
      appearance: "dark",
      layoutOptions: { islands: { palette_mode: "aurora", tab_bar: "joined", card_opacity: "translucent", island_gap: "16" } },
      enabledMods: ["islands-pills"],
    });
    expect(isl.warnings).toEqual([]);
    expect(isl.variants.dark.themeId).toBe("aurora-islands");
    expect(isl.gap).toBe(16);
    expect(isl.structure.tabPills).toBe("joined");
    expect(isl.structure.cardOpacity).toBe("translucent");
    expect(isl.enabledMods.map((m) => m.id)).toEqual(["islands-pills"]);

    const eva = resolveLook(cat, {
      layout: "eva",
      appearance: "dark",
      layoutOptions: { eva: { hud_motion: false, topo_backdrop: true, show_deck: true } },
    });
    expect(eva.warnings).toEqual([]);
    expect(eva.structure.stage).toBe("eva");
    expect(eva.structure.evaHud).toBe(true);
    expect(eva.structure.evaMotion).toBe(false);
    expect(eva.structure.evaTopo).toBe(true);
    expect(eva.variants.dark.themeId).toBe("eva");
    expect(eva.variants.dark.vars["--accent"]).toBe("#ff6a00");

    const evaDeckMod = resolveLook(cat, {
      layout: "pralite",
      enabledMods: ["eva-deck", "eva-hud"],
    });
    expect(evaDeckMod.warnings).toEqual([]);
    expect(evaDeckMod.enabledMods.map((m) => m.id)).toEqual(["eva-deck", "eva-hud"]);
    expect(evaDeckMod.enabledMods[0]?.widget).toBe("eva");

    const dex = resolveLook(cat, {
      layout: "pokedex",
      appearance: "dark",
      layoutOptions: { pokedex: { hard_mode: true, device_bezel: true, show_deck: true } },
    });
    expect(dex.warnings).toEqual([]);
    expect(dex.structure.stage).toBe("pokedex");
    expect(dex.structure.pokedexHud).toBe(true);
    expect(dex.structure.pokedexHardMode).toBe(true);
    expect(dex.variants.dark.themeId).toBe("pokedex");
    expect(dex.variants.dark.vars["--accent"]).toBe("#2cc8ff");

    const dexMod = resolveLook(cat, {
      layout: "pralite",
      enabledMods: ["pokedex-deck", "pokedex-bezel"],
    });
    expect(dexMod.warnings).toEqual([]);
    expect(dexMod.enabledMods.map((m) => m.id)).toEqual(["pokedex-deck", "pokedex-bezel"]);
    expect(dexMod.enabledMods[0]?.widget).toBe("pokedex");
  });

  test("file JSON rusak atau warna berbahaya tidak menjatuhkan catalog, fallback tetap aman", () => {
    const cfg = ws();
    mkdirSync(join(cfg.dataDir, "themes"), { recursive: true });
    mkdirSync(join(cfg.dataDir, "layouts"), { recursive: true });
    writeFileSync(join(cfg.dataDir, "themes", "broken.json"), "{ invalid json");
    writeFileSync(join(cfg.dataDir, "layouts", "bad.json"), JSON.stringify({ id: "bad", theme: "../evil" }));

    const cat = loadCatalog({ dataDir: cfg.dataDir, globalDir: cfg.globalLookDir });
    expect(cat.errors.length).toBe(2);
    const r = resolveLook(cat, { layout: "tidak-ada", enabledMods: ["mod-hantu"] });
    expect(r.layoutId).toBe("pralite");
    expect(r.warnings.length).toBe(2);

    const cleaned = sanitizeCustomCss(`@import url(https://evil.example); <style>body{}</style> .ok { color: red; background: url("javascript:alert(1)"); }`);
    expect(cleaned).not.toContain("@import");
    expect(cleaned).not.toContain("<style>");
    expect(cleaned).not.toContain("javascript:");
    expect(cleaned).toContain(".ok");

    expect(validateThemeSpec({ background: "red", foreground: "#fff", selection: "#000", ansi: [] }, "x", "workspace").ok).toBe(false);
    expect(validateLayoutSpec({ id: "x", options: { "1bad": { kind: "switch", label: "x", default: false } } }, "x", "workspace").ok).toBe(false);
  });

  test("clone, import, delete, check, & recipe markdown bekerja aman", () => {
    const cfg = ws();
    const dirsObj = { dataDir: cfg.dataDir, globalDir: cfg.globalLookDir };

    const c1 = cloneGalleryItem(dirsObj, { kind: "layout", id: "islands", scope: "workspace" });
    expect(c1.id).toBe("islands-copy");
    expect(existsSync(c1.file)).toBe(true);

    const c2 = cloneGalleryItem(dirsObj, { kind: "layout", id: "islands", scope: "workspace" });
    expect(c2.id).toBe("islands-copy-2");
    expect(() => cloneGalleryItem(dirsObj, { kind: "layout", id: "islands", as: "islands-copy", scope: "workspace" })).toThrow(/sudah ada/);

    const imp = importGalleryItem(dirsObj, {
      kind: "theme",
      scope: "global",
      data: {
        id: "nord-mini",
        title: "Nord Mini",
        background: "#2e3440",
        foreground: "#eceff4",
        selection: "#434c5e",
        ansi: ["#3b4252", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#88c0d0", "#e5e9f0"],
      },
    });
    expect(imp.id).toBe("nord-mini");

    const chk = checkGalleryFiles(dirsObj);
    expect(chk.ok).toBe(true);
    expect(chk.counts.layouts).toBe(BUILTIN_LAYOUTS.length + 2);
    expect(chk.counts.themes).toBe(BUILTIN_THEMES.length + 1);

    expect(() => deleteGalleryItem(dirsObj, { kind: "layout", id: "pralite" })).toThrow(/bawaan/);
    const del = deleteGalleryItem(dirsObj, { kind: "layout", id: "islands-copy", scope: "workspace" });
    expect(del.deleted.length).toBe(1);

    const recipe = formatRecipeMarkdown("layout", BUILTIN_LAYOUTS[0]!);
    expect(recipe).toContain("# Pralite Classic");
    expect(recipe).toContain("```json");
  });
});

describe("gateway look API, watcher sync, dan izin tool agen", () => {
  test("API /api/look* lengkap & CSRF protected; edit eksternal memicu SSE look.changed", async () => {
    const cfg = ws();
    const h = new Harness(cfg);
    hs.push(h);
    const s = serve(h, 0, "127.0.0.1");
    try {
      const base = `http://127.0.0.1:${s.port}`;
      const g1 = await (await fetch(`${base}/api/look`)).json();
      expect(g1.resolved.layoutId).toBe("pralite");

      // Ganti layout ke looseleaf via API
      const p1 = await (await fetch(`${base}/api/look`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ layout: "looseleaf", enabledMods: ["token-meter"] }),
      })).json();
      expect(p1.resolved.layoutId).toBe("looseleaf");
      expect(p1.resolved.variants.light.themeId).toBe("looseleaf");
      expect(p1.resolved.enabledMods.map((m: any) => m.id)).toEqual(["token-meter"]);

      // Ganti layout lagi harus reset theme override lama sambil mempertahankan mod
      await fetch(`${base}/api/look`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ theme: "dracula" }),
      });
      const p2 = await (await fetch(`${base}/api/look`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ layout: "win98" }),
      })).json();
      expect(p2.resolved.variants.light.themeId).toBe("win98");
      expect(p2.resolved.enabledMods.map((m: any) => m.id)).toEqual(["token-meter"]);

      // Clone, check, recipe, guide, reset
      const cloned = await fetch(`${base}/api/look/clone`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "layout", id: "win98", as: "win98-kustom" }),
      });
      expect(cloned.status).toBe(201);

      const chk = await (await fetch(`${base}/api/look/check`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
      expect(chk.ok).toBe(true);

      const rec = await (await fetch(`${base}/api/look/recipe?kind=layout&id=win98`)).json();
      expect(rec.markdown).toContain("# Pralite 98");

      const guide = await (await fetch(`${base}/api/look/guide`)).json();
      expect(guide.guide).toContain(".pralite/themes");

      // CSRF tanpa application/json ditolak
      expect((await fetch(`${base}/api/look`, { method: "POST", body: "{}" })).status).toBe(403);

      // Edit eksternal file tema terdeteksi oleh syncSettings()
      mkdirSync(join(cfg.dataDir, "themes"), { recursive: true });
      writeFileSync(
        join(cfg.dataDir, "themes", "ext-emerald.json"),
        JSON.stringify({
          id: "ext-emerald",
          background: "#0b1a14",
          foreground: "#d7f0e4",
          selection: "#1c3f31",
          ansi: ["#163327", "#f07a7a", "#7ee2a8", "#e8b35a", "#7ab8f0", "#c39cf0", "#6fd4c4", "#d7f0e4"],
        }),
      );
      h.syncSettings();
      expect(h.bus.recent(20).some((e) => e.type === "look.changed")).toBe(true);

      // Static HTML/JS/CSS dashboard disajikan no-store agar reload setelah update selalu segar
      const pdxCss = await fetch(`${base}/pokedex/pokedex.css`);
      expect(pdxCss.status).toBe(200);
      expect(pdxCss.headers.get("cache-control")).toContain("no-store");

      // Reset escape hatch
      const rst = await (await fetch(`${base}/api/look`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "reset" }),
      })).json();
      expect(rst.resolved.layoutId).toBe("pralite");
      expect(rst.resolved.enabledMods).toEqual([]);
    } finally {
      s.stop(true);
    }
  });

  test("agen diizinkan menulis .pralite/themes/*.json tapi tetap dilarang menyentuh .pralite/settings.json", async () => {
    const { toolsFor } = await import("../src/agent/tools.ts");
    const cfg = ws();
    const h = new Harness(cfg);
    hs.push(h);
    const write = toolsFor("work", cfg).find((t) => t.def.name === "write_file")!;
    const ctx = { cfg, beads: h.beads, memory: h.memory, followups: h.followups };

    const okMsg = await write.run(
      {
        path: ".pralite/themes/agent-sky.json",
        content: JSON.stringify({
          id: "agent-sky",
          background: "#0f172a",
          foreground: "#e2e8f0",
          selection: "#334155",
          ansi: ["#1e293b", "#f87171", "#4ade80", "#fbbf24", "#38bdf8", "#c084fc", "#2dd4bf", "#e2e8f0"],
        }),
      },
      ctx,
    );
    expect(okMsg).toContain("ditulis");
    expect(readFileSync(join(cfg.dataDir, "themes", "agent-sky.json"), "utf8")).toContain("agent-sky");

    expect(() => write.run({ path: ".pralite/settings.json", content: "{}" }, ctx)).toThrow(/dikelola harness/);
  });
});
