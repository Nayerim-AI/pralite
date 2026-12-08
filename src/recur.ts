/**
 * Aturan ulang & alert reminder — subset iCalendar (RFC 5545), tanpa dependency.
 *
 * RRULE yang didukung: FREQ (DAILY|WEEKLY|MONTHLY|YEARLY), INTERVAL, BYDAY (termasuk urutan:
 * 1MO, -1FR), BYMONTHDAY (termasuk negatif: -1 = hari terakhir bulan), BYMONTH, BYSETPOS,
 * COUNT, UNTIL. Jam kemunculan = jam lokal dari jatuh tempo pertama (anchor).
 * Singkatan lama tetap diterima dan dinormalisasi: daily | weekdays | weekly:mon,thu | monthly:15 | monthly:last.
 *
 * Alert (mirip VALARM TRIGGER): offset sebelum jatuh tempo, mis. -P1D, -PT2H, -P1DT3H, atau singkat
 * 1d / 2h / 30m / 1w. Bagian hari/minggu dihitung di kalender lokal (jam tetap sama), bagian jam/menit
 * sebagai durasi absolut.
 */
import { zonedParts, zonedToUtc } from "./time.ts";

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export interface WeekdayNum { wd: number; n?: number } // wd 0 = Minggu; n = urutan (±)
export interface Rule {
  freq: Freq;
  interval: number;
  byday: WeekdayNum[];
  bymonthday: number[];
  bymonth: number[];
  bysetpos: number[];
  count?: number;
  /** tanggal lokal terakhir (inklusif), sebagai nomor hari */
  until?: number;
}

const WD_CODE = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WD_ALIAS: Record<string, number> = { min: 0, sun: 0, sen: 1, mon: 1, sel: 2, tue: 2, rab: 3, wed: 3, kam: 4, thu: 4, jum: 5, fri: 5, sab: 6, sat: 6 };
const SUPPORTED = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "COUNT", "UNTIL"]);
const HELP = "contoh: FREQ=MONTHLY;BYMONTHDAY=-1 (hari terakhir bulan) · FREQ=WEEKLY;BYDAY=MO,TH · FREQ=MONTHLY;BYDAY=-1FR · FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=31";

// ---------- kalender murni (nomor hari sejak epoch, UTC sebagai kalender) ----------

const DAY = 864e5;
const dayNum = (y: number, mo: number, d: number) => Math.round(Date.UTC(y, mo - 1, d) / DAY);
const fromDay = (n: number) => {
  const t = new Date(n * DAY);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() };
};
const daysIn = (y: number, mo: number) => new Date(Date.UTC(y, mo, 0)).getUTCDate();

// ---------- parse & normalisasi ----------

/** singkatan lama → string RRULE; RRULE dikembalikan dalam bentuk kanonik */
export function normalizeRepeat(input: string): string {
  const s = input.trim().replace(/^RRULE:/i, "");
  const low = s.toLowerCase();
  if (low === "daily" || low === "harian") return "FREQ=DAILY";
  if (low === "weekdays" || low === "hari kerja") return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
  let m = /^weekly:([a-z,\s]+)$/.exec(low);
  if (m) {
    const days = m[1].split(",").map((x) => WD_ALIAS[x.trim().slice(0, 3)]);
    if (!days.length || days.some((d) => d === undefined)) throw new Error(`hari tidak dikenal di "${input}" (pakai mon,tue,wed,thu,fri,sat,sun)`);
    return `FREQ=WEEKLY;BYDAY=${days.map((d) => WD_CODE[d]).join(",")}`;
  }
  m = /^monthly:(last|-?\d{1,2})$/.exec(low);
  if (m) return toRRule(parseRule(`FREQ=MONTHLY;BYMONTHDAY=${m[1] === "last" ? -1 : m[1]}`));
  if (!/FREQ=/i.test(s)) throw new Error(`aturan ulang tidak dikenal: "${input}". Pakai RRULE, ${HELP}`);
  return toRRule(parseRule(s));
}

