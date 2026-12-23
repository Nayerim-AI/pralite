// Pralite ADE — notebook. Vanilla JS: /api/state + SSE /api/events.
import { createGalleryController } from "./gallery.js";
import { createInspectorController } from "./inspector.js";
import { createOfficeController } from "./office/office.js";
import { createPixelHqController } from "./pixel-hq/pixel-hq.js";
import { createEvaController } from "./eva/eva.js";
import { createPokedexController } from "./pokedex/pokedex.js";
import { createUsageController } from "./usage.js";
import { createPages } from "./pages.js";
import { createMobilePairController } from "./mobile-pair.js";
import { createProviderLogin } from "./login.js";
import { $, esc, fmt, LOGIN_OPT, md, modelOptions, short } from "./util.js";
import { createGarden } from "./garden/garden.js";
// Code Garden mods (garden-sky / garden-plants / garden-bed); a no-op unless one is enabled.
const garden = createGarden({ onChange: () => S && renderSessions() });
const tm = (d) => new Date(d).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const when = (ms) => {
  const d = new Date(ms), now = new Date();
  const hm = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(d.toDateString()) - new Date(now.toDateString())) / 864e5);
  return days === 0 ? `hari ini ${hm}` : days === 1 ? `besok ${hm}` : `${d.toLocaleDateString("id-ID", { day: "numeric", month: "short" })} ${hm}`;
};
const api = (path, body, method = "POST") =>
  fetch(path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    if (r.status === 401) { location.replace("/login"); throw new Error("butuh login"); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.status);
    return j;
  });
const get = (path) =>
  fetch(path).then((r) => {
    if (r.status === 401) { location.replace("/login"); throw new Error("butuh login"); }
    return r.json();
  });

const GLYPH = { running: "▶", open: "○", in_progress: "▶", blocked: "■", closed: "✓", active: "▶", waiting: "■", paused: "‖", done: "✓", failed: "✗", budget_exhausted: "✗", needs_review: "!", cancelled: "⊘" };
const LABEL = {
  active: "berjalan", waiting: "menunggu", paused: "dijeda", done: "selesai", failed: "gagal", budget_exhausted: "budget habis", needs_review: "perlu review", cancelled: "dibatalkan",
  open: "antre", in_progress: "dikerjakan", blocked: "blocked", closed: "selesai",
};
const g = (s) => `<span class="g ${s}" aria-hidden="true">${GLYPH[s] ?? "·"}</span>`;

let S = null;
let models = { current: null, assistant: null, providers: [], profiles: [] };
let sel = localStorage.getItem("pralite.sel") || "";
const openCells = new Set();
const steps = new Map(); // beadId -> Step[]
const hasil = new Map(); // goalId -> {final, draft, files}
const view = new Map(); // goalId -> "hasil" | "proses"
const showAll = new Set(); // beadId -> tampilkan semua langkah
const live = new Map(); // goalId -> { text, at } aktivitas agen terakhir (dari SSE)
let insertAt = null; // beadId setelah mana form sisip muncul ("" = akhir)
let lookPayload = null;
let lastAppliedLayoutId = null;
let panelUserOverride = localStorage.getItem("pralite.panel");
let dockUserOverride = localStorage.getItem("pralite.insp.dock");
const osLightMq = window.matchMedia("(prefers-color-scheme: light)");
const elapsedFmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60), r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
};

// ---------- halaman (hash router): #/beranda #/chat[/sesi] #/asisten[/tab] #/goal[/id] #/pemakaian #/sistem ----------
const PAGES = ["beranda", "chat", "asisten", "goal", "pemakaian", "sistem"];
const LEGACY = { pemakaian: "pemakaian", koneksi: "sistem" };
let page = "";
const go = (path) => { location.hash = `#/${path}`; };
function route() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [head, ...rest] = raw.split("/");
  let p = LEGACY[raw] ?? head;
  if (!PAGES.includes(p)) p = localStorage.getItem("pralite.page") || "beranda";
  if (!PAGES.includes(p)) p = "beranda";
  const arg = rest.length ? decodeURIComponent(rest.join("/")) : null;
  const prev = page;
  page = p;
  localStorage.setItem("pralite.page", p);
  document.documentElement.dataset.page = p;
  $(".shell").classList.toggle("hidden", p !== "goal");
  $("#page").classList.toggle("hidden", p === "goal");
  for (const sec of document.querySelectorAll("#page > .pg")) sec.classList.toggle("hidden", sec.dataset.page !== p);
  for (const a of document.querySelectorAll("[data-page-link]")) a.setAttribute("aria-current", a.dataset.pageLink === p ? "page" : "false");
  if (prev && prev !== p) pages.hide(prev);
  if (p === "goal") {
    if (arg && S?.goals.some((x) => x.id === arg)) selectGoal(arg);
    else if (S) render();
  } else if (p === "pemakaian") usage.openUsage();
  else if (p === "sistem") { usage.openConn(); pages.show("sistem", arg); }
  else pages.show(p, arg);
  if (p === "goal" || p === "chat") inspector?.syncLayout();
  office?.update({ selectedGoalId: sel, currentPage: p });
}

let toastT;
function showLookToast(msg, isError = false) {
  const el = $("#lookToast");
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle("err", !!isError);
  el.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { el.hidden = true; }, isError ? 4000 : 2600);
}

function applyResolvedLook(payload) {
  lookPayload = payload;
  const r = payload?.resolved;
  if (!r) return;
  const app = r.appearance === "light" || r.appearance === "dark" ? r.appearance : (osLightMq.matches ? "light" : "dark");
  const variant = r.variants[app] ?? r.variants.dark;
  const root = document.documentElement;
  const layoutChanged = lastAppliedLayoutId !== null && lastAppliedLayoutId !== r.layoutId;
  lastAppliedLayoutId = r.layoutId;
  if (layoutChanged) {
    panelUserOverride = null;
    dockUserOverride = null;
    localStorage.removeItem("pralite.panel");
    localStorage.removeItem("pralite.insp.dock");
  }

  const allVars = {
    ...variant.vars,
    "--mono": r.monoFont,
    "--ui-font": r.uiFont,
    "--font-size": `${r.fontSize}px`,
    "--radius": `${r.radius}px`,
    "--gap": `${r.gap}px`,
    "--backdrop": r.backdrop || variant.vars["--canvas"],
  };
  for (const [k, v] of Object.entries(allVars)) root.style.setProperty(k, v);
  root.style.colorScheme = variant.isLight ? "light" : "dark";

  const preferredDock = dockUserOverride === "bottom" || dockUserOverride === "right"
    ? dockUserOverride
    : (r.structure.inspector === "bottom" ? "bottom" : "right");
  const inspEffective = panelUserOverride === "1" ? preferredDock
    : panelUserOverride === "0" ? "hidden"
    : (r.structure.inspector === "hidden" ? "hidden" : preferredDock);
  const hasIslandsPillsMod = (r.enabledMods ?? []).some((m) => m.id === "islands-pills");
  const hasEvaHudMod = (r.enabledMods ?? []).some((m) => m.id === "eva-hud");
  const hasPokedexBezelMod = (r.enabledMods ?? []).some((m) => m.id === "pokedex-bezel");
  const rawTabPills = r.structure.tabPills || "default";
  const attrs = {
    layout: r.layoutId,
    surface: r.surface,
    appearance: variant.appearance,
    sidebar: r.structure.sidebar,
    inspector: inspEffective,
    density: r.structure.density,
    rail: r.structure.rail ? "1" : "0",
    statusbar: r.structure.statusBar ? "1" : "0",
    tabpills: hasIslandsPillsMod && rawTabPills === "default" ? "pills" : rawTabPills,
    cardopacity: r.structure.cardOpacity || "solid",
    evahud: r.structure.evaHud || hasEvaHudMod ? "1" : "0",
    evatopo: r.structure.evaTopo ? "1" : "0",
    evamotion: (evaMotionOverride ?? r.structure.evaMotion ?? true) ? "1" : "0",
    pokedexhud: r.structure.pokedexHud || hasPokedexBezelMod ? "1" : "0",
  };
  for (const [k, v] of Object.entries(attrs)) root.dataset[k] = v;
  document.body.classList.toggle("noinsp", inspEffective === "hidden");
  $("#panelToggle")?.setAttribute("aria-pressed", String(inspEffective !== "hidden"));

  let styleEl = document.getElementById("praliteLookCss");
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "praliteLookCss";
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = [r.customCss, r.modCss].filter(Boolean).join("\n\n");

  const gBtn = $("#galleryBtn");
  if (gBtn) {
    const errN = r.errors?.length ?? 0;
    gBtn.textContent = errN ? `galeri (${errN}!)` : "galeri";
    gBtn.classList.toggle("bad", errN > 0);
    gBtn.title = `Galeri Tema & Layout: ${r.layoutTitle} (${variant.themeId})  (g · ctrl+shift+l)`;
  }
  try {
    localStorage.setItem("pralite.look.cache", JSON.stringify({ vars: allVars, colorScheme: root.style.colorScheme, attrs }));
  } catch {}
  syncOfficeState(r);
  inspector?.syncLayout();
  if (S) { renderSessions(); renderModWidgets(); }
  else garden.update({ S: null, sel: null, mods: new Set(r.enabledMods.map((m) => m.widget ?? m.id)), label: LABEL });
}

