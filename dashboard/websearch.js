// Pralite — kartu "pencarian web" di halaman sistem: key Brave Search & Jina Reader. Key hanya dikirim ke server
// Pralite (diuji lalu disimpan di auth.json), tidak pernah dikirim balik atau disimpan di browser.
import { $, api, esc, get } from "./util.js";

const INFO = {
  brave: { desc: "mesin cari utama kalau diisi", get: "https://api-dashboard.search.brave.com/app/keys", ph: "key Brave Search", note: "Tiap pencarian memotong kredit Brave kamu. Menguji key = 1 pencarian." },
  jina: { desc: "membaca halaman yang kosong / menolak bot, plus cadangan mesin cari", get: "https://jina.ai/api-key/", ph: "jina_…", note: "Tiap pencarian lewat Jina memotong minimal 10.000 token; baca halaman sesuai panjangnya." },
};
const ENGINE = { brave: "Brave", jina: "Jina", bing: "Bing", searxng: "SearXNG" };
const LOCAL = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);

export function createWebKeys({ el, showToast }) {
  let data = null;
  /** kartu yang sedang dibuka: { id, editing?, busy?, err?, warn? } */
  let cur = null;

  function render() {
    if (!data) { el.innerHTML = ""; return; }
    const cards = data.keys.map((k) => {
      const i = INFO[k.id], open = cur?.id === k.id ? cur : null;
      const dis = open?.busy ? "disabled" : "";
      const form = `<form class="wk-form"><input name="key" type="password" aria-label="API key ${esc(k.name)}" placeholder="${esc(i.ph)}" autocomplete="off" spellcheck="false" required ${dis} /><button type="submit" class="primary" ${dis}>${open?.busy ? "menguji…" : "simpan"}</button><button type="button" data-wk="cancel" ${dis}>batal</button></form>
        <p class="small muted">${esc(i.note)} <a href="${i.get}" target="_blank" rel="noopener noreferrer">Ambil key ↗</a></p>
        ${location.protocol === "http:" && !LOCAL ? `<p class="small muted">Dashboard ini dibuka lewat HTTP: key terkirim tanpa enkripsi, kecuali jaringannya sudah terenkripsi (VPN/Tailscale atau SSH tunnel).</p>` : ""}`;
      const acts = `<div class="wk-acts"><button type="button" data-wk="edit" class="${k.configured ? "" : "primary"}" ${dis}>${k.configured ? "ganti key" : "isi key"}</button>${k.configured ? `<button type="button" data-wk="clear" ${dis}>hapus key</button>` : ""}</div>`;
      return `<section class="c-card ${k.configured ? "ok" : ""}" data-key="${esc(k.id)}">
        <div class="c-top"><strong>${esc(k.name)}</strong><span class="c-st"><i class="dot"></i>${k.configured ? "key terisi" : "belum diisi"}</span></div>
        <div class="small muted">${esc(i.desc)}</div>
        ${!k.editable ? `<p class="small muted">Key diatur di <code>~/.pralite/config.json</code> (tools.web.braveKey).</p>` : open?.editing ? form : acts}
        ${open?.err ? `<p class="err-msg" role="alert">${esc(open.err)}</p>` : ""}
        ${open?.warn ? `<p class="small c-hint">${esc(open.warn)}</p>` : ""}
      </section>`;
    }).join("");
    const pinned = data.keys.some((k) => k.configured && !k.searching);
    el.innerHTML = `<div class="lbl">PENCARIAN WEB <span class="muted">· urutan cari: ${data.order.map((x) => esc(ENGINE[x] ?? x)).join(" → ")}</span></div>
      ${data.enabled ? "" : `<p class="small c-hint">Akses web sedang dimatikan (<code>tools.web.enabled: false</code> di config).</p>`}
      ${pinned ? `<p class="small c-hint">Config memaksa <code>tools.web.search</code> ke satu mesin, jadi key di sini tidak dipakai untuk mencari. Hapus setelan itu lalu restart.</p>` : ""}
      <div class="m-cards">${cards}</div>`;
  }

  async function load() {
    try { data = await get("/api/web/keys"); } catch { return; } // gagal: kartu lama tetap tampil, halaman sistem sudah memberi tahu
    if (!cur?.editing && !cur?.busy) render();
  }

  /** kirim perubahan; pesan gagal tampil di kartunya, isian tidak hilang */
  async function send(mine, body, done) {
    cur = Object.assign(mine, { busy: true, err: "", warn: "" });
    const typed = $("input", el)?.value;
    render();
    if (typed && mine.editing) $("input", el).value = typed;
    try {
      const { warning, ...report } = await api("/api/web/keys", { id: mine.id, ...body });
      data = report;
      cur = warning ? { id: mine.id, warn: warning } : null;
      if (!warning) showToast(done);
      render();
    } catch (e) {
      Object.assign(mine, { busy: false, err: e.message });
      render();
      const input = $("input", el);
      if (input) { input.value = typed ?? ""; input.focus(); }
    }
  }
  const nameOf = (id) => data.keys.find((k) => k.id === id)?.name ?? id;

  el.addEventListener("click", (ev) => {
    const t = ev.target.closest("button[data-wk]");
    const id = t?.closest("[data-key]")?.dataset.key;
    if (!id || cur?.busy) return;
    if (t.dataset.wk === "edit") { cur = { id, editing: true }; render(); $("input", el)?.focus(); }
    if (t.dataset.wk === "cancel") { cur = null; render(); }
    if (t.dataset.wk === "clear") send({ id }, { op: "clear" }, `Key ${nameOf(id)} dihapus`);
  });
  el.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const key = ev.target.elements.key?.value.trim();
    if (key && cur && !cur.busy) send(cur, { op: "save", key }, `Key ${nameOf(cur.id)} tersimpan dan langsung dipakai`);
  });

  return { load };
}