const ints = (v: string, key: string, lo: number, hi: number, allowNeg = false) =>
  v.split(",").map((x) => {
    const n = Number(x.trim());
    const ok = Number.isInteger(n) && n !== 0 && Math.abs(n) >= lo && Math.abs(n) <= hi && (allowNeg || n > 0);
    if (!ok) throw new Error(`${key}=${v} tidak valid (${allowNeg ? `±${lo}..${hi}` : `${lo}..${hi}`})`);
    return n;
  });

export function parseRule(s: string): Rule {
  const parts = new Map<string, string>();
  for (const seg of s.trim().replace(/^RRULE:/i, "").split(";").filter((x) => x.trim())) {
    const [k, v] = seg.split("=").map((x) => x?.trim() ?? "");
    const key = k.toUpperCase();
    if (!v) throw new Error(`bagian RRULE "${seg}" tidak lengkap`);
    if (!SUPPORTED.has(key)) throw new Error(`${key} tidak didukung (yang didukung: ${[...SUPPORTED].join(", ")})`);
    if (parts.has(key)) throw new Error(`${key} muncul dua kali`);
    parts.set(key, v.toUpperCase());
  }
  const freq = parts.get("FREQ") as Freq;
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) throw new Error(`FREQ harus DAILY | WEEKLY | MONTHLY | YEARLY (${HELP})`);
  const r: Rule = { freq, interval: 1, byday: [], bymonthday: [], bymonth: [], bysetpos: [] };
  if (parts.has("INTERVAL")) r.interval = ints(parts.get("INTERVAL")!, "INTERVAL", 1, 1000)[0];
  if (parts.has("BYMONTHDAY")) r.bymonthday = ints(parts.get("BYMONTHDAY")!, "BYMONTHDAY", 1, 31, true);
  if (parts.has("BYMONTH")) r.bymonth = ints(parts.get("BYMONTH")!, "BYMONTH", 1, 12);
  if (parts.has("BYSETPOS")) r.bysetpos = ints(parts.get("BYSETPOS")!, "BYSETPOS", 1, 366, true);
  if (parts.has("BYDAY")) {
    r.byday = parts.get("BYDAY")!.split(",").map((x) => {
      const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x.trim());
      if (!m) throw new Error(`BYDAY "${x}" tidak valid (pakai MO,TU,… atau urutan seperti 1MO, -1FR)`);
      const n = m[1] ? Number(m[1]) : undefined;
      if (n !== undefined && (n === 0 || Math.abs(n) > 53)) throw new Error(`urutan BYDAY "${x}" tidak valid`);
      return n === undefined ? { wd: WD_CODE.indexOf(m[2]) } : { wd: WD_CODE.indexOf(m[2]), n };
    });
    if (r.byday.some((b) => b.n !== undefined)) {
      if (freq === "DAILY" || freq === "WEEKLY") throw new Error("BYDAY dengan urutan (1MO, -1FR) hanya untuk FREQ=MONTHLY/YEARLY");
      if ((freq === "MONTHLY" || r.bymonth.length) && r.byday.some((b) => Math.abs(b.n ?? 0) > 5)) throw new Error("urutan BYDAY dalam bulan maksimal ±5");
    }
  }
  if (r.bymonthday.length && freq === "WEEKLY") throw new Error("BYMONTHDAY tidak boleh dengan FREQ=WEEKLY");
  if (r.bysetpos.length && !r.byday.length && !r.bymonthday.length && !r.bymonth.length) throw new Error("BYSETPOS butuh BYDAY/BYMONTHDAY/BYMONTH");
  if (parts.has("COUNT") && parts.has("UNTIL")) throw new Error("COUNT dan UNTIL tidak boleh bersamaan");
  if (parts.has("COUNT")) r.count = ints(parts.get("COUNT")!, "COUNT", 1, 100000)[0];
  if (parts.has("UNTIL")) {
    const m = /^(\d{4})(\d{2})(\d{2})(T\d{6}Z?)?$/.exec(parts.get("UNTIL")!);
    if (!m) throw new Error("UNTIL harus YYYYMMDD (mis. 20271231)");
    r.until = dayNum(+m[1], +m[2], +m[3]);
  }
  return r;
}