let officeCollapsed = localStorage.getItem("pralite.office.collapsed") === "1";
let lastStageKind = "";
let evaMotionOverride = null;
let officeExtra = { channels: null, delegations: null, fsInfo: null };
let officeExtraAt = 0;

function resolveStageKind(resolved) {
  const stageMods = (resolved?.enabledMods ?? []).filter((m) =>
    m.slot === "stage" || m.widget === "office" || m.widget === "pixel-hq" || m.widget === "eva" || m.widget === "pokedex");
  if (stageMods.length) {
    const pick = stageMods[stageMods.length - 1];
    return pick.widget || pick.id;
  }
  if (resolved?.structure?.stage === "pokedex") return "pokedex";
  if (resolved?.structure?.stage === "eva") return "eva";
  if (resolved?.structure?.stage === "pixel-hq") return "pixel-hq";
  if (resolved?.structure?.stage === "office" || resolved?.structure?.office) return "office";
  return "";
}

async function refreshOfficeExtra(force = false) {
  if (!office?.isShown()) return;
  if (!force && Date.now() - officeExtraAt < 8000) return;
  officeExtraAt = Date.now();
  try {
    const [ch, dl, fi] = await Promise.all([
      get("/api/channels").catch(() => null),
      get("/api/assistant/delegations").catch(() => null),
      officeExtra.fsInfo ? Promise.resolve(officeExtra.fsInfo) : get("/api/fs/info").catch(() => null),
    ]);
    if (ch) officeExtra.channels = ch;
    if (dl) officeExtra.delegations = dl;
    if (fi) officeExtra.fsInfo = fi;
    office?.update({ ...officeExtra, state: S, selectedGoalId: sel, currentPage: page });
  } catch {}
}

function syncOfficeState(resolved) {
  if (!resolved) return;
  const stageKind = resolveStageKind(resolved);
  const enabled = Boolean(stageKind);
  if (stageKind && stageKind !== lastStageKind) {
    officeCollapsed = false;
    localStorage.setItem("pralite.office.collapsed", "0");
  }
  lastStageKind = stageKind;
  const shown = enabled && !officeCollapsed;
  const stageBox = $("#officeStage");
  if (stageBox) {
    stageBox.classList.toggle("hidden", !shown);
    stageBox.dataset.stage = stageKind || "none";
  }
  officeCtrl.setConfig({
    enabled: stageKind === "office",
    isCollapsed: officeCollapsed,
    weather: Boolean(resolved.structure?.officeWeather),
  });
  pixelHqCtrl.setConfig({
    enabled: stageKind === "pixel-hq",
    isCollapsed: officeCollapsed,
    music: resolved.structure?.pixelHqMusic ?? true,
  });
  evaCtrl.setConfig({
    enabled: stageKind === "eva",
    isCollapsed: officeCollapsed,
    motion: evaMotionOverride ?? resolved.structure?.evaMotion ?? true,
  });
  pokedexCtrl.setConfig({
    enabled: stageKind === "pokedex",
    isCollapsed: officeCollapsed,
    hardMode: Boolean(resolved.structure?.pokedexHardMode),
  });
  const btn = $("#officeToggle");
  if (btn) {
    btn.classList.toggle("hidden", !enabled);
    btn.textContent = stageKind === "pokedex" ? "pokédex" : stageKind === "eva" ? "eva deck" : stageKind === "pixel-hq" ? "pixel hq" : "kantor";
    btn.title = stageKind === "pokedex"
      ? "buka/tutup Pokédex MK-I  (ctrl+shift+i)"
      : stageKind === "eva"
        ? "buka/tutup EVA Command Deck  (ctrl+shift+i)"
        : stageKind === "pixel-hq"
          ? "buka/tutup Pixel HQ  (ctrl+shift+i)"
          : "buka/tutup Pixel Office  (ctrl+shift+i)";
    btn.setAttribute("aria-pressed", String(shown));
  }
  if (shown) refreshOfficeExtra(true);
}

function toggleOffice(force) {
  if (!office.isEnabled()) {
    showLookToast("Aktifkan Layout/Mod 'Pokédex', 'EVA HUD', 'Pixel HQ', atau 'Pixel Office' di Galeri");
    return;
  }
  officeCollapsed = force === undefined ? !officeCollapsed : !force;
  localStorage.setItem("pralite.office.collapsed", officeCollapsed ? "1" : "0");
  syncOfficeState(lookPayload?.resolved);
}

const stageCallbacks = {
  onFocusGoal: (id) => go(`goal/${id}`),
  onFocusBead: (goalId, beadId) => {
    if (goalId) {
      view.set(goalId, "proses");
      openCells.add(beadId);
      loadSteps(beadId);
      if (page !== "goal" || sel !== goalId) go(`goal/${goalId}`);
      else renderNotebook();
    }
  },
  onFocusChat: () => go("chat"),
  onFocusDelegations: () => go("asisten/delegasi"),
  onOpenMemory: (goalId) => {
    if (goalId) selectGoal(goalId);
    if (page !== "goal" && page !== "chat") go(`goal/${goalId || sel || ""}`);
    togglePanel(true);
    setTab("memori");
  },
  onToggleVisible: (next) => toggleOffice(next),
  onToggleMotion: (next) => { evaMotionOverride = next; },
};

const officeCtrl = createOfficeController({
  container: $("#officeHost"),
  ...stageCallbacks,
});

const pixelHqCtrl = createPixelHqController({
  container: $("#pixelHqHost"),
  ...stageCallbacks,
});

const evaCtrl = createEvaController({
  container: $("#evaHost"),
  ...stageCallbacks,
});

const pokedexCtrl = createPokedexController({
  container: $("#pokedexHost"),
  ...stageCallbacks,
});

const office = {
  update: (data) => {
    if (pixelHqCtrl.isShown()) pixelHqCtrl.update(data);
    if (officeCtrl.isShown()) officeCtrl.update(data);
    if (evaCtrl.isShown()) evaCtrl.update(data);
    if (pokedexCtrl.isShown()) pokedexCtrl.update(data);
  },
  isShown: () => officeCtrl.isShown() || pixelHqCtrl.isShown() || evaCtrl.isShown() || pokedexCtrl.isShown(),
  isEnabled: () => officeCtrl.isEnabled() || pixelHqCtrl.isEnabled() || evaCtrl.isEnabled() || pokedexCtrl.isEnabled(),
};

const gallery = createGalleryController({
  api,
  onApplyLook: applyResolvedLook,
  onRunPrompt: async (prompt) => {
    renderModelSelects();
    const form = $("#goalForm");
    form.elements.namedItem("title").value = "Kustomisasi tampilan Pralite";
    form.elements.namedItem("criteria").value = prompt;
    $("#newDlg").showModal();
    form.elements.namedItem("title").focus();
  },
  showToast: showLookToast,
});

const modelCtl = {
  get: () => models,
  refresh: (force = true) => loadModels(force),
  setGlobal: async (model) => {
    try {
      await api("/api/model", { model: model || null });
      await loadModels();
      soon(0);
      showLookToast(`Model default workspace → ${model || "otomatis (failover)"}`);
    } catch (e) {
      renderModelSelects();
      pages.onModels?.(models);
      throw e;
    }
  },
  setAssistant: async (model) => {
    try {
      await api("/api/assistant/model", { model: model || null });
      await loadModels();
      soon(0);
      showLookToast(`Model asisten → ${model || "otomatis (failover)"}`);
    } catch (e) {
      renderModelSelects();
      pages.onModels?.(models);
      throw e;
    }
  },
  setProfile: async (profile, patch) => {
    try {
      await api(`/api/profiles/${encodeURIComponent(profile)}/model`, patch);
      await Promise.all([loadModels(), refresh()]);
      showLookToast(`Model profile ${profile} diperbarui`);
    } catch (e) {
      renderModelSelects();
      pages.onModels?.(models);
      throw e;
    }
  },
};

const provLogin = createProviderLogin({ dlg: $("#provDlg"), showToast: showLookToast, models: () => models });

const inspector = createInspectorController({
  el: $("#inspector"),
  api,
  get,
  toast: (e) => toast(e),
  showToast: showLookToast,
  onTabRender: () => renderInspector(),
  onDockChange: (side) => {
    dockUserOverride = side;
    localStorage.setItem("pralite.insp.dock", side);
    panelUserOverride = "1";
    localStorage.setItem("pralite.panel", "1");
    document.body.classList.remove("noinsp");
    document.documentElement.dataset.inspector = side;
    $("#panelToggle")?.setAttribute("aria-pressed", "true");
    inspector.syncLayout();
  },
  onClose: () => togglePanel(false),
});

