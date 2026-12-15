/**
 * Modul .beads bawaan.
 * Format kompatibel dengan ekspor JSONL `bd` (Steve Yegge's beads): satu issue per baris,
 * `_type: "issue"`, dependency `blocks | related | parent-child | discovered-from`,
 * id bead induk = slug judul yang mudah dibaca (mis. `deploy-peluang-kerja`, bentrok → `-2`), anak `<parent>.<n>`;
 * judul tanpa huruf/angka → `<prefix>-<3 char>` seperti bd.
 * Sumber kebenaran untuk harness ini adalah `.beads/issues.jsonl` (bisa di-`bd import`).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { withLockSync } from "./filelock.ts";
import { join } from "node:path";

export type BeadStatus = "open" | "in_progress" | "blocked" | "closed";
export type DepType = "blocks" | "related" | "parent-child" | "discovered-from";
export const STATUSES: BeadStatus[] = ["open", "in_progress", "blocked", "closed"];

export interface Dep {
  issue_id: string;
  depends_on_id: string;
  type: DepType;
  created_at: string;
  created_by: string;
  metadata?: string;
}

export interface Bead {
  _type: "issue";
  id: string;
  title: string;
  description?: string;
  notes?: string;
  status: BeadStatus;
  priority: number; // 0 (kritis) .. 4 (backlog)
  issue_type: "epic" | "task" | "bug" | "feature" | "chore";
  assignee?: string;
  labels?: string[];
  close_reason?: string;
  created_at: string;
  created_by: string;
  updated_at: string;
  closed_at?: string;
  dependencies?: Dep[];
  dependency_count: number;
  dependent_count: number;
  comment_count: number;
}

const iso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const rand3 = () => Math.random().toString(36).slice(2, 5).padEnd(3, "0");

/** kata sambung yang tidak menambah makna di id */
const STOP = new Set(["dan", "yang", "di", "ke", "dari", "untuk", "dengan", "atau", "the", "a", "an", "of", "to", "and", "for", "in", "on", "tolong", "buatkan", "bikin", "bikinkan", "secara", "agar", "supaya", "pada", "ini", "itu"]);

/** judul → id pendek yang bisa dibaca: maks 4 kata penting, maks 28 huruf, huruf kecil + tanda hubung */
export function slugId(title: string): string {
  const words = title
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w && !STOP.has(w));
  let out = "";
  for (const w of words.slice(0, 4)) {
    const next = out ? `${out}-${w}` : w;
    if (next.length > 28) break;
    out = next;
  }
  return out || words[0]?.slice(0, 28) || "";
}

export class Beads {
  readonly dir: string;
  readonly file: string;
  private items = new Map<string, Bead>();
  private lastSig = "";
  onChange?: (reason: "local" | "external") => void;

  constructor(workspace: string, private prefix = "hx", private actor = "pralite") {
    this.dir = join(workspace, ".beads");
    this.file = join(this.dir, "issues.jsonl");
    mkdirSync(this.dir, { recursive: true });
    this.load();
  }

  /** Baca ulang file kalau diubah dari luar (bd, editor, git pull). */
  reloadIfChanged(): boolean {
    if (!existsSync(this.file)) return false;
    if (this.sig() === this.lastSig) return false;
    this.load();
    this.onChange?.("external");
    return true;
  }

  private load() {
    this.items.clear();
    if (!existsSync(this.file)) return;
    for (const line of readFileSync(this.file, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        if (o._type && o._type !== "issue") continue;
        this.items.set(o.id, { _type: "issue", ...o });
      } catch {}
    }
    this.lastSig = this.sig();
  }

  /** mtime + ukuran: dua tulisan dalam milidetik yang sama tetap terdeteksi */
  private sig(): string {
    try {
      const st = statSync(this.file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return "";
    }
  }

  /**
   * Ubah bead secara aman lintas proses (serve, assistant, worker, bd di terminal): kunci file, baca ulang
   * kalau berubah dari luar, terapkan perubahan, tulis atomik. Tanpa ini tulisan satu proses menimpa yang lain.
   */
  private mutate<T>(fn: () => T): T {
    return withLockSync(this.file, () => {
      if (existsSync(this.file) && this.sig() !== this.lastSig) {
        this.load();
        this.onChange?.("external");
      }
      const out = fn();
      this.save();
      return out;
    });
  }

  private save() {
    // hitung ulang counter seperti ekspor bd
    for (const b of this.items.values()) {
      b.dependency_count = (b.dependencies ?? []).filter((d) => d.type === "blocks").length;
      b.dependent_count = 0;
    }
    for (const b of this.items.values())
      for (const d of b.dependencies ?? []) if (d.type === "blocks") {
        const t = this.items.get(d.depends_on_id);
        if (t) t.dependent_count++;
      }
    const body = [...this.items.values()].map((b) => JSON.stringify(b)).join("\n") + "\n";
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, body);
    renameSync(tmp, this.file);
    this.lastSig = this.sig();
    this.onChange?.("local");
  }

  all(): Bead[] {
    return [...this.items.values()];
  }
  get(id: string): Bead | undefined {
    return this.items.get(id);
  }
  must(id: string): Bead {
    const b = this.items.get(id);
    if (!b) throw new Error(`bead ${id} tidak ditemukan`);
    return b;
  }

  parentOf(b: Bead): string | undefined {
    return b.dependencies?.find((d) => d.type === "parent-child")?.depends_on_id;
  }
  children(parentId: string): Bead[] {
    return this.all().filter((b) => this.parentOf(b) === parentId);
  }