export function toRRule(r: Rule): string {
  const out = [`FREQ=${r.freq}`];
  if (r.interval > 1) out.push(`INTERVAL=${r.interval}`);
  if (r.bymonth.length) out.push(`BYMONTH=${r.bymonth.join(",")}`);
  if (r.bymonthday.length) out.push(`BYMONTHDAY=${r.bymonthday.join(",")}`);
  if (r.byday.length) out.push(`BYDAY=${r.byday.map((b) => `${b.n ?? ""}${WD_CODE[b.wd]}`).join(",")}`);
  if (r.bysetpos.length) out.push(`BYSETPOS=${r.bysetpos.join(",")}`);
  if (r.count) out.push(`COUNT=${r.count}`);
  if (r.until !== undefined) {
    const u = fromDay(r.until);
    out.push(`UNTIL=${u.y}${String(u.mo).padStart(2, "0")}${String(u.d).padStart(2, "0")}`);
  }
  return out.join(";");
}

/** RRULE atau singkatan → Rule */
export const ruleOf = (repeat: string) => parseRule(normalizeRepeat(repeat));

// ---------- ekspansi per periode ----------

/** hari-hari dalam bulan (y,mo) yang cocok dengan BYDAY (urutan dihitung dalam bulan) */
function monthByDay(y: number, mo: number, byday: WeekdayNum[]): number[] {
  const first = dayNum(y, mo, 1), len = daysIn(y, mo);
  return spanByDay(first, len, byday);
}
/** hari-hari dalam rentang [start, start+len) yang cocok BYDAY; urutan relatif ke rentang */
function spanByDay(start: number, len: number, byday: WeekdayNum[]): number[] {
  const out = new Set<number>();
  for (const b of byday) {
    const hits: number[] = [];
    for (let i = 0; i < len; i++) if (fromDay(start + i).wd === b.wd) hits.push(start + i);
    if (b.n === undefined) hits.forEach((h) => out.add(h));
    else {
      const h = b.n > 0 ? hits[b.n - 1] : hits[hits.length + b.n];
      if (h !== undefined) out.add(h);
    }
  }
  return [...out];
}
/** BYMONTHDAY (boleh negatif) untuk bulan (y,mo); tanggal yang tidak ada dilewati (RFC 5545) */
function monthDays(y: number, mo: number, bymonthday: number[]): number[] {
  const len = daysIn(y, mo);
  return bymonthday.map((d) => (d > 0 ? d : len + d + 1)).filter((d) => d >= 1 && d <= len).map((d) => dayNum(y, mo, d));
}

