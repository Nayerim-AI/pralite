/**
 * Pencarian kata kunci untuk kumpulan teks kecil (memori, catatan, knowledge base), tanpa indeks dan tanpa LLM.
 *
 * Yang memuat SEMUA kata selalu didahulukan. Kalau tidak ada, dikembalikan yang paling mendekati (kata yang jarang muncul
 * lebih berbobot) dengan keterangan kata mana yang cocok: model menulis kueri panjang, dan satu kata yang tidak ada tidak
 * boleh membuat hasilnya kosong.
 */
const STOP = new Set(
  ("yang di ke dari dan atau untuk dengan pada itu ini ada apa cara bagaimana gimana kenapa siapa kapan berapa mana per soal tentang saya aku gua gue gw " +
    "the a an of to in on for and or is are how what when where who why my").split(" "),
);
/** hasil sebagian dibatasi: cukup untuk menemukan arah, tidak membanjiri context */
const MAX_PARTIAL = 5;

export function searchTerms(query: string): string[] {
  const all = [...new Set((query.toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}._-]*/gu) ?? []).map((t) => t.replace(/[._-]+$/, "")))].slice(0, 20);
  const useful = all.filter((t) => !STOP.has(t));
  return useful.length ? useful : all;
}

/** kata pendek harus utuh ("db" tidak cocok dengan "feedback"); kata majemuk cocok juga kalau semua bagiannya ada */
function matcher(term: string): (text: string) => number {
  if (term.length <= 3) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${term.replace(/[.]/g, "\\.")}(?![\\p{L}\\p{N}])`, "gu");
    return (text) => text.match(re)?.length ?? 0;
  }
  const parts = term.split(/[._-]+/).filter(Boolean);
  return (text) => text.split(term).length - 1 || (parts.length > 1 && parts.every((p) => text.includes(p)) ? 1 : 0);
}

export interface Ranked<T> {
  item: T;
  /** diisi hanya kalau tidak ada yang memuat semua kata: kata yang cocok */
  partial?: string[];
}

export function rank<T>(query: string, docs: { item: T; text: string }[], limit: number): Ranked<T>[] {
  const terms = searchTerms(query);
  if (!terms.length || limit <= 0) return [];
  const count = terms.map(matcher);
  const scored = docs
    .map((d) => {
      const text = d.text.toLocaleLowerCase();
      return { item: d.item, hits: count.map((n) => n(text)) };
    })
    .filter((d) => d.hits.some(Boolean));
  const total = (d: { hits: number[] }) => d.hits.reduce((a, b) => a + b, 0);
  const full = scored.filter((d) => d.hits.every(Boolean));
  if (full.length) return full.sort((a, b) => total(b) - total(a)).slice(0, limit).map((d) => ({ item: d.item }));
  const weight = terms.map((_, i) => Math.log(1 + docs.length / Math.max(1, scored.filter((d) => d.hits[i]).length)));
  const score = (d: { hits: number[] }) => d.hits.reduce((s, n, i) => s + (n ? weight[i] : 0), 0);
  const best = Math.max(0, ...scored.map(score));
  return scored
    .filter((d) => score(d) >= best / 2)
    .sort((a, b) => score(b) - score(a) || total(b) - total(a))
    .slice(0, Math.min(limit, MAX_PARTIAL))
    .map((d) => ({ item: d.item, partial: terms.filter((_, i) => d.hits[i]) }));
}

/** keterangan untuk model; field kosong kalau semua kata cocok */
export const partialNote = (r: Ranked<unknown>) => (r.partial ? { cocok: `sebagian: ${r.partial.join(", ")}` } : {});
