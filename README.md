# Pralite

Agent harness ringan (TypeScript + Bun) terinspirasi Hermes Agent & OpenClaw:
goals, watcher, follow-up, `.beads` bawaan + kanban, memori agen berbatas, dan dashboard monitoring.

Versi sekarang: **0.20.0** — lihat [CHANGELOG.md](CHANGELOG.md). Cek versi terpasang: `bun src/cli.ts version`.

## Mulai

```bash
bun install
bun run demo                      # demo tanpa API key → http://127.0.0.1:18799

# provider (urutan default: claude-code → claude, failover otomatis)
claude auth login --claudeai     # provider utama, pakai langganan Claude
bun src/cli.ts login claude       # OAuth Claude Console via `ant auth login` (atau --key / env ANTHROPIC_API_KEY)
bun src/cli.ts providers

# ChatGPT, Claude, dan OpenCode Go juga bisa login dari dashboard: tombol "login" di samping pilihan model

# jalankan di workspace proyek yang mau dikerjakan agen
bun src/cli.ts serve -w <folder-proyek>              # dashboard http://127.0.0.1:18790
bun src/cli.ts goal add "Buat CLI todo" -w <folder> --criteria "bun test lulus" --check "bun test" --run
```

## Fitur

| Fitur | Cara kerja |
|---|---|
| **Goals** | Goal = epic bead. Planner memecah jadi bead → dikerjakan satu per satu sesuai dependency → evaluasi (perintah cek + LLM review) → `done`, atau bead baru untuk kekurangannya. Budget token per goal. |
| **Watcher** | Tiap langkah run disimpan (pesan, checkpoint, heartbeat). Run macet di-abort & dilanjutkan; run dari proses yang mati ditandai `interrupted` dan dilanjutkan; goal tanpa pemilik (lease habis) diambil alih; perubahan `.beads/` dari luar membangunkan goal. |
| **Follow-up** | Agen: `followup_schedule(when, note, block_bead)`. User: dashboard / CLI. Saat jatuh tempo bead dibuka lagi dan goal dibangunkan. Heartbeat opsional dari `HEARTBEAT.md`. |
| **.beads + Kanban** | `.beads/issues.jsonl` format ekspor `bd` (id `hx-abc`, anak `hx-abc.1`, dependency `blocks/parent-child/discovered-from/related`). Kanban drag-and-drop di dashboard. |
| **Profile** | Persona + allowlist tool + model per keperluan + aturan nanya-balik. Bawaan: `coder`, `reviewer` (tanpa shell, tidak mengedit), `researcher` (tanpa shell), `ops`, `asisten` (chat). Timpa/tambah di `~/.pralite/profiles/<nama>/profile.json`. Evaluasi goal dikerjakan `reviewer` (coder → reviewer). |
| **Memori 3 lapis** | `~/.pralite/USER.md` (preferensi user, semua profile) · `~/.pralite/profiles/<nama>/MEMORY.md` (pelajaran profile) · `<workspace>/.pralite/memory/PROJECT.md` (fakta proyek). `promptMode: "full"` mempertahankan injeksi penuh; `"search"` mengambil catatan via `memory_search` saat dibutuhkan. Instruksi user yang wajib selalu ada dipisah di `~/.pralite/STANDING.md`. |
| **Hemat token** | Prompt caching (bagian stabil system di depan + breakpoint; Claude `cache_control`, ChatGPT `prompt_cache_key`). Output tool lama (di luar ±24k token terbaru) dipangkas jadi stub **per batch** (`recall("#m<id>")` mengambil isi lengkap). Compaction di batas absolut (default 64k token) memakai model murah. Catatan serah-terima antar-bead. |
| **Biaya & pemakaian** | Tiap panggilan LLM dicatat di tabel `llm_calls` (waktu, run, tujuan: utama/kompaksi/ringkasan sesi, provider, model asli, token `input / cacheRead / cacheWrite / output`, biaya, latensi). Alias Claude Code (`sonnet`/`opus`/`haiku`) dipetakan ke tabel harga `pricing`; provider langganan (`claude-code`, `chatgpt`, `opencode-go`, `ollama`) dicatat sebagai **setara harga API**, dipisah dari biaya yang benar-benar ditagih. Laporan menggabungkan workspace ini, asisten (Telegram), dan workspace terdaftar: `pralite usage --days 7 [--source S] [--runs 20]`, `/usage 7` di Telegram & Discord, "cek usage" ke asisten, tombol **pemakaian** di dashboard (grafik harian per model, hemat dari cache, riwayat run + transkrip). Semuanya juga menampilkan **sisa kuota** langganan yang dibaca langsung dari provider: OpenCode Go (5 jam, minggu, bulan) dan Ollama Cloud. Budget goal dihitung dalam token berbobot (+ `budget_usd` opsional). |
| **Pantauan** | Halaman **beranda** (status, biaya hari ini, chat terbaru, agenda, error, timeline), **chat** (semua sesi Telegram/terminal/dashboard: transkrip, pencarian, live, kirim pesan lewat outbox asisten), **asisten** (reminder/todo/catatan/delegasi/memori), **sistem** (koneksi, proses, log event, config). |
| **Koneksi** | Halaman **sistem** di dashboard: status Telegram/Discord/terminal (ditulis tiap proses ke DB-nya, jadi proses `pralite assistant` yang terpisah ikut terlihat), heartbeat asisten, daftar sesi chat + transkrip & biayanya, delegasi ke proyek. Tautan langsung: `/#/pemakaian`, `/#/sistem`, `/#/chat/<sesi>`. |
| **Asisten** | Proses terpisah `pralite assistant` (Telegram): reminder (dikirim tanpa LLM, tidak dobel, berulang, snooze, tanda "terlambat"), todo someday + rekap mingguan, catatan, `search_history`, sesi auto-reset harian/diam lama/`/new`, cron (skrip terjadwal), cek kondisi server (baca saja), delegasi ke worker di proyek lain. |
| **Keamanan shell** | Kredensial (token provider/bot) tidak diwariskan ke shell agen. Opsional `tools.sandbox: "bwrap" \| "docker"`: hanya workspace yang bisa ditulis, `~/.pralite`, `~/.ssh`, kredensial Anthropic/OpenCode disembunyikan, jaringan bisa diputus. |
| **Notifikasi lifecycle** | Ala gateway Hermes: `serve` & `assistant` mengirim notif saat nyala, mau berhenti (SIGINT/SIGTERM), dan terdeteksi mati mendadak saat nyala lagi — lengkap dengan waktu, versi, host/PID, lama berjalan, dan durasi mati; berhenti bersih vs mati mendadak dibedakan dari state `lifecycle:*` di kv DB proses. Telegram ke semua `telegram.allowUsers` (flag `telegram.notifyLifecycle`, default aktif), Discord ke `discord.channelId` (mengikuti `discord.notify`). |
| **Dashboard** | KPI, goals (progres, budget, biaya, profile), aktivitas live (SSE), kanban, runs + transkrip (+ cache hit & biaya), follow-up, memori 3 lapis, alokasi context & pemakaian 24 jam. |

