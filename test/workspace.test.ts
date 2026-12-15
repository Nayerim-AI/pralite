import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { serve } from "../src/gateway.ts";
import { Harness } from "../src/harness.ts";
import type { Provider } from "../src/providers/types.ts";
import {
  createWorkspaceDir,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  listWorkspaceDir,
  rawWorkspaceResponse,
  readEditorFile,
  renameWorkspaceEntry,
  searchWorkspace,
  uploadWorkspaceFile,
  workspaceInfo,
  writeEditorFile,
} from "../src/workspace.ts";
import {
  gitChanges,
  gitCommitDetail,
  gitCommitFileContent,
  gitCommitFileDiff,
  gitCommits,
  gitDiffDetail,
  gitFileAction,
} from "../src/workspace-git.ts";
/** perilaku khusus Unix (sh, symlink tanpa hak admin, line ending git, CLI palsu ber-shebang) — diuji di CI Linux */
const WIN = process.platform === "win32";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) {
    try { fn(); } catch {}
  }
});

const mockProvider: Provider = {
  name: "mock",
  model: "mock-1",
  available: () => true,
  async chat() { return { text: "ok", toolCalls: [], usage: { input: 1, output: 1 } }; },
};

function makeHarness(withGit = false) {
  const dir = mkdtempSync(join(tmpdir(), "pralite-ws-"));
  const home = mkdtempSync(join(tmpdir(), "pralite-home-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  cleanup.push(() => rmSync(home, { recursive: true, force: true }));

  if (withGit) {
    Bun.spawnSync(["git", "init", "-b", "main"], { cwd: dir });
    Bun.spawnSync(["git", "config", "user.name", "Tester"], { cwd: dir });
    Bun.spawnSync(["git", "config", "user.email", "tester@example.com"], { cwd: dir });
  }

  const cfg = loadConfig(dir, {
    homeDir: home,
    authFile: join(home, "auth.json"),
    provider: { order: ["mock"] } as any,
  });
  const h = new Harness(cfg, { providers: { mock: mockProvider } });
  cleanup.push(() => {
    h.stop();
    h.db.close();
  });
  return { dir, home, h };
}

describe("workspace explorer & code editor", () => {
  test.skipIf(WIN)("menolak traversal, symlink keluar workspace, dan path internal terproteksi", () => {
    const { dir, h } = makeHarness(true);
    const outside = mkdtempSync(join(tmpdir(), "pralite-out-"));
    cleanup.push(() => rmSync(outside, { recursive: true, force: true }));
    writeFileSync(join(outside, "secret.txt"), "rahasia");
    symlinkSync(join(outside, "secret.txt"), join(dir, "leak.txt"));
    writeFileSync(join(dir, ".pralite", "gateway-token"), "tok-123");

    expect(() => readEditorFile(h, "../outside.txt")).toThrow();
    expect(() => readEditorFile(h, "/etc/passwd")).toThrow();
    expect(() => readEditorFile(h, "leak.txt")).toThrow(/symlink/);
    expect(() => readEditorFile(h, ".git/HEAD")).toThrow();
    expect(() => readEditorFile(h, ".pralite/pralite.db")).toThrow();
    expect(() => readEditorFile(h, ".pralite/gateway-token")).toThrow();
    expect(() => writeEditorFile(h, { path: ".pralite/settings.json", content: "{}" })).toThrow();

    // Custom themes under .pralite/themes remain editable.
    const saved = writeEditorFile(h, { path: ".pralite/themes/custom.json", content: '{"id":"custom"}' });
    expect("ok" in saved && saved.ok).toBe(true);
    expect(readEditorFile(h, ".pralite/themes/custom.json").content).toBe('{"id":"custom"}');
  });

  test("listing mendukung folder-first, natural sort, hidden toggle, dan gitignore", () => {
    const { dir, h } = makeHarness(false);
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "file10.txt"), "10");
    writeFileSync(join(dir, "file2.txt"), "2");
    writeFileSync(join(dir, ".env.local"), "A=1");

    const pub = listWorkspaceDir(h, "", false);
    expect(pub.entries.map((e) => e.name)).toEqual(["src", "file2.txt", "file10.txt"]);

    const hid = listWorkspaceDir(h, "", true);
    expect(hid.entries.some((e) => e.name === ".env.local" && e.hidden)).toBe(true);
  });

  test("baca utuh, tulis atomik, deteksi konflik SHA-256 saat berubah atau terhapus di disk", () => {
    const { dir, h } = makeHarness(false);
    const big = "line\n".repeat(25_000); // > 80_000 chars (must NOT truncate in editor!)
    writeFileSync(join(dir, "big.ts"), big);
    writeFileSync(join(dir, "win.txt"), "a\r\nb\r\n");
    writeFileSync(join(dir, "bin.dat"), Buffer.from([0x00, 0x01, 0x02]));

    const rd = readEditorFile(h, "big.ts");
    expect(rd.editable).toBe(true);
    expect(rd.truncated).toBe(false);
    expect(rd.content).toBe(big);
    expect(rd.eol).toBe("LF");
    expect(readEditorFile(h, "win.txt").eol).toBe("CRLF");
    expect(readEditorFile(h, "bin.dat").editable).toBe(false);
    expect(readEditorFile(h, "bin.dat").binary).toBe(true);

    // Save succeeds with matching expectedHash.
    const w1 = writeEditorFile(h, { path: "big.ts", content: big + "// end\n", expectedHash: rd.hash });
    expect("ok" in w1 && w1.ok).toBe(true);
    if (!("ok" in w1)) throw new Error("expected ok");

    // External modification triggers 409-style conflict without overwriting.
    writeFileSync(join(dir, "big.ts"), "edited by agent\n");
    const c1 = writeEditorFile(h, { path: "big.ts", content: "edited by user\n", expectedHash: w1.hash });
    expect("conflict" in c1 && c1.conflict).toBe(true);
    if ("conflict" in c1) expect(c1.diskContent).toBe("edited by agent\n");
    expect(readFileSync(join(dir, "big.ts"), "utf8")).toBe("edited by agent\n");

    // Force overwrite succeeds.
    const w2 = writeEditorFile(h, { path: "big.ts", content: "edited by user\n", expectedHash: w1.hash, force: true });
    expect("ok" in w2 && w2.ok).toBe(true);
    if (!("ok" in w2)) throw new Error("expected ok");

    // External deletion triggers conflict if expectedHash was set.
    rmSync(join(dir, "big.ts"));
    const c2 = writeEditorFile(h, { path: "big.ts", content: "recreate?", expectedHash: w2.hash });
    expect("conflict" in c2 && c2.conflict).toBe(true);
  });

  test("CRUD file/folder, upload, search nama/isi, dan download arsip folder", async () => {
    const { dir, h } = makeHarness(false);
    createWorkspaceDir(h, "docs/nested");
    createWorkspaceFile(h, "docs/nested/guide.md", "# Halo Pralite\nbaris cari kode\n");
    expect(() => createWorkspaceFile(h, "docs/nested/guide.md", "dup")).toThrow();

    const uploaded = uploadWorkspaceFile(h, {
      directory: "docs",
      filename: "note.txt",
      contentBase64: Buffer.from("hello upload").toString("base64"),
    });
    expect(uploaded.path).toBe("docs/note.txt");

    renameWorkspaceEntry(h, "docs/note.txt", "docs/nested/note2.txt");
    expect(() => renameWorkspaceEntry(h, "docs", "docs/nested/sub")).toThrow();

    const byName = searchWorkspace(h, "guide", "files");
    expect(byName.results.map((r) => r.path)).toEqual(["docs/nested/guide.md"]);

    const byContent = searchWorkspace(h, "cari kode", "content");
    expect(byContent.results[0]).toMatchObject({ path: "docs/nested/guide.md", line: 2 });

    const dl = rawWorkspaceResponse(h, "docs", true);
    expect(dl.headers.get("content-type")).toBe("application/gzip");
    expect((await dl.arrayBuffer()).byteLength).toBeGreaterThan(20);

    deleteWorkspaceEntry(h, "docs/nested/note2.txt");
    expect(() => readEditorFile(h, "docs/nested/note2.txt")).toThrow();
    expect(existsInDir(dir, "docs/nested/guide.md")).toBe(true);
  });
});