const usage = createUsageController({ get, api, esc, toast: (e) => toast(e) });
const pages = createPages({ toast: (e) => toast(e), usage, openGoal: (id) => go(`goal/${id}`), modelCtl, onToggleInspector: () => togglePanel(), showToast: showLookToast });
const mobilePair = createMobilePairController({ toast: (m) => showLookToast(String(m)) });
$("#slModel").onclick = () => go("sistem");
$("#slModel").style.cursor = "pointer";
$("#slTok").onclick = () => go("pemakaian");
$("#slTok").style.cursor = "pointer";

async function loadLook() {
  try {
    const res = await get("/api/look");
    gallery.setLook(res);
  } catch {}
}

// ---------- data ----------
async function refresh() {
  S = await get("/api/state");
  if (!S.goals.some((x) => x.id === sel)) sel = S.goals[0]?.id ?? "";
  render();
}
let pend;
const soon = (ms = 250) => { clearTimeout(pend); pend = setTimeout(refresh, ms); };

async function loadModels(refresh = false) {
  const btn = $("#modelRefresh");
  btn.disabled = true;
  btn.title = "mengambil daftar model…";
  try {
    const r = await fetch(`/api/models${refresh ? "?refresh=1" : ""}`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.providers)) throw new Error(j.error || `HTTP ${r.status}`);
    models = j;
    const errs = j.providers.filter((p) => p.error).map((p) => `${p.provider}: ${p.error}`);
    const none = !j.providers.some((p) => p.available);
    btn.title = none ? "belum ada provider yang login" : errs.length ? `gagal ambil sebagian model —\n${errs.join("\n")}` : "muat ulang daftar model";
    btn.classList.toggle("bad", none || errs.length > 0);
    $("#loginBtn").classList.toggle("bad", none || errs.length > 0);
    if (errs.length) toast(new Error(`daftar model: ${errs.join(" · ")}`));
  } catch (e) {
    btn.title = `gagal: ${e.message}`;
    btn.classList.add("bad");
    toast(new Error(`daftar model: ${e.message}`));
  } finally {
    btn.disabled = false;
  }
  renderModelSelects();
  pages.onModels?.(models);
  provLogin.onModels();
}

let hasilT;
function loadHasil(delay = 0) {
  clearTimeout(hasilT);
  hasilT = setTimeout(async () => {
    const id = sel;
    if (!id) return;
    try { hasil.set(id, await get(`/api/goals/${id}/hasil`)); } catch {}
    if (id === sel) renderNotebook();
  }, delay);
}

async function preview(path) {
  const r = await api(`/api/file?path=${encodeURIComponent(path)}`, undefined, "GET");
  $("#prevTitle").textContent = r.path;
  $("#prevBody").innerHTML = /\.(md|markdown|txt)$/i.test(r.path) ? md(r.content) : `<pre>${esc(r.content)}</pre>`;
  $("#prevDlg").dataset.path = r.path;
  $("#prevDlg").showModal();
}
async function download(path) {
  const r = await api(`/api/file?path=${encodeURIComponent(path)}`, undefined, "GET");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([r.content], { type: "text/markdown" }));
  a.download = r.path.split("/").pop();
  a.click();
  URL.revokeObjectURL(a.href);
}

async function loadSteps(id) {
  steps.set(id, await get(`/api/beads/${id}/steps`));
  renderNotebook();
}

const goal = () => S?.goals.find((x) => x.id === sel);

/** Bead anak goal, urut dependency (topologis) lalu prioritas. */
function cellsOf(gl) {
  const epicOf = (b) => b.dependencies?.find((d) => d.type === "parent-child")?.depends_on_id;
  const kids = S.beads.filter((b) => epicOf(b) === gl.epic_id);
  const ids = new Set(kids.map((b) => b.id));
  const deps = (b) => (b.dependencies ?? []).filter((d) => d.type === "blocks" && ids.has(d.depends_on_id)).map((d) => d.depends_on_id);
  const out = [], done = new Set();
  const left = [...kids].sort((a, b) => a.created_at.localeCompare(b.created_at) || (Number(a.id.split(".").pop()) || 0) - (Number(b.id.split(".").pop()) || 0));
  while (left.length) {
    const i = left.findIndex((b) => deps(b).every((d) => done.has(d)));
    const [b] = left.splice(i < 0 ? 0 : i, 1);
    out.push(b);
    done.add(b.id);
  }
  return out;
}

// ---------- render ----------
function render() {
  $("#ws").textContent = S.workspace;
  renderSessions();
  renderRail();
  renderNotebook();
  renderInspector();
  const act = S.providers.find((p) => p.active);
  $("#slModel").textContent = act ? `${act.name}/${act.model}` : "tanpa provider";
  $("#slRuns").textContent = `${S.runs.filter((r) => r.status === "running").length} run`;
  const T = S.tokens;
  $("#slTok").textContent = `${short(T.tin + T.tcr + T.tcw + T.tout)} token 24 jam · cache ${Math.round(T.hitRate * 100)}%${T.cost ? ` · $${T.cost.toFixed(2)}` : ""}`;
  $("#slTok").title = `input ${fmt.format(T.tin)} · cache read ${fmt.format(T.tcr)} · cache write ${fmt.format(T.tcw)} · output ${fmt.format(T.tout)}`;
  $("#slVer").textContent = S.version ? `v${S.version}` : "";
  checkNews(S.version);
  $("#slProc").textContent = `${(S.process.rss / 1e6).toFixed(0)} MB · ${S.owner.split(":")[0]}`;
  renderModWidgets();
  office?.update({ ...officeExtra, state: S, selectedGoalId: sel, currentPage: page });
}

function renderModWidgets() {
  const mods = new Set((lookPayload?.resolved?.enabledMods ?? []).map((m) => m.widget ?? m.id));
  const hdr = $("#modHeaderSlot");
  const side = $("#modSidebarSlot");
  const foot = $("#modFooterSlot");
  if (!hdr || !side || !foot || !S) return;

  const hdrParts = [];
  if (mods.has("token-meter")) {
    const gl = goal();
    if (gl && gl.budget_tokens > 0) {
      const pct = Math.min(100, Math.round((gl.used_tokens / gl.budget_tokens) * 100));
      const cls = pct >= 90 ? "err" : pct >= 70 ? "warn" : "";
      hdrParts.push(`<span class="mod-chip ${cls}" title="${fmt.format(gl.used_tokens)} / ${fmt.format(gl.budget_tokens)} token"><span class="mod-meter"><i style="width:${pct}%"></i></span>${pct}% tok</span>`);
    }
  }
  const needAttn = S.goals.filter((x) => x.question || ["waiting", "needs_review", "failed", "budget_exhausted"].includes(x.status));
  if (mods.has("attention-spotlight") && needAttn.length) {
    hdrParts.push(`<button class="mod-chip warn" data-goal="${needAttn[0].id}" title="Lompat ke goal yang butuh perhatian">${needAttn.length} butuh perhatian</button>`);
    side.innerHTML = `<div class="mod-attn"><div class="h"><span>PERLU PERHATIAN</span><span>${needAttn.length}</span></div>${needAttn.slice(0, 4).map((x) => `<button data-goal="${x.id}">${x.question ? "❓" : g(x.status)} ${esc(x.title)}</button>`).join("")}</div>`;
  } else {
    side.innerHTML = "";
  }
  hdr.innerHTML = hdrParts.join("");

  if (mods.has("command-strip")) {
    foot.innerHTML = `<span class="mod-cmdstrip"><button data-cmd-act="new" title="Sesi baru (n)">+ sesi</button><button data-cmd-act="hasil" title="Tab Hasil (h)">hasil</button><button data-cmd-act="proses" title="Tab Proses (p)">proses</button><button data-cmd-act="panel" title="Panel (\\)">panel</button><button data-cmd-act="gallery" title="Galeri (g)">galeri</button></span>`;
  } else {
    foot.innerHTML = "";
  }
}

function renderSessions() {
  const q = $("#sessionFilter").value.toLowerCase();
  const hasTimers = (lookPayload?.resolved?.enabledMods ?? []).some((m) => (m.widget ?? m.id) === "session-timers");
  const runningByGoal = new Map();
  if (hasTimers) {
    for (const r of S.runs) if (r.status === "running" && r.goal_id && !runningByGoal.has(r.goal_id)) runningByGoal.set(r.goal_id, Date.parse(r.started_at));
  }
  const modIds = new Set((lookPayload?.resolved?.enabledMods ?? []).map((m) => m.widget ?? m.id));
  const gardenDrew = garden.update({ S, sel, mods: modIds, label: LABEL, filter: q });
  if (!gardenDrew) $("#sessions").innerHTML =
    S.goals
      .filter((x) => !q || x.title.toLowerCase().includes(q))
      .map((x) => {
        const started = runningByGoal.get(x.id);
        const timerHtml = started ? `<span class="mod-timer" data-started="${started}">${elapsedFmt(Date.now() - started)}</span>` : "";
        return `<li><button data-goal="${x.id}" aria-current="${x.id === sel}" title="${esc(x.title)} · ${x.question ? "agen menunggu jawabanmu" : LABEL[x.status] ?? x.status}">${x.question ? `<span class="g ask" aria-hidden="true">?</span>` : g(x.status)}<span class="t">${esc(x.title)}</span>${timerHtml}</button></li>`;
      })
      .join("") || `<li class="muted small">belum ada sesi</li>`;
  const fus = S.followups.filter((f) => f.status === "pending").sort((a, b) => a.due_at - b.due_at);
  $("#fus").innerHTML =
    fus.slice(0, 8).map((f) => `<li title="${esc(f.note)}"><span class="when">${when(f.due_at)}</span><span class="muted">${esc(f.bead_id ?? "")} ${esc(f.note.slice(0, 40))}</span><button class="link" data-fu-now="${f.id}" title="jalankan sekarang">▶</button><button class="link" data-fu-cancel="${f.id}" title="batalkan">✗</button></li>`).join("") ||
    `<li class="muted">tidak ada</li>`;
}

