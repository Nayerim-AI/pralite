// Pralite — dialog login provider (setara `pralite login …`): ChatGPT & Claude lewat halaman resminya, OpenCode Go &
// Claude Console lewat API key, Ollama lewat API key atau alamat server. Kredensial hanya dikirim ke server Pralite, tidak disimpan di browser.
import { $, api, esc, get } from "./util.js";

const INFO = {
  chatgpt: { name: "ChatGPT", desc: "pakai langganan ChatGPT" },
  "claude-code": { name: "Claude (langganan)", desc: "pakai langganan Claude Pro/Max lewat CLI Claude Code" },
  "opencode-go": { name: "OpenCode Go", desc: "API key dari akun OpenCode", keyHint: "API key OpenCode Go" },
  ollama: { name: "Ollama", desc: "Ollama Cloud, atau server Ollama sendiri", keyHint: "API key Ollama Cloud, atau http://…:11434", label: "API key Ollama Cloud atau alamat server Ollama", verbs: ["hubungkan", "ganti", "putuskan"], address: true },
  claude: { name: "Claude Console", desc: "API key Anthropic, ditagih per token", keyHint: "sk-ant-…" },
};
const STEPS = {
  chatgpt: {
    link: "Buka halaman login ChatGPT ↗",
    after: "Setelah disetujui, browser pindah ke alamat <code>127.0.0.1</code>. Kalau halamannya <b>gagal dimuat, itu normal</b>: salin seluruh alamat di address bar lalu tempel di sini. Kalau tampil “Login diterima”, tidak perlu menempel apa-apa.",
    ph: "http://127.0.0.1:1455/auth/callback?code=…",
    label: "alamat dari address bar",
  },
  "claude-code": {
    link: "Buka halaman login Claude ↗",
    after: "Setelah disetujui, halaman Claude menampilkan kode. Salin lalu tempel di sini.",
    ph: "kode dari halaman Claude",
    label: "kode dari halaman Claude",
  },
};
const LOCAL = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);

