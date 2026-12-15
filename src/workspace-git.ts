/**
 * Git Inspector backend: Working Tree / Branch changes, Unified & Split diff payloads,
 * safe stage/unstage/discard actions with fingerprint checks, and paginated Commit History.
 */
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import type { Harness } from "./harness.ts";
import { GIT_SAFE, GIT_SYNC_TIMEOUT_MS, gitEnv, isProtectedPath, resolveWorkspacePath, runGitSync } from "./workspace.ts";

const DIFF_MAX_BYTES = 512 * 1024;
const UNTRACKED_LINE_COUNT_MAX_FILES = 500;
const SHA_RE = /^[a-f0-9]{7,64}$/i;

export type DiffKind = "staged" | "unstaged" | "untracked" | "conflicted" | "branch";

export interface GitChangeEntry {
  path: string;
  oldPath?: string;
  kind: DiffKind;
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "untracked" | "conflicted";
  additions?: number;
  deletions?: number;
  binary?: boolean;
  size?: number;
  mtimeMs?: number;
}

export interface GitDiffResult {
  path: string;
  kind: DiffKind;
  diff: string;
  additions: number;
  deletions: number;
  binary: boolean;
  truncated: boolean;
  oldContent: string | null;
  newContent: string | null;
}

export interface GitCommitSummary {
  sha: string;
  shortSha: string;
  author: string;
  authoredAt: string;
  subject: string;
}

function isGitRepo(workspace: string): boolean {
  const res = runGitSync(workspace, ["rev-parse", "--is-inside-work-tree"]);
  return res.ok && res.out.trim() === "true";
}

function hasHeadCommit(workspace: string): boolean {
  const res = runGitSync(workspace, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  return res.ok && Boolean(res.out.trim());
}

function mapStatusWord(code: string, kind: DiffKind): GitChangeEntry["status"] {
  if (kind === "untracked") return "untracked";
  if (kind === "conflicted") return "conflicted";
  if (code === "A") return "added";
  if (code === "D") return "deleted";
  if (code === "R") return "renamed";
  if (code === "C") return "copied";
  return "modified";
}

function isConflicted(x: string, y: string): boolean {
  return x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D");
}

/** Parses `git diff --numstat -z` output (handles renames `\0old\0new\0`). */
function parseNumstatZ(output: string): Map<string, { additions?: number; deletions?: number; binary?: boolean }> {
  const stats = new Map<string, { additions?: number; deletions?: number; binary?: boolean }>();
  if (!output) return stats;
  const parts = output.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec) continue;
    const cols = rec.split("\t");
    if (cols.length < 3) continue;
    const [aRaw, dRaw, ...rest] = cols;
    let path = rest.join("\t");
    if (!path) {
      // Rename/copy: `a\td\t\0old\0new\0`
      i++; // oldPath
      path = parts[++i] ?? "";
    }
    if (!path) continue;
    if (aRaw === "-" || dRaw === "-") {
      stats.set(path, { binary: true });
    } else {
      stats.set(path, { additions: Number(aRaw) || 0, deletions: Number(dRaw) || 0 });
    }
  }
  return stats;
}

function countFileLinesIfText(abs: string): { additions?: number; binary?: boolean; size: number; mtimeMs: number } | null {
  try {
    const st = statSync(abs);
    if (!st.isFile()) return null;
    if (st.size > DIFF_MAX_BYTES) return { size: st.size, mtimeMs: st.mtimeMs };
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) return { binary: true, size: st.size, mtimeMs: st.mtimeMs };
    if (buf.length === 0) return { additions: 0, size: 0, mtimeMs: st.mtimeMs };
    let lines = 1;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) lines++;
    if (buf[buf.length - 1] === 10) lines--;
    return { additions: lines, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

function listLocalBranches(workspace: string): string[] {
  const res = runGitSync(workspace, ["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"]);
  if (!res.ok) return [];
  return res.out.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.endsWith("/HEAD"));
}

