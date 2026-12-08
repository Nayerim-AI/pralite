import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Items, planReminder, previewEvents } from "../src/assistant/items.ts";
import { openDb } from "../src/db.ts";
import { alertTimes, describeRepeat, firstOccurrence, nextOccurrence, normalizeRepeat, parseAlerts, repeatWarnings } from "../src/recur.ts";
import { zonedToUtc } from "../src/time.ts";

const TZ = "Asia/Jakarta";
/** waktu lokal WIB → ms */
const wib = (y: number, mo: number, d: number, h = 12, mi = 0) => zonedToUtc(y, mo, d, h, mi, 0, TZ);
/** "YYYY-MM-DD HH:mm" lokal WIB */
const loc = (ms: number | null) => {
  if (ms == null) return null;
  const t = new Date(ms + 7 * 36e5);
  return t.toISOString().slice(0, 16).replace("T", " ");
};
/** N kemunculan berurutan mulai dari kemunculan pertama ≥ start */
const series = (rule: string, start: number, n: number, tz = TZ) => {
  const out: (string | null)[] = [];
  let t = firstOccurrence(rule, tz, start);
  const anchor = t;
  while (t != null && out.length < n) {
    out.push(loc(t));
    t = nextOccurrence(rule, tz, anchor!, t);
  }
  return out;
};

describe("normalisasi & validasi RRULE", () => {
  test("singkatan lama → RRULE", () => {
    expect(normalizeRepeat("daily")).toBe("FREQ=DAILY");
    expect(normalizeRepeat("weekdays")).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
    expect(normalizeRepeat("weekly:mon,thu")).toBe("FREQ=WEEKLY;BYDAY=MO,TH");
    expect(normalizeRepeat("weekly:sen,jum")).toBe("FREQ=WEEKLY;BYDAY=MO,FR");
    expect(normalizeRepeat("monthly:15")).toBe("FREQ=MONTHLY;BYMONTHDAY=15");
    expect(normalizeRepeat("monthly:last")).toBe("FREQ=MONTHLY;BYMONTHDAY=-1");
  });

  test("RRULE dikanonisasi (huruf, urutan, prefix)", () => {
    expect(normalizeRepeat("RRULE:freq=monthly;bymonthday=-1")).toBe("FREQ=MONTHLY;BYMONTHDAY=-1");
    expect(normalizeRepeat("BYDAY=MO;FREQ=WEEKLY;INTERVAL=2")).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO");
    expect(normalizeRepeat("FREQ=MONTHLY;INTERVAL=1;BYDAY=-1FR")).toBe("FREQ=MONTHLY;BYDAY=-1FR");
  });

  test("input salah ditolak dengan pesan jelas", () => {
    expect(() => normalizeRepeat("tiap kapan")).toThrow(/tidak dikenal/);
    expect(() => normalizeRepeat("FREQ=HOURLY")).toThrow(/FREQ harus/);
    expect(() => normalizeRepeat("FREQ=DAILY;BYHOUR=9")).toThrow(/BYHOUR tidak didukung/);
    expect(() => normalizeRepeat("FREQ=MONTHLY;BYMONTHDAY=0")).toThrow(/BYMONTHDAY/);
    expect(() => normalizeRepeat("FREQ=MONTHLY;BYMONTHDAY=32")).toThrow(/BYMONTHDAY/);
    expect(() => normalizeRepeat("FREQ=WEEKLY;BYDAY=1MO")).toThrow(/urutan/);
    expect(() => normalizeRepeat("FREQ=WEEKLY;BYMONTHDAY=1")).toThrow(/WEEKLY/);
    expect(() => normalizeRepeat("FREQ=DAILY;COUNT=3;UNTIL=20270101")).toThrow(/bersamaan/);
    expect(() => normalizeRepeat("FREQ=DAILY;BYSETPOS=1")).toThrow(/BYSETPOS/);
    expect(() => normalizeRepeat("FREQ=DAILY;FREQ=WEEKLY")).toThrow(/dua kali/);
  });
});

