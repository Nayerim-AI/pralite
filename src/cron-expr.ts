// Jadwal cron 5 kolom (menit jam tanggal bulan hari), dihitung di zona waktu user — bukan zona server.
// Mendukung `*`, angka, rentang `1-5`, langkah `*/15`, daftar `8,20`, dan nama hari/bulan Inggris (mon, jan).
// Seperti cron biasa: kalau tanggal DAN hari sama-sama dibatasi, cukup salah satunya yang cocok.
import { zonedParts, zonedToUtc } from "./time.ts";

export interface CronExpr {
  minute: number[];
  hour: number[];
  dom: number[];
  month: number[];
  dow: number[];
  domAny: boolean;
  dowAny: boolean;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const HELP = "pakai 5 kolom: menit jam tanggal bulan hari — mis. `0 20 * * *` = tiap hari jam 20:00";

function field(raw: string, label: string, lo: number, hi: number, names: string[] = [], base = 0): number[] {
  const num = (s: string) => {
    const i = names.indexOf(s.toLowerCase());
    const n = i >= 0 ? i + base : /^\d+$/.test(s) ? Number(s) : NaN;
    if (!(n >= lo && n <= hi)) throw new Error(`${label} "${raw}" tidak valid (${lo}–${hi})`);
    return n;
  };
  const out = new Set<number>();
  for (const part of raw.split(",")) {
    const m = /^(\*|[a-z0-9]+)(?:-([a-z0-9]+))?(?:\/(\d+))?$/i.exec(part);
    if (!m || (m[1] === "*" && m[2])) throw new Error(`${label} "${raw}" tidak dikenal; ${HELP}`);
    const step = m[3] ? Number(m[3]) : 1;
    if (step < 1) throw new Error(`${label} "${raw}": langkah minimal 1`);
    const from = m[1] === "*" ? lo : num(m[1]);
    const to = m[1] === "*" ? hi : m[2] ? num(m[2]) : m[3] ? hi : from;
    if (to < from) throw new Error(`${label} "${raw}": rentang terbalik`);
    for (let n = from; n <= to; n += step) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

export function parseCron(expr: string): CronExpr {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`jadwal "${expr}" tidak dikenal; ${HELP}`);
  const dow = [...new Set(field(f[4], "hari", 0, 7, DAYS).map((d) => d % 7))].sort((a, b) => a - b);
  return {
    minute: field(f[0], "menit", 0, 59),
    hour: field(f[1], "jam", 0, 23),
    dom: field(f[2], "tanggal", 1, 31),
    month: field(f[3], "bulan", 1, 12, MONTHS, 1),
    dow,
    domAny: f[2].startsWith("*"),
    dowAny: f[4].startsWith("*"),
  };
}

/** kemunculan pertama SETELAH `after`; null kalau tidak pernah terjadi (mis. 31 Februari) */
export function nextCron(expr: string | CronExpr, tz: string, after: number): number | null {
  const c = typeof expr === "string" ? parseCron(expr) : expr;
  const p = zonedParts(after, tz);
  // 8 tahun: 29 Februari bisa berjarak 8 tahun di sekitar tahun abad
  for (let i = 0; i <= 366 * 8; i++) {
    const day = new Date(Date.UTC(p.y, p.mo - 1, p.d + i));
    const [y, mo, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
    if (!c.month.includes(mo)) continue;
    const dom = c.dom.includes(d);
    const dow = c.dow.includes(day.getUTCDay());
    if (!(c.domAny || c.dowAny ? dom && dow : dom || dow)) continue;
    for (const h of c.hour) {
      if (i === 0 && h < p.h) continue;
      for (const mi of c.minute) {
        const t = zonedToUtc(y, mo, d, h, mi, 0, tz);
        if (t <= after) continue;
        // jam yang dilompati saat pergantian DST tidak ada di hari itu
        const q = zonedParts(t, tz);
        if (q.h === h && q.mi === mi) return t;
      }
    }
  }
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "tiap hari 20:00" untuk pola umum; selain itu ekspresinya apa adanya */
export function describeCron(expr: string): string {
  let c: CronExpr;
  try { c = parseCron(expr); } catch { return expr; }
  const [fm, fh] = expr.trim().split(/\s+/);
  const everyDay = c.domAny && c.dom.length === 31 && c.month.length === 12;
  if (!everyDay) return expr;
  const wd = c.dow.length === 7 ? "" : c.dow.join() === "1,2,3,4,5" ? "Senin–Jumat" : c.dow.map((d) => HARI[d]).join(", ");
  if (c.hour.length === 24 && !wd) {
    const step = /^\*\/(\d+)$/.exec(fm);
    if (fm === "*") return "tiap menit";
    if (step && 60 % Number(step[1]) === 0) return `tiap ${step[1]} menit`;
    if (c.minute.length === 1) return c.minute[0] ? `tiap jam, menit ke-${c.minute[0]}` : "tiap jam";
  }
  if (c.minute.length !== 1 || c.hour.length > 4 || fh === "*") return expr;
  return `tiap ${wd || "hari"} ${c.hour.map((h) => `${pad(h)}:${pad(c.minute[0])}`).join(", ")}`;
}
