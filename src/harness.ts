import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { Beads } from "./beads.ts";
import type { Config, ProviderName } from "./config.ts";
import { openDb, type DB } from "./db.ts";
import { Bus } from "./events.ts";
import { Followups } from "./followups.ts";
import { Goals } from "./goals.ts";
import { AgentMemory, contextBudget, migrateMemory } from "./memory.ts";
import { cacheHitRate } from "./pricing.ts";
import { listProfiles } from "./profiles.ts";
import { buildProvider, parseEffort, parsePick, pickToString, type Effort, type FailoverProvider, type ModelPick, type Provider } from "./providers/index.ts";
import { Scheduler } from "./scheduler.ts";
import { loadCatalog, lookSignature, resolveLook, type LookDirs, type LookSettings } from "./themes.ts";
import { closeUsageSources } from "./usage.ts";
import { Watcher } from "./watcher.ts";
import { VERSION } from "./version.ts";

type Hook = (e: { run_id?: string; goal_id?: string; bead_id?: string; tool: string; args: any; result?: string }) => void | Promise<void>;

export class Harness {
  readonly db: DB;
  readonly bus: Bus;
  readonly beads: Beads;
  readonly memory: AgentMemory;
  readonly followups: Followups;
  readonly provider: FailoverProvider;
  readonly goals: Goals;
  readonly watcher: Watcher;
  readonly scheduler: Scheduler;
  readonly aborts = new Map<string, AbortController>();
  /** run yang sedang menunggu jawaban LLM → mulai menunggu (watcher memberi batas macet lebih longgar) */
  readonly llmInflight = new Map<string, number>();
  /** instruksi user yang menunggu dibaca run goal yang sedang jalan */
  readonly inbox = new Map<string, string[]>();
  readonly hooks: { beforeTool: Hook[]; afterTool: Hook[] } = { beforeTool: [], afterTool: [] };
  readonly owner = `${hostname()}:${process.pid}:${crypto.randomUUID().slice(0, 6)}`;
  readonly startedAt = Date.now();
  private lastLookSig = "";

  constructor(readonly cfg: Config, opts: { dbFile?: string; providers?: Partial<Record<ProviderName, Provider>> } = {}) {
    this.db = openDb(cfg.dataDir, opts.dbFile);
    this.bus = new Bus(this.db);
    this.beads = new Beads(cfg.workspace, cfg.beadsPrefix, "agent");
    this.beads.onChange = (reason) => reason === "local" && this.bus.emit("beads.changed", {}, { source: "local" });
    const migrated = migrateMemory(cfg);
    this.memory = new AgentMemory(cfg);
    this.followups = new Followups(this.db);
    this.provider = buildProvider(cfg, opts.providers);
    this.provider.onEvent = (type, data) => this.bus.emit(type, {}, data);
    this.goals = new Goals(this);
    this.watcher = new Watcher(this);
    this.scheduler = new Scheduler(this);
    try { this.provider.setPreferred(parsePick(this.settings().model)); } catch {}
    try { this.provider.effort = parseEffort(this.settings().effort); } catch {}
    if (migrated.length) this.bus.emit("memory.migrated", {}, { steps: migrated });
    this.lastLookSig = this.computeLookSig();
  }

  lookDirs(): LookDirs {
    return { dataDir: this.cfg.dataDir, globalDir: this.cfg.globalLookDir };
  }

  private computeLookSig(): string {
    return `${JSON.stringify(this.settings().look ?? null)}::${lookSignature(this.lookDirs())}`;
  }

