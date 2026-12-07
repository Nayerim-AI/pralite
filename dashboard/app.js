// Pralite dashboard — vanilla JS, data dari /api/state + live SSE /api/events
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = new Intl.NumberFormat("id-ID");
const bytes = (n) => (n > 1e9 ? (n / 1e9).toFixed(2) + " GB" : (n / 1e6).toFixed(1) + " MB");
const tm = (d) => new Date(d).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); return s < 60 ? `${s} dtk lalu` : s < 3600 ? `${Math.round(s / 60)} mnt lalu` : `${Math.round(s / 3600)} jam lalu`; };
const api = (path, body, method = "POST") =>
  fetch(path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.status);
    return j;
  });

// status → (kelas warna, label). Warna selalu didampingi label.
const ST = {
  active: ["info pulse", "aktif"], waiting: ["warning", "menunggu follow-up"], paused: ["idle", "dijeda"], done: ["good", "selesai"],
  failed: ["critical", "gagal"], budget_exhausted: ["serious", "budget habis"], needs_review: ["serious", "perlu review"],
  running: ["info pulse", "berjalan"], stalled: ["serious", "macet"], interrupted: ["warning", "terputus"], aborted: ["idle", "dihentikan"],
  open: ["idle", "open"], in_progress: ["info", "in progress"], blocked: ["serious", "blocked"], closed: ["good", "closed"],
  pending: ["warning", "pending"], fired: ["good", "terkirim"], cancelled: ["idle", "batal"],
};
const st = (s) => { const [c, l] = ST[s] ?? ["idle", s]; return `<span class="st ${c}">${esc(l)}</span>`; };
const bar = (v, max, warn = false) => `<div class="bar ${warn ? "warn" : ""}"><i style="width:${max ? Math.min(100, (v / max) * 100) : 0}%"></i></div>`;

let S = null;
let goalFilter = "";

const clock = () => ($("#slClock").textContent = new Date().toLocaleString("id-ID", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }));
clock();
setInterval(clock, 1000);

async function refresh() {
  S = await fetch("/api/state").then((r) => r.json());
  render();
}
let pend;
const soon = () => { clearTimeout(pend); pend = setTimeout(refresh, 250); };