describe("kemunculan", () => {
  test("hari terakhir bulan — termasuk Februari & tahun kabisat", () => {
    expect(series("FREQ=MONTHLY;BYMONTHDAY=-1", wib(2026, 12, 8), 4)).toEqual(["2026-12-31 12:00", "2027-01-31 12:00", "2027-02-28 12:00", "2027-03-31 12:00"]);
    expect(series("FREQ=MONTHLY;BYMONTHDAY=-1", wib(2028, 1, 15), 3)).toEqual(["2028-01-31 12:00", "2028-02-29 12:00", "2028-03-31 12:00"]);
    // H-2 dari akhir bulan
    expect(series("FREQ=MONTHLY;BYMONTHDAY=-2", wib(2027, 2, 1), 2)).toEqual(["2027-02-27 12:00", "2027-03-30 12:00"]);
  });

  test("BYMONTHDAY=31 melewati bulan pendek (RFC 5545) + ada peringatan", () => {
    expect(series("FREQ=MONTHLY;BYMONTHDAY=31", wib(2027, 1, 1), 3)).toEqual(["2027-01-31 12:00", "2027-03-31 12:00", "2027-05-31 12:00"]);
    expect(repeatWarnings("FREQ=MONTHLY;BYMONTHDAY=31")[0]).toMatch(/BYMONTHDAY=-1/);
    expect(repeatWarnings("FREQ=MONTHLY;BYMONTHDAY=-1")).toEqual([]);
  });

  test("tanggal 1 tiap bulan", () => {
    expect(series("FREQ=MONTHLY;BYMONTHDAY=1", wib(2026, 12, 8), 3)).toEqual(["2027-01-01 12:00", "2027-02-01 12:00", "2027-03-01 12:00"]);
  });

  test("weekday berurutan: Jumat terakhir, Senin pertama, hari kerja terakhir (BYSETPOS)", () => {
    expect(series("FREQ=MONTHLY;BYDAY=-1FR", wib(2026, 12, 1), 3)).toEqual(["2026-12-25 12:00", "2027-01-29 12:00", "2027-02-26 12:00"]);
    expect(series("FREQ=MONTHLY;BYDAY=1MO", wib(2026, 12, 1), 2)).toEqual(["2026-12-07 12:00", "2027-01-04 12:00"]);
    // Jan 2027 berakhir Minggu → hari kerja terakhir Jumat 29; Feb 2027 berakhir Minggu → Jumat 26
    expect(series("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", wib(2027, 1, 1), 3)).toEqual(["2027-01-29 12:00", "2027-02-26 12:00", "2027-03-31 12:00"]);
  });

  test("Jumat tanggal 13 (BYMONTHDAY ∩ BYDAY)", () => {
    expect(series("FREQ=MONTHLY;BYMONTHDAY=13;BYDAY=FR", wib(2026, 1, 1), 2)).toEqual(["2026-02-13 12:00", "2026-03-13 12:00"]);
  });

  test("INTERVAL: tiap 2 minggu, tiap 3 bulan", () => {
    // Sen 7 Des 2026 sebagai anchor
    expect(series("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", wib(2026, 12, 7, 9), 3)).toEqual(["2026-12-07 09:00", "2026-12-21 09:00", "2027-01-04 09:00"]);
    expect(series("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", wib(2026, 12, 7, 9), 4)).toEqual(["2026-12-07 09:00", "2026-12-10 09:00", "2026-12-21 09:00", "2026-12-24 09:00"]);
    expect(series("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=-1", wib(2026, 12, 8), 3)).toEqual(["2026-12-31 12:00", "2027-03-31 12:00", "2027-06-30 12:00"]);
    expect(series("FREQ=DAILY;INTERVAL=3", wib(2026, 12, 30, 8), 3)).toEqual(["2026-12-30 08:00", "2027-01-02 08:00", "2027-01-05 08:00"]);
  });

  test("INTERVAL tetap konsisten walau anchor maju tiap kemunculan", () => {
    const rule = "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH";
    let due = firstOccurrence(rule, TZ, wib(2026, 12, 7, 9))!;
    const got: string[] = [];
    for (let i = 0; i < 5; i++) {
      got.push(loc(due)!);
      due = nextOccurrence(rule, TZ, due, due)!; // seperti markSent: anchor = jatuh tempo terakhir
    }
    expect(got).toEqual(["2026-12-07 09:00", "2026-12-10 09:00", "2026-12-21 09:00", "2026-12-24 09:00", "2027-01-04 09:00"]);
  });

  test("tahunan: 31 Maret, 29 Februari, Kamis ke-4 November", () => {
    expect(series("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=31", wib(2026, 12, 8), 2)).toEqual(["2027-03-31 12:00", "2028-03-31 12:00"]);
    expect(series("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29", wib(2026, 12, 8), 2)).toEqual(["2028-02-29 12:00", "2032-02-29 12:00"]);
    expect(series("FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", wib(2026, 12, 8), 2)).toEqual(["2027-11-25 12:00", "2028-11-23 12:00"]);
    expect(series("FREQ=YEARLY", wib(2026, 12, 25, 7), 2)).toEqual(["2026-12-25 07:00", "2027-12-25 07:00"]);
  });

  test("UNTIL inklusif lalu habis; aturan mustahil → null", () => {
    expect(series("FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20270228", wib(2026, 12, 8), 10)).toEqual(["2026-12-31 12:00", "2027-01-31 12:00", "2027-02-28 12:00"]);
    expect(firstOccurrence("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", TZ, wib(2026, 12, 8))).toBeNull();
  });

  test("lompat jauh tetap cepat & tepat (mesin mati lama)", () => {
    const anchor = wib(2026, 12, 31);
    const t0 = performance.now();
    expect(loc(nextOccurrence("FREQ=MONTHLY;BYMONTHDAY=-1", TZ, anchor, wib(2030, 2, 10)))).toBe("2030-02-28 12:00");
    expect(loc(nextOccurrence("FREQ=DAILY", TZ, anchor, wib(2034, 6, 1, 13)))).toBe("2034-06-02 12:00");
    expect(performance.now() - t0).toBeLessThan(200);
  });

  test("zona waktu ber-DST: jam lokal tetap", () => {
    const ny = "America/New_York";
    const start = zonedToUtc(2027, 3, 1, 9, 0, 0, ny);
    const a = firstOccurrence("FREQ=WEEKLY;BYDAY=MO", ny, start)!;
    const b = nextOccurrence("FREQ=WEEKLY;BYDAY=MO", ny, a, zonedToUtc(2027, 3, 10, 0, 0, 0, ny))!; // setelah DST mulai 14 Mar
    expect(new Date(a).toISOString()).toBe("2027-03-01T14:00:00.000Z"); // EST
    expect(new Date(b).toISOString()).toBe("2027-03-15T13:00:00.000Z"); // EDT, tetap 09:00 lokal
  });

  test("label manusia", () => {
    expect(describeRepeat("FREQ=MONTHLY;BYMONTHDAY=-1")).toBe("tiap hari terakhir bulan");
    expect(describeRepeat("FREQ=MONTHLY;BYMONTHDAY=1")).toBe("tiap tanggal 1");
    expect(describeRepeat("FREQ=DAILY")).toBe("tiap hari");
    expect(describeRepeat("weekdays")).toBe("tiap hari kerja");
    expect(describeRepeat("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO")).toBe("tiap 2 minggu (Senin)");
    expect(describeRepeat("FREQ=MONTHLY;BYDAY=-1FR")).toBe("tiap bulan, Jumat terakhir");
    expect(describeRepeat("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1")).toBe("tiap bulan, hari kerja (yang terakhir)");
    expect(describeRepeat("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=31")).toBe("tiap tahun, tanggal 31 bulan Maret");
    expect(describeRepeat("FREQ=MONTHLY;BYMONTHDAY=1;COUNT=12")).toBe("tiap tanggal 1, 12×");
  });
});

