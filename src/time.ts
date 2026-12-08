/**
 * Waktu & zona waktu tanpa dependency (Intl).
 * Semua waktu disimpan sebagai epoch ms UTC; zona waktu user hanya untuk tampilan dan
 * untuk menafsirkan waktu lokal (ISO tanpa offset, reminder berulang, reset harian).
 */

export interface LocalParts {
  y: number;
  mo: number; // 1-12
  d: number;
  h: number;
  mi: number;
  s: number;
  /** 0 = Minggu */
  wd: number;
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const fmtCache = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

export function validTz(tz: string) {
  try {
    fmt(tz);
    return true;
  } catch {
    return false;
  }
}

/** komponen waktu lokal di zona `tz` untuk instan `ms` */
export function zonedParts(ms: number, tz: string): LocalParts {
  const o: any = {};
  for (const p of fmt(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, wd: WD[o.weekday] ?? 0 };
}

/** offset zona waktu (ms) pada instan `ms`: lokal − UTC */
export function tzOffset(ms: number, tz: string) {
  const p = zonedParts(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** waktu lokal (komponen) di zona `tz` → epoch ms UTC */
export function zonedToUtc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, tz = "UTC"): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = guess - tzOffset(guess, tz);
  t = guess - tzOffset(t, tz); // koreksi di sekitar pergantian DST
  return t;
}

const ISO = /^\s*(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?\s*$/i;

export const hasOffset = (s: string) => !!ISO.exec(s)?.[7];

/** ISO dengan offset → apa adanya; ISO tanpa offset → ditafsirkan di zona `tz` (bukan zona server). */
export function parseIsoInTz(s: string, tz: string): number {
  const m = ISO.exec(s);
  if (!m) throw new Error(`format waktu tidak dikenal: ${s}`);
  if (m[7]) {
    const t = Date.parse(s.trim().replace(" ", "T"));
    if (Number.isNaN(t)) throw new Error(`format waktu tidak dikenal: ${s}`);
    return t;
  }
  return zonedToUtc(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), tz);
}

const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "Sen 09 Des 10:00" di zona `tz` */
export function fmtLocal(ms: number, tz: string, withDate = true) {
  const p = zonedParts(ms, tz);
  const hm = `${pad(p.h)}:${pad(p.mi)}`;
  return withDate ? `${HARI[p.wd]} ${pad(p.d)} ${BULAN[p.mo - 1]} ${hm}` : hm;
}

/** ISO lokal dengan offset, mis. 2026-12-09T10:00:00+07:00 (untuk prompt LLM) */
export function isoLocal(ms: number, tz: string) {
  const p = zonedParts(ms, tz);
  const off = Math.round(tzOffset(ms, tz) / 60000);
  const sign = off >= 0 ? "+" : "-";
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

const DAYS: Record<string, number> = { min: 0, sun: 0, sen: 1, mon: 1, sel: 2, tue: 2, rab: 3, wed: 3, kam: 4, thu: 4, jum: 5, fri: 5, sab: 6, sat: 6 };

/** validasi aturan ulang: daily | weekdays | weekly:mon,thu | monthly:15 */
export function parseRepeat(r: string): { kind: "daily" | "weekdays" | "weekly" | "monthly"; days?: number[]; dom?: number } {
  const s = r.trim().toLowerCase();
  if (s === "daily" || s === "harian") return { kind: "daily" };
  if (s === "weekdays" || s === "hari kerja") return { kind: "weekdays" };
  let m = /^weekly:([a-z,\s]+)$/.exec(s);
  if (m) {
    const days = m[1].split(",").map((x) => DAYS[x.trim().slice(0, 3)]);
    if (!days.length || days.some((d) => d === undefined)) throw new Error(`hari tidak dikenal di "${r}" (pakai mon,tue,wed,thu,fri,sat,sun)`);
    return { kind: "weekly", days };
  }
  m = /^monthly:(\d{1,2})$/.exec(s);
  if (m && +m[1] >= 1 && +m[1] <= 31) return { kind: "monthly", dom: +m[1] };
  throw new Error(`aturan ulang tidak dikenal: "${r}" (daily | weekdays | weekly:mon,thu | monthly:15)`);
}

/** kemunculan berikutnya SETELAH `after` dengan jam lokal yang sama seperti `anchor` */
export function nextOccurrence(repeat: string, tz: string, anchor: number, after = anchor): number {
  const rule = parseRepeat(repeat);
  const a = zonedParts(anchor, tz);
  const start = zonedParts(after, tz);
  for (let i = 0; i <= 400; i++) {
    // hari kalender lokal ke-i setelah `after` (pakai UTC sebagai kalender murni)
    const day = new Date(Date.UTC(start.y, start.mo - 1, start.d + i));
    const y = day.getUTCFullYear(), mo = day.getUTCMonth() + 1, d = day.getUTCDate(), wd = day.getUTCDay();
    const ok =
      rule.kind === "daily" ? true
      : rule.kind === "weekdays" ? wd >= 1 && wd <= 5
      : rule.kind === "weekly" ? rule.days!.includes(wd)
      : d === rule.dom;
    if (!ok) continue;
    const t = zonedToUtc(y, mo, d, a.h, a.mi, a.s, tz);
    if (t > after) return t;
  }
  throw new Error(`tidak ada kemunculan berikutnya untuk "${repeat}"`);
}

/** instan terakhir ≤ ms ketika jam lokal = `hour`:00 (batas "hari" untuk reset harian) */
export function lastBoundary(ms: number, tz: string, hour: number): number {
  const p = zonedParts(ms, tz);
  let t = zonedToUtc(p.y, p.mo, p.d, hour, 0, 0, tz);
  if (t > ms) {
    const prev = new Date(Date.UTC(p.y, p.mo - 1, p.d - 1));
    t = zonedToUtc(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate(), hour, 0, 0, tz);
  }
  return t;
}