function renderRail() {
  const gl = goal();
  if (!gl) return ($("#rail").innerHTML = "");
  const cs = cellsOf(gl);
  const fu = S.followups.filter((f) => f.status === "pending" && f.goal_id === gl.id).sort((a, b) => a.due_at - b.due_at)[0];
  $("#rail").innerHTML =
    cs.map((b, i) => `${i ? `<span class="e ${cs[i - 1].status === "closed" ? "done" : ""}"></span>` : ""}<span class="n ${b.status}" title="[${i + 1}] ${esc(b.title)} · ${LABEL[b.status]}"></span>`).join("") +
    (fu ? `<span class="t">${when(fu.due_at)}</span>` : "");
}

function stepHtml(s) {
  const k = { shell: "$", write: "✎", read: "›", tool: "·", user: "»", text: "" }[s.kind];
  if (s.kind === "text") return `<div class="say">${md(s.label)}</div>`;
  if (s.kind === "user") return `<div class="say user">instruksi Anda: ${esc(s.label)}</div>`;
  const right = s.meta ?? (s.ok === false ? "error" : s.ok ? "ok" : "…");
  const openBtn = s.kind === "write" && s.label ? `<button type="button" class="link" data-preview="${esc(s.label)}" title="Buka di editor">buka</button> ` : "";
  const body = s.detail ? `<details><summary>${esc(s.label)}</summary><pre>${esc(s.detail)}</pre></details>` : `<span>${esc(s.label)}</span>`;
  return `<div class="step ${s.kind} ${s.ok === false ? "bad" : ""}"><span class="k">${k}</span>${body}<span class="r">${openBtn}${esc(right)}</span></div>`;
}

function insertForm(after) {
  return `<form class="ins" data-after="${after}"><label class="sr" for="ins-${after}">langkah baru</label><input id="ins-${after}" name="title" placeholder="judul langkah baru, mis. cek juga siaran pers" required autofocus /><button type="submit" class="primary">tambah</button><button type="button" data-ins-cancel>batal</button></form>`;
}

/** pertanyaan terbuka agen (goals.question, JSON) */
function questionOf(gl) {
  if (!gl?.question) return null;
  try { const q = JSON.parse(gl.question); return q && typeof q.text === "string" ? q : null; } catch { return null; }
}

/** Satu kalimat: apa yang terjadi sekarang. */
function nowLine(gl, cs) {
  const running = S.runs.find((r) => r.goal_id === gl.id && r.status === "running");
  const idx = (id) => cs.findIndex((c) => c.id === id) + 1;
  const fu = S.followups.filter((f) => f.status === "pending" && f.goal_id === gl.id).sort((a, b) => a.due_at - b.due_at)[0];
  if (gl.status === "done") return { cls: "ok", text: "Selesai. Hasilnya ada di bawah." };
  const q = gl.status !== "cancelled" ? questionOf(gl) : null;
  if (q) return { cls: "ask", text: "❓ Agen butuh jawabanmu", q };
  if (gl.status === "cancelled") return { cls: "", text: "Dibatalkan. Goal ini tidak dilanjutkan; buat sesi baru kalau perlu.", err: gl.last_error };
  if (gl.status === "paused") return { cls: "", text: "Dijeda. Klik lanjutkan untuk meneruskan.", err: gl.last_error };
  if (["failed", "needs_review", "budget_exhausted"].includes(gl.status)) return { cls: "err", text: `${LABEL[gl.status]}: butuh keputusan Anda. Beri instruksi di bawah atau klik lanjutkan.`, err: gl.last_error };
  if (gl.status === "waiting" && gl.wake_at && !fu)
    return { cls: "warn", text: `Menunggu provider — dicoba lagi otomatis ${when(gl.wake_at)}.`, err: gl.last_error, retry: true };
  if (gl.status === "waiting")
    return fu
      ? { cls: "warn", text: `Menunggu — agen lanjut sendiri ${when(fu.due_at)}.`, why: fu.note, fu: fu.id }
      : { cls: "warn", text: "Menunggu — ada langkah yang blocked. Beri instruksi di bawah untuk melanjutkan." };
  if (running?.kind === "plan") return { cls: "run", text: "Agen sedang menyusun rencana langkah…" };
  if (running?.kind === "review") return { cls: "run", text: "Agen sedang memeriksa apakah goal sudah tercapai dan menulis hasil akhir…" };
  if (running?.bead_id) {
    const b = cs.find((c) => c.id === running.bead_id);
    return { cls: "run", text: `Agen sedang mengerjakan langkah ${idx(running.bead_id)}: ${b?.title ?? running.bead_id}` };
  }
  if (gl.owner && gl.lease_until > Date.now()) return { cls: "run", text: "Agen aktif — menyiapkan langkah berikutnya…" };
  return { cls: "warn", text: "Belum ada proses yang memegang goal ini. pralite serve melanjutkannya otomatis dalam beberapa detik — kalau tetap begini, pastikan pralite serve jalan." };
}

function hasilHtml(gl, cs) {
  const H = hasil.get(gl.id);
  if (!H) return `<p class="muted">memuat hasil…</p>`;
  let main;
  if (H.final)
    main = `<article class="res final"><div class="res-h"><span class="tag ok">hasil akhir</span><span class="muted">${esc(H.final.path)}</span><span class="right"><button data-preview="${esc(H.final.path)}">buka</button> <button data-download="${esc(H.final.path)}">unduh .md</button></span></div>${md(H.final.content)}</article>`;
  else if (H.draft) {
    const n = cs.findIndex((c) => c.id === H.draft.bead_id) + 1;
    main = `<article class="res draft"><div class="res-h"><span class="tag">draf sementara</span><span class="muted">laporan terakhir agen${n ? ` dari langkah ${n}` : ""} · ${tm(H.draft.at)}</span></div>${md(H.draft.text)}<p class="muted small">Hasil akhir ditulis ke <code>hasil/${esc(gl.id)}.md</code> setelah semua langkah selesai dan diperiksa.</p></article>`;
  } else main = `<div class="res empty-res"><p>Belum ada hasil.</p><p class="muted">Agen menulis laporan di sini setelah mengerjakan langkah pertama. Hasil akhir disimpan sebagai <code>hasil/${esc(gl.id)}.md</code> di folder kerja.</p></div>`;

  const done = cs.filter((b) => b.status === "closed").length;
  const list = cs
    .map((b, i) => `<li>${g(b.status)}<span class="n">${i + 1}.</span><span class="t">${esc(b.title)}${b.close_reason ? `<span class="o">${esc(b.close_reason.slice(0, 220))}</span>` : b.status === "blocked" ? `<span class="o warn">tertahan${b.notes ? ": " + esc(b.notes.split("\n").pop().replace(/^\[[^\]]+\]\s*/, "").slice(0, 180)) : ""}</span>` : ""}</span></li>`)
    .join("");
  const files = H.files.length
    ? `<h3 class="sub">File yang dibuat agen</h3><ul class="outfiles">${H.files.map((f) => `<li><button data-preview="${esc(f.path)}">${esc(f.path)}</button></li>`).join("")}</ul>`
    : "";
  return `${main}<h3 class="sub">Langkah (${done}/${cs.length} selesai)</h3><ol class="checklist">${list || `<li class="muted">agen sedang menyusun rencana…</li>`}</ol>${files}`;
}

