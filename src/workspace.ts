/**
 * Workspace Explorer & Live Editor backend: safe path/symlink resolution,
 * directory tree + git status badges, file/content search, untruncated file reads,
 * atomic writes with SHA-256 conflict detection, and file/folder mutations.
 */
import { createHash } from "node:crypto";
import {
  type Dirent,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, posix, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import type { Harness } from "./harness.ts";

export const EDIT_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const LIST_LIMIT = 1000;
const SEARCH_LIMIT = 100;

export type GitBadge = "M" | "A" | "D" | "R" | "N" | "U";

export interface WorkspaceEntry {
  name: string;
  path: string;
  type: "directory" | "file" | "symlink";
  size: number;
  mtimeMs: number;
  hidden: boolean;
  ignored?: boolean;
  gitStatus?: GitBadge;
}

export interface EditorReadResult {
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
  hash: string | null;
  eol: "LF" | "CRLF";
  binary: boolean;
  truncated: boolean;
  editable: boolean;
  content: string | null;
  mime?: string;
  imageDataUrl?: string;
  gitStatus?: GitBadge;
}

export type WriteResult =
  | { ok: true; path: string; size: number; mtimeMs: number; hash: string; eol: "LF" | "CRLF" }
  | { conflict: true; path: string; diskHash: string; diskMtimeMs: number; diskSize: number; diskContent: string | null };

const BINARY_EXT = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "avif",
  "pdf", "zip", "gz", "tar", "tgz", "7z", "rar", "wasm",
  "mp3", "wav", "ogg", "mp4", "webm", "mov",
  "woff", "woff2", "ttf", "otf", "eot",
  "db", "sqlite", "sqlite3", "exe", "dll", "so", "dylib",
]);

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  bmp: "image/bmp",
  avif: "image/avif",
};

const EDITABLE_SPECIAL_NAMES = new Set([
  ".gitignore", ".gitattributes", ".editorconfig", ".env.example", ".prettierrc", ".eslintrc",
  "dockerfile", "makefile", "procfile", "readme", "license",
]);

