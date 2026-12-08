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
import { buildProvider, parsePick, pickToString, type FailoverProvider, type ModelPick, type Provider } from "./providers/index.ts";
import { Scheduler } from "./scheduler.ts";
import { Watcher } from "./watcher.ts";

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
  /** instruksi user yang menunggu dibaca run goal yang sedang jalan */
  readonly inbox = new Map<string, string[]>();
  readonly hooks: { beforeTool: Hook[]; afterTool: Hook[] } = { beforeTool: [], afterTool: [] };
  readonly owner = `${hostname()}:${process.pid}:${crypto.randomUUID().slice(0, 6)}`;
  readonly startedAt = Date.now();

  constructor(readonly cfg: Config, opts: { dbFile?: string; providers?: Partial<Record<ProviderName, Provider>> } = {}) {
    this.db = openDb(cfg.dataDir, opts.dbFile);
    this.bus = new Bus(this.db);
    this.beads = new Beads(cfg.workspace, cfg.beadsPrefix, "agent");
    this.beads.onChange = (reason) => reason === "local" && this.bus.emit("beads.changed", {}, { source: "local" });
    const migrated = migrateMemory(cfg);
    this.memory = new AgentMemory(cfg);
    this.followups = new Followups(this.db);
    this.provider = buildProvider(cfg, opts.providers);
    this.goals = new Goals(this);
    this.watcher = new Watcher(this);
    this.scheduler = new Scheduler(this);
    try { this.provider.setPreferred(parsePick(this.settings().model)); } catch {}
    if (migrated.length) this.bus.emit("memory.migrated", {}, { steps: migrated });
  }

  private settingsFile() {
    return join(this.cfg.dataDir, "settings.json");
  }
  settings(): { model?: string } {
    const f = this.settingsFile();
    try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}; } catch { return {}; }
  }
  /** ganti model default (disimpan di .pralite/settings.json) */
  setModel(pick?: ModelPick) {
    this.provider.setPreferred(pick);
    writeFileSync(this.settingsFile(), JSON.stringify({ ...this.settings(), model: pickToString(pick) ?? undefined }, null, 2));
    this.bus.emit("model.changed", {}, { model: pickToString(pick) });
  }
  /** ikuti perubahan settings.json dari proses lain (mis. `pralite model` saat server jalan) */
  syncSettings() {
    const want = this.settings().model ?? null;
    if (want !== pickToString(this.provider.preferred)) {
      try {
        this.provider.setPreferred(parsePick(want));
        this.bus.emit("model.changed", {}, { model: want });
      } catch {}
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
  }

  /** ringkasan pemakaian sejak `since` (epoch ms): token, cache hit rate, biaya, per model & per jenis tool */
  usageSince(since: number) {
    const iso = new Date(since).toISOString();
    const t = this.db
      .query("SELECT COALESCE(SUM(tokens_in),0) tin, COALESCE(SUM(tokens_out),0) tout, COALESCE(SUM(tokens_cache_read),0) tcr, COALESCE(SUM(tokens_cache_write),0) tcw, COALESCE(SUM(cost_usd),0) cost, COUNT(*) runs FROM runs WHERE started_at >= ?")
      .get(iso) as any;
    const byModel = this.db
      .query("SELECT provider, model, SUM(tokens_in) tin, SUM(tokens_out) tout, SUM(tokens_cache_read) tcr, SUM(tokens_cache_write) tcw, SUM(cost_usd) cost FROM runs WHERE started_at >= ? AND model IS NOT NULL GROUP BY provider, model ORDER BY cost DESC, tin DESC")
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
      workspace: this.cfg.workspace,
      providers: this.provider.status(),
      model: pickToString(this.provider.preferred),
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
      profiles: listProfiles(this.cfg).map((p) => ({ name: p.name, mode: p.mode, description: p.description, tools: p.tools ?? null, models: p.models ?? {} })),
      process: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
      tokens: this.usageSince(Date.now() - 864e5),
    };
  }
}