describe("alert", () => {
  test("parse: ISO 8601 & singkat, kanonik terurut, validasi", () => {
    expect(parseAlerts("-P1D").canon).toBe("-P1D");
    expect(parseAlerts("2h, 1d").canon).toBe("-P1D,-PT2H");
    expect(parseAlerts("-P1DT3H,30m,1w").canon).toBe("-P7D,-P1DT3H,-PT30M");
    expect(parseAlerts("1d,-P1D").canon).toBe("-P1D"); // duplikat dibuang
    expect(parseAlerts("").canon).toBeNull();
    expect(() => parseAlerts("P1D")).toThrow(/negatif/);
    expect(() => parseAlerts("-PT0M")).toThrow(/0 menit/);
    expect(() => parseAlerts("besok")).toThrow(/tidak valid/);
    expect(() => parseAlerts("1m,2m,3m,4m,5m,6m")).toThrow(/maksimal 5/);
  });

  test("hari dihitung di kalender lokal (jam sama), jam sebagai durasi", () => {
    const due = wib(2027, 1, 1, 12);
    expect(alertTimes(due, "-P1D", TZ).map(loc)).toEqual(["2026-12-31 12:00"]);
    expect(alertTimes(due, "-P1D,-PT2H", TZ).map(loc)).toEqual(["2026-12-31 12:00", "2027-01-01 10:00"]);
    expect(alertTimes(wib(2027, 3, 1, 12), "-P1D", TZ).map(loc)).toEqual(["2027-02-28 12:00"]);
  });
});