function prosesHtml(gl, cs) {
  const runsOf = (id) => S.runs.filter((r) => r.bead_id === id);
  const running = new Set(S.runs.filter((r) => r.status === "running").map((r) => r.bead_id));
  const cells = cs
    .map((b, i) => {
      const rs = runsOf(b.id);
      const tok = rs.reduce((s, r) => s + r.tokens_in + r.tokens_out + (r.tokens_cache_read ?? 0) + (r.tokens_cache_write ?? 0), 0);
      const stepN = rs.reduce((s, r) => s + r.step, 0);
      const open = openCells.has(b.id);
      const waitFor = (b.dependencies ?? []).filter((d) => d.type === "blocks").map((d) => cs.findIndex((c) => c.id === d.depends_on_id) + 1).filter((n) => n > 0 && cs[n - 1].status !== "closed");
      const meta = b.status === "open" && waitFor.length ? `menunggu langkah ${waitFor.join(", ")}` : [LABEL[b.status], stepN ? `${stepN} aksi` : "", tok ? `${short(tok)} tok` : ""].filter(Boolean).join(" · ");
      let inner = "";
      if (open) {
        const st = steps.get(b.id);
        const list = st ? (showAll.has(b.id) ? st : st.slice(-12)) : null;
        inner = `<div class="cell-b">
          ${b.description ? `<div class="desc">${esc(b.description)}</div>` : ""}
          ${!st ? `<span class="muted">memuat…</span>` : !st.length ? `<span class="muted">belum ada aksi agen</span>` : ""}
          ${st && st.length > list.length ? `<button class="link more" data-all="${b.id}">▸ ${st.length - list.length} aksi sebelumnya</button>` : ""}
          ${list ? list.map(stepHtml).join("") : ""}
          <div class="cell-foot">
            <label for="st-${b.id}" class="muted">status</label>
            <select id="st-${b.id}" data-status="${b.id}">${["open", "in_progress", "blocked", "closed"].map((s) => `<option value="${s}" ${s === b.status ? "selected" : ""}>${LABEL[s]}</option>`).join("")}</select>
            <button data-insert="${b.id}">+ langkah setelah ini</button>
            ${rs[0] ? `<button class="link right" data-run="${rs[0].id}">transkrip lengkap</button>` : ""}
          </div>
        </div>`;
      }
      return `<section class="cell ${open ? "expanded" : ""} ${b.status} ${running.has(b.id) ? "running" : ""}" data-cell="${b.id}">
        <button class="cell-h" data-toggle="${b.id}" aria-expanded="${open}"><span class="ix">${i + 1}</span>${g(running.has(b.id) ? "running" : b.status)}<span class="t">${esc(b.title)}</span><span class="m">${esc(meta)}</span></button>
        ${inner}
      </section>${insertAt === b.id ? insertForm(b.id) : ""}`;
    })
    .join("");
  return `<p class="muted small hint">Rincian kerja agen per langkah: perintah yang dijalankan, file yang ditulis, dan catatannya. Klik langkah untuk membuka.</p>
    <div class="cells">${cells || `<p class="muted">agen sedang menyusun rencana…</p>`}</div>
    ${insertAt === "" ? insertForm("") : `<button class="dashed add" data-insert="">+ tambah langkah</button>`}`;
}

function renderNotebook() {
  const gl = goal();
  const body = $("#nbBody");
  $("#instr").classList.toggle("hidden", !gl || gl.status === "cancelled");
  if (!gl) {
    body.innerHTML = `<div class="empty"><h1>belum ada sesi</h1><p>Tulis tugas untuk agen. Agen memecahnya jadi beberapa langkah, mengerjakannya, lalu menaruh hasilnya di tab <b>Hasil</b>.</p><button class="primary" data-new>+ sesi baru</button></div>`;
    return;
  }
  const keepScroll = body.scrollTop;
  const focused = document.activeElement?.closest?.(".ins") ? document.activeElement.value : null;
  const cs = cellsOf(gl);
  const canPause = gl.status === "active" || gl.status === "waiting";
  const now = nowLine(gl, cs);
  const v = view.get(gl.id) ?? "hasil";
  const done = cs.filter((b) => b.status === "closed").length;

  const glProf = S?.profiles?.find((p) => p.name === (gl.profile ?? "coder"));
  const modelLabel = gl.model ?? (glProf?.models?.main ? `profile (${glProf.models.main})` : models.current ? `default (${models.current})` : "model default");

  body.innerHTML = `
    <div class="gh">
      <h1>${esc(gl.title)}</h1>
      <span class="actions">${canPause ? `<button data-act="pause">jeda</button>` : !["done", "cancelled"].includes(gl.status) ? `<button data-act="resume">lanjutkan</button>` : ""}${!["done", "cancelled"].includes(gl.status) ? `<button class="danger" data-act="cancel" title="hentikan agen, tutup langkah tersisa, keluarkan dari daftar perhatian">batalkan</button>` : ""}</span>
    </div>
    <p class="gmeta">${done}/${cs.length} langkah · ${short(gl.used_tokens)} dari ${short(gl.budget_tokens)} token${gl.used_cost_usd ? ` · $${gl.used_cost_usd.toFixed(3)}${gl.budget_usd != null ? ` / $${gl.budget_usd}` : ""}` : ""} · ${esc(gl.profile ?? "coder")}${gl.origin === "assistant" ? " (dari asisten)" : ""} · ${esc(modelLabel)}<span class="crit" title="${esc(gl.criteria)}"> · target: ${esc(gl.criteria.slice(0, 120))}</span></p>
    <div class="now ${now.cls}">
      <span class="dot" aria-hidden="true"></span>
      <div class="txt">${esc(now.text)}${now.q ? `<div class="qtext">${md(now.q.text)}</div>${now.q.options?.length ? `<div class="qopts">${now.q.options.map((o) => `<button class="primary" data-answer="${esc(o)}">${esc(o)}</button>`).join("")}</div>` : ""}<div class="why">${now.q.options?.length ? "Pilih salah satu, atau ketik" : "Ketik"} jawabanmu di kotak bawah — agen langsung lanjut. Bisa juga dijawab lewat Telegram/Discord.</div>` : ""}${now.why ? `<div class="why">${esc(now.why.slice(0, 240))}</div>` : ""}${now.err ? `<div class="why">${esc(now.err)}</div>` : ""}${now.cls === "run" ? `<div class="why live" data-live="${esc(gl.id)}">${esc(liveText(gl.id))}</div>` : ""}</div>
      ${now.fu ? `<button class="warn" data-fu-now="${now.fu}">lanjutkan sekarang</button>` : ""}${now.retry ? `<button class="warn" data-act="resume">coba sekarang</button>` : ""}
    </div>
    <div class="vtabs" role="tablist">
      <button role="tab" data-view="hasil" aria-selected="${v === "hasil"}">Hasil</button>
      <button role="tab" data-view="proses" aria-selected="${v === "proses"}">Proses <span class="muted">${cs.length} langkah</span></button>
    </div>
    <div class="view">${v === "hasil" ? hasilHtml(gl, cs) : prosesHtml(gl, cs)}</div>`;
  body.scrollTop = keepScroll;
  const asking = !!now.q;
  $("#instr").classList.toggle("asking", asking);
  $("#instr .lbl").textContent = asking ? "JAWAB PERTANYAAN AGEN" : "INSTRUKSI KE AGEN";
  if (asking) $("#instrText").placeholder = "ketik jawabanmu…";
  else if ($("#instrText").placeholder === "ketik jawabanmu…") $("#instrText").placeholder = "mis. fokus ke sumber resmi saja";
  const f = $(".ins input", body);
  if (f) { if (focused != null) f.value = focused; f.focus(); }
  if ($("#goalModel").dataset.goal !== gl.id || $("#goalModel").value !== (gl.model ?? "")) { $("#goalModel").dataset.goal = gl.id; $("#goalModel").value = gl.model ?? ""; }
}

function syncNewModelDefault() {
  const nm = $("#newModel");
  if (!nm) return;
  const profName = $("#newProfile")?.value || "coder";
  const prof = (models.profiles?.length ? models.profiles : S?.profiles)?.find((p) => p.name === profName);
  const label = prof?.models?.main ? `ikut profile ${prof.name} (${prof.models.main})` : "ikut default (atau model profile)";
  const cur = nm.value;
  nm.innerHTML = modelOptions(models, label, cur);
  nm.value = cur;
}
function renderModelSelects() {
  const gm = $("#globalModel");
  gm.innerHTML = modelOptions(models, "otomatis (failover)", models.current);
  gm.value = models.current ?? "";
  const ge = $("#globalEffort");
  if (ge) ge.value = models.effort ?? "";
  const gl = goal();
  const glProf = (models.profiles?.length ? models.profiles : S?.profiles)?.find((p) => p.name === (gl?.profile ?? "coder"));
  const fallback = glProf?.models?.main
    ? `ikut profile (${glProf.models.main})`
    : `ikut default${models.current ? ` (${models.current.split("/").pop()})` : ""}`;
  const lm = $("#goalModel");
  lm.innerHTML = modelOptions(models, fallback, gl?.model);
  lm.value = gl?.model ?? "";
  const np = $("#newProfile");
  const profList = models.profiles?.length ? models.profiles : S?.profiles;
  if (np && profList) {
    const cur = np.value || "coder";
    np.innerHTML = profList.filter((p) => p.mode === "worker").map((p) => `<option value="${esc(p.name)}" title="${esc(p.description)}">${esc(p.name)} — ${esc(p.description)}</option>`).join("");
    np.value = cur;
  }
  syncNewModelDefault();
}

// ---------- inspektur ----------
function setTab(t) {
  inspector.setTab(t);
  renderInspector();
}

function renderInspector() {
  const t = inspector.getTab();
  if (t === "memori") renderMemory();
  if (t === "runs") renderRuns();
}