  create(input: {
    title: string;
    description?: string;
    priority?: number;
    issue_type?: Bead["issue_type"];
    parent?: string;
    blocked_by?: string[];
    discovered_from?: string;
    labels?: string[];
  }): Bead {
    return this.mutate(() => this.createLocked(input));
  }

  private createLocked(input: Parameters<Beads["create"]>[0]): Bead {
    let id: string;
    if (input.parent) {
      this.must(input.parent);
      const n = this.children(input.parent).map((c) => Number(c.id.split(".").pop()) || 0);
      id = `${input.parent}.${(n.length ? Math.max(...n) : 0) + 1}`;
    } else {
      const base = slugId(input.title);
      if (base && !/^\d/.test(base)) {
        id = base;
        for (let i = 2; this.items.has(id); i++) id = `${base}-${i}`;
      } else {
        do id = `${this.prefix}-${rand3()}`; while (this.items.has(id));
      }
    }
    const t = iso();
    const b: Bead = {
      _type: "issue",
      id,
      title: input.title,
      ...(input.description ? { description: input.description } : {}),
      status: "open",
      priority: input.priority ?? 2,
      issue_type: input.issue_type ?? "task",
      ...(input.labels?.length ? { labels: input.labels } : {}),
      created_at: t,
      created_by: this.actor,
      updated_at: t,
      dependency_count: 0,
      dependent_count: 0,
      comment_count: 0,
    };
    const deps: Dep[] = [];
    const dep = (on: string, type: DepType) => deps.push({ issue_id: id, depends_on_id: on, type, created_at: t, created_by: this.actor, metadata: "{}" });
    if (input.parent) dep(input.parent, "parent-child");
    for (const on of input.blocked_by ?? []) { this.must(on); dep(on, "blocks"); }
    if (input.discovered_from) dep(input.discovered_from, "discovered-from");
    if (deps.length) b.dependencies = deps;
    this.items.set(id, b);
    return b;
  }

  update(id: string, patch: Partial<Pick<Bead, "title" | "description" | "status" | "priority" | "assignee" | "labels">> & { note?: string }): Bead {
    return this.mutate(() => {
      const b = this.must(id);
      const { note, ...given } = patch;
      const rest = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as typeof given;
      Object.assign(b, rest);
      if (note) b.notes = (b.notes ? b.notes + "\n" : "") + `[${iso()}] ${note}`;
      if (rest.status && rest.status !== "closed") { delete b.closed_at; delete b.close_reason; }
      b.updated_at = iso();
      return b;
    });
  }

  close(id: string, reason: string): Bead {
    return this.mutate(() => {
      const b = this.must(id);
      b.status = "closed";
      b.close_reason = reason;
      b.closed_at = b.updated_at = iso();
      return b;
    });
  }

  addDep(id: string, dependsOn: string, type: DepType = "blocks") {
    return this.mutate(() => {
      const b = this.must(id);
      this.must(dependsOn);
      if (id === dependsOn) throw new Error("bead tidak bisa bergantung pada dirinya sendiri");
      if (type === "blocks" && this.reaches(dependsOn, id)) throw new Error("dependency membuat siklus");
      b.dependencies = [...(b.dependencies ?? []).filter((d) => !(d.depends_on_id === dependsOn && d.type === type)),
        { issue_id: id, depends_on_id: dependsOn, type, created_at: iso(), created_by: this.actor, metadata: "{}" }];
      b.updated_at = iso();
    });
  }

  removeDep(id: string, dependsOn: string, type: DepType = "blocks") {
    return this.mutate(() => {
      const b = this.must(id);
      b.dependencies = (b.dependencies ?? []).filter((d) => !(d.depends_on_id === dependsOn && d.type === type));
      b.updated_at = iso();
    });
  }

  /**
   * Pindahkan epic yang sudah selesai (beserta semua langkahnya) ke `.beads/archive.jsonl`: issues.jsonl dibaca
   * & ditulis ulang di setiap perubahan, jadi harus tetap kecil. Return jumlah bead yang diarsipkan.
   */
  archive(epicIds: string[]): number {
    if (!epicIds.length) return 0;
    return this.mutate(() => {
      const out: Bead[] = [];
      const take = (id: string) => {
        const b = this.items.get(id);
        if (!b) return;
        this.items.delete(id);
        out.push(b);
        for (const k of this.children(id)) take(k.id);
      };
      for (const id of epicIds) take(id);
      if (out.length) appendFileSync(join(this.dir, "archive.jsonl"), out.map((b) => JSON.stringify(b)).join("\n") + "\n");
      return out.length;
    });
  }

  private reaches(from: string, to: string, seen = new Set<string>()): boolean {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (this.get(from)?.dependencies ?? []).some((d) => d.type === "blocks" && this.reaches(d.depends_on_id, to, seen));
  }

  blockers(b: Bead): Bead[] {
    return (b.dependencies ?? [])
      .filter((d) => d.type === "blocks")
      .map((d) => this.get(d.depends_on_id))
      .filter((x): x is Bead => !!x && x.status !== "closed");
  }

  /** Setara `bd ready`: open, bukan epic, tanpa blocker terbuka. */
  ready(parentId?: string): Bead[] {
    return this.all()
      .filter((b) => b.status === "open" && b.issue_type !== "epic")
      .filter((b) => !parentId || this.parentOf(b) === parentId)
      .filter((b) => this.blockers(b).length === 0)
      .sort((a, b) => a.priority - b.priority || a.created_at.localeCompare(b.created_at));
  }

  progress(epicId: string) {
    const c = this.children(epicId);
    const by = Object.fromEntries(STATUSES.map((s) => [s, c.filter((b) => b.status === s).length])) as Record<BeadStatus, number>;
    return { total: c.length, ...by };
  }
}