/** kandidat hari untuk periode ke-k (relatif ke periode anchor), sebelum BYSETPOS */
function periodDays(r: Rule, a: { y: number; mo: number; d: number; wd: number; day: number }, k: number): number[] {
  const inMonth = (n: number) => !r.bymonth.length || r.bymonth.includes(fromDay(n).mo);
  const weekdayOk = (n: number) => !r.byday.length || r.byday.some((b) => b.wd === fromDay(n).wd);
  const mdayOk = (n: number) => {
    if (!r.bymonthday.length) return true;
    const p = fromDay(n), len = daysIn(p.y, p.mo);
    return r.bymonthday.some((d) => (d > 0 ? d : len + d + 1) === p.d);
  };
  const step = k * r.interval;
  if (r.freq === "DAILY") {
    const n = a.day + step;
    return inMonth(n) && mdayOk(n) && weekdayOk(n) ? [n] : [];
  }
  if (r.freq === "WEEKLY") {
    const weekStart = a.day - ((a.wd + 6) % 7) + 7 * step; // minggu mulai Senin (WKST=MO)
    const wds = r.byday.length ? r.byday.map((b) => b.wd) : [a.wd];
    const out: number[] = [];
    for (let i = 0; i < 7; i++) if (wds.includes(fromDay(weekStart + i).wd) && inMonth(weekStart + i)) out.push(weekStart + i);
    return out;
  }
  const monthSet = (y: number, mo: number): number[] => {
    if (r.bymonthday.length) return monthDays(y, mo, r.bymonthday).filter((n) => !r.byday.length || weekdayOk(n));
    if (r.byday.length) return monthByDay(y, mo, r.byday);
    return monthDays(y, mo, [a.d]);
  };
  if (r.freq === "MONTHLY") {
    const idx = a.y * 12 + (a.mo - 1) + step;
    const y = Math.floor(idx / 12), mo = (idx % 12) + 1;
    if (r.bymonth.length && !r.bymonth.includes(mo)) return [];
    return monthSet(y, mo);
  }
  // YEARLY
  const y = a.y + step;
  if (r.bymonth.length) return r.bymonth.flatMap((mo) => monthSet(y, mo));
  if (r.bymonthday.length) return Array.from({ length: 12 }, (_, i) => monthSet(y, i + 1)).flat();
  if (r.byday.length) {
    const start = dayNum(y, 1, 1);
    return spanByDay(start, dayNum(y + 1, 1, 1) - start, r.byday);
  }
  return monthDays(y, a.mo, [a.d]);
}

/** periode ke berapa (relatif anchor) yang memuat hari `n` — untuk lompat langsung ke dekat `after` */
function periodIndex(r: Rule, a: { y: number; mo: number; day: number; wd: number }, n: number): number {
  const p = fromDay(n);
  const raw =
    r.freq === "DAILY" ? n - a.day
    : r.freq === "WEEKLY" ? Math.floor((n - (a.day - ((a.wd + 6) % 7))) / 7)
    : r.freq === "MONTHLY" ? (p.y - a.y) * 12 + (p.mo - a.mo)
    : p.y - a.y;
  return Math.floor(raw / r.interval);
}

const MAX_PERIODS: Record<Freq, number> = { DAILY: 3000, WEEKLY: 800, MONTHLY: 600, YEARLY: 60 };

/**
 * Kemunculan berikutnya SETELAH `after` (ms) dengan jam lokal anchor, atau null kalau aturan sudah
 * habis (UNTIL lewat). COUNT tidak dihitung di sini (butuh jumlah yang sudah terkirim) — lihat Items.
 */
export function nextOccurrence(repeat: string | Rule, tz: string, anchor: number, after = anchor): number | null {
  const r = typeof repeat === "string" ? ruleOf(repeat) : repeat;
  const ap = zonedParts(anchor, tz);
  const a = { y: ap.y, mo: ap.mo, d: ap.d, wd: ap.wd, day: dayNum(ap.y, ap.mo, ap.d) };
  const msPart = ((anchor % 1000) + 1000) % 1000; // zonedParts membuang milidetik — pertahankan supaya kemunculan = anchor persis
  const sp = zonedParts(Math.max(after, anchor), tz);
  const k0 = Math.max(0, periodIndex(r, a, dayNum(sp.y, sp.mo, sp.d)) - 1);
  for (let k = k0; k <= k0 + MAX_PERIODS[r.freq]; k++) {
    let days = [...new Set(periodDays(r, a, k))].sort((x, y) => x - y);
    if (r.bysetpos.length) {
      const all = days;
      days = [...new Set(r.bysetpos.map((p) => (p > 0 ? all[p - 1] : all[all.length + p])).filter((x) => x !== undefined))].sort((x, y) => x - y);
    }
    for (const n of days) {
      if (r.until !== undefined && n > r.until) return null;
      const p = fromDay(n);
      const t = zonedToUtc(p.y, p.mo, p.d, ap.h, ap.mi, ap.s, tz) + msPart;
      if (t > after) return t;
    }
  }
  return null;
}