  private settingsFile() {
    return join(this.cfg.dataDir, "settings.json");
  }
  settings(): { model?: string; effort?: string; look?: LookSettings } {
    const f = this.settingsFile();
    try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}; } catch { return {}; }
  }
  /** ganti model default (disimpan di .pralite/settings.json) */
  setModel(pick?: ModelPick) {
    this.provider.setPreferred(pick);
    writeFileSync(this.settingsFile(), JSON.stringify({ ...this.settings(), model: pickToString(pick) ?? undefined }, null, 2));
    this.bus.emit("model.changed", {}, { model: pickToString(pick) });
  }
  /** ganti effort default (disimpan di .pralite/settings.json); undefined = effort masing-masing provider */
  setEffort(effort?: Effort | string | null) {
    const e = parseEffort(effort);
    this.provider.effort = e;
    writeFileSync(this.settingsFile(), JSON.stringify({ ...this.settings(), effort: e }, null, 2));
    this.bus.emit("model.changed", {}, { effort: e ?? null });
  }
  lookCatalog() {
    return loadCatalog(this.lookDirs());
  }
  look() {
    const catalog = this.lookCatalog();
    const settings = this.settings().look ?? {};
    return { catalog, settings, resolved: resolveLook(catalog, settings) };
  }
  /** perbarui tampilan dashboard (disimpan di .pralite/settings.json) */
  updateLook(patch: (LookSettings & { op?: "reset" }) | Record<string, any>) {
    const curSettings = this.settings();
    let next: LookSettings;
    if (patch?.op === "reset") {
      next = {};
    } else {
      const prev = curSettings.look ?? {};
      next = { ...prev };
      const clearOrSet = <K extends keyof LookSettings>(k: K, val: unknown) => {
        if (val === null) delete next[k];
        else if (val !== undefined) next[k] = val as LookSettings[K];
      };
      if (patch.layout !== undefined) {
        clearOrSet("layout", patch.layout);
        // Switching layout resets per-layout theme/color overrides unless explicitly set in same update
        if (patch.theme === undefined) delete next.theme;
        if (patch.colors === undefined) delete next.colors;
        if (patch.monoFont === undefined) delete next.monoFont;
        if (patch.uiFont === undefined) delete next.uiFont;
        if (patch.fontSize === undefined) delete next.fontSize;
        if (patch.radius === undefined) delete next.radius;
        if (patch.gap === undefined) delete next.gap;
        if (patch.structure === undefined) delete next.structure;
      }
      clearOrSet("theme", patch.theme);
      clearOrSet("appearance", patch.appearance);
      if (patch.colors === null) delete next.colors;
      else if (patch.colors && typeof patch.colors === "object") {
        const merged = { ...(next.colors ?? {}) };
        for (const [k, v] of Object.entries(patch.colors)) {
          if (v === null || v === "") delete merged[k];
          else if (typeof v === "string") merged[k] = v;
        }
        if (Object.keys(merged).length) next.colors = merged;
        else delete next.colors;
      }
      clearOrSet("monoFont", patch.monoFont);
      clearOrSet("uiFont", patch.uiFont);
      clearOrSet("fontSize", typeof patch.fontSize === "number" ? patch.fontSize : patch.fontSize === null ? null : undefined);
      clearOrSet("radius", typeof patch.radius === "number" ? patch.radius : patch.radius === null ? null : undefined);
      clearOrSet("gap", typeof patch.gap === "number" ? patch.gap : patch.gap === null ? null : undefined);
      if (patch.structure === null) delete next.structure;
      else if (patch.structure && typeof patch.structure === "object") {
        next.structure = { ...(next.structure ?? {}), ...patch.structure };
      }
      if (patch.layoutOptions === null) delete next.layoutOptions;
      else if (patch.layoutOptions && typeof patch.layoutOptions === "object") {
        const opts = { ...(next.layoutOptions ?? {}) };
        for (const [lid, lmap] of Object.entries(patch.layoutOptions)) {
          if (lmap && typeof lmap === "object") opts[lid] = { ...(opts[lid] ?? {}), ...(lmap as Record<string, string | boolean>) };
        }
        next.layoutOptions = opts;
      }
      if (patch.enabledMods === null) delete next.enabledMods;
      else if (Array.isArray(patch.enabledMods)) {
        next.enabledMods = [...new Set(patch.enabledMods.filter((x: unknown): x is string => typeof x === "string"))];
      }
    }
    const updated = { ...curSettings, look: Object.keys(next).length ? next : undefined };
    writeFileSync(this.settingsFile(), JSON.stringify(updated, null, 2));
    this.notifyLookChanged("api");
    return this.look();
  }
  notifyLookChanged(source = "external") {
    this.lastLookSig = this.computeLookSig();
    this.bus.emit("look.changed", {}, { source, layout: this.settings().look?.layout ?? "pralite" });
  }
  /** ikuti perubahan settings.json / file tema dari proses lain (mis. `pralite model` atau `pralite theme`) */
  syncSettings() {
    const want = this.settings().model ?? null;
    if (want !== pickToString(this.provider.preferred)) {
      try {
        this.provider.setPreferred(parsePick(want));
        this.bus.emit("model.changed", {}, { model: want });
      } catch {}
    }
    let wantEffort: Effort | undefined;
    try { wantEffort = parseEffort(this.settings().effort); } catch {}
    if (wantEffort !== this.provider.effort) {
      this.provider.effort = wantEffort;
      this.bus.emit("model.changed", {}, { effort: wantEffort ?? null });
    }
    const sig = this.computeLookSig();
    if (sig !== this.lastLookSig) {
      this.notifyLookChanged("external");
    }
  }

  start() {
    this.watcher.start();
    this.scheduler.start();
  }

  stop() {
    this.watcher.stop();
    this.scheduler.stop();
    for (const c of this.aborts.values()) c.abort("shutdown");
    closeUsageSources(this);
  }

  /** ringkasan pemakaian DB ini sejak `since` (epoch ms): token, cache hit rate, biaya, per model & per jenis tool */
  usageSince(since: number) {
    const iso = new Date(since).toISOString();
    const t = this.db
      .query("SELECT COALESCE(SUM(tokens_in),0) tin, COALESCE(SUM(tokens_out),0) tout, COALESCE(SUM(tokens_cache_read),0) tcr, COALESCE(SUM(tokens_cache_write),0) tcw, COALESCE(SUM(cost_usd),0) cost, COUNT(DISTINCT run_id) runs, COUNT(*) calls FROM llm_calls WHERE ts >= ?")
      .get(iso) as any;
    const byModel = this.db
      .query("SELECT provider, model, COUNT(*) calls, SUM(tokens_in) tin, SUM(tokens_out) tout, SUM(tokens_cache_read) tcr, SUM(tokens_cache_write) tcw, SUM(cost_usd) cost FROM llm_calls WHERE ts >= ? AND model IS NOT NULL GROUP BY provider, model ORDER BY cost DESC, tin DESC")
      .all(iso) as any[];
    // token terbesar per jenis tool (perkiraan dari panjang output tool)
    const byTool = this.db
      .query("SELECT json_extract(body,'$.name') name, COUNT(*) n, SUM(LENGTH(json_extract(body,'$.content')))/4 tokens FROM messages WHERE role='tool' AND created_at >= ? GROUP BY name ORDER BY tokens DESC LIMIT 8")
      .all(iso) as any[];
    return {
      ...t,
      hitRate: cacheHitRate({ input: t.tin, cacheRead: t.tcr, cacheWrite: t.tcw }),
      byModel: byModel.map((m) => ({ ...m, hitRate: cacheHitRate({ input: m.tin, cacheRead: m.tcr, cacheWrite: m.tcw }) })),
      byTool,
    };
  }

  state() {
    const goals = this.goals.list().map((g) => ({ ...g, progress: this.beads.progress(g.epic_id), running: this.goals.isRunningHere(g.id) }));
    const runs = this.db
      .query("SELECT id,goal_id,bead_id,kind,status,provider,model,profile,attempt,step,tokens_in,tokens_out,tokens_cache_read,tokens_cache_write,cost_usd,error,started_at,ended_at,heartbeat_at,progress_at FROM runs ORDER BY started_at DESC LIMIT 60")
      .all();
    const mem = process.memoryUsage();
    return {
      now: Date.now(),
      owner: this.owner,
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      version: VERSION,
      workspace: this.cfg.workspace,
      providers: this.provider.status(),
      model: pickToString(this.provider.preferred),
      effort: this.provider.effort ?? null,
      goals,
      beads: this.beads.all(),
      runs,
      followups: this.followups.recent(50),
      memory: {
        profile: this.memory.profile,
        usage: this.memory.usage(),
        entries: { user: this.memory.entries("user"), profile: this.memory.entries("profile"), project: this.memory.entries("project") },
        context: {
          ...contextBudget(this.cfg),
          alloc: this.cfg.memory.alloc,
          compactAt: this.cfg.memory.compactAt,
          compactTokens: this.cfg.memory.compactTokens,
          stubBatchTokens: this.cfg.memory.stubBatchTokens,
        },
      },
      profiles: listProfiles(this.cfg).map((p) => ({ name: p.name, mode: p.mode, description: p.description, tools: p.tools ?? null, models: p.models ?? {}, effort: p.effort ?? null })),
      process: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
      tokens: this.usage24h(),
    };
  }

  /** ringkasan pemakaian 24 jam untuk state(): dashboard memanggil state() sering, laporan ini cukup segar 30 dtk */
  private usageCache?: { at: number; v: ReturnType<Harness["usageSince"]> };
  private usage24h() {
    const t = Date.now();
    if (!this.usageCache || t - this.usageCache.at > 30_000) this.usageCache = { at: t, v: this.usageSince(t - 864e5) };
    return this.usageCache.v;
  }
}
