/**
 * Markdown balasan model → format teks WhatsApp (*tebal*, _miring_, ~coret~, ```kode```).
 * Blok kode dibiarkan apa adanya. Tombol (yang tidak didukung WhatsApp Web tak resmi) jadi pilihan bernomor.
 */
import type { Button } from "../assistant/assistant.ts";

function inline(s: string): string {
  return s
    // judul → **tebal** markdown dulu, supaya ikut diubah jadi *tebal* (bukan dikira *miring*)
    .replace(/^#{1,6}\s+(.+?)\s*#*\s*$/gm, (_m, t: string) => `**${t.replace(/\*/g, "")}**`)
    // *miring* markdown → _miring_ (dulu, sebelum **tebal** jadi *tebal*)
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![*\w])/g, "$1_$2_")
    .replace(/\*\*(?!\s)([^*\n]+?)(?<!\s)\*\*/g, "*$1*")
    .replace(/__(?!\s)([^_\n]+?)(?<!\s)__/g, "*$1*")
    .replace(/~~(?!\s)([^~\n]+?)(?<!\s)~~/g, "~$1~")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, t: string, u: string) => (t === u ? u : `${t} (${u})`))
    .replace(/^(\s*)[*+]\s+/gm, "$1• ")
    .replace(/^(\s*)-\s+(?!-)/gm, "$1• ");
}

export function waFormat(md: string): string {
  const parts = md.split(/(```[\s\S]*?```)/g);
  return parts.map((p, i) => (i % 2 ? p : inline(p))).join("").trim();
}

/** tombol → daftar pilihan bernomor di akhir pesan */
export function waButtons(buttons: Button[][] | undefined, hint = "Balas angka:"): { text: string; options: Button[] } {
  const options = (buttons ?? []).flat();
  if (!options.length) return { text: "", options };
  return { text: `\n\n${hint}\n${options.map((b, i) => `${i + 1}. ${b.text}`).join("\n")}`, options };
}

const plain = (s: string) => s.normalize("NFKD").replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

/** balasan user → tombol yang dipilih: angka ("1") atau label tombol tanpa emoji ("jalankan") */
export function pickButton(text: string, options: Button[]): Button | undefined {
  const t = text.trim();
  const n = /^(\d{1,2})[.)]?$/.exec(t);
  if (n) return options[Number(n[1]) - 1];
  const want = plain(t);
  if (!want) return undefined;
  return options.find((b) => plain(b.text) === want);
}

/** potong pesan panjang di batas paragraf/baris (WhatsApp menerima teks panjang, tapi HP susah membacanya) */
export function waChunks(text: string, max = 4000): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}