/** kemunculan pertama ≥ `start` (dipakai saat reminder dibuat/diubah: jatuh tempo "disnap" ke aturan) */
export function firstOccurrence(repeat: string | Rule, tz: string, start: number): number | null {
  return nextOccurrence(repeat, tz, start, start - 1);
}

// ---------- alert ----------

export interface Offset { days: number; ms: number } // keduanya ≥ 0, artinya "sebelum"

/** "-P1D,-PT2H" / "1d, 2h" → offset; dinormalisasi ke string kanonik terurut (paling awal dulu) */
export function parseAlerts(input: string | null | undefined): { list: Offset[]; canon: string | null } {
  if (!input || !input.trim()) return { list: [], canon: null };
  const list = input.split(",").map((raw) => {
    const s = raw.trim().toUpperCase();
    let m = /^(\d+)\s*(W|D|H|M|MIN)$/.exec(s);
    if (m) {
      const n = +m[1], u = m[2];
      return u === "W" ? { days: 7 * n, ms: 0 } : u === "D" ? { days: n, ms: 0 } : { days: 0, ms: n * (u === "H" ? 36e5 : 6e4) };
    }
    m = /^-?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(s);
    if (!m || s.replace(/^-?P/, "") === "" || /T$/.test(s)) throw new Error(`alert "${raw.trim()}" tidak valid (pakai -P1D, -PT2H, -P1DT3H, atau 1d / 2h / 30m)`);
    if (s.startsWith("P")) throw new Error(`alert "${raw.trim()}" harus negatif (sebelum jatuh tempo), mis. -${s}`);
    return { days: 7 * +(m[1] ?? 0) + +(m[2] ?? 0), ms: +(m[3] ?? 0) * 36e5 + +(m[4] ?? 0) * 6e4 };
  });
  for (const o of list) {
    if (o.days === 0 && o.ms === 0) throw new Error("alert 0 menit tidak berguna — itu sama dengan reminder-nya sendiri");
    if (o.days > 366) throw new Error("alert maksimal 366 hari sebelum");
  }
  const key = (o: Offset) => o.days * DAY + o.ms;
  const uniq = [...new Map(list.map((o) => [key(o), o])).values()].sort((x, y) => key(y) - key(x));
  if (uniq.length > 5) throw new Error("maksimal 5 alert per reminder");
  return { list: uniq, canon: uniq.map(fmtOffset).join(",") };
}

export function fmtOffset(o: Offset) {
  const h = Math.floor(o.ms / 36e5), m = Math.round((o.ms % 36e5) / 6e4);
  const time = h || m ? `T${h ? `${h}H` : ""}${m ? `${m}M` : ""}` : "";
  return `-P${o.days ? `${o.days}D` : ""}${time}`;
}

/** waktu alert untuk satu jatuh tempo, urut naik (paling awal dulu) */
export function alertTimes(dueAt: number, alerts: string | Offset[] | null | undefined, tz: string): number[] {
  const list = Array.isArray(alerts) ? alerts : parseAlerts(alerts).list;
  return list
    .map((o) => {
      let t = dueAt;
      if (o.days) {
        const p = zonedParts(dueAt, tz);
        const d = fromDay(dayNum(p.y, p.mo, p.d) - o.days);
        t = zonedToUtc(d.y, d.mo, d.d, p.h, p.mi, p.s, tz) + (((dueAt % 1000) + 1000) % 1000);
      }
      return t - o.ms;
    })
    .sort((x, y) => x - y);
}

/** "1 hari", "2 jam", "1 hari 3 jam" — teks offset untuk manusia */
export function describeOffset(o: Offset) {
  const parts: string[] = [];
  if (o.days) parts.push(o.days % 7 === 0 ? `${o.days / 7} minggu` : `${o.days} hari`);
  const h = Math.floor(o.ms / 36e5), m = Math.round((o.ms % 36e5) / 6e4);
  if (h) parts.push(`${h} jam`);
  if (m) parts.push(`${m} menit`);
  return parts.join(" ");
}

