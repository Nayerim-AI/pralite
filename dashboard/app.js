// Pralite ADE — notebook. Vanilla JS: /api/state + SSE /api/events.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = new Intl.NumberFormat("id-ID");
const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(".", ",") + " jt" : n >= 1e3 ? Math.round(n / 1e3) + "rb" : String(n));
const tm = (d) => new Date(d).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const when = (ms) => {
  const d = new Date(ms), now = new Date();
  const hm = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(d.toDateString()) - new Date(now.toDateString())) / 864e5);
  return days === 0 ? `hari ini ${hm}` : days === 1 ? `besok ${hm}` : `${d.toLocaleDateString("id-ID", { day: "numeric", month: "short" })} ${hm}`;
};
const api = (path, body, method = "POST") =>
  fetch(path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.status);
    return j;
  });
const get = (path) => fetch(path).then((r) => r.json());

const GLYPH = { running: "▶", open: "○", in_progress: "▶", blocked: "■", closed: "✓", active: "▶", waiting: "■", paused: "‖", done: "✓", failed: "✗", budget_exhausted: "✗", needs_review: "!" };
const LABEL = {
  active: "berjalan", waiting: "menunggu", paused: "dijeda", done: "selesai", failed: "gagal", budget_exhausted: "budget habis", needs_review: "perlu review",
  open: "antre", in_progress: "dikerjakan", blocked: "blocked", closed: "selesai",
};
const g = (s) => `<span class="g ${s}" aria-hidden="true">${GLYPH[s] ?? "·"}</span>`;

let S = null;
let models = { current: null, providers: [] };
let sel = localStorage.getItem("pralite.sel") || "";
let tab = localStorage.getItem("pralite.tab") || "file";
const openCells = new Set();
const steps = new Map(); // beadId -> Step[]
const showAll = new Set(); // beadId -> tampilkan semua langkah
let insertAt = null; // beadId setelah mana form sisip muncul ("" = akhir)
let selFile = null;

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
    if (errs.length) toast(new Error(`daftar model: ${errs.join(" · ")}`));
  } catch (e) {
    btn.title = `gagal: ${e.message}`;
    btn.classList.add("bad");
    toast(new Error(`daftar model: ${e.message}`));
  } finally {
    btn.disabled = false;
  }
  renderModelSelects();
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
  $("#slTok").textContent = `${short(S.tokens.tin + S.tokens.tout)} token 24 jam`;
  $("#slProc").textContent = `${(S.process.rss / 1e6).toFixed(0)} MB · ${S.owner.split(":")[0]}`;
}

function renderSessions() {
  const q = $("#sessionFilter").value.toLowerCase();
  $("#sessions").innerHTML =
    S.goals
      .filter((x) => !q || x.title.toLowerCase().includes(q))
      .map((x) => `<li><button data-goal="${x.id}" aria-current="${x.id === sel}" title="${esc(x.title)} · ${LABEL[x.status] ?? x.status}">${g(x.status)}<span class="t">${esc(x.title)}</span></button></li>`)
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
  if (s.kind === "text") return `<div class="say">${esc(s.label)}</div>`;
  if (s.kind === "user") return `<div class="say user">instruksi: ${esc(s.label)}</div>`;
  const right = s.meta ?? (s.ok === false ? "error" : s.ok ? "ok" : "…");
  const body = s.detail ? `<details><summary>${esc(s.label)}</summary><pre>${esc(s.detail)}</pre></details>` : `<span>${esc(s.label)}</span>`;
  return `<div class="step ${s.kind} ${s.ok === false ? "bad" : ""}"><span class="k">${k}</span>${body}<span class="r">${esc(right)}</span></div>`;
}

function insertForm(after) {
  return `<form class="ins" data-after="${after}"><label class="sr" for="ins-${after}">langkah baru</label><input id="ins-${after}" name="title" placeholder="judul langkah baru, mis. cek juga siaran pers" required autofocus /><button type="submit" class="primary">sisipkan</button><button type="button" data-ins-cancel>batal</button></form>`;
}