function render() {
  $("#ws").textContent = S.workspace;
  $("#proc").textContent = `RSS ${bytes(S.process.rss)} · heap ${bytes(S.process.heapUsed)} · uptime ${Math.floor(S.uptimeSec / 60)}m`;
  $("#providers").innerHTML = S.providers
    .map((p) => `<span class="chip ${p.active ? "active" : ""}" title="${p.cooldownUntil > Date.now() ? "cooldown (limit)" : ""}">${st(p.available ? (p.cooldownUntil > Date.now() ? "stalled" : "done") : "aborted").replace(/>[^<]*<\/span>/, "></span>")}${esc(p.name)} <span class="muted">${esc(p.model)}</span>${p.active ? " · aktif" : ""}${p.available ? "" : " · belum login"}</span>`)
    .join("");

  const beads = S.beads;
  const by = (s) => beads.filter((b) => b.status === s && b.issue_type !== "epic").length;
  const kpis = [
    [S.goals.filter((g) => g.status === "active" || g.status === "waiting").length, "Goal aktif"],
    [by("in_progress"), "Bead dikerjakan"],
    [by("blocked"), "Bead blocked"],
    [S.runs.filter((r) => r.status === "running").length, "Run berjalan"],
    [fmt.format(S.tokens.tin + S.tokens.tout), "Token 24 jam"],
    [S.followups.filter((f) => f.status === "pending").length, "Follow-up pending"],
  ];
  $("#kpis").innerHTML = kpis.map(([v, l]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join("");

  const act = S.providers.find((p) => p.active);
  const running = S.runs.filter((r) => r.status === "running").length;
  $("#slInfo").textContent = ` ${act ? `${act.name}/${act.model}` : "tanpa provider"} │ ${running} run │ ${S.goals.length} goal │ ${S.owner}`;

  renderGoals();
  renderBoard();
  renderRuns();
  renderFollowups();
  renderMemory();
}

/** Kenapa goal menunggu + kapan lanjut (sebelumnya tidak terlihat di dashboard) */
function waitInfo(g) {
  const fu = S.followups.filter((f) => f.status === "pending" && f.goal_id === g.id).sort((a, b) => a.due_at - b.due_at)[0];
  if (!fu) return `<div class="wait">⏳ Tidak ada bead yang bisa dikerjakan. Cek kanban: pindahkan kartu Blocked ke Open untuk melanjutkan.</div>`;
  return `<div class="wait">⏳ Lanjut otomatis <b>${new Date(fu.due_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}</b>: ${esc(fu.note.slice(0, 220))}${fu.note.length > 220 ? "…" : ""} <button class="ghost mini" data-fu-now="${fu.id}">Jalankan sekarang</button></div>`;
}

function renderGoals() {
  const opts = `<option value="">Semua goal</option>` + S.goals.map((g) => `<option value="${g.epic_id}" ${g.epic_id === goalFilter ? "selected" : ""}>${esc(g.title)}</option>`).join("");
  $("#goalFilter").innerHTML = opts;
  $("#fuGoal").innerHTML = `<option value="">tanpa goal</option>` + S.goals.map((g) => `<option value="${g.id}">${esc(g.title.slice(0, 40))}</option>`).join("");
  $("#goals").innerHTML =
    S.goals
      .map((g) => {
        const p = g.progress;
        const canPause = g.status === "active" || g.status === "waiting";
        return `<div class="goal">
        <div class="goal-h"><div><div class="goal-t">${esc(g.title)}</div><div class="muted small">${g.id} · epic ${g.epic_id}${g.check_cmd ? ` · cek: <code>${esc(g.check_cmd)}</code>` : ""}</div></div>
          <div class="actions">${st(g.status)} ${canPause ? `<button class="ghost mini" data-act="pause" data-id="${g.id}">Jeda</button>` : g.status !== "done" ? `<button class="ghost mini" data-act="resume" data-id="${g.id}">Lanjutkan</button>` : ""}</div></div>
        <div class="meta">
          <span class="muted">Progres</span>${bar(p.closed, p.total)}<span class="num">${p.closed}/${p.total} bead${p.blocked ? ` · ${p.blocked} blocked` : ""}</span>
          <span class="muted">Budget</span>${bar(g.used_tokens, g.budget_tokens, g.used_tokens / g.budget_tokens > 0.8)}<span class="num">${fmt.format(g.used_tokens)} / ${fmt.format(g.budget_tokens)}</span>
        </div>
        ${g.status === "waiting" ? waitInfo(g) : ""}
        ${g.last_error ? `<div class="err">⚠ ${esc(g.last_error)}</div>` : ""}
        ${g.result ? `<div class="res">✓ ${esc(g.result)}</div>` : ""}
      </div>`;
      })
      .join("") || `<p class="muted">Belum ada goal. Klik “+ Goal baru”.</p>`;
}

function renderBoard() {
  const epicOf = (b) => b.dependencies?.find((d) => d.type === "parent-child")?.depends_on_id;
  const list = S.beads.filter((b) => b.issue_type !== "epic" && (!goalFilter || epicOf(b) === goalFilter));
  const runningBeads = new Set(S.runs.filter((r) => r.status === "running").map((r) => r.bead_id));
  const cols = [["open", "Open"], ["in_progress", "In progress"], ["blocked", "Blocked"], ["closed", "Closed"]];
  $("#board").innerHTML = cols
    .map(([s, label]) => {
      const items = list.filter((b) => b.status === s).sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
      return `<div class="col" data-status="${s}"><div class="col-h">${st(s).replace(/>[^<]*<\/span>/, "></span>")} ${label}<span class="num">${items.length}</span></div>
      ${items
        .map((b) => {
          const blockers = (b.dependencies ?? []).filter((d) => d.type === "blocks").map((d) => d.depends_on_id);
          return `<div class="card" draggable="true" data-id="${b.id}">
          <div class="id">${b.id}</div><div class="t">${esc(b.title)}</div>
          <div class="m"><span>P${b.priority}</span><span>${b.issue_type}</span>${runningBeads.has(b.id) ? st("running") : ""}${blockers.length ? `<span>⛓ ${blockers.join(", ")}</span>` : ""}</div>
          ${b.description || b.notes || b.close_reason ? `<details><summary>detail</summary>${esc(b.description ?? "")}${b.notes ? `\n\nCatatan:\n${esc(b.notes)}` : ""}${b.close_reason ? `\n\nHasil: ${esc(b.close_reason)}` : ""}</details>` : ""}
        </div>`;
        })
        .join("")}</div>`;
    })
    .join("");
}

function renderRuns() {
  $("#runs").innerHTML =
    `<thead><tr><th>Run</th><th>Jenis</th><th>Status</th><th>Bead</th><th>Model</th><th class="r">Langkah</th><th class="r">Token</th><th>Progres terakhir</th></tr></thead><tbody>` +
    S.runs
      .map((r) => `<tr data-run="${r.id}" title="${esc(r.error ?? "")}"><td><code>${r.id}</code>${r.attempt > 1 ? ` <span class="muted">×${r.attempt}</span>` : ""}</td><td>${r.kind}</td><td>${st(r.status)}</td><td>${r.bead_id ?? "—"}</td><td class="muted">${esc(r.provider ?? "")}${r.model ? "/" + esc(r.model) : ""}</td><td class="r">${r.step}</td><td class="r">${fmt.format(r.tokens_in + r.tokens_out)}</td><td class="muted">${r.progress_at ? ago(r.progress_at) : ""}</td></tr>`)
      .join("") +
    `</tbody>`;
}

function renderFollowups() {
  $("#followups").innerHTML =
    S.followups
      .slice(0, 20)
      .map((f) => `<li><div><div>${esc(f.note)}</div><div class="muted small">${f.id} · ${new Date(f.due_at).toLocaleString("id-ID")}${f.bead_id ? ` · bead ${f.bead_id}` : ""} · oleh ${f.created_by}</div></div><div class="row">${st(f.status)}${f.status === "pending" ? `<button class="ghost mini" data-fu-now="${f.id}">Sekarang</button><button class="ghost mini" data-fu="${f.id}">Batal</button>` : ""}</div></li>`)
      .join("") || `<li class="muted">Belum ada follow-up.</li>`;
}

function renderMemory() {
  const m = S.memory;
  const one = (k, label) => `<div class="membar"><div class="lbl"><span>${label} <span class="muted">(${m[k].entries} entri)</span></span><span class="num">${fmt.format(m[k].used)} / ${fmt.format(m[k].cap)} karakter</span></div>${bar(m[k].used, m[k].cap, m[k].used / m[k].cap > 0.8)}</div>`;
  $("#memBars").innerHTML = one("memory", "MEMORY.md — catatan agen") + one("user", "USER.md — profil user");
  const list = (arr) => (arr.length ? `<ol class="entries">${arr.map((e) => `<li>${esc(e)}</li>`).join("")}</ol>` : `<p class="muted small">(kosong)</p>`);
  $("#memEntries").innerHTML = `<h3>MEMORY</h3>${list(m.entries.memory)}<h3>USER</h3>${list(m.entries.user)}`;
  const c = m.context;
  const parts = [["system", "System + AGENTS.md"], ["memory", "Memori agen"], ["brief", "Brief goal & bead"], ["history", "History percakapan"]];
  $("#ctxBars").innerHTML = parts
    .map(([k, l]) => `<div class="membar"><div class="lbl"><span>${l}</span><span class="num">${Math.round(c.alloc[k] * 100)}% · ${fmt.format(c[k])} token</span></div>${bar(c.alloc[k], 1)}</div>`)
    .join("");
  $("#ctxNote").textContent = `Context window ${fmt.format(c.total)} token. History diringkas otomatis saat melewati ${Math.round(c.compactAt * 100)}% jatahnya; pesan asli tetap tersimpan (lineage).`;
}

// ---------- live feed ----------
const FEED_MAX = 200;
function feed(e) {
  if (!$("#feedTools").checked && e.type.startsWith("tool.")) return;
  const d = e.data ?? {};
  let text = "";
  if (e.type === "llm.response") text = `${d.provider}/${d.model} · langkah ${d.step}${d.tools?.length ? ` → ${d.tools.join(", ")}` : ""}${d.text ? `\n${d.text}` : ""}`;
  else if (e.type === "tool.start") text = `${d.name} ${d.args ?? ""}`;
  else if (e.type === "tool.end") text = `${d.ok ? "✓" : "✗"} ${d.name}: ${d.result ?? ""}`;
  else text = [d.status, d.title, d.note, d.error, d.kind].filter(Boolean).join(" · ");
  const li = document.createElement("li");
  li.innerHTML = `<time>${tm(e.ts)}</time><div><span class="ty">${esc(e.type)}</span>${e.bead_id ? ` <code>${esc(e.bead_id)}</code>` : ""}${text ? `<div class="tx">${esc(text.slice(0, 500))}</div>` : ""}</div>`;
  const ol = $("#feed");
  ol.prepend(li);
  while (ol.children.length > FEED_MAX) ol.lastChild.remove();
}

function connect() {
  const es = new EventSource("/api/events");
  es.onopen = () => $("#conn").classList.add("on");
  es.onerror = () => $("#conn").classList.remove("on");
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    feed(e);
    if (!e.type.startsWith("tool.start")) soon();
  };
}

// ---------- interaksi ----------
$("#toggleGoalForm").onclick = () => $("#goalForm").classList.toggle("hidden");
$("#goalForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const f = Object.fromEntries(new FormData(ev.target));
  try {
    await api("/api/goals", f);
    ev.target.reset();
    ev.target.classList.add("hidden");
  } catch (e) { alertBox(e); }
};
$("#goals").onclick = async (ev) => {
  const b = ev.target.closest("button[data-act]");
  if (b) { try { await api(`/api/goals/${b.dataset.id}/${b.dataset.act}`); } catch (e) { alertBox(e); } }
};
$("#goalFilter").onchange = (ev) => { goalFilter = ev.target.value; renderBoard(); };

$("#board").addEventListener("dragstart", (ev) => { const c = ev.target.closest(".card"); if (c) ev.dataTransfer.setData("text/plain", c.dataset.id); });
$("#board").addEventListener("dragover", (ev) => { const col = ev.target.closest(".col"); if (col) { ev.preventDefault(); col.classList.add("over"); } });
$("#board").addEventListener("dragleave", (ev) => ev.target.closest(".col")?.classList.remove("over"));
$("#board").addEventListener("drop", async (ev) => {
  const col = ev.target.closest(".col");
  if (!col) return;
  ev.preventDefault();
  col.classList.remove("over");
  const id = ev.dataTransfer.getData("text/plain");
  try { await api(`/api/beads/${id}`, { status: col.dataset.status, note: `dipindah ke ${col.dataset.status} dari dashboard` }, "PATCH"); } catch (e) { alertBox(e); }
});

$("#fuForm").onsubmit = async (ev) => {
  ev.preventDefault();
  try { await api("/api/followups", Object.fromEntries(new FormData(ev.target))); ev.target.note.value = ""; } catch (e) { alertBox(e); }
};
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button[data-fu-now]");
  if (!b) return;
  b.disabled = true;
  try { await api(`/api/followups/${b.dataset.fuNow}/fire`); } catch (e) { alertBox(e); }
  soon();
});
$("#followups").onclick = async (ev) => { const b = ev.target.closest("button[data-fu]"); if (b) await api(`/api/followups/${b.dataset.fu}/cancel`); soon(); };
$("#memForm").onsubmit = async (ev) => {
  ev.preventDefault();
  try { await api("/api/memory", Object.fromEntries(new FormData(ev.target))); ev.target.text.value = ""; soon(); } catch (e) { alertBox(e); }
};