export function sha256Hex(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

function isInsideRoot(rootReal: string, target: string): boolean {
  return target === rootReal || target.startsWith(rootReal.endsWith(sep) ? rootReal : rootReal + sep);
}

/** Rejects NULs, control chars, absolute/drive paths, and `..` escapes. */
export function sanitizeRelPath(raw: string, allowEmpty = false): string {
  const s = String(raw ?? "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!s) {
    if (allowEmpty) return "";
    throw new Error("path wajib diisi");
  }
  if (/[\x00-\x1f\x7f]/.test(s)) throw new Error("path tidak valid");
  if (/^[a-z]:/i.test(s) || isAbsolute(raw)) throw new Error("path harus relatif terhadap workspace");
  const parts = s.split("/").filter((p) => p && p !== ".");
  if (parts.some((p) => p === "..")) throw new Error("path di luar workspace");
  const clean = parts.join("/");
  if (!clean && !allowEmpty) throw new Error("path wajib diisi");
  return clean;
}

/** Protected harness/repo internals that UI file operations must never modify or leak. */
export function isProtectedPath(rel: string, mode: "read" | "write"): boolean {
  if (!rel) return mode === "write";
  const parts = rel.split("/");
  if (parts[0] === ".git") return true;
  if (parts[0] === ".pralite") {
    const sub = parts[1] ?? "";
    if (/^(pralite\.db|gateway-token|gateway-secret)/.test(sub)) return true;
    if (mode === "write") {
      // Only themes/layouts/mods are editable directly; settings.json/db stay managed by APIs.
      return !["themes", "layouts", "mods"].includes(sub);
    }
  }
  return false;
}

/** Resolves a relative workspace path safely, verifying realpath containment even across symlinks. */
export function resolveWorkspacePath(
  workspace: string,
  rawPath: string,
  opts: { allowEmpty?: boolean; mode?: "read" | "write" } = {},
): { rootReal: string; abs: string; rel: string } {
  const rel = sanitizeRelPath(rawPath, opts.allowEmpty ?? false);
  const mode = opts.mode ?? "read";
  if (isProtectedPath(rel, mode)) throw new Error("path internal terlindungi tidak dapat diakses");
  const rootReal = realpathSync(workspace);
  const candidate = rel ? resolve(rootReal, rel) : rootReal;
  if (!isInsideRoot(rootReal, candidate)) throw new Error("path di luar workspace");

  // Verify existing path or nearest existing ancestor resolves inside rootReal.
  let probe = candidate;
  while (true) {
    try {
      lstatSync(probe);
      const real = realpathSync(probe);
      if (!isInsideRoot(rootReal, real)) throw new Error("symlink mengarah ke luar workspace");
      break;
    } catch (err: any) {
      if (err?.code === "ENOENT") {
        const parent = dirname(probe);
        if (parent === probe) break;
        probe = parent;
        continue;
      }
      if (err?.message?.includes("workspace")) throw err;
      throw new Error("path tidak valid");
    }
  }

  return { rootReal, abs: candidate, rel };
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/**
 * Opsi git untuk perintah yang dijalankan harness DI HOST (dashboard, tool git_diff): jangan jalankan program yang
 * dikonfigurasi repo (.git/config bisa ditulis agen/isi repo kloningan): fsmonitor & hooks. Perintah git agen sendiri
 * berjalan di shell-nya (sandbox) dan tidak memakai ini.
 */
export const GIT_SAFE = ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${join(tmpdir(), "pralite-no-git-hooks")}`, "-c", "protocol.ext.allow=never"];

/**
 * git sinkron di proses gateway: dibatasi waktu (repo raksasa / NFS lambat tidak boleh membekukan dashboard) dan
 * tanpa kunci opsional (status dashboard tidak bertabrakan dengan git agen di index.lock), tanpa prompt kredensial.
 */
export const GIT_SYNC_TIMEOUT_MS = 20_000;
export const gitEnv = (base: Record<string, string | undefined> = process.env) => ({ ...base, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" });

export function runGitSync(workspace: string, args: string[], input?: string) {
  const proc = Bun.spawnSync(["git", "-C", workspace, ...GIT_SAFE, "-c", "core.quotepath=false", ...args], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: GIT_SYNC_TIMEOUT_MS,
    env: gitEnv(),
    stdin: input !== undefined ? Buffer.from(input, "utf8") : "ignore",
  });
  return {
    ok: proc.exitCode === 0,
    code: proc.exitCode,
    out: proc.stdout.toString("utf8"),
    err: proc.stderr.toString("utf8"),
  };
}

function statusFromPorcelain(x: string, y: string): GitBadge {
  if (x === "?" && y === "?") return "N";
  if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) return "U";
  if (x === "A" || y === "A") return "A";
  if (x === "D" || y === "D") return "D";
  if (x === "R" || y === "R") return "R";
  return "M";
}

const BADGE_RANK: Record<GitBadge, number> = { U: 5, M: 4, A: 3, R: 3, D: 2, N: 1 };

function pickHigherBadge(a: GitBadge | undefined, b: GitBadge): GitBadge {
  if (!a) return b;
  return BADGE_RANK[b] > BADGE_RANK[a] ? b : a;
}

export function collectGitStatusMap(workspace: string): {
  isGit: boolean;
  branch: string | null;
  head: string | null;
  files: Map<string, GitBadge>;
  dirs: Map<string, GitBadge>;
  counts: { staged: number; unstaged: number; untracked: number; conflicted: number };
} {
  const inside = runGitSync(workspace, ["rev-parse", "--is-inside-work-tree"]);
  const counts = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
  const files = new Map<string, GitBadge>();
  const dirs = new Map<string, GitBadge>();
  if (!inside.ok || inside.out.trim() !== "true") {
    return { isGit: false, branch: null, head: null, files, dirs, counts };
  }
  const branchRes = runGitSync(workspace, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headRes = runGitSync(workspace, ["rev-parse", "--short", "HEAD"]);
  const branch = branchRes.ok ? branchRes.out.trim() : null;
  const head = headRes.ok ? headRes.out.trim() : null;

  const st = runGitSync(workspace, ["status", "--porcelain=v1", "-z", "-uall"]);
  if (st.ok && st.out) {
    const tokens = st.out.split("\0");
    for (let i = 0; i < tokens.length; i++) {
      const rec = tokens[i];
      if (!rec || rec.length < 4) continue;
      const x = rec[0] ?? " ";
      const y = rec[1] ?? " ";
      const path = rec.slice(3);
      // Rename/copy entries have an extra NUL-terminated original path token.
      if (x === "R" || x === "C" || y === "R" || y === "C") i++;
      if (!path || path.startsWith(".pralite/")) continue;

      if (x === "?" && y === "?") counts.untracked++;
      else if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) counts.conflicted++;
      else {
        if (x !== " ") counts.staged++;
        if (y !== " ") counts.unstaged++;
      }

      const badge = statusFromPorcelain(x, y);
      files.set(path, badge);
      let dir = posix.dirname(path);
      while (dir && dir !== ".") {
        dirs.set(dir, pickHigherBadge(dirs.get(dir), badge));
        dir = posix.dirname(dir);
      }
    }
  }
  return { isGit: true, branch, head, files, dirs, counts };
}

function collectIgnoredSet(workspace: string, relPaths: string[]): Set<string> {
  if (!relPaths.length) return new Set();
  const res = runGitSync(workspace, ["check-ignore", "--stdin", "-z"], relPaths.join("\0") + "\0");
  if (!res.out) return new Set();
  return new Set(res.out.split("\0").filter(Boolean));
}

export function workspaceInfo(h: Harness) {
  const st = collectGitStatusMap(h.cfg.workspace);
  return {
    workspace: h.cfg.workspace,
    name: basename(h.cfg.workspace) || h.cfg.workspace,
    isGit: st.isGit,
    branch: st.branch,
    head: st.head,
    counts: st.counts,
  };
}

export function listWorkspaceDir(h: Harness, relPath = "", showHidden = false): {
  path: string;
  entries: WorkspaceEntry[];
  truncated: boolean;
} {
  const { rootReal, abs, rel } = resolveWorkspacePath(h.cfg.workspace, relPath, { allowEmpty: true, mode: "read" });
  const info = statSync(abs);
  if (!info.isDirectory()) throw new Error("target bukan folder");

  const dirents = readdirSync(abs, { withFileTypes: true });
  const entries: WorkspaceEntry[] = [];
  const git = collectGitStatusMap(rootReal);

  for (const d of dirents) {
    if (d.name === ".git") continue;
    const hidden = d.name.startsWith(".");
    if (!showHidden && hidden) continue;
    const childRel = rel ? `${rel}/${d.name}` : d.name;
    if (isProtectedPath(childRel, "read")) continue;
    const full = join(abs, d.name);
    let st: ReturnType<typeof statSync> | null = null;
    try {
      const lst = lstatSync(full);
      if (lst.isSymbolicLink()) {
        const targetReal = realpathSync(full);
        if (!isInsideRoot(rootReal, targetReal)) continue;
      }
      st = statSync(full);
    } catch {
      continue;
    }
    const type: WorkspaceEntry["type"] = st.isDirectory() ? "directory" : d.isSymbolicLink() ? "symlink" : "file";
    const gitStatus = type === "directory" ? git.dirs.get(childRel) : git.files.get(childRel);
    entries.push({
      name: d.name,
      path: childRel,
      type,
      size: type === "directory" ? 0 : st.size,
      mtimeMs: st.mtimeMs,
      hidden,
      ...(gitStatus ? { gitStatus } : {}),
    });
  }

  if (git.isGit && entries.length) {
    const ignored = collectIgnoredSet(rootReal, entries.map((e) => e.path));
    for (const e of entries) {
      if (ignored.has(e.path)) e.ignored = true;
    }
  }

  entries.sort((a, b) => {
    const ad = a.type === "directory" ? 0 : 1;
    const bd = b.type === "directory" ? 0 : 1;
    if (ad !== bd) return ad - bd;
    return naturalCompare(a.name, b.name);
  });

  return {
    path: rel,
    entries: entries.slice(0, LIST_LIMIT),
    truncated: entries.length > LIST_LIMIT,
  };
}

export interface FileSearchMatch {
  path: string;
  line?: number;
  snippet?: string;
  gitStatus?: GitBadge;
}

function isHiddenPath(rel: string): boolean {
  return rel.split("/").some((p) => p.startsWith("."));
}

export function searchWorkspace(
  h: Harness,
  query: string,
  mode: "files" | "content" = "files",
  showHidden = false,
): { results: FileSearchMatch[]; truncated: boolean } {
  const q = String(query ?? "").trim();
  if (!q || q.length > 512 || /[\x00-\x1f\x7f]/.test(q)) throw new Error("kata kunci pencarian tidak valid");

  const rootReal = realpathSync(h.cfg.workspace);
  const git = collectGitStatusMap(rootReal);
  const results: FileSearchMatch[] = [];
  let truncated = false;

  if (git.isGit) {
    if (mode === "files") {
      const res = runGitSync(rootReal, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
      const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      const seen = new Set<string>();
      for (const path of res.out.split("\0")) {
        if (!path || isProtectedPath(path, "read")) continue;
        if (!showHidden && isHiddenPath(path)) continue;
        const low = path.toLowerCase();
        if (!terms.every((t) => low.includes(t))) continue;
        if (seen.has(path)) continue;
        seen.add(path);
        results.push({ path, ...(git.files.get(path) ? { gitStatus: git.files.get(path) } : {}) });
        if (results.length >= SEARCH_LIMIT) {
          truncated = true;
          break;
        }
      }
      return { results, truncated };
    }

    const seenKeys = new Set<string>();
    const cmds = [
      ["grep", "--no-color", "--no-column", "-n", "-z", "-I", "-i", "-F", "-e", q, "--", "."],
      ["grep", "--no-color", "--no-column", "-n", "-z", "-I", "--untracked", "--exclude-standard", "-i", "-F", "-e", q, "--", "."],
    ];
    for (const args of cmds) {
      if (results.length >= SEARCH_LIMIT) break;
      const res = runGitSync(rootReal, args);
      if (res.code !== 0 && res.code !== 1) continue;
      // Format with -z: path\0line\0text\n
      const lines = res.out.split("\n");
      for (const raw of lines) {
        if (!raw) continue;
        const parts = raw.split("\0");
        if (parts.length < 3) continue;
        const path = (parts[0] ?? "").replace(/^\.\//, "");
        const line = Number(parts[1]);
        const snippet = parts.slice(2).join(" ").trim().slice(0, 220);
        if (!path || isProtectedPath(path, "read")) continue;
        if (!showHidden && isHiddenPath(path)) continue;
        const key = `${path}\0${line}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        results.push({ path, line: Number.isFinite(line) ? line : 1, snippet, ...(git.files.get(path) ? { gitStatus: git.files.get(path) } : {}) });
        if (results.length >= SEARCH_LIMIT) {
          truncated = true;
          break;
        }
      }
    }
    return { results, truncated };
  }

  // Non-git fallback traversal
  const qLower = q.toLowerCase();
  const stack = [""];
  let visited = 0;
  while (stack.length && results.length < SEARCH_LIMIT && visited < 5000) {
    const dir = stack.pop()!;
    const fullDir = dir ? join(rootReal, dir) : rootReal;
    let dirents: Dirent<string>[];
    try { dirents = readdirSync(fullDir, { withFileTypes: true, encoding: "utf8" }); } catch { continue; }
    for (const d of dirents) {
      if (d.name === ".git" || d.name === "node_modules") continue;
      if (!showHidden && d.name.startsWith(".")) continue;
      const rel = dir ? `${dir}/${d.name}` : d.name;
      if (isProtectedPath(rel, "read")) continue;
      visited++;
      if (d.isDirectory()) {
        stack.push(rel);
      } else if (d.isFile()) {
        if (mode === "files") {
          if (rel.toLowerCase().includes(qLower)) {
            results.push({ path: rel });
            if (results.length >= SEARCH_LIMIT) { truncated = true; break; }
          }
        } else {
          try {
            const st = statSync(join(rootReal, rel));
            if (st.size > 512 * 1024) continue;
            const buf = readFileSync(join(rootReal, rel));
            if (buf.subarray(0, 4096).includes(0)) continue;
            const lines = buf.toString("utf8").split(/\r?\n/);
            for (let i = 0; i < lines.length; i++) {
              if (lines[i].toLowerCase().includes(qLower)) {
                results.push({ path: rel, line: i + 1, snippet: lines[i].trim().slice(0, 220) });
                if (results.length >= SEARCH_LIMIT) { truncated = true; break; }
              }
            }
          } catch {}
        }
      }
      if (truncated) break;
    }
  }
  return { results, truncated };
}

