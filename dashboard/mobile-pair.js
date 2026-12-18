// Pralite Dashboard — dialog Pairing Mobile (QR Owner + Multi-User scoped tokens)
import { $, api, esc, get } from "./util.js";

function svgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function createMobilePairController({ toast }) {
  const dlg = $("#mobileDlg");
  if (!dlg) return { open: () => {} };

  const S = {
    tab: "owner", // "owner" | "users"
    url: location.origin,
    name: "Pralite Owner",
    cfId: "",
    cfSecret: "",
    ownerQr: null, // { uri, qrSvg }
    users: [],
    waGroups: [],
    createdQr: null, // { label, uri, qrSvg, token }
    loading: false,
    err: "",
  };

  async function loadOwnerQr() {
    S.loading = true;
    S.err = "";
    render();
    try {
      const res = await api("/api/pair", {
        url: S.url.trim() || location.origin,
        name: S.name.trim() || "Pralite Owner",
        cfClientId: S.cfId.trim() || undefined,
        cfClientSecret: S.cfSecret.trim() || undefined,
      });
      S.ownerQr = res;
    } catch (e) {
      S.err = e?.message ?? String(e);
    } finally {
      S.loading = false;
      render();
    }
  }

  async function loadUsersAndGroups() {
    try {
      const [uRes, chRes] = await Promise.all([
        get("/api/users"),
        get("/api/channels").catch(() => ({ channels: [] })),
      ]);
      S.users = uRes.users ?? [];
      const wa = (chRes.channels ?? []).find((c) => c.id === "whatsapp");
      S.waGroups = wa?.groups ?? [];
    } catch (e) {
      S.err = e?.message ?? String(e);
    }
    render();
  }

  function qrCard(qr, subtitle) {
    if (!qr?.qrSvg) return "";
    return `<div class="mp-qr-box">
      <img class="mp-qr-img" src="${svgDataUrl(qr.qrSvg)}" alt="QR Code Pairing Pralite Mobile" width="220" height="220" />
      <div class="mp-qr-meta">
        <strong>${esc(subtitle)}</strong>
        <p class="muted small">Buka app Android Pralite → <b>Scan QR</b> → arahkan kamera ke kode ini.</p>
        <code class="mp-uri">${esc(qr.uri)}</code>
        <div class="row">
          <button type="button" data-mp-copy="${esc(qr.uri)}">Salin URI</button>
          ${qr.token ? `<button type="button" data-mp-copy="${esc(qr.token)}">Salin Token</button>` : ""}
        </div>
      </div>
    </div>`;
  }

  function renderOwnerTab() {
    return `<form id="mpOwnerForm" class="newform">
      <div class="row">
        <label>URL Tunnel Publik
          <input name="url" value="${esc(S.url)}" placeholder="https://pralite.evannave.site" required />
        </label>
        <label>Nama Profil di HP
          <input name="name" value="${esc(S.name)}" placeholder="Pralite Owner" />
        </label>
      </div>
      <details class="mp-details">
        <summary class="muted small">Cloudflare Access Service Token (opsional)</summary>
        <div class="row" style="margin-top:8px">
          <label>CF-Access-Client-Id <input name="cfId" value="${esc(S.cfId)}" placeholder="xxxx.access" /></label>
          <label>CF-Access-Client-Secret <input name="cfSecret" type="password" value="${esc(S.cfSecret)}" placeholder="secret" /></label>
        </div>
      </details>
      <div class="row">
        <button type="submit" class="primary" ${S.loading ? "disabled" : ""}>${S.loading ? "Membuat QR…" : "Perbarui QR Owner"}</button>
      </div>
    </form>
    ${S.ownerQr ? qrCard(S.ownerQr, "QR Owner — Akses Penuh (Semua 5 Tab)") : ""}`;
  }

  function renderUsersTab() {
    const groupChecks = S.waGroups.length
      ? `<div class="mp-groups">${S.waGroups
          .map(
            (g) => `<label class="mp-chk"><input type="checkbox" name="group" value="${esc(g.id)}" /> ${esc(g.subject || g.name || g.id)}</label>`,
          )
          .join("")}</div>`
      : `<label>ID Grup WA (opsional, pisah koma)
          <input name="groupsText" placeholder="mis. 120363012345@g.us" />
        </label>`;

    const userRows = S.users.length
      ? S.users
          .map(
            (u) => `<li class="mp-user">
              <div class="mp-user-info">
                <div><b>${esc(u.name)}</b> <span class="muted small">(${esc(u.id)})</span>
                  <span class="tag ${u.revokedAt ? "err" : "ok"}">${u.revokedAt ? "dicabut" : esc(u.role)}</span>
                </div>
                <div class="muted small">
                  ${u.scopes.personalSpace ? "ruang pribadi ✓" : "tanpa ruang pribadi"} ·
                  ${u.scopes.groups.length ? `${u.scopes.groups.length} grup` : "0 grup"} ·
                  ${u.scopes.goals ? "goals ✓" : "tanpa goals"}
                </div>
              </div>
              <div class="row">
                <button type="button" data-mp-rotate="${esc(u.id)}" title="Buat token &amp; QR baru">QR Baru</button>
                ${!u.revokedAt ? `<button type="button" class="warn" data-mp-revoke="${esc(u.id)}">Cabut</button>` : ""}
                <button type="button" class="link" data-mp-del="${esc(u.id)}" title="Hapus permanen">✗</button>
              </div>
            </li>`,
          )
          .join("")
      : `<li class="muted small">Belum ada user tambahan. Buat di bawah untuk memberi akses terbatas (ruang pribadi / grup tertentu) tanpa membocorkan akses Owner.</li>`;

    return `${S.createdQr ? qrCard(S.createdQr, `QR Pairing — ${S.createdQr.label} (tampil sekali)`) : ""}
      <div class="lbl">USER TERDAFTAR (${S.users.length})</div>
      <ul class="mp-users">${userRows}</ul>
      <div class="lbl">TAMBAH USER MOBILE BARU</div>
      <form id="mpAddUserForm" class="newform">
        <div class="row">
          <label>ID user (huruf kecil)
            <input name="id" required pattern="[a-z0-9][a-z0-9_-]{1,31}" placeholder="mis. budi" />
          </label>
          <label>Nama tampilan
            <input name="name" placeholder="mis. Budi Santoso" />
          </label>
        </div>
        <div class="row">
          <label class="mp-chk"><input type="checkbox" name="personalSpace" checked /> Ruang asisten pribadi sendiri</label>
          <label class="mp-chk"><input type="checkbox" name="goals" /> Boleh pantau &amp; instruksi Goals</label>
        </div>
        ${groupChecks}
        <div class="row">
          <button type="submit" class="primary">+ Buat User &amp; QR</button>
        </div>
      </form>`;
  }

  function render() {
    dlg.innerHTML = `<div class="dlg-h">
      <strong>Pralite Mobile &amp; Multi-User QR</strong>
      <span class="right"><button type="button" id="mpClose">tutup</button></span>
    </div>
    <div class="mp-body">
      <div class="vtabs" role="tablist">
        <button type="button" role="tab" data-mp-tab="owner" aria-selected="${S.tab === "owner"}">QR Owner (HP Kamu)</button>
        <button type="button" role="tab" data-mp-tab="users" aria-selected="${S.tab === "users"}">Multi-User (${S.users.length})</button>
      </div>
      ${S.err ? `<p class="err-msg">${esc(S.err)}</p>` : ""}
      ${S.tab === "owner" ? renderOwnerTab() : renderUsersTab()}
    </div>`;
  }

  dlg.addEventListener("click", async (ev) => {
    const t = ev.target.closest("button");
    if (!t) return;
    if (t.id === "mpClose") return dlg.close();
    if (t.dataset.mpTab) {
      S.tab = t.dataset.mpTab;
      S.err = "";
      render();
      if (S.tab === "users") await loadUsersAndGroups();
      return;
    }
    if (t.dataset.mpCopy) {
      try {
        await navigator.clipboard.writeText(t.dataset.mpCopy);
        toast("Disalin ke clipboard");
      } catch {
        toast("Gagal menyalin — salin manual dari kotak teks");
      }
      return;
    }
    if (t.dataset.mpRotate) {
      try {
        const res = await api(`/api/users/${encodeURIComponent(t.dataset.mpRotate)}/rotate`, {
          url: S.url.trim() || location.origin,
          cfClientId: S.cfId.trim() || undefined,
          cfClientSecret: S.cfSecret.trim() || undefined,
        });
        S.createdQr = { label: res.user.name, uri: res.pairingUri, qrSvg: res.qrSvg, token: res.token };
        await loadUsersAndGroups();
      } catch (e) {
        S.err = e?.message ?? String(e);
        render();
      }
      return;
    }
    if (t.dataset.mpRevoke) {
      try {
        await api(`/api/users/${encodeURIComponent(t.dataset.mpRevoke)}/revoke`, {});
        await loadUsersAndGroups();
      } catch (e) {
        S.err = e?.message ?? String(e);
        render();
      }
      return;
    }
    if (t.dataset.mpDel) {
      try {
        await api(`/api/users/${encodeURIComponent(t.dataset.mpDel)}`, {}, "DELETE");
        await loadUsersAndGroups();
      } catch (e) {
        S.err = e?.message ?? String(e);
        render();
      }
    }
  });

  dlg.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.target;
    if (form.id === "mpOwnerForm") {
      const fd = new FormData(form);
      S.url = String(fd.get("url") || location.origin).trim();
      S.name = String(fd.get("name") || "Pralite Owner").trim();
      S.cfId = String(fd.get("cfId") || "").trim();
      S.cfSecret = String(fd.get("cfSecret") || "").trim();
      await loadOwnerQr();
      return;
    }
    if (form.id === "mpAddUserForm") {
      S.err = "";
      const fd = new FormData(form);
      const checkedGroups = fd.getAll("group").map(String).filter(Boolean);
      const textGroups = String(fd.get("groupsText") || "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      const groups = [...new Set([...checkedGroups, ...textGroups])];
      const goals = fd.get("goals") === "on";
      const personalSpace = fd.get("personalSpace") === "on";
      try {
        const res = await api("/api/users", {
          id: String(fd.get("id") || "").trim().toLowerCase(),
          name: String(fd.get("name") || "").trim() || undefined,
          role: goals ? "collaborator" : "member",
          url: S.url.trim() || location.origin,
          cfClientId: S.cfId.trim() || undefined,
          cfClientSecret: S.cfSecret.trim() || undefined,
          scopes: { personalSpace, groups, goals },
        });
        S.createdQr = { label: res.user.name, uri: res.pairingUri, qrSvg: res.qrSvg, token: res.token };
        await loadUsersAndGroups();
      } catch (e) {
        S.err = e?.message ?? String(e);
        render();
      }
    }
  });

  return {
    async open() {
      S.url = location.origin;
      S.err = "";
      S.createdQr = null;
      if (!dlg.open) dlg.showModal();
      render();
      await Promise.all([loadOwnerQr(), loadUsersAndGroups()]);
    },
  };
}
