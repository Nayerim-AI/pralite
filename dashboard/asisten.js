// Pralite — halaman Asisten: reminder, todo, catatan (tabel items DB asisten), cron (skrip terjadwal), delegasi ke proyek,
// memori asisten (USER + PROFILE asisten), dan akses (channel → profile, batas delegasi). Semua bisa diubah dari sini.
import { $, ago, api, CH_ICON, CH_LABEL, esc, get, md, modelOptions, stamp, toLocalInput, usd, when } from "./util.js";

const TABS = [["reminder", "reminder"], ["todo", "todo"], ["catatan", "catatan"], ["cron", "cron"], ["delegasi", "delegasi"], ["memori", "memori"], ["akses", "akses"]];
const GOAL_ST = { active: "berjalan", waiting: "menunggu", paused: "dijeda", done: "selesai", failed: "gagal", budget_exhausted: "budget habis", needs_review: "perlu review", cancelled: "dibatalkan" };
const DLG_ST = { pending_confirm: "menunggu konfirmasi", created: "jalan", rejected: "dibatalkan", finished: "selesai" };
const SRC_CH_LABEL = {
  whatsapp_group: "WA grup",
  whatsapp: "WA pribadi",
  telegram_group: "TG grup",
  telegram: "Telegram",
  discord: "Discord",
  mobile: "Mobile",
  dashboard: "Dashboard",
  cli: "Terminal",
};
const DEFAULT_CHAT_KEY = "__default__";

function srcOf(it) {
  if (it?.source) return it.source;
  const cid = it?.chat_id ?? null;
  if (!cid) return { platform: "dashboard", platform_label: "Dashboard", channel: "dashboard", scope_type: "default", name: "Pribadi", username: null, chat_id: null, delivery: null };
  if (cid === "cli") return { platform: "cli", platform_label: "Terminal", channel: "cli", scope_type: "private", name: "Terminal", username: null, chat_id: cid };
  if (cid === "web") return { platform: "dashboard", platform_label: "Dashboard", channel: "dashboard", scope_type: "private", name: "Chat dashboard", username: null, chat_id: cid };
  if (cid.startsWith("usr:")) return { platform: "mobile", platform_label: "Mobile", channel: "mobile", scope_type: "private", name: cid.slice(4), username: cid.slice(4), chat_id: cid };
  if (cid.startsWith("dc:")) return { platform: "discord", platform_label: "Discord", channel: "discord", scope_type: "private", name: cid.slice(3), username: null, chat_id: cid };
  if (cid.startsWith("wa:")) {
    const grp = cid.endsWith("@g.us");
    return { platform: "whatsapp", platform_label: "WhatsApp", channel: grp ? "whatsapp_group" : "whatsapp", scope_type: grp ? "group" : "private", name: cid.slice(3).split("@")[0], username: null, chat_id: cid };
  }
  const grp = cid.startsWith("-");
  return { platform: "telegram", platform_label: "Telegram", channel: "telegram", scope_type: grp ? "group" : "private", name: cid, username: null, chat_id: cid };
}

function srcChannelKey(s) {
  if (s.platform === "telegram" && (s.scope_type === "group" || s.scope_type === "channel")) return "telegram_group";
  return s.channel || s.platform || "dashboard";
}

function srcChatKey(s) {
  return s.chat_id ?? DEFAULT_CHAT_KEY;
}

function srcScopeLabel(s) {
  if (s.scope_type === "group") return "Grup";
  if (s.scope_type === "channel") return "Channel";
  if (s.scope_type === "default") return "Pribadi (default)";
  return "Pribadi";
}