function renderNotebook() {
  const gl = goal();
  const body = $("#nbBody");
  $("#instr").classList.toggle("hidden", !gl);
  if (!gl) {
    body.innerHTML = `<div class="empty"><h1>belum ada sesi</h1><p>Sesi = satu goal. Agen memecahnya jadi langkah-langkah (bead) dan mengerjakannya satu per satu.</p><button class="primary" data-new>+ sesi baru</button></div>`;
    return;
  }
  const keepScroll = body.scrollTop;
  const focused = document.activeElement?.closest?.(".ins") ? document.activeElement.value : null;
  const cs = cellsOf(gl);
  const runsOf = (id) => S.runs.filter((r) => r.bead_id === id);
  const running = new Set(S.runs.filter((r) => r.status === "running").map((r) => r.bead_id));
  const fu = S.followups.filter((f) => f.status === "pending" && f.goal_id === gl.id).sort((a, b) => a.due_at - b.due_at)[0];
  const canPause = gl.status === "active" || gl.status === "waiting";

  let notice = "";
  if (gl.status === "waiting")
    notice = fu
      ? `<div class="notice"><span class="w">lanjut otomatis ${when(fu.due_at)}</span><span class="why">${esc(fu.note.slice(0, 240))}</span><button class="warn" data-fu-now="${fu.id}">jalankan sekarang</button></div>`
      : `<div class="notice"><span class="w">tidak ada langkah yang bisa dikerjakan</span><span class="why">ada langkah yang blocked — buka sel-nya lalu set ke "antre", atau beri instruksi di bawah.</span></div>`;
  if (gl.last_error) notice += `<div class="notice err"><span class="w">${LABEL[gl.status] ?? gl.status}</span><span class="why">${esc(gl.last_error)}</span></div>`;
  if (gl.result && gl.status === "done") notice += `<div class="notice ok"><span class="w">hasil</span><span class="why">${esc(gl.result)}</span></div>`;

  const cells = cs
    .map((b, i) => {
      const rs = runsOf(b.id);
      const tok = rs.reduce((s, r) => s + r.tokens_in + r.tokens_out, 0);
      const stepN = rs.reduce((s, r) => s + r.step, 0);
      const open = openCells.has(b.id);
      const waitFor = (b.dependencies ?? []).filter((d) => d.type === "blocks").map((d) => cs.findIndex((c) => c.id === d.depends_on_id) + 1).filter((n) => n > 0 && cs[n - 1].status !== "closed");
      const meta = b.status === "open" && waitFor.length ? `menunggu [${waitFor.join("],[")}]` : [LABEL[b.status], stepN ? `${stepN} langkah` : "", tok ? `${short(tok)} tok` : ""].filter(Boolean).join(" · ");
      let inner = "";
      if (open) {
        const st = steps.get(b.id);
        const list = st ? (showAll.has(b.id) ? st : st.slice(-12)) : null;
        inner = `<div class="cell-b">
          ${b.description ? `<div class="desc">${esc(b.description)}</div>` : ""}
          ${!st ? `<span class="muted">memuat…</span>` : !st.length ? `<span class="muted">belum ada langkah agen</span>` : ""}
          ${st && st.length > list.length ? `<button class="link more" data-all="${b.id}">▸ ${st.length - list.length} langkah sebelumnya</button>` : ""}
          ${list ? list.map(stepHtml).join("") : ""}
          ${b.notes ? `<details><summary class="muted">catatan bead</summary><div class="desc">${esc(b.notes)}</div></details>` : ""}
          ${b.close_reason ? `<div class="say">${esc(b.close_reason)}</div>` : ""}
          <div class="cell-foot">
            <label for="st-${b.id}" class="muted">status</label>
            <select id="st-${b.id}" data-status="${b.id}">${["open", "in_progress", "blocked", "closed"].map((s) => `<option value="${s}" ${s === b.status ? "selected" : ""}>${LABEL[s]}</option>`).join("")}</select>
            <button data-insert="${b.id}">+ sisipkan setelah ini</button>
            ${rs[0] ? `<button class="link right" data-run="${rs[0].id}">transkrip ${rs[0].id}</button>` : ""}
          </div>
        </div>`;
      }
      return `<section class="cell ${open ? "expanded" : ""} ${b.status} ${running.has(b.id) ? "running" : ""}" data-cell="${b.id}">
        <button class="cell-h" data-toggle="${b.id}" aria-expanded="${open}"><span class="ix">[${i + 1}]</span>${g(running.has(b.id) ? "running" : b.status)}<span class="t">${esc(b.title)}</span><span class="m">${esc(meta)}</span></button>
        ${inner}
      </section>${insertAt === b.id ? insertForm(b.id) : ""}`;
    })
    .join("");

  body.innerHTML = `
    <div class="gh">
      <h1>${esc(gl.title)}</h1>
      <span class="gstat">${g(gl.status)} ${LABEL[gl.status] ?? gl.status}</span>
      <span class="actions">${canPause ? `<button data-act="pause">jeda</button>` : gl.status !== "done" ? `<button data-act="resume">lanjutkan</button>` : ""}</span>
    </div>
    <p class="gmeta">kriteria: ${esc(gl.criteria)}${gl.check_cmd ? ` · cek: <code>${esc(gl.check_cmd)}</code>` : ""} · ${fmt.format(gl.used_tokens)} / ${fmt.format(gl.budget_tokens)} token${gl.model ? ` · model ${esc(gl.model)}` : ""}</p>
    ${notice}
    <div class="cells">${cells || `<p class="muted">agen sedang menyusun rencana…</p>`}</div>
    ${insertAt === "" ? insertForm("") : `<button class="dashed add" data-insert="">+ sisipkan langkah</button>`}`;
  body.scrollTop = keepScroll;
  const f = $(".ins input", body);
  if (f) { if (focused != null) f.value = focused; f.focus(); }
  if ($("#goalModel").dataset.goal !== gl.id || $("#goalModel").value !== (gl.model ?? "")) { $("#goalModel").dataset.goal = gl.id; $("#goalModel").value = gl.model ?? ""; }
}