// ---------- label manusia ----------

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const ord = (n: number, unit: string) => (n === -1 ? `${unit} terakhir` : n < 0 ? `${unit} ke-${-n} dari akhir` : `${unit} ke-${n}`);

/** "tiap hari terakhir bulan", "tiap 2 minggu (Senin, Kamis)", … */
export function describeRepeat(repeat: string | null | undefined): string {
  if (!repeat) return "";
  let r: Rule;
  try { r = ruleOf(repeat); } catch { return repeat; }
  const every = (unit: string) => (r.interval > 1 ? `tiap ${r.interval} ${unit}` : `tiap ${unit}`);
  const wdList = (list: WeekdayNum[]) => {
    const plain = list.filter((b) => b.n === undefined).map((b) => b.wd);
    const sorted = [...plain].sort((x, y) => ((x + 6) % 7) - ((y + 6) % 7)).join(",");
    if (sorted === "1,2,3,4,5" && list.length === 5) return "hari kerja";
    if (sorted === "6,0" && list.length === 2) return "akhir pekan";
    return list.map((b) => (b.n === undefined ? HARI[b.wd] : ord(b.n, HARI[b.wd]))).join(", ");
  };
  const mdays = r.bymonthday.map((d) => (d === -1 ? "hari terakhir" : d < 0 ? `${-d - 1} hari sebelum akhir` : `tanggal ${d}`)).join(", ");
  const months = r.bymonth.map((m) => BULAN[m - 1]).join(", ");
  const pos = r.bysetpos.length ? ` (${r.bysetpos.map((p) => (p === -1 ? "yang terakhir" : p === 1 ? "yang pertama" : p < 0 ? `ke-${-p} dari akhir` : `ke-${p}`)).join(", ")})` : "";
  let base: string;
  if (r.freq === "DAILY") base = r.byday.length ? `${every("hari")} (${wdList(r.byday)})` : every("hari");
  else if (r.freq === "WEEKLY") {
    const w = r.byday.length ? wdList(r.byday) : "";
    base = r.interval === 1 && w === "hari kerja" ? "tiap hari kerja" : r.interval === 1 && w ? `tiap ${w}` : `${every("minggu")}${w ? ` (${w})` : ""}`;
  } else if (r.freq === "MONTHLY") {
    const what = [mdays, r.byday.length ? wdList(r.byday) : ""].filter(Boolean).join(" yang jatuh di ");
    base = what ? `${every("bulan")}, ${what}${pos}` : every("bulan");
    if (r.interval === 1 && r.bymonthday.length === 1 && !r.byday.length) base = r.bymonthday[0] === -1 ? "tiap hari terakhir bulan" : `tiap ${mdays}`;
  } else {
    const what = [mdays, r.byday.length ? wdList(r.byday) : ""].filter(Boolean).join(" ");
    base = `${every("tahun")}${what || months ? `, ${[what, months && `bulan ${months}`].filter(Boolean).join(" ")}` : ""}${pos}`;
  }
  if (r.freq !== "YEARLY" && months) base += ` (hanya ${months})`;
  if (r.count) base += `, ${r.count}×`;
  if (r.until !== undefined) {
    const u = fromDay(r.until);
    base += `, sampai ${u.d} ${BULAN[u.mo - 1]} ${u.y}`;
  }
  return base;
}

/** catatan jebakan umum untuk ditampilkan ke LLM/user */
export function repeatWarnings(repeat: string | null | undefined): string[] {
  if (!repeat) return [];
  const r = ruleOf(repeat);
  const w: string[] = [];
  const big = r.bymonthday.filter((d) => d >= 29);
  if (big.length && (r.freq === "MONTHLY" || (r.freq === "YEARLY" && !r.bymonth.length)))
    w.push(`BYMONTHDAY=${big.join(",")} dilewati di bulan yang tidak punya tanggal itu. Untuk hari terakhir bulan pakai BYMONTHDAY=-1.`);
  return w;
}

