// Pralite — halaman Asisten: reminder, todo, catatan (tabel items DB asisten), delegasi ke proyek,
// memori asisten (USER + PROFILE asisten), dan akses (channel → profile, batas delegasi). Semua bisa diubah dari sini.
import { $, ago, api, CH_ICON, CH_LABEL, esc, get, md, modelOptions, stamp, toLocalInput, usd, when } from "./util.js";

const TABS = [["reminder", "reminder"], ["todo", "todo"], ["catatan", "catatan"], ["delegasi", "delegasi"], ["memori", "memori"], ["akses", "akses"]];
const GOAL_ST = { active: "berjalan", waiting: "menunggu", paused: "dijeda", done: "selesai", failed: "gagal", budget_exhausted: "budget habis", needs_review: "perlu review", cancelled: "dibatalkan" };
const DLG_ST = { pending_confirm: "menunggu konfirmasi", created: "jalan", rejected: "dibatalkan", finished: "selesai" };
export function createAsistenPage(root, { toast, openGoal, modelCtl }) {
  const A = { tab: localStorage.getItem("pralite.asst.tab") || "reminder", data: null, dels: null, mem: null, profile: null, noteQ: "", showDone: false };
  let timer = null;
  const dlg = document.getElementById("itemDlg");
  const form = document.getElementById("itemForm");

  async function load() {
    try {
      const [data, conn] = await Promise.all([get("/api/assistant/items"), get("/api/channels")]);
      A.data = data;
      A.profile = conn.assistant?.profile ?? A.profile ?? "asisten";
      A.alive = conn.assistant?.alive;
      if (A.tab === "delegasi") A.dels = await get("/api/assistant/delegations");
      if (A.tab === "akses") A.routing = await get("/api/assistant/routing");
      if (A.tab === "memori") A.mem = await get(`/api/memory?profile=${encodeURIComponent(A.profile)}&project=0`);
    } catch (e) { toast(e); }
    render();
  }

  const act = (body) => api("/api/assistant/items", body).then(load).catch((e) => toast(e));

  function tabs() {
    const d = A.data ?? {};
    const n = { reminder: d.reminders?.length, todo: d.todos?.length, catatan: d.notes?.length };
    return `<div class="pg-h"><h1>asisten</h1><span class="muted small">profile ${esc(A.profile ?? "—")} · ${A.alive ? `<span class="ok-t">proses jalan</span>` : `<span class="warn-t">proses tidak terdeteksi</span> (reminder tidak terkirim)`}</span>
      <span class="right row asst-model-ctl"><label class="muted small" for="asstModelSel">model</label><select id="asstModelSel" title="model yang dipakai asisten (chat &amp; Telegram)"></select></span></div>
      <div class="vtabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" data-atab="${k}" aria-selected="${A.tab === k}">${l}${n[k] ? ` <span class="muted">${n[k]}</span>` : ""}</button>`).join("")}</div>`;
  }

  function renderModel() {
    const selEl = $("#asstModelSel", root);
    if (!selEl || !modelCtl) return;
    const m = modelCtl.get();
    const cur = m?.assistant?.model ?? "";
    selEl.innerHTML = modelOptions(m, "otomatis (failover)", cur);
    selEl.value = cur;
  }

  function itemActions(it) {
    const b = [];
    if (it.kind === "reminder" && (it.status === "pending" || it.status === "sending")) {
      b.push(`<button data-iop="snooze" data-min="10" data-id="${it.id}" title="tunda 10 menit">+10m</button>`, `<button data-iop="snooze" data-min="60" data-id="${it.id}" title="tunda 1 jam">+1j</button>`);
      if (!it.repeat) b.push(`<button data-iop="done" data-id="${it.id}" title="tandai selesai">✓</button>`);
    }
    if (it.kind === "todo" && it.status === "pending") b.push(`<button data-iop="done" data-id="${it.id}" title="selesai">✓ selesai</button>`);
    if (it.status === "done" || it.status === "cancelled" || it.status === "sent") { if (it.kind !== "note") b.push(`<button data-iop="reopen" data-id="${it.id}" title="buka lagi">↺</button>`); }
    b.push(`<button data-edit="${it.id}" title="ubah">ubah</button>`);
    if (it.status !== "cancelled") b.push(`<button class="link" data-iop="cancel" data-id="${it.id}" title="${it.kind === "note" ? "hapus" : "batalkan"}">✗</button>`);
    return `<span class="it-a">${b.join("")}</span>`;
  }

  function reminderTab() {
    const d = A.data;
    const soon = Date.now() + 864e5;
    const rows = (list) => list.map((it) => `<li class="it ${it.due_at < Date.now() ? "late" : it.due_at < soon ? "soon" : ""}">
        <span class="it-when">${esc(when(it.due_at))}</span>
        <span class="it-t"><b>${esc(it.title)}</b>${it.repeat ? ` <span class="tag" title="${esc(it.repeat)}">🔁 ${esc(it.repeat_label || it.repeat)}</span>` : ""}${it.alerts ? ` <span class="tag" title="${esc(it.alerts)}${it.next_alert ? ` · alert berikutnya ${esc(when(it.next_alert))}` : ""}">⚠️ ${esc(it.alerts_label || it.alerts)}</span>` : ""}${it.attempts ? ` <span class="tag warn">gagal kirim ${it.attempts}×</span>` : ""}${it.body ? `<span class="it-b">${esc(it.body)}</span>` : ""}${it.upcoming?.length > 1 ? `<span class="it-b muted small">berikutnya: ${it.upcoming.slice(1).map((e) => `${esc(when(e.at))}${e.kind === "alert" ? " ⚠️" : ""}`).join(" · ")}</span>` : ""}</span>
        ${itemActions(it)}
      </li>`).join("");
    return `<form class="add-form" data-add="reminder">
        <input name="title" placeholder="ingetin apa? mis. bayar listrik" required />
        <input name="due" type="datetime-local" required value="${toLocalInput(Date.now() + 3600_000).slice(0, 14)}00" />
        <input name="repeat" list="repeatOpts" placeholder="ulang (opsional, RRULE)" />
        <input name="alerts" list="alertOpts" placeholder="alert sebelum (opsional)" />
        <button class="primary" type="submit">+ reminder</button>
      </form>
      <div class="lbl">AKAN DATANG (${d.reminders.length})</div>
      <ul class="items">${rows(d.reminders) || `<li class="muted small">tidak ada reminder aktif</li>`}</ul>
      <div class="lbl">RIWAYAT</div>
      <ul class="items done">${d.sent.map((it) => `<li class="it"><span class="it-when muted">${esc(stamp(it.sent_at ?? it.updated_at))}</span><span class="it-t">${esc(it.title)} <span class="muted small">${it.status === "sent" ? "terkirim" : it.status === "done" ? "selesai" : "dibatalkan"}</span></span>${itemActions(it)}</li>`).join("") || `<li class="muted small">kosong</li>`}</ul>
      <p class="muted small">Waktu memakai zona waktu browser ini. Reminder dikirim proses asisten ke Telegram (tanpa LLM).</p>`;
  }

  function todoTab() {
    const d = A.data;
    return `<form class="add-form" data-add="todo">
        <input name="title" placeholder="hal yang mau dikerjakan kapan-kapan" required />
        <button class="primary" type="submit">+ todo</button>
      </form>
      <ul class="items">${d.todos.map((it) => `<li class="it"><span class="it-t"><b>${esc(it.title)}</b>${it.progress ? ` <span class="tag">${esc(it.progress)}</span>` : ""}${it.body ? `<span class="it-b">${esc(it.body)}</span>` : ""}<span class="it-b muted">dibuat ${esc(stamp(it.created_at))}</span></span>${itemActions(it)}</li>`).join("") || `<li class="muted small">todo kosong 🎉</li>`}</ul>
      <button class="link" data-showdone>${A.showDone ? "▾" : "▸"} selesai / dibatalkan (${d.todosDone.length})</button>
      ${A.showDone ? `<ul class="items done">${d.todosDone.map((it) => `<li class="it"><span class="it-t">${esc(it.title)} <span class="muted small">${it.status === "done" ? "selesai" : "dibatalkan"} ${esc(stamp(it.updated_at))}</span></span>${itemActions(it)}</li>`).join("")}</ul>` : ""}`;
  }

  function noteTab() {
    const q = A.noteQ.toLowerCase();
    const list = A.data.notes.filter((n) => !q || `${n.title} ${n.body ?? ""} ${n.tags ?? ""}`.toLowerCase().includes(q));
    return `<form class="add-form note" data-add="note">
        <input name="title" placeholder="judul catatan" required />
        <textarea name="body" rows="2" placeholder="isi (opsional)"></textarea>
        <button class="primary" type="submit">+ catatan</button>
      </form>
      <input class="note-q" id="noteQ" type="search" placeholder="saring catatan…" value="${esc(A.noteQ)}" />
      <div class="notes">${list.map((n) => `<article class="note-card"><div class="note-h"><b>${esc(n.title)}</b>${itemActions(n)}</div>${n.body ? md(n.body) : ""}<div class="muted small">${n.tags ? `#${esc(n.tags)} · ` : ""}${esc(stamp(n.created_at))}</div></article>`).join("") || `<p class="muted small">tidak ada catatan</p>`}</div>`;
  }

  function delegasiTab() {
    const list = A.dels ?? [];
    if (!list.length) return `<p class="muted">Belum ada delegasi. Minta asisten di Telegram, mis. “tolong benerin bug login di proyek X”.</p>`;
    return `<div class="u-scroll"><table class="u-table"><thead><tr><th>dibuat</th><th>proyek</th><th>tugas</th><th>profile</th><th>status</th><th>goal</th><th class="r">biaya</th></tr></thead><tbody>${list
      .map((d) => {
        const g = d.goal;
        const st = g ? GOAL_ST[g.status] ?? g.status : DLG_ST[d.status] ?? d.status;
        const cls = g?.status === "done" ? "ok" : g?.status === "failed" || d.status === "rejected" ? "err" : "warn";
        return `<tr><td class="muted">${esc(stamp(d.created_at))}</td><td>${esc(d.workspace)}</td><td class="u-what" title="${esc(d.criteria ?? "")}">${esc(d.title)}${g?.last_error ? `<div class="err-t small">${esc(g.last_error.slice(0, 160))}</div>` : ""}</td><td>${esc(d.profile)}</td><td><span class="tag ${cls}">${esc(st)}</span></td><td>${g ? (d.local ? `<button class="link" data-goal-open="${esc(g.id)}">${esc(g.id)} →</button>` : `<span class="muted" title="${esc(d.path)}">${esc(g.id)}</span>`) : "—"}</td><td class="r">${g?.used_cost_usd ? usd(g.used_cost_usd) : "—"}</td></tr>`;
      })
      .join("")}</tbody></table></div>
      <p class="muted small">Goal di workspace dashboard ini bisa dibuka langsung; workspace lain dilihat dari dashboard workspace itu.</p>`;
  }

  function memoriTab() {
    const m = A.mem;
    if (!m) return `<p class="muted">memuat…</p>`;
    const L = { user: "USER — tentang kamu & preferensi (dipakai semua profile)", profile: `PROFILE ${m.profile} — pelajaran asisten` };
    return Object.keys(m.entries).map((k) => {
      const u = m.usage[k];
      return `<div class="lbl">${esc(L[k] ?? k)} <span class="muted">${u ? `${u.used}/${u.cap} karakter` : ""}</span></div>
        <ul class="entries">${m.entries[k].map((e) => `<li><span>${esc(e)}</span><button class="link" data-amem-rm="${k}" data-text="${esc(e)}" aria-label="hapus entri">✗</button></li>`).join("") || `<li class="muted small">(kosong)</li>`}</ul>
        <form class="add-form" data-amem="${k}"><input name="text" placeholder="tambah entri, mis. pref: ingatkan meeting=15 menit sebelum" required /><button type="submit">simpan</button></form>`;
    }).join("") + `<p class="muted small">Memori dibaca asisten saat sesi baru dimulai.</p>`;
  }

  function aksesTab() {
    const r = A.routing;
    if (!r) return `<p class="muted">memuat…</p>`;
    const SRC = { custom: "diatur", default: "bawaan channel", global: "assistant.profile" };
    const opts = (cur) => r.profiles.map((p) => `<option value="${esc(p.name)}" ${p.name === cur ? "selected" : ""}>${esc(p.name)}</option>`).join("");
    const chRows = r.channels.map((c) => `<tr><td>${CH_ICON[c.channel] ?? "•"} ${esc(CH_LABEL[c.channel] ?? c.channel)}</td>
      <td><select data-ach="${esc(c.channel)}" aria-label="profile untuk ${esc(c.channel)}">${opts(c.profile)}</select></td>
      <td class="muted small">${esc(SRC[c.source] ?? c.source)}${c.source === "custom" ? ` · <button class="link" data-ach-reset="${esc(c.channel)}">reset</button>` : ""}</td></tr>`).join("");
    const box = (name, val, on, label) => `<label class="row small"><input type="checkbox" name="${name}" value="${esc(val)}" ${on ? "checked" : ""}/> ${esc(label)}</label>`;
    const cards = r.profiles.map((p) => {
      if (!p.delegationTool) return `<article class="note-card"><div class="note-h"><b>${esc(p.name)}</b><span class="tag">tanpa delegasi</span></div><div class="muted small">${esc(p.description ?? "")}</div><div class="muted small">tools profile ini tidak memuat <code>delegate</code> — hanya asisten pribadi (reminder, todo, catatan).</div></article>`;
      const d = p.delegate ?? {};
      const on = !(Array.isArray(d.workspaces) && !d.workspaces.length) && !(Array.isArray(d.profiles) && !d.profiles.length);
      const wsAll = d.workspaces == null, wkAll = d.profiles == null;
      return `<form class="note-card" data-adeleg="${esc(p.name)}">
        <div class="note-h"><b>${esc(p.name)}</b><span class="tag ${p.scope.enabled ? "ok" : ""}">${p.scope.enabled ? "boleh delegasi" : "tanpa delegasi"}</span></div>
        <div class="muted small">${esc(p.description ?? "")}</div>
        ${box("on", "1", on, "boleh mendelegasikan tugas ke proyek")}
        <div class="lbl">workspace</div>${box("ws_all", "1", wsAll, "semua (termasuk yang ditambah nanti)")}
        ${r.workspaces.map((w) => box("ws", w, wsAll || (d.workspaces ?? []).includes(w), w)).join("") || `<div class="muted small">belum ada workspace terdaftar (pralite workspace add)</div>`}
        <div class="lbl">worker</div>${box("wk_all", "1", wkAll, "semua")}
        ${r.workers.map((w) => box("wk", w, wkAll || (d.profiles ?? []).includes(w), w)).join("")}
        <div class="row"><button type="submit">simpan</button>${p.delegate ? `<button type="button" class="link" data-adeleg-reset="${esc(p.name)}">reset ke default (semua)</button>` : ""}</div>
      </form>`;
    }).join("");
    return `<div class="lbl">Channel → profile asisten</div>
      <div class="u-scroll"><table class="u-table"><thead><tr><th>channel</th><th>profile</th><th>asal</th></tr></thead><tbody>${chRows}</tbody></table></div>
      <p class="muted small">Berlaku di pesan berikutnya tanpa restart. Profile <code>pribadi</code> = reminder/todo/catatan tanpa akses ke proyek.</p>
      <div class="lbl">Batas delegasi per profile</div>
      <div class="notes">${cards}</div>
      <p class="muted small">Ditegakkan di server: asisten tidak bisa mendelegasikan ke workspace/worker di luar daftar ini.</p>`;
  }

  function render() {
    if (!A.data) { root.innerHTML = tabs() + `<p class="muted">memuat…</p>`; renderModel(); return; }
    if (!A.data.found) { root.innerHTML = tabs() + `<p class="muted">DB asisten belum ada — jalankan <code>pralite assistant</code> sekali.</p>`; renderModel(); return; }
    const focus = document.activeElement?.id === "noteQ";
    const body = { reminder: reminderTab, todo: todoTab, catatan: noteTab, delegasi: delegasiTab, memori: memoriTab, akses: aksesTab }[A.tab]();
    root.innerHTML = tabs() + `<div class="asst-body">${body}</div>`;
    renderModel();
    if (focus) { const q = $("#noteQ", root); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }

  function openEdit(id) {
    const all = [...A.data.reminders, ...A.data.sent, ...A.data.todos, ...A.data.todosDone, ...A.data.notes];
    const it = all.find((x) => x.id === id);
    if (!it) return;
    form.reset();
    $("#itemErr").classList.add("hidden");
    $("#itemDlgTitle").textContent = `ubah ${it.kind === "note" ? "catatan" : it.kind}`;
    form.elements.id.value = it.id;
    form.elements.kind.value = it.kind;
    form.elements.title.value = it.title;
    form.elements.body.value = it.body ?? "";
    form.elements.tags.value = it.tags ?? "";
    form.elements.progress.value = it.progress ?? "";
    form.elements.repeat.value = it.repeat ?? "";
    form.elements.alerts.value = it.alerts ?? "";
    form.elements.due.value = it.due_at ? toLocalInput(it.due_at) : "";
    for (const el of form.querySelectorAll(".f-rem")) el.classList.toggle("hidden", it.kind !== "reminder");
    for (const el of form.querySelectorAll(".f-todo")) el.classList.toggle("hidden", it.kind !== "todo");
    dlg.showModal();
  }
  document.getElementById("itemCancel").onclick = () => dlg.close();
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = form.elements;
    const body = { op: "update", id: f.id.value, title: f.title.value, body: f.body.value, tags: f.tags.value };
    if (f.kind.value === "reminder") {
      if (f.due.value) body.due_at = new Date(f.due.value).getTime();
      body.repeat = f.repeat.value.trim();
      body.alerts = f.alerts.value.trim();
    }
    if (f.kind.value === "todo") body.progress = f.progress.value;
    try { await api("/api/assistant/items", body); dlg.close(); load(); } catch (e) { $("#itemErr").textContent = e.message; $("#itemErr").classList.remove("hidden"); }
  });

  root.addEventListener("click", async (ev) => {
    const t = ev.target.closest("button");
    if (!t) return;
    const d = t.dataset;
    if (d.atab) { A.tab = d.atab; localStorage.setItem("pralite.asst.tab", d.atab); history.replaceState(null, "", `#/asisten/${d.atab}`); render(); return load(); }
    if (d.iop) {
      if (d.iop === "cancel" && !confirm("Yakin? Item ini dibatalkan/dihapus.")) return;
      return act({ op: d.iop, id: d.id, minutes: d.min ? Number(d.min) : undefined });
    }
    if (d.edit) return openEdit(d.edit);
    if (t.hasAttribute("data-showdone")) { A.showDone = !A.showDone; return render(); }
    if (d.goalOpen) return openGoal(d.goalOpen);
    if (d.achReset) {
      try { A.routing = await api("/api/assistant/routing/channel", { channel: d.achReset, profile: null }); render(); } catch (e) { toast(e); }
      return;
    }
    if (d.adelegReset) {
      try { A.routing = await api(`/api/profiles/${encodeURIComponent(d.adelegReset)}/delegate`, { policy: null }); render(); } catch (e) { toast(e); }
      return;
    }
    if (d.amemRm) {
      try { await api("/api/memory", { op: "remove", target: d.amemRm, old: d.text, profile: A.profile }); load(); } catch (e) { toast(e); }
    }
  });
  root.addEventListener("submit", async (ev) => {
    const f = ev.target;
    ev.preventDefault();
    if (f.dataset.adeleg) {
      const fd = new FormData(f);
      const on = fd.has("on");
      const body = on
        ? { workspaces: fd.has("ws_all") ? null : fd.getAll("ws"), profiles: fd.has("wk_all") ? null : fd.getAll("wk") }
        : { workspaces: [], profiles: [] };
      try { A.routing = await api(`/api/profiles/${encodeURIComponent(f.dataset.adeleg)}/delegate`, body); render(); } catch (e) { toast(e); alert(e.message); }
      return;
    }
    const v = Object.fromEntries(new FormData(f));
    try {
      if (f.dataset.add) {
        const body = { op: "create", kind: f.dataset.add, title: v.title, body: v.body || undefined };
        if (f.dataset.add === "reminder") { body.due_at = new Date(v.due).getTime(); body.repeat = v.repeat || undefined; body.alerts = v.alerts || undefined; }
        await api("/api/assistant/items", body);
      } else if (f.dataset.amem) {
        await api("/api/memory", { target: f.dataset.amem, text: v.text, profile: A.profile });
      }
      f.reset();
      load();
    } catch (e) { toast(e); alert(e.message); }
  });
  root.addEventListener("input", (ev) => { if (ev.target.id === "noteQ") { A.noteQ = ev.target.value; render(); } });
  root.addEventListener("change", async (ev) => {
    if (ev.target.dataset?.ach) {
      try { A.routing = await api("/api/assistant/routing/channel", { channel: ev.target.dataset.ach, profile: ev.target.value }); render(); } catch (e) { toast(e); }
      return;
    }
    if (ev.target.id === "asstModelSel") {
      try { await modelCtl?.setAssistant(ev.target.value || null); } catch (e) { toast(e); }
    }
  });

  return {
    show(arg) {
      if (arg && TABS.some(([k]) => k === arg)) A.tab = arg;
      render();
      load();
      clearInterval(timer);
      // jangan render ulang saat user sedang mengetik di form
      timer = setInterval(() => { const a = document.activeElement; if (!dlg.open && !(root.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) load(); }, 20_000);
    },
    hide() { clearInterval(timer); },
    onModels: renderModel,
  };
}