function modelOptions(firstLabel, current) {
  let h = `<option value="">${firstLabel}</option>`;
  for (const p of models.providers) {
    if (!p.available) {
      h += `<optgroup label="${esc(p.provider)} · belum login"><option disabled>pralite login ${esc(p.provider)}</option></optgroup>`;
      continue;
    }
    h += `<optgroup label="${esc(p.provider)}${p.error ? " · daftar gagal dimuat" : ""}">${p.models.map((m) => `<option value="${esc(p.provider + "/" + m)}">${esc(m)}</option>`).join("")}${p.error ? `<option disabled>⚠ ${esc(p.error.slice(0, 80))}</option>` : ""}</optgroup>`;
  }
  if (current && !models.providers.some((p) => p.models.some((m) => `${p.provider}/${m}` === current))) h += `<option value="${esc(current)}">${esc(current)}</option>`;
  return h;
}
function renderModelSelects() {
  const gm = $("#globalModel");
  gm.innerHTML = modelOptions("otomatis (failover)", models.current);
  gm.value = models.current ?? "";
  const gl = goal();
  const lm = $("#goalModel");
  lm.innerHTML = modelOptions(`ikut default${models.current ? ` (${models.current.split("/").pop()})` : ""}`, gl?.model);
  lm.value = gl?.model ?? "";
  $("#newModel").innerHTML = modelOptions("ikut default");
}

// ---------- inspektur ----------
function setTab(t) {
  tab = t;
  localStorage.setItem("pralite.tab", t);
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === t));
  for (const p of document.querySelectorAll(".pane")) p.classList.toggle("hidden", p.dataset.pane !== t);
  renderInspector();
  if (t === "file") loadFiles();
}

function renderInspector() {
  if (tab === "memori") renderMemory();
  if (tab === "runs") renderRuns();
}