const meter = (v, max) => `<div class="meter ${v / max > 0.8 ? "hi" : ""}"><i style="width:${max ? Math.min(100, (v / max) * 100) : 0}%"></i></div>`;
function renderMemory() {
  const m = S.memory;
  const L = { user: "USER (global)", profile: `PROFILE ${m.profile}`, project: "PROJECT (workspace)" };
  const keys = Object.keys(m.usage);
  const one = (k) => `<div class="membar"><div class="h"><span>${esc(L[k] ?? k)}</span><span class="muted">${fmt.format(m.usage[k].used)} / ${fmt.format(m.usage[k].cap)}</span></div>${meter(m.usage[k].used, m.usage[k].cap)}</div>`;
  $("#memBars").innerHTML = keys.map(one).join("");
  const list = (t, arr) => (arr.length ? `<ul class="entries">${arr.map((e) => `<li><span>${esc(e)}</span><button class="link" data-mem-rm="${t}" data-text="${esc(e)}" title="hapus" aria-label="hapus entri">✗</button></li>`).join("")}</ul>` : `<p class="muted small">(kosong)</p>`);
  $("#memEntries").innerHTML = keys.map((k) => `<div class="lbl">${esc(L[k] ?? k)}</div>${list(k, m.entries[k] ?? [])}`).join("");
  const c = m.context;
  const T = S.tokens;
  $("#ctxBars").innerHTML =
    [["system", "system + AGENTS.md"], ["memory", "memori"], ["brief", "brief goal"], ["history", "riwayat"]]
      .map(([k, l]) => `<div class="membar"><div class="h"><span>${l}</span><span class="muted">${Math.round(c.alloc[k] * 100)}% · ${fmt.format(c[k])}</span></div>${meter(c.alloc[k], 1)}</div>`)
      .join("") +
    `<p class="muted small">window ${fmt.format(c.total)} token · riwayat diringkas di ${fmt.format(Math.min(c.history * c.compactAt, c.compactTokens))} token · output tool lama dipangkas per ${fmt.format(c.stubBatchTokens)} token</p>` +
    `<div class="lbl">PEMAKAIAN 24 JAM</div>` +
    `<p class="small">cache hit ${Math.round(T.hitRate * 100)}% · $${(T.cost ?? 0).toFixed(4)} · ${T.runs} run</p>` +
    (T.byModel.length ? `<table class="small"><tbody>${T.byModel.map((x) => `<tr><td>${esc(x.provider + "/" + x.model)}</td><td class="r">${short(x.tin + x.tcr + x.tcw)} in</td><td class="r">${Math.round(x.hitRate * 100)}%</td><td class="r">$${Number(x.cost).toFixed(3)}</td></tr>`).join("")}</tbody></table>` : "") +
    (T.byTool.length ? `<p class="muted small">output tool terbesar: ${T.byTool.slice(0, 5).map((x) => `${esc(x.name)} ${short(x.tokens)}`).join(" · ")}</p>` : "");
}

function renderRuns() {
  const rs = S.runs.filter((r) => !sel || r.goal_id === sel);
  $("#runs").innerHTML =
    `<thead><tr><th>run</th><th>jenis</th><th>bead</th><th>model</th><th class="r">lgkh</th><th class="r">token</th><th class="r">cache</th><th class="r">$</th></tr></thead><tbody>` +
    rs.map((r) => {
      const inp = r.tokens_in + (r.tokens_cache_read ?? 0) + (r.tokens_cache_write ?? 0);
      const hit = inp ? Math.round(((r.tokens_cache_read ?? 0) / inp) * 100) : 0;
      return `<tr data-run="${r.id}" title="${esc(r.status)}${r.profile ? " · " + esc(r.profile) : ""}${r.error ? " · " + esc(r.error) : ""}"><td>${g(r.status === "done" ? "done" : r.status === "running" ? "running" : r.status === "failed" ? "failed" : "paused")} ${r.id.slice(4, 10)}</td><td>${r.kind}${r.profile && r.profile !== "coder" ? `<span class="muted">·${esc(r.profile)}</span>` : ""}</td><td>${r.bead_id ?? "—"}</td><td class="muted">${esc(r.model ?? "")}</td><td class="r">${r.step}</td><td class="r">${short(inp + r.tokens_out)}</td><td class="r">${hit}%</td><td class="r">${r.cost_usd ? r.cost_usd.toFixed(3) : "—"}</td></tr>`;
    }).join("") +
    `</tbody>`;
}

// ---------- yang baru (catatan rilis dari CHANGELOG.md) ----------
let newsChecked = false;
let newsLimit = 3;
/** sekali per muat halaman: versi berubah sejak terakhir dilihat → tampilkan catatan rilisnya */
function checkNews(version) {
  if (newsChecked || !version) return;
  newsChecked = true;
  const seen = localStorage.getItem("pralite.seenVersion");
  if (!seen) return localStorage.setItem("pralite.seenVersion", version); // pemakaian pertama: tidak perlu pop-up
  if (seen !== version) {
    $("#newsDot").hidden = false;
    openNews(seen).catch(() => {});
  }
}
async function openNews(since) {
  const r = await get(since ? `/api/whatsnew?since=${encodeURIComponent(since)}&limit=10` : `/api/whatsnew?limit=${newsLimit}`);
  localStorage.setItem("pralite.seenVersion", r.current);
  $("#newsDot").hidden = true;
  if (since && !r.releases.length) return;
  $("#newsTitle").textContent = since ? `Pralite diperbarui ke ${r.current}` : `Yang baru di Pralite ${r.current}`;
  $("#newsBody").innerHTML = r.releases.length
    ? r.releases.map((x) => `<article class="news"><h2>${esc(x.version)}${x.date ? ` <span class="muted small">${esc(x.date)}</span>` : ""}</h2>${md(x.body, { headingOffset: 2 })}</article>`).join("")
    : `<p class="muted">Belum ada catatan rilis.</p>`;
  const dlg = $("#newsDlg");
  if (!dlg.open) dlg.showModal();
}
$("#newsBtn")?.addEventListener("click", () => { newsLimit = 3; openNews().catch(toast); });
$("#newsClose")?.addEventListener("click", () => $("#newsDlg").close());
$("#newsMore")?.addEventListener("click", () => { newsLimit += 5; openNews().catch(toast); });

// ---------- aktivitas agen (baris "sekarang") ----------
function noteLive(e) {
  if (!e.goal_id) return;
  const d = e.data ?? {};
  let text;
  if (e.type === "tool.start") text = `menjalankan ${d.name}${d.args ? ` ${String(d.args).replace(/\s+/g, " ").slice(0, 90)}` : ""}`;
  else if (e.type === "tool.end") text = `${d.ok ? "✓" : "✗"} ${d.name} selesai — menunggu model`;
  else if (e.type === "llm.request") text = `menunggu jawaban model (langkah ${d.step ?? "?"})`;
  else if (e.type === "llm.response") text = d.tools?.length ? `model memutuskan: ${d.tools.join(", ")}` : "model menulis jawaban";
  else if (e.type === "run.stall_detected") text = "tidak ada progres terlalu lama — run dilanjutkan ulang";
  else return;
  live.set(e.goal_id, { text, at: Date.now() });
  paintLive();
}
function liveText(id) {
  const a = live.get(id);
  if (!a) return "";
  const s = Math.round((Date.now() - a.at) / 1000);
  return `↳ ${a.text}${s >= 3 ? ` · ${s < 90 ? `${s} dtk` : `${Math.round(s / 60)} mnt`}` : ""}`;
}
function paintLive() {
  for (const el of document.querySelectorAll("[data-live]")) el.textContent = liveText(el.dataset.live);
}

// ---------- log live ----------
function feed(e) {
  if (!$("#logAll").checked && e.goal_id && e.goal_id !== sel) return;
  const d = e.data ?? {};
  let text = "";
  if (e.type === "llm.response") text = `${d.provider}/${d.model} · langkah ${d.step}${d.tools?.length ? ` → ${d.tools.join(", ")}` : ""}${d.text ? `\n${d.text}` : ""}`;
  else if (e.type === "tool.start") text = `${d.name} ${d.args ?? ""}`;
  else if (e.type === "tool.end") text = `${d.ok ? "✓" : "✗"} ${d.name}: ${d.result ?? ""}`;
  else text = [d.status, d.title, d.text, d.note, d.error, d.model].filter(Boolean).join(" · ");
  const li = document.createElement("li");
  li.innerHTML = `<time>${tm(e.ts)}</time><div><span class="ty">${esc(e.type)}</span>${e.bead_id ? ` <span class="muted">${esc(e.bead_id)}</span>` : ""}${text ? `<div class="tx">${esc(text.slice(0, 500))}</div>` : ""}</div>`;
  const ol = $("#feed");
  ol.prepend(li);
  while (ol.children.length > 300) ol.lastChild.remove();
}