Catatan asisten terpisah dari memori preferensi. Di chat, kamu bisa bilang “cari catatan Wi-Fi kantor”, “ubah isi catatan Wi-Fi kantor”, atau “hapus catatan Wi-Fi kantor”. Pencarian mencocokkan kata kunci di judul, isi, dan tag; catatan yang dihapus tidak muncul lagi.

### Login provider dari dashboard

Tombol **login** di samping pilihan model membuka status semua provider dan cara masuknya:

| Provider | Caranya |
|---|---|
| ChatGPT | Buka tautan → setujui → browser pindah ke `http://127.0.0.1:1455/…`. Kalau dashboard dibuka dari komputer lain, halaman itu memang gagal dimuat: salin alamatnya dari address bar, tempel di dashboard. |
| Claude (langganan) | Buka tautan → setujui → tempel kode yang ditampilkan. Butuh CLI `claude` terpasang di server. |
| Ollama | Isi API key [Ollama Cloud](https://ollama.com/settings/keys), atau alamat server Ollama sendiri (mis. `http://127.0.0.1:11434`). |
| OpenCode Go, Claude Console | Isi API key. Key diuji dulu; yang ditolak tidak disimpan. |

Login berlaku tanpa restart, termasuk untuk `pralite assistant`. Provider hanya dipakai kalau ada di `provider.order` (kecuali Ollama, yang otomatis jadi cadangan terakhir). Key yang diatur lewat env (`OPENCODE_API_KEY`, `ANTHROPIC_API_KEY`) tetap menang dan diubah di server. Login OAuth Claude Console (`ant`), Telegram, Discord, dan WhatsApp masih lewat CLI. Di jaringan yang tidak terenkripsi, buka dashboard lewat VPN/SSH tunnel sebelum mengisi API key.

### Ollama

Hubungkan lewat dashboard (**login → Ollama**), aplikasi Android, atau CLI. Setelah itu modelnya muncul di pilihan model sebagai `ollama/<model>`. Yang ditampilkan hanya model yang bisa memakai alat (*tools*), karena agen tidak bisa bekerja tanpanya.

- **Ollama Cloud:** buat API key di [ollama.com/settings/keys](https://ollama.com/settings/keys), lalu isi di dashboard atau `pralite login ollama --key <API key>`. Tidak perlu memasang apa pun. Model default `deepseek-v4.1-flash`.
- **Server sendiri:** `pralite login ollama --url http://127.0.0.1:11434`. Kalau Ollama-nya di komputer lain, jalankan dengan `OLLAMA_HOST=0.0.0.0` di jaringan yang kamu percaya (Ollama tidak punya login). Konteksnya dibatasi `provider.ollama.contextTokens` (default 32768) supaya RAM/VRAM tidak habis; naikkan kalau mesinnya kuat. Ollama Cloud selalu memakai konteks penuh.
- Ganti model default lewat pilihan model, atau `provider.ollama.model`.

### Memori retrieval dan instruksi terpin

Mode default tetap `full` agar kompatibel. Untuk mengambil catatan sesuai kebutuhan, atur `memory.promptMode` ke `"search"` di `~/.pralite/config.json` atau `pralite.config.json`. Agen memakai `memory_search` untuk mencari tiga lapis memori; file Markdown tetap sumber kebenaran.
Pembelajaran preferensi di chat aktif di kedua mode; `search` hanya mengubah cara asisten mengambil memori. Kalau kamu menyebut preferensi atau fakta tetap tentang dirimu di chat (“gak usah pake emoji”, “gua alergi kacang”), asisten menyimpannya lewat `memory_learn` dan menampilkan apa yang disimpan di akhir balasan. Salah simpan? Bilang “lupakan itu”. Nilai baru menggantikan yang lama. Permintaan “kali ini aja” tidak disimpan, dan teks yang tampak berisi password, PIN, atau API key ditolak (jaring pengaman, bukan jaminan: jangan kirim rahasia di chat).

Aturan user yang harus selalu masuk ke prompt dikelola terpisah dan tidak dapat ditulis lewat tool agen:

```sh
pralite memory pin "Gunakan bahasa Indonesia untuk jawaban."
pralite memory pins
pralite memory unpin 1
```

Instruksi terpin dibatasi 20 entri/2.000 karakter dan tetap disaring dari pola kredensial umum.

### Knowledge base riwayat kerja

Riwayat kerja dari agen lain (Hermes, Pi, Claude Code) bisa diwariskan ke Pralite **setelah dikurasi manual**, bukan dari sesi mentah. Folder sumbernya berisi `Proyek/<Topik>.md` (frontmatter opsional: `topik`, `periode`, `sumber`, `aliases`), ditambah `Perjalanan.md` dan `Pelajaran.md` kalau ada.

```sh
pralite kb import "<folder kurasi>"   # salin ke ~/.pralite/kb/, baris berisi kredensial disensor
pralite kb status                     # daftar topik + topik yang cocok dengan workspace ini
pralite kb search "fortivpn"          # cari per bagian
pralite kb read "RAMOS NVR" server    # baca topik / satu bagian
pralite kb clear
```

Di prompt hanya masuk katalog nama topik (±600 token maksimum), ditandai topik yang cocok dengan nama folder workspace lewat `aliases`. Isinya diambil agen lewat `kb_search`/`kb_read` hanya kalau tugas butuh konteks lama. Tidak ada pencarian otomatis per pesan. Knowledge base bersifat baca-saja bagi agen; perbarui dengan mengedit catatan sumber lalu impor ulang.

**Catatan fallback Claude Console:** login memakai OAuth Claude Console (CLI resmi `ant`), ditagih ke organisasi Console per token — bukan ke langganan claude.ai Pro/Max. Default model `claude-opus-5-5`, effort `high`, thinking adaptif, server-side fallback saat ditolak classifier. Atur di `provider.claude` pada config.

### Effort (tingkat penalaran)

Satu skala untuk semua provider: `low | medium | high | xhigh | max`. Urutan prioritas: **effort profile** → **effort default workspace** → **effort provider di config**. Kalau tidak diatur di mana pun, provider memakai default bawaannya (Claude API: `high`).

```sh
pralite effort                      # lihat effort default + per provider
pralite effort xhigh                # default workspace (juga bisa dari dashboard, di samping pilihan model)
pralite effort default              # kembali ikut provider
pralite effort low --profile asisten   # per profile (disimpan di profile.json)
```

Default per provider di config: `provider.claude.effort`, `provider.claudeCode.effort`, `provider.chatgpt.effort`, `provider.opencodeGo.effort`, `provider.ollama.effort`. Pemetaan: Claude API dan Claude Code (`--effort`) memakai nilainya langsung; ChatGPT (`reasoning.effort`) memetakan `max` → `xhigh`; OpenCode Go (`reasoning_effort`) memetakan `xhigh`/`max` → `high`; Ollama (`think`) memakai tingkat terdekat yang dikenal modelnya, dan untuk model yang cuma nyala/mati, `low` = tanpa berpikir dulu. Ringkasan dan klasifikasi memakai model murah dan tidak ikut effort profile.

### Claude Code dengan langganan pribadi

Pasang Claude Code resmi dan jalankan `claude auth login --claudeai` di akun OS yang menjalankan Pralite. Cek login dengan `claude auth status`. Kalau sudah punya override `provider.order`, samakan urutannya dengan default berikut di `pralite.config.json` di workspace atau `~/.pralite/config.json` untuk asisten pribadi:

```json
{
  "provider": {
    "order": ["claude-code", "claude"],
    "claudeCode": { "model": "sonnet", "cheapModel": "haiku" }
  }
}
```

Coba dengan `bun src/cli.ts chat "Balas OK"`. Jika CLI tidak tersedia, login atau kuota bermasalah, atau terjadi gangguan sementara yang dikenali, Pralite beralih ke Claude Console jika kredensial Console tersedia. Pemakaian fallback ditagih ke Console. Provider `chatgpt` dan `opencode-go` bisa ditambahkan lewat `provider.order`. Claude Code menangani OAuth sendiri dan provider mengecek jenis login sebelum mengirim prompt. Status `available` di daftar provider menandakan biner CLI ditemukan.

Pralite membuka proses baru per request dan mengirim riwayatnya sendiri. Bagian system yang stabil + daftar tool dikirim lewat `--system-prompt-file` supaya di-cache Claude Code antar-request (cache baca ~9rb token per panggilan, bukan ditulis ulang); model asli & biaya setara API dibaca dari `modelUsage` keluaran CLI. Tool bawaan Claude Code dan MCP dinonaktifkan. Jika model meminta tool Pralite, harness Pralite tetap memvalidasi dan menjalankannya. Jawaban tampil setelah CLI selesai. Penggunaan headless mengikuti aturan kuota dan usage credits akun Claude.


Konfigurasi: `~/.pralite/config.json` (global) lalu `pralite.config.json` di workspace (lihat `DEFAULTS` di `src/config.ts`). Zona waktu user: `timezone` (default `Asia/Jakarta`) — waktu ISO tanpa offset ditafsirkan di zona ini, bukan zona server.
Kredensial: `~/.pralite/auth.json` (di luar repo). Data run: `<workspace>/.pralite/pralite.db`. Folder global bisa dipindah dengan env `PRALITE_HOME`.

`bun test` — 64 test (pantauan dashboard & outbox, pemakaian lintas sumber & koneksi, beads, memori 3 lapis & migrasi, goals, profile & reviewer, watcher, follow-up, parser SSE, failover, caching & biaya, stub/recall, compaction model murah, sandbox, asisten, delegasi, Telegram).

## Profile

```bash
bun src/cli.ts profile list
bun src/cli.ts goal add "Riset library PDF" --profile researcher --budget-usd 2
bun src/cli.ts goal add "Rangkum log hari ini" --profile researcher --ringan   # sekali jalan, tanpa dipecah
```

`~/.pralite/profiles/coder/profile.json` (field yang tidak diisi mengikuti bawaan):

```json
{
  "models": { "main": "claude/claude-opus-5-5", "summarize": "claude/claude-haiku-5-5" },
  "askBack": "when_ambiguous",
  "budgetTokens": 3000000
}
```

Field: `mode` (`worker`/`chat`), `persona`, `description`, `tools` (allowlist nama tool), `models.{main,summarize,classify}`, `askBack` (`always`/`when_ambiguous`/`never`), `budgetTokens`. Salah ketik nama field/tool langsung error.

## Asisten pribadi (Telegram)

```bash
bun src/cli.ts login telegram --key <token dari @BotFather>
# ~/.pralite/config.json
#   { "telegram": { "allowUsers": ["<id user Telegram kamu>"] }, "timezone": "Asia/Jakarta" }
bun src/cli.ts workspace add ~/proyek/x            # proyek yang boleh diberi pekerjaan (serve mendaftar otomatis)
bun src/cli.ts assistant                           # jalan terus (taruh di VPS / systemd)
bun src/cli.ts chat "jam 10 ingetin standup"       # coba dari terminal tanpa Telegram
```

- **Reminder**: LLM hanya menerjemahkan waktu (wajib ISO dengan offset); scheduler biasa yang mengirim, jadi tetap jalan walau provider error. Tombol: selesai / +10 mnt / +1 jam.
- **Cek server**: "cek pralite", "kenapa layanan X mati?" → dijawab langsung dari status layanan systemd, log, jadwal, docker, RAM, dan disk (tool `server_check`: baca saja, tanpa goal dan tanpa konfirmasi, rahasia di log disensor).
- **Delegasi**: "tolong benerin bug login di proyek x" → goal ditulis ke DB proyek itu (`profile` coder/researcher/ops, `origin=assistant`), dikerjakan worker lalu diperiksa reviewer; kabar balik masuk Telegram. Tugas kecil ("restart nginx") dikerjakan sekali jalan tanpa perencanaan. Bilang "udah cukup" untuk menghentikan goal dengan temuan yang ada. Profile yang punya shell minta konfirmasi tombol dulu. Secara default asisten menjalankan worker proyek itu di prosesnya sendiri (`assistant.hostWorkers`); kalau `pralite serve` proyek itu sedang jalan, lease mencegah dobel.
- **Sesi**: reset jam 04:00 (zona waktu user), setelah diam 3 jam, atau `/new`. Ringkasan sesi (model murah) dibawa ke sesi berikutnya dan bisa dicari (`search_history`).
- Perintah: `/today`, `/todo`, `/usage [hari]`, `/new`, `/help`.

### WhatsApp

Asisten yang sama bisa dipakai dari WhatsApp lewat [Baileys](https://github.com/WhiskeySockets/Baileys) (WhatsApp Web multi-device, gratis, tanpa browser). **Tidak resmi** — pakai nomor sekunder, ada risiko nomor diblokir WhatsApp.

```bash
pralite login whatsapp --phone 628xxxxxxxxx   # nomor BOT; kode pairing diketik di HP: Perangkat tertaut → Tautkan dengan nomor telepon
# ~/.pralite/config.json
#   { "whatsapp": { "allowNumbers": ["628<nomor kamu>"] } }
pralite assistant                              # WhatsApp ikut tersambung kalau sudah tertaut
pralite logout whatsapp                        # hapus sesi lokal
```

- Hanya chat pribadi dari `whatsapp.allowNumbers`; grup, status, dan nomor lain diabaikan diam-diam (nomor yang ditolak terlihat di halaman sistem). `whatsapp.enabled: false` mematikan tanpa logout.
- Tombol (konfirmasi delegasi, snooze reminder) jadi pilihan bernomor — balas `1`, `2`, atau labelnya.
- Sesi tertaut disimpan di `~/.pralite/whatsapp/auth` (folder 700) — setara password, jangan dibagikan. Satu sesi hanya boleh dipakai satu proses.
- Teks saja untuk sekarang; voice note/gambar dibalas "kirim sebagai teks".
- **Grup**: masukkan bot ke grup, lalu isi `whatsapp.allowGroups` dengan ID grupnya (`1203…@g.us`, daftar grup tempat bot berada tampil di kartu WhatsApp halaman sistem). Semua anggota grup bisa bertanya, tapi bot **hanya menjawab kalau di-@mention atau pesannya di-reply** (reply ke pesan anggota lain sambil tag bot → isi pesan yang dibalas ikut terbaca; mention anggota dibaca sebagai nama dan `@Nama` di balasan jadi mention), dan memakai profile `grup`: tanya-jawab + web, plus **reminder, todo, dan catatan milik grup itu sendiri** (reminder dikirim ke grup, tanpa follow-up berulang). Tiap grup terisolasi: grup tidak bisa melihat/mengubah item pribadi pemilik atau grup lain, dan `/today`, `/todo`, serta agenda asisten pribadi tidak menampilkan item grup. Prompt grup tanpa memori, knowledge base, atau info server pemilik. `/today` & `/todo` tidak berlaku di grup.
- **Memori grup**: tiap grup punya memori sendiri (tool `group_memory`, maks 1.500 karakter) — fakta tahan lama tentang grup itu (nama tim, siapa pegang apa, keputusan) yang selalu ikut di prompt grup tersebut. Terpisah dari memori pribadi pemilik dan dari grup lain. Minta saja: "@bot inget ya, Budi pegang desain".
- **Atur mode per grup dari dashboard**: halaman **sistem** → kartu WhatsApp → daftar grup; tiap grup bisa dipilih *ikut config*, *aktif*, *observe*, atau *mati*. Berlaku langsung tanpa restart, disimpan di `~/.pralite/wa-groups.json` dan menimpa `allowGroups`/`observeGroups`/`autoGroups`. Di kartu yang sama, **Jatah harian** mengatur `groupDigestPerDay` dan `groupActivePerDay` tanpa restart (`~/.pralite/wa-limits.json`; kosongkan = ikut config). Tiap grup aktif juga punya kolom **tanya/hari** sendiri di daftar grup: kosong = ikut `groupActivePerDay`, 0 = tanpa batas.
- **Mode observe (bot diam, merangkum lewat chat pribadi)**: grup di `whatsapp.observeGroups` — atau grup mana pun yang anggotanya ada nomor `allowNumbers` (otomatis, tanpa daftar ID; matikan dengan `whatsapp.autoGroups: false`) — dilayani dalam mode observe: bot **tidak pernah bicara di grup itu** (yang me-mention bot dibalas lewat chat pribadi — teks setelah mention dianggap permintaan, kosong = rangkuman; reminder/notif ke grup ditolak), hanya mencatat obrolan. Grup tanpa pemilik tetap ditolak.
- **Catatan & rangkuman grup**: semua pesan di grup yang dilayani (aktif maupun observe) dicatat (tabel `group_log`, media jadi penanda `[gambar]`, pesan ditarik ikut terhapus, disimpan `whatsapp.groupLogDays` hari, default 30). Rangkuman dibuat **hanya saat diminta**, dengan model ringkasan (`models.summarize`):
  - pemilik: tanya biasa di chat pribadi (Telegram/WhatsApp) — "ada apa di grup qzi-chiron?", "rangkum grup dari kemarin" (tool `group_digest`);
  - anggota grup yang nomornya **tidak** di `allowNumbers`: boleh chat pribadi ke bot dalam **mode terbatas** — hanya rangkuman grup yang dia ikuti, tanpa tool lain/memori pemilik, maks `whatsapp.groupDigestPerDay` kali per hari (default 20; 0 = matikan; saat sisa ≤ 2 bot memberi tahu sisanya). Ikut beberapa grup → bot menanyakan grup yang mana.
  - Tanpa rentang ("kemarin", "3 jam", "hari ini", "seminggu"), rangkuman dimulai sejak peminta terakhir bicara di grup itu atau rangkuman terakhirnya.
  - Di grup aktif, obrolan sejak bot terakhir dipanggil (maks 15 pesan, 3 jam) ikut sebagai konteks saat bot di-mention.
  - Di grup aktif, bot juga tahu nama & jumlah anggota grup ("disini ada siapa aja?") dan bisa tanya/rangkum isi obrolan grup itu sendiri lewat `group_digest` (hanya grup tempat ia ditanya).
  - Grup aktif: balasan tidak men-tag penanya (sudah mengutip pesannya); kalau model memilih tidak menjawab, bot cuma memberi reaksi 👍; batas `whatsapp.groupActivePerDay` pertanyaan per grup per hari (default 150, pemilik tidak dihitung; 0 = tanpa batas). OTP/PIN/password/token yang ditempel di grup disensor sebelum dicatat atau dikirim ke model.
  - Bot mencatat isi obrolan grup: beri tahu anggota grup bahwa ada bot di sana.
  - **Tanya isi grup**: selain rangkuman, bisa tanya langsung ("kapan deploy?", "link figma yang dikirim Budi kemarin") — dijawab hanya dari catatan grup (pemilik lewat `group_digest` dengan `question`; anggota cukup chat pertanyaannya).
  - **Media**: voice note tercatat sebagai `[voice note M:SS]` (belum ditranskrip), dokumen sebagai `[file: nama]`, gambar dideskripsikan singkat oleh model (`[gambar: …]`, maks `whatsapp.groupImagesPerDay` gambar per grup per hari, default 30; 0 = matikan).
  - **Grup yang belum dilayani** tetap dicatat diam-diam (`whatsapp.logAllGroups`, default aktif): bot tidak membalas, tanpa deskripsi gambar & ringkasan harian, anggota belum bisa minta rangkumannya — tapi begitu grup dinyalakan (aktif/observe), riwayat beberapa hari terakhir sudah ada. Set mode "mati" di dashboard (atau `logAllGroups: false`) supaya tidak dicatat sama sekali.
  - **Ringkasan harian**: tiap hari (≥ 1 jam lewat tengah malam) hari yang sudah lewat diringkas & disimpan (`group_day`, `whatsapp.groupSummaryDays`, default 180 hari; 0 = matikan) — rangkuman/tanya rentang panjang memakai ringkasan ini, jadi bisa melewati batas `groupLogDays`.
  - **Kiriman otomatis (opt-in)**: anggota chat **otomatis on** → bot DM rangkuman saat ada yang menyebut/membalas dia, atau dia ketinggalan ≥ `whatsapp.groupAutoMin` pesan (default 15); **pantau kata1, kata2** → DM saat kata itu dibahas. Dikirim setelah obrolan reda `whatsapp.groupQuietMin` menit (default 45), maks `whatsapp.groupAutoPerDay` per orang per hari (default 2; 0 = matikan), tidak di jam tenang `whatsapp.groupQuietHours` (default `[22, 7]`). Pemilik (`allowNumbers`) otomatis dapat alert "ada yang nyebut kamu" ke chat notifikasinya.
  - **Privasi anggota** (chat pribadi ke bot): **data aku** (apa yang disimpan), **jangan catat aku** (hapus pesan lama + berhenti mencatat), **catat aku lagi**, **hapus data aku**. Ketik **halo**/**bantuan** untuk daftar perintah.
  - Saat bot dimasukkan ke grup baru, pemilik dikabari (beserta mode grupnya).
  - Rangkuman/jawaban bot yang diteruskan atau ditempel ulang ke grup, serta notif nyala/mati bot, tidak ikut dirangkum.
- **Notif nyala/mati**: saat asisten nyala, mau berhenti, atau ketahuan sempat mati mendadak, `whatsapp.allowNumbers` dikabari (teks lengkap; matikan dengan `whatsapp.notifyLifecycle: false`). Grup ikut dapat kabar singkat ("🟢 Bot nyala lagi") kalau `whatsapp.notifyLifecycleGroups: true` — hanya kalau bot sempat mati ≥ 2 menit (restart/deploy singkat tidak diumumkan). Notif mati mendadak baru terkirim saat bot nyala lagi.
- **Gambar** (chat pribadi & grup): foto/gambar yang dikirim ikut dilihat model (Claude API, ChatGPT, Claude Code CLI; OpenCode Go hanya teks). Di grup, foto yang dikirim tanpa tag ikut terlampir kalau pengirimnya men-tag bot dalam ±3 menit (album lalu "@bot simpan ini"), dan reply ke foto sambil tag juga melampirkan foto itu. Gambar disimpan di `<dataDir>/media` (600) dan bisa ditempel ke catatan (`note_add`/`note_update` `images`) lalu dikirim ulang dengan `image_send`. Hemat token: hanya gambar dari 3 pesan user terakhir (maks 4) yang dikirim ke model; gambar lama cukup jadi penanda teks `[gambar terlampir: img_…]`. Maks 5 MB & 4 gambar per pesan.

### Cron (skrip terjadwal)

Skrip di `~/.pralite/scripts` dijalankan proses asisten sesuai jadwal; yang dicetaknya (stdout) dikirim ke chat, tanpa LLM:

```sh
pralite cron add "Laporan harian" --script laporan.sh --schedule "0 20 * * *" --to dc:<id channel/thread>
pralite cron                       # daftar; run | pause | resume | rm | log <nama>
```

- Bisa juga diatur dari dashboard → *asisten* → *cron* (hanya memilih skrip yang sudah ada di folder itu).
- Jadwal = cron 5 kolom di zona waktu `timezone`, bukan zona server. `--to` kosong = chat default (Telegram pertama di `allowUsers`).
- `.sh` dijalankan dengan bash, `.py` python3, `.ts`/`.js` bun, selain itu harus bisa dieksekusi sendiri. Env: `PRALITE_CRON_AT` (jadwalnya, ISO dengan offset) dan `PRALITE_CRON_NAME`; variabel rahasia seperti `*_TOKEN` tidak diteruskan.
- Tanpa output = tanpa pesan. Kode keluar bukan 0 atau lebih dari 10 menit = gagal, dan kamu dikabari (paling sering sekali per 6 jam per cron).
- Mesin mati saat jadwal lewat → dijalankan sekali begitu hidup lagi.

### Akses per channel

Tiap channel (Telegram, WhatsApp, Discord, dashboard, terminal) bisa memakai profile asisten berbeda, dan tiap profile chat punya batas delegasi sendiri. Atur di dashboard: **asisten → akses**.

- Default: WhatsApp memakai profile `pribadi`, grup WhatsApp memakai `grup` (reminder, todo, catatan, web — **tanpa** akses ke proyek/worker); channel lain memakai `assistant.profile`.
- Batas delegasi per profile: boleh/tidak mendelegasikan, workspace mana, worker mana (`profile.json` → `"delegate": { "workspaces": ["a"], "profiles": ["coder"] }`, `null` = semua). Ditegakkan di server, bukan hanya di prompt.
- Disimpan di `~/.pralite/channel-profiles.json` dan berlaku di pesan berikutnya tanpa restart.

**Sebelum jalan di VPS:** set `tools.sandbox` ke `bwrap` (atau `docker`) di config worker, jalankan sebagai user Unix tanpa sudo, dan biarkan dashboard di `127.0.0.1` (akses lewat SSH tunnel / Tailscale).

## Menjalankan di server (systemd)

Pisahkan **kode** Pralite dari **workspace**. Kode = hasil clone repo ini (mis. `~/Projects/pralite`). Workspace = folder kerja agen yang menyimpan state Pralite (`.pralite/` DB & token, `.beads/`, `hasil/`). Untuk asisten ops di VPS, workspace boleh berupa folder kosong dengan nama yang jelas (mis. `~/pralite-ops`), dan tidak perlu `git init`.

Biasanya ada dua proses, masing-masing satu unit systemd: `pralite serve -w <workspace>` (dashboard) dan `pralite assistant` (Telegram, sekaligus meng-host worker goal delegasi). Kode dibaca saat proses start, jadi **setelah update kode, restart semua unit**:

```bash
pralite update --restart        # ambil kode terbaru + bun install kalau perlu + restart unit systemd pralite*
pralite update --dry-run        # cek saja: ada update atau tidak
```

`pralite update` mengikuti posisi kode sekarang: kalau di branch (mis. `main`) → fast-forward ke upstream-nya; kalau di tag rilis (detached) atau pakai `--tag` → pindah ke tag rilis terbaru (tidak pernah mundur). Perubahan lokal di folder kode atau branch yang menyimpang tidak ditimpa — update berhenti dengan pesan. Unit sistem di-restart lewat `sudo -n`; kalau butuh password, perintahnya dicetak untuk dijalankan manual.

Cara manual (setara):

```bash
git -C ~/Projects/pralite pull --ff-only && bun install --cwd ~/Projects/pralite
systemctl restart 'pralite*'
```

Contoh unit siap pakai ada di [`contrib/systemd/`](contrib/systemd/) (serve, assistant, backup harian; `Restart=always`, `MemoryMax`, log ke journald). Ubah path kode & workspace di dalamnya, lalu:

```bash
mkdir -p ~/.config/systemd/user && cp contrib/systemd/pralite-* ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now pralite-serve pralite-assistant pralite-backup.timer
loginctl enable-linger $USER      # tetap jalan setelah logout & reboot
```

Update membuat backup data dulu (`--no-backup` untuk melewati), mencatat versi sebelumnya, lalu dengan `--restart` me-restart semua unit sekaligus dan mengecek unit-nya hidup lagi. Kalau versi baru bermasalah:

```bash
pralite update --rollback --restart   # kode kembali ke versi sebelum update terakhir
```

Rollback hanya mengembalikan kode. Kalau versi baru sempat mengubah data, pulihkan dari backup pra-update (path-nya dicetak saat update).

### Pemantauan

- `pralite doctor` — cek config, DB (`quick_check`), login provider (dicoba sungguhan), sandbox, ruang disk, unit systemd, dan apakah proses asisten hidup. Exit 1 kalau ada yang ✗; `--offline` melewati cek provider.
- `GET /healthz` (tanpa login, tanpa rahasia) → `{ok, version, uptime_s, assistant:{alive, age_s}}` untuk uptime-kuma / cron.
- Log: `journalctl --user -u pralite-serve -f`. Peringatan & error (provider ditolak, run macet, budget, lease) ikut ditulis ke log dengan awalan `[pralite]`.
- Peringatan dikirim ke Telegram & Discord (maks. sekali per 6 jam per jenis): provider menolak login, semua provider gagal, batas token harian tercapai, proses asisten tidak memberi kabar > 5 menit.

### Backup & pulihkan

```bash
pralite backup                 # → ~/.pralite/backups/pralite-<waktu>.tar.gz (7 terakhir disimpan; --keep N, --out DIR)
pralite backup list
```

Isinya: snapshot DB yang konsisten (aman walau proses jalan), seluruh `~/.pralite` (config, `auth.json`, profil, memori user, knowledge base), dan untuk tiap workspace terdaftar: `.pralite/` (DB, memori, tampilan), `.beads/`, `pralite.config.json`. **Berisi kredensial** — file dibuat 0600, simpan salinannya di tempat aman (mis. `rclone copy ~/.pralite/backups remote:pralite`).

Memulihkan (proses dihentikan dulu):

```bash
systemctl --user stop 'pralite*'
mkdir /tmp/pulih && tar -xzf ~/.pralite/backups/pralite-<waktu>.tar.gz -C /tmp/pulih
cp -a /tmp/pulih/home/. ~/.pralite/                       # config, kredensial, DB asisten
cat /tmp/pulih/workspaces/*/PATH.txt                       # lokasi asli tiap workspace
cp -a /tmp/pulih/workspaces/<nama>/. <path-workspace>/     # .pralite (DB), .beads, pralite.config.json
systemctl --user start pralite-serve pralite-assistant
```

### Perawatan data

Sekali sehari tiap proses membersihkan DB-nya sendiri: percakapan agen (isi langkah demi langkah) dari goal yang selesai lebih dari `retention.days` hari (default 30) dihapus — token, biaya, hasil, dan riwayat chat asisten tetap. Epic goal yang sudah lama selesai dipindah dari `.beads/issues.jsonl` ke `.beads/archive.jsonl`, dan DB dipadatkan (VACUUM) kalau banyak ruang kosong. Jalankan manual: `pralite maintenance`. `retention.days: 0` = mati.

### Batas biaya

| Config | Default | Arti |
|---|---|---|
| `goal.defaultBudgetTokens` | 2.000.000 | jatah token per goal; dicek di **setiap langkah**, bukan hanya di awal |
| `goal.autoExtendBudget` | true | jatah ditambah otomatis kalau goal masih maju… |
| `goal.maxBudgetExtensions` | 3 | …tapi maksimal sekian kali, lalu `budget_exhausted` (tombol lanjutkan = satu jatah lagi) |
| `goal.dailyTokenLimit` | – | total token goal per 24 jam di workspace ini; tercapai → goal menunggu & dicoba lagi sejam kemudian |
| `goal.maxConcurrent` | 3 | goal yang jalan bersamaan; sisanya antre |

Tool web dibatasi 40 panggilan per run, dan panggilan yang sama persis (kata kunci / URL yang sama) ditolak setelah 2 kali.

Agen mendapat blok `# SISTEM PRALITE` di prompt: lokasi kode yang sedang berjalan, versi/branch, sifat workspace (folder proyek atau folder data saja), dan peringatan kalau kode di disk sudah berbeda dari yang dimuat proses (perlu restart). Dengan begitu agen tidak perlu menebak path.

### Pencarian web: Brave dan Jina

Tanpa pengaturan apa pun, `web_search` memakai Bing (gratis, tapi sering kosong untuk kata kunci tertentu). Supaya lebih bisa diandalkan, isi key di dashboard → **sistem** → **pencarian web**:

| Layanan | Dipakai untuk | Biaya |
|---|---|---|
| [Brave Search](https://api-dashboard.search.brave.com/app/keys) | mesin cari utama | per pencarian, dari kredit Brave |
| [Jina Reader](https://jina.ai/api-key/) | membaca halaman yang kosong / menolak bot; mesin cari cadangan | per token (pencarian minimal 10.000 token) |

Urutannya Brave → Jina → Bing, dan yang tidak punya key dilewati. Key diuji sebelum disimpan di `~/.pralite/auth.json` dan berlaku tanpa restart. Kata kunci pencarian dan alamat halaman yang dibaca ulang dikirim ke layanan yang key-nya kamu isi. Untuk mengubah urutan, atur `tools.web.search` di config: `"brave"` atau `"jina"` (dicoba lebih dulu), `"bing"` atau `"searxng"` (hanya itu).

## Akses dari jaringan (token)

Default dashboard hanya di `127.0.0.1`. Dashboard bisa menyuruh agen menjalankan shell, jadi kalau dibuka ke jaringan wajib token:

```bash
bun src/cli.ts serve --host 0.0.0.0        # token dibuat otomatis → .pralite/gateway-token
# buka sekali: http://<ip>:18790/?token=<token>  (lalu tersimpan sebagai cookie)
```

Setelah login, browser menyimpan cookie sesi bertanda tangan (bukan token mentahnya). Lebih nyaman: `pralite pin set` (PIN 6–12 digit) lalu login lewat `/login`; percobaan gagal dibatasi per IP dan secara global.

API juga menerima `Authorization: Bearer <token>`. Request yang mengubah data wajib `Content-Type: application/json` dan Origin yang sama (anti CSRF). Lebih aman lagi: tetap `127.0.0.1` dan pakai `ssh -L 18790:127.0.0.1:18790`.

## Discord

1. Discord Developer Portal → New Application → **Bot** → Reset Token; aktifkan **Message Content Intent**.
2. Undang bot (OAuth2 → URL Generator: scope `bot` + `applications.commands`, izin *Send Messages*, *Read Message History*, *Create Public Threads*, *Send Messages in Threads*).
3. `bun src/cli.ts login discord --key <token-bot>` (atau env `DISCORD_BOT_TOKEN`).
4. `pralite.config.json`:
   ```json
   { "discord": { "channelId": "123…", "allowUsers": ["<ID user Discord Anda>"] } }
   ```
   (Developer Mode → klik kanan nama → Copy User ID. Kalau belum diisi, bot membalas dengan ID Anda.)
5. Jalankan `serve`. Notifikasi masuk ke channel: goal selesai/gagal/perlu review/budget habis/menunggu follow-up (beserta jamnya), follow-up jatuh tempo, run macet, dan lifecycle gateway (nyala/mau berhenti).

Perintah memakai **slash command** Discord (didaftarkan otomatis saat bot online; ketik `/` di channel itu, thread milik bot, atau DM ke bot):
`/goal judul [kriteria] [profile]` · `/chat [judul]` · `/new` · `/status` · `/pause [id]` · `/resume [id]` · `/instruksi teks [id]` · `/followup [sekarang]` · `/model [pilihan] [goal]` · `/whatsnew` · `/help`. Jawaban perintah yang ditolak (bukan `allowUsers`, channel lain) hanya terlihat oleh Anda.

**Thread tersambung ke sesi:**
- **Thread goal** — tiap goal baru dapat thread sendiri. Progresnya (langkah selesai, follow-up, macet, status) masuk ke thread itu; status akhir juga diringkas di channel dengan tautan ke thread. Tulis biasa di thread = instruksi ke goal itu; `/pause`/`/resume`/`/status` tanpa ID berlaku untuk goal thread.
- **Thread chat** — `/chat [judul]` membuat thread yang tersambung ke asisten pribadi (proses `pralite assistant`, sama seperti Telegram). Satu thread = satu chat dengan riwayat & memorinya sendiri, terlihat di halaman Chat dashboard (filter *Discord*) dan bisa dibalas dari sana. DM ke bot juga langsung jadi sesi asisten. `/new` memulai obrolan baru. Reminder dari chat Discord dikirim balik ke thread-nya; konfirmasi delegasi bertombol tetap lewat Telegram.

## Dashboard (ADE notebook)

Satu goal = satu **sesi**. Tampilan tengah seperti notebook: tiap langkah (bead) jadi sel berisi perintah shell (dengan exit code), file yang ditulis, dan jawaban agen.

- **Kolom instruksi** di bawah: arahan dikirim ke run yang sedang jalan; kalau agen sedang menunggu, arahan jadi langkah baru dan goal dilanjutkan.
- **+ sisipkan langkah** di antara sel: bead baru, langkah sesudahnya otomatis menunggu langkah baru itu.
- **Ganti model**: dropdown kanan atas (default semua goal) dan di kolom instruksi (khusus goal ini). Juga `pralite model opencode-go/kimi-k3`, `pralite model goal <id> chatgpt/gpt-6.2-sol`, atau `/model` di Discord.
- Panel kanan: file yang berubah + diff (`git status`), memori, runs/transkrip, log live.
- Keyboard: `j`/`k` pindah sesi, `/` instruksi, `n` sesi baru, `1`–`4` tab kanan, `ctrl+k` cari sesi; halaman: `b` beranda, `c` chat, `a` asisten, `o` goal, `u` pemakaian, `s` sistem.

## Versi & rilis

Versi mengikuti [SemVer](https://semver.org/lang/id/) dan hanya ditulis di satu tempat: `version` di `package.json`
(CLI, dashboard, dan User-Agent membacanya dari situ). Selama `0.x`: fitur baru / perubahan tidak kompatibel → naik minor
(`0.3.0`), perbaikan saja → naik patch (`0.2.1`).

Setiap PR yang mengubah perilaku menambah satu baris di bagian **[Belum dirilis]** di `CHANGELOG.md`. Saat rilis:

1. PR rilis: ubah `version` di `package.json`, pindahkan isi **[Belum dirilis]** ke bagian versi baru + tanggal, perbarui link perbandingan di bawah file.
2. Setelah PR di-merge: `git tag -a vX.Y.Z -m "Pralite X.Y.Z" && git push origin vX.Y.Z`.
3. `gh release create vX.Y.Z --title "Pralite X.Y.Z" --notes-file <catatan>` (isi = bagian versi itu di CHANGELOG).
