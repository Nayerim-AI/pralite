// Pralite — halaman non-goal: beranda (ringkasan semua hal), chat, asisten, sistem (log, proses, config).
// Router ada di app.js; modul ini hanya merender & mengatur polling per halaman.
import { createAsistenPage } from "./asisten.js";
import { createChatPage } from "./chat.js";
import { createWebKeys } from "./websearch.js";
import { $, ago, CH_ICON, CH_LABEL, esc, get, modelOptions, short, stamp, usd, when } from "./util.js";

const GOAL_ST = { active: "berjalan", waiting: "menunggu", paused: "dijeda", done: "selesai", failed: "gagal", budget_exhausted: "budget habis", needs_review: "perlu review", cancelled: "dibatalkan" };
const ST_CLASS = { online: "ok", offline: "warn", error: "err", not_configured: "", idle: "" };
const ST_LABEL = { online: "online", offline: "offline", error: "error", not_configured: "belum diatur", idle: "siap" };

const EVENT_LABEL = {
  "goal.status": (d) => `goal → ${GOAL_ST[d?.status] ?? d?.status ?? "?"}${d?.title ? `: ${d.title}` : ""}`,
  "goal.created": (d) => `goal baru: ${d?.title ?? ""}`,
  "goal.model": (d) => `model goal → ${d?.model ?? "ikut default"}`,
  "model.changed": (d) =>
    d?.scope === "assistant"
      ? `model asisten → ${d?.model ?? "otomatis"}`
      : d?.scope === "profile"
        ? `model profile ${d?.profile ?? "?"} diperbarui`
        : `model default → ${d?.model ?? "otomatis"}`,
  "reminder.sent": (d) => `⏰ reminder terkirim: ${d?.title ?? ""}`,
  "reminder.failed": (d) => `⏰ reminder gagal: ${d?.error ?? ""}`,
  "assistant.delegated": (d) => `🚀 delegasi ke ${d?.profile ?? "?"} @ ${d?.workspace ?? "?"}`,
  "assistant.session_closed": (d) => `sesi chat ditutup (${d?.reason ?? ""})`,
  "assistant.outbox": (d) => `pesan dashboard diproses (${d?.mode === "send" ? "kirim sebagai bot" : "tanya asisten"})`,
  "web.key": (d) => `🔎 key ${d?.service ?? "web"} ${d?.action === "clear" ? "dihapus" : "disimpan"}`,
  "web.failed": (d) => `🔎 ${d?.error ?? "layanan web gagal"}`,
  "provider.login": (d) => `🔑 login ${d?.provider ?? "provider"} berhasil`,
  "provider.logout": (d) => `🔑 logout ${d?.provider ?? "provider"}`,
  "followup.fired": (d) => `follow-up jalan: ${d?.note ?? ""}`,
};
const evText = (e) => (EVENT_LABEL[e.type]?.(e.data) ?? [e.type, e.data?.error, e.data?.status, e.data?.title, e.data?.note].filter(Boolean).join(" · "));

