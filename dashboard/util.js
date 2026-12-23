// Pralite — helper bersama semua halaman dashboard.

export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const fmt = new Intl.NumberFormat("id-ID");
export const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(".", ",") + " jt" : n >= 1e3 ? Math.round(n / 1e3) + "rb" : String(Math.round(n ?? 0)));
export const usd = (n) => (!n ? "$0" : n >= 1 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(4)}`);
export const ago = (ms) => {
  if (!ms) return "—";
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 0) return "baru saja";
  if (s < 60) return `${s} dtk lalu`;
  if (s < 3600) return `${Math.round(s / 60)} mnt lalu`;
  if (s < 86400) return `${Math.round(s / 3600)} jam lalu`;
  return `${Math.round(s / 86400)} hari lalu`;
};
/** jam saja kalau hari ini, selain itu tanggal + jam */
export const stamp = (v) => {
  if (v == null) return "—";
  const d = new Date(v), now = new Date();
  const hm = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return hm;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `kemarin ${hm}`;
  return `${d.toLocaleDateString("id-ID", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) })} ${hm}`;
};
/** waktu ke depan: "hari ini 10:00", "besok 08:00", "12 Des 09:00" */
export const when = (ms) => {
  const d = new Date(ms), now = new Date();
  const hm = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(d.toDateString()) - new Date(now.toDateString())) / 864e5);
  return days === 0 ? `hari ini ${hm}` : days === 1 ? `besok ${hm}` : days === -1 ? `kemarin ${hm}` : `${d.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" })} ${hm}`;
};
export const dayKey = (ms) => new Date(ms).toDateString();
export const dayTitle = (ms) => {
  const d = new Date(ms), now = new Date();
  const diff = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (diff === 0) return "hari ini";
  if (diff === 1) return "kemarin";
  return d.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
};
/** nilai untuk <input type=datetime-local> dari epoch ms (zona waktu browser) */
export const toLocalInput = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export const api = (path, body, method = "POST") =>
  fetch(path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    if (r.status === 401) { location.replace("/login"); throw new Error("butuh login"); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.status);
    return j;
  });
export const get = (path) =>
  fetch(path).then(async (r) => {
    if (r.status === 401) { location.replace("/login"); throw new Error("butuh login"); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok && j?.error) throw new Error(j.error);
    return j;
  });

export const CH_ICON = { dashboard: "▣", telegram: "✈", telegram_group: "✈", whatsapp: "✆", whatsapp_group: "✆", discord: "◆", mobile: "◫", cli: "›_" };
export const CH_LABEL = { dashboard: "dashboard", telegram: "Telegram", telegram_group: "Telegram grup", whatsapp: "WhatsApp", whatsapp_group: "WhatsApp grup", discord: "Discord", mobile: "Mobile", cli: "terminal" };

/** nilai <option> yang membuka dialog login, bukan memilih model (ditangani di app.js sebelum handler lain) */
export const LOGIN_OPT = "login:";
/** Bangun HTML <option> + <optgroup> untuk selector model dari payload /api/models. */
export function modelOptions(modelsData, firstLabel, current) {
  let h = `<option value="">${esc(firstLabel)}</option>`;
  const providers = modelsData?.providers ?? [];
  for (const p of providers) {
    if (!p.available) {
      h += `<optgroup label="${esc(p.provider)} · belum login"><option value="${LOGIN_OPT}${esc(p.provider)}">→ login ${esc(p.provider)}…</option></optgroup>`;
      continue;
    }
    h += `<optgroup label="${esc(p.provider)}${p.error ? " · daftar gagal dimuat" : ""}">${p.models.map((m) => `<option value="${esc(`${p.provider}/${m}`)}">${esc(m)}</option>`).join("")}${p.error ? `<option disabled>⚠ ${esc(p.error.slice(0, 80))}</option><option value="${LOGIN_OPT}${esc(p.provider)}">→ login ulang ${esc(p.provider)}…</option>` : ""}</optgroup>`;
  }
  if (current && !providers.some((p) => p.models.some((m) => `${p.provider}/${m}` === current))) {
    h += `<option value="${esc(current)}">${esc(current)}</option>`;
  }
  return h;
}

