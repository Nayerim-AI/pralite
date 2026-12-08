// Workspace Inspector (Roamgate-inspired) + Live Code & Markdown Editor (Orca-inspired) for Pralite.
import {
  Compartment,
  createBaseExtensions,
  EditorState,
  EditorView,
  highlightCodeLines,
  keymap,
  languageForPath,
  openSearchPanel,
} from "./vendor/cm.js";
import { renderDiffHtml } from "./diff-view.js";
import { $, ago, esc, fmtBytes, md } from "./util.js";

const PREVIEW_EXT_MD = /\.(md|markdown|mdown|mkdn|mdx)$/i;
const PREVIEW_EXT_HTML = /\.(html|htm)$/i;
const PREVIEW_EXT_SVG = /\.svg$/i;

const GIT_BADGE_LABEL = {
  M: "Diubah",
  A: "Ditambah",
  D: "Dihapus",
  R: "Diganti nama",
  N: "Untracked",
  U: "Konflik",
};

const SVG = {
  folder: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M1.8 3.5h4.3l1.4 1.5h6.7v7.5H1.8z"/></svg>`,
  folderOpen: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M1.8 3.5h4.3l1.4 1.5h6.7v2H3.4l-1.6 5.5z"/><path d="M3.4 7h11.3l-1.5 5.5H1.8z"/></svg>`,
  file: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M3.5 1.8h6l3 3v9.4h-9z"/><path d="M9.5 1.8v3h3"/></svg>`,
  chevR: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5"/></svg>`,
  chevD: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6 8 10.5 12.5 6"/></svg>`,
  dockRight: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.8" y="2.2" width="12.4" height="11.6" rx="1.6"/><path d="M10 2.2v11.6"/></svg>`,
  dockBottom: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.8" y="2.2" width="12.4" height="11.6" rx="1.6"/><path d="M1.8 10h12.4"/></svg>`,
  expand: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5 9.2 6.8M2.5 13.5l4.3-4.3"/></svg>`,
  collapse: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 6.5H13V3M6.5 9.5H3V13M13 3 9.5 6.5M3 13l3.5-3.5"/></svg>`,
  close: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3.5 3.5 12.5 12.5M12.5 3.5l-9 9"/></svg>`,
  newFile: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M3.5 1.8h6l3 3v9.4h-9z"/><path d="M8 7v4M6 9h4"/></svg>`,
  newFolder: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M1.8 3.5h4.3l1.4 1.5h6.7v7.5H1.8z"/><path d="M8 7v3.4M6.3 8.7h3.4"/></svg>`,
  upload: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10.5V3M5.2 5.6 8 2.8l2.8 2.8M2.5 11.5v1.8h11v-1.8"/></svg>`,
  refresh: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.3-3.6M13.5 2.5v2.7h-2.7"/></svg>`,
  eye: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4Z"/><circle cx="8" cy="8" r="1.8"/></svg>`,
  dots: `<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>`,
};

const VALID_TABS = new Set(["files", "changes", "commits", "memori", "runs", "log"]);
const TAB_LABELS = {
  files: "Files",
  changes: "Changes",
  commits: "Commits",
  memori: "Memori",
  runs: "Runs",
  log: "Log",
};

function readJsonStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStore(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function normalizeTab(raw) {
  if (raw === "file") return "files";
  return VALID_TABS.has(raw) ? raw : "files";
}

function parentDirsOf(path) {
  const parts = String(path ?? "").split("/").filter(Boolean);
  const out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

function fileExtBadge(path) {
  const base = path.split("/").pop() ?? "";
  const ext = base.includes(".") ? base.split(".").pop().toUpperCase() : "";
  return ext.slice(0, 6) || "TEXT";
}

export function createInspectorController({
  el,
  api,
  get,
  toast,
  showToast,
  onTabRender,
  onDockChange,
  onClose,
}) {
  const savedTab = normalizeTab(localStorage.getItem("pralite.insp.tab") || localStorage.getItem("pralite.tab") || "files");
  const S = {
    tab: savedTab,
    expanded: localStorage.getItem("pralite.insp.expanded") === "1",
    compact: false,
    commitsWide: false,
    splitRatio: Math.min(0.62, Math.max(0.22, Number(localStorage.getItem("pralite.insp.split") || 0.36))),
    commitsNavRatio: Math.min(0.45, Math.max(0.18, Number(localStorage.getItem("pralite.insp.commitsNav") || 0.28))),
    info: { workspace: "", name: "workspace", isGit: false, branch: null, head: null, counts: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 } },
    drill: { files: false, changes: false, commits: "list" },

    // Files & Editor
    showHidden: localStorage.getItem("pralite.insp.hidden") === "1",
    expandedDirs: new Set([""]),
    dirEntries: new Map(),
    loadingDirs: new Set(),
    treeError: null,
    selectedTreePath: null,
    searchMode: "files",
    searchQuery: "",
    searchResults: null,
    searchLoading: false,
    tabs: { paths: [], activePath: null, previewPath: null },
    buffers: new Map(),

    // Changes
    changesMode: localStorage.getItem("pralite.insp.changesMode") || "working",
    changesBase: localStorage.getItem("pralite.insp.changesBase") || "",
    changesData: null,
    changesLoading: false,
    changesError: null,
    selectedChangeKey: null,
    diffMode: localStorage.getItem("pralite.insp.diffMode") === "split" ? "split" : "unified",
    diffWrap: localStorage.getItem("pralite.insp.diffWrap") === "1",
    diffExpandAll: false,
    diffCache: new Map(),
    diffLoading: false,

    // Commits
    commitsHead: null,
    commitsList: [],
    commitsHasMore: false,
    commitsLoading: false,
    commitsError: null,
    selectedCommitSha: null,
    commitDetail: null,
    commitDetailLoading: false,
    selectedCommitPath: null,
    commitViewMode: "diff",
    commitDiffData: null,
    commitFileData: null,
    commitDiffLoading: false,
    commitDiffExpandAll: false,
  };

  let built = false;
  let cmView = null;
  let cmPath = null;
  let cmLangComp = null;
  let cmWrapComp = null;
  let cmReadOnlyComp = null;
  let cmSuppressUpdate = false;
  let autosaveTimer = null;
  let mdSplitTimer = null;
  let searchTimer = null;
  let infoTimer = null;
  let ctxMenuEl = null;
  let dlgState = null;

  function tabsStorageKey() {
    return `pralite.insp.tabs:${S.info.workspace || "default"}`;
  }

  function persistTabs() {
    writeJsonStore(tabsStorageKey(), S.tabs);
  }

  function restoreTabsForWorkspace() {
    const saved = readJsonStore(tabsStorageKey(), null);
    if (!saved || !Array.isArray(saved.paths)) return;
    S.tabs = {
      paths: saved.paths.filter((p) => typeof p === "string"),
      activePath: typeof saved.activePath === "string" ? saved.activePath : null,
      previewPath: typeof saved.previewPath === "string" ? saved.previewPath : null,
    };
  }

  // ---------- Skeleton DOM (preserves existing #memBars/#runs/#feed panes!) ----------
  function ensureDom() {
    if (built) return;
    built = true;

    const existingMem = el.querySelector('[data-pane="memori"]');
    const existingRuns = el.querySelector('[data-pane="runs"]');
    const existingLog = el.querySelector('[data-pane="log"]');
    const legacyFile = el.querySelector('[data-pane="file"]');
    legacyFile?.remove();

    el.innerHTML = `
      <header class="insp-head">
        <div class="insp-id">
          <div class="insp-id-top">
            <span class="insp-ws-name" id="inspWsName">WORKSPACE</span>
            <span class="insp-branch" id="inspBranch"></span>
          </div>
          <code class="insp-ws-path" id="inspWsPath"></code>
        </div>
        <div class="insp-tabs-wrap">
          <div class="tabs insp-tabs" role="tablist" aria-label="Inspektur">
            ${["files", "changes", "commits", "memori", "runs", "log"]
              .map(
                (t) => `<button type="button" role="tab" data-tab="${t}" aria-selected="${S.tab === t}">${TAB_LABELS[t]}${t === "changes" ? `<span class="insp-badge hidden" id="inspChangesBadge">0</span>` : ""}</button>`,
              )
              .join("")}
          </div>
        </div>
        <div class="insp-head-acts">
          <button type="button" class="insp-icon-btn" id="inspDockBtn" title="Pindah dock kanan / bawah">${SVG.dockBottom}</button>
          <button type="button" class="insp-icon-btn" id="inspExpandBtn" title="Perluas / kembalikan inspektur">${SVG.expand}</button>
          <button type="button" class="insp-icon-btn" id="inspCloseBtn" title="Tutup panel (\\)">${SVG.close}</button>
        </div>
      </header>
      <div class="insp-body">
        <section class="insp-res insp-files-res" data-pane="files"></section>
        <section class="insp-res insp-changes-res hidden" data-pane="changes"></section>
        <section class="insp-res insp-commits-res hidden" data-pane="commits"></section>
      </div>
      <dialog id="inspDlg" class="insp-dlg">
        <form id="inspDlgForm" class="newform" method="dialog">
          <h2 id="inspDlgTitle"></h2>
          <p id="inspDlgDesc" class="muted small hidden"></p>
          <label id="inspDlgField" class="hidden"><span id="inspDlgLabel"></span><input id="inspDlgInput" autocomplete="off" /></label>
          <p id="inspDlgErr" class="err-msg hidden"></p>
          <div class="row end">
            <button type="button" id="inspDlgCancel">Batal</button>
            <button type="submit" id="inspDlgOk" class="primary">Simpan</button>
          </div>
        </form>
      </dialog>
      <input type="file" id="inspUploadInput" multiple hidden />
    `;

    const bodyEl = $(".insp-body", el);
    for (const p of [existingMem, existingRuns, existingLog]) {
      if (p) {
        p.classList.add("insp-legacy-pane");
        bodyEl.appendChild(p);
      }
    }

    buildFilesPane($('[data-pane="files"]', el));
    buildChangesPane($('[data-pane="changes"]', el));
    buildCommitsPane($('[data-pane="commits"]', el));
    bindEvents();
    setupResizeObserver();
    syncHeaderUi();
    syncPaneVisibility();
  }

  function buildFilesPane(container) {
    container.innerHTML = `
      <div class="insp-nav" id="inspFilesNav">
        <div class="insp-search-box">
          <input id="inspFileSearch" type="search" placeholder="Cari file di workspace…" autocomplete="off" />
          <div class="insp-nav-bar">
            <div class="seg insp-seg-xs" role="group" aria-label="Mode pencarian">
              <button type="button" data-search-mode="files" aria-pressed="true" title="Cari berdasarkan nama/path">Nama</button>
              <button type="button" data-search-mode="content" aria-pressed="false" title="Cari teks di dalam file">Isi</button>
            </div>
            <button type="button" class="insp-tool-btn" id="inspHiddenBtn" aria-pressed="${S.showHidden}" title="Tampilkan file tersembunyi (.*)">${SVG.eye}</button>
            <span class="insp-nav-spacer"></span>
            <button type="button" class="insp-tool-btn" id="inspNewFileBtn" title="Buat file baru">${SVG.newFile}</button>
            <button type="button" class="insp-tool-btn" id="inspNewDirBtn" title="Buat folder baru">${SVG.newFolder}</button>
            <button type="button" class="insp-tool-btn" id="inspUploadBtn" title="Upload file ke workspace">${SVG.upload}</button>
            <button type="button" class="insp-tool-btn" id="inspTreeRefreshBtn" title="Muat ulang daftar file">${SVG.refresh}</button>
          </div>
        </div>
        <div class="ftree-scroll" id="inspTreeScroll" tabindex="0">
          <div class="ftree-drop-hint hidden" id="inspDropHint">Lepas file untuk upload</div>
          <div id="inspTreeBody"></div>
        </div>
      </div>
      <div class="insp-split-resizer" data-resizer="files" role="separator" aria-orientation="vertical" title="Geser untuk atur lebar tree · klik ganda untuk reset"></div>
      <div class="insp-detail" id="inspFilesDetail">
        <div class="ftabs" id="inspFileTabs" role="tablist" aria-label="File terbuka"></div>
        <div class="fhead" id="inspFileHead"></div>
        <div class="md-toolbar hidden" id="inspMdToolbar" aria-label="Format Markdown">
          <button type="button" data-md-act="h1" title="Heading 1">H1</button>
          <button type="button" data-md-act="h2" title="Heading 2">H2</button>
          <button type="button" data-md-act="h3" title="Heading 3">H3</button>
          <span class="md-tb-sep"></span>
          <button type="button" data-md-act="bold" title="Tebal"><b>B</b></button>
          <button type="button" data-md-act="italic" title="Miring"><i>I</i></button>
          <button type="button" data-md-act="strike" title="Coret"><s>S</s></button>
          <button type="button" data-md-act="code" title="Kode inline">&lt;&gt;</button>
          <button type="button" data-md-act="link" title="Tautan">Link</button>
          <span class="md-tb-sep"></span>
          <button type="button" data-md-act="ul" title="Daftar bullet">• List</button>
          <button type="button" data-md-act="task" title="Checklist">[ ] Task</button>
          <button type="button" data-md-act="quote" title="Kutipan">❝</button>
          <button type="button" data-md-act="table" title="Sisipkan tabel">⊞ Tabel</button>
        </div>
        <div class="fconflict hidden" id="inspConflictBanner"></div>
        <div class="fview" id="inspFileView">
          <div class="fview-empty" id="inspFileEmpty">
            <div class="fview-empty-card">
              <strong>Pilih file untuk langsung diedit</strong>
              <p class="muted small">Klik file di sebelah kiri untuk mengedit kode secara langsung dengan autosave &amp; deteksi konflik disk, atau klik <kbd>+</kbd> untuk membuat file baru.</p>
            </div>
          </div>
          <div class="fview-split hidden" id="inspEditorStage">
            <div class="fview-cm" id="inspCmMount"></div>
            <div class="fview-md-preview hidden" id="inspMdPreview"></div>
          </div>
          <div class="fview-rich hidden" id="inspRichView"></div>
        </div>
      </div>
    `;
  }

  function buildChangesPane(container) {
    container.innerHTML = `
      <div class="insp-nav" id="inspChangesNav">
        <div class="insp-changes-bar">
          <div class="seg insp-seg-xs" role="group" aria-label="Cakupan perubahan">
            <button type="button" data-ch-mode="working" aria-pressed="${S.changesMode === "working"}">Working Tree</button>
            <button type="button" data-ch-mode="branch" aria-pressed="${S.changesMode === "branch"}">vs Branch</button>
          </div>
          <select id="inspBaseBranch" class="insp-branch-sel hidden" title="Bandingkan terhadap branch"></select>
          <div class="insp-changes-acts">
            <button type="button" class="insp-mini-btn" id="inspStageAllBtn" title="Stage semua perubahan">+ All</button>
            <button type="button" class="insp-mini-btn" id="inspUnstageAllBtn" title="Unstage semua perubahan">− All</button>
            <button type="button" class="insp-tool-btn" id="inspChangesRefreshBtn" title="Muat ulang Changes">${SVG.refresh}</button>
          </div>
        </div>
        <div class="ch-list" id="inspChangesList"></div>
      </div>
      <div class="insp-split-resizer" data-resizer="changes" role="separator" aria-orientation="vertical" title="Geser untuk atur lebar daftar · klik ganda untuk reset"></div>
      <div class="insp-detail" id="inspChangesDetail"></div>
    `;
  }

  function buildCommitsPane(container) {
    container.innerHTML = `
      <div class="cm-col-list" id="inspCommitsCol">
        <div class="insp-pane-subhead">
          <strong>Riwayat Commit</strong>
          <button type="button" class="insp-tool-btn" id="inspCommitsRefreshBtn" title="Muat ulang commit">${SVG.refresh}</button>
        </div>
        <div class="cm-list-scroll" id="inspCommitsList"></div>
      </div>
      <div class="insp-split-resizer cm-resizer-1" data-resizer="commits" role="separator" aria-orientation="vertical"></div>
      <div class="cm-col-files" id="inspCommitFilesCol"></div>
      <div class="cm-col-diff" id="inspCommitDiffCol"></div>
    `;
  }

  function setupResizeObserver() {
    const updateLayout = () => {
      const w = el.clientWidth;
      const nextCompact = w > 0 && w < 660;
      const nextCommitsWide = w >= 900;
      const compactChanged = nextCompact !== S.compact;
      const commitsWideChanged = nextCommitsWide !== S.commitsWide;
      S.compact = nextCompact;
      S.commitsWide = nextCommitsWide;
      el.classList.toggle("is-compact", S.compact);
      el.classList.toggle("is-wide", !S.compact);
      el.classList.toggle("is-commits-wide", S.commitsWide);
      syncDrillClasses();
      const filesPane = $('[data-pane="files"]', el);
      const changesPane = $('[data-pane="changes"]', el);
      if (filesPane) filesPane.style.setProperty("--insp-nav-w", `${(S.splitRatio * 100).toFixed(2)}%`);
      if (changesPane) changesPane.style.setProperty("--insp-nav-w", `${(S.splitRatio * 100).toFixed(2)}%`);
      const commitsPane = $('[data-pane="commits"]', el);
      if (commitsPane) commitsPane.style.setProperty("--insp-cm-nav-w", `${(S.commitsNavRatio * 100).toFixed(2)}%`);
      if (compactChanged) {
        renderEditorHeader();
        if (S.tab === "changes") renderChangesDetail();
      }
      if (commitsWideChanged && S.tab === "commits") {
        renderCommitFiles();
        renderCommitDiff();
      }
    };
    const ro = new ResizeObserver(updateLayout);
    ro.observe(el);
    updateLayout();
  }

  function syncDrillClasses() {
    const filesPane = $('[data-pane="files"]', el);
    if (filesPane) filesPane.classList.toggle("has-detail", S.drill.files && Boolean(S.tabs.activePath));
    const changesPane = $('[data-pane="changes"]', el);
    if (changesPane) changesPane.classList.toggle("has-detail", S.drill.changes && Boolean(S.selectedChangeKey));
    const commitsPane = $('[data-pane="commits"]', el);
    if (commitsPane) commitsPane.dataset.cmStep = S.drill.commits;
  }

  function syncHeaderUi() {
    if (!built) return;
    $("#inspWsName", el).textContent = (S.info.name || "workspace").toUpperCase();
    const brEl = $("#inspBranch", el);
    if (S.info.isGit && S.info.branch) {
      brEl.textContent = `⎇ ${S.info.branch}`;
      brEl.classList.remove("hidden");
    } else {
      brEl.textContent = S.info.isGit ? "git" : "non-git";
      brEl.classList.toggle("hidden", !S.info.workspace);
    }
    const pathEl = $("#inspWsPath", el);
    pathEl.textContent = S.info.workspace || "";
    pathEl.title = S.info.workspace || "";

    const totalChanges = (S.info.counts?.staged ?? 0) + (S.info.counts?.unstaged ?? 0) + (S.info.counts?.untracked ?? 0) + (S.info.counts?.conflicted ?? 0);
    const badge = $("#inspChangesBadge", el);
    if (badge) {
      badge.textContent = String(totalChanges);
      badge.classList.toggle("hidden", totalChanges === 0);
    }

    const dockSide = document.documentElement.dataset.inspector === "bottom" ? "bottom" : "right";
    const dockBtn = $("#inspDockBtn", el);
    if (dockBtn) {
      dockBtn.innerHTML = dockSide === "bottom" ? SVG.dockRight : SVG.dockBottom;
      dockBtn.title = dockSide === "bottom" ? "Dock ke kanan" : "Dock ke bawah";
    }
    const expBtn = $("#inspExpandBtn", el);
    if (expBtn) {
      expBtn.innerHTML = S.expanded ? SVG.collapse : SVG.expand;
      expBtn.title = S.expanded ? "Kembalikan ukuran panel" : "Perluas inspektur penuh";
      expBtn.setAttribute("aria-pressed", String(S.expanded));
    }
    document.documentElement.dataset.inspExpanded = S.expanded ? "1" : "0";
  }

  function syncPaneVisibility() {
    for (const btn of el.querySelectorAll(".insp-tabs [data-tab]")) {
      btn.setAttribute("aria-selected", String(btn.dataset.tab === S.tab));
    }
    for (const pane of el.querySelectorAll(".insp-body > [data-pane]")) {
      pane.classList.toggle("hidden", pane.dataset.pane !== S.tab);
    }
  }

  // ---------- Workspace Info & Tree ----------
  async function loadInfo() {
    try {
      const prevWs = S.info.workspace;
      S.info = await get("/api/fs/info");
      if (S.info.workspace && S.info.workspace !== prevWs) {
        restoreTabsForWorkspace();
      }
      syncHeaderUi();
    } catch {}
  }

  async function loadDir(relPath = "", { silent = false } = {}) {
    if (!silent) {
      S.loadingDirs.add(relPath);
      renderTree();
    }
    try {
      const r = await get(`/api/fs/list?path=${encodeURIComponent(relPath)}&hidden=${S.showHidden ? "1" : "0"}`);
      S.dirEntries.set(r.path, r.entries ?? []);
      S.treeError = null;
    } catch (e) {
      S.treeError = e.message;
    } finally {
      S.loadingDirs.delete(relPath);
      renderTree();
    }
  }

  async function refreshExpandedDirs() {
    const dirs = ["", ...[...S.expandedDirs].filter((d) => d !== "")];
    await Promise.all(dirs.map((d) => loadDir(d, { silent: true })));
    renderTree();
  }

  async function runSearch() {
    const q = S.searchQuery.trim();
    if (!q) {
      S.searchResults = null;
      S.searchLoading = false;
      renderTree();
      return;
    }
    S.searchLoading = true;
    renderTree();
    try {
      S.searchResults = await get(
        `/api/fs/search?q=${encodeURIComponent(q)}&mode=${encodeURIComponent(S.searchMode)}&hidden=${S.showHidden ? "1" : "0"}`,
      );
    } catch (e) {
      S.searchResults = { results: [], error: e.message };
    } finally {
      S.searchLoading = false;
      renderTree();
    }
  }

  function fileIconFor(entry) {
    if (entry.type === "directory") return S.expandedDirs.has(entry.path) ? SVG.folderOpen : SVG.folder;
    return SVG.file;
  }

  function renderTreeNodes(dirPath, depth) {
    const entries = S.dirEntries.get(dirPath);
    if (!entries) return "";
    if (!entries.length && depth === 0) {
      return `<div class="ftree-empty muted small">Folder workspace kosong.</div>`;
    }
    return entries
      .map((entry) => {
        const isDir = entry.type === "directory";
        const isExp = isDir && S.expandedDirs.has(entry.path);
        const isActive = entry.path === S.tabs.activePath || entry.path === S.selectedTreePath;
        const badge = entry.gitStatus
          ? `<span class="fbadge is-${esc(entry.gitStatus)}" title="${esc(GIT_BADGE_LABEL[entry.gitStatus] ?? entry.gitStatus)}">${esc(entry.gitStatus)}</span>`
          : "";
        const pad = 8 + depth * 14;
        const row = `<div class="frow ${isActive ? "is-active" : ""} ${entry.ignored ? "is-ignored" : ""}" data-tree-path="${esc(entry.path)}" data-tree-type="${esc(entry.type)}" style="padding-left:${pad}px" draggable="false" title="${esc(entry.path)}">
          <span class="fchev">${isDir ? (isExp ? SVG.chevD : SVG.chevR) : ""}</span>
          <span class="fico">${fileIconFor(entry)}</span>
          <span class="fname">${esc(entry.name)}</span>
          ${badge}
          <button type="button" class="fmore" data-entry-menu="${esc(entry.path)}" aria-label="Aksi ${esc(entry.name)}" title="Menu file">${SVG.dots}</button>
        </div>`;
        if (!isDir || !isExp) return row;
        const loading = S.loadingDirs.has(entry.path) && !S.dirEntries.has(entry.path);
        const childrenHtml = loading
          ? `<div class="ftree-loading muted small" style="padding-left:${pad + 18}px">memuat…</div>`
          : renderTreeNodes(entry.path, depth + 1);
        return row + childrenHtml;
      })
      .join("");
  }

  function renderTree() {
    const body = $("#inspTreeBody", el);
    if (!body) return;
    if (S.searchQuery.trim()) {
      if (S.searchLoading) {
        body.innerHTML = `<div class="ftree-empty muted small">mencari…</div>`;
        return;
      }
      if (S.searchResults?.error) {
        body.innerHTML = `<div class="ftree-empty err-t small">${esc(S.searchResults.error)}</div>`;
        return;
      }
      const res = S.searchResults?.results ?? [];
      if (!res.length) {
        body.innerHTML = `<div class="ftree-empty muted small">Tidak ada hasil untuk “${esc(S.searchQuery)}”.</div>`;
        return;
      }
      body.innerHTML =
        res
          .map((m) => {
            const parts = m.path.split("/");
            const name = parts.pop();
            const dir = parts.join("/");
            const badge = m.gitStatus ? `<span class="fbadge is-${esc(m.gitStatus)}">${esc(m.gitStatus)}</span>` : "";
            return `<button type="button" class="fsearch-hit ${m.path === S.tabs.activePath ? "is-active" : ""}" data-search-open="${esc(m.path)}" ${m.line ? `data-search-line="${m.line}"` : ""}>
              <div class="fsearch-top">
                <span class="fico">${SVG.file}</span>
                <span class="fsearch-name">${esc(name)}</span>
                ${m.line ? `<span class="fsearch-ln">:${m.line}</span>` : ""}
                ${badge}
              </div>
              ${dir ? `<div class="fsearch-dir">${esc(dir)}</div>` : ""}
              ${m.snippet ? `<div class="fsearch-snip">${esc(m.snippet)}</div>` : ""}
            </button>`;
          })
          .join("") +
        (S.searchResults?.truncated ? `<div class="ftree-empty muted small">Menampilkan 100 hasil pertama.</div>` : "");
      return;
    }
    if (S.treeError) {
      body.innerHTML = `<div class="ftree-empty err-t small">${esc(S.treeError)}</div>`;
      return;
    }
    if (!S.dirEntries.has("")) {
      body.innerHTML = `<div class="ftree-empty muted small">memuat daftar file…</div>`;
      return;
    }
    body.innerHTML = renderTreeNodes("", 0);
  }

  // ---------- Open File Tabs & Live CodeMirror Editor ----------
  async function openFile(path, { pin = false, line = null, focusEditor = false, drill = true } = {}) {
    if (!path) return;
    if (S.tab !== "files") setTab("files");

    // Flush active editor scroll/state before switching
    saveCurrentViewScroll();

    const tabs = S.tabs;
    if (!tabs.paths.includes(path)) {
      if (tabs.previewPath && !pin && !S.buffers.get(tabs.previewPath)?.dirty) {
        const idx = tabs.paths.indexOf(tabs.previewPath);
        if (idx >= 0) tabs.paths.splice(idx, 1, path);
        else tabs.paths.push(path);
        tabs.previewPath = path;
      } else {
        tabs.paths.push(path);
        if (!pin) tabs.previewPath = path;
      }
    } else if (pin && tabs.previewPath === path) {
      tabs.previewPath = null;
    }
    tabs.activePath = path;
    S.selectedTreePath = path;
    if (drill) S.drill.files = true;
    persistTabs();
    syncDrillClasses();
    renderTree();
    renderFileTabs();

    // Ensure parent directories are expanded so file stays visible in tree
    for (const d of parentDirsOf(path)) {
      S.expandedDirs.add(d);
      if (!S.dirEntries.has(d)) void loadDir(d, { silent: true });
    }

    let buf = S.buffers.get(path);
    if (!buf) {
      buf = {
        path,
        name: path.split("/").pop() || path,
        loading: true,
        error: null,
        content: null,
        savedContent: null,
        hash: null,
        mtimeMs: 0,
        size: 0,
        eol: "LF",
        binary: false,
        truncated: false,
        editable: false,
        mime: null,
        imageDataUrl: null,
        gitStatus: null,
        dirty: false,
        saving: false,
        saveError: null,
        conflict: null,
        mdMode: "edit",
        htmlMode: "code",
        diffOpen: false,
        diffData: null,
        wrap: localStorage.getItem("pralite.insp.editorWrap") !== "0",
        cmState: null,
        scrollTop: 0,
        targetLine: line,
      };
      S.buffers.set(path, buf);
      renderEditorSurface();
      await fetchBuffer(path);
    } else {
      if (line) buf.targetLine = line;
      renderEditorSurface({ focusEditor });
    }
  }

  async function fetchBuffer(path, { preserveDirty = false } = {}) {
    const buf = S.buffers.get(path);
    if (!buf) return;
    buf.loading = true;
    buf.error = null;
    if (S.tabs.activePath === path) renderEditorHeader();
    try {
      const r = await get(`/api/fs/read?path=${encodeURIComponent(path)}`);
      buf.loading = false;
      buf.name = r.name;
      buf.size = r.size;
      buf.mtimeMs = r.mtimeMs;
      buf.eol = r.eol ?? "LF";
      buf.binary = Boolean(r.binary);
      buf.truncated = Boolean(r.truncated);
      buf.editable = Boolean(r.editable);
      buf.mime = r.mime ?? null;
      buf.imageDataUrl = r.imageDataUrl ?? null;
      buf.gitStatus = r.gitStatus ?? null;

      if (preserveDirty && buf.hash && r.hash === buf.hash) {
        if (S.tabs.activePath === path) renderEditorHeader();
        return;
      }

      if (preserveDirty && buf.dirty) {
        if (r.hash !== buf.hash) {
          buf.conflict = { diskHash: r.hash, diskContent: r.content };
        }
      } else {
        buf.content = r.content;
        buf.savedContent = r.content;
        buf.hash = r.hash;
        buf.dirty = false;
        buf.conflict = null;
        buf.saveError = null;
        if (buf.editable && buf.content != null) {
          buf.cmState = createCmState(buf.path, buf.content, buf.wrap);
        } else {
          buf.cmState = null;
        }
      }
    } catch (e) {
      buf.loading = false;
      buf.error = e.message;
    }
    if (S.tabs.activePath === path) {
      renderFileTabs();
      renderEditorSurface();
    }
  }

  function pinTab(path) {
    if (S.tabs.previewPath !== path) return;
    S.tabs.previewPath = null;
    persistTabs();
    renderFileTabs();
  }

  async function closeTab(path, { force = false } = {}) {
    const buf = S.buffers.get(path);
    if (buf?.dirty && !force) {
      // Try flushing save first; if conflict, ask confirmation
      if (buf.editable && !buf.conflict) await saveBuffer(path);
      if (S.buffers.get(path)?.dirty) {
        const ok = await openConfirmDialog({
          title: "Tutup file dengan perubahan belum tersimpan?",
          desc: `${path} masih memiliki perubahan lokal atau konflik disk.`,
          okLabel: "Buang & Tutup",
          danger: true,
        });
        if (!ok) return;
      }
    }
    const idx = S.tabs.paths.indexOf(path);
    if (idx < 0) return;
    S.tabs.paths.splice(idx, 1);
    if (S.tabs.previewPath === path) S.tabs.previewPath = null;
    S.buffers.delete(path);
    if (S.tabs.activePath === path) {
      S.tabs.activePath = S.tabs.paths[idx] ?? S.tabs.paths[idx - 1] ?? null;
      if (!S.tabs.activePath) S.drill.files = false;
    }
    persistTabs();
    syncDrillClasses();
    renderTree();
    renderFileTabs();
    if (S.tabs.activePath) {
      const nextBuf = S.buffers.get(S.tabs.activePath);
      if (!nextBuf) await openFile(S.tabs.activePath);
      else renderEditorSurface();
    } else {
      renderEditorSurface();
    }
  }

  function saveCurrentViewScroll() {
    if (cmView && cmPath) {
      const buf = S.buffers.get(cmPath);
      if (buf) {
        buf.cmState = cmView.state;
        buf.scrollTop = cmView.scrollDOM.scrollTop;
      }
    }
  }

  function createCmState(path, content, wrap) {
    cmLangComp = new Compartment();
    cmWrapComp = new Compartment();
    cmReadOnlyComp = new Compartment();
    const saveKeymap = keymap.of([
      {
        key: "Mod-s",
        run: () => {
          if (cmPath) void saveBuffer(cmPath, { manual: true });
          return true;
        },
      },
      {
        key: "Alt-z",
        run: () => {
          if (cmPath) toggleWrap(cmPath);
          return true;
        },
      },
    ]);

    return EditorState.create({
      doc: content,
      extensions: [
        saveKeymap,
        ...createBaseExtensions(),
        cmLangComp.of(languageForPath(path)),
        cmWrapComp.of(wrap ? EditorView.lineWrapping : []),
        cmReadOnlyComp.of(EditorState.readOnly.of(false)),
        EditorView.updateListener.of((update) => {
          if (cmSuppressUpdate || !cmPath) return;
          const buf = S.buffers.get(cmPath);
          if (!buf) return;
          buf.cmState = update.state;
          if (update.docChanged) {
            const nextText = update.state.doc.toString();
            buf.content = nextText;
            buf.dirty = nextText !== buf.savedContent;
            if (S.tabs.previewPath === buf.path) pinTab(buf.path);
            renderFileTabs();
            renderEditorHeader();
            scheduleAutosave(buf.path);
            if (PREVIEW_EXT_MD.test(buf.path) && buf.mdMode === "split") {
              clearTimeout(mdSplitTimer);
              mdSplitTimer = setTimeout(() => renderMarkdownPreview(buf), 120);
            }
          }
        }),
      ],
    });
  }

  function mountCodeMirror(mountEl, buf, { focusEditor = false } = {}) {
    if (!buf.cmState) buf.cmState = createCmState(buf.path, buf.content ?? "", buf.wrap);
    if (!cmView) {
      cmView = new EditorView({
        state: buf.cmState,
        parent: mountEl,
      });
      cmView.dom.addEventListener("focusout", (ev) => {
        if (cmView && cmView.dom.contains(ev.relatedTarget)) return;
        if (cmPath) {
          const b = S.buffers.get(cmPath);
          if (b?.dirty && !b.conflict) void saveBuffer(cmPath);
        }
      });
    } else {
      if (cmView.dom.parentNode !== mountEl) mountEl.appendChild(cmView.dom);
      if (cmPath !== buf.path || cmView.state !== buf.cmState) {
        cmSuppressUpdate = true;
        cmView.setState(buf.cmState);
        cmSuppressUpdate = false;
      }
    }
    cmPath = buf.path;

    // Ensure wrap setting matches current buffer
    if (cmWrapComp) {
      cmView.dispatch({ effects: cmWrapComp.reconfigure(buf.wrap ? EditorView.lineWrapping : []) });
    }

    if (buf.targetLine && buf.targetLine > 0) {
      const ln = Math.min(cmView.state.doc.lines, buf.targetLine);
      const pos = cmView.state.doc.line(ln).from;
      buf.targetLine = null;
      requestAnimationFrame(() => {
        if (!cmView) return;
        cmView.dispatch({
          selection: { anchor: pos },
          effects: EditorView.scrollIntoView(pos, { y: "center" }),
        });
        cmView.focus();
      });
    } else {
      requestAnimationFrame(() => {
        if (!cmView) return;
        cmView.scrollDOM.scrollTop = buf.scrollTop || 0;
        if (focusEditor) cmView.focus();
      });
    }
  }

  function scheduleAutosave(path) {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      const b = S.buffers.get(path);
      if (b?.dirty && !b.conflict) void saveBuffer(path);
    }, 900);
  }

  async function saveBuffer(path, { force = false, manual = false } = {}) {
    const buf = S.buffers.get(path);
    if (!buf || !buf.editable || buf.saving) return;
    if (!buf.dirty && !force) {
      if (manual) showToast?.("Tidak ada perubahan untuk disimpan");
      return;
    }
    if (buf.conflict && !force) return;

    const sentContent = buf.content ?? "";
    buf.saving = true;
    buf.saveError = null;
    if (S.tabs.activePath === path) renderEditorHeader();

    try {
      const resp = await fetch("/api/fs/write", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          path: buf.path,
          content: sentContent,
          expectedHash: buf.hash,
          force,
        }),
      });
      if (resp.status === 401) {
        location.replace("/login");
        return;
      }
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 409 && data.conflict) {
        buf.saving = false;
        buf.conflict = { diskHash: data.diskHash, diskContent: data.diskContent };
        if (S.tabs.activePath === path) {
          renderFileTabs();
          renderEditorHeader();
          renderConflictBanner(buf);
        }
        return;
      }
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);

      buf.saving = false;
      buf.savedContent = sentContent;
      buf.hash = data.hash;
      buf.mtimeMs = data.mtimeMs;
      buf.size = data.size;
      buf.eol = data.eol;
      buf.conflict = null;
      buf.dirty = buf.content !== buf.savedContent;
      if (manual) showToast?.(`Tersimpan: ${buf.name}`);
      void loadInfo();
      void refreshExpandedDirs();
      if (S.tab === "changes") void loadChanges({ quiet: true });
    } catch (e) {
      buf.saving = false;
      buf.saveError = e.message;
      toast(e);
    }

    if (S.tabs.activePath === path) {
      renderFileTabs();
      renderEditorHeader();
      renderConflictBanner(buf);
    }
  }

  function toggleWrap(path) {
    const buf = S.buffers.get(path);
    if (!buf) return;
    buf.wrap = !buf.wrap;
    localStorage.setItem("pralite.insp.editorWrap", buf.wrap ? "1" : "0");
    if (cmView && cmPath === path && cmWrapComp) {
      cmView.dispatch({ effects: cmWrapComp.reconfigure(buf.wrap ? EditorView.lineWrapping : []) });
    }
    renderEditorHeader();
  }

  function applyMarkdownAction(act) {
    const buf = S.buffers.get(S.tabs.activePath);
    if (!buf || !cmView || cmPath !== buf.path || !buf.editable) return;
    const state = cmView.state;
    const sel = state.selection.main;
    const selectedText = state.sliceDoc(sel.from, sel.to);
    const line = state.doc.lineAt(sel.from);

    const wrapWith = (left, right = left, fallback = "teks") => {
      const inner = selectedText || fallback;
      cmView.dispatch({
        changes: { from: sel.from, to: sel.to, insert: left + inner + right },
        selection: { anchor: sel.from + left.length, head: sel.from + left.length + inner.length },
      });
    };
    const prefixLine = (prefix) => {
      const cur = line.text;
      if (cur.startsWith(prefix)) {
        cmView.dispatch({ changes: { from: line.from, to: line.from + prefix.length, insert: "" } });
      } else {
        const clean = cur.replace(/^#{1,6}\s+/, "");
        cmView.dispatch({
          changes: { from: line.from, to: line.to, insert: prefix + clean },
          selection: { anchor: line.from + prefix.length + clean.length },
        });
      }
    };

    if (act === "h1") prefixLine("# ");
    else if (act === "h2") prefixLine("## ");
    else if (act === "h3") prefixLine("### ");
    else if (act === "bold") wrapWith("**", "**", "teks tebal");
    else if (act === "italic") wrapWith("*", "*", "teks miring");
    else if (act === "strike") wrapWith("~~", "~~", "coret");
    else if (act === "code") wrapWith("`", "`", "kode");
    else if (act === "link") wrapWith("[", "](https://)", "judul tautan");
    else if (act === "ul") prefixLine("- ");
    else if (act === "task") prefixLine("- [ ] ");
    else if (act === "quote") prefixLine("> ");
    else if (act === "table") {
      const snippet = `\n| Kolom 1 | Kolom 2 |\n| --- | --- |\n| Nilai 1 | Nilai 2 |\n`;
      cmView.dispatch({
        changes: { from: sel.from, to: sel.to, insert: snippet },
        selection: { anchor: sel.from + snippet.length },
      });
    }
    cmView.focus();
  }

  function renderFileTabs() {
    const bar = $("#inspFileTabs", el);
    if (!bar) return;
    if (!S.tabs.paths.length) {
      bar.innerHTML = "";
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    bar.innerHTML = S.tabs.paths
      .map((path) => {
        const name = path.split("/").pop() || path;
        const dup = S.tabs.paths.some((other) => other !== path && (other.split("/").pop() || other) === name);
        const parent = path.includes("/") ? path.slice(0, -(name.length + 1)) : "";
        const active = path === S.tabs.activePath;
        const preview = path === S.tabs.previewPath;
        const buf = S.buffers.get(path);
        const stateBadge = buf?.conflict
          ? `<span class="ftab-dot is-conflict" title="Konflik disk">!</span>`
          : buf?.dirty
            ? `<span class="ftab-dot is-dirty" title="Belum tersimpan">●</span>`
            : "";
        return `<div class="ftab ${active ? "is-active" : ""} ${preview ? "is-preview" : ""}" data-tab-path="${esc(path)}">
          <button type="button" class="ftab-btn" role="tab" aria-selected="${active}" title="${esc(path)}${preview ? " · klik ganda untuk pin" : ""}">
            <span class="ftab-name">${esc(name)}</span>
            ${dup && parent ? `<span class="ftab-parent">${esc(parent)}</span>` : ""}
            ${stateBadge}
          </button>
          <button type="button" class="ftab-close" data-close-tab="${esc(path)}" aria-label="Tutup ${esc(name)}" title="Tutup">×</button>
        </div>`;
      })
      .join("");
    bar.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function renderEditorHeader() {
    const head = $("#inspFileHead", el);
    if (!head) return;
    const path = S.tabs.activePath;
    if (!path) {
      head.innerHTML = `<div class="fhead-row"><span class="fhead-title muted">Preview / Editor</span></div>`;
      return;
    }
    const buf = S.buffers.get(path);
    const isMd = PREVIEW_EXT_MD.test(path);
    const isHtml = PREVIEW_EXT_HTML.test(path);
    const isSvg = PREVIEW_EXT_SVG.test(path);

    let statusPill = "";
    if (buf?.loading) statusPill = `<span class="fpill">Memuat…</span>`;
    else if (buf?.conflict) statusPill = `<span class="fpill is-err">Konflik disk</span>`;
    else if (buf?.saveError) statusPill = `<span class="fpill is-err" title="${esc(buf.saveError)}">Gagal simpan</span>`;
    else if (buf?.saving) statusPill = `<span class="fpill is-warn">Menyimpan…</span>`;
    else if (buf?.dirty) statusPill = `<span class="fpill is-warn">Belum tersimpan</span>`;
    else if (buf?.editable) statusPill = `<span class="fpill is-ok">Tersimpan</span>`;
    else if (buf && !buf.error) statusPill = `<span class="fpill">Read-only</span>`;

    const backBtn = S.compact
      ? `<button type="button" class="insp-tool-btn" id="inspFilesBackBtn" title="Kembali ke daftar file">←</button>`
      : "";

    const mdSeg = isMd && buf?.editable
      ? `<div class="seg insp-seg-xs" role="group" aria-label="Mode Markdown">
          <button type="button" data-md-mode="edit" aria-pressed="${buf.mdMode === "edit"}">Edit</button>
          <button type="button" data-md-mode="split" aria-pressed="${buf.mdMode === "split"}">Split</button>
          <button type="button" data-md-mode="preview" aria-pressed="${buf.mdMode === "preview"}">Preview</button>
        </div>`
      : "";

    const htmlSeg = (isHtml || isSvg) && buf?.editable
      ? `<div class="seg insp-seg-xs" role="group" aria-label="Mode pratinjau">
          <button type="button" data-html-mode="code" aria-pressed="${buf.htmlMode === "code"}">Code</button>
          <button type="button" data-html-mode="preview" aria-pressed="${buf.htmlMode === "preview"}">Preview</button>
        </div>`
      : "";

    const diffBtn = buf?.gitStatus
      ? `<button type="button" class="insp-mini-btn" id="inspFileDiffBtn" aria-pressed="${buf.diffOpen}" title="Tampilkan perubahan Git file ini">Diff</button>`
      : "";

    const codeControls = buf?.editable && !buf.diffOpen && (!isMd || buf.mdMode !== "preview") && (!(isHtml || isSvg) || buf.htmlMode !== "preview")
      ? `<button type="button" class="insp-mini-btn" id="inspWrapBtn" aria-pressed="${buf.wrap}" title="Word wrap (Alt+Z)">Wrap</button>
         <button type="button" class="insp-mini-btn" id="inspFindBtn" title="Cari di file (Ctrl+F)">Cari</button>
         <button type="button" class="insp-mini-btn ${buf.dirty ? "is-accent" : ""}" id="inspSaveBtn" title="Simpan (Ctrl+S)">Simpan</button>`
      : "";

    head.innerHTML = `
      <div class="fhead-row">
        ${backBtn}
        <span class="fhead-path" title="${esc(path)}">${esc(path)}</span>
        <span class="fhead-meta">
          <span class="fchip">${esc(fileExtBadge(path))}</span>
          ${buf?.editable ? `<span class="fchip">${esc(buf.eol)}</span>` : ""}
          ${statusPill}
        </span>
        <span class="fhead-acts">
          ${mdSeg}
          ${htmlSeg}
          ${diffBtn}
          ${codeControls}
          <button type="button" class="insp-tool-btn" id="inspReloadFileBtn" title="Muat ulang dari disk">${SVG.refresh}</button>
          <a class="insp-tool-btn" href="/api/fs/raw?path=${encodeURIComponent(path)}&download=1" title="Unduh file">↓</a>
        </span>
      </div>
    `;
  }

  function renderConflictBanner(buf) {
    const banner = $("#inspConflictBanner", el);
    if (!banner) return;
    if (!buf?.conflict) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }
    banner.classList.remove("hidden");
    banner.innerHTML = `
      <span class="fconflict-msg">
        <strong>Konflik disk:</strong> File ini diubah atau dihapus di luar editor saat Anda mengeditnya. Autosave dijeda.
      </span>
      <span class="fconflict-acts">
        ${buf.conflict.diskContent != null ? `<button type="button" class="insp-mini-btn" data-conflict="diff">Lihat Diff</button>` : ""}
        <button type="button" class="insp-mini-btn" data-conflict="reload">Muat Ulang Disk</button>
        <button type="button" class="insp-mini-btn warn" data-conflict="overwrite">Timpa Disk</button>
      </span>
    `;
  }

  function renderMarkdownPreview(buf) {
    const box = $("#inspMdPreview", el);
    if (!box || buf.content == null) return;
    box.innerHTML = md(buf.content, {
      headingOffset: 0,
      highlight: (code, lang) => highlightCodeLines(code, lang).join("\n"),
    });
  }

  function renderEditorSurface({ focusEditor = false } = {}) {
    renderEditorHeader();
    const path = S.tabs.activePath;
    const emptyEl = $("#inspFileEmpty", el);
    const stageEl = $("#inspEditorStage", el);
    const cmMount = $("#inspCmMount", el);
    const mdPrev = $("#inspMdPreview", el);
    const mdToolbar = $("#inspMdToolbar", el);
    const richEl = $("#inspRichView", el);

    if (!path) {
      emptyEl.classList.remove("hidden");
      stageEl.classList.add("hidden");
      richEl.classList.add("hidden");
      mdToolbar.classList.add("hidden");
      renderConflictBanner(null);
      return;
    }
    emptyEl.classList.add("hidden");
    const buf = S.buffers.get(path);
    renderConflictBanner(buf);

    if (!buf || buf.loading) {
      stageEl.classList.add("hidden");
      mdToolbar.classList.add("hidden");
      richEl.classList.remove("hidden");
      richEl.innerHTML = `<div class="fview-state muted">Memuat ${esc(path)}…</div>`;
      return;
    }

    if (buf.error) {
      stageEl.classList.add("hidden");
      mdToolbar.classList.add("hidden");
      richEl.classList.remove("hidden");
      richEl.innerHTML = `<div class="fview-state err-t">${esc(buf.error)}</div>`;
      return;
    }

    // In-tab Git diff view (or conflict comparison)
    if (buf.diffOpen) {
      stageEl.classList.add("hidden");
      mdToolbar.classList.add("hidden");
      richEl.classList.remove("hidden");
      if (buf.diffData === "loading") {
        richEl.innerHTML = `<div class="fview-state muted">Memuat diff…</div>`;
      } else if (buf.diffData) {
        richEl.innerHTML = renderDiffHtml(buf.diffData, { mode: S.diffMode, wrap: buf.wrap });
      }
      return;
    }

    // Binary / Image / Oversized file
    if (buf.binary || !buf.editable) {
      stageEl.classList.add("hidden");
      mdToolbar.classList.add("hidden");
      richEl.classList.remove("hidden");
      if (buf.imageDataUrl) {
        richEl.innerHTML = `<div class="fview-img-wrap">
          <img src="${buf.imageDataUrl}" alt="${esc(buf.name)}" />
          <div class="muted small">${esc(buf.name)} · ${fmtBytes(buf.size)}</div>
        </div>`;
      } else if (buf.truncated && buf.content != null) {
        const lines = highlightCodeLines(buf.content.slice(0, 120_000), buf.path);
        richEl.innerHTML = `<div class="diff-note">File berukuran ${fmtBytes(buf.size)} (melebihi batas edit 2 MB) — dibuka sebagai read-only.</div>
          <pre class="fview-ro-code">${lines.join("\n")}</pre>`;
      } else {
        richEl.innerHTML = `<div class="fview-state">
          <div>File biner (${fmtBytes(buf.size)}) tidak dapat diedit sebagai teks.</div>
          <a class="insp-btn-link" href="/api/fs/raw?path=${encodeURIComponent(buf.path)}&download=1">Unduh File</a>
        </div>`;
      }
      return;
    }

    // HTML / SVG preview mode
    const isHtml = PREVIEW_EXT_HTML.test(buf.path);
    const isSvg = PREVIEW_EXT_SVG.test(buf.path);
    if ((isHtml || isSvg) && buf.htmlMode === "preview") {
      stageEl.classList.add("hidden");
      mdToolbar.classList.add("hidden");
      richEl.classList.remove("hidden");
      if (isSvg) {
        const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buf.content ?? "")}`;
        richEl.innerHTML = `<div class="fview-img-wrap"><img src="${url}" alt="${esc(buf.name)}" /><div class="muted small">${esc(buf.name)} · SVG</div></div>`;
      } else {
        richEl.innerHTML = `<iframe class="fview-iframe" sandbox="" referrerpolicy="no-referrer" title="${esc(buf.name)}"></iframe>`;
        $("iframe", richEl).srcdoc = buf.content ?? "";
      }
      return;
    }

    // Markdown preview-only mode
    const isMd = PREVIEW_EXT_MD.test(buf.path);
    if (isMd && buf.mdMode === "preview") {
      stageEl.classList.add("hidden");
      mdToolbar.classList.add("hidden");
      richEl.classList.remove("hidden");
      richEl.innerHTML = `<div class="fview-md-solo">${md(buf.content ?? "", {
        headingOffset: 0,
        highlight: (code, lang) => highlightCodeLines(code, lang).join("\n"),
      })}</div>`;
      return;
    }

    // Live CodeMirror 6 editing (with optional Markdown split preview & toolbar)
    richEl.classList.add("hidden");
    stageEl.classList.remove("hidden");
    mdToolbar.classList.toggle("hidden", !isMd);
    const split = isMd && buf.mdMode === "split";
    stageEl.classList.toggle("is-split", split);
    mdPrev.classList.toggle("hidden", !split);
    if (split) renderMarkdownPreview(buf);
    mountCodeMirror(cmMount, buf, { focusEditor });
  }

  // ---------- Changes Tab ----------
  function changeKey(e) {
    return `${e.kind}:${e.path}`;
  }

  async function loadChanges({ quiet = false } = {}) {
    if (!quiet) {
      S.changesLoading = true;
      renderChangesList();
    }
    try {
      const q = `mode=${encodeURIComponent(S.changesMode)}${S.changesMode === "branch" && S.changesBase ? `&base=${encodeURIComponent(S.changesBase)}` : ""}`;
      S.changesData = await get(`/api/git/changes?${q}`);
      S.changesError = null;
      const entries = S.changesData.entries ?? [];
      if (!entries.some((e) => changeKey(e) === S.selectedChangeKey)) {
        S.selectedChangeKey = entries[0] ? changeKey(entries[0]) : null;
      }
      S.diffCache.clear();
    } catch (e) {
      S.changesError = e.message;
    } finally {
      S.changesLoading = false;
      renderChangesBar();
      renderChangesList();
      if (S.selectedChangeKey) void loadSelectedDiff();
      else renderChangesDetail();
    }
  }

  function renderChangesBar() {
    for (const b of el.querySelectorAll("[data-ch-mode]")) {
      b.setAttribute("aria-pressed", String(b.dataset.chMode === S.changesMode));
    }
    const sel = $("#inspBaseBranch", el);
    if (sel) {
      const branches = S.changesData?.branches ?? [];
      sel.classList.toggle("hidden", S.changesMode !== "branch" || !branches.length);
      if (branches.length) {
        const active = S.changesData?.base || S.changesBase || S.changesData?.defaultBranch || branches[0];
        sel.innerHTML = branches.map((b) => `<option value="${esc(b)}" ${b === active ? "selected" : ""}>${esc(b)}</option>`).join("");
      }
    }
    const showRepoActs = S.changesMode === "working" && S.changesData?.isGit;
    $("#inspStageAllBtn", el)?.classList.toggle("hidden", !showRepoActs);
    $("#inspUnstageAllBtn", el)?.classList.toggle("hidden", !showRepoActs);
  }

  function renderChangesList() {
    const listEl = $("#inspChangesList", el);
    if (!listEl) return;
    if (S.changesLoading && !S.changesData) {
      listEl.innerHTML = `<div class="ftree-empty muted small">memuat perubahan…</div>`;
      return;
    }
    if (S.changesError) {
      listEl.innerHTML = `<div class="ftree-empty err-t small">${esc(S.changesError)}</div>`;
      return;
    }
    if (!S.changesData?.isGit) {
      listEl.innerHTML = `<div class="ftree-empty muted small">Workspace ini bukan repository Git.</div>`;
      return;
    }
    const entries = S.changesData.entries ?? [];
    if (!entries.length) {
      listEl.innerHTML = `<div class="ftree-empty muted small">Tidak ada perubahan.</div>`;
      return;
    }

    const groups = [
      ["conflicted", "Konflik"],
      ["unstaged", "Belum Stage"],
      ["staged", "Sudah Stage"],
      ["untracked", "Untracked"],
      ["branch", `Beda dari ${S.changesData.base ?? "branch"}`],
    ];

    listEl.innerHTML = groups
      .map(([kind, label]) => {
        const items = entries.filter((e) => e.kind === kind);
        if (!items.length) return "";
        return `<div class="ch-group">
          <div class="ch-group-h"><span>${esc(label)}</span><span class="muted">${items.length}</span></div>
          ${items
            .map((e) => {
              const key = changeKey(e);
              const active = key === S.selectedChangeKey;
              const stats = e.binary
                ? `<span class="ch-stat muted">bin</span>`
                : `<span class="ch-stat">${e.additions ? `<i class="a">+${e.additions}</i>` : ""}${e.deletions ? `<i class="d">-${e.deletions}</i>` : ""}</span>`;
              const code = e.status === "untracked" ? "N" : e.status === "added" ? "A" : e.status === "deleted" ? "D" : e.status === "renamed" ? "R" : e.status === "conflicted" ? "U" : "M";
              const acts =
                kind === "unstaged"
                  ? `<button type="button" data-git-act="stage" data-git-path="${esc(e.path)}" title="Stage">+</button><button type="button" data-git-act="discard" data-git-path="${esc(e.path)}" data-git-key="${esc(key)}" title="Discard">↺</button>`
                  : kind === "staged"
                    ? `<button type="button" data-git-act="unstage" data-git-path="${esc(e.path)}" title="Unstage">−</button>`
                    : kind === "untracked"
                      ? `<button type="button" data-git-act="stage" data-git-path="${esc(e.path)}" title="Stage">+</button><button type="button" data-git-act="delete_untracked" data-git-path="${esc(e.path)}" data-git-key="${esc(key)}" title="Hapus untracked">×</button>`
                      : kind === "conflicted"
                        ? `<button type="button" data-git-act="stage" data-git-path="${esc(e.path)}" title="Tandai selesai">+</button>`
                        : "";
              return `<div class="ch-row ${active ? "is-active" : ""}" data-ch-select="${esc(key)}">
                <span class="fbadge is-${code}">${code}</span>
                <span class="ch-path" title="${esc(e.path)}">${esc(e.path)}</span>
                ${stats}
                <span class="ch-row-acts">${acts}<button type="button" data-open-editor="${esc(e.path)}" title="Edit file">✎</button></span>
              </div>`;
            })
            .join("")}
        </div>`;
      })
      .join("");
  }

  async function loadSelectedDiff() {
    const entry = S.changesData?.entries?.find((e) => changeKey(e) === S.selectedChangeKey);
    if (!entry) {
      renderChangesDetail();
      return;
    }
    const key = changeKey(entry);
    if (S.diffCache.has(key)) {
      renderChangesDetail();
      return;
    }
    S.diffLoading = true;
    renderChangesDetail();
    try {
      const q = `path=${encodeURIComponent(entry.path)}&kind=${encodeURIComponent(entry.kind)}&mode=${encodeURIComponent(S.changesMode)}${S.changesMode === "branch" && S.changesBase ? `&base=${encodeURIComponent(S.changesBase)}` : ""}`;
      const d = await get(`/api/git/diff?${q}`);
      S.diffCache.set(key, d);
    } catch (e) {
      S.diffCache.set(key, { error: e.message });
    } finally {
      S.diffLoading = false;
      renderChangesDetail();
    }
  }

  function renderChangesDetail() {
    const det = $("#inspChangesDetail", el);
    if (!det) return;
    const entry = S.changesData?.entries?.find((e) => changeKey(e) === S.selectedChangeKey);
    if (!entry) {
      det.innerHTML = `<div class="fview-empty"><div class="fview-empty-card"><strong>Pilih file yang berubah</strong><p class="muted small">Klik file di daftar untuk melihat diff Unified atau Side-by-Side.</p></div></div>`;
      return;
    }
    const key = changeKey(entry);
    const diff = S.diffCache.get(key);
    const backBtn = S.compact ? `<button type="button" class="insp-tool-btn" id="inspChangesBackBtn" title="Kembali">←</button>` : "";
    const head = `<div class="fhead">
      <div class="fhead-row">
        ${backBtn}
        <span class="fhead-path" title="${esc(entry.path)}">${esc(entry.path)}</span>
        <span class="fhead-meta">
          <span class="fchip">${esc(entry.kind)}</span>
          ${diff && !diff.error && !diff.binary ? `<span class="ch-stat"><i class="a">+${diff.additions}</i><i class="d">-${diff.deletions}</i></span>` : ""}
        </span>
        <span class="fhead-acts">
          <div class="seg insp-seg-xs" role="group" aria-label="Tampilan diff">
            <button type="button" data-diff-mode="unified" aria-pressed="${S.diffMode === "unified"}">Unified</button>
            <button type="button" data-diff-mode="split" aria-pressed="${S.diffMode === "split"}">Split</button>
          </div>
          <button type="button" class="insp-mini-btn" data-diff-wrap aria-pressed="${S.diffWrap}">Wrap</button>
          ${entry.status !== "deleted" ? `<button type="button" class="insp-mini-btn" data-open-editor="${esc(entry.path)}">Edit File</button>` : ""}
        </span>
      </div>
    </div>`;

    let body = "";
    if (S.diffLoading && !diff) body = `<div class="fview-state muted">Memuat diff…</div>`;
    else if (diff?.error) body = `<div class="fview-state err-t">${esc(diff.error)}</div>`;
    else if (diff) body = renderDiffHtml(diff, { mode: S.diffMode, wrap: S.diffWrap, expandAll: S.diffExpandAll });

    det.innerHTML = `${head}<div class="fview ch-diff-body">${body}</div>`;
  }

  // ---------- Commits Tab ----------
  async function loadCommits({ more = false } = {}) {
    if (S.commitsLoading) return;
    S.commitsLoading = true;
    renderCommitsList();
    try {
      const offset = more ? S.commitsList.length : 0;
      const q = `offset=${offset}${more && S.commitsHead ? `&head=${encodeURIComponent(S.commitsHead)}` : ""}`;
      const r = await get(`/api/git/commits?${q}`);
      S.commitsError = null;
      if (!r.isGit) {
        S.commitsList = [];
        S.commitsHasMore = false;
      } else if (more) {
        S.commitsHead = r.head;
        S.commitsList.push(...(r.commits ?? []));
        S.commitsHasMore = Boolean(r.hasMore);
      } else {
        S.commitsHead = r.head;
        S.commitsList = r.commits ?? [];
        S.commitsHasMore = Boolean(r.hasMore);
        if (S.commitsList.length && !S.commitsList.some((c) => c.sha === S.selectedCommitSha)) {
          S.selectedCommitSha = S.commitsList[0].sha;
          void loadCommitDetail(S.selectedCommitSha);
        }
      }
    } catch (e) {
      S.commitsError = e.message;
    } finally {
      S.commitsLoading = false;
      renderCommitsList();
      renderCommitFiles();
      renderCommitDiff();
    }
  }

  async function loadCommitDetail(sha) {
    S.selectedCommitSha = sha;
    S.commitDetailLoading = true;
    S.commitDetail = null;
    S.selectedCommitPath = null;
    S.commitDiffData = null;
    S.commitFileData = null;
    renderCommitsList();
    renderCommitFiles();
    renderCommitDiff();
    try {
      const d = await get(`/api/git/commit?sha=${encodeURIComponent(sha)}`);
      if (S.selectedCommitSha !== sha) return;
      S.commitDetail = d;
      S.selectedCommitPath = d.entries?.[0]?.path ?? null;
      if (S.selectedCommitPath) void loadCommitFileView(sha, S.selectedCommitPath);
    } catch (e) {
      S.commitDetail = { error: e.message };
    } finally {
      S.commitDetailLoading = false;
      renderCommitFiles();
      renderCommitDiff();
    }
  }

  async function loadCommitFileView(sha, path) {
    S.commitDiffLoading = true;
    S.commitDiffExpandAll = false;
    renderCommitDiff();
    try {
      if (S.commitViewMode === "file") {
        S.commitFileData = await get(`/api/git/commit/file?sha=${encodeURIComponent(sha)}&path=${encodeURIComponent(path)}`);
      } else {
        S.commitDiffData = await get(`/api/git/commit/diff?sha=${encodeURIComponent(sha)}&path=${encodeURIComponent(path)}`);
      }
    } catch (e) {
      if (S.commitViewMode === "file") S.commitFileData = { error: e.message };
      else S.commitDiffData = { error: e.message };
    } finally {
      S.commitDiffLoading = false;
      renderCommitDiff();
    }
  }

  function renderCommitsList() {
    const list = $("#inspCommitsList", el);
    if (!list) return;
    if (S.commitsLoading && !S.commitsList.length) {
      list.innerHTML = `<div class="ftree-empty muted small">memuat riwayat commit…</div>`;
      return;
    }
    if (S.commitsError) {
      list.innerHTML = `<div class="ftree-empty err-t small">${esc(S.commitsError)}</div>`;
      return;
    }
    if (!S.commitsList.length) {
      list.innerHTML = `<div class="ftree-empty muted small">Belum ada commit di repository ini.</div>`;
      return;
    }
    list.innerHTML =
      S.commitsList
        .map((c) => {
          const active = c.sha === S.selectedCommitSha;
          const whenStr = ago(Date.parse(c.authoredAt));
          return `<button type="button" class="cm-row ${active ? "is-active" : ""}" data-commit-sha="${esc(c.sha)}">
            <div class="cm-row-top">
              <code class="cm-sha">${esc(c.shortSha)}</code>
              <span class="cm-author muted">${esc(c.author)}</span>
              <span class="cm-when muted">${esc(whenStr)}</span>
            </div>
            <div class="cm-subj">${esc(c.subject)}</div>
          </button>`;
        })
        .join("") +
      (S.commitsHasMore ? `<button type="button" class="dashed cm-more" id="inspCommitsMoreBtn">Muat commit lebih lama</button>` : "");
  }

  function renderCommitFiles() {
    const col = $("#inspCommitFilesCol", el);
    if (!col) return;
    const back = !S.commitsWide ? `<button type="button" class="insp-tool-btn" data-cm-back="list" title="Kembali ke daftar commit">←</button>` : "";
    if (!S.selectedCommitSha) {
      col.innerHTML = `<div class="fview-empty"><span class="muted small">Pilih commit</span></div>`;
      return;
    }
    if (S.commitDetailLoading && !S.commitDetail) {
      col.innerHTML = `<div class="insp-pane-subhead">${back}<strong>Memuat commit…</strong></div>`;
      return;
    }
    if (S.commitDetail?.error) {
      col.innerHTML = `<div class="insp-pane-subhead">${back}<strong>Error</strong></div><div class="ftree-empty err-t small">${esc(S.commitDetail.error)}</div>`;
      return;
    }
    const d = S.commitDetail;
    if (!d) return;
    col.innerHTML = `
      <div class="insp-pane-subhead">
        ${back}
        <code class="cm-sha">${esc(d.sha.slice(0, 7))}</code>
        <span class="muted small">${esc(d.author?.name ?? "")}</span>
      </div>
      <div class="cm-msg-box">
        <div class="cm-msg-full">${esc(d.message)}</div>
      </div>
      <div class="cm-files-scroll">
        ${(d.entries ?? [])
          .map((e) => {
            const active = e.path === S.selectedCommitPath;
            const code = e.status === "added" ? "A" : e.status === "deleted" ? "D" : e.status === "renamed" ? "R" : "M";
            return `<button type="button" class="ch-row ${active ? "is-active" : ""}" data-commit-file="${esc(e.path)}">
              <span class="fbadge is-${code}">${code}</span>
              <span class="ch-path" title="${esc(e.path)}">${esc(e.path)}</span>
              ${e.binary ? `<span class="ch-stat muted">bin</span>` : `<span class="ch-stat">${e.additions ? `<i class="a">+${e.additions}</i>` : ""}${e.deletions ? `<i class="d">-${e.deletions}</i>` : ""}</span>`}
            </button>`;
          })
          .join("") || `<div class="ftree-empty muted small">Tidak ada perubahan file.</div>`}
      </div>
    `;
  }

  function renderCommitDiff() {
    const col = $("#inspCommitDiffCol", el);
    if (!col) return;
    if (!S.selectedCommitPath) {
      col.innerHTML = `<div class="fview-empty"><span class="muted small">Pilih file dari commit</span></div>`;
      return;
    }
    const back = !S.commitsWide ? `<button type="button" class="insp-tool-btn" data-cm-back="files" title="Kembali ke file commit">←</button>` : "";
    const head = `<div class="fhead">
      <div class="fhead-row">
        ${back}
        <span class="fhead-path" title="${esc(S.selectedCommitPath)}">${esc(S.selectedCommitPath)}</span>
        <span class="fhead-acts">
          <div class="seg insp-seg-xs" role="group">
            <button type="button" data-cm-view="diff" aria-pressed="${S.commitViewMode === "diff"}">Diff</button>
            <button type="button" data-cm-view="file" aria-pressed="${S.commitViewMode === "file"}">Snapshot</button>
          </div>
          ${S.commitViewMode === "diff"
            ? `<div class="seg insp-seg-xs" role="group">
                <button type="button" data-diff-mode="unified" aria-pressed="${S.diffMode === "unified"}">Unified</button>
                <button type="button" data-diff-mode="split" aria-pressed="${S.diffMode === "split"}">Split</button>
              </div>`
            : ""}
          <button type="button" class="insp-mini-btn" data-open-editor="${esc(S.selectedCommitPath)}">Edit Sekarang</button>
        </span>
      </div>
    </div>`;

    let body = "";
    if (S.commitDiffLoading) {
      body = `<div class="fview-state muted">Memuat…</div>`;
    } else if (S.commitViewMode === "file") {
      if (S.commitFileData?.error) body = `<div class="fview-state err-t">${esc(S.commitFileData.error)}</div>`;
      else if (S.commitFileData?.binary) body = `<div class="diff-empty muted">File biner pada commit ini.</div>`;
      else if (S.commitFileData?.content != null) {
        const htmlLines = highlightCodeLines(S.commitFileData.content, S.selectedCommitPath);
        body = `<pre class="fview-ro-code">${htmlLines.join("\n")}</pre>`;
      }
    } else {
      if (S.commitDiffData?.error) body = `<div class="fview-state err-t">${esc(S.commitDiffData.error)}</div>`;
      else if (S.commitDiffData) body = renderDiffHtml(S.commitDiffData, { mode: S.diffMode, wrap: S.diffWrap, expandAll: S.commitDiffExpandAll });
    }
    col.innerHTML = `${head}<div class="fview ch-diff-body">${body}</div>`;
  }

  // ---------- Context Menu & Dialogs ----------
  function closeCtxMenu() {
    ctxMenuEl?.remove();
    ctxMenuEl = null;
  }

  function showCtxMenu(x, y, entry) {
    closeCtxMenu();
    const menu = document.createElement("div");
    menu.className = "insp-ctx-menu";
    menu.setAttribute("role", "menu");

    const items = entry
      ? entry.type === "directory"
        ? [
            { label: "File Baru di Sini", fn: () => promptNewFile(entry.path) },
            { label: "Folder Baru di Sini", fn: () => promptNewDir(entry.path) },
            { label: "Ganti Nama / Pindah", fn: () => promptRename(entry.path) },
            { label: "Salin Path Relatif", fn: () => copyText(entry.path) },
            { label: "Unduh (.tar.gz)", fn: () => triggerDownload(entry.path) },
            { label: "Hapus Folder", danger: true, fn: () => promptDelete(entry.path, true) },
          ]
        : [
            { label: "Buka & Pin Tab", fn: () => openFile(entry.path, { pin: true, focusEditor: true }) },
            { label: "Ganti Nama / Pindah", fn: () => promptRename(entry.path) },
            { label: "Salin Path Relatif", fn: () => copyText(entry.path) },
            { label: "Salin Path Absolut", fn: () => copyText(`${S.info.workspace}/${entry.path}`) },
            { label: "Unduh File", fn: () => triggerDownload(entry.path) },
            { label: "Hapus File", danger: true, fn: () => promptDelete(entry.path, false) },
          ]
      : [
          { label: "File Baru", fn: () => promptNewFile("") },
          { label: "Folder Baru", fn: () => promptNewDir("") },
          { label: "Muat Ulang", fn: () => refreshExpandedDirs() },
        ];

    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.className = item.danger ? "is-danger" : "";
      btn.textContent = item.label;
      btn.onclick = () => {
        closeCtxMenu();
        item.fn();
      };
      menu.appendChild(btn);
    }

    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`;
    ctxMenuEl = menu;
  }

  function copyText(txt) {
    navigator.clipboard?.writeText(txt).then(
      () => showToast?.(`Disalin: ${txt}`),
      () => showToast?.("Gagal menyalin ke clipboard"),
    );
  }

  function triggerDownload(path) {
    const a = document.createElement("a");
    a.href = `/api/fs/raw?path=${encodeURIComponent(path)}&download=1`;
    a.download = path.split("/").pop() || "download";
    a.click();
  }

  function openInputDialog({ title, label, initial = "", okLabel = "Simpan", desc = "", onSubmit }) {
    const dlg = $("#inspDlg", el);
    $("#inspDlgTitle", el).textContent = title;
    const descEl = $("#inspDlgDesc", el);
    descEl.textContent = desc;
    descEl.classList.toggle("hidden", !desc);
    $("#inspDlgField", el).classList.remove("hidden");
    $("#inspDlgLabel", el).textContent = label;
    const inp = $("#inspDlgInput", el);
    inp.value = initial;
    inp.required = true;
    const okBtn = $("#inspDlgOk", el);
    okBtn.textContent = okLabel;
    okBtn.classList.remove("warn");
    $("#inspDlgErr", el).classList.add("hidden");
    dlgState = { mode: "input", onSubmit };
    dlg.showModal();
    inp.focus();
    inp.select();
  }

  function openConfirmDialog({ title, desc, okLabel = "Ya", danger = false }) {
    return new Promise((resolve) => {
      const dlg = $("#inspDlg", el);
      $("#inspDlgTitle", el).textContent = title;
      const descEl = $("#inspDlgDesc", el);
      descEl.textContent = desc;
      descEl.classList.toggle("hidden", !desc);
      $("#inspDlgField", el).classList.add("hidden");
      $("#inspDlgInput", el).required = false;
      const okBtn = $("#inspDlgOk", el);
      okBtn.textContent = okLabel;
      okBtn.classList.toggle("warn", danger);
      $("#inspDlgErr", el).classList.add("hidden");
      dlgState = { mode: "confirm", resolve };
      dlg.showModal();
    });
  }

  function promptNewFile(dir = "") {
    const prefix = dir ? `${dir}/` : "";
    openInputDialog({
      title: "Buat File Baru",
      label: "Path relatif file",
      initial: prefix,
      okLabel: "Buat",
      onSubmit: async (path) => {
        await api("/api/fs/create", { path, content: "" });
        if (dir) S.expandedDirs.add(dir);
        await Promise.all([loadInfo(), refreshExpandedDirs()]);
        await openFile(path, { pin: true, focusEditor: true });
      },
    });
  }

  function promptNewDir(dir = "") {
    const prefix = dir ? `${dir}/` : "";
    openInputDialog({
      title: "Buat Folder Baru",
      label: "Path relatif folder",
      initial: prefix,
      okLabel: "Buat",
      onSubmit: async (path) => {
        await api("/api/fs/mkdir", { path });
        if (dir) S.expandedDirs.add(dir);
        S.expandedDirs.add(path);
        await refreshExpandedDirs();
      },
    });
  }

  function promptRename(fromPath) {
    openInputDialog({
      title: "Ganti Nama / Pindah",
      label: "Path baru",
      initial: fromPath,
      okLabel: "Ubah",
      onSubmit: async (toPath) => {
        if (toPath === fromPath) return;
        await api("/api/fs/rename", { from: fromPath, to: toPath });
        // Update any open tab matching or inside moved folder
        S.tabs.paths = S.tabs.paths.map((p) => (p === fromPath ? toPath : p.startsWith(fromPath + "/") ? toPath + p.slice(fromPath.length) : p));
        if (S.tabs.activePath === fromPath) S.tabs.activePath = toPath;
        else if (S.tabs.activePath?.startsWith(fromPath + "/")) S.tabs.activePath = toPath + S.tabs.activePath.slice(fromPath.length);
        if (S.tabs.previewPath === fromPath) S.tabs.previewPath = toPath;
        const oldBuf = S.buffers.get(fromPath);
        if (oldBuf) {
          S.buffers.delete(fromPath);
          oldBuf.path = toPath;
          oldBuf.name = toPath.split("/").pop() || toPath;
          S.buffers.set(toPath, oldBuf);
        }
        persistTabs();
        await Promise.all([loadInfo(), refreshExpandedDirs()]);
        renderFileTabs();
        renderEditorSurface();
      },
    });
  }

  async function promptDelete(path, isDir) {
    const ok = await openConfirmDialog({
      title: isDir ? "Hapus folder ini?" : "Hapus file ini?",
      desc: `${path} akan dihapus permanen dari disk.`,
      okLabel: "Hapus",
      danger: true,
    });
    if (!ok) return;
    try {
      await api("/api/fs/delete", { path });
      const affected = S.tabs.paths.filter((p) => p === path || (isDir && p.startsWith(path + "/")));
      for (const p of affected) await closeTab(p, { force: true });
      await Promise.all([loadInfo(), refreshExpandedDirs()]);
      if (S.tab === "changes") void loadChanges({ quiet: true });
      showToast?.(`Dihapus: ${path}`);
    } catch (e) {
      toast(e);
    }
  }

  async function uploadFiles(files, directory = "") {
    if (!files?.length) return;
    let uploaded = 0;
    for (const file of files) {
      try {
        const ab = await file.arrayBuffer();
        const bytes = new Uint8Array(ab);
        let bin = "";
        for (let i = 0; i < bytes.length; i += 8192) {
          bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
        }
        const contentBase64 = btoa(bin);
        await api("/api/fs/upload", { directory, filename: file.name, contentBase64, overwrite: false });
        uploaded++;
      } catch (e) {
        toast(new Error(`${file.name}: ${e.message}`));
      }
    }
    if (uploaded) {
      showToast?.(`${uploaded} file diupload`);
      await Promise.all([loadInfo(), refreshExpandedDirs()]);
    }
  }

  // ---------- Tab Switching & Public Controls ----------
  function setTab(t) {
    const next = normalizeTab(t);
    S.tab = next;
    localStorage.setItem("pralite.insp.tab", next);
    localStorage.setItem("pralite.tab", next);
    syncPaneVisibility();
    onTabRender?.(next);
    if (next === "files") {
      if (!S.dirEntries.has("")) void loadDir("");
      if (S.tabs.activePath && !S.buffers.has(S.tabs.activePath)) void openFile(S.tabs.activePath, { drill: !S.compact });
      else renderEditorSurface();
    } else if (next === "changes") {
      void loadChanges();
    } else if (next === "commits") {
      if (!S.commitsList.length) void loadCommits();
    }
  }

  function bindEvents() {
    // Scrollable header tabs with mouse wheel horizontal assist
    const tabsWrap = $(".insp-tabs-wrap", el);
    tabsWrap?.addEventListener("wheel", (ev) => {
      if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
        tabsWrap.scrollLeft += ev.deltaY;
      }
    }, { passive: true });

    // Dialog submission & close
    $("#inspDlgCancel", el).onclick = () => {
      const resolve = dlgState?.mode === "confirm" ? dlgState.resolve : null;
      dlgState = null;
      $("#inspDlg", el).close();
      resolve?.(false);
    };
    $("#inspDlg", el).addEventListener("cancel", () => {
      const resolve = dlgState?.mode === "confirm" ? dlgState.resolve : null;
      dlgState = null;
      resolve?.(false);
    });
    $("#inspDlgForm", el).onsubmit = async (ev) => {
      ev.preventDefault();
      if (!dlgState) return;
      if (dlgState.mode === "confirm") {
        const res = dlgState.resolve;
        dlgState = null;
        $("#inspDlg", el).close();
        res(true);
        return;
      }
      const val = $("#inspDlgInput", el).value.trim();
      const errEl = $("#inspDlgErr", el);
      try {
        await dlgState.onSubmit(val);
        dlgState = null;
        $("#inspDlg", el).close();
      } catch (e) {
        errEl.textContent = e.message;
        errEl.classList.remove("hidden");
      }
    };

    // Upload input & Drag-and-drop upload on tree
    $("#inspUploadInput", el).addEventListener("change", async (ev) => {
      const files = [...(ev.target.files ?? [])];
      ev.target.value = "";
      await uploadFiles(files, "");
    });
    const treeScroll = $("#inspTreeScroll", el);
    const dropHint = $("#inspDropHint", el);
    treeScroll.addEventListener("dragover", (ev) => {
      if (!ev.dataTransfer?.types?.includes("Files")) return;
      ev.preventDefault();
      dropHint.classList.remove("hidden");
    });
    treeScroll.addEventListener("dragleave", (ev) => {
      if (!treeScroll.contains(ev.relatedTarget)) dropHint.classList.add("hidden");
    });
    treeScroll.addEventListener("drop", async (ev) => {
      dropHint.classList.add("hidden");
      if (!ev.dataTransfer?.files?.length) return;
      ev.preventDefault();
      const row = ev.target.closest("[data-tree-path]");
      let dir = "";
      if (row) {
        dir = row.dataset.treeType === "directory" ? row.dataset.treePath : row.dataset.treePath.split("/").slice(0, -1).join("/");
      }
      await uploadFiles([...ev.dataTransfer.files], dir);
    });

    // Search input & mode
    $("#inspFileSearch", el).addEventListener("input", (ev) => {
      S.searchQuery = ev.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => void runSearch(), 180);
    });

    // Context menu right-click on tree
    treeScroll.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      const row = ev.target.closest("[data-tree-path]");
      if (!row) return showCtxMenu(ev.clientX, ev.clientY, null);
      const path = row.dataset.treePath;
      const type = row.dataset.treeType;
      showCtxMenu(ev.clientX, ev.clientY, { path, type });
    });

    document.addEventListener("mousedown", (ev) => {
      if (ctxMenuEl && !ctxMenuEl.contains(ev.target)) closeCtxMenu();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") closeCtxMenu();
    });

    // Middle-click tab close
    $("#inspFileTabs", el).addEventListener("auxclick", (ev) => {
      if (ev.button !== 1) return;
      const tabWrap = ev.target.closest("[data-tab-path]");
      if (!tabWrap) return;
      ev.preventDefault();
      void closeTab(tabWrap.dataset.tabPath);
    });

    // Split resizers inside Files / Changes / Commits
    el.addEventListener("pointerdown", (ev) => {
      const resizer = ev.target.closest("[data-resizer]");
      if (!resizer) return;
      ev.preventDefault();
      const kind = resizer.dataset.resizer;
      const pane = resizer.parentElement;
      const rect = pane.getBoundingClientRect();
      const onMove = (me) => {
        const ratio = (me.clientX - rect.left) / Math.max(1, rect.width);
        if (kind === "commits") {
          S.commitsNavRatio = Math.min(0.45, Math.max(0.18, ratio));
          pane.style.setProperty("--insp-cm-nav-w", `${(S.commitsNavRatio * 100).toFixed(2)}%`);
        } else {
          S.splitRatio = Math.min(0.62, Math.max(0.22, ratio));
          pane.style.setProperty("--insp-nav-w", `${(S.splitRatio * 100).toFixed(2)}%`);
        }
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        localStorage.setItem("pralite.insp.split", String(S.splitRatio));
        localStorage.setItem("pralite.insp.commitsNav", String(S.commitsNavRatio));
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
    el.addEventListener("dblclick", (ev) => {
      const resizer = ev.target.closest("[data-resizer]");
      if (!resizer) return;
      if (resizer.dataset.resizer === "commits") {
        S.commitsNavRatio = 0.28;
        resizer.parentElement.style.setProperty("--insp-cm-nav-w", "28%");
        localStorage.setItem("pralite.insp.commitsNav", "0.28");
      } else {
        S.splitRatio = 0.36;
        resizer.parentElement.style.setProperty("--insp-nav-w", "36%");
        localStorage.setItem("pralite.insp.split", "0.36");
      }
    });

    // Double-click file or tab to pin
    el.addEventListener("dblclick", (ev) => {
      const tabWrap = ev.target.closest("[data-tab-path]");
      if (tabWrap) {
        pinTab(tabWrap.dataset.tabPath);
        return;
      }
      const row = ev.target.closest("[data-tree-path]");
      if (row && row.dataset.treeType !== "directory") {
        void openFile(row.dataset.treePath, { pin: true, focusEditor: true });
      }
    });

    // Main delegated clicks inside Inspector
    el.addEventListener("click", async (ev) => {
      const btn = ev.target.closest("button, [data-tree-path], [data-ch-select]");
      if (!btn) return;
      const d = btn.dataset;

      // Entry context button
      if (d.entryMenu) {
        ev.stopPropagation();
        const row = btn.closest("[data-tree-path]");
        const rect = btn.getBoundingClientRect();
        showCtxMenu(rect.right, rect.bottom + 2, { path: d.entryMenu, type: row?.dataset.treeType || "file" });
        return;
      }

      // Header tabs & controls
      if (btn.closest(".insp-tabs") && d.tab) return setTab(d.tab);
      if (btn.id === "inspDockBtn") {
        const cur = document.documentElement.dataset.inspector === "bottom" ? "bottom" : "right";
        onDockChange?.(cur === "bottom" ? "right" : "bottom");
        syncHeaderUi();
        return;
      }
      if (btn.id === "inspExpandBtn") {
        S.expanded = !S.expanded;
        localStorage.setItem("pralite.insp.expanded", S.expanded ? "1" : "0");
        syncHeaderUi();
        return;
      }
      if (btn.id === "inspCloseBtn") {
        onClose?.();
        return;
      }

      // Files toolbar
      if (d.searchMode) {
        S.searchMode = d.searchMode;
        for (const sb of el.querySelectorAll("[data-search-mode]")) sb.setAttribute("aria-pressed", String(sb.dataset.searchMode === S.searchMode));
        $("#inspFileSearch", el).placeholder = S.searchMode === "content" ? "Cari teks di dalam file…" : "Cari file di workspace…";
        if (S.searchQuery.trim()) void runSearch();
        return;
      }
      if (btn.id === "inspHiddenBtn") {
        S.showHidden = !S.showHidden;
        localStorage.setItem("pralite.insp.hidden", S.showHidden ? "1" : "0");
        btn.setAttribute("aria-pressed", String(S.showHidden));
        await refreshExpandedDirs();
        if (S.searchQuery.trim()) void runSearch();
        return;
      }
      if (btn.id === "inspNewFileBtn") return promptNewFile("");
      if (btn.id === "inspNewDirBtn") return promptNewDir("");
      if (btn.id === "inspUploadBtn") return $("#inspUploadInput", el).click();
      if (btn.id === "inspTreeRefreshBtn") return Promise.all([loadInfo(), refreshExpandedDirs()]);

      // Tree row click / search hit click
      if (d.searchOpen) {
        return openFile(d.searchOpen, { line: d.searchLine ? Number(d.searchLine) : null, focusEditor: true });
      }
      if (d.treePath) {
        if (d.treeType === "directory") {
          if (S.expandedDirs.has(d.treePath)) {
            S.expandedDirs.delete(d.treePath);
            renderTree();
          } else {
            S.expandedDirs.add(d.treePath);
            if (!S.dirEntries.has(d.treePath)) await loadDir(d.treePath);
            else renderTree();
          }
          S.selectedTreePath = d.treePath;
        } else {
          await openFile(d.treePath, { focusEditor: true });
        }
        return;
      }

      // Open file tabs
      if (d.closeTab) {
        ev.stopPropagation();
        return closeTab(d.closeTab);
      }
      const tabWrap = btn.closest("[data-tab-path]");
      if (tabWrap && btn.classList.contains("ftab-btn")) {
        return openFile(tabWrap.dataset.tabPath);
      }

      // Editor header & markdown controls
      if (btn.id === "inspFilesBackBtn") {
        S.drill.files = false;
        syncDrillClasses();
        return;
      }
      if (d.mdMode) {
        const buf = S.buffers.get(S.tabs.activePath);
        if (buf) {
          buf.mdMode = d.mdMode;
          buf.diffOpen = false;
          renderEditorSurface({ focusEditor: d.mdMode !== "preview" });
        }
        return;
      }
      if (d.htmlMode) {
        const buf = S.buffers.get(S.tabs.activePath);
        if (buf) {
          buf.htmlMode = d.htmlMode;
          buf.diffOpen = false;
          renderEditorSurface({ focusEditor: d.htmlMode === "code" });
        }
        return;
      }
      if (d.mdAct) return applyMarkdownAction(d.mdAct);
      if (btn.id === "inspFileDiffBtn") {
        const buf = S.buffers.get(S.tabs.activePath);
        if (!buf) return;
        buf.diffOpen = !buf.diffOpen;
        if (buf.diffOpen) {
          buf.diffData = "loading";
          renderEditorSurface();
          try {
            buf.diffData = await get(`/api/git/diff?path=${encodeURIComponent(buf.path)}`);
          } catch (e) {
            buf.diffData = { error: e.message };
          }
        }
        renderEditorSurface();
        return;
      }
      if (btn.id === "inspWrapBtn") return toggleWrap(S.tabs.activePath);
      if (btn.id === "inspFindBtn") {
        if (cmView) { cmView.focus(); openSearchPanel(cmView); }
        return;
      }
      if (btn.id === "inspSaveBtn") return saveBuffer(S.tabs.activePath, { manual: true });
      if (btn.id === "inspReloadFileBtn") return fetchBuffer(S.tabs.activePath, { preserveDirty: false });

      // Conflict banner actions
      if (d.conflict) {
        const buf = S.buffers.get(S.tabs.activePath);
        if (!buf) return;
        if (d.conflict === "reload") return fetchBuffer(buf.path, { preserveDirty: false });
        if (d.conflict === "overwrite") return saveBuffer(buf.path, { force: true, manual: true });
        if (d.conflict === "diff") {
          buf.diffOpen = true;
          buf.diffData = {
            path: buf.path,
            kind: "unstaged",
            diff: "",
            additions: 0,
            deletions: 0,
            binary: false,
            truncated: false,
            oldContent: buf.conflict.diskContent,
            newContent: buf.content ?? "",
          };
          renderEditorSurface();
          return;
        }
      }

      // Open editor from Changes or Commits
      if (d.openEditor) {
        ev.stopPropagation();
        return openFile(d.openEditor, { pin: true, focusEditor: true });
      }

      // Changes controls
      if (d.chMode) {
        S.changesMode = d.chMode;
        localStorage.setItem("pralite.insp.changesMode", S.changesMode);
        return loadChanges();
      }
      if (btn.id === "inspChangesRefreshBtn") return loadChanges();
      if (btn.id === "inspStageAllBtn") {
        await api("/api/git/action", { action: "stage_all" });
        return Promise.all([loadInfo(), loadChanges(), refreshExpandedDirs()]);
      }
      if (btn.id === "inspUnstageAllBtn") {
        await api("/api/git/action", { action: "unstage_all" });
        return Promise.all([loadInfo(), loadChanges(), refreshExpandedDirs()]);
      }
      if (d.gitAct) {
        ev.stopPropagation();
        const entry = d.gitKey ? S.changesData?.entries?.find((e) => changeKey(e) === d.gitKey) : null;
        if (d.gitAct === "discard" || d.gitAct === "delete_untracked") {
          const ok = await openConfirmDialog({
            title: d.gitAct === "delete_untracked" ? "Hapus file untracked?" : "Batalkan perubahan file?",
            desc: `${d.gitPath} akan dikembalikan / dihapus permanen.`,
            okLabel: d.gitAct === "delete_untracked" ? "Hapus" : "Discard",
            danger: true,
          });
          if (!ok) return;
        }
        try {
          await api("/api/git/action", {
            action: d.gitAct,
            path: d.gitPath,
            expectedSize: entry?.size,
            expectedMtimeMs: entry?.mtimeMs,
          });
          await Promise.all([loadInfo(), loadChanges(), refreshExpandedDirs()]);
          const openBuf = S.buffers.get(d.gitPath);
          if (openBuf && !openBuf.dirty) void fetchBuffer(d.gitPath);
        } catch (e) {
          toast(e);
        }
        return;
      }
      if (d.chSelect) {
        S.selectedChangeKey = d.chSelect;
        S.drill.changes = true;
        S.diffExpandAll = false;
        syncDrillClasses();
        renderChangesList();
        return loadSelectedDiff();
      }
      if (btn.id === "inspChangesBackBtn") {
        S.drill.changes = false;
        syncDrillClasses();
        return;
      }
      if (d.diffMode) {
        S.diffMode = d.diffMode;
        localStorage.setItem("pralite.insp.diffMode", S.diffMode);
        if (S.tab === "commits") renderCommitDiff();
        else if (S.tab === "files") renderEditorSurface();
        else renderChangesDetail();
        return;
      }
      if (btn.hasAttribute("data-diff-wrap")) {
        S.diffWrap = !S.diffWrap;
        localStorage.setItem("pralite.insp.diffWrap", S.diffWrap ? "1" : "0");
        renderChangesDetail();
        return;
      }
      if (btn.hasAttribute("data-diff-expand")) {
        if (S.tab === "commits") { S.commitDiffExpandAll = true; renderCommitDiff(); }
        else { S.diffExpandAll = true; renderChangesDetail(); }
        return;
      }

      // Commits controls
      if (btn.id === "inspCommitsRefreshBtn") return loadCommits();
      if (btn.id === "inspCommitsMoreBtn") return loadCommits({ more: true });
      if (d.commitSha) {
        S.drill.commits = "files";
        syncDrillClasses();
        return loadCommitDetail(d.commitSha);
      }
      if (d.commitFile) {
        S.selectedCommitPath = d.commitFile;
        S.drill.commits = "diff";
        syncDrillClasses();
        renderCommitFiles();
        return loadCommitFileView(S.selectedCommitSha, d.commitFile);
      }
      if (d.cmBack) {
        S.drill.commits = d.cmBack;
        syncDrillClasses();
        return;
      }
      if (d.cmView) {
        S.commitViewMode = d.cmView;
        return loadCommitFileView(S.selectedCommitSha, S.selectedCommitPath);
      }
    });

    el.addEventListener("change", (ev) => {
      if (ev.target.id === "inspBaseBranch") {
        S.changesBase = ev.target.value;
        localStorage.setItem("pralite.insp.changesBase", S.changesBase);
        void loadChanges();
      }
    });
  }

  return {
    init() {
      ensureDom();
      void loadInfo().then(() => {
        setTab(S.tab);
      });
      clearInterval(infoTimer);
      infoTimer = setInterval(() => void loadInfo(), 20_000);
    },
    getTab: () => S.tab,
    setTab(t) {
      ensureDom();
      setTab(t);
    },
    isExpanded: () => S.expanded,
    setExpanded(on) {
      ensureDom();
      S.expanded = Boolean(on);
      localStorage.setItem("pralite.insp.expanded", S.expanded ? "1" : "0");
      syncHeaderUi();
    },
    syncLayout() {
      syncHeaderUi();
    },
    openFile(path, opts = {}) {
      ensureDom();
      return openFile(path, opts);
    },
    async onWorkspaceMutated(event) {
      if (!built) return;
      await Promise.all([loadInfo(), refreshExpandedDirs()]);
      if (S.tab === "changes") void loadChanges({ quiet: true });
      if (event?.type === "fs.changed" && event.data?.source === "editor") return;
      // Refresh active clean buffer or flag conflict if modified externally by agent
      const active = S.tabs.activePath;
      if (active && S.buffers.has(active)) {
        void fetchBuffer(active, { preserveDirty: true });
      }
    },
  };
}