function detectDefaultBranch(workspace: string, branches: string[]): string | null {
  const sym = runGitSync(workspace, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (sym.ok && sym.out.trim()) {
    const ref = sym.out.trim();
    const short = ref.replace(/^origin\//, "");
    if (branches.includes(short)) return short;
    if (branches.includes(ref)) return ref;
  }
  for (const cand of ["main", "master", "origin/main", "origin/master"]) {
    if (branches.includes(cand)) return cand;
  }
  return branches[0] ?? null;
}

function sanitizeRefName(workspace: string, ref: string): string {
  const clean = ref.trim();
  if (!clean || /[\x00-\x20~^:?*\[\\]/.test(clean) || clean.startsWith("-")) {
    throw new Error("nama branch tidak valid");
  }
  const verify = runGitSync(workspace, ["rev-parse", "--verify", "--quiet", `${clean}^{commit}`]);
  if (!verify.ok) throw new Error(`branch '${clean}' tidak ditemukan`);
  return clean;
}

export function gitChanges(h: Harness, opts: { mode?: "working" | "branch"; base?: string } = {}) {
  const rootReal = realpathSync(h.cfg.workspace);
  if (!isGitRepo(rootReal)) {
    return { isGit: false, branch: null, defaultBranch: null, branches: [], base: null, entries: [] as GitChangeEntry[] };
  }
  const branchRes = runGitSync(rootReal, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchRes.ok ? branchRes.out.trim() : null;
  const branches = listLocalBranches(rootReal);
  const defaultBranch = detectDefaultBranch(rootReal, branches);
  const mode = opts.mode === "branch" ? "branch" : "working";

  if (mode === "branch") {
    const chosen = opts.base ? sanitizeRefName(rootReal, opts.base) : defaultBranch ? sanitizeRefName(rootReal, defaultBranch) : null;
    if (!chosen || !hasHeadCommit(rootReal)) {
      return { isGit: true, branch, defaultBranch, branches, base: chosen, entries: [] as GitChangeEntry[] };
    }
    const mb = runGitSync(rootReal, ["merge-base", chosen, "HEAD"]);
    const baseSha = mb.ok && mb.out.trim() ? mb.out.trim() : chosen;
    const ns = runGitSync(rootReal, ["diff", "--name-status", "-z", "--find-renames", baseSha]);
    const num = runGitSync(rootReal, ["diff", "--numstat", "-z", "--find-renames", baseSha]);
    const stats = parseNumstatZ(num.out);
    const entries: GitChangeEntry[] = [];
    const tokens = ns.out.split("\0");
    for (let i = 0; i < tokens.length - 1; ) {
      const code = tokens[i++] ?? "";
      if (!code) continue;
      const renamed = code.startsWith("R") || code.startsWith("C");
      const first = tokens[i++] ?? "";
      const path = renamed ? (tokens[i++] ?? "") : first;
      if (!path || isProtectedPath(path, "read")) continue;
      entries.push({
        path,
        ...(renamed ? { oldPath: first } : {}),
        kind: "branch",
        status: mapStatusWord(code[0] ?? "M", "branch"),
        ...stats.get(path),
      });
    }
    return { isGit: true, branch, defaultBranch, branches, base: chosen, entries };
  }

  // Working tree changes
  const st = runGitSync(rootReal, ["status", "--porcelain=v1", "-z", "-uall"]);
  const stagedStats = hasHeadCommit(rootReal)
    ? parseNumstatZ(runGitSync(rootReal, ["diff", "--cached", "--numstat", "-z", "--find-renames"]).out)
    : parseNumstatZ(runGitSync(rootReal, ["diff", "--cached", "--numstat", "-z"]).out);
  const unstagedStats = parseNumstatZ(runGitSync(rootReal, ["diff", "--numstat", "-z", "--find-renames"]).out);

  const entries: GitChangeEntry[] = [];
  const untrackedPaths: string[] = [];
  const tokens = st.out.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const rec = tokens[i];
    if (!rec || rec.length < 4) continue;
    const x = rec[0] ?? " ";
    const y = rec[1] ?? " ";
    const path = rec.slice(3);
    let oldPath: string | undefined;
    if (x === "R" || x === "C" || y === "R" || y === "C") {
      oldPath = tokens[++i];
    }
    if (!path || path.startsWith(".pralite/") || isProtectedPath(path, "read")) continue;

    if (x === "?" && y === "?") {
      untrackedPaths.push(path);
      entries.push({ path, kind: "untracked", status: "untracked" });
      continue;
    }
    if (isConflicted(x, y)) {
      entries.push({ path, ...(oldPath ? { oldPath } : {}), kind: "conflicted", status: "conflicted" });
      continue;
    }
    if (x !== " ") {
      entries.push({
        path,
        ...(oldPath ? { oldPath } : {}),
        kind: "staged",
        status: mapStatusWord(x, "staged"),
        ...stagedStats.get(path),
      });
    }
    if (y !== " ") {
      entries.push({
        path,
        ...(oldPath ? { oldPath } : {}),
        kind: "unstaged",
        status: mapStatusWord(y, "unstaged"),
        ...unstagedStats.get(path),
      });
    }
  }

  // Populate size, mtime, and untracked line counts (within cap).
  const countUntrackedLines = untrackedPaths.length <= UNTRACKED_LINE_COUNT_MAX_FILES;
  for (const e of entries) {
    try {
      const { abs } = resolveWorkspacePath(rootReal, e.path, { mode: "read" });
      if (!existsSync(abs)) continue;
      if (e.kind === "untracked" && countUntrackedLines) {
        const info = countFileLinesIfText(abs);
        if (info) Object.assign(e, info);
      } else {
        const stFile = statSync(abs);
        if (stFile.isFile()) {
          e.size = stFile.size;
          e.mtimeMs = stFile.mtimeMs;
        }
      }
    } catch {}
  }

  const order: Record<DiffKind, number> = { conflicted: 0, unstaged: 1, staged: 2, untracked: 3, branch: 4 };
  entries.sort((a, b) => order[a.kind] - order[b.kind] || a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  return { isGit: true, branch, defaultBranch, branches, base: null, entries };
}

function readGitObjectText(workspace: string, spec: string): { text: string | null; binary: boolean } {
  const proc = Bun.spawnSync(["git", "-C", workspace, ...GIT_SAFE, "show", "--no-textconv", spec], { stdout: "pipe", stderr: "pipe", env: gitEnv(), timeout: GIT_SYNC_TIMEOUT_MS });
  if (proc.exitCode !== 0) return { text: null, binary: false };
  const buf = Buffer.from(proc.stdout);
  if (buf.length > DIFF_MAX_BYTES) return { text: null, binary: false };
  if (buf.subarray(0, 8192).includes(0)) return { text: null, binary: true };
  return { text: buf.toString("utf8"), binary: false };
}

function readWorktreeText(workspace: string, rel: string): { text: string | null; binary: boolean } {
  try {
    const { abs } = resolveWorkspacePath(workspace, rel, { mode: "read" });
    if (!existsSync(abs)) return { text: null, binary: false };
    const st = statSync(abs);
    if (!st.isFile() || st.size > DIFF_MAX_BYTES) return { text: null, binary: false };
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) return { text: null, binary: true };
    return { text: buf.toString("utf8"), binary: false };
  } catch {
    return { text: null, binary: false };
  }
}

function countDiffStats(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) additions++;
    else if (line.startsWith("-")) deletions++;
  }
  return { additions, deletions };
}

export function gitDiffDetail(
  h: Harness,
  opts: { path: string; kind?: DiffKind; mode?: "working" | "branch"; base?: string },
): GitDiffResult {
  const { rootReal, abs, rel } = resolveWorkspacePath(h.cfg.workspace, opts.path, { mode: "read" });
  if (!isGitRepo(rootReal)) throw new Error("workspace bukan repo git");

  const mode = opts.mode === "branch" ? "branch" : "working";
  const kind: DiffKind = mode === "branch" ? "branch" : (opts.kind ?? "unstaged");

  let diffRes: ReturnType<typeof runGitSync>;
  let oldObj: { text: string | null; binary: boolean } = { text: null, binary: false };
  let newObj: { text: string | null; binary: boolean } = { text: null, binary: false };

  if (kind === "branch") {
    const branches = listLocalBranches(rootReal);
    const def = detectDefaultBranch(rootReal, branches);
    const chosen = opts.base ? sanitizeRefName(rootReal, opts.base) : def ? sanitizeRefName(rootReal, def) : "HEAD";
    const mb = runGitSync(rootReal, ["merge-base", chosen, "HEAD"]);
    const baseRef = mb.ok && mb.out.trim() ? mb.out.trim() : chosen;
    diffRes = runGitSync(rootReal, ["diff", "--no-color", "--no-ext-diff", baseRef, "--", rel]);
    oldObj = readGitObjectText(rootReal, `${baseRef}:${rel}`);
    newObj = existsSync(abs) ? readWorktreeText(rootReal, rel) : readGitObjectText(rootReal, `HEAD:${rel}`);
    if (oldObj.text === null && !oldObj.binary) oldObj = { text: "", binary: false };
    if (newObj.text === null && !newObj.binary) newObj = { text: "", binary: false };
  } else if (kind === "untracked") {
    diffRes = runGitSync(rootReal, ["diff", "--no-color", "--no-ext-diff", "--no-index", "--", "/dev/null", rel]);
    oldObj = { text: "", binary: false };
    newObj = readWorktreeText(rootReal, rel);
  } else if (kind === "staged") {
    diffRes = runGitSync(rootReal, ["diff", "--cached", "--no-color", "--no-ext-diff", "--", rel]);
    oldObj = hasHeadCommit(rootReal) ? readGitObjectText(rootReal, `HEAD:${rel}`) : { text: "", binary: false };
    newObj = readGitObjectText(rootReal, `:${rel}`);
    if (oldObj.text === null && !oldObj.binary) oldObj = { text: "", binary: false };
    if (newObj.text === null && !newObj.binary) newObj = { text: "", binary: false };
  } else if (kind === "conflicted") {
    diffRes = runGitSync(rootReal, ["diff", "--cc", "--no-color", "--no-ext-diff", "--", rel]);
    oldObj = hasHeadCommit(rootReal) ? readGitObjectText(rootReal, `HEAD:${rel}`) : { text: null, binary: false };
    newObj = readWorktreeText(rootReal, rel);
  } else {
    // unstaged (or default fallback)
    diffRes = runGitSync(rootReal, ["diff", "--no-color", "--no-ext-diff", "--", rel]);
    if (!diffRes.out.trim() && hasHeadCommit(rootReal)) {
      const staged = runGitSync(rootReal, ["diff", "--cached", "--no-color", "--no-ext-diff", "--", rel]);
      if (staged.out.trim()) {
        diffRes = staged;
        oldObj = readGitObjectText(rootReal, `HEAD:${rel}`);
        newObj = readGitObjectText(rootReal, `:${rel}`);
      }
    }
    if (oldObj.text === null && newObj.text === null) {
      oldObj = readGitObjectText(rootReal, `:${rel}`);
      if (oldObj.text === null && !oldObj.binary && hasHeadCommit(rootReal)) {
        oldObj = readGitObjectText(rootReal, `HEAD:${rel}`);
      }
      newObj = existsSync(abs) ? readWorktreeText(rootReal, rel) : { text: "", binary: false };
    }
  }

  const rawDiff = diffRes.out ?? "";
  const truncated = Buffer.byteLength(rawDiff, "utf8") > DIFF_MAX_BYTES;
  const diff = truncated ? rawDiff.slice(0, DIFF_MAX_BYTES) : rawDiff;
  const binary = oldObj.binary || newObj.binary || /^Binary files /m.test(diff);
  const { additions, deletions } = binary ? { additions: 0, deletions: 0 } : countDiffStats(diff);

  return {
    path: rel,
    kind,
    diff,
    additions,
    deletions,
    binary,
    truncated,
    oldContent: binary ? null : oldObj.text,
    newContent: binary ? null : newObj.text,
  };
}

export type GitActionName = "stage" | "unstage" | "discard" | "delete_untracked" | "stage_all" | "unstage_all";

export function gitFileAction(
  h: Harness,
  opts: { action: GitActionName; path?: string; expectedSize?: number; expectedMtimeMs?: number },
) {
  const rootReal = realpathSync(h.cfg.workspace);
  if (!isGitRepo(rootReal)) throw new Error("workspace bukan repo git");

  const act = opts.action;
  if (act === "stage_all") {
    const res = runGitSync(rootReal, ["add", "-A"]);
    if (!res.ok) throw new Error(res.err.trim() || "gagal stage semua perubahan");
    h.bus.emit("fs.changed", {}, { op: act, source: "git" });
    return { ok: true, action: act };
  }
  if (act === "unstage_all") {
    const res = hasHeadCommit(rootReal)
      ? runGitSync(rootReal, ["reset", "HEAD", "--"])
      : runGitSync(rootReal, ["rm", "-r", "--cached", "--ignore-unmatch", "."]);
    if (!res.ok) throw new Error(res.err.trim() || "gagal unstage semua perubahan");
    h.bus.emit("fs.changed", {}, { op: act, source: "git" });
    return { ok: true, action: act };
  }

  const { abs, rel } = resolveWorkspacePath(rootReal, opts.path ?? "", { mode: "write" });

  // Destructive actions require freshness verification when fingerprint is provided.
  if (act === "discard" || act === "delete_untracked") {
    if (existsSync(abs)) {
      const st = lstatSync(abs);
      if (opts.expectedSize !== undefined && st.size !== opts.expectedSize) {
        throw new Error(`${rel} berubah di disk sejak refresh terakhir; muat ulang Changes lalu coba lagi`);
      }
      if (opts.expectedMtimeMs !== undefined && Math.abs(st.mtimeMs - opts.expectedMtimeMs) > 2) {
        throw new Error(`${rel} berubah di disk sejak refresh terakhir; muat ulang Changes lalu coba lagi`);
      }
    }
  }

  if (act === "stage") {
    const res = runGitSync(rootReal, ["add", "--", rel]);
    if (!res.ok) throw new Error(res.err.trim() || `gagal stage ${rel}`);
  } else if (act === "unstage") {
    const res = hasHeadCommit(rootReal)
      ? runGitSync(rootReal, ["reset", "HEAD", "--", rel])
      : runGitSync(rootReal, ["rm", "--cached", "--", rel]);
    if (!res.ok) throw new Error(res.err.trim() || `gagal unstage ${rel}`);
  } else if (act === "discard") {
    const res = runGitSync(rootReal, ["checkout", "--", rel]);
    if (!res.ok) throw new Error(res.err.trim() || `gagal discard ${rel}`);
  } else if (act === "delete_untracked") {
    const st = runGitSync(rootReal, ["status", "--porcelain=v1", "--", rel]);
    if (!st.out.startsWith("??")) throw new Error(`${rel} bukan file untracked`);
    if (existsSync(abs)) {
      const lst = lstatSync(abs);
      rmSync(abs, { recursive: lst.isDirectory(), force: false });
    }
  } else {
    throw new Error("aksi git tidak dikenali");
  }

  h.bus.emit("fs.changed", {}, { path: rel, op: act, source: "git" });
  return { ok: true, action: act, path: rel };
}

function assertSha(sha: string): string {
  const s = String(sha ?? "").trim();
  if (!SHA_RE.test(s)) throw new Error("commit sha tidak valid");
  return s;
}

export function gitCommits(h: Harness, opts: { head?: string; offset?: number; limit?: number } = {}) {
  const rootReal = realpathSync(h.cfg.workspace);
  if (!isGitRepo(rootReal) || !hasHeadCommit(rootReal)) {
    return { isGit: isGitRepo(rootReal), head: null, commits: [] as GitCommitSummary[], hasMore: false };
  }
  const offset = Math.max(0, Math.min(100_000, Math.trunc(opts.offset ?? 0)));
  const limit = Math.max(1, Math.min(100, Math.trunc(opts.limit ?? 30)));
  const head = opts.head ? assertSha(opts.head) : runGitSync(rootReal, ["rev-parse", "HEAD"]).out.trim();
  const res = runGitSync(rootReal, [
    "log",
    "-z",
    `--max-count=${limit + 1}`,
    `--skip=${offset}`,
    "--format=%H%x00%h%x00%an%x00%aI%x00%s",
    head,
  ]);
  if (!res.ok) throw new Error(res.err.trim() || "gagal membaca riwayat commit");
  const fields = res.out.split("\0");
  const commits: GitCommitSummary[] = [];
  for (let i = 0; i + 4 < fields.length; i += 5) {
    if (!fields[i]) break;
    commits.push({
      sha: fields[i],
      shortSha: fields[i + 1],
      author: fields[i + 2],
      authoredAt: fields[i + 3],
      subject: fields[i + 4],
    });
  }
  return {
    isGit: true,
    head,
    commits: commits.slice(0, limit),
    hasMore: commits.length > limit,
  };
}

export function gitCommitDetail(h: Harness, shaInput: string) {
  const rootReal = realpathSync(h.cfg.workspace);
  if (!isGitRepo(rootReal)) throw new Error("workspace bukan repo git");
  const sha = assertSha(shaInput);
  const meta = runGitSync(rootReal, ["show", "-s", "--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B", sha]);
  if (!meta.ok) throw new Error(meta.err.trim() || "commit tidak ditemukan");
  const fields = meta.out.split("\0");
  if (fields.length < 9) throw new Error("metadata commit tidak valid");
  const parents = (fields[1] ?? "").split(" ").filter(Boolean);
  const base = parents[0] ?? null;

  const diffArgs = base
    ? ["diff", "--no-ext-diff", "--find-renames", base, sha]
    : ["diff-tree", "--root", "--no-commit-id", "-r", "--find-renames", sha];
  const ns = runGitSync(rootReal, [...diffArgs, "--name-status", "-z"]);
  const num = runGitSync(rootReal, [...diffArgs, "--numstat", "-z"]);
  const stats = parseNumstatZ(num.out);

  const entries: GitChangeEntry[] = [];
  const tokens = ns.out.split("\0");
  for (let i = 0; i < tokens.length - 1; ) {
    const code = tokens[i++] ?? "";
    if (!code) continue;
    const renamed = code.startsWith("R") || code.startsWith("C");
    const first = tokens[i++] ?? "";
    const path = renamed ? (tokens[i++] ?? "") : first;
    if (!path) continue;
    entries.push({
      path,
      ...(renamed ? { oldPath: first } : {}),
      kind: "branch",
      status: mapStatusWord(code[0] ?? "M", "branch"),
      ...stats.get(path),
    });
  }

  const message = fields.slice(8).join("\0").replace(/\n+$/, "");
  return {
    sha: fields[0],
    parents,
    base,
    subject: message.split("\n")[0] ?? "",
    message,
    author: { name: fields[2], email: fields[3], date: fields[4] },
    committer: { name: fields[5], email: fields[6], date: fields[7] },
    entries,
  };
}

export function gitCommitFileDiff(h: Harness, shaInput: string, relPath: string): GitDiffResult {
  const rootReal = realpathSync(h.cfg.workspace);
  const { rel } = resolveWorkspacePath(rootReal, relPath, { mode: "read" });
  const sha = assertSha(shaInput);
  const detail = gitCommitDetail(h, sha);
  const entry = detail.entries.find((e) => e.path === rel);
  const parent = detail.base;

  const diffRes = parent
    ? runGitSync(rootReal, ["diff", "--no-color", "--no-ext-diff", "--find-renames", parent, sha, "--", ...(entry?.oldPath ? [entry.oldPath, rel] : [rel])])
    : runGitSync(rootReal, ["diff-tree", "--root", "--no-commit-id", "-p", "--no-color", "--no-ext-diff", sha, "--", rel]);

  const oldSpec = parent ? `${parent}:${entry?.oldPath ?? rel}` : null;
  const oldObj = oldSpec ? readGitObjectText(rootReal, oldSpec) : { text: "", binary: false };
  const newObj = entry?.status === "deleted" ? { text: "", binary: false } : readGitObjectText(rootReal, `${sha}:${rel}`);

  const rawDiff = diffRes.out ?? "";
  const truncated = Buffer.byteLength(rawDiff, "utf8") > DIFF_MAX_BYTES;
  const diff = truncated ? rawDiff.slice(0, DIFF_MAX_BYTES) : rawDiff;
  const binary = oldObj.binary || newObj.binary || /^Binary files /m.test(diff);
  const { additions, deletions } = binary ? { additions: 0, deletions: 0 } : countDiffStats(diff);

  return {
    path: rel,
    kind: "branch",
    diff,
    additions,
    deletions,
    binary,
    truncated,
    oldContent: binary ? null : oldObj.text,
    newContent: binary ? null : newObj.text,
  };
}

export function gitCommitFileContent(h: Harness, shaInput: string, relPath: string) {
  const rootReal = realpathSync(h.cfg.workspace);
  const { rel } = resolveWorkspacePath(rootReal, relPath, { mode: "read" });
  const sha = assertSha(shaInput);
  const obj = readGitObjectText(rootReal, `${sha}:${rel}`);
  if (obj.text === null && !obj.binary) throw new Error("file tidak ditemukan pada commit ini");
  return { sha, path: rel, binary: obj.binary, content: obj.text };
}