function isBinaryBuffer(buf: Buffer, ext: string, nameLower: string): boolean {
  if (ext === "svg") return false;
  if (EDITABLE_SPECIAL_NAMES.has(nameLower)) return false;
  if (BINARY_EXT.has(ext)) return true;
  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  return sample.includes(0);
}

export function readEditorFile(h: Harness, relPath: string): EditorReadResult {
  const { rootReal, abs, rel } = resolveWorkspacePath(h.cfg.workspace, relPath, { mode: "read" });
  if (!existsSync(abs)) throw new Error("file tidak ditemukan");
  const st = statSync(abs);
  if (st.isDirectory()) throw new Error("folder tidak dapat dibuka sebagai file");
  if (!st.isFile()) throw new Error("hanya file reguler yang dapat dibuka");

  const name = basename(rel);
  const nameLower = name.toLowerCase();
  const ext = nameLower.includes(".") ? nameLower.split(".").pop() ?? "" : "";
  const imageMime = IMAGE_MIME[ext];
  const git = collectGitStatusMap(rootReal);
  const gitStatus = git.files.get(rel);

  if (imageMime && ext !== "svg") {
    const canInline = st.size <= IMAGE_PREVIEW_MAX_BYTES;
    const raw = canInline ? readFileSync(abs) : null;
    return {
      path: rel,
      name,
      size: st.size,
      mtimeMs: st.mtimeMs,
      hash: raw ? sha256Hex(raw) : null,
      eol: "LF",
      binary: true,
      truncated: !canInline,
      editable: false,
      content: null,
      mime: imageMime,
      ...(raw ? { imageDataUrl: `data:${imageMime};base64,${raw.toString("base64")}` } : {}),
      ...(gitStatus ? { gitStatus } : {}),
    };
  }

  const truncated = st.size > EDIT_MAX_BYTES;
  const raw = truncated ? readFileSync(abs).subarray(0, EDIT_MAX_BYTES) : readFileSync(abs);
  const binary = isBinaryBuffer(raw, ext, nameLower);
  if (binary) {
    return {
      path: rel,
      name,
      size: st.size,
      mtimeMs: st.mtimeMs,
      hash: null,
      eol: "LF",
      binary: true,
      truncated,
      editable: false,
      content: null,
      ...(ext === "pdf" ? { mime: "application/pdf" } : {}),
      ...(gitStatus ? { gitStatus } : {}),
    };
  }

  const text = raw.toString("utf8");
  const eol = text.includes("\r\n") ? "CRLF" : "LF";
  return {
    path: rel,
    name,
    size: st.size,
    mtimeMs: st.mtimeMs,
    hash: truncated ? null : sha256Hex(raw),
    eol,
    binary: false,
    truncated,
    editable: !truncated,
    content: text,
    ...(ext === "svg" ? { mime: "image/svg+xml" } : {}),
    ...(gitStatus ? { gitStatus } : {}),
  };
}

