// Pralite — halaman Chat: semua sesi asisten (Telegram, terminal, dashboard), transkrip, pencarian,
// pantau live (polling ringan /api/chat/pulse — tiap detik selama asisten memproses), dan kirim pesan lewat
// outbox proses asisten. Pesan yang baru dikirim langsung tampil, disusul indikator "mengetik / menjalankan tool".
import { $, ago, api, CH_ICON, CH_LABEL, dayKey, dayTitle, esc, get, md, modelOptions, short, stamp, usd } from "./util.js";

const CHANNELS = [["", "semua"], ["telegram", "Telegram"], ["whatsapp", "WhatsApp"], ["whatsapp_group", "WA grup"], ["discord", "Discord"], ["cli", "terminal"], ["dashboard", "dashboard"]];
const VIA = { dashboard: "dari dashboard", discord: "dari Discord" };

export function createChatPage(root, { toast, onSeen, modelCtl, onToggleInspector }) {
  const C = {
    channel: localStorage.getItem("pralite.chat.channel") || "",
    q: "",
    sessions: [],
    results: null,
    cur: null, // id sesi | "web:new"
    t: null, // transkrip
    pulse: "",
    asst: null,
    focusAt: null,
    follow: null, // { chat, since } → setelah kirim, ikut sesi terbaru chat ini
    showTools: localStorage.getItem("pralite.chat.tools") !== "0",
    sending: false,
    pendingLocal: [], // { chat, text, at } — sudah dikirim, belum muncul di transkrip
    pulseInfo: null,
    err: null,
  };
  let timer = null;
  let active = false;
  let qT = null;
  let built = false;

  function build() {
    root.innerHTML = `<div class="chat">
      <aside class="chat-side">
        <div class="chat-tools">
          <label class="sr" for="chatQ">cari isi chat</label>
          <input id="chatQ" type="search" placeholder="cari isi chat…  (/)" autocomplete="off" />
          <div class="seg chat-ch" role="group" aria-label="channel">${CHANNELS.map(([v, l]) => `<button data-ch="${v}" aria-pressed="${C.channel === v}">${l}</button>`).join("")}</div>
          <button class="dashed" data-new-web>+ ngobrol dengan asisten dari sini</button>
        </div>
        <div class="chat-asst small" id="chatAsst"></div>
        <div class="chat-model" id="chatModelBox">
          <label class="muted small" for="chatAsstModel">model</label>
          <select id="chatAsstModel" title="model yang dipakai asisten (chat dashboard, terminal &amp; Telegram)"></select>
          <button type="button" class="icon" data-m-refresh aria-label="muat ulang daftar model" title="muat ulang daftar model">↻</button>
        </div>
        <div class="ses-list" id="sesList" role="list"></div>
      </aside>
      <section class="chat-main" id="chatMain" aria-live="polite"></section>
    </div>`;
    built = true;
    renderModel();
    $("#chatQ", root).addEventListener("input", (ev) => {
      clearTimeout(qT);
      qT = setTimeout(() => { C.q = ev.target.value.trim(); search(); }, 280);
    });
  }

  function renderModel() {
    const selEl = $("#chatAsstModel", root);
    if (!selEl || !modelCtl) return;
    const m = modelCtl.get();
    const cur = m?.assistant?.model ?? "";
    selEl.innerHTML = modelOptions(m, "otomatis (failover)", cur);
    selEl.value = cur;
    selEl.title = m?.assistant?.profileModel
      ? `model asisten (diatur lewat profile ${m.assistant.profile})`
      : "model yang dipakai asisten (chat dashboard, terminal & Telegram)";
  }

  // ------------------------------------------------------------- data
  async function loadList() {
    const follow = C.follow;
    const r = await get(`/api/chat/sessions?limit=300${C.channel ? `&channel=${C.channel}` : ""}`);
    C.sessions = r.sessions ?? [];
    C.found = r.found;
    if (follow && C.follow === follow) {
      // chat baru: tunggu sesi yang benar-benar baru dibuka, jangan ikut sesi lama yang baru saja ditutup
      const s = C.sessions.find((x) => x.chat_id === follow.chat && (follow.fresh ? x.started_at >= follow.since - 2000 : x.last_at >= follow.since - 5000));
      if (s && s.id !== C.cur) {
        C.cur = s.id;
        C.t = null;
        C.focusAt = null;
        C.follow = null;
        history.replaceState(null, "", `#/chat/${s.id}`);
      }
    }
    renderList();
  }

  async function loadAsst() {
    try {
      const r = await get("/api/channels");
      C.asst = { ...r.assistant, tg: r.channels.find((c) => c.id === "telegram") };
    } catch { C.asst = null; }
    renderAsst();
  }

  async function loadCur() {
    const id = C.cur;
    if (!id || id === "web:new") return;
    let transcript;
    try {
      transcript = await get(`/api/chat/sessions/${encodeURIComponent(id)}`);
    } catch (e) {
      transcript = { error: e.message };
    }
    if (C.cur !== id) return;
    C.t = transcript;
    renderMain();
  }

  async function search() {
    if (!C.q) { C.results = null; return renderList(); }
    try { C.results = await get(`/api/chat/search?q=${encodeURIComponent(C.q)}`); } catch (e) { C.results = []; toast(e); }
    renderList();
  }

  /** sedang menunggu balasan asisten → polling cepat */
  const waiting = () => C.pendingLocal.length > 0 || !!C.follow || !!C.t?.session?.busy || (C.pulseInfo?.pending ?? 0) > 0;
  function schedule() {
    clearTimeout(timer);
    if (!active) return;
    timer = setTimeout(async () => { await tick(); schedule(); }, waiting() ? 1000 : 4000);
  }

  async function tick(force = false) {
    try {
      const p = await get("/api/chat/pulse");
      C.pulseInfo = p;
      onSeen?.(p.lastMsg);
      if (!force && p.key === C.pulse) return;
      C.pulse = p.key;
      if (C.follow) {
        // Daftar sesi bisa memindah C.cur; ambil transkrip setelah ID tujuan diketahui.
        await loadList();
        await loadCur();
      } else {
        await Promise.all([loadList(), loadCur()]);
      }
    } catch {}
  }

  // ------------------------------------------------------------- render: daftar
  function renderAsst() {
    const el = $("#chatAsst", root);
    if (!el) return;
    const a = C.asst;
    if (!a) return (el.innerHTML = "");
    if (!a.found) return (el.innerHTML = `<span class="warn-t">DB asisten belum ada</span> — jalankan <code>pralite assistant</code>`);
    const tg = a.tg;
    el.innerHTML = `<span class="pill ${a.alive ? "ok" : "warn"}"><i></i>asisten ${a.alive ? "jalan" : "mati"}</span>
      <span class="pill ${tg?.status === "online" ? "ok" : tg?.status === "error" ? "err" : tg?.status === "not_configured" ? "" : "warn"}"><i></i>Telegram ${esc(tg?.status === "online" ? "online" : tg?.status === "not_configured" ? "belum diatur" : tg?.status ?? "—")}</span>
`;
  }

  function sesRow(s) {
    const icon = CH_ICON[s.channel] ?? "•";
    const prev = s.last ? `${s.last.role === "user" ? "" : "↳ "}${s.last.text}` : s.summary ?? "(kosong)";
    return `<button class="ses" role="listitem" data-ses="${esc(s.id)}" aria-current="${s.id === C.cur}">
      <span class="ses-top"><span class="ses-ic" title="${esc(CH_LABEL[s.channel] ?? s.channel)}">${icon}</span><strong class="ses-name">${esc(s.chat?.name ?? s.chat_id)}</strong>${s.open ? `<span class="tag ok">aktif</span>` : ""}<span class="ses-t">${stamp(s.last_at)}</span></span>
      <span class="ses-prev">${esc(prev.replace(/\s+/g, " ").slice(0, 120))}</span>
      <span class="ses-meta">${s.n} pesan${s.tokens ? ` · ${short(s.tokens)} tok` : ""}${s.cost ? ` · ${usd(s.cost)}` : ""}</span>
    </button>`;
  }

  function renderList() {
    const el = $("#sesList", root);
    if (!el) return;
    for (const b of root.querySelectorAll("[data-ch]")) b.setAttribute("aria-pressed", String(b.dataset.ch === C.channel));
    if (C.results) {
      el.innerHTML = C.results.length
        ? `<div class="lbl">${C.results.length} hasil untuk “${esc(C.q)}”</div>` +
          C.results
            .map((r) => `<button class="ses hit" data-ses="${esc(r.session_id)}" data-at="${r.at}">
              <span class="ses-top"><span class="ses-ic">${CH_ICON[r.channel] ?? "•"}</span><strong class="ses-name">${esc(r.chat?.name ?? "?")}</strong><span class="muted small">${r.role === "user" ? "kamu" : r.role === "assistant" ? "asisten" : esc(r.role)}</span><span class="ses-t">${stamp(r.at)}</span></span>
              <span class="ses-prev">${esc(r.snip).replace(/\u0001/g, "<mark>").replace(/\u0002/g, "</mark>")}</span>
            </button>`)
            .join("")
        : `<p class="muted small pad">Tidak ada yang cocok dengan “${esc(C.q)}”.</p>`;
      return;
    }
    if (!C.sessions.length) {
      el.innerHTML = `<p class="muted small pad">${C.found === false ? "Asisten belum pernah dijalankan." : "Belum ada sesi chat."}</p>`;
      return;
    }
    let html = "", day = "";
    for (const s of C.sessions) {
      const k = dayKey(s.last_at);
      if (k !== day) { day = k; html += `<div class="ses-day">${esc(dayTitle(s.last_at))}</div>`; }
      html += sesRow(s);
    }
    el.innerHTML = html;
  }

  // ------------------------------------------------------------- render: transkrip
  const toolLine = (t) => {
    let args = t.args;
    try { const o = JSON.parse(t.args); args = Object.entries(o).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · "); } catch {}
    const bad = t.result != null && /^(error|gagal|⚠)/i.test(t.result);
    return `<details class="tc ${bad ? "bad" : ""}"><summary><span class="k">⚙</span><b>${esc(t.name)}</b> <span class="muted">${esc(args.slice(0, 110))}</span><span class="r">${t.result == null ? "…" : bad ? "error" : "ok"}</span></summary>
      <div class="tc-b"><div class="lbl">argumen</div><pre>${esc(t.args)}</pre>${t.result != null ? `<div class="lbl">hasil</div><pre>${esc(t.result)}</pre>` : ""}</div></details>`;
  };

  function itemHtml(it) {
    const time = `<time title="${esc(new Date(it.at).toLocaleString("id-ID"))}">${new Date(it.at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</time>`;
    const cls = it.compacted ? " compacted" : "";
    if (it.kind === "user") return `<div class="bub-row me${cls}" data-at="${it.at}"><div class="bub user"><div class="bub-t">${esc(it.text).replace(/\n/g, "<br>")}</div><div class="bub-m">${it.via ? `<span class="via">${esc(VIA[it.via] ?? "dari " + it.via)} · </span>` : ""}${it.compacted ? `<span title="sudah diringkas; model tidak melihat pesan ini lagi">diringkas · </span>` : ""}${time}</div></div></div>`;
    if (it.kind === "assistant") {
      const tools = it.tools?.length ? (C.showTools ? `<div class="tcs">${it.tools.map(toolLine).join("")}</div>` : `<div class="tcs-min muted small">⚙ ${it.tools.map((t) => esc(t.name)).join(", ")}</div>`) : "";
      return `<div class="bub-row bot${cls}" data-at="${it.at}"><div class="bub asst">${tools}${it.text.trim() ? `<div class="bub-t">${md(it.text)}</div>` : ""}<div class="bub-m">${it.compacted ? "diringkas · " : ""}${time}</div></div></div>`;
    }
    if (it.kind === "summary") return `<div class="sum-card${cls}" data-at="${it.at}"><div class="lbl">RINGKASAN OTOMATIS · pesan #${esc(it.range ?? "")}</div>${md(it.text)}</div>`;
    if (it.kind === "notice") return `<div class="bub-row bot" data-at="${it.at}"><div class="bub asst kabar"><div class="bub-tag">kabar dari asisten</div><div class="bub-t">${md(it.text)}</div><div class="bub-m">${time}</div></div></div>`;
    if (it.kind === "action") return `<div class="bub-row bot" data-at="${it.at}"><div class="bub asst dlg-done"><div class="bub-t">${esc(it.text)}</div><div class="bub-m">tombol konfirmasi · ${time}</div></div></div>`;
    if (it.kind === "outbox") {
      const st = it.status === "failed" ? `<span class="err-t">gagal: ${esc(it.error ?? "")}</span>` : it.status === "done" ? "terkirim ✓" : it.status === "processing" ? "diproses asisten…" : "menunggu proses asisten…";
      return `<div class="bub-row me" data-at="${it.at}"><div class="bub user ob ${it.mode}"><div class="bub-tag">${it.mode === "send" ? "dikirim sebagai bot dari dashboard" : esc(VIA[it.via ?? "dashboard"] ?? "dari dashboard")}</div><div class="bub-t">${esc(it.text).replace(/\n/g, "<br>")}</div><div class="bub-m">${st} · ${time}</div></div></div>`;
    }
    return `<div class="bub-row bot" data-at="${it.at}"><div class="bub tool"><pre>${esc(it.text)}</pre></div></div>`;
  }

  function composer(chatId, channel) {
    const a = C.asst;
    const tg = channel === "telegram";
    const off = a && a.found && !a.alive;
    return `<form class="composer" data-chat="${esc(chatId)}">
      ${off ? `<p class="small warn-t">Proses asisten tidak jalan — pesan akan mengantre sampai <code>pralite assistant</code> hidup lagi.</p>` : ""}
      <div class="comp-row">
        <label class="sr" for="compText">pesan</label>
        <textarea id="compText" rows="1" placeholder="${tg ? "tanya asisten di chat ini (balasan juga masuk Telegram)…" : channel === "discord" ? "tanya asisten di chat ini (balasan juga masuk thread Discord)…" : "tulis pesan ke asisten…"}" required></textarea>
        ${tg ? `<label class="sr" for="compMode">mode</label><select id="compMode" title="tanya asisten: jadi pesan dari kamu, asisten membalas. kirim sebagai bot: teks dikirim apa adanya ke Telegram tanpa asisten"><option value="ask">tanya asisten</option><option value="send">kirim sebagai bot</option></select>` : ""}
        <button type="submit" class="primary" ${C.sending ? "disabled" : ""}>kirim ⏎</button>
      </div>
      ${C.err ? `<p class="small err-t comp-err" role="alert">gagal kirim: ${esc(C.err)}</p>` : ""}
      <p class="muted small comp-hint">Enter kirim · Shift+Enter baris baru · diproses proses asisten (riwayat & memori tetap utuh)</p>
    </form>`;
  }

  /** pesan lokal yang belum tercermin di transkrip + indikator asisten sedang bekerja */
  function liveTail(chatId, items = [], busy = false) {
    C.pendingLocal = C.pendingLocal.filter((p) => !items.some((i) => (i.kind === "user" || i.kind === "outbox") && i.text === p.text && i.at >= p.at - 5000));
    const mine = C.pendingLocal.filter((p) => p.chat === chatId);
    let html = mine
      .map((p) => `<div class="bub-row me pending"><div class="bub user"><div class="bub-t">${esc(p.text).replace(/\n/g, "<br>")}</div><div class="bub-m">terkirim · menunggu asisten</div></div></div>`)
      .join("");
    if (busy || mine.length) {
      const lastA = [...items].reverse().find((i) => i.kind === "assistant");
      const runningTool = lastA?.tools?.find((t) => t.result == null);
      const queued = items.some((i) => i.kind === "outbox" && i.status === "pending") || (mine.length && !busy);
      const dead = C.asst && C.asst.found && !C.asst.alive;
      const label = runningTool ? `menjalankan ${runningTool.name}…` : dead ? "proses asisten mati — pesan menunggu sampai pralite assistant hidup lagi" : queued ? "menunggu diambil asisten…" : "asisten sedang mengetik…";
      html += `<div class="bub-row bot typing-row" aria-live="polite"><div class="bub asst typing"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="muted small">${esc(label)}</span></div></div>`;
    }
    return html;
  }

  /** delegasi yang menunggu tombol konfirmasi (worker dengan akses shell) — tombolnya langsung di chat ini */
  function confirmCard(d) {
    const busy = C.dlgBusy?.has(d.id);
    return `<div class="bub-row bot"><div class="bub asst dlg-card">
      <div class="lbl">🔐 KONFIRMASI DELEGASI</div>
      <strong>${esc(d.title)}</strong>
      <div class="muted small">workspace ${esc(d.workspace)} · worker ${esc(d.profile)} · bisa menjalankan perintah shell</div>
      ${d.criteria ? `<div class="dlg-crit">${md(d.criteria)}</div>` : ""}
      ${d.check_cmd ? `<div class="small">perintah cek (dijalankan sebagai shell): <code>${esc(d.check_cmd)}</code></div>` : ""}
      <div class="dlg-act"><button class="primary" data-dlg="ok:${esc(d.id)}" ${busy ? "disabled" : ""}>✅ Jalankan</button><button data-dlg="no:${esc(d.id)}" ${busy ? "disabled" : ""}>❌ Batal</button>${busy ? `<span class="muted small">diproses…</span>` : ""}</div>
    </div></div>`;
  }

  /** pertanyaan agen dari pekerjaan yang didelegasikan lewat chat ini — dijawab langsung di sini */
  function questionCard(q) {
    const busy = C.qaBusy?.has(q.goal_id);
    const opts = (q.options ?? []).map((o, i) => `<button class="primary" data-qa="${esc(q.goal_id)}:${i}" ${busy ? "disabled" : ""}>${esc(o)}</button>`).join("");
    return `<div class="bub-row bot"><div class="bub asst dlg-card qa-card">
      <div class="lbl">❓ AGEN BUTUH JAWABANMU</div>
      <strong>${esc(q.title)}</strong>
      <div class="muted small">workspace ${esc(q.workspace)}</div>
      <div class="dlg-crit">${md(q.text)}</div>
      ${opts ? `<div class="dlg-act">${opts}${busy ? `<span class="muted small">diproses…</span>` : ""}</div>` : ""}
      <div class="muted small">${opts ? "Pilih salah satu, atau b" : "B"}alas di kotak bawah — jawabanmu diteruskan ke agen dan pekerjaannya lanjut.</div>
    </div></div>`;
  }

  function renderMain() {
    const el = $("#chatMain", root);
    if (!el) return;
    root.querySelector(".chat")?.classList.toggle("has-sel", !!C.cur);
    if (C.cur === "web:new") {
      el.innerHTML = `<div class="chat-h"><button class="link back" data-back>←</button><div><strong>${CH_ICON.dashboard} ngobrol dari dashboard</strong><div class="muted small">sesi baru dengan asisten — sama seperti chat Telegram, tapi balasannya hanya di sini</div></div><span class="right chat-h-a"><button data-toggle-insp title="buka/tutup workspace inspector (\\)">inspector</button></span></div>
        <div class="chat-scroll">${C.pendingLocal.some((p) => p.chat === "web") ? liveTail("web") : `<div class="chat-empty muted">Tulis pesan di bawah. Asisten bisa bikin reminder, todo, catatan, dan delegasi seperti biasa.</div>`}</div>${composer("web", "dashboard")}`;
      const sc0 = $(".chat-scroll", el);
      sc0.scrollTop = sc0.scrollHeight;
      return;
    }
    if (!C.cur || !C.t) {
      el.innerHTML = `<div class="chat-empty-main"><h2>Chat asisten</h2><p class="muted">Pilih sesi di kiri untuk membaca transkripnya. Sesi aktif diperbarui otomatis.</p><p class="muted small">Pintasan: <kbd>/</kbd> cari · <kbd>j</kbd>/<kbd>k</kbd> sesi berikut/sebelumnya</p></div>`;
      return;
    }
    if (C.t.error) { el.innerHTML = `<p class="err-msg pad">${esc(C.t.error)}</p>`; return; }
    const { session: s, items, neighbors } = C.t;
    const sc = $(".chat-scroll", el);
    const atBottom = !sc || sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
    const sameSes = el.dataset.ses === s.id;
    const keep = sc?.scrollTop ?? 0;

    let body = "", day = "";
    if (s.summary && !s.open) body += `<div class="sum-card top"><div class="lbl">RINGKASAN SESI</div>${md(s.summary)}</div>`;
    for (const it of items) {
      const k = dayKey(it.at);
      if (k !== day) { day = k; body += `<div class="day-sep"><span>${esc(dayTitle(it.at))}</span></div>`; }
      body += itemHtml(it);
    }
    if (!items.length) body += `<div class="chat-empty muted">Sesi ini belum punya pesan.</div>`;
    if (!s.open) body += `<div class="day-sep end"><span>sesi ditutup ${esc(stamp(s.closed_at))} · ${esc(s.close_reason ?? "")}</span></div>`;
    body += liveTail(s.chat_id, items, s.busy);
    body += (C.t.confirm ?? []).map(confirmCard).join("");
    body += (C.t.questions ?? []).map(questionCard).join("");

    el.dataset.ses = s.id;
    const draft = $("#compText", el);
    const draftText = draft?.value ?? "";
    const draftFocus = document.activeElement === draft;
    el.innerHTML = `<div class="chat-h">
        <button class="link back" data-back aria-label="kembali ke daftar">←</button>
        <div class="chat-h-t"><strong>${CH_ICON[s.channel] ?? "•"} ${esc(s.chat?.name ?? s.chat_id)}</strong>${s.chat?.username ? ` <span class="muted">@${esc(s.chat.username)}</span>` : ""} ${s.open ? `<span class="tag ok">aktif</span>` : `<span class="tag">ditutup</span>`}
          <div class="muted small">${esc(CH_LABEL[s.channel] ?? s.channel)} · chat ${esc(s.chat_id)} · mulai ${esc(stamp(s.started_at))} · aktif ${esc(ago(s.last_at))} · ${s.calls} panggilan · ${short(s.tokens)} tok · ${usd(s.cost)}</div></div>
        <span class="right chat-h-a">
          <button class="icon" data-nav="${esc(neighbors.prev ?? "")}" ${neighbors.prev ? "" : "disabled"} title="sesi sebelumnya di chat ini">‹</button>
          <button class="icon" data-nav="${esc(neighbors.next ?? "")}" ${neighbors.next ? "" : "disabled"} title="sesi berikutnya di chat ini">›</button>
          <button data-tools aria-pressed="${C.showTools}" title="tampilkan detail panggilan tool">tool</button>
          <button data-toggle-insp title="buka/tutup workspace inspector (\\)">inspector</button>
        </span>
      </div>
      <div class="chat-scroll">${body}</div>
      ${composer(s.chat_id, s.channel)}`;
    const nta = $("#compText", el);
    if (nta && draftText && sameSes) { nta.value = draftText; nta.style.height = `${Math.min(200, nta.scrollHeight)}px`; }
    if (nta && draftFocus) nta.focus();
    const nsc = $(".chat-scroll", el);
    if (C.focusAt) {
      const rows = [...nsc.querySelectorAll("[data-at]")];
      const best = rows.reduce((b, r) => (Math.abs(Number(r.dataset.at) - C.focusAt) < Math.abs(Number(b?.dataset.at ?? 1e18) - C.focusAt) ? r : b), null);
      if (best) { best.scrollIntoView({ block: "center" }); best.classList.add("flash"); }
      C.focusAt = null;
    } else if (!sameSes || atBottom) nsc.scrollTop = nsc.scrollHeight;
    else nsc.scrollTop = keep;
  }

  // ------------------------------------------------------------- interaksi
  root.addEventListener("click", async (ev) => {
    const t = ev.target.closest("button");
    if (!t) return;
    const d = t.dataset;
    try {
      if (d.ses) {
        C.focusAt = d.at ? Number(d.at) : null;
        C.follow = null;
        if (d.ses === C.cur) { await loadCur(); return; }
        location.hash = `#/chat/${encodeURIComponent(d.ses)}`;
        return;
      }
      if (d.ch !== undefined) { C.channel = d.ch; localStorage.setItem("pralite.chat.channel", d.ch); return loadList(); }
      if (t.hasAttribute("data-new-web")) { location.hash = "#/chat/web:new"; return; }
      if (d.qa && C.t?.session) {
        const gid = d.qa.slice(0, d.qa.lastIndexOf(":"));
        (C.qaBusy ??= new Set()).add(gid);
        renderMain();
        try {
          await api("/api/chat/send", { chat_id: C.t.session.chat_id, mode: "action", text: `qa:${d.qa}` });
        } finally {
          setTimeout(() => { C.qaBusy.delete(gid); renderMain(); }, 4000);
        }
        return;
      }
      if (d.dlg && C.t?.session) {
        const id = d.dlg.slice(3);
        (C.dlgBusy ??= new Set()).add(id);
        renderMain();
        try {
          await api("/api/chat/send", { chat_id: C.t.session.chat_id, mode: "action", text: `dlg:${d.dlg}` });
        } catch (e) {
          toast(e);
        } finally {
          setTimeout(() => { C.dlgBusy.delete(id); renderMain(); }, 4000);
          await tick(true);
          schedule();
        }
        return;
      }
      if (t.hasAttribute("data-back")) { location.hash = "#/chat"; return; }
      if (d.nav) { location.hash = `#/chat/${encodeURIComponent(d.nav)}`; return; }
      if (t.hasAttribute("data-tools")) { C.showTools = !C.showTools; localStorage.setItem("pralite.chat.tools", C.showTools ? "1" : "0"); return renderMain(); }
      if (t.hasAttribute("data-m-refresh")) { await modelCtl?.refresh(true); return; }
      if (t.hasAttribute("data-toggle-insp")) { onToggleInspector?.(); return; }
    } catch (e) { toast(e); }
  });
  root.addEventListener("change", async (ev) => {
    if (ev.target.id === "chatAsstModel") {
      try { await modelCtl?.setAssistant(ev.target.value || null); } catch (e) { toast(e); }
    }
  });

  root.addEventListener("submit", async (ev) => {
    const f = ev.target.closest(".composer");
    if (!f) return;
    ev.preventDefault();
    const ta = $("#compText", f);
    const txt = ta.value.trim();
    if (!txt || C.sending) return;
    C.sending = true;
    C.err = null;
    const chat = f.dataset.chat;
    const mode = $("#compMode", f)?.value ?? "ask";
    // tombol "chat baru" → sesi baru sungguhan (sesi dashboard lama ditutup dulu), bukan menyambung yang lama
    const fresh = C.cur === "web:new" && mode === "ask";
    const local = { chat, text: txt, at: Date.now() };
    if (mode === "ask") C.pendingLocal.push(local);
    ta.value = "";
    ta.style.height = "auto";
    renderMain();
    try {
      const row = await api("/api/chat/send", { chat_id: chat, mode, text: txt, fresh });
      // jam server (bukan jam browser): sesi baru dimulai setelah baris outbox ini dibuat
      C.follow = mode === "ask" ? { chat, since: fresh && row?.created_at ? row.created_at : local.at, fresh } : null;
      await tick(true);
    } catch (e) {
      C.pendingLocal = C.pendingLocal.filter((p) => p !== local);
      C.err = e.message;
      renderMain();
      const again = $("#compText", root);
      if (again) { again.value = txt; again.focus(); }
    } finally {
      C.sending = false;
      schedule();
    }
  });

  root.addEventListener("keydown", (ev) => {
    if (ev.target.id === "compText" && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      ev.target.closest("form").requestSubmit();
    }
  });
  root.addEventListener("input", (ev) => {
    if (ev.target.id === "compText") { ev.target.style.height = "auto"; ev.target.style.height = `${Math.min(200, ev.target.scrollHeight)}px`; }
  });

  /** j/k pindah sesi, / fokus cari (dipanggil dari keydown global saat halaman chat aktif) */
  function key(ev) {
    if (ev.key === "/") { ev.preventDefault(); $("#chatQ", root)?.focus(); return true; }
    if (ev.key === "j" || ev.key === "k") {
      const ids = C.sessions.map((s) => s.id);
      if (!ids.length) return true;
      const i = ids.indexOf(C.cur);
      const n = ev.key === "j" ? Math.min(ids.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
      location.hash = `#/chat/${encodeURIComponent(ids[n])}`;
      return true;
    }
    return false;
  }

  return {
    async show(arg) {
      if (!built) build();
      const next = arg || null;
      if (next !== C.cur) { C.cur = next; C.t = null; C.follow = null; C.err = null; }
      renderModel();
      renderList();
      renderMain();
      active = true;
      loadAsst();
      await tick(true);
      schedule();
    },
    hide() { active = false; clearTimeout(timer); timer = null; C.follow = null; },
    onModels: renderModel,
    key,
  };
}