let filesT;
async function loadFiles() {
  clearTimeout(filesT);
  filesT = setTimeout(async () => {
    const r = await get("/api/files").catch(() => ({ files: [] }));
    $("#files").innerHTML =
      r.files.map((f) => `<li><button data-file="${esc(f.path)}" aria-current="${f.path === selFile}"><span class="s ${esc(f.status.replace("??", "N"))}">${esc(f.status === "??" ? "N" : f.status)}</span><span class="p">${esc(f.path)}</span></button></li>`).join("") ||
      `<li class="muted">belum ada file yang berubah${r.git === false ? " (workspace bukan repo git)" : ""}</li>`;
    if (selFile) showDiff(selFile);
  }, 150);
}
async function showDiff(path) {
  selFile = path;
  const r = await get(`/api/files/diff?path=${encodeURIComponent(path)}`);
  const pre = $("#diff");
  pre.classList.remove("hidden");
  pre.innerHTML = esc(r.diff ?? r.error ?? "")
    .split("\n")
    .map((l) => (l.startsWith("@@") ? `<span class="h">${l}</span>` : l.startsWith("+") ? `<span class="a">${l}</span>` : l.startsWith("-") ? `<span class="d">${l}</span>` : l))
    .join("\n");
  for (const b of document.querySelectorAll("#files button")) b.setAttribute("aria-current", String(b.dataset.file === path));
}

const meter = (v, max) => `<div class="meter ${v / max > 0.8 ? "hi" : ""}"><i style="width:${max ? Math.min(100, (v / max) * 100) : 0}%"></i></div>`;
function renderMemory() {
  const m = S.memory;
  const one = (k, label) => `<div class="membar"><div class="h"><span>${label}</span><span class="muted">${fmt.format(m[k].used)} / ${fmt.format(m[k].cap)}</span></div>${meter(m[k].used, m[k].cap)}</div>`;
  $("#memBars").innerHTML = one("memory", "MEMORY.md") + one("user", "USER.md");
  const list = (t, arr) => (arr.length ? `<ul class="entries">${arr.map((e) => `<li><span>${esc(e)}</span><button class="link" data-mem-rm="${t}" data-text="${esc(e)}" title="hapus" aria-label="hapus entri">✗</button></li>`).join("")}</ul>` : `<p class="muted small">(kosong)</p>`);
  $("#memEntries").innerHTML = `<div class="lbl">MEMORY</div>${list("memory", m.entries.memory)}<div class="lbl">USER</div>${list("user", m.entries.user)}`;
  const c = m.context;
  $("#ctxBars").innerHTML =
    [["system", "system + AGENTS.md"], ["memory", "memori"], ["brief", "brief goal"], ["history", "riwayat"]]
      .map(([k, l]) => `<div class="membar"><div class="h"><span>${l}</span><span class="muted">${Math.round(c.alloc[k] * 100)}% · ${fmt.format(c[k])}</span></div>${meter(c.alloc[k], 1)}</div>`)
      .join("") + `<p class="muted small">window ${fmt.format(c.total)} token · riwayat diringkas di ${Math.round(c.compactAt * 100)}%</p>`;
}

function renderRuns() {
  const rs = S.runs.filter((r) => !sel || r.goal_id === sel);
  $("#runs").innerHTML =
    `<thead><tr><th>run</th><th>jenis</th><th>bead</th><th>model</th><th class="r">lgkh</th><th class="r">token</th></tr></thead><tbody>` +
    rs.map((r) => `<tr data-run="${r.id}" title="${esc(r.status)}${r.error ? " · " + esc(r.error) : ""}"><td>${g(r.status === "done" ? "done" : r.status === "running" ? "running" : r.status === "failed" ? "failed" : "paused")} ${r.id.slice(4, 10)}</td><td>${r.kind}</td><td>${r.bead_id ?? "—"}</td><td class="muted">${esc(r.model ?? "")}</td><td class="r">${r.step}</td><td class="r">${short(r.tokens_in + r.tokens_out)}</td></tr>`).join("") +
    `</tbody>`;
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
  es.onerror = () => $("#conn").classList.remove("on");
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    feed(e);
    if (e.type === "tool.end" && e.bead_id && openCells.has(e.bead_id)) loadSteps(e.bead_id);
    if (e.type === "tool.end" && tab === "file" && /write_file|shell/.test(e.data?.name ?? "")) loadFiles();
    if (e.type === "model.changed") loadModels();
    if (e.type !== "tool.start") soon();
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
}