function srcOptionText(s) {
  const ic = CH_ICON[srcChannelKey(s)] ?? CH_ICON[s.platform] ?? "•";
  if (s.scope_type === "group") return `${ic} ${s.platform_label} · Grup: ${s.name}`;
  if (s.scope_type === "channel") return `${ic} ${s.platform_label} · ${s.name}`;
  if (s.scope_type === "default") return `${ic} Dashboard · Pribadi${s.delivery ? ` (→ ${s.delivery.platform_label})` : ""}`;
  if (s.platform === "dashboard" || s.platform === "cli") return `${ic} ${s.platform_label} · ${s.name}`;
  return `${ic} ${s.platform_label} · Pribadi: ${s.name}`;
}

function srcTooltip(it) {
  const s = srcOf(it);
  const parts = [`Platform: ${s.platform_label}`, `Ruang: ${srcScopeLabel(s)}`, `Nama: ${s.name}`];
  if (s.username) parts.push(s.platform === "telegram" ? `Username: @${s.username}` : `Info: ${s.username}`);
  if (s.chat_id) parts.push(`ID chat: ${s.chat_id}`);
  else if (it.kind === "reminder" && s.delivery) parts.push(`Dikirim ke: ${s.delivery.platform_label} (${s.delivery.name}, ID: ${s.delivery.chat_id})`);
  else parts.push("Dibuat dari dashboard (tanpa chat spesifik)");
  return parts.join(" · ");
}

function sourceBadge(it) {
  const s = srcOf(it);
  const ic = CH_ICON[srcChannelKey(s)] ?? CH_ICON[s.platform] ?? "•";
  let detailHtml = "";
  if (s.scope_type === "group") {
    detailHtml = `<span class="src-sep">·</span><span class="src-kind">Grup</span> <strong class="src-name">${esc(s.name)}</strong>`;
  } else if (s.scope_type === "channel") {
    detailHtml = `<span class="src-sep">·</span><strong class="src-name">${esc(s.name)}</strong>`;
  } else if (s.scope_type === "default") {
    const del = it.kind === "reminder" && s.delivery
      ? ` <span class="src-sep">→</span> <span class="src-del">${CH_ICON[s.delivery.channel] ?? CH_ICON[s.delivery.platform] ?? ""} ${esc(s.delivery.platform_label)}${s.delivery.name ? ` (${esc(s.delivery.name)})` : ""}</span>`
      : "";
    detailHtml = `<span class="src-sep">·</span><span class="src-kind">Pribadi</span>${del}`;
  } else if (s.platform === "dashboard" || s.platform === "cli") {
    detailHtml = s.name && s.name.toLowerCase() !== s.platform_label.toLowerCase() ? `<span class="src-sep">·</span><span class="src-name">${esc(s.name)}</span>` : "";
  } else {
    detailHtml = `<span class="src-sep">·</span><span class="src-kind">Pribadi</span> <span class="src-name">${esc(s.name)}</span>`;
  }
  return `<span class="tag src-tag src-${esc(s.platform)}${s.scope_type === "group" ? " is-group" : ""}" title="${esc(srcTooltip(it))}"><span class="src-ic" aria-hidden="true">${ic}</span><span class="src-plat">${esc(s.platform_label)}</span>${detailHtml}</span>`;
}

