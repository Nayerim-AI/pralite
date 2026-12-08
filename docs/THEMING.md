# Pralite — Sistem Theming, Layout, & Galeri (ala Herdr Gallery)

Sistem tampilan Pralite terinspirasi dari [Herdr Gallery](https://herdr.dev/gallery/) dan arsitektur `herdr-app`: tampilan jendela bukanlah sekadar warna gelap/terang, melainkan kombinasi deklaratif dari **Themes**, **Layouts**, **Mods**, dan **Settings Cascade** yang dapat langsung diedit oleh pengguna maupun agen AI dengan hot-reload.

## 1. Konsep Utama

| Konsep | Lokasi Kustom | Fungsi |
|---|---|---|
| **Theme** | `.pralite/themes/<id>.json` atau `~/.pralite/themes/<id>.json` | Palet warna terminal + antarmuka (`background`, `foreground`, `selection`, `cursor`, `ansi[16]`, `colors`). Warna permukaan (`chrome`, `canvas`, `surface`, `raised`, `border`, `muted`, status) diturunkan otomatis dengan perhitungan luminansi terang/gelap. |
| **Layout** | `.pralite/layouts/<id>.json` atau `~/.pralite/layouts/<id>.json` | "Whole new window": menentukan `theme` (atau pasangan `{ light, dark }`), gaya permukaan (`flat`, `sheet`, `islands`, `glass`, `retro`, `editorial`, `console`), tipografi, radius, jarak antar panel, posisi `sidebar`/`inspector`, dan `options` yang bisa diklik di Galeri. |
| **Mod** | `.pralite/mods/<id>/mod.json` (+ opsional `style.css`) | "Pieces for your window": potongan fungsional atau gaya CSS modular (`token-meter`, `session-timers`, `attention-spotlight`, `crt-scanlines`, `command-strip`, `zen-typewriter`, atau mod CSS kustom) yang dapat dipasang/dilepas di atas layout mana saja. |
| **Settings** | `.pralite/settings.json` (kunci `look`) | Preferensi user aktif (`layout`, `theme`, `appearance`, `fontSize`, `radius`, `gap`, `structure`, `layoutOptions`, `enabledMods`, `colors`). |

## 2. Prioritas Cascade

1. Default bawaan (`pralite` / `phosphor`)
2. Layout aktif (`theme`, `colors`, `look`, `structure`)
3. `options` terpilih pada layout aktif (`set` patches)
4. Override user pada `.pralite/settings.json` (`look`)
5. CSS/widget dari Mods yang diaktifkan

## 3. Cara Mengubah via Dashboard, CLI, atau Agen

### Dashboard (Galeri)
- Klik tombol **`galeri`** di header atau tekan **`g`** untuk membuka Galeri (`Layouts`, `Mods`, `Themes`, `Atur`).
- **`Ctrl+Shift+L`** mengganti layout ke item berikutnya dengan cepat.
- **`Ctrl+Alt+Shift+Escape`** (Escape Hatch) mengembalikan tampilan ke default aman `pralite`.

### CLI
```bash
bun src/cli.ts theme status
bun src/cli.ts theme list
bun src/cli.ts theme use islands
bun src/cli.ts theme use catppuccin-mocha
bun src/cli.ts theme mod on token-meter
bun src/cli.ts theme clone layout herdr-sheet my-sheet
bun src/cli.ts theme check
bun src/cli.ts theme reset
```

### Agen AI
Agen dapat langsung menulis file ke `.pralite/themes/`, `.pralite/layouts/`, atau `.pralite/mods/` menggunakan `write_file`. Watcher (`src/watcher.ts`) memantau perubahan file dan mengirim event SSE `look.changed` sehingga browser langsung memperbarui tampilan tanpa restart server.

## 4. Validasi & Keamanan

- Setiap warna hex divalidasi ketat (`#rrggbb` atau `#rrggbbaa`).
- Konstruksi CSS berbahaya (`@import`, `javascript:`, `expression(...)`, `<style>`) dibersihkan sebelum disuntikkan.
- File JSON yang rusak tidak pernah menjatuhkan dashboard: error dicatat dan ditampilkan di Galeri, sementara dashboard fallback ke konfigurasi aman.