function connect() {
  const es = new EventSource("/api/events");
  es.onopen = () => $("#conn").classList.add("on");
  es.onerror = () => {
    $("#conn").classList.remove("on");
    fetch("/api/auth/pin").then((r) => { if (r.status === 401) location.replace("/login"); }).catch(() => {});
  };
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    feed(e);
    noteLive(e);
    usage.onEvent(e);
    pages.onEvent(e);
    if (e.type === "tool.end" && e.bead_id && openCells.has(e.bead_id)) loadSteps(e.bead_id);
    if ((e.type === "tool.end" && /write_file|edit_file|shell/.test(e.data?.name ?? "")) || e.type === "fs.changed") inspector.onWorkspaceMutated(e);
    if (e.type === "model.changed") loadModels();
    // hanya kejadian baru: saat tersambung, server memutar ulang event lama
    if (/^provider\.log(in|out)$/.test(e.type) && Date.now() - Date.parse(e.ts) < 30_000) { loadModels(); provLogin.onEvent(); }
    if (e.type === "look.changed") loadLook();
    if (e.type !== "tool.start" && e.type !== "llm.request") soon();
    if (/^(assistant\.outbox|assistant\.delegated|goal\.status|run\.done)$/.test(e.type)) refreshOfficeExtra(true);
    if (e.goal_id === sel && /^(tool\.end|llm\.response|goal\.status|run\.done|beads\.changed)$/.test(e.type)) loadHasil(800);
  };
}

// ---------- interaksi ----------
function selectGoal(id) {
  if (id === sel) return;
  sel = id;
  localStorage.setItem("pralite.sel", id);
  insertAt = null;
  const gl = goal();
  // buka otomatis sel yang sedang dikerjakan
  if (gl) for (const b of cellsOf(gl)) if (b.status === "in_progress" || b.status === "blocked") { openCells.add(b.id); loadSteps(b.id); }
  render();
  renderModelSelects();
  loadHasil();
  office?.update({ ...officeExtra, state: S, selectedGoalId: sel, currentPage: page });
}

function togglePanel(force) {
  const curHidden = document.body.classList.contains("noinsp") || document.documentElement.dataset.inspector === "hidden";
  const on = force ?? curHidden;
  panelUserOverride = on ? "1" : "0";
  localStorage.setItem("pralite.panel", panelUserOverride);
  document.body.classList.toggle("noinsp", !on);
  const preferred = dockUserOverride || lookPayload?.resolved?.structure?.inspector;
  document.documentElement.dataset.inspector = on ? (preferred && preferred !== "hidden" ? preferred : "right") : "hidden";
  $("#panelToggle")?.setAttribute("aria-pressed", String(on));
  inspector.syncLayout();
}

function initOuterResizer() {
  const res = $("#inspOuterResizer");
  const body = $(".app-body");
  if (!res || !body) return;
  const savedW = localStorage.getItem("pralite.insp.width");
  const savedH = localStorage.getItem("pralite.insp.height");
  if (savedW) body.style.setProperty("--insp-w", `${savedW}px`);
  if (savedH) body.style.setProperty("--insp-h", `${savedH}px`);

  res.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    res.classList.add("is-dragging");
    const isBottom = document.documentElement.dataset.inspector === "bottom" || window.innerWidth <= 980;
    const onMove = (me) => {
      if (isBottom) {
        const rect = body.getBoundingClientRect();
        const h = Math.round(Math.max(180, Math.min(rect.height * 0.82, rect.bottom - me.clientY)));
        body.style.setProperty("--insp-h", `${h}px`);
        localStorage.setItem("pralite.insp.height", String(h));
      } else {
        const w = Math.round(Math.max(300, Math.min(window.innerWidth * 0.82, window.innerWidth - me.clientX)));
        body.style.setProperty("--insp-w", `${w}px`);
        localStorage.setItem("pralite.insp.width", String(w));
      }
    };
    const onUp = () => {
      res.classList.remove("is-dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
  res.addEventListener("dblclick", () => {
    body.style.removeProperty("--insp-w");
    body.style.removeProperty("--insp-h");
    localStorage.removeItem("pralite.insp.width");
    localStorage.removeItem("pralite.insp.height");
  });
}

document.addEventListener("click", async (ev) => {
  const t = ev.target.closest("button, tr[data-run]");
  if (!t) return;
  const d = t.dataset;
  try {
    if (d.goal) return page === "goal" ? selectGoal(d.goal) : go(`goal/${d.goal}`);
    if (d.toggle) {
      if (openCells.has(d.toggle)) openCells.delete(d.toggle);
      else { openCells.add(d.toggle); loadSteps(d.toggle); }
      return renderNotebook();
    }
    if (d.all) { showAll.add(d.all); return renderNotebook(); }
    if (d.insert !== undefined) { insertAt = d.insert; return renderNotebook(); }
    if (t.hasAttribute("data-ins-cancel")) { insertAt = null; return renderNotebook(); }
    if (d.act === "cancel") {
      const reason = prompt("Batalkan goal ini? Agen dihentikan, langkah tersisa ditutup, dan goal tidak bisa dilanjutkan.\n\nAlasan (opsional):", "");
      if (reason === null) return;
      await api(`/api/goals/${sel}/cancel`, { reason });
      return soon(0);
    }
    if (d.act) { await api(`/api/goals/${sel}/${d.act}`); return soon(0); }
    if (d.answer != null && sel) { t.disabled = true; await api(`/api/goals/${sel}/instruct`, { text: d.answer }); return soon(0); }
    if (d.fuNow) { t.disabled = true; await api(`/api/followups/${d.fuNow}/fire`); return soon(0); }
    if (d.fuCancel) { await api(`/api/followups/${d.fuCancel}/cancel`); return soon(0); }
    if (d.memRm) { await api("/api/memory", { op: "remove", target: d.memRm, old: d.text }); return soon(0); }
    if (d.view) { view.set(sel, d.view); if (d.view === "hasil") loadHasil(); return renderNotebook(); }
    if (d.preview) {
      if (page === "goal" || page === "chat") {
        togglePanel(true);
        return inspector.openFile(d.preview, { pin: true, focusEditor: true });
      }
      return preview(d.preview);
    }
    if (d.download) return download(d.download);
    if (t.id === "prevClose") return $("#prevDlg").close();
    if (t.id === "prevDownload") return download($("#prevDlg").dataset.path);
    if (t.id === "galleryBtn") return gallery.toggle();
    if (t.id === "officeToggle") return toggleOffice();
    if (t.id === "panelToggle") return togglePanel();
    if (t.id === "modelRefresh") return loadModels(true);
    if (d.login !== undefined) return provLogin.open(d.login);
    if (d.cmdAct) {
      if (d.cmdAct === "new") return openNew();
      if (d.cmdAct === "hasil" && sel) { if (page !== "goal") go("goal"); view.set(sel, "hasil"); loadHasil(); return renderNotebook(); }
      if (d.cmdAct === "proses" && sel) { if (page !== "goal") go("goal"); view.set(sel, "proses"); return renderNotebook(); }
      if (d.cmdAct === "panel") { if (page !== "goal" && page !== "chat") go("goal"); return togglePanel(); }
      if (d.cmdAct === "gallery") return gallery.toggle();
    }
    if (t.id === "mobileBtn") return mobilePair.open();
    if (t.id === "pinBtn") return openPinDlg();
    if (t.id === "logoutBtn") { await api("/api/logout", {}); location.replace("/login"); return; }
    if (d.run) return openRun(d.run);
    if (t.hasAttribute("data-new") || t.id === "newSession") return openNew();
  } catch (e) { toast(e); }
});

// opsi "→ login …" di semua dropdown model: kembalikan pilihan semula lalu buka dialog login (capture = sebelum handler halaman)
document.addEventListener("focusin", (ev) => { if (ev.target.tagName === "SELECT") ev.target.dataset.prev = ev.target.value; });
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (t.tagName !== "SELECT") return;
  if (!t.value.startsWith(LOGIN_OPT)) { t.dataset.prev = t.value; return; }
  ev.stopImmediatePropagation();
  const provider = t.value.slice(LOGIN_OPT.length);
  t.value = t.dataset.prev ?? "";
  provLogin.open(provider);
}, true);

document.addEventListener("change", async (ev) => {
  const t = ev.target;
  try {
    if (t.dataset.status) { await api(`/api/beads/${t.dataset.status}`, { status: t.value, note: `status diubah ke ${t.value} dari dashboard` }, "PATCH"); soon(0); }
    if (t.id === "globalModel") return await modelCtl.setGlobal(t.value || null);
    if (t.id === "globalEffort") {
      try {
        await api("/api/effort", { effort: t.value || null });
        await loadModels();
        showLookToast(`Effort default → ${t.value || "ikut provider"}`);
      } catch (e) {
        renderModelSelects();
        throw e;
      }
      return;
    }
    if (t.id === "goalModel" && sel) {
      try {
        await api(`/api/goals/${sel}/model`, { model: t.value || null });
        soon(0);
        showLookToast(`Model goal → ${t.value || "ikut default"}`);
      } catch (e) {
        renderModelSelects();
        throw e;
      }
      return;
    }
    if (t.id === "newProfile") return syncNewModelDefault();
    if (t.id === "logAll") $("#feed").innerHTML = "";
  } catch (e) { toast(e); }
});

