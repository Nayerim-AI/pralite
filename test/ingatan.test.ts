import { describe, expect, test } from "bun:test";
import { rank } from "../src/search.ts";
import { hasSecret, redactSecrets } from "../src/secrets.ts";

describe("rahasia", () => {
  test("password, PIN, dan key dikenali dalam kalimat sehari-hari", () => {
    for (const t of [
      "password wifi: kopi1234", "password wifi kopi1234", "sandi wifi rumah kopi12345", "sandinya: rahasia", "wifi_password=kopi1234", "PIN ATM 123456", "pin gua 4821",
      "api_key=abcd1234efgh", "token: abcdefgh", "password: rahasia, jangan disebar", "postgres://app:s3cret@10.0.0.2/db", "Bearer abcdefghijklmnopqrstuvwxyz",
      ["github", "pat", "11ABCDEFG0abcdefghijklmnop"].join("_"), "AIza" + "SyA1234567890abcdefghijklmnopqrstuv", "-----BEGIN OPENSSH PRIVATE KEY-----",
    ]) expect([t, hasSecret(t)]).toEqual([t, true]);
  });

  test("obrolan biasa tidak salah tangkap", () => {
    for (const t of [
      "Reset token: gunakan halaman pengaturan", "token: lihat .env", "batas token: 2000", "maks 2000 token per jawaban", "password minimal 12 karakter", "ganti password tiap 90hari",
      "password manager: Bitwarden", "password: ***", "pin 3 pesan penting", "pref: budget_vps=maks 150rb per bulan", "pref: kota=Bandung", "nomor rumah 12, kode pos 40123",
      "https://contoh.id/login?next=1", "postgres://app:<password>@db/app", "deploy lewat docker compose di port 5432",
    ]) expect([t, hasSecret(t)]).toEqual([t, false]);
  });

  test("sensor catatan grup tetap seperti semula", () => {
    expect(redactSecrets("kode otp ku: 367912 dan halo")).toBe("kode otp ku: [disensor] dan halo");
  });
});

describe("pencarian", () => {
  const docs = ["Server produksi ada di VPS Jakarta, deploy lewat docker compose", "Feedback pelanggan soal warna", "pref: reminder_lead=15 menit"].map((text) => ({ item: text, text }));
  const find = (q: string, n = 5) => rank(q, docs, n);

  test("semua kata cocok didahulukan, kata umum diabaikan", () => {
    expect(find("deploy produksi")).toEqual([{ item: docs[0].text }]);
    expect(find("bagaimana cara deploy ke vps")).toEqual([{ item: docs[0].text }]);
    expect(find("reminder_lead")).toEqual([{ item: docs[2].text }]);
    expect(find("reminder-lead")).toEqual([{ item: docs[2].text }]);
  });

  test("tidak ada yang lengkap → paling mendekati, dengan kata yang cocok", () => {
    expect(find("lokasi server cadangan")).toEqual([{ item: docs[0].text, partial: ["server"] }]);
    expect(find("kalkulator")).toEqual([]);
    expect(find("db")).toEqual([]); // kata pendek harus utuh, bukan bagian dari "feedback"
    expect(find("")).toEqual([]);
  });
});