function existsInDir(dir: string, rel: string) {
  try {
    readFileSync(join(dir, rel));
    return true;
  } catch {
    return false;
  }
}

describe("git inspector: status, diff, actions & commits", () => {
  test.skipIf(WIN)("tree badges, changes, split/unified diff, fingerprint guard, dan riwayat commit", () => {
    const { dir, h } = makeHarness(true);
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, ".gitignore"), "ignored.log\n");
    writeFileSync(join(dir, "ignored.log"), "noise");
    writeFileSync(join(dir, "src/app.ts"), "const a = 1;\nconst b = 2;\n");
    writeFileSync(join(dir, "old.txt"), "hello\n");
    Bun.spawnSync(["git", "add", "."], { cwd: dir });
    Bun.spawnSync(["git", "commit", "-m", "initial commit"], { cwd: dir });

    // Modify, add untracked, and rename a file.
    writeFileSync(join(dir, "src/app.ts"), "const a = 1;\nconst b = 99;\nconst c = 3;\n");
    writeFileSync(join(dir, "new.md"), "# Baru\nbaris 2\n");
    Bun.spawnSync(["git", "mv", "old.txt", "renamed.txt"], { cwd: dir });

    const info = workspaceInfo(h);
    expect(info.isGit).toBe(true);
    expect(info.branch).toBe("main");
    expect(info.counts).toMatchObject({ staged: 1, unstaged: 1, untracked: 1 });

    // Tree marks folder `src` with rolled-up M badge and `ignored.log` as ignored.
    const rootList = listWorkspaceDir(h, "", false);
    const srcDir = rootList.entries.find((e) => e.name === "src");
    const ignoredFile = rootList.entries.find((e) => e.name === "ignored.log");
    expect(srcDir?.gitStatus).toBe("M");
    expect(ignoredFile?.ignored).toBe(true);

    // Search content across tracked and untracked files.
    const found = searchWorkspace(h, "baris 2", "content");
    expect(found.results[0]).toMatchObject({ path: "new.md", line: 2 });

    // Changes summary + diff contents.
    const ch = gitChanges(h, { mode: "working" });
    expect(ch.entries.some((e) => e.path === "src/app.ts" && e.kind === "unstaged" && e.additions === 2 && e.deletions === 1)).toBe(true);
    expect(ch.entries.some((e) => e.path === "new.md" && e.kind === "untracked" && e.additions === 2)).toBe(true);
    expect(ch.entries.some((e) => e.path === "renamed.txt" && e.oldPath === "old.txt" && e.kind === "staged")).toBe(true);

    const diffUnstaged = gitDiffDetail(h, { path: "src/app.ts", kind: "unstaged" });
    expect(diffUnstaged.oldContent).toContain("const b = 2;");
    expect(diffUnstaged.newContent).toContain("const b = 99;");
    expect(diffUnstaged.additions).toBe(2);

    const diffUntracked = gitDiffDetail(h, { path: "new.md", kind: "untracked" });
    expect(diffUntracked.oldContent).toBe("");
    expect(diffUntracked.newContent).toContain("# Baru");

    // Fingerprint mismatch blocks destructive discard.
    const appEntry = ch.entries.find((e) => e.path === "src/app.ts" && e.kind === "unstaged")!;
    expect(() =>
      gitFileAction(h, { action: "discard", path: "src/app.ts", expectedSize: (appEntry.size ?? 0) + 10 }),
    ).toThrow(/berubah/);

    // Stage & unstage & discard with valid fingerprint.
    gitFileAction(h, { action: "stage", path: "src/app.ts" });
    expect(gitChanges(h).entries.some((e) => e.path === "src/app.ts" && e.kind === "staged")).toBe(true);
    gitFileAction(h, { action: "unstage", path: "src/app.ts" });
    gitFileAction(h, { action: "discard", path: "src/app.ts", expectedSize: appEntry.size, expectedMtimeMs: appEntry.mtimeMs });
    expect(readFileSync(join(dir, "src/app.ts"), "utf8")).toBe("const a = 1;\nconst b = 2;\n");

    // Commit & check commit history APIs.
    Bun.spawnSync(["git", "add", "."], { cwd: dir });
    Bun.spawnSync(["git", "commit", "-m", "second commit\n\ndetails here"], { cwd: dir });

    const log = gitCommits(h);
    expect(log.commits).toHaveLength(2);
    expect(log.commits[0].subject).toBe("second commit");

    const detail = gitCommitDetail(h, log.commits[0].sha);
    expect(detail.message).toContain("details here");
    expect(detail.entries.some((e) => e.path === "new.md" && e.status === "added")).toBe(true);
    expect(detail.entries.some((e) => e.path === "renamed.txt" && e.status === "renamed")).toBe(true);

    const cDiff = gitCommitFileDiff(h, log.commits[0].sha, "renamed.txt");
    expect(cDiff.newContent).toBe("hello\n");
    const cFile = gitCommitFileContent(h, log.commits[1].sha, "src/app.ts");
    expect(cFile.content).toContain("const b = 2;");
  });

  test("gateway HTTP API: read/write conflict 409, CRUD, dan git endpoints dengan guard CSRF", async () => {
    const { dir, h } = makeHarness(true);
    writeFileSync(join(dir, "hello.ts"), "export const x = 1;\n");
    Bun.spawnSync(["git", "add", "."], { cwd: dir });
    Bun.spawnSync(["git", "commit", "-m", "init"], { cwd: dir });

    const srv = serve(h, 0, "127.0.0.1");
    cleanup.push(() => srv.stop(true));
    const base = `http://127.0.0.1:${srv.port}`;

    const rd = (await fetch(`${base}/api/fs/read?path=hello.ts`).then((r) => r.json())) as any;
    expect(rd.content).toBe("export const x = 1;\n");
    expect(rd.editable).toBe(true);

    // Save succeeds.
    const r1 = await fetch(`${base}/api/fs/write`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "hello.ts", content: "export const x = 2;\n", expectedHash: rd.hash }),
    });
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as any;
    expect(j1.ok).toBe(true);

    // Stale hash returns 409 Conflict.
    const r2 = await fetch(`${base}/api/fs/write`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "hello.ts", content: "export const x = 3;\n", expectedHash: rd.hash }),
    });
    expect(r2.status).toBe(409);
    const j2 = (await r2.json()) as any;
    expect(j2.conflict).toBe(true);
    expect(j2.diskContent).toBe("export const x = 2;\n");

    // Cross-origin POST is rejected by CSRF guard.
    const csrf = await fetch(`${base}/api/fs/mkdir`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ path: "oops" }),
    });
    expect(csrf.status).toBe(403);

    // Commits endpoint returns initial commit.
    const commits = (await fetch(`${base}/api/git/commits`).then((r) => r.json())) as any;
    expect(commits.commits).toHaveLength(1);
    expect(commits.commits[0].subject).toBe("init");
  });
});
