import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Assistant } from "../src/assistant/assistant.ts";
import { Crons, listScripts, runScript, scriptsDir } from "../src/assistant/crons.ts";
import { describeCron, nextCron, parseCron } from "../src/cron-expr.ts";
import { Harness } from "../src/harness.ts";
import { loadConfig } from "../src/config.ts";

const WIB = "Asia/Jakarta";
const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());

describe("jadwal cron", () => {
  test("dihitung di zona waktu user, bukan zona server", () => {
    expect(iso(nextCron("0 20 * * *", WIB, at("2026-12-23T12:59:59Z")))).toBe("2026-12-23T13:00:00.000Z");
    // tepat di jadwalnya → besok, bukan sekarang lagi
    expect(iso(nextCron("0 20 * * *", WIB, at("2026-12-23T13:00:00Z")))).toBe("2026-12-24T13:00:00.000Z");
    // 22:00 WIB di 31 Des → jadwal 01:00 jatuh di tahun baru
    expect(iso(nextCron("0 1 * * *", WIB, at("2026-12-31T15:00:00Z")))).toBe("2026-12-31T18:00:00.000Z");
  });

  test("langkah, daftar, rentang, nama hari, dan Minggu = 0 atau 7", () => {
    expect(parseCron("*/20 8,20 * * mon-fri")).toMatchObject({ minute: [0, 20, 40], hour: [8, 20], dow: [1, 2, 3, 4, 5] });
    expect(parseCron("0 0 * jan,dec 7").dow).toEqual([0]);
    expect(iso(nextCron("0 9 * * 1", WIB, at("2026-12-23T00:00:00Z")))).toBe("2026-12-28T02:00:00.000Z");
    expect(iso(nextCron("*/30 * * * *", WIB, at("2026-12-23T10:29:00Z")))).toBe("2026-12-23T10:30:00.000Z");
  });

  test("tanggal dan hari sama-sama dibatasi → salah satu cukup", () => {
    // Jumat 25 Des lebih dulu daripada tanggal 1
    expect(iso(nextCron("0 0 1 * 5", "UTC", at("2026-12-23T00:00:00Z")))).toBe("2026-12-25T00:00:00.000Z");
    expect(iso(nextCron("0 0 1 * 5", "UTC", at("2026-12-25T00:00:00Z")))).toBe("2027-01-01T00:00:00.000Z");
  });

  test("tanggal langka tetap ketemu, yang mustahil null, jam yang hilang saat DST dilewati", () => {
    expect(iso(nextCron("0 0 29 2 *", "UTC", at("2026-12-23T00:00:00Z")))).toBe("2028-02-29T00:00:00.000Z");
    expect(nextCron("0 0 31 2 *", "UTC", at("2026-12-23T00:00:00Z"))).toBeNull();
    // 14 Mar 2027 02:30 tidak ada di New York
    expect(iso(nextCron("30 2 * * *", "America/New_York", at("2027-03-13T12:00:00Z")))).toBe("2027-03-15T06:30:00.000Z");
  });

  test("jadwal salah ditolak dengan pesan jelas", () => {
    for (const bad of ["", "0 20 * *", "60 1 * * *", "0 24 * * *", "0 0 0 * *", "5-1 * * * *", "*/0 * * * *", "a b c d e", "0 0 * * 8"]) expect(() => parseCron(bad)).toThrow();
  });

  test("label manusia untuk pola umum, selain itu apa adanya", () => {
    expect(describeCron("0 20 * * *")).toBe("tiap hari 20:00");
    expect(describeCron("5 8,20 * * *")).toBe("tiap hari 08:05, 20:05");
    expect(describeCron("0 7 * * 1-5")).toBe("tiap Senin–Jumat 07:00");
    expect(describeCron("0 7 * * 0")).toBe("tiap Minggu 07:00");
    expect(describeCron("*/30 * * * *")).toBe("tiap 30 menit");
    expect(describeCron("0 * * * *")).toBe("tiap jam");
    expect(describeCron("0 7 1 * *")).toBe("0 7 1 * *");
    expect(describeCron("0 7 * 6 *")).toBe("0 7 * 6 *");
  });
});

const open: { close(): void }[] = [];
afterEach(() => { for (const x of open.splice(0)) x.close(); });

const SCRIPTS: Record<string, string> = {
  "ok.ts": `console.log("halo", process.env.PRALITE_CRON_NAME, process.env.PRALITE_CRON_AT)`,
  "diam.ts": ``,
  "gagal.ts": `console.log("sebagian"); console.error("ssh: tidak tersambung"); process.exit(3)`,
  "lama.ts": `await Bun.sleep(60_000)`,
};

function setup() {
  const homeDir = mkdtempSync(join(tmpdir(), "pralite-cron-"));
  mkdirSync(scriptsDir({ homeDir }), { recursive: true });
  for (const [f, body] of Object.entries(SCRIPTS)) writeFileSync(join(scriptsDir({ homeDir }), f), body);
  const a = Assistant.load({ homeDir, timezone: WIB, telegram: { allowUsers: ["42"] } as any }, { dbFile: ":memory:" });
  const sent: { chat: string; text: string }[] = [];
  a.notifier = { send: async (chat, text) => void sent.push({ chat, text }) };
  a.runsCrons = true;
  open.push(a);
  return { a, sent, homeDir };
}
const outbox = (a: Assistant) => a.h.db.query("SELECT chat_id, reply FROM outbox WHERE mode='notify' ORDER BY id").all() as { chat_id: string; reply: string }[];