document.addEventListener("click", async (ev) => {
  const t = ev.target.closest("button, tr[data-run]");
  if (!t) return;
  const d = t.dataset;
  try {
    if (d.goal) return selectGoal(d.goal);
    if (d.toggle) {
      if (openCells.has(d.toggle)) openCells.delete(d.toggle);
      else { openCells.add(d.toggle); loadSteps(d.toggle); }
      return renderNotebook();
    }
    if (d.all) { showAll.add(d.all); return renderNotebook(); }
    if (d.insert !== undefined) { insertAt = d.insert; return renderNotebook(); }
    if (t.hasAttribute("data-ins-cancel")) { insertAt = null; return renderNotebook(); }
    if (d.act) { await api(`/api/goals/${sel}/${d.act}`); return soon(0); }
    if (d.fuNow) { t.disabled = true; await api(`/api/followups/${d.fuNow}/fire`); return soon(0); }
    if (d.fuCancel) { await api(`/api/followups/${d.fuCancel}/cancel`); return soon(0); }
    if (d.file) return showDiff(d.file);
    if (d.memRm) { await api("/api/memory", { op: "remove", target: d.memRm, old: d.text }); return soon(0); }
    if (d.tab) return setTab(d.tab);
    if (t.id === "modelRefresh") return loadModels(true);
    if (d.run) return openRun(d.run);
    if (t.hasAttribute("data-new") || t.id === "newSession") return openNew();
  } catch (e) { toast(e); }
});

document.addEventListener("change", async (ev) => {
  const t = ev.target;
  try {
    if (t.dataset.status) { await api(`/api/beads/${t.dataset.status}`, { status: t.value, note: `status diubah ke ${t.value} dari dashboard` }, "PATCH"); soon(0); }
    if (t.id === "globalModel") { await api("/api/model", { model: t.value || null }); await loadModels(); soon(0); }
    if (t.id === "goalModel" && sel) { await api(`/api/goals/${sel}/model`, { model: t.value || null }); soon(0); }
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
    inp.placeholder = r.mode === "inject" ? "terkirim ke agen yang sedang jalan" : `jadi langkah baru ${r.bead}, goal dilanjutkan`;
    soon(0);
  } catch (e) { toast(e); }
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

// keyboard: j/k sesi, / instruksi, 1-4 tab, n sesi baru, ctrl+k cari
document.addEventListener("keydown", (ev) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? "") || document.querySelector("dialog[open]");
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") { ev.preventDefault(); $("#sessionFilter").focus(); return; }
  if (ev.key === "Escape" && document.activeElement?.blur) document.activeElement.blur();
  if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const ids = S?.goals.map((x) => x.id) ?? [];
  const i = ids.indexOf(sel);
  if (ev.key === "j" && ids.length) selectGoal(ids[Math.min(ids.length - 1, i + 1)]);
  else if (ev.key === "k" && ids.length) selectGoal(ids[Math.max(0, i - 1)]);
  else if (ev.key === "/") { ev.preventDefault(); $("#instrText").focus(); }
  else if (ev.key === "n") { ev.preventDefault(); openNew(); }
  else if ("1234".includes(ev.key)) setTab(["file", "memori", "runs", "log"][Number(ev.key) - 1]);
  else return;
});

function toast(e) {
  feed({ ts: new Date().toISOString(), type: "ui.error", data: { error: e.message ?? String(e) } });
  $("#instrText").placeholder = `error: ${e.message ?? e}`;
}

const clock = () => ($("#slClock").textContent = new Date().toLocaleString("id-ID", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }));
clock();
setInterval(clock, 15_000);

await refresh();
{
  const gl = goal();
  if (gl) for (const b of cellsOf(gl)) if (b.status === "in_progress" || b.status === "blocked") { openCells.add(b.id); loadSteps(b.id); }
}
setTab(tab);
loadModels();
connect();
setInterval(() => soon(), 15_000);