export function createAsistenPage(root, { toast, openGoal, modelCtl }) {
  const A = { tab: localStorage.getItem("pralite.asst.tab") || "reminder", data: null, dels: null, mem: null, profile: null, noteQ: "", showDone: false, srcCh: "", srcChat: "", crons: null, cronEdit: null, cronLog: null };
  let timer = null;
  const dlg = document.getElementById("itemDlg");
  const form = document.getElementById("itemForm");

  async function load() {
    try {
      const [data, conn] = await Promise.all([get("/api/assistant/items"), get("/api/channels")]);
      A.data = data;
      A.profile = conn.assistant?.profile ?? A.profile ?? "asisten";
      A.alive = conn.assistant?.alive;
      if (A.tab === "cron") A.crons = await get("/api/assistant/crons");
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

  function filterItems(list) {
    return list.filter((it) => {
      const s = srcOf(it);
      if (A.srcCh && srcChannelKey(s) !== A.srcCh) return false;
      if (A.srcChat && srcChatKey(s) !== A.srcChat) return false;
      return true;
    });
  }

  function filterBar(allItems) {
    const chCounts = new Map();
    const chatCounts = new Map();
    const chatSources = new Map();
    for (const it of allItems) {
      const s = srcOf(it);
      const ck = srcChannelKey(s);
      chCounts.set(ck, (chCounts.get(ck) ?? 0) + 1);
      if (!A.srcCh || ck === A.srcCh) {
        const key = srcChatKey(s);
        chatCounts.set(key, (chatCounts.get(key) ?? 0) + 1);
        if (!chatSources.has(key)) chatSources.set(key, s);
      }
    }
    if (A.srcCh && !chCounts.has(A.srcCh)) chCounts.set(A.srcCh, 0);
    if (A.srcChat && !chatCounts.has(A.srcChat)) {
      chatCounts.set(A.srcChat, 0);
      const t = (A.data?.targets ?? []).find((x) => srcChatKey(x) === A.srcChat);
      if (t) chatSources.set(A.srcChat, t);
    }
    const chOrder = ["whatsapp_group", "whatsapp", "telegram_group", "telegram", "discord", "mobile", "dashboard", "cli"];
    const chKeys = [...chCounts.keys()].sort((a, b) => (chOrder.indexOf(a) + 1 || 99) - (chOrder.indexOf(b) + 1 || 99));
    const chatEntries = [...chatSources.entries()].sort(([, a], [, b]) =>
      a.platform_label.localeCompare(b.platform_label)
      || (a.scope_type === "group" ? 0 : 1) - (b.scope_type === "group" ? 0 : 1)
      || a.name.localeCompare(b.name),
    );
    const active = !!(A.srcCh || A.srcChat);
    if (!allItems.length && !active) return "";
    const seg = chKeys.length > 1 || A.srcCh
      ? `<div class="seg asst-ch-seg" role="group" aria-label="saring platform"><button type="button" data-src-ch="" aria-pressed="${!A.srcCh}">semua <span class="muted">${allItems.length}</span></button>${chKeys.map((k) => `<button type="button" data-src-ch="${esc(k)}" aria-pressed="${A.srcCh === k}">${CH_ICON[k] ?? "•"} ${esc(SRC_CH_LABEL[k] ?? CH_LABEL[k] ?? k)} <span class="muted">${chCounts.get(k) ?? 0}</span></button>`).join("")}</div>`
      : "";
    const sel = chatEntries.length > 1 || A.srcChat
      ? `<select class="asst-chat-sel" data-src-chat aria-label="saring grup atau chat"><option value="">semua grup / chat (${chatEntries.reduce((n, [k]) => n + (chatCounts.get(k) ?? 0), 0)})</option>${chatEntries.map(([k, s]) => `<option value="${esc(k)}" ${A.srcChat === k ? "selected" : ""}>${esc(srcOptionText(s))} (${chatCounts.get(k) ?? 0})</option>`).join("")}</select>`
      : "";
    if (!seg && !sel) return "";
    return `<div class="asst-filters">${seg}${sel}${active ? `<button type="button" class="link small" data-src-reset>reset filter</button>` : ""}</div>`;
  }

  function targetSelectHtml() {
    const targets = A.data?.targets ?? [];
    if (!targets.length) return "";
    return `<select name="chat_id" class="add-target" aria-label="tujuan platform atau grup" title="tujuan platform &amp; grup/chat">${`<option value="">tujuan: pribadi (default)</option>`}${targets.map((t) => `<option value="${esc(t.chat_id)}">${esc(srcOptionText(t))}</option>`).join("")}</select>`;
  }

  function reminderTab() {
    const d = A.data;
    const allRem = [...d.reminders, ...d.sent];
    const active = filterItems(d.reminders);
    const sent = filterItems(d.sent);
    const filtered = !!(A.srcCh || A.srcChat);
    const soon = Date.now() + 864e5;
    const rows = (list) => list.map((it) => `<li class="it ${it.due_at < Date.now() ? "late" : it.due_at < soon ? "soon" : ""}">
        <span class="it-when">${esc(when(it.due_at))}</span>
        <span class="it-t"><b>${esc(it.title)}</b><span class="it-meta">${sourceBadge(it)}${it.repeat ? `<span class="tag" title="${esc(it.repeat)}">🔁 ${esc(it.repeat_label || it.repeat)}</span>` : ""}${it.alerts ? `<span class="tag" title="${esc(it.alerts)}${it.next_alert ? ` · alert berikutnya ${esc(when(it.next_alert))}` : ""}">⚠️ ${esc(it.alerts_label || it.alerts)}</span>` : ""}${it.attempts ? `<span class="tag warn">gagal kirim ${it.attempts}×</span>` : ""}</span>${it.body ? `<span class="it-b">${esc(it.body)}</span>` : ""}${it.upcoming?.length > 1 ? `<span class="it-b muted small">berikutnya: ${it.upcoming.slice(1).map((e) => `${esc(when(e.at))}${e.kind === "alert" ? " ⚠️" : ""}`).join(" · ")}</span>` : ""}</span>
        ${itemActions(it)}
      </li>`).join("");
    return `<form class="add-form" data-add="reminder">
        <input name="title" placeholder="ingetin apa? mis. bayar listrik" required />
        <input name="due" type="datetime-local" required value="${toLocalInput(Date.now() + 3600_000).slice(0, 14)}00" />
        <input name="repeat" list="repeatOpts" placeholder="ulang (opsional, RRULE)" />
        <input name="alerts" list="alertOpts" placeholder="alert sebelum (opsional)" />
        ${targetSelectHtml()}
        <button class="primary" type="submit">+ reminder</button>
      </form>
      ${filterBar(allRem)}
      <div class="lbl">AKAN DATANG (${filtered ? `${active.length}/${d.reminders.length}` : d.reminders.length})</div>
      <ul class="items">${rows(active) || `<li class="muted small">${filtered ? "tidak ada reminder aktif yang cocok dengan filter" : "tidak ada reminder aktif"}</li>`}</ul>
      <div class="lbl">RIWAYAT${filtered ? ` (${sent.length}/${d.sent.length})` : ""}</div>
      <ul class="items done">${sent.map((it) => `<li class="it"><span class="it-when muted">${esc(stamp(it.sent_at ?? it.updated_at))}</span><span class="it-t"><span>${esc(it.title)} <span class="muted small">${it.status === "sent" ? "terkirim" : it.status === "done" ? "selesai" : "dibatalkan"}</span></span><span class="it-meta">${sourceBadge(it)}</span></span>${itemActions(it)}</li>`).join("") || `<li class="muted small">kosong</li>`}</ul>
      <p class="muted small">Waktu memakai zona waktu browser ini. Reminder dikirim proses asisten ke platform &amp; chat/grup asalnya (Telegram, WhatsApp, Discord, dll.) tanpa LLM.</p>`;
  }

  function todoTab() {
    const d = A.data;
    const allTodos = [...d.todos, ...d.todosDone];
    const open = filterItems(d.todos);
    const done = filterItems(d.todosDone);
    const filtered = !!(A.srcCh || A.srcChat);
    return `<form class="add-form" data-add="todo">
        <input name="title" placeholder="hal yang mau dikerjakan kapan-kapan" required />
        ${targetSelectHtml()}
        <button class="primary" type="submit">+ todo</button>
      </form>
      ${filterBar(allTodos)}
      <ul class="items">${open.map((it) => `<li class="it"><span class="it-t"><b>${esc(it.title)}</b><span class="it-meta">${sourceBadge(it)}${it.progress ? `<span class="tag">${esc(it.progress)}</span>` : ""}</span>${it.body ? `<span class="it-b">${esc(it.body)}</span>` : ""}<span class="it-b muted">dibuat ${esc(stamp(it.created_at))}</span></span>${itemActions(it)}</li>`).join("") || `<li class="muted small">${filtered ? "tidak ada todo yang cocok dengan filter" : "todo kosong 🎉"}</li>`}</ul>
      <button class="link" data-showdone>${A.showDone ? "▾" : "▸"} selesai / dibatalkan (${filtered ? `${done.length}/${d.todosDone.length}` : d.todosDone.length})</button>
      ${A.showDone ? `<ul class="items done">${done.map((it) => `<li class="it"><span class="it-t"><span>${esc(it.title)} <span class="muted small">${it.status === "done" ? "selesai" : "dibatalkan"} ${esc(stamp(it.updated_at))}</span></span><span class="it-meta">${sourceBadge(it)}</span></span>${itemActions(it)}</li>`).join("")}</ul>` : ""}`;
  }

  function noteTab() {
    const q = A.noteQ.toLowerCase();
    const list = filterItems(A.data.notes).filter((n) => !q || `${n.title} ${n.body ?? ""} ${n.tags ?? ""}`.toLowerCase().includes(q));
    return `<form class="add-form note" data-add="note">
        <input name="title" placeholder="judul catatan" required />
        ${targetSelectHtml()}
        <textarea name="body" rows="2" placeholder="isi (opsional)"></textarea>
        <button class="primary" type="submit">+ catatan</button>
      </form>
      ${filterBar(A.data.notes)}
      <input class="note-q" id="noteQ" type="search" placeholder="saring catatan…" value="${esc(A.noteQ)}" />
      <div class="notes">${list.map((n) => `<article class="note-card"><div class="note-h"><b>${esc(n.title)}</b>${itemActions(n)}</div><div class="it-meta">${sourceBadge(n)}</div>${n.body ? md(n.body) : ""}<div class="muted small">${n.tags ? `#${esc(n.tags)} · ` : ""}${esc(stamp(n.created_at))}</div></article>`).join("") || `<p class="muted small">tidak ada catatan</p>`}</div>`;
  }

  /** cron 5 kolom ↔ pilihan sederhana di form (hari + jam); jadwal lain diketik apa adanya */
  function cronPreset(expr) {
    const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5)$/.exec(expr ?? "");
    return m ? { kind: m[3] === "*" ? "daily" : "weekdays", time: `${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}` } : { kind: expr ? "cron" : "daily", time: "08:00" };
  }

  function cronForm(c) {
    const r = A.crons;
    const p = cronPreset(c?.schedule);
    const scripts = c && !r.scripts.includes(c.script) ? [c.script, ...r.scripts] : r.scripts;
    const kinds = [["daily", "tiap hari"], ["weekdays", "Senin–Jumat"], ["cron", "jadwal cron…"]];
    const targets = new Map((A.data?.targets ?? []).map((t) => [t.chat_id, srcOptionText(t)]));
    for (const x of r.crons) if (x.chat_id) targets.set(x.chat_id, srcOptionText(x.source));
    return `<form class="add-form" data-cron-form="${esc(c?.id ?? "")}">
        <input name="title" placeholder="nama, mis. laporan harian" aria-label="nama cron" required value="${esc(c?.name ?? "")}" />
        <select name="script" aria-label="skrip" title="skrip di ${esc(r.scripts_dir)}" required>${scripts.map((f) => `<option ${f === c?.script ? "selected" : ""}>${esc(f)}</option>`).join("")}</select>
        <select name="kind" data-cron-kind aria-label="jadwal">${kinds.map(([k, l]) => `<option value="${k}" ${p.kind === k ? "selected" : ""}>${l}</option>`).join("")}</select>
        <input name="time" type="time" aria-label="jam" value="${p.time}" class="${p.kind === "cron" ? "hidden" : ""}" />
        <input name="expr" aria-label="jadwal cron" placeholder="menit jam tanggal bulan hari" value="${esc(p.kind === "cron" ? c.schedule : "")}" class="${p.kind === "cron" ? "" : "hidden"}" />
        <input name="chat_id" list="cronTargets" aria-label="tujuan hasil" placeholder="tujuan: pribadi (default)" title="kosong = chat default; pilih dari daftar, atau dc:<id channel/thread Discord>" value="${esc(c?.chat_id ?? "")}" />
        <datalist id="cronTargets">${[...targets].map(([id, l]) => `<option value="${esc(id)}">${esc(l)}</option>`).join("")}</datalist>
        <button class="primary" type="submit">${c ? "simpan" : "+ cron"}</button>
        ${c ? `<button type="button" data-cron-cancel>batal</button>` : ""}
      </form>`;
  }

  function cronTab() {
    const r = A.crons;
    if (!r) return `<p class="muted">memuat…</p>`;
    const ST = { ok: ["ok", "sukses"], failed: ["err", "gagal"], running: ["warn", "jalan…"] };
    const rows = r.crons.map((c) => {
      const last = c.runs[0];
      const st = last && ST[last.status];
      const open = A.cronLog === c.id;
      return `<li class="it">
        <span class="it-when ${c.enabled ? "" : "muted"}">${c.run_req ? "diminta jalan…" : c.enabled && c.next_at ? esc(when(c.next_at)) : "dijeda"}</span>
        <span class="it-t"><b>${esc(c.name)}</b><span class="it-meta">${sourceBadge({ kind: "reminder", source: c.source })}<span class="tag" title="${esc(c.schedule)}">🔁 ${esc(c.schedule_label)}</span><span class="tag">${esc(c.script)}</span>${st ? `<span class="tag ${st[0]}">${st[1]} ${esc(stamp(last.started_at))}</span>` : ""}</span>
          ${last?.error && !open ? `<span class="it-b err-t">${esc(last.error.slice(0, 200))}</span>` : ""}
          ${open ? c.runs.map((x) => `<span class="it-b"><span class="muted small">${esc(stamp(x.started_at))} · ${ST[x.status][1]}${x.manual ? " · manual" : ""}</span></span><pre class="cron-out">${esc([x.error, x.output].filter(Boolean).join("\n\n") || "(tanpa output)")}</pre>`).join("") || `<span class="it-b muted">belum pernah jalan</span>` : ""}</span>
        <span class="it-a"><button data-cron-op="run" data-id="${esc(c.id)}" title="jalankan sekarang dan kirim hasilnya" ${c.run_req || last?.status === "running" ? "disabled" : ""}>▶ jalankan</button><button data-cron-op="${c.enabled ? "pause" : "resume"}" data-id="${esc(c.id)}">${c.enabled ? "jeda" : "nyalakan"}</button><button data-cron-log="${esc(c.id)}" aria-expanded="${open}">riwayat</button><button data-cron-edit="${esc(c.id)}">ubah</button><button class="link" data-cron-op="delete" data-id="${esc(c.id)}" title="hapus">✗</button></span>
      </li>`;
    }).join("");
    const edit = r.crons.find((c) => c.id === A.cronEdit);
    return `${r.scripts.length || edit ? cronForm(edit) : `<p class="muted small">Belum ada skrip. Taruh file <code>.sh</code>, <code>.py</code>, atau <code>.ts</code> di <code>${esc(r.scripts_dir)}</code> di server, lalu pilih di sini.</p>`}
      <ul class="items">${rows || `<li class="muted small">belum ada cron</li>`}</ul>
      <p class="muted small">Skrip dijalankan proses asisten tanpa LLM; yang dicetaknya dikirim ke tujuan, tanpa output = tanpa pesan. Kalau gagal kamu dikabari. Jam mengikuti ${esc(r.timezone)}.</p>`;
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
    const body = { reminder: reminderTab, todo: todoTab, catatan: noteTab, cron: cronTab, delegasi: delegasiTab, memori: memoriTab, akses: aksesTab }[A.tab]();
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
    const metaEl = $("#itemMeta");
    if (metaEl) {
      const s = srcOf(it);
      const rows = [
        `<div><span class="muted">Asal:</span> ${sourceBadge(it)}</div>`,
        `<div class="muted">${s.chat_id ? `ID chat: <code>${esc(s.chat_id)}</code>` : s.delivery ? `Tujuan kirim default: ${esc(s.delivery.platform_label)} · ${esc(s.delivery.name)} (<code>${esc(s.delivery.chat_id)}</code>)` : "Ruang: pribadi (default)"} · ID item: <code>${esc(it.id)}</code>${it.created_at ? ` · dibuat ${esc(stamp(it.created_at))}` : ""}</div>`,
      ];
      metaEl.innerHTML = rows.join("");
      metaEl.classList.remove("hidden");
    }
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
    if (d.srcCh !== undefined) { A.srcCh = d.srcCh; A.srcChat = ""; return render(); }
    if (t.hasAttribute("data-src-reset")) { A.srcCh = ""; A.srcChat = ""; return render(); }
    if (d.iop) {
      if (d.iop === "cancel" && !confirm("Yakin? Item ini dibatalkan/dihapus.")) return;
      return act({ op: d.iop, id: d.id, minutes: d.min ? Number(d.min) : undefined });
    }
    if (d.edit) return openEdit(d.edit);
    if (d.cronOp) {
      if (d.cronOp === "delete" && !confirm("Hapus cron ini beserta riwayatnya? File skripnya tetap ada.")) return;
      const body = d.cronOp === "pause" || d.cronOp === "resume" ? { op: "update", id: d.id, enabled: d.cronOp === "resume" } : { op: d.cronOp, id: d.id };
      try {
        await api("/api/assistant/crons", body);
        // proses asisten mengambilnya beberapa detik lagi
        if (d.cronOp === "run") for (const ms of [5_000, 15_000]) setTimeout(() => A.tab === "cron" && !A.cronEdit && load(), ms);
      } catch (e) { toast(e); }
      return load();
    }
    if (d.cronLog) { A.cronLog = A.cronLog === d.cronLog ? null : d.cronLog; return render(); }
    if (d.cronEdit) { A.cronEdit = d.cronEdit; render(); return $("[data-cron-form] input[name=title]", root)?.focus(); }
    if (t.hasAttribute("data-cron-cancel")) { A.cronEdit = null; return render(); }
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
      if (f.dataset.cronForm !== undefined) {
        const [hh, mm] = (v.time || "08:00").split(":").map(Number);
        const schedule = v.kind === "cron" ? v.expr : `${mm} ${hh} * * ${v.kind === "weekdays" ? "1-5" : "*"}`;
        const id = f.dataset.cronForm;
        await api("/api/assistant/crons", { op: id ? "update" : "create", id: id || undefined, name: v.title, script: v.script, schedule, chat_id: v.chat_id });
        A.cronEdit = null;
      } else if (f.dataset.add) {
        const body = { op: "create", kind: f.dataset.add, title: v.title, body: v.body || undefined, chat_id: v.chat_id || undefined };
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
    if (ev.target.hasAttribute?.("data-cron-kind")) {
      const el = ev.target.form.elements;
      el.time.classList.toggle("hidden", ev.target.value === "cron");
      el.expr.classList.toggle("hidden", ev.target.value !== "cron");
      return;
    }
    if (ev.target.hasAttribute?.("data-src-chat")) { A.srcChat = ev.target.value; return render(); }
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
      timer = setInterval(() => { const a = document.activeElement; if (!dlg.open && !A.cronEdit && !(root.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) load(); }, 20_000);
    },
    hide() { clearInterval(timer); },
    onModels: renderModel,
  };
}
