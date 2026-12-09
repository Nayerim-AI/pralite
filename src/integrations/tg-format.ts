/**
 * Markdown balasan agen → HTML Telegram (parse_mode "HTML").
 *
 * Telegram tidak merender markdown biasa: tanpa konversi, **tebal**, `kode`, daftar, dan tabel muncul
 * sebagai simbol mentah. Di sini dipetakan ke subset HTML yang didukung Bot API: <b> <i> <s> <code>
 * <pre> <a> <blockquote>. Judul → tebal, daftar → "•", tabel → blok monospace rata kolom.
 * Kalau Telegram tetap menolak (entitas tidak valid), pengirim mengulang dengan teks polos.
 */

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** format inline satu baris: `kode`, [teks](url), **tebal**, __tebal__, *miring*, _miring_, ~~coret~~ */
export function inline(raw: string): string {
  const slots: string[] = [];
  const keep = (html: string) => `\u0000${slots.push(html) - 1}\u0000`;
  let s = raw.replace(/`([^`\n]+)`/g, (_, c: string) => keep(`<code>${esc(c)}</code>`));
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t: string, u: string) => keep(`<a href="${esc(u).replace(/"/g, "&quot;")}">${esc(t)}</a>`));
  s = esc(s);
  s = s.replace(/\*\*(?=\S)(.*?\S)\*\*/g, "<b>$1</b>").replace(/(^|[^\w])__(?=\S)(.*?\S)__(?!\w)/g, "$1<b>$2</b>");
  s = s.replace(/~~(?=\S)(.*?\S)~~/g, "<s>$1</s>");
  // miring hanya di batas kata, supaya snake_case dan 2*3*4 tidak berubah
  s = s.replace(/(^|[\s(])\*(?=[^\s*])([^*]*?[^\s*])\*(?=[\s).,!?:;]|$)/g, "$1<i>$2</i>");
  s = s.replace(/(^|[\s(])_(?=[^\s_])([^_]*?[^\s_])_(?=[\s).,!?:;]|$)/g, "$1<i>$2</i>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => slots[Number(i)]);
}

/** teks polos sel tabel (tanpa penanda markdown) untuk menghitung lebar kolom */
const plain = (s: string) => s.replace(/`([^`]*)`/g, "$1").replace(/\*\*|__|~~/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();

function table(rows: string[]): string {
  const cells = rows
    .filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r))
    .map((r) => r.trim().replace(/^\||\|$/g, "").split("|").map(plain));
  const n = Math.max(...cells.map((r) => r.length));
  const width = Array.from({ length: n }, (_, i) => Math.max(...cells.map((r) => [...(r[i] ?? "")].length)));
  const line = (r: string[]) => width.map((w, i) => (r[i] ?? "") + " ".repeat(w - [...(r[i] ?? "")].length)).join("  ").trimEnd();
  const out = cells.map(line);
  if (out.length > 1) out.splice(1, 0, width.map((w) => "─".repeat(w)).join("  "));
  return `<pre>${esc(out.join("\n"))}</pre>`;
}

export function mdToTelegramHtml(text: string): string {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const fence = /^\s*```\s*([\w+#.-]*)/.exec(l);
    if (fence) {
      const buf: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i]);
      const lang = fence[1] ? ` class="language-${esc(fence[1])}"` : "";
      out.push(`<pre><code${lang}>${esc(buf.join("\n"))}</code></pre>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows: string[] = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i]);
      i--;
      out.push(table(rows));
      continue;
    }
    if (/^>\s?/.test(l)) {
      const quote: string[] = [];
      for (; i < lines.length && /^>\s?/.test(lines[i]); i++) quote.push(inline(lines[i].replace(/^>\s?/, "")));
      i--;
      out.push(`<blockquote>${quote.join("\n")}</blockquote>`);
      continue;
    }
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) { out.push(`<b>${inline(h[1])}</b>`); continue; }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(l)) { out.push("──────────"); continue; }
    const li = /^(\s*)[-*+]\s+(.*)$/.exec(l);
    if (li) {
      const pad = "   ".repeat(Math.min(3, Math.floor(li[1].replace(/\t/g, "  ").length / 2)));
      const task = /^\[([ xX])\]\s+(.*)$/.exec(li[2]);
      out.push(`${pad}${task ? (task[1] === " " ? "☐ " : "☑ ") + inline(task[2]) : "• " + inline(li[2])}`);
      continue;
    }
    const ol = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(l);
    if (ol) {
      const pad = "   ".repeat(Math.min(3, Math.floor(ol[1].length / 2)));
      out.push(`${pad}${ol[2]}. ${inline(ol[3])}`);
      continue;
    }
    out.push(inline(l));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Pecah teks panjang di batas baris (bukan di tengah kata/tag). Blok kode yang terpotong ditutup
 * di potongan ini dan dibuka lagi di potongan berikutnya, supaya tiap potongan tetap valid.
 */
export function splitMarkdown(text: string, max = 3500): string[] {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const parts: string[] = [];
  let cur: string[] = [];
  let size = 0;
  let fence: string | null = null; // baris pembuka blok kode yang sedang terbuka
  const flush = () => {
    if (!cur.length) return;
    if (fence) cur.push("```");
    parts.push(cur.join("\n"));
    cur = fence ? [fence] : [];
    size = fence ? fence.length + 1 : 0;
  };
  for (let line of lines) {
    while (line.length > max) {
      // baris tunggal terlalu panjang: potong keras
      if (size) flush();
      cur.push(line.slice(0, max));
      size += max;
      flush();
      line = line.slice(max);
    }
    if (size + line.length + 1 > max) flush();
    cur.push(line);
    size += line.length + 1;
    if (/^\s*```/.test(line)) fence = fence ? null : line.trim();
  }
  if (cur.length) parts.push(cur.join("\n"));
  return parts.length ? parts : [""];
}
