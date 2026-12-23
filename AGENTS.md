# Panduan untuk agen & kontributor

Pralite: TypeScript + Bun, dashboard tanpa build (`dashboard/`), aplikasi Android di `mobile/`. Rancangan ada di [docs/DESIGN.md](docs/DESIGN.md).

## Sebelum membuka PR

- `bunx tsc --noEmit` dan `bun test` harus bersih. Untuk perubahan di `mobile/`: `cd mobile && bun run typecheck`.
- Rute baru di `src/gateway.ts` wajib memasang izinnya sendiri (`requireOwner()`, `requireSystem()`, …). Guard tidak otomatis.
- Perubahan yang terasa oleh pengguna dicatat di `CHANGELOG.md`, bagian **[Belum dirilis]**.
- `main` hanya lewat PR. Yang me-merge adalah pemilik repo, bukan agen.

## Jangan menulis `@nama` telanjang

GitHub menganggap `@nama` di catatan rilis, PR, issue, komentar, dan pesan commit sebagai **mention ke akun sungguhan**: orangnya dapat notifikasi, dan di halaman rilis ia tampil sebagai *Contributor*. Ini pernah terjadi di v0.16.0: contoh tag WhatsApp membuat dua orang asing tampil sebagai kontributor.

- Contoh tag, nama bot, dan nama paket ditulis di dalam backtick: `` `@Nana` ``, `` `@bot /new` ``, `` `@types/node` ``. Tanda kutip saja tidak cukup.
- `@nama` tanpa backtick hanya untuk orang yang memang mau dipanggil.
- `CHANGELOG.md` disalin ke catatan rilis, jadi aturannya sama. `test/changelog.test.ts` menggagalkan CI kalau ada yang lolos.

## Rilis

1. Naikkan `version` di `package.json`, versi di `README.md`, dan pindahkan isi **[Belum dirilis]** di `CHANGELOG.md` ke versi baru. Kalau aplikasi Android berubah, naikkan juga `version` dan `versionCode` di `mobile/app.json`.
2. Satu tag `vX.Y.Z` untuk Pralite dan aplikasi Android. Mendorong tag itu membuat APK dan menempelkannya ke rilis yang sama.
3. Setelah terbit, buka halaman rilisnya dan pastikan daftar *Contributors* hanya berisi orang yang memang ikut.

Push ke `main` yang menyentuh `mobile/` langsung mengirim update (OTA) ke semua HP yang tersambung.