export const fmtBytes = (n) => {
  if (n == null || !Number.isFinite(n)) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

// ---------- markdown kecil & aman (escape dulu, baru format) ----------
export function inline(s) {
  // Token dulu (kode, tautan, URL) → placeholder, baru format teks. Regex tidak pernah berjalan di atas HTML
  // yang sudah dibuat, jadi isi URL tidak bisa "keluar" dari atribut href (XSS).
  const slots = [];
  const put = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  const link = (url, label) => `<a href="${url.replace(/'/g, "&#39;")}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  const out = String(s)
    .replace(/\u0000/g, "")
    .replace(/`([^`]+)`/g, (_, c) => put(`<code>${c}</code>`))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => put(link(url, label)))
    .replace(/(^|[\s(])(https?:\/\/[^\s<)\u0000]+)/g, (_, pre, url) => pre + put(link(url, url)))
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  // label tautan boleh berisi placeholder kode → pulihkan berulang sampai habis
  let html = out;
  for (let i = 0; i < 3 && html.includes("\u0000"); i++) html = html.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[Number(n)] ?? "");
  return html;
}
export function md(text, opts = {}) {
  const rawLines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const lines = rawLines.map(esc);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const fence = /^```([^\s`]*)/.exec(l);
    if (fence) {
      const lang = fence[1] || "";
      const rawBuf = [];
      const escBuf = [];
      while (++i < lines.length && !/^```/.test(lines[i])) {
        rawBuf.push(rawLines[i]);
        escBuf.push(lines[i]);
      }
      const codeHtml = opts.highlight && lang ? opts.highlight(rawBuf.join("\n"), lang) : escBuf.join("\n");
      const badge = lang ? `<span class="md-lang">${esc(lang)}</span>` : "";
      out.push(`<div class="md-code">${badge}<pre><code>${codeHtml}</code></pre></div>`);
    } else if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(l)) {
      out.push("<hr>");
    } else if (/^&gt;(?:\s|$)/.test(l)) {
      const quote = [];
      for (; i < lines.length && /^&gt;(?:\s|$)/.test(lines[i]); i++) {
        quote.push(lines[i].replace(/^&gt;\s?/, ""));
      }
      i--;
      const callout = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(quote[0] ?? "");
      if (callout) {
        const kind = callout[1].toUpperCase();
        const rest = [callout[2], ...quote.slice(1)].filter((x, idx) => idx > 0 || x);
        out.push(`<blockquote class="md-callout is-${kind.toLowerCase()}"><div class="md-callout-t">${kind}</div><p>${inline(rest.join("<br>"))}</p></blockquote>`);
      } else {
        out.push(`<blockquote><p>${inline(quote.join("<br>"))}</p></blockquote>`);
      }
    } else if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i]);
      i--;
      const cells = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
      const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      if (body.length) {
        const [head, ...rest] = body;
        out.push(`<div class="tbl"><table><thead><tr>${cells(head).map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rest.map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      }
    } else if (/^#{1,6}\s/.test(l)) {
      const level = l.match(/^#+/)[0].length;
      const n = Math.min(6, level + (opts.headingOffset ?? 1));
      out.push(`<h${n}>${inline(l.replace(/^#+\s/, ""))}</h${n}>`);
    } else if (/^\s*([-*]|\d+\.)\s/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.)\s/.test(lines[i]); i++) {
        const txt = lines[i].replace(/^\s*([-*]|\d+\.)\s/, "");
        const task = /^\[([ xX])\]\s+(.*)$/.exec(txt);
        if (task) {
          const checked = task[1].toLowerCase() === "x";
          items.push(`<li class="md-task"><input type="checkbox" disabled ${checked ? "checked" : ""} /><span>${inline(task[2])}</span></li>`);
        } else {
          items.push(`<li>${inline(txt)}</li>`);
        }
      }
      i--;
      out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
    } else if (l.trim()) {
      const para = [l];
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^(```|#{1,6}\s|\s*\||&gt;(?:\s|$)|\s*([-*]|\d+\.)\s|\s*([-*_])(?:\s*\1){2,}\s*$)/.test(lines[i + 1])) para.push(lines[++i]);
      out.push(`<p>${inline(para.join("<br>"))}</p>`);
    }
  }
  return `<div class="md">${out.join("")}</div>`;
}