describe("menjalankan cron", () => {
  const T = at("2026-12-23T12:00:00Z"); // 19:00 WIB
  const JAM20 = at("2026-12-23T13:00:00Z");

  test("jatuh tempo → skrip jalan sekali, hasilnya ke chat tujuan, jadwal maju ke besok", async () => {
    const { a, sent } = setup();
    const c = a.crons.add({ name: "Laporan", script: "ok.ts", schedule: "0 20 * * *", chatId: "dc:99" }, T);
    expect(c.next_at).toBe(JAM20);
    a.startDueCrons(JAM20 - 1000);
    await a.settle();
    expect(a.crons.runs(c.id)).toHaveLength(0);

    a.startDueCrons(JAM20 + 2000);
    a.startDueCrons(JAM20 + 3000);
    await a.settle();
    expect(outbox(a)).toEqual([{ chat_id: "dc:99", reply: "halo Laporan 2026-12-23T20:00:00+07:00" }]);
    expect(sent).toHaveLength(0);
    expect(a.crons.runs(c.id)).toMatchObject([{ status: "ok", at: JAM20, manual: 0 }]);
    expect(a.crons.get(c.id)!.next_at).toBe(JAM20 + 864e5);
    // asisten di chat itu tahu ada hasil cron
    expect(a.items.drainNotes("dc:99")[0].text).toContain('cron "Laporan" terkirim');
  });

  test("mesin mati beberapa hari → sekali saja, untuk jadwal terakhir yang terlewat", async () => {
    const { a } = setup();
    const c = a.crons.add({ name: "Laporan", script: "ok.ts", schedule: "0 20 * * *", chatId: "dc:99" }, T);
    a.startDueCrons(JAM20 + 3 * 864e5 + 3600e3);
    await a.settle();
    expect(outbox(a).map((x) => x.reply)).toEqual(["halo Laporan 2026-12-26T20:00:00+07:00"]);
    expect(a.crons.get(c.id)!.next_at).toBe(JAM20 + 4 * 864e5);
  });

  test("dua proses asisten tidak menjalankan jadwal yang sama; `pralite chat` tidak menjalankan sama sekali", async () => {
    const { a } = setup();
    a.crons.add({ name: "Laporan", script: "ok.ts", schedule: "0 20 * * *" }, T);
    const other = new Crons(a.h.db, a.cfg);
    a.runsCrons = false;
    a.startDueCrons(JAM20);
    expect(other.claimDue(JAM20)).toHaveLength(1);
    expect(a.crons.claimDue(JAM20)).toHaveLength(0);
  });

  test("tanpa output = tanpa pesan; tanpa tujuan = chat default", async () => {
    const { a, sent } = setup();
    a.crons.add({ name: "Pantau", script: "diam.ts", schedule: "0 20 * * *" }, T);
    a.crons.add({ name: "Laporan", script: "ok.ts", schedule: "0 20 * * *" }, T);
    a.startDueCrons(JAM20);
    await a.settle();
    expect(sent.map((s) => s.chat)).toEqual(["42"]);
    expect(sent[0].text).toStartWith("halo Laporan");
  });

  test("gagal → dikabari dengan sebabnya, tidak membanjiri kalau berulang, tetap tercatat", async () => {
    const { a, sent } = setup();
    const c = a.crons.add({ name: "Pantau", script: "gagal.ts", schedule: "*/5 * * * *" }, T);
    for (let i = 1; i <= 3; i++) { a.startDueCrons(T + i * 300_000); await a.settle(); }
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('❌ Cron "Pantau" gagal');
    expect(sent[0].text).toContain("ssh: tidak tersambung");
    expect(a.crons.runs(c.id).map((r) => r.status)).toEqual(["failed", "failed", "failed"]);
    expect(a.crons.runs(c.id)[0].output).toBe("sebagian");
    // "jalankan sekarang" selalu memberi kabar
    a.crons.request(c.id, T + 16 * 60_000 + 1);
    a.startDueCrons(T + 16 * 60_000 + 2);
    await a.settle();
    expect(sent).toHaveLength(2);
  });

  test("kiriman gagal tercatat sebagai gagal, bukan sukses", async () => {
    const { a } = setup();
    a.notifier = { send: async () => { throw new Error("internet putus"); } };
    const c = a.crons.add({ name: "Laporan", script: "ok.ts", schedule: "0 20 * * *" }, T);
    a.startDueCrons(JAM20);
    await a.settle();
    expect(a.crons.runs(c.id)[0]).toMatchObject({ status: "failed", error: "hasil tidak terkirim: internet putus" });
  });

  test("dijeda tidak jalan sesuai jadwal, tapi bisa diminta; jadwal normal tidak bergeser", async () => {
    const { a } = setup();
    const c = a.crons.add({ name: "Laporan", script: "ok.ts", schedule: "0 20 * * *", chatId: "dc:99", enabled: false }, T);
    a.startDueCrons(JAM20);
    await a.settle();
    expect(outbox(a)).toHaveLength(0);
    a.crons.request(c.id, JAM20 + 60_000);
    a.startDueCrons(JAM20 + 61_000);
    a.startDueCrons(JAM20 + 62_000);
    await a.settle();
    expect(outbox(a)).toHaveLength(1);
    expect(a.crons.runs(c.id)[0].manual).toBe(1);
    // dinyalakan lagi: mulai dari jadwal berikutnya, bukan mengejar yang lewat selama dijeda
    expect(a.crons.update(c.id, { enabled: true }, JAM20 + 3600e3).next_at).toBe(JAM20 + 864e5);
  });

  test("skrip yang kelamaan dihentikan", async () => {
    const { a } = setup();
    const t0 = Date.now();
    const r = await runScript(a.cfg, { name: "x", script: "lama.ts" }, T, 1500);
    expect(r.error).toContain("melewati batas waktu");
    expect(Date.now() - t0).toBeLessThan(20_000);
  });

  test("run yang tertinggal karena proses mati ditandai gagal dan dikabarkan", async () => {
    const { a, sent } = setup();
    const c = a.crons.add({ name: "Laporan", script: "ok.ts", schedule: "0 20 * * *" }, T);
    a.crons.startRun(c.id, T, false, T);
    a.startDueCrons(T + 60_000);
    expect(a.crons.runs(c.id)[0].status).toBe("running");
    a.startDueCrons(T + 12 * 60_000);
    await a.settle();
    expect(a.crons.runs(c.id)[0].status).toBe("failed");
    expect(sent[0].text).toContain("terputus");
  });

  test("hanya skrip di folder scripts; nama kembar & jadwal mustahil ditolak", () => {
    const { a, homeDir } = setup();
    expect(listScripts({ homeDir })).toEqual(["diam.ts", "gagal.ts", "lama.ts", "ok.ts"]);
    const base = { name: "A", script: "ok.ts", schedule: "0 20 * * *" };
    for (const script of ["../config.json", "/bin/sh", "tidak-ada.sh", "", ".rahasia"]) expect(() => a.crons.add({ ...base, script })).toThrow();
    expect(() => a.crons.add({ ...base, schedule: "0 0 31 2 *" })).toThrow("tidak pernah terjadi");
    const c = a.crons.add(base);
    expect(() => a.crons.add({ ...base, name: "a" })).toThrow("sudah ada");
    expect(() => a.crons.update(c.id, { script: "../config.json" })).toThrow();
    expect(a.crons.must("a").id).toBe(c.id);
  });
});