describe("Items: jadwal reminder + alert", () => {
  const items = () => new Items(openDb("", ":memory:"));

  test("kasus CC BRI: tanggal 1 + alert H-1 = hari terakhir bulan sebelumnya, tanpa dobel", () => {
    const it = items().addReminder({ title: "bayar CC BRI", dueAt: wib(2027, 1, 1), tz: TZ, repeat: "FREQ=MONTHLY;BYMONTHDAY=1", alerts: "-P1D" }, wib(2026, 12, 8));
    expect(previewEvents(it, 6).map((e) => `${loc(e.at)} ${e.kind}`)).toEqual([
      "2026-12-31 12:00 alert", "2027-01-01 12:00 due",
      "2027-01-31 12:00 alert", "2027-02-01 12:00 due",
      "2027-02-28 12:00 alert", "2027-03-01 12:00 due",
    ]);
    expect(it.fire_at).toBe(wib(2026, 12, 31));
  });

  test("when disnap ke kemunculan pertama aturan", () => {
    const p = planReminder({ dueAt: wib(2026, 12, 8, 12), tz: TZ, repeat: "FREQ=MONTHLY;BYMONTHDAY=1" }, wib(2026, 12, 8, 11));
    expect(loc(p.due_at)).toBe("2027-01-01 12:00");
    expect(() => planReminder({ dueAt: wib(2026, 12, 8), tz: TZ, repeat: "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30" })).toThrow(/tidak menghasilkan/);
  });

  test("siklus kirim: alert → jatuh tempo → kemunculan berikutnya (alert dijadwalkan lagi)", () => {
    const db = items();
    const it = db.addReminder({ title: "x", dueAt: wib(2027, 1, 1), tz: TZ, repeat: "FREQ=MONTHLY;BYMONTHDAY=1", alerts: "-P1D" }, wib(2026, 12, 8));
    expect(db.due(wib(2026, 12, 31, 11, 59))).toHaveLength(0);
    let [d] = db.due(wib(2026, 12, 31, 12, 0));
    expect(db.pendingAction(d, wib(2026, 12, 31, 12))).toMatchObject({ kind: "alert", index: 0 });
    db.markAlertSent(d, 0);
    expect(db.get(it.id)!.fire_at).toBe(wib(2027, 1, 1));
    expect(db.due(wib(2026, 12, 31, 18))).toHaveLength(0);
    [d] = db.due(wib(2027, 1, 1, 12));
    expect(db.pendingAction(d, wib(2027, 1, 1, 12))).toEqual({ kind: "due" });
    db.markSent(d, wib(2027, 1, 1, 12));
    const after = db.get(it.id)!;
    expect(loc(after.due_at)).toBe("2027-02-01 12:00");
    expect(loc(after.fire_at)).toBe("2027-01-31 12:00");
    expect(after).toMatchObject({ alerts_sent: 0, fired: 1, status: "pending" });
  });

  test("mesin mati: alert yang terlewat diringkas; lewat jatuh tempo → alert dilewati", () => {
    const db = items();
    const it = db.addReminder({ title: "x", dueAt: wib(2027, 1, 10), tz: TZ, alerts: "-P3D,-P1D" }, wib(2026, 12, 8));
    const row = db.get(it.id)!;
    // nyala lagi setelah dua alert lewat tapi sebelum jatuh tempo → kirim alert terakhir saja
    expect(db.pendingAction(row, wib(2027, 1, 9, 18))).toMatchObject({ kind: "alert", index: 1 });
    // nyala lagi setelah jatuh tempo → langsung reminder utama
    expect(db.pendingAction(row, wib(2027, 1, 10, 13))).toEqual({ kind: "due" });
  });

  test("alert yang sudah lewat saat dibuat tidak dikirim", () => {
    const db = items();
    const it = db.addReminder({ title: "x", dueAt: wib(2026, 12, 9), tz: TZ, alerts: "-P1D,-PT1H" }, wib(2026, 12, 8, 15));
    expect(it.alerts_sent).toBe(1);
    expect(loc(it.fire_at)).toBe("2026-12-09 11:00");
  });

  test("COUNT berhenti setelah N kemunculan", () => {
    const db = items();
    const it = db.addReminder({ title: "cicilan", dueAt: wib(2027, 1, 5), tz: TZ, repeat: "FREQ=MONTHLY;BYMONTHDAY=5;COUNT=2" }, wib(2026, 12, 8));
    expect(previewEvents(it, 6).map((e) => loc(e.at))).toEqual(["2027-01-05 12:00", "2027-02-05 12:00"]);
    db.markSent(db.get(it.id)!, wib(2027, 1, 5));
    expect(db.get(it.id)!.status).toBe("pending");
    db.markSent(db.get(it.id)!, wib(2027, 2, 5));
    expect(db.get(it.id)!).toMatchObject({ status: "sent", fired: 2 });
  });

  test("skip dari tombol alert: berulang maju, sekali-jalan done, tombol basi diabaikan", () => {
    const db = items();
    const r = db.addReminder({ title: "x", dueAt: wib(2027, 1, 1), tz: TZ, repeat: "FREQ=MONTHLY;BYMONTHDAY=1", alerts: "-P1D" }, wib(2026, 12, 8));
    const skipped = db.skip(r.id, r.due_at!, wib(2026, 12, 31, 13))!;
    expect(loc(skipped.due_at)).toBe("2027-02-01 12:00");
    expect(db.skip(r.id, r.due_at!, wib(2026, 12, 31, 14))).toBeNull(); // tombol yang sama ditekan lagi
    const once = db.addReminder({ title: "y", dueAt: wib(2027, 1, 1), tz: TZ, alerts: "-P1D" }, wib(2026, 12, 8));
    expect(db.skip(once.id, once.due_at!)!.status).toBe("done");
  });

  test("update: ganti aturan/alert menjadwal ulang; ganti judul tidak menggeser jadwal", () => {
    const db = items();
    const r = db.addReminder({ title: "x", dueAt: wib(2026, 12, 30), tz: TZ, repeat: "FREQ=MONTHLY;BYMONTHDAY=30" }, wib(2026, 12, 8));
    let u = db.update(r.id, { repeat: "FREQ=MONTHLY;BYMONTHDAY=-1" }, wib(2026, 12, 8));
    expect(loc(u.due_at)).toBe("2026-12-31 12:00");
    u = db.update(r.id, { alerts: "-PT2H" }, wib(2026, 12, 8));
    expect(loc(u.fire_at)).toBe("2026-12-31 10:00");
    u = db.update(r.id, { title: "y" }, wib(2026, 12, 8));
    expect(loc(u.due_at)).toBe("2026-12-31 12:00");
    u = db.update(r.id, { alerts: null }, wib(2026, 12, 8));
    expect(u.fire_at).toBe(u.due_at);
    expect(() => db.update(r.id, { alerts: "besok" })).toThrow();
    expect(db.get(r.id)!.alerts).toBeNull(); // input salah tidak menyimpan setengah
  });

  test("snooze sekali-jalan menjadwal ulang alert; snooze dari alert membuat salinan", () => {
    const db = items();
    const r = db.addReminder({ title: "x", dueAt: wib(2027, 1, 1), tz: TZ, alerts: "-P1D" }, wib(2026, 12, 8));
    const copy = db.snooze(r.id, 60, wib(2026, 12, 31, 12), { copy: true });
    expect(copy.id).not.toBe(r.id);
    expect(db.get(r.id)!.due_at).toBe(wib(2027, 1, 1)); // aslinya tetap
  });
});

describe("migrasi", () => {
  test("repeat lama → RRULE, fire_at diisi, sekali saja", () => {
    const dir = mkdtempSync(join(tmpdir(), "pralite-recur-"));
    try {
      let db = openDb(dir);
      db.query("INSERT INTO items (id,kind,title,due_at,repeat,tz,status,created_at,updated_at) VALUES ('r_1','reminder','x',?,'monthly:30','Asia/Jakarta','pending','','')").run(wib(2026, 12, 30));
      db.query("INSERT INTO items (id,kind,title,due_at,repeat,tz,status,created_at,updated_at) VALUES ('r_2','reminder','y',?,'weekdays','Asia/Jakarta','pending','','')").run(wib(2026, 12, 9));
      db.exec("UPDATE items SET fire_at=NULL; DELETE FROM kv WHERE k='migr:rrule'");
      db.close();
      db = openDb(dir);
      const rows = db.query("SELECT id, repeat, fire_at, due_at FROM items ORDER BY id").all() as any[];
      expect(rows.map((r) => r.repeat)).toEqual(["FREQ=MONTHLY;BYMONTHDAY=30", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"]);
      expect(rows.every((r) => r.fire_at === r.due_at)).toBe(true);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