let openRun = null;
$("#runs").onclick = async (ev) => {
  const tr = ev.target.closest("tr[data-run]");
  if (!tr) return;
  openRun = tr.dataset.run;
  const msgs = await fetch(`/api/runs/${openRun}/messages`).then((r) => r.json());
  $("#runTitle").textContent = `Run ${openRun}`;
  $("#runBody").innerHTML = msgs
    .map((m) => {
      const b = m.body;
      const txt = b.role === "assistant" ? `${b.content ?? ""}${b.toolCalls?.length ? `\n→ ${b.toolCalls.map((c) => `${c.name}(${c.args})`).join("\n→ ")}` : ""}` : b.content;
      return `<div class="msg ${b.role} ${m.compacted ? "compacted" : ""}"><span class="who">${b.role}${b.name ? " · " + esc(b.name) : ""}${m.summary_of ? ` · ringkasan #${m.summary_of}` : ""}${m.compacted ? " · dikompaksi" : ""}</span>\n${esc(String(txt).slice(0, 6000))}</div>`;
    })
    .join("");
  $("#runDlg").showModal();
};
$("#runClose").onclick = () => $("#runDlg").close();
$("#runStop").onclick = async () => { if (openRun) await api(`/api/runs/${openRun}/stop`); $("#runDlg").close(); };

function alertBox(e) {
  feed({ ts: new Date().toISOString(), type: "ui.error", data: { error: e.message ?? String(e) } });
}

refresh();
connect();
setInterval(soon, 10_000);