test("API cron: khusus pemilik, buat/ubah/jalankan/hapus, tujuan ngawur ditolak", async () => {
  const { a, homeDir } = setup();
  a.close();
  open.length = 0;
  // DB asisten sungguhan di disk: dibuka proses serve lewat usageSources
  const asst = Assistant.load({ homeDir, timezone: WIB });
  open.push(asst);
  const { serve } = await import("../src/gateway.ts");
  const { createUser } = await import("../src/users.ts");
  const ws = mkdtempSync(join(tmpdir(), "pralite-cron-ws-"));
  const h = new Harness(loadConfig(ws, { homeDir, timezone: WIB } as any), { dbFile: ":memory:" });
  const s = serve(h, 0, "127.0.0.1");
  open.push({ close: () => { s.stop(true); h.stop(); h.db.close(); } });
  const url = `http://127.0.0.1:${s.port}/api/assistant/crons`;
  const post = (body: unknown, headers: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  const { token } = createUser(homeDir, { id: "tamu", name: "Tamu", role: "collaborator", scopes: { system: true } } as any) as any;
  const guest = { authorization: `Bearer ${token}` };
  expect((await fetch(url, { headers: guest })).status).toBe(403);
  expect((await post({ op: "create", name: "x", script: "ok.ts", schedule: "0 20 * * *" }, guest)).status).toBe(403);

  const bad = await post({ op: "create", name: "x", script: "ok.ts", schedule: "0 20 * * *", chat_id: "ngawur" });
  expect(bad.status).toBe(400);
  const made = await post({ op: "create", name: "Harian", script: "ok.ts", schedule: "0 20 * * *", chat_id: "dc:99" });
  expect(made.status).toBe(201);
  const { id } = (await made.json()) as any;
  await post({ op: "update", id, enabled: false });
  await post({ op: "run", id });
  const list = (await (await fetch(url)).json()) as any;
  expect(list.scripts).toContain("ok.ts");
  expect(list.crons).toMatchObject([{ id, enabled: false, schedule_label: "tiap hari 20:00", chat_id: "dc:99", source: { platform: "discord" } }]);
  expect(asst.crons.get(id)!.run_req).toBeGreaterThan(0);
  expect((await post({ op: "delete", id })).status).toBe(200);
  expect(asst.crons.list()).toHaveLength(0);
});