export function createPages({ toast, usage, openGoal, modelCtl, onToggleInspector, showToast }) {
  const chat = createChatPage($("#pgChat"), { toast, onSeen: (id) => markSeen(id), modelCtl, onToggleInspector });
  const asisten = createAsistenPage($("#pgAsisten"), { toast, openGoal, modelCtl });
  let current = "";
  let berandaT = null;
  let sysT = null;
  let evDebounce = null;

  // ------------------------------------------------------------ titik notifikasi nav
  const seenKey = "pralite.chat.seen";
  function markSeen(id) {
    if (current !== "chat" || !id) return;
    try { localStorage.setItem(seenKey, String(id)); } catch {}
    $("#chatDot").hidden = true;
  }
  async function pollDots() {
    try {
      const p = await get("/api/chat/pulse");
      const seen = Number(localStorage.getItem(seenKey) || 0);
      if (!seen && p.lastMsg) localStorage.setItem(seenKey, String(p.lastMsg));
      else $("#chatDot").hidden = current === "chat" || !(p.lastMsg > seen);
    } catch {}
  }
  setInterval(pollDots, 20_000);
  setTimeout(pollDots, 1500);

  // ------------------------------------------------------------ beranda
  const B = { data: null };
  async function loadBeranda() {
    try { B.data = await get("/api/overview"); } catch (e) { toast(e); }
    renderBeranda();
  }

  function pill(cls, label, title = "", href = "") {
    if (href) return `<a class="pill ${cls}" href="${href}" title="${esc(title)}"><i></i>${label}</a>`;
    return `<span class="pill ${cls}" title="${esc(title)}"><i></i>${label}</span>`;
  }

  function renderBeranda() {
    const el = $("#pgBeranda");
    const o = B.data;
    if (!o) { el.innerHTML = `<p class="muted pad">memuat…</p>`; return; }
    $("#sysDot").hidden = !o.counts.errors24h;
    const a = o.assistant;
    const m = modelCtl?.get();
    const asstModel = m?.assistant?.model ?? o.assistantModel;
    const asstTitle = [a.lastSeen ? `heartbeat ${ago(a.lastSeen)}` : "", asstModel ? `model ${asstModel}` : ""].filter(Boolean).join(" · ");
    const health = [
      pill(a.found ? (a.alive ? "ok" : "warn") : "", `asisten ${a.found ? (a.alive ? "jalan" : "mati") : "belum ada"}${asstModel ? ` · ${esc(asstModel.split("/").pop())}` : ""}`, asstTitle, "#/chat"),
      ...o.channels.filter((c) => c.id !== "cli" && c.id !== "dashboard").map((c) => pill(ST_CLASS[c.status] ?? "", `${CH_LABEL[c.id] ?? c.label} ${ST_LABEL[c.status] ?? c.status}`, c.detail ?? c.hint ?? "", "#/sistem")),
      ...o.providers.map((p) => pill(p.available ? (p.active ? "ok" : "") : "warn", `${esc(p.name)}${p.available && p.model ? ` · ${esc(p.model)}` : ""}${p.active ? " ★" : ""}`, p.available ? `${p.model ?? ""} — klik untuk atur model` : "belum login", "#/sistem")),
      `<button class="pill-btn" data-login title="login ChatGPT, Claude, atau OpenCode Go dari dashboard">login provider…</button>`,
    ].join("");
    const u = o.usage;
    const tiles = [
      ["biaya hari ini", u ? usd(u.costBilled + u.costSubscription) : "—", u ? `ditagih ${usd(u.costBilled)} · langganan ${usd(u.costSubscription)}` : "", "#/pemakaian"],
      ["token 24 jam", u ? short(u.tin + u.tout + u.tcr + u.tcw) : "—", u ? `${u.calls} panggilan · cache ${Math.round((u.hitRate ?? 0) * 100)}%` : "", "#/pemakaian"],
      ["chat hari ini", String(o.counts.msgsToday), `${o.counts.chatToday} sesi · ${o.counts.sessionsOpen} aktif`, "#/chat"],
      ["reminder aktif", String(o.reminders.length), o.reminders[0] ? `berikut: ${when(o.reminders[0].due_at)}` : "tidak ada", "#/asisten/reminder"],
      ["todo terbuka", String(o.counts.todos), `${o.counts.notes} catatan`, "#/asisten/todo"],
      ["goal", String(o.goals.active), `${o.goals.running} run jalan · ${o.goals.total} total`, "#/goal"],
      ["butuh perhatian", String(o.goals.attentionCount), o.goals.attentionCount ? "goal menunggu keputusanmu" : "aman", "#/goal", o.goals.attentionCount ? "warn" : ""],
      ["error 24 jam", String(o.counts.errors24h), o.counts.errors24h ? "lihat log sistem" : "bersih", "#/sistem", o.counts.errors24h ? "err" : ""],
    ];
    const chatRecent = o.timeline.filter((x) => x.kind === "chat").slice(0, 6);
    const timeline = o.timeline.map((x) => {
      if (x.kind === "chat")
        return `<li class="tl tl-chat"><time>${esc(stamp(x.at))}</time><a href="#/chat/${esc(x.session_id)}" class="tl-b"><span class="tl-ic">${CH_ICON[x.channel] ?? "•"}</span><span><b>${x.role === "user" ? esc(x.chat?.name ?? "user") : "asisten"}</b> ${esc(x.text.replace(/\s+/g, " ").slice(0, 140))}</span></a></li>`;
      return `<li class="tl ${x.error ? "err" : ""}"><time>${esc(stamp(x.at))}</time><span class="tl-b"><span class="tl-ic">${x.error ? "✗" : "·"}</span><span>${x.goal_id ? `<a href="#/goal/${esc(x.goal_id)}">${esc(evText(x))}</a>` : esc(evText(x))} <span class="muted small">${esc(x.sourceLabel ?? "")}</span></span></span></li>`;
    }).join("");

    const remSrc = (r) => {
      const s = r.source;
      if (!s) return "";
      const chKey = s.platform === "telegram" && (s.scope_type === "group" || s.scope_type === "channel") ? "telegram_group" : (s.channel || s.platform);
      const ic = CH_ICON[chKey] ?? CH_ICON[s.platform] ?? "•";
      const txt = s.scope_type === "group"
        ? `${s.platform_label} · Grup ${s.name}`
        : s.scope_type === "channel"
          ? `${s.platform_label} · ${s.name}`
          : s.scope_type === "default" && s.delivery
            ? `${s.delivery.platform_label} · Pribadi`
            : `${s.platform_label} · ${s.name}`;
      const tip = `${s.platform_label} (${s.scope_type === "group" ? "Grup" : s.scope_type === "channel" ? "Channel" : "Pribadi"}: ${s.name})${s.chat_id ? ` · ${s.chat_id}` : ""}`;
      return ` <span class="tag src-tag src-${esc(s.platform)} mini-src" title="${esc(tip)}">${ic} ${esc(txt)}</span>`;
    };

    el.innerHTML = `<div class="pg-h"><h1>beranda</h1><span class="muted small">${esc(o.workspace)} · v${esc(o.version)} · diperbarui ${new Date(o.now).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span></div>
      <div class="health">${health}</div>
      <div class="u-tiles home-tiles">${tiles.map(([l, v, s, href, cls]) => `<a class="u-tile ${cls ?? ""}" href="${href}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${esc(s)}</div></a>`).join("")}</div>
      <div class="home-grid">
        <section class="card">
          <div class="card-h"><b>Chat terbaru</b><a class="right small" href="#/chat">semua chat →</a></div>
          ${chatRecent.length ? `<ul class="mini">${chatRecent.map((x) => `<li><a href="#/chat/${esc(x.session_id)}"><span class="tl-ic">${CH_ICON[x.channel] ?? "•"}</span><span class="mini-t"><b>${x.role === "user" ? esc(x.chat?.name ?? "user") : "asisten"}</b> ${esc(x.text.replace(/\s+/g, " ").slice(0, 120))}</span><time>${esc(stamp(x.at))}</time></a></li>`).join("")}</ul>` : `<p class="muted small">belum ada chat</p>`}
        </section>
        <section class="card">
          <div class="card-h"><b>Agenda</b><a class="right small" href="#/asisten/reminder">kelola →</a></div>
          ${o.reminders.length ? `<ul class="mini">${o.reminders.map((r) => `<li><span class="when ${r.due_at < Date.now() ? "late" : ""}">${esc(when(r.due_at))}</span><span class="mini-t">${esc(r.title)}${r.repeat ? " 🔁" : ""}${remSrc(r)}</span></li>`).join("")}</ul>` : `<p class="muted small">tidak ada reminder aktif</p>`}
          ${o.followups.length ? `<div class="lbl">FOLLOW-UP AGEN</div><ul class="mini">${o.followups.map((f) => `<li><span class="when">${esc(when(f.due_at))}</span><span class="mini-t">${esc(f.note.slice(0, 90))}</span></li>`).join("")}</ul>` : ""}
        </section>
        <section class="card">
          <div class="card-h"><b>Goal</b><a class="right small" href="#/goal">buka goal →</a></div>
          ${o.goals.attention.length ? `<div class="lbl warn-t">BUTUH PERHATIAN</div><ul class="mini">${o.goals.attention.map((g) => `<li><a href="#/goal/${esc(g.id)}"><span class="tag warn">${esc(GOAL_ST[g.status] ?? g.status)}</span><span class="mini-t">${esc(g.title)}</span></a></li>`).join("")}</ul>` : ""}
          ${o.goals.recent.length ? `<div class="lbl">TERBARU</div><ul class="mini">${o.goals.recent.map((g) => `<li><a href="#/goal/${esc(g.id)}"><span class="tag ${g.status === "done" ? "ok" : g.status === "failed" ? "err" : ""}">${esc(GOAL_ST[g.status] ?? g.status)}</span><span class="mini-t">${esc(g.title)}</span>${g.progress ? `<span class="muted small">${g.progress.closed ?? 0}/${g.progress.total ?? 0}</span>` : ""}</a></li>`).join("")}</ul>` : `<p class="muted small">belum ada goal</p>`}
        </section>
        <section class="card">
          <div class="card-h"><b>Error terbaru</b><a class="right small" href="#/sistem">log sistem →</a></div>
          ${o.errors.length ? `<ul class="mini">${o.errors.map((e) => `<li class="err"><time>${esc(stamp(e.ts))}</time><span class="mini-t"><b>${esc(e.type)}</b> ${esc(String(e.data?.error ?? e.data?.status ?? "").slice(0, 140))}</span><span class="muted small">${esc(e.sourceLabel)}</span></li>`).join("")}</ul>` : `<p class="muted small ok-t">tidak ada error 24 jam terakhir ✓</p>`}
        </section>
      </div>
      <section class="card wide">
        <div class="card-h"><b>Aktivitas</b><span class="muted small">chat, reminder, goal, delegasi & error dari semua proses</span></div>
        <ol class="timeline">${timeline || `<li class="muted small">belum ada aktivitas</li>`}</ol>
      </section>`;
  }

  // ------------------------------------------------------------ sistem
  const webKeys = createWebKeys({ el: $("#webKeys"), showToast });
  const Y = { level: "all", source: "all", info: null, ev: null, q: "", showCfg: false };
  async function loadSistem() {
    webKeys.load();
    try {
      [Y.ev, Y.info] = await Promise.all([get(`/api/system/events?level=${Y.level}&source=${encodeURIComponent(Y.source)}&limit=400`), get("/api/system/info")]);
    } catch (e) { toast(e); }
    renderSistem();
  }
  function modelDatalistHtml(m) {
    const opts = [];
    for (const p of m?.providers ?? []) {
      if (!p.available) continue;
      for (const mod of p.models) opts.push(`<option value="${esc(`${p.provider}/${mod}`)}"></option>`);
    }
    return opts.join("");
  }
  function syncSistemModels() {
    const root = $("#pgSistem");
    const m = modelCtl?.get();
    if (!root || !m) return;
    const curGlobal = m.current ?? "";
    const curAsst = m.assistant?.model ?? "";
    const tile = $("#sysModelTileVal", root);
    if (tile) tile.textContent = curGlobal || "otomatis";
    const gm = $("#sysGlobalModel", root);
    if (gm) { gm.innerHTML = modelOptions(m, "otomatis (failover)", curGlobal); gm.value = curGlobal; }
    const am = $("#sysAsstModel", root);
    if (am) { am.innerHTML = modelOptions(m, "otomatis (failover)", curAsst); am.value = curAsst; }
    const asstSub = $("#sysAsstSub", root);
    if (asstSub && m?.assistant) {
      const a = m.assistant;
      asstSub.textContent = `${a.sameWorkspace ? "sama dengan workspace ini" : "tersimpan di ~/.pralite/assistant"}${a.profileModel ? ` · diatur di profile ${a.profile}` : ""}`;
    }
    const profs = m.profiles?.length ? m.profiles : (Y.info?.profiles ?? []);
    for (const selEl of root.querySelectorAll("select[data-prof-model]")) {
      const prof = profs.find((p) => p.name === selEl.dataset.prof);
      const role = selEl.dataset.profModel;
      const val = prof?.models?.[role] ?? "";
      const fallback = role === "summarize" ? "otomatis (model murah)" : "ikut default";
      selEl.innerHTML = modelOptions(m, fallback, val);
      selEl.value = val;
    }
    const dl = $("#allModelOpts", root);
    if (dl) dl.innerHTML = modelDatalistHtml(m);
  }
  function renderSistem() {
    const el = $("#sysBody");
    if (!Y.ev || !Y.info) { el.innerHTML = `<p class="muted">memuat…</p>`; return; }
    const i = Y.info;
    const m = modelCtl?.get();
    const curGlobal = m?.current ?? i.model ?? null;
    const asstInfo = m?.assistant ?? i.assistantModel ?? {};
    const profs = m?.profiles?.length ? m.profiles : (i.profiles ?? []);
    const act = i.providers.find((p) => p.active);
    const q = Y.q.toLowerCase();
    const evs = Y.ev.events.filter((e) => !q || `${e.type} ${JSON.stringify(e.data ?? "")}`.toLowerCase().includes(q));
    const up = i.uptimeSec;
    const upTxt = up > 86400 ? `${Math.floor(up / 86400)} hari ${Math.floor((up % 86400) / 3600)} jam` : up > 3600 ? `${Math.floor(up / 3600)} jam ${Math.floor((up % 3600) / 60)} mnt` : `${Math.floor(up / 60)} mnt`;
    el.innerHTML = `
      <div class="lbl">PROSES DASHBOARD (pralite serve)</div>
      <div class="u-tiles">
        <div class="u-tile"><div class="l">versi</div><div class="v">v${esc(i.version)}</div><div class="s">bun ${esc(i.bun)} · ${esc(i.platform)}</div></div>
        <div class="u-tile"><div class="l">uptime</div><div class="v">${upTxt}</div><div class="s">pid ${i.pid}</div></div>
        <div class="u-tile"><div class="l">memori</div><div class="v">${(i.process.rss / 1e6).toFixed(0)} MB</div><div class="s">heap ${(i.process.heapUsed / 1e6).toFixed(0)} MB</div></div>
        <div class="u-tile"><div class="l">model default</div><div class="v small-v" id="sysModelTileVal">${esc(curGlobal ?? "otomatis")}</div><div class="s">${i.providers.filter((p) => p.available).length}/${i.providers.length} provider login</div></div>
      </div>

      <div class="lbl">PENGATURAN MODEL</div>
      <div class="m-cards">
        <div class="c-card">
          <div class="c-top"><strong>Model default workspace</strong><span class="muted small right">goal &amp; worker</span></div>
          <div class="m-row">
            <label class="sr" for="sysGlobalModel">model default workspace</label>
            <select id="sysGlobalModel"></select>
            <button type="button" class="icon" data-m-refresh aria-label="muat ulang daftar model" title="muat ulang daftar model">↻</button>
          </div>
          <div class="small muted">${act ? `aktif saat ini: ${esc(act.name)}/${esc(act.model)}` : "belum ada provider aktif"} · <button type="button" class="link" data-login>login provider…</button></div>
        </div>
        <div class="c-card">
          <div class="c-top"><strong>Model asisten</strong><span class="muted small right">chat &amp; Telegram</span></div>
          <div class="m-row">
            <label class="sr" for="sysAsstModel">model asisten</label>
            <select id="sysAsstModel"></select>
            <button type="button" class="icon" data-m-refresh aria-label="muat ulang daftar model" title="muat ulang daftar model">↻</button>
          </div>
          <div class="small muted" id="sysAsstSub">${asstInfo.sameWorkspace ? "sama dengan workspace ini" : "tersimpan di ~/.pralite/assistant"}${asstInfo.profileModel ? ` · diatur di profile ${esc(asstInfo.profile)}` : ""}</div>
        </div>
      </div>
      <details class="m-custom">
        <summary class="small muted">isi ID model manual (provider/model)</summary>
        <form id="sysCustomModelForm" class="row m-custom-form">
          <select name="scope" aria-label="target model"><option value="global">default workspace</option><option value="assistant">asisten</option></select>
          <input name="model" list="allModelOpts" placeholder="mis. claude-code/opus atau opencode-go/kimi-k3" required />
          <button type="submit" class="primary">pakai</button>
          <datalist id="allModelOpts">${modelDatalistHtml(m)}</datalist>
        </form>
      </details>

      ${profs.length ? `<div class="lbl">MODEL PER PROFILE</div>
      <div class="u-scroll"><table class="u-table m-prof-table"><thead><tr><th>profile</th><th>mode</th><th>model utama</th><th>model ringkasan</th></tr></thead><tbody>${profs
        .map((p) => `<tr><td><b>${esc(p.name)}</b><div class="muted small">${esc(p.description ?? "")}</div></td><td><span class="tag">${esc(p.mode)}</span></td><td><select aria-label="model utama ${esc(p.name)}" data-prof-model="main" data-prof="${esc(p.name)}"></select></td><td><select aria-label="model ringkasan ${esc(p.name)}" data-prof-model="summarize" data-prof="${esc(p.name)}"></select></td></tr>`)
        .join("")}</tbody></table></div>` : ""}

      <div class="lbl">SUMBER DATA</div>
      <table class="u-table"><thead><tr><th>sumber</th><th>jenis</th><th>path</th></tr></thead><tbody>${i.sources.map((s) => `<tr><td>${esc(s.label)}</td><td>${esc(s.kind)}</td><td class="muted">${esc(s.path)}</td></tr>`).join("")}</tbody></table>

      <div class="lbl">LOG EVENT</div>
      <div class="u-filters">
        <div class="seg" role="group" aria-label="level"><button data-ylevel="all" aria-pressed="${Y.level === "all"}">semua</button><button data-ylevel="error" aria-pressed="${Y.level === "error"}">error saja</button></div>
        <select id="ySource"><option value="all">semua sumber</option>${Y.ev.sources.map((s) => `<option value="${esc(s.id)}" ${s.id === Y.source ? "selected" : ""}>${esc(s.label)}${s.error ? " ⚠" : ""}</option>`).join("")}</select>
        <input id="yQ" type="search" placeholder="saring log…" value="${esc(Y.q)}" />
        <span class="muted small">${evs.length} event · tool & token disembunyikan</span>
      </div>
      <div class="u-scroll sys-log"><table class="u-table"><thead><tr><th>waktu</th><th>sumber</th><th>event</th><th>detail</th></tr></thead><tbody>${evs.slice(0, 400).map((e) => `<tr class="${e.error ? "err-row" : ""}"><td class="muted nowrap">${esc(stamp(e.ts))}</td><td class="nowrap">${esc(e.sourceLabel)}</td><td class="nowrap"><b>${esc(e.type)}</b></td><td class="u-what wrap">${e.goal_id && e.source === i.sources[0]?.id ? `<a href="#/goal/${esc(e.goal_id)}" class="muted">${esc(e.goal_id)}</a> ` : ""}${esc(evText(e).slice(0, 300))}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">tidak ada event</td></tr>`}</tbody></table></div>

      <div class="lbl"><button class="link" data-ycfg>${Y.showCfg ? "▾" : "▸"} CONFIG AKTIF</button> <span class="muted">(rahasia disamarkan)</span></div>
      ${Y.showCfg ? `<pre class="cfg">${esc(JSON.stringify(i.config, null, 2))}</pre>` : ""}`;
    syncSistemModels();
    if (document.activeElement?.id !== "yQ" && Y._focusQ) { const q = $("#yQ"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); Y._focusQ = false; }
  }
  $("#pgSistem").addEventListener("click", (ev) => {
    const t = ev.target.closest("button");
    if (!t) return;
    if (t.dataset.ylevel) { Y.level = t.dataset.ylevel; loadSistem(); }
    if (t.hasAttribute("data-ycfg")) { Y.showCfg = !Y.showCfg; renderSistem(); }
    if (t.hasAttribute("data-c-reload")) { Y.info = null; loadSistem(); }
    if (t.hasAttribute("data-m-refresh")) { modelCtl?.refresh(true); }
  });
  $("#pgSistem").addEventListener("change", async (ev) => {
    const t = ev.target;
    if (t.id === "ySource") { Y.source = t.value; loadSistem(); return; }
    try {
      if (t.id === "sysGlobalModel") return await modelCtl?.setGlobal(t.value || null);
      if (t.id === "sysAsstModel") return await modelCtl?.setAssistant(t.value || null);
      if (t.dataset.profModel && t.dataset.prof) {
        await modelCtl?.setProfile(t.dataset.prof, { [t.dataset.profModel]: t.value || null });
      }
    } catch (e) { toast(e); }
  });
  $("#pgSistem").addEventListener("submit", async (ev) => {
    const f = ev.target.closest("#sysCustomModelForm");
    if (!f) return;
    ev.preventDefault();
    const data = Object.fromEntries(new FormData(f));
    const model = String(data.model ?? "").trim();
    if (!model) return;
    try {
      if (data.scope === "assistant") await modelCtl?.setAssistant(model);
      else await modelCtl?.setGlobal(model);
      f.elements.namedItem("model").value = "";
    } catch (e) { toast(e); }
  });
  $("#pgSistem").addEventListener("input", (ev) => { if (ev.target.id === "yQ") { Y.q = ev.target.value; Y._focusQ = true; renderSistem(); } });

  // ------------------------------------------------------------ API untuk app.js
  return {
    show(name, arg) {
      current = name;
      if (name === "beranda") {
        if (!B.data) renderBeranda();
        loadBeranda();
        clearInterval(berandaT);
        berandaT = setInterval(loadBeranda, 15_000);
      } else if (name === "chat") {
        $("#chatDot").hidden = true;
        chat.show(arg);
      } else if (name === "asisten") asisten.show(arg);
      else if (name === "sistem") {
        loadSistem();
        clearInterval(sysT);
        sysT = setInterval(() => {
          const a = document.activeElement;
          const editing = $("#pgSistem")?.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a?.tagName ?? "");
          if (!editing) loadSistem();
        }, 20_000);
      }
    },
    hide(name) {
      if (name === "beranda") clearInterval(berandaT);
      if (name === "chat") chat.hide();
      if (name === "asisten") asisten.hide();
      if (name === "sistem") clearInterval(sysT);
      if (current === name) current = "";
    },
    onModels() {
      chat.onModels?.();
      asisten.onModels?.();
      if (current === "sistem") syncSistemModels();
      if (current === "beranda") loadBeranda();
    },
    /** tombol khusus halaman; true = sudah ditangani */
    key(name, ev) {
      if (name === "chat") return chat.key(ev);
      return false;
    },
    /** event live (SSE proses serve): segarkan beranda/sistem dengan debounce */
    onEvent(e) {
      if (e.type === "tool.start" || e.type === "tool.end" || e.type === "llm.response") return;
      clearTimeout(evDebounce);
      evDebounce = setTimeout(() => {
        if (current === "beranda") loadBeranda();
        if (current === "sistem") {
          const a = document.activeElement;
          const editing = $("#pgSistem")?.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a?.tagName ?? "");
          if (!editing) loadSistem();
        }
      }, 1200);
    },
  };
}