document.addEventListener("submit", async (ev) => {
  const f = ev.target;
  if (f.classList.contains("ins")) {
    ev.preventDefault();
    try {
      await api(`/api/goals/${sel}/steps`, { title: f.elements.namedItem("title").value, after: f.dataset.after || undefined });
      insertAt = null;
      soon(0);
    } catch (e) { toast(e); }
  }
});

$("#instr").onsubmit = async (ev) => {
  ev.preventDefault();
  const inp = $("#instrText");
  if (!inp.value.trim() || !sel) return;
  try {
    const r = await api(`/api/goals/${sel}/instruct`, { text: inp.value });
    inp.value = "";
    inp.placeholder = r.mode === "answer" ? "jawaban terkirim — agen lanjut" : r.mode === "inject" ? "terkirim ke agen yang sedang jalan" : `jadi langkah baru ${r.bead}, goal dilanjutkan`;
    soon(0);
  } catch (e) { toast(e); inp.placeholder = `gagal: ${e.message}`; }
};

$("#memForm").onsubmit = async (ev) => {
  ev.preventDefault();
  try { await api("/api/memory", { target: $("#memTarget").value, text: $("#memText").value }); $("#memText").value = ""; soon(0); } catch (e) { toast(e); }
};

$("#sessionFilter").oninput = renderSessions;

function openNew() {
  renderModelSelects();
  $("#newDlg").showModal();
  $("#goalForm").elements.namedItem("title").focus();
}
$("#newCancel").onclick = () => $("#newDlg").close();
$("#goalForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const f = Object.fromEntries(new FormData(ev.target));
  try {
    const gl = await api("/api/goals", f);
    ev.target.reset();
    $("#newDlg").close();
    sel = "";
    await refresh();
    selectGoal(gl.id);
  } catch (e) { toast(e); }
};

let runOpen = null;
async function openRun(id) {
  runOpen = id;
  const msgs = await get(`/api/runs/${id}/messages`);
  $("#runTitle").textContent = `run ${id}`;
  $("#runBody").innerHTML = msgs
    .map((m) => {
      const b = m.body;
      const txt = b.role === "assistant" ? `${b.content ?? ""}${b.toolCalls?.length ? `\n→ ${b.toolCalls.map((c) => `${c.name}(${c.args})`).join("\n→ ")}` : ""}` : b.content;
      return `<div class="msg ${b.role} ${m.compacted ? "compacted" : ""}"><span class="who">${b.role}${b.name ? " · " + esc(b.name) : ""}${m.summary_of ? ` · ringkasan #${m.summary_of}` : ""}</span>\n${esc(String(txt).slice(0, 6000))}</div>`;
    })
    .join("");
  $("#runDlg").showModal();
}
$("#runClose").onclick = () => $("#runDlg").close();
$("#runStop").onclick = async () => { if (runOpen) await api(`/api/runs/${runOpen}/stop`); $("#runDlg").close(); };

// keyboard: j/k sesi, / instruksi, 1-4 tab, n sesi baru, g galeri, ctrl+k cari, ctrl+shift+l layout
document.addEventListener("keydown", async (ev) => {
  if (ev.ctrlKey && ev.altKey && ev.shiftKey && ev.key === "Escape") {
    ev.preventDefault();
    try {
      const res = await api("/api/look", { op: "reset" });
      gallery.setLook(res);
      showLookToast("Escape hatch: tampilan dikembalikan ke default");
    } catch {}
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === "l") {
    ev.preventDefault();
    try { await gallery.cycleLayout(); } catch {}
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === "i") {
    ev.preventDefault();
    toggleOffice();
    return;
  }
  const ae = document.activeElement;
  const typing = /INPUT|TEXTAREA|SELECT/.test(ae?.tagName ?? "") || Boolean(ae?.isContentEditable) || Boolean(ae?.closest?.(".cm-editor")) || document.querySelector("dialog[open]");
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k" && !ae?.closest?.(".cm-editor")) { ev.preventDefault(); $("#sessionFilter").focus(); return; }
  if (ev.key === "Escape" && !ae?.closest?.(".cm-editor") && ae?.blur) ae.blur();
  if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const PAGE_KEY = { b: "beranda", c: "chat", a: "asisten", o: "goal", u: "pemakaian", s: "sistem" };
  if (PAGE_KEY[ev.key]) { ev.preventDefault(); go(PAGE_KEY[ev.key]); return; }
  if (ev.key === "g") { ev.preventDefault(); gallery.toggle(); return; }
  if (pages.key(page, ev)) return;
  if (page === "goal" || page === "chat") {
    if (ev.key === "\\") { togglePanel(); return; }
    if ("123456".includes(ev.key)) {
      togglePanel(true);
      setTab(["files", "changes", "commits", "memori", "runs", "log"][Number(ev.key) - 1]);
      return;
    }
  }
  if (page !== "goal") return; // tombol di bawah khusus halaman goal
  const ids = S?.goals.map((x) => x.id) ?? [];
  const i = ids.indexOf(sel);
  if (ev.key === "j" && ids.length) selectGoal(ids[Math.min(ids.length - 1, i + 1)]);
  else if (ev.key === "k" && ids.length) selectGoal(ids[Math.max(0, i - 1)]);
  else if (ev.key === "/") { ev.preventDefault(); $("#instrText").focus(); }
  else if (ev.key === "n") { ev.preventDefault(); openNew(); }
  else if (ev.key === "h") { if (sel) { view.set(sel, "hasil"); loadHasil(); renderNotebook(); } }
  else if (ev.key === "p") { if (sel) { view.set(sel, "proses"); renderNotebook(); } }
  else return;
});

osLightMq.addEventListener("change", () => { if (lookPayload) applyResolvedLook(lookPayload); });
setInterval(() => {
  for (const el of document.querySelectorAll(".mod-timer[data-started]")) {
    el.textContent = elapsedFmt(Date.now() - Number(el.dataset.started));
  }
  paintLive();
}, 1000);

function toast(e) {
  const msg = e?.message ?? String(e);
  feed({ ts: new Date().toISOString(), type: "ui.error", data: { error: msg } });
  showLookToast(`⚠ ${msg}`, true);
}

const clock = () => ($("#slClock").textContent = new Date().toLocaleString("id-ID", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }));
clock();
setInterval(clock, 15_000);

await loadLook();
async function syncAuthUi() {
  try {
    const p = await get("/api/auth/pin");
    $("#pinBtn").textContent = p.enabled ? "pin ✓" : "pin";
    $("#pinBtn").classList.toggle("on", !!p.enabled);
    $("#logoutBtn").classList.toggle("hidden", !(p.enabled || p.tokenEnabled));
    return p;
  } catch { return null; }
}

async function openPinDlg() {
  const p = await syncAuthUi();
  if (!p) return;
  $("#pinForm").reset();
  $("#pinErr").classList.add("hidden");
  $("#pinErr").textContent = "";
  const editable = p.editable;
  $("#pinNew").disabled = !editable;
  $("#pinConfirm").disabled = !editable;
  $("#pinSave").disabled = !editable;
  $("#pinClear").classList.toggle("hidden", !(p.enabled && editable));
  $("#pinInfo").textContent = !editable
    ? `PIN aktif lewat ${p.source} (ubah dari config/env PRALITE_PIN).`
    : p.enabled
      ? "PIN aktif. Isi form di bawah untuk mengganti PIN (sesi di perangkat lain otomatis keluar)."
      : "PIN belum diatur. Pasang PIN 6–12 digit supaya login dari Tailscale lebih praktis.";
  $("#pinDlg").showModal();
  if (editable) $("#pinNew").focus();
}
$("#pinCancel").onclick = () => $("#pinDlg").close();
$("#pinClear").onclick = async () => {
  try {
    await api("/api/auth/pin", { op: "clear" });
    $("#pinDlg").close();
    await syncAuthUi();
  } catch (e) {
    $("#pinErr").textContent = e.message;
    $("#pinErr").classList.remove("hidden");
  }
};
$("#pinForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const a = $("#pinNew").value.trim(), b = $("#pinConfirm").value.trim();
  const errEl = $("#pinErr");
  if (!/^\d{6,12}$/.test(a)) { errEl.textContent = "PIN harus 6–12 digit angka (0–9)."; errEl.classList.remove("hidden"); return; }
  if (a !== b) { errEl.textContent = "Konfirmasi PIN tidak sama."; errEl.classList.remove("hidden"); return; }
  try {
    await api("/api/auth/pin", { pin: a });
    $("#pinDlg").close();
    await syncAuthUi();
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.remove("hidden");
  }
};

await refresh();
{
  const gl = goal();
  if (gl) for (const b of cellsOf(gl)) if (b.status === "in_progress" || b.status === "blocked") { openCells.add(b.id); loadSteps(b.id); }
}
initOuterResizer();
inspector.init();
renderInspector();
if (panelUserOverride !== null) togglePanel(panelUserOverride === "1");
loadHasil();
loadModels();
syncAuthUi();
connect();
window.addEventListener("hashchange", route);
route();
setInterval(() => soon(), 15_000);
setInterval(() => refreshOfficeExtra(false), 10_000);
