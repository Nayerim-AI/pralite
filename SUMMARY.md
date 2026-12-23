# Ringkasan Proyek Pralite

Pralite adalah aplikasi berbasis TypeScript dan Bun untuk mengelola pekerjaan agen AI di folder proyek. Pengguna menetapkan tujuan dan kriteria keberhasilan, lalu memantau tugas, hasil pemeriksaan, dan biaya melalui terminal atau dasbor web. Pralite juga menyediakan asisten pribadi untuk mengelola pengingat, daftar tugas, dan catatan lewat chat.

## Cara kerja

Misalnya, pengguna meminta agen membuat aplikasi daftar tugas berbasis terminal dengan syarat semua pengujian lulus.

1. Pengguna membuat tujuan (*goal*) dan menetapkan `bun test` sebagai perintah pemeriksaan.
2. Agen perencana membagi tujuan menjadi tugas kecil (*bead*) dan menentukan tugas mana yang harus selesai lebih dulu.
3. Agen pelaksana mengerjakan tugas yang siap. Pralite menyimpan kemajuan agar pekerjaan yang terputus bisa dilanjutkan.
4. Pralite menjalankan pemeriksaan dan meminta agen peninjau menilai hasilnya. Jika masih ada kekurangan, Pralite dapat membuat tugas perbaikan.

Pengguna bisa mengikuti progres di papan Kanban, membaca transkrip setiap eksekusi, dan menetapkan batas penggunaan token atau biaya per tujuan.

## Komponen utama

| Komponen | Peran |
| --- | --- |
| [CLI](src/cli.ts) dan [dasbor](dashboard/) | Membuat tujuan, mengelola tugas, dan memantau aktivitas agen. |
| [Pengelola tujuan](src/goals.ts) dan [pemantau](src/watcher.ts) | Mengatur urutan kerja, mengevaluasi hasil, dan menangani eksekusi yang macet atau terputus. |
| [Profil](src/profiles.ts) dan [penyedia model](src/providers/) | Menentukan peran, model AI, dan alat yang boleh digunakan setiap agen. |
| [Asisten](src/assistant/) | Mengelola agenda pribadi dan meneruskan pekerjaan ke agen di proyek lain. |

Pralite menyimpan status eksekusi di SQLite dan daftar tugas beserta dependensinya di `.beads/issues.jsonl`. Memori disimpan dalam berkas Markdown terpisah untuk preferensi pengguna, pengalaman tiap profil agen, dan informasi khusus proyek.

## Mencoba Pralite

Dengan Bun versi 1.3.0 atau lebih baru, jalankan dari direktori utama repositori:

```bash
bun install
bun run demo
```

Buka [dasbor demo](http://127.0.0.1:18799) tanpa kunci API. Untuk menjalankan agen pada proyek sendiri, ikuti panduan konfigurasi penyedia model di [README](README.md). Riwayat versi dan perubahan yang belum dirilis tersedia di [CHANGELOG](CHANGELOG.md).
