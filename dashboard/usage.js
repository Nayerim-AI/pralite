// Pralite — halaman "pemakaian" (token, biaya, riwayat per model) & blok "koneksi" di halaman sistem.
// Data: /api/usage/report, /api/usage/quota, /api/usage/runs, /api/usage/runs/:source/:id, /api/channels, /api/channels/sessions/:id

const fmt = new Intl.NumberFormat("id-ID");
const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(".", ",") + " jt" : n >= 1e3 ? Math.round(n / 1e3) + "rb" : String(Math.round(n)));
const usd = (n) => (!n ? "$0" : n >= 1 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(4)}`);
const tot = (x) => x.tin + x.tout + x.tcr + x.tcw;
const pct = (x) => `${Math.round(x * 100)}%`;
const ago = (ms) => {
  if (!ms) return "—";
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return `${s} dtk lalu`;
  if (s < 3600) return `${Math.round(s / 60)} mnt lalu`;
  if (s < 86400) return `${Math.round(s / 3600)} jam lalu`;
  return `${Math.round(s / 86400)} hari lalu`;
};
const dt = (v) => {
  const d = typeof v === "number" ? new Date(v) : new Date(v);
  return d.toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};
const dayLabel = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short" });

// warna mengikuti model (bukan peringkat): slot dibagikan sekali lalu diingat
const SLOTS = 7;
let slotMap = {};
try { slotMap = JSON.parse(localStorage.getItem("pralite.usage.slots") || "{}"); } catch {}
function slotOf(key) {
  if (slotMap[key] != null) return slotMap[key];
  const used = new Set(Object.values(slotMap));
  let s = 0;
  while (used.has(s) && s < SLOTS) s++;
  slotMap[key] = s < SLOTS ? s : SLOTS; // SLOTS = "lainnya"
  try { localStorage.setItem("pralite.usage.slots", JSON.stringify(slotMap)); } catch {}
  return slotMap[key];
}
const colorOf = (key) => `var(--series-${slotOf(key) + 1})`;

const CH_ICON = { dashboard: "▣", telegram: "✈", whatsapp: "✆", whatsapp_group: "✆", discord: "◆", cli: "›_" };
const ST_LABEL = { online: "online", offline: "offline", error: "error", not_configured: "belum diatur", idle: "siap" };
const ST_CLASS = { online: "ok", offline: "warn", error: "err", not_configured: "", idle: "" };
const KIND_LABEL = { chat: "chat asisten", work: "kerja (bead)", plan: "rencana", review: "review", followup: "follow-up", heartbeat: "heartbeat", "-": "lainnya" };
const PURPOSE_LABEL = { main: "", compact: "kompaksi", session_summary: "ringkasan sesi", legacy: "data lama", group_digest: "rangkuman grup", group_ask: "tanya isi grup", group_day: "ringkasan harian grup", group_image: "gambar grup" };
const GMODE_LABEL = { active: "aktif — jawab kalau di-mention", observe: "observe — diam, mencatat", off: "mati — diabaikan, tidak dicatat" };
const GMODE_SHORT = { active: "aktif", observe: "observe", off: "mati" };

export function createUsageController({ get, api, esc, toast }) {
  const U = { days: Number(localStorage.getItem("pralite.usage.days") || 7), source: "all", metric: "tokens", tab: "ringkasan", model: "" };
  let report = null;
  let runs = [];
  let quota = null; // sisa kuota per provider (dibaca dari providernya, jadi dimuat terpisah supaya halaman tidak menunggu)
  const dlg = document.getElementById("usagePage");
  const cdlg = document.getElementById("connPage");
  const shown = (el) => !el.closest(".hidden") && !el.classList.contains("hidden");
  const tdlg = document.getElementById("detailDlg");

  // ---------------------------------------------------------------- pemakaian
  async function openUsage() {
    await loadUsage();
  }

  async function loadUsage() {
    const body = dlg.querySelector(".u-body");
    body.setAttribute("aria-busy", "true");
    get("/api/usage/quota").then((r) => {
      quota = r.providers ?? [];
      const box = dlg.querySelector(".u-quota");
      if (box) box.outerHTML = quotaHtml();
    }, () => {});
    try {
      const q = `days=${U.days}&source=${encodeURIComponent(U.source)}`;
      [report, runs] = await Promise.all([get(`/api/usage/report?${q}`), get(`/api/usage/runs?${q}&limit=200`)]);
      if (report.error) throw new Error(report.error);
      renderUsage();
    } catch (e) {
      body.innerHTML = `<p class="err-msg">gagal memuat: ${esc(e.message)}</p>`;
      toast?.(e);
    } finally {
      body.removeAttribute("aria-busy");
    }
  }

  function filters() {
    const srcOpts = [`<option value="all">semua sumber</option>`, ...(report?.sources ?? []).map((s) => `<option value="${esc(s.id)}" ${s.id === U.source ? "selected" : ""}>${esc(s.label)}${s.error ? " ⚠" : ""}</option>`)];
    return `<div class="u-filters">
      <div class="seg" role="group" aria-label="rentang waktu">${[1, 7, 30, 90].map((d) => `<button data-u-days="${d}" aria-pressed="${U.days === d}">${d === 1 ? "24 jam" : `${d} hari`}</button>`).join("")}</div>
      <label class="sr" for="uSource">sumber</label><select id="uSource">${srcOpts.join("")}</select>
      <div class="seg" role="tablist" aria-label="tampilan">${["ringkasan", "riwayat"].map((t) => `<button role="tab" data-u-tab="${t}" aria-selected="${U.tab === t}">${t}</button>`).join("")}</div>
      <button class="icon" data-u-reload title="muat ulang" aria-label="muat ulang">↻</button>
    </div>`;
  }

  function renderUsage() {
    const body = dlg.querySelector(".u-body");
    body.innerHTML = filters() + (U.tab === "ringkasan" ? summaryHtml() : historyHtml());
    dlg.querySelector("#uSource").onchange = (ev) => { U.source = ev.target.value; loadUsage(); };
    const um = dlg.querySelector("#uModel");
    if (um) um.onchange = (ev) => { U.model = ev.target.value; renderUsage(); };
  }

  function quotaHtml() {
    if (!quota?.length) return `<div class="u-quota"></div>`;
    const meter = (m) => {
      const left = 100 - m.used;
      return `<div class="u-q ${left <= 0 ? "err" : left <= 20 ? "warn" : ""}"><div class="u-q-h"><span>${esc(m.label)}</span><b>${left <= 0 ? "habis" : `sisa ${left}%`}</b></div>
        <div class="u-q-bar" role="meter" aria-label="${esc(m.label)} terpakai" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${m.used}"><i style="width:${m.used}%"></i></div>
        ${m.resetsAt ? `<div class="u-q-s">reset ${dt(m.resetsAt)}</div>` : ""}</div>`;
    };
    return `<div class="u-quota"><div class="lbl">SISA KUOTA</div><div class="u-tiles">${quota.map((q) => `<div class="u-tile"><div class="l">${esc(q.name)}</div>${q.meters.map(meter).join("")}
      ${q.note ? `<div class="s">${esc(q.note)}</div>` : ""}${q.error ? `<div class="s u-q-err">⚠ ${esc(q.error)}</div>` : ""}${q.pausedUntil ? `<div class="s u-q-err">⏸ tidak dipakai sampai ${dt(q.pausedUntil)} (login ditolak atau batasnya tercapai)</div>` : ""}</div>`).join("")}</div></div>`;
  }

  function summaryHtml() {
    const r = report;
    const t = r.totals;
    if (!t.calls) return `${quotaHtml()}<p class="muted u-empty">Belum ada panggilan model dalam ${r.days === 1 ? "24 jam" : `${r.days} hari`} terakhir.</p>`;
    const tiles = [
      ["total token", short(tot(t)), `${fmt.format(t.calls)} panggilan · ${fmt.format(t.runs)} run`],
      ["cache hit", pct(t.hitRate), `baca ${short(t.tcr)} · tulis ${short(t.tcw)}`],
      ["hemat dari cache", usd(t.savings), "dibanding tanpa prompt caching"],
      ["biaya ditagih", usd(t.costBilled), "provider bayar per token"],
      ["langganan (setara API)", usd(t.costSubscription), "ChatGPT, Claude Code, OpenCode Go, Ollama"],
      ["latensi rata-rata", t.avgLatencyMs ? `${(t.avgLatencyMs / 1000).toFixed(1)} dtk` : "—", "per panggilan"],
    ];
    return `${quotaHtml()}<div class="u-tiles">${tiles.map(([l, v, s]) => `<div class="u-tile"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join("")}</div>
      ${chartHtml()}
      <div class="lbl">PER MODEL</div>
      ${modelTable()}
      <div class="u-cols">
        <div><div class="lbl">PER JENIS PEKERJAAN</div>${kindTable()}</div>
        <div><div class="lbl">PER SUMBER</div>${sourceTable()}</div>
      </div>
      <p class="muted small">Biaya provider langganan dihitung dengan harga API (tabel <code>pricing</code> di config, atau yang dilaporkan providernya) supaya bisa dibandingkan; uang yang benar-benar keluar hanya "biaya ditagih". Hari dihitung di zona waktu ${esc(r.tz ?? "server")}.</p>`;
  }

  function chartHtml() {
    const r = report;
    const days = r.dayList;
    const keys = [...new Set(r.byModel.map((m) => `${m.provider}/${m.model}`))];
    const val = (d) => (U.metric === "cost" ? d.cost : d.tokens);
    const per = new Map(days.map((d) => [d, []]));
    for (const d of r.daily) per.get(d.day)?.push(d);
    const totals = days.map((d) => (per.get(d) ?? []).reduce((s, x) => s + val(x), 0));
    const max = Math.max(...totals, 0);
    const W = 760, H = 200, PL = 52, PB = 22, PT = 8;
    const iw = W - PL - 8, ih = H - PB - PT;
    const bw = Math.max(2, Math.min(36, iw / days.length - 4));
    const step = iw / days.length;
    const nice = (v) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p) * p; };
    const top = nice(max);
    const y = (v) => PT + ih - (v / top) * ih;
    const fmtV = (v) => (U.metric === "cost" ? usd(v) : short(v));
    const grid = [0, 0.5, 1].map((f) => `<line x1="${PL}" x2="${W - 8}" y1="${y(top * f)}" y2="${y(top * f)}" class="u-grid"/><text x="${PL - 6}" y="${y(top * f) + 4}" class="u-ax" text-anchor="end">${fmtV(top * f)}</text>`).join("");
    const every = Math.ceil(days.length / 10);
    let bars = "";
    days.forEach((d, i) => {
      const x = PL + i * step + (step - bw) / 2;
      let acc = 0;
      const segs = (per.get(d) ?? []).slice().sort((a, b) => slotOf(a.key) - slotOf(b.key));
      segs.forEach((s, j) => {
        const v = val(s);
        if (v <= 0) return;
        const y0 = y(acc), y1 = y(acc + v);
        const h = Math.max(1, y0 - y1 - (j ? 2 : 0));
        const isTop = j === segs.length - 1;
        bars += `<rect x="${x}" y="${y1}" width="${bw}" height="${h}" rx="${isTop ? Math.min(4, bw / 2) : 0}" fill="${colorOf(s.key)}"/>`;
        acc += v;
      });
      const tip = [`${dayLabel(d)} — ${fmtV(totals[i])}`, ...segs.map((s) => `${s.key}: ${fmtV(val(s))} · ${s.calls}×`)].join("\n");
      bars += `<rect x="${PL + i * step}" y="${PT}" width="${step}" height="${ih}" class="u-hit" data-tip="${esc(tip)}"></rect>`;
      if (i % every === 0 || i === days.length - 1) bars += `<text x="${x + bw / 2}" y="${H - 6}" class="u-ax" text-anchor="middle">${dayLabel(d)}</text>`;
    });
    const legend = keys.map((k) => `<span class="u-leg"><i style="background:${colorOf(k)}"></i>${esc(k)}</span>`).join("");
    return `<div class="u-chart">
      <div class="u-chart-h"><strong>${U.metric === "cost" ? "Biaya" : "Token"} per hari, per model</strong>
        <div class="seg" role="group" aria-label="ukuran"><button data-u-metric="tokens" aria-pressed="${U.metric === "tokens"}">token</button><button data-u-metric="cost" aria-pressed="${U.metric === "cost"}">biaya</button></div></div>
      ${keys.length > 1 ? `<div class="u-legend">${legend}</div>` : ""}
      <div class="u-scroll"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${U.metric === "cost" ? "biaya" : "token"} per hari per model" class="u-svg">${grid}${bars}</svg></div>
      <div class="u-tip" hidden></div>
    </div>`;
  }

  function modelTable() {
    return `<div class="u-scroll"><table class="u-table"><thead><tr><th>model</th><th class="r">panggilan</th><th class="r">input</th><th class="r">cache baca</th><th class="r">cache tulis</th><th class="r">output</th><th class="r">hit</th><th class="r">hemat</th><th class="r">biaya</th><th>terakhir</th><th></th></tr></thead><tbody>${report.byModel
      .map((m) => {
        const key = `${m.provider}/${m.model}`;
        return `<tr><td><i class="u-sw" style="background:${colorOf(key)}"></i>${esc(key)}${m.subscription ? ` <span class="tag">langganan</span>` : ""}${m.priced ? "" : ` <span class="tag warn" title="tambahkan harga di config pricing">tanpa harga</span>`}</td><td class="r">${fmt.format(m.calls)}</td><td class="r">${short(m.tin)}</td><td class="r">${short(m.tcr)}</td><td class="r">${short(m.tcw)}</td><td class="r">${short(m.tout)}</td><td class="r">${pct(m.hitRate)}</td><td class="r">${usd(m.savings)}</td><td class="r">${usd(m.cost)}</td><td class="muted">${dt(m.lastAt)}</td><td><button class="link" data-u-model="${esc(key)}" title="lihat riwayat model ini">riwayat →</button></td></tr>`;
      })
      .join("")}</tbody></table></div>`;
  }

  function kindTable() {
    return `<table class="u-table"><thead><tr><th>jenis</th><th class="r">panggilan</th><th class="r">token</th><th class="r">biaya</th></tr></thead><tbody>${report.byKind
      .map((k) => `<tr><td>${esc(KIND_LABEL[k.kind] ?? k.kind)}${PURPOSE_LABEL[k.purpose] ? ` <span class="muted">· ${PURPOSE_LABEL[k.purpose]}</span>` : ""}</td><td class="r">${fmt.format(k.calls)}</td><td class="r">${short(k.tokens)}</td><td class="r">${usd(k.cost)}</td></tr>`)
      .join("")}</tbody></table>`;
  }

  function sourceTable() {
    return `<table class="u-table"><thead><tr><th>sumber</th><th class="r">panggilan</th><th class="r">token</th><th class="r">biaya</th></tr></thead><tbody>${report.sources
      .map((s) => `<tr title="${esc(s.error ?? "")}"><td>${esc(s.label)}${s.error ? ` <span class="tag warn">⚠ tidak terbaca</span>` : ""}</td><td class="r">${fmt.format(s.calls)}</td><td class="r">${short(s.tokens)}</td><td class="r">${usd(s.cost)}</td></tr>`)
      .join("")}</tbody></table>`;
  }

  function historyHtml() {
    const list = U.model ? runs.filter((x) => `${x.provider}/${x.model}` === U.model) : runs;
    const models = [...new Set(runs.map((x) => `${x.provider}/${x.model}`))];
    const head = `<div class="u-filters"><label class="sr" for="uModel">model</label>
      <select id="uModel"><option value="">semua model</option>${models.map((m) => `<option ${m === U.model ? "selected" : ""}>${esc(m)}</option>`).join("")}</select>
      <span class="muted small">${list.length} run · klik baris untuk detail panggilan & transkrip</span></div>`;
    if (!list.length) return head + `<p class="muted u-empty">Tidak ada run di rentang ini.</p>`;
    return head + `<div class="u-scroll"><table class="u-table u-runs"><thead><tr><th>terakhir</th><th>sumber</th><th>jenis</th><th>keterangan</th><th>model</th><th class="r">panggilan</th><th class="r">token</th><th class="r">hit</th><th class="r">biaya</th></tr></thead><tbody>${list
      .map((x) => {
        const inp = x.tin + x.tcr + x.tcw;
        const what = x.goal_title ? esc(x.goal_title) + (x.bead_id ? ` <span class="muted">${esc(x.bead_id)}</span>` : "") : x.channel ? `sesi ${esc(x.channel)}` : "—";
        return `<tr data-u-run="${esc(x.source)}|${esc(x.id)}" tabindex="0"><td class="muted">${dt(x.last_at)}</td><td>${esc(x.source.replace(/^ws:/, ""))}</td><td>${esc(KIND_LABEL[x.kind] ?? x.kind)}</td><td class="u-what">${what}</td><td><i class="u-sw" style="background:${colorOf(`${x.provider}/${x.model}`)}"></i>${esc(x.model ?? "—")}</td><td class="r">${x.calls}</td><td class="r">${short(tot(x))}</td><td class="r">${inp ? pct(x.tcr / inp) : "—"}</td><td class="r">${usd(x.cost)}${x.subscription ? "*" : ""}</td></tr>`;
      })
      .join("")}</tbody></table></div><p class="muted small">* langganan: setara harga API</p>`;
  }

  async function openRunDetail(source, id) {
    const r = await get(`/api/usage/runs/${encodeURIComponent(source)}/${encodeURIComponent(id)}`);
    showDetail(`run ${id} · ${source.replace(/^ws:/, "")}`, r.calls, r.messages);
  }

  function callsTable(calls) {
    if (!calls?.length) return "";
    return `<div class="lbl">PANGGILAN MODEL</div><div class="u-scroll"><table class="u-table"><thead><tr><th>waktu</th><th>tujuan</th><th>model</th><th class="r">input</th><th class="r">cache baca</th><th class="r">cache tulis</th><th class="r">output</th><th class="r">dtk</th><th class="r">biaya</th></tr></thead><tbody>${calls
      .map((c) => `<tr><td class="muted">${dt(c.ts)}</td><td>${esc(PURPOSE_LABEL[c.purpose] || "utama")}</td><td>${esc(`${c.provider}/${c.model}`)}</td><td class="r">${short(c.tin)}</td><td class="r">${short(c.tcr)}</td><td class="r">${short(c.tcw)}</td><td class="r">${short(c.tout)}</td><td class="r">${c.latency_ms ? (c.latency_ms / 1000).toFixed(1) : "—"}</td><td class="r">${usd(c.cost)}</td></tr>`)
      .join("")}</tbody></table></div>`;
  }

  function msgsHtml(msgs) {
    return msgs
      .map((m) => {
        const b = m.body;
        const txt = b.role === "assistant" ? `${b.content ?? ""}${b.toolCalls?.length ? `\n→ ${b.toolCalls.map((c) => `${c.name}(${c.args})`).join("\n→ ")}` : ""}` : b.content;
        return `<div class="msg ${b.role} ${m.compacted ? "compacted" : ""}"><span class="who">${b.role}${b.name ? " · " + esc(b.name) : ""}${m.summary_of ? ` · ringkasan #${m.summary_of}` : ""} <span class="muted">${dt(m.created_at)}</span></span>\n${esc(String(txt ?? "").slice(0, 6000))}</div>`;
      })
      .join("");
  }

  function showDetail(title, calls, msgs, extra = "") {
    tdlg.querySelector(".d-title").textContent = title;
    tdlg.querySelector(".transcript").innerHTML = extra + callsTable(calls) + `<div class="lbl">TRANSKRIP</div>` + (msgs.length ? msgsHtml(msgs) : `<p class="muted">kosong</p>`);
    if (!tdlg.open) tdlg.showModal();
  }

  // ---------------------------------------------------------------- koneksi
  async function openConn() {
    await loadConn();
  }

  async function loadConn() {
    const body = cdlg.querySelector(".c-body");
    try {
      const r = await get("/api/channels");
      if (r.error) throw new Error(r.error);
      const open = body.querySelector("details.c-groups:not(.c-limits):not(.c-aspri):not(.c-allow)")?.open;
      const openLim = body.querySelector("details.c-limits")?.open;
      const openAspri = body.querySelector("details.c-aspri")?.open;
      const openAllow = body.querySelector("details.c-allow")?.open;
      if (body.querySelector("select[data-wa-group]:focus, input[data-wa-limit]:focus, input[data-wa-group-limit]:focus, input[data-wa-meta-alias]:focus, input[data-wa-meta-role]:focus, input[data-wa-meta-aliases]:focus, input[data-wa-aspri]:focus, select[data-wa-aspri]:focus, input[data-wa-aspri-user]:focus, input[data-wa-allow]:focus, input[data-stt]:focus")) return; // jangan ganggu yang sedang mengisi
      body.innerHTML = connHtml(r);
      if (open) body.querySelector("details.c-groups:not(.c-limits):not(.c-aspri):not(.c-allow)")?.setAttribute("open", "");
      if (openLim) body.querySelector("details.c-limits")?.setAttribute("open", "");
      if (openAspri) body.querySelector("details.c-aspri")?.setAttribute("open", "");
      if (openAllow) body.querySelector("details.c-allow")?.setAttribute("open", "");
    } catch (e) {
      body.innerHTML = `<p class="err-msg">gagal memuat: ${esc(e.message)}</p>`;
    }
  }

  const LIMIT_LABEL = {
    groupDigestPerDay: ["Jatah chat pribadi anggota grup /orang/hari", "tanya/rangkuman lewat DM; 0 = anggota tidak bisa pakai"],
    groupActivePerDay: ["Jatah tanya di grup aktif /grup/hari", "mention/reply di grup; 0 = tanpa batas; bisa beda per grup di daftar grup"],
  };
  function limitsHtml(limits) {
    const rows = Object.entries(LIMIT_LABEL)
      .filter(([k]) => limits[k])
      .map(([k, [label, hint]]) => {
        const l = limits[k];
        return `<div class="c-group"><span>${esc(label)} <span class="muted">(${esc(hint)})</span></span>
          <span><input type="number" min="0" step="1" data-wa-limit="${k}" value="${l.set ?? ""}" placeholder="${l.config}" aria-label="${esc(label)}" style="width:6em"> <span class="muted">${l.set == null ? "ikut config" : `config: ${l.config}`}</span></span></div>`;
      })
      .join("");
    const sum = Object.keys(LIMIT_LABEL).filter((k) => limits[k]).map((k) => limits[k].value).join(" · ");
    return `<details class="small c-groups c-limits"><summary>Jatah harian: ${esc(sum)}</summary>${rows}
      <div class="muted">Berlaku langsung tanpa restart (disimpan di <code>~/.pralite/wa-limits.json</code>). Kosongkan = ikut config. Pemilik (<code>allowNumbers</code>) tidak dihitung. Hitungan reset jam 00:00.</div></details>`;
  }

  function allowHtml(allow) {
    if (!allow) return "";
    const nums = allow.numbers || [];
    const st = nums.length ? `${nums.length} nomor` : "belum diisi ⚠";
    const src = allow.runtime != null ? "diatur dari dashboard" : allow.config?.length ? "ikut config.json" : "kosong";
    return `<details class="small c-groups c-allow"><summary>Nomor pemilik (allowNumbers): ${esc(st)}</summary>
      <div class="c-group">
        <span>Daftar nomor / LID pemilik <span class="muted">(${esc(src)})</span></span>
        <span style="display:flex;gap:.3em;flex-wrap:wrap;align-items:center">
          <input type="text" data-wa-allow="allowNumbers" value="${esc(nums.join(", "))}" placeholder="628123456789, 628987654321" style="width:18em" aria-label="Nomor pemilik WhatsApp">
          <button type="button" data-wa-allow-op="save">Simpan</button>
          ${allow.runtime != null ? `<button type="button" data-wa-allow-op="reset" title="Hapus override dashboard dan kembali ikut config.json">Ikut config</button>` : ""}
        </span>
      </div>
      <div class="muted">Berlaku langsung tanpa restart (disimpan di <code>~/.pralite/wa-allow.json</code>). Pisahkan dengan koma, pakai format kode negara (mis. <code>628…</code>). ⚠ Nomor di sini punya <b>akses penuh sebagai pemilik</b> (chat agen, memori, tool, & tujuan laporan Aspri).</div></details>`;
  }

  function aspriHtml(aspri, stt, allow) {
    if (!aspri) return "";
    const chOpts = [
      ["whatsapp", "WA pribadi"],
      ["telegram", "Telegram"],
      ["default", "Ikut default"],
    ].map(([v, l]) => `<option value="${v}"${aspri.aspriChannel === v ? " selected" : ""}>${esc(l)}</option>`).join("");
    const alertOpts = (cur) => [
      ["escalate_only", "eskalasi saja"],
      ["off", "rekap saja (off)"],
      ["all", "semua alert"],
    ].map(([v, l]) => `<option value="${v}"${(cur || "escalate_only") === v ? " selected" : ""}>${esc(l)}</option>`).join("");
    const sttBlock = stt ? `<div class="c-group" style="margin-top:.4em;padding-top:.4em;border-top:1px solid var(--border,#333)">
      <span>🎙 STT Voice Note <span class="muted">(${stt.enabled ? `aktif · ${esc(stt.model)}` : "nonaktif / no-op"})</span></span>
      <span style="display:flex;gap:.3em;flex-wrap:wrap;align-items:center">
        ${stt.editable
          ? `<input type="password" data-stt="apiKey" placeholder="${stt.hasKey ? "ganti API key (Groq/OpenAI)" : "API key Groq/OpenAI"}" autocomplete="off" style="width:14em">
             <input type="text" data-stt="model" value="${esc(stt.model || "")}" placeholder="whisper-large-v3-turbo" style="width:12em" aria-label="Model STT">
             <button type="button" data-stt-op="save">Simpan STT</button>
             ${stt.enabled ? `<button type="button" data-stt-op="clear">Hapus</button>` : ""}`
          : `<span class="muted">diatur di config.json</span>`}
      </span></div>` : "";
    const userEntries = Object.entries(aspri.users || {});
    const noOwnerWarn = (aspri.triageEnabled || aspri.briefingHours?.length) && !(allow?.numbers?.length) && !userEntries.length
      ? `<div class="c-hint" style="margin-bottom:.4em">⚠ Nomor pemilik (<code>allowNumbers</code>) masih kosong — triage proaktif &amp; briefing tidak akan berjalan sampai minimal 1 nomor pemilik atau nomor Aspri diisi.</div>`
      : "";
    const fmtSlot = (s) => (typeof s === "number" ? `${String(s).padStart(2, "0")}:00` : String(s));
    const userRows = userEntries.map(([phone, u]) => `<div class="c-group" data-aspri-row="${esc(phone)}" style="flex-wrap:wrap;gap:.35em;padding:.3em 0;border-bottom:1px dashed var(--border,#333)">
      <code>${esc(phone)}</code>
      <input type="text" data-wa-aspri-user="name" value="${esc(u.name || "")}" placeholder="nama" style="width:7em" aria-label="Nama ${esc(phone)}">
      <input type="text" data-wa-aspri-user="aliases" value="${esc((u.aliases || []).join(", "))}" placeholder="panggilan (pisah koma)" style="width:10em" aria-label="Panggilan ${esc(phone)}">
      <input type="text" data-wa-aspri-user="briefingHours" value="${esc((u.briefingHours || []).join(", "))}" placeholder="jam briefing (mis. 9, 17:30)" style="width:10em" aria-label="Jam briefing ${esc(phone)}">
      <select data-wa-aspri-user="fastAlertMode" aria-label="Mode alert ${esc(phone)}">${alertOpts(u.fastAlertMode || aspri.fastAlertMode)}</select>
      <label><input type="checkbox" data-wa-aspri-user="triageEnabled"${u.triageEnabled ? " checked" : ""}> triage</label>
      <button type="button" data-wa-aspri-user-op="save" data-phone="${esc(phone)}">Simpan</button>
      <button type="button" data-wa-aspri-user-op="del" data-phone="${esc(phone)}">Hapus</button>
    </div>`).join("");
    const usersBlock = `<div style="margin-top:.5em;padding-top:.4em;border-top:1px solid var(--border,#333)">
      <div class="small"><strong>Profil Aspri per nomor</strong> <span class="muted">(${userEntries.length ? `${userEntries.length} nomor tambahan` : "opsional"} — tiap nomor hanya memantau grup yang ada nomornya, dengan jadwal &amp; panggilan sendiri; non-owner terisolasi tanpa perlu masuk allowNumbers)</span></div>
      ${userRows}
      <div class="c-group" data-aspri-new="1" style="flex-wrap:wrap;gap:.35em;margin-top:.35em">
        <input type="text" data-wa-aspri-user="phone" placeholder="628… (nomor WA)" style="width:10em" aria-label="Nomor WA baru">
        <input type="text" data-wa-aspri-user="name" placeholder="nama" style="width:7em" aria-label="Nama baru">
        <input type="text" data-wa-aspri-user="aliases" placeholder="panggilan (pisah koma)" style="width:10em" aria-label="Panggilan baru">
        <input type="text" data-wa-aspri-user="briefingHours" placeholder="18:00" style="width:8em" aria-label="Jam briefing baru">
        <select data-wa-aspri-user="fastAlertMode" aria-label="Mode alert baru">${alertOpts("off")}</select>
        <label><input type="checkbox" data-wa-aspri-user="triageEnabled" checked> triage</label>
        <button type="button" data-wa-aspri-user-op="add">Tambah</button>
      </div>
    </div>`;
    const st = `${aspri.triageEnabled ? "aktif" : "mati"}${aspri.briefingHours?.length ? ` · briefing ${aspri.briefingHours.map(fmtSlot).join(", ")}` : ""}${userEntries.length ? ` · ${userEntries.length} profil` : ""}${stt?.enabled ? " · STT on" : ""}`;
    return `<details class="small c-groups c-aspri"><summary>Mode Aspri & STT: ${esc(st)}</summary>
      ${noOwnerWarn}
      <div class="c-group"><span>Mode Aspri proaktif (2-Tier Triage & kartu 1-klik)</span><label><input type="checkbox" data-wa-aspri="triageEnabled"${aspri.triageEnabled ? " checked" : ""}> aktif</label></div>
      <div class="c-group"><span>Mode fast-alert DM <span class="muted">(off = rekap saja, tanpa notif mention)</span></span><select data-wa-aspri="fastAlertMode">${alertOpts(aspri.fastAlertMode)}</select></div>
      <div class="c-group"><span>Panggilan owner global <span class="muted">(pisah koma; bisa ditimpa per grup)</span></span><input type="text" data-wa-aspri="ownerAliases" value="${esc((aspri.ownerAliases || []).join(", "))}" placeholder="Sir, Youhan, Bos" style="width:16em"></div>
      <div class="c-group"><span>Jam briefing harian <span class="muted">(0–23 atau HH:MM, pisah koma; kosong = mati)</span></span><input type="text" data-wa-aspri="briefingHours" value="${esc((aspri.briefingHours || []).join(", "))}" placeholder="8, 13:30, 18" style="width:12em"></div>
      <div class="c-group"><span>Channel utama laporan Aspri</span><select data-wa-aspri="aspriChannel">${chOpts}</select></div>
      ${usersBlock}
      ${sttBlock}
      <div class="muted">Berlaku langsung tanpa restart (disimpan di <code>~/.pralite/wa-aspri.json</code> & <code>auth.json</code>).</div></details>`;
  }

  function groupsHtml(groups, perDay) {
    const icon = (m) => (m === "observe" ? "👁" : m === "active" ? "✓" : "·");
    const rows = [...groups]
      .sort((a, b) => (a.subject || "").localeCompare(b.subject || ""))
      .map((g) => {
        const def = `ikut config (${GMODE_SHORT[g.configMode ?? "off"]})`;
        const opts = [["", def], ...Object.entries(GMODE_LABEL)].map(([v, l]) => `<option value="${v}"${(g.setting ?? "") === v ? " selected" : ""}>${esc(l)}</option>`).join("");
        // batas tanya hanya berlaku di grup aktif (observe dibalas lewat chat pribadi, dihitung per orang)
        const name = esc(g.subject || g.id);
        const meta = g.meta || {};
        const lim = g.mode === "active" ? `<label class="c-lim"><input type="number" min="0" step="1" data-wa-group-limit="${esc(g.id)}" value="${g.limit ?? ""}" placeholder="${perDay || "∞"}" aria-label="batas tanya per hari di grup ${name}" title="kosong = ikut jatah umum (${perDay || "tanpa batas"}); 0 = tanpa batas"> tanya/hari</label>` : "";
        const aspriModeOpts = [["work", "Aspri: kerja"], ["casual", "Aspri: santai"], ["off", "Aspri: mati"]].map(([v, l]) => `<option value="${v}"${(meta.aspriMode || "work") === v ? " selected" : ""}>${esc(l)}</option>`).join("");
        const metaRow = `<div class="c-group small muted" style="padding-left:1.2em;gap:.4em;flex-wrap:wrap">
          <input type="text" data-wa-meta-alias="${esc(g.id)}" value="${esc(meta.alias || "")}" placeholder="alias (mis. Tim Dev)" style="width:10em" aria-label="alias grup ${name}">
          <input type="text" data-wa-meta-role="${esc(g.id)}" value="${esc(meta.role || "")}" placeholder="peran grup untuk aspri" style="flex:1;min-width:11em" aria-label="peran grup ${name}">
          <input type="text" data-wa-meta-aliases="${esc(g.id)}" value="${esc((meta.ownerAliases || []).join(", "))}" placeholder="panggilan owner khusus grup" style="width:13em" aria-label="panggilan owner khusus grup ${name}">
          <select data-wa-meta-aspri-mode="${esc(g.id)}" aria-label="mode aspri grup ${name}">${aspriModeOpts}</select>
          <label title="izinkan bot mengirim draf yang sudah di-ACC pemilik ke grup ini"><input type="checkbox" data-wa-meta-send="${esc(g.id)}"${meta.allowApprovedSend ? " checked" : ""}> izinkan kirim draf</label>
        </div>`;
        return `<div class="c-group"><span>${icon(g.mode ?? "off")} ${esc(g.subject || "(tanpa nama)")}${meta.alias ? ` <strong>(${esc(meta.alias)})</strong>` : ""} <code>${esc(g.id)}</code></span>
          <span class="c-gset">${lim}<select data-wa-group="${esc(g.id)}" aria-label="mode grup ${name}">${opts}</select></span></div>${g.mode ? metaRow : ""}`;
      })
      .join("");
    const n = (m) => groups.filter((g) => (g.mode ?? "off") === m).length;
    return `<details class="small c-groups"><summary>${groups.length} grup · ${n("active")} aktif · ${n("observe")} observe</summary>${rows}
      <div class="muted">Berlaku langsung tanpa restart (disimpan di <code>~/.pralite/wa-groups.json</code>). "ikut config" = <code>whatsapp.allowGroups</code> / <code>observeGroups</code>, atau observe otomatis kalau ada nomor <code>allowNumbers</code> di grup. Grup yang belum dilayani tetap dicatat diam-diam (<code>whatsapp.logAllGroups</code>) supaya riwayatnya sudah ada saat dinyalakan — pilih "mati" kalau tidak mau. <b>Tanya/hari</b> = batas pertanyaan anggota di grup aktif itu; kosong = ikut jatah umum, 0 = tanpa batas, pemilik tidak dihitung.</div></details>`;
  }

  function connHtml(r) {
    const cards = r.channels
      .map((c) => `<div class="c-card ${ST_CLASS[c.status] ?? ""}">
        <div class="c-top"><span class="c-ic" aria-hidden="true">${CH_ICON[c.id] ?? "•"}</span><strong>${esc(c.label)}</strong><span class="c-st"><span class="dot"></span>${ST_LABEL[c.status] ?? c.status}</span></div>
        <div class="small">${c.bot ? `${esc(c.bot)} · ` : ""}${esc(c.process)}${c.sessions != null ? ` · ${c.sessions} sesi` : ""}</div>
        ${c.detail ? `<div class="small muted">${esc(c.detail)}</div>` : ""}
        <div class="small muted">aktif terakhir: ${ago(c.lastSeen)}</div>
        ${c.hint ? `<div class="small c-hint">${esc(c.hint)}</div>` : ""}
        ${c.rejected ? `<div class="small muted">ditolak terakhir: ${esc(c.rejected)}</div>` : ""}
        ${c.rejectedGroup ? `<div class="small muted">grup belum diizinkan: ${esc(c.rejectedGroup)}</div>` : ""}
        ${c.allowNumbers ? allowHtml(c.allowNumbers) : ""}
        ${c.groups?.length ? groupsHtml(c.groups, c.limits?.groupActivePerDay?.value) : ""}
        ${c.aspri ? aspriHtml(c.aspri, c.stt, c.allowNumbers) : ""}
        ${c.limits ? limitsHtml(c.limits) : ""}
      </div>`)
      .join("");
    const a = r.assistant;
    const asst = !a.found
      ? `<p class="muted small">DB asisten belum ada — jalankan <code>pralite assistant</code> sekali.</p>`
      : `<p class="small">proses asisten: <strong class="${a.alive ? "ok-t" : "warn-t"}">${a.alive ? "jalan" : "tidak terdeteksi"}</strong>${a.pid ? ` · pid ${a.pid}` : ""} · heartbeat ${ago(a.lastSeen)} · ${r.items.reminders} reminder aktif · ${r.items.todos} todo · ${r.items.notes} catatan</p>`;
    const sessions = r.sessions.length
      ? `<div class="u-scroll"><table class="u-table u-runs"><thead><tr><th>channel</th><th>mulai</th><th>terakhir</th><th>status</th><th class="r">pesan</th><th class="r">token</th><th class="r">biaya</th><th>model</th><th>ringkasan</th></tr></thead><tbody>${r.sessions
          .map((s) => `<tr data-c-ses="${esc(s.id)}" tabindex="0"><td>${CH_ICON[s.channel] ?? "•"} ${esc(s.channel)}</td><td class="muted">${dt(s.started_at)}</td><td class="muted">${ago(s.last_at)}</td><td>${s.open ? `<span class="tag ok">terbuka</span>` : `<span class="muted">ditutup · ${esc(s.close_reason ?? "")}</span>`}</td><td class="r">${s.messages}</td><td class="r">${short(s.tokens)}</td><td class="r">${usd(s.cost)}${s.subscription ? "*" : ""}</td><td class="muted">${esc(s.model ?? "—")}</td><td class="u-what muted">${esc((s.summary ?? "").replace(/\s+/g, " ").slice(0, 90))}</td></tr>`)
          .join("")}</tbody></table></div>`
      : `<p class="muted small">Belum ada sesi chat.</p>`;
    const dels = r.delegations.length
      ? `<table class="u-table"><thead><tr><th>dibuat</th><th>proyek</th><th>tugas</th><th>profile</th><th>status</th></tr></thead><tbody>${r.delegations
          .map((d) => `<tr><td class="muted">${dt(d.created_at)}</td><td>${esc(d.workspace)}</td><td class="u-what">${esc(d.title)}</td><td>${esc(d.profile)}</td><td>${esc(d.last_status ?? d.status)}</td></tr>`)
          .join("")}</tbody></table>`
      : `<p class="muted small">Belum ada delegasi dari asisten.</p>`;
    return `<div class="c-cards">${cards}</div>${asst}
      <div class="lbl">SESI CHAT (TELEGRAM, TERMINAL, DASHBOARD) — klik untuk buka di halaman chat</div>${sessions}
      <div class="lbl">DELEGASI KE PROYEK</div>${dels}
      <p class="muted small">* langganan: setara harga API. Status diperbarui tiap ±30 detik oleh proses masing-masing.</p>`;
  }

  async function openSession(id) {
    location.hash = `#/chat/${encodeURIComponent(id)}`;
  }

  // ---------------------------------------------------------------- event
  dlg.addEventListener("click", async (ev) => {
    const t = ev.target.closest("button, tr[data-u-run]");
    if (!t) return;
    const d = t.dataset;
    try {
      if (d.uDays) { U.days = Number(d.uDays); localStorage.setItem("pralite.usage.days", d.uDays); return loadUsage(); }
      if (d.uTab) { U.tab = d.uTab; return renderUsage(); }
      if (d.uMetric) { U.metric = d.uMetric; return renderUsage(); }
      if (d.uReload !== undefined) return loadUsage();
      if (d.uModel) { U.model = d.uModel; U.tab = "riwayat"; return renderUsage(); }
      if (d.uRun) { const [src, id] = d.uRun.split("|"); return openRunDetail(src, id); }
    } catch (e) { toast?.(e); }
  });
  dlg.addEventListener("keydown", (ev) => {
    const tr = ev.target.closest?.("tr[data-u-run]");
    if (tr && ev.key === "Enter") { const [src, id] = tr.dataset.uRun.split("|"); openRunDetail(src, id).catch((e) => toast?.(e)); }
  });
  // tooltip grafik
  dlg.addEventListener("pointermove", (ev) => {
    const tip = dlg.querySelector(".u-tip");
    if (!tip) return;
    const hit = ev.target.closest?.(".u-hit");
    if (!hit) { tip.hidden = true; return; }
    const box = dlg.querySelector(".u-chart").getBoundingClientRect();
    tip.textContent = hit.dataset.tip;
    tip.hidden = false;
    const x = Math.min(ev.clientX - box.left + 12, box.width - tip.offsetWidth - 4);
    tip.style.left = `${Math.max(4, x)}px`;
    tip.style.top = `${ev.clientY - box.top + 12}px`;
  });
  dlg.addEventListener("pointerleave", () => { const tip = dlg.querySelector(".u-tip"); if (tip) tip.hidden = true; });

  cdlg.parentElement.addEventListener("click", async (ev) => {
    const t = ev.target.closest("button, tr[data-c-ses]");
    if (!t) return;
    try {
      if (t.dataset.waAspriUserOp) {
        const op = t.dataset.waAspriUserOp;
        t.disabled = true;
        if (op === "del") {
          await api("/api/whatsapp/aspri", { deleteUser: t.dataset.phone });
          return loadConn();
        }
        const row = t.closest("[data-aspri-row], [data-aspri-new]");
        const phone = op === "save" ? t.dataset.phone : (row?.querySelector('input[data-wa-aspri-user="phone"]')?.value ?? "");
        const user = {
          phone,
          name: row?.querySelector('input[data-wa-aspri-user="name"]')?.value ?? "",
          aliases: row?.querySelector('input[data-wa-aspri-user="aliases"]')?.value ?? "",
          briefingHours: row?.querySelector('input[data-wa-aspri-user="briefingHours"]')?.value ?? "",
          fastAlertMode: row?.querySelector('select[data-wa-aspri-user="fastAlertMode"]')?.value ?? "escalate_only",
          triageEnabled: !!row?.querySelector('input[data-wa-aspri-user="triageEnabled"]')?.checked,
        };
        await api("/api/whatsapp/aspri", { user });
        return loadConn();
      }
      if (t.dataset.waAllowOp) {
        const box = t.closest("details.c-allow");
        const val = t.dataset.waAllowOp === "reset"
          ? null
          : (box?.querySelector('input[data-wa-allow="allowNumbers"]')?.value ?? "");
        t.disabled = true;
        await api("/api/whatsapp/allow", { allowNumbers: val });
        return loadConn();
      }
      if (t.dataset.sttOp) {
        const box = t.closest("details.c-aspri");
        const body = t.dataset.sttOp === "clear"
          ? { op: "clear" }
          : {
              op: "save",
              ...(box?.querySelector('input[data-stt="apiKey"]')?.value.trim() ? { apiKey: box.querySelector('input[data-stt="apiKey"]').value.trim() } : {}),
              model: box?.querySelector('input[data-stt="model"]')?.value.trim() || "",
            };
        t.disabled = true;
        await api("/api/stt", body);
        return loadConn();
      }
      if (t.dataset.cSes) return openSession(t.dataset.cSes);
      if (t.dataset.cReload !== undefined) return loadConn();
    } catch (e) { toast?.(e); t.disabled = false; }
  });
  cdlg.addEventListener("change", async (ev) => {
    const inp = ev.target.closest?.("input[data-wa-limit], input[data-wa-group-limit]");
    if (inp) {
      const v = inp.value.trim() === "" ? null : Number(inp.value);
      const gid = inp.dataset.waGroupLimit;
      inp.disabled = true;
      try {
        await api("/api/whatsapp/limits", gid ? { groups: { [gid]: v } } : { [inp.dataset.waLimit]: v });
        inp.blur();
        await loadConn();
      } catch (e) {
        toast?.(e);
        inp.disabled = false;
      }
      return;
    }
    const aspriInp = ev.target.closest?.("input[data-wa-aspri], select[data-wa-aspri]");
    if (aspriInp) {
      const k = aspriInp.dataset.waAspri;
      const val = aspriInp.type === "checkbox" ? aspriInp.checked : aspriInp.value;
      aspriInp.disabled = true;
      try {
        await api("/api/whatsapp/aspri", { [k]: val });
        aspriInp.blur();
        await loadConn();
      } catch (e) {
        toast?.(e);
        aspriInp.disabled = false;
      }
      return;
    }
    const metaInp = ev.target.closest?.("input[data-wa-meta-alias], input[data-wa-meta-role], input[data-wa-meta-aliases], input[data-wa-meta-send], select[data-wa-meta-aspri-mode]");
    if (metaInp) {
      const gid = metaInp.dataset.waMetaAlias || metaInp.dataset.waMetaRole || metaInp.dataset.waMetaAliases || metaInp.dataset.waMetaSend || metaInp.dataset.waMetaAspriMode;
      const patch = metaInp.dataset.waMetaAlias ? { alias: metaInp.value }
        : metaInp.dataset.waMetaRole ? { role: metaInp.value }
        : metaInp.dataset.waMetaAliases ? { ownerAliases: metaInp.value }
        : metaInp.dataset.waMetaAspriMode ? { aspriMode: metaInp.value }
        : { allowApprovedSend: metaInp.checked };
      metaInp.disabled = true;
      try {
        await api("/api/whatsapp/group-meta", { id: gid, ...patch });
        metaInp.blur();
        await loadConn();
      } catch (e) {
        toast?.(e);
        metaInp.disabled = false;
      }
      return;
    }
    const sel = ev.target.closest?.("select[data-wa-group]");
    if (!sel) return;
    sel.disabled = true;
    try {
      await api("/api/whatsapp/group", { id: sel.dataset.waGroup, mode: sel.value || null });
      sel.blur();
      await loadConn();
    } catch (e) {
      toast?.(e);
      sel.disabled = false;
    }
  });
  cdlg.addEventListener("keydown", (ev) => {
    const tr = ev.target.closest?.("tr[data-c-ses]");
    if (tr && ev.key === "Enter") openSession(tr.dataset.cSes).catch((e) => toast?.(e));
  });
  tdlg.querySelector(".d-close").onclick = () => tdlg.close();

  // segarkan saat terbuka
  setInterval(() => { if (shown(cdlg)) loadConn(); }, 15_000);

  return {
    openUsage,
    openConn,
    onEvent(e) {
      if (shown(dlg) && (e.type === "llm.response" || e.type === "run.done")) { clearTimeout(this._t); this._t = setTimeout(loadUsage, 1500); }
    },
  };
}