export function createProviderLogin({ dlg, showToast, models }) {
  const body = $("#provBody", dlg);
  let rows = null;
  /** provider yang sedang dibuka: { id, mode: "key" | "oauth", session?, err?, warn?, busy? } */
  let cur = null;
  let poll = null;

  const oauthHtml = (id) => {
    const s = STEPS[id];
    return `<ol class="prov-steps">
      <li><a class="go" href="${esc(cur.session.url)}" target="_blank" rel="noopener noreferrer">${s.link}</a></li>
      <li>${s.after}
        <form class="prov-form" data-form="finish"><input name="value" aria-label="${esc(s.label)}" placeholder="${esc(s.ph)}" autocomplete="off" spellcheck="false" required ${cur.busy ? "disabled" : ""} /><button type="submit" class="primary" ${cur.busy ? "disabled" : ""}>${cur.busy ? "memeriksa…" : "selesaikan"}</button><button type="button" data-op="cancel">batal</button></form>
      </li></ol>`;
  };
  const keyHtml = (id) => `<form class="prov-form" data-form="key"><input name="key" type="${INFO[id].address ? "text" : "password"}" aria-label="${esc(INFO[id].label ?? `API key ${INFO[id].name}`)}" placeholder="${esc(INFO[id].keyHint)}" autocomplete="off" spellcheck="false" required ${cur.busy ? "disabled" : ""} /><button type="submit" class="primary" ${cur.busy ? "disabled" : ""}>${cur.busy ? "menguji…" : "simpan"}</button><button type="button" data-op="cancel">batal</button></form>
    ${location.protocol === "http:" && !LOCAL ? `<p class="small muted">Dashboard ini dibuka lewat HTTP: key terkirim tanpa enkripsi, kecuali jaringannya sudah terenkripsi (VPN/Tailscale atau SSH tunnel).</p>` : ""}`;

  function render() {
    if (!rows) { body.innerHTML = `<p class="muted">memuat status login…</p>`; return; }
    body.innerHTML = rows.map((p) => {
      // kredensial tersimpan belum tentu masih diterima: pakai hasil ambil daftar model terakhir
      const bad = p.loggedIn ? models()?.providers?.find((x) => x.provider === p.provider)?.error : "";
      const state = !p.loggedIn ? "belum login" : !bad ? "login" : /\b40[13]\b/.test(bad) ? "ditolak" : "bermasalah";
      const open = cur?.id === p.provider ? cur : null;
      const verbs = INFO[p.provider]?.verbs;
      const start = verbs ? verbs[p.loggedIn ? 1 : 0] : p.method === "key" ? (p.loggedIn ? "ganti key" : "isi API key") : p.loggedIn ? "login ulang" : "login";
      const acts = open?.mode || !(p.editable || p.canLogout) ? "" : `<div class="prov-acts">
        ${p.editable ? `<button type="button" class="${p.loggedIn && !bad ? "" : "primary"}" data-op="start" ${open?.busy ? "disabled" : ""}>${open?.busy ? "menyiapkan…" : start}</button>` : ""}
        ${p.canLogout ? `<button type="button" data-op="logout" ${open?.busy ? "disabled" : ""}>${verbs ? verbs[2] : p.method === "key" ? "hapus key" : "logout"}</button>` : ""}</div>`;
      return `<section class="c-card ${bad ? "warn" : p.loggedIn ? "ok" : ""}" data-prov="${esc(p.provider)}">
        <div class="c-top"><strong>${esc(INFO[p.provider]?.name ?? p.provider)}</strong><span class="c-st"><i class="dot"></i>${state}</span></div>
        <div class="small muted">${esc(INFO[p.provider]?.desc ?? "")}${p.account ? ` · ${esc(p.account)}` : ""}</div>
        ${bad ? `<p class="small c-hint">Pengecekan terakhir gagal: ${esc(bad.slice(0, 160))}</p>` : ""}
        ${p.note ? `<p class="small muted">${esc(p.note)}</p>` : ""}
        ${p.used ? "" : `<p class="small c-hint">Belum dipakai: tambahkan <code>"${esc(p.provider)}"</code> ke <code>provider.order</code> di ~/.pralite/config.json lalu restart.</p>`}
        ${acts}
        ${open?.mode === "oauth" ? oauthHtml(p.provider) : open?.mode === "key" ? keyHtml(p.provider) : ""}
        ${open?.err ? `<p class="err-msg" role="alert">${esc(open.err)}</p>` : ""}
        ${open?.warn ? `<p class="small c-hint">${esc(open.warn)}</p>` : ""}
      </section>`;
    }).join("");
  }
  const focusInput = (id) => $(`[data-prov="${id}"] input`, body)?.focus();

  async function load() {
    try {
      rows = (await get("/api/providers/login")).providers;
      render();
    } catch (e) {
      body.innerHTML = `<p class="err-msg">${esc(e.message)}</p>`;
    }
  }

  const post = (id, data) => api(`/api/providers/${encodeURIComponent(id)}/login`, data);
  function stopPoll() { clearInterval(poll); poll = null; }

  /** hasil sesi OAuth: selesai, gagal, atau masih menunggu */
  async function settle(id, session) {
    if (cur?.id !== id || cur.mode !== "oauth") return;
    if (session?.state === "waiting") return;
    stopPoll();
    if (session?.state === "done") {
      cur = null;
      showToast(`Login ${INFO[id].name} berhasil`);
      await load();
    } else {
      cur = { id, err: session?.error ?? "sesi login berakhir — mulai lagi" };
      render();
    }
  }
  /** browser di mesin yang sama dengan server: login selesai sendiri tanpa menempel apa pun */
  function startPoll(id) {
    stopPoll();
    poll = setInterval(async () => {
      if (cur?.busy) return;
      try { await settle(id, (await get(`/api/providers/${encodeURIComponent(id)}/login`)).session); } catch {}
    }, 2000);
  }
  /** tutup form yang sedang terbuka; login OAuth yang menunggu ikut dibatalkan di server */
  function abandon() {
    stopPoll();
    if (cur?.mode === "oauth") post(cur.id, { op: "cancel" }).catch(() => {});
    cur = null;
  }

  async function begin(id) {
    abandon();
    const row = rows?.find((p) => p.provider === id);
    if (!row?.editable) return render();
    if (row.method === "key") {
      cur = { id, mode: "key" };
      render();
      return focusInput(id);
    }
    const mine = (cur = { id, busy: true });
    render();
    try {
      const { session } = await post(id, { op: "start" });
      if (cur !== mine) return void post(id, { op: "cancel" }).catch(() => {}); // dialog ditutup / pindah provider saat menunggu
      cur = { id, mode: "oauth", session };
      render();
      startPoll(id);
    } catch (e) {
      if (cur === mine) { cur = { id, err: e.message }; render(); }
    }
  }

  body.addEventListener("click", async (ev) => {
    const t = ev.target.closest("button[data-op]");
    const id = t?.closest("[data-prov]")?.dataset.prov;
    if (!id) return;
    if (t.dataset.op === "start") return begin(id);
    if (t.dataset.op === "cancel") { abandon(); return render(); }
    if (t.dataset.op === "logout") {
      abandon();
      const mine = (cur = { id, busy: true });
      render();
      try {
        await post(id, { op: "logout" });
        if (cur === mine) cur = null;
        await load();
      } catch (e) {
        if (cur === mine) { cur = { id, err: e.message }; render(); }
      }
    }
  });

  // isian Ollama bisa alamat (perlu terlihat) atau API key (disamarkan)
  body.addEventListener("input", (ev) => {
    if (ev.target.name === "key" && INFO[cur?.id]?.address) ev.target.type = !ev.target.value || /^(https?:|localhost|[\w.-]+:\d)/i.test(ev.target.value) || "https://".startsWith(ev.target.value) ? "text" : "password";
  });

  body.addEventListener("submit", async (ev) => {
    const f = ev.target.closest("form[data-form]");
    if (!f || !cur) return;
    ev.preventDefault();
    const { id } = cur;
    const value = f.elements[0].value.trim();
    if (!value) return;
    const mine = cur;
    Object.assign(mine, { busy: true, err: "" });
    render();
    try {
      if (f.dataset.form === "key") {
        const r = await post(id, { op: "key", key: value });
        if (cur !== mine) return;
        cur = r.warning ? { id, warn: r.warning } : null;
        if (!r.warning) showToast(`Login ${INFO[id].name} berhasil`);
        await load();
      } else {
        const { session } = await post(id, { op: "finish", id: mine.session.id, value });
        if (cur !== mine) return;
        mine.busy = false;
        if (session?.state === "waiting") render();
        await settle(id, session);
      }
    } catch (e) {
      if (cur !== mine) return;
      Object.assign(mine, { busy: false, err: e.message });
      render();
      focusInput(id);
    }
  });

  $("#provClose", dlg).onclick = () => dlg.close();
  dlg.addEventListener("close", abandon);

  return {
    /** provider diisi (dari dropdown model) → langsung ke langkah login-nya */
    async open(provider) {
      if (!dlg.open) dlg.showModal();
      render();
      await load();
      if (provider && dlg.open) await begin(provider);
    },
    /** login/logout dari tab atau perangkat lain */
    onEvent() { if (dlg.open && !cur) load(); },
    /** daftar model selesai dimuat → status "ditolak" ikut diperbarui (form yang sedang diisi jangan ditimpa) */
    onModels() { if (dlg.open && rows && !cur?.mode && !cur?.busy) render(); },
  };
}