function writeAtomicPreserveMode(abs: string, buf: Buffer, mode?: number) {
  const dir = dirname(abs);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.pralite-edit-${process.pid}-${crypto.randomUUID().slice(0, 8)}.tmp`);
  writeFileSync(tmp, buf, mode !== undefined ? { mode } : undefined);
  renameSync(tmp, abs);
}

export function writeEditorFile(
  h: Harness,
  opts: { path: string; content: string; expectedHash?: string | null; force?: boolean },
): WriteResult {
  if (typeof opts.content !== "string") throw new Error("content harus string");
  const buf = Buffer.from(opts.content, "utf8");
  if (buf.length > EDIT_MAX_BYTES) throw new Error("ukuran file melebihi batas editor (2 MiB)");

  const { abs, rel } = resolveWorkspacePath(h.cfg.workspace, opts.path, { mode: "write" });
  let mode: number | undefined;
  if (existsSync(abs)) {
    const lst = lstatSync(abs);
    if (lst.isDirectory() || lst.isSymbolicLink()) throw new Error("tidak bisa menimpa folder atau symlink");
    mode = lst.mode;
    const diskBuf = readFileSync(abs);
    const diskHash = sha256Hex(diskBuf);
    if (opts.expectedHash && !opts.force && diskHash !== opts.expectedHash) {
      const diskSt = statSync(abs);
      const isBin = diskBuf.subarray(0, 8192).includes(0);
      return {
        conflict: true,
        path: rel,
        diskHash,
        diskMtimeMs: diskSt.mtimeMs,
        diskSize: diskSt.size,
        diskContent: isBin || diskBuf.length > EDIT_MAX_BYTES ? null : diskBuf.toString("utf8"),
      };
    }
  } else if (opts.expectedHash && !opts.force) {
    return {
      conflict: true,
      path: rel,
      diskHash: "",
      diskMtimeMs: 0,
      diskSize: 0,
      diskContent: null,
    };
  }

  writeAtomicPreserveMode(abs, buf, mode);
  const st = statSync(abs);
  const hash = sha256Hex(buf);
  const eol = opts.content.includes("\r\n") ? "CRLF" : "LF";
  h.bus.emit("fs.changed", {}, { path: rel, op: "write", source: "editor" });
  return { ok: true, path: rel, size: st.size, mtimeMs: st.mtimeMs, hash, eol };
}

export function createWorkspaceFile(h: Harness, relPath: string, content = "") {
  const { abs, rel } = resolveWorkspacePath(h.cfg.workspace, relPath, { mode: "write" });
  if (existsSync(abs)) throw new Error("file sudah ada");
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, { encoding: "utf8", flag: "wx" });
  h.bus.emit("fs.changed", {}, { path: rel, op: "create", source: "editor" });
  return readEditorFile(h, rel);
}

export function createWorkspaceDir(h: Harness, relPath: string) {
  const { abs, rel } = resolveWorkspacePath(h.cfg.workspace, relPath, { mode: "write" });
  if (existsSync(abs)) throw new Error("folder atau file dengan nama tersebut sudah ada");
  mkdirSync(abs, { recursive: true });
  h.bus.emit("fs.changed", {}, { path: rel, op: "mkdir", source: "editor" });
  return { ok: true, path: rel };
}

export function renameWorkspaceEntry(h: Harness, fromPath: string, toPath: string) {
  const from = resolveWorkspacePath(h.cfg.workspace, fromPath, { mode: "write" });
  const to = resolveWorkspacePath(h.cfg.workspace, toPath, { mode: "write" });
  if (!existsSync(from.abs)) throw new Error("sumber tidak ditemukan");
  if (existsSync(to.abs)) throw new Error("tujuan sudah ada");
  if (to.rel === from.rel) return { ok: true, from: from.rel, to: to.rel };
  if (to.rel.startsWith(from.rel + "/")) throw new Error("tidak bisa memindahkan folder ke dalam dirinya sendiri");
  mkdirSync(dirname(to.abs), { recursive: true });
  renameSync(from.abs, to.abs);
  h.bus.emit("fs.changed", {}, { path: to.rel, from: from.rel, op: "rename", source: "editor" });
  return { ok: true, from: from.rel, to: to.rel };
}

export function deleteWorkspaceEntry(h: Harness, relPath: string) {
  const { abs, rel } = resolveWorkspacePath(h.cfg.workspace, relPath, { mode: "write" });
  if (!existsSync(abs)) throw new Error("target tidak ditemukan");
  const lst = lstatSync(abs);
  rmSync(abs, { recursive: lst.isDirectory(), force: false });
  h.bus.emit("fs.changed", {}, { path: rel, op: "delete", source: "editor" });
  return { ok: true, path: rel, type: lst.isDirectory() ? "directory" : "file" };
}

export function uploadWorkspaceFile(
  h: Harness,
  opts: { directory?: string; filename: string; contentBase64: string; overwrite?: boolean },
) {
  const dir = resolveWorkspacePath(h.cfg.workspace, opts.directory ?? "", { allowEmpty: true, mode: "write" });
  if (!existsSync(dir.abs) || !statSync(dir.abs).isDirectory()) throw new Error("folder tujuan tidak valid");
  const name = basename(String(opts.filename ?? "").trim());
  if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\\") || /[\x00-\x1f\x7f]/.test(name)) {
    throw new Error("nama file upload tidak valid");
  }
  const rel = dir.rel ? `${dir.rel}/${name}` : name;
  const target = resolveWorkspacePath(h.cfg.workspace, rel, { mode: "write" });
  const buf = Buffer.from(String(opts.contentBase64 ?? ""), "base64");
  if (buf.length > UPLOAD_MAX_BYTES) throw new Error("ukuran upload melebihi 10 MiB");
  if (existsSync(target.abs)) {
    const lst = lstatSync(target.abs);
    if (lst.isDirectory() || lst.isSymbolicLink()) throw new Error("tidak bisa menimpa folder atau symlink");
    if (!opts.overwrite) throw new Error("file sudah ada");
  }
  writeAtomicPreserveMode(target.abs, buf);
  h.bus.emit("fs.changed", {}, { path: target.rel, op: "upload", source: "editor" });
  return { ok: true, path: target.rel, size: buf.length };
}

export function rawWorkspaceResponse(h: Harness, relPath: string, download = false): Response {
  const { abs, rel } = resolveWorkspacePath(h.cfg.workspace, relPath, { mode: "read" });
  if (!existsSync(abs)) return new Response("not found", { status: 404 });
  const st = statSync(abs);
  if (st.isDirectory()) {
    if (!download) return new Response("cannot preview directory", { status: 400 });
    // file internal (token, DB, .git) tidak ikut diarsipkan — sama seperti di explorer.
    // Async + streaming: arsip besar tidak memblokir event loop (heartbeat/lease proses ini).
    const exclude = [".git", "gateway-token", "gateway-secret", "pralite.db", "pralite.db-wal", "pralite.db-shm", "auth.json"].map((x) => `--exclude=${x}`);
    const proc = Bun.spawn(["tar", ...exclude, "-czf", "-", "-C", dirname(abs), "--", basename(abs)], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const archive = `${basename(abs) || "workspace"}.tar.gz`.replace(/["\r\n]/g, "_");
    return new Response(proc.stdout, {
      headers: {
        "content-type": "application/gzip",
        "content-disposition": `attachment; filename="${archive}"`,
        "x-content-type-options": "nosniff",
      },
    });
  }
  if (!st.isFile()) return new Response("not a file", { status: 400 });
  const name = basename(rel).replace(/["\r\n]/g, "_");
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const mime = IMAGE_MIME[ext] ?? (ext === "pdf" ? "application/pdf" : "application/octet-stream");
  const headers: Record<string, string> = {
    "content-type": download ? "application/octet-stream" : mime,
    "x-content-type-options": "nosniff",
  };
  if (download) headers["content-disposition"] = `attachment; filename="${name}"`;
  return new Response(Bun.file(abs), { headers });
}
