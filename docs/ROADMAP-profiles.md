# Pralite — Rancangan Profile, Asisten Pribadi & Hemat Token

Status: **diimplementasi** (fase 0–4, branch `profiles`, 2026-12-08) — lihat bagian 11 untuk apa yang dibangun dan yang masih terbuka
Tanggal: 2026-12-08
Basis: fork `evan00144/pralite` dari `Nayerim-AI/pralite` (commit `388a37b`)

Dokumen ini merangkum hasil diskusi soal arah pengembangan. Desain MVP asli ada di [DESIGN.md](DESIGN.md).

---

## 1. Kondisi awal (hasil analisa kode)

| Area | Sekarang | Lokasi |
|---|---|---|
| Mode kerja | Hanya **goal/worker**: semua interaksi harus berupa goal | `src/goals.ts`, `src/agent/loop.ts` |
| Memori | 2 file per workspace: `.pralite/memory/MEMORY.md` (4000 char) + `USER.md` (2000 char) | `src/memory.ts:27`, `src/config.ts:67` |
| Persona / profile | Tidak ada — semua goal pakai system prompt, model & tool yang sama | — |
| Follow-up | Membangunkan **goal**, bukan mengingatkan **user** | `src/followups.ts`, `src/scheduler.ts` |
| Channel | Dashboard web + Discord | `src/gateway.ts`, `src/integrations/discord.ts` |
| Alokasi context | system 10% · memori 5% · brief 15% · history 70% dari 128k | `src/config.ts:71` |
| Compaction | Baru jalan saat history ≥ 85% × 70% × 128k ≈ **76k token**; sisakan 8 pesan terakhir | `src/agent/loop.ts:46` |
| Prompt caching | **Belum** (tidak ada `cache_control`) | `src/providers/claude.ts` |
| Output tool | Dipotong 12k char, tapi output lama **tidak pernah dibuang** | `src/agent/tools.ts:42` |
| Shell | `sh -c` tanpa sandbox | `src/agent/tools.ts:223` |

Masalah yang terlihat:
- `MEMORY.md` mencampur fakta proyek dengan pelajaran agen.
- `USER.md` per workspace → pindah proyek, profil user mulai dari nol.
- Tidak ada cara memakai Pralite sebagai asisten sehari-hari.

---

## 2. Konsep: satu sistem, dua mode

| | **Mode asisten (chat)** | **Mode worker (goal)** |
|---|---|---|
| Contoh | "ingetin meeting jam 12", "catat mau baca One Piece ch.10" | "bikin CLI todo sampai test lulus" |
| Interaksi | Ngobrol bolak-balik, balasan cepat | Dikasih target, kerja sendiri lama |
| Sesi | Satu sesi bergulir per profile | Satu sesi per goal |
| Model | Murah & cepat | Paling pintar |
| Tool | reminder, todo, catatan, search history | file, shell, beads |
| Channel | **Telegram** (utama), dashboard | Dashboard, notifikasi Telegram/Discord |

### Profile = satu konsep untuk kedua mode

```
profile = persona + memori sendiri + kumpulan tool + channel + model + aturan nanya-balik
```

Contoh profile:

| Profile | Mode | Fokus | Model | Tool |
|---|---|---|---|---|
| `asisten` | chat | reminder, todo, catatan, delegasi | murah | personal + delegate |
| `coder` | worker | nulis kode & test | Opus / setara | semua workspace |
| `reviewer` | worker | review, cari bug, tidak mengedit | murah–menengah | `read_file`, shell read-only |
| `researcher` | worker | riset, tulis dokumen di `hasil/` | menengah | tanpa shell |
| `ops` | worker | VPS, deploy | menengah | shell |

### Asisten sebagai pintu masuk (delegasi)

User cukup ngobrol dengan `asisten`. Permintaan teknis diteruskan ke profile worker:

> **User:** tolong benerin bug login di proyek X
> **Asisten:** oke, gua kasih ke Coder, abis itu dicek Reviewer. Nanti gua kabarin.

Alur review otomatis: goal dikerjakan `coder` → `reviewer` memeriksa → baru dianggap selesai (multi-agent ringan).

---

## 3. Memori 3 lapis

```
~/.pralite/USER.md                       ← global: siapa user, preferensi (dipakai semua profile)
~/.pralite/profiles/<nama>/
    profile.json                         ← persona, model, effort, tool, channel, budget, askBack
    MEMORY.md                            ← pelajaran milik profile ini (ikut ke proyek mana pun)
<workspace>/.pralite/memory/PROJECT.md   ← fakta proyek (dipakai semua profile di workspace itu)
```

- Prompt = persona + USER + MEMORY profile + PROJECT. Total target ±2–3k token.
- Tool `memory_add/replace/remove` mendapat target `user | profile | project`.
- Tetap berbatas karakter (gaya Hermes): kalau penuh, agen wajib merangkum.
- Profile dipakai lintas workspace; goal menyimpan `profile` di tabel `goals`.

---

## 4. Fitur asisten pribadi

### 4.1 Reminder
- Contoh: "jam 10 ingetin a, b, c, d; jam 12 ada meeting".
- **LLM hanya menerjemahkan** waktu natural → timestamp absolut. **Scheduler biasa (tanpa LLM) yang mengirim** pengingat, supaya tetap jalan walau provider error/kuota habis.
- Selalu konfirmasi balik: "Oke, 10:00 WIB: a, b, c, d. Meeting 12:00, gua ingetin 11:45 ya?"
- Dukung: berulang (harian/mingguan), snooze ("10 menit lagi"), tandai selesai dari chat (tombol inline Telegram).
- Semua waktu disimpan absolut (UTC) + zona waktu user (default `Asia/Jakarta`).
- Tabel baru, terpisah dari `followups` (follow-up tetap untuk membangunkan goal).

### 4.2 Nanya balik (askBack)
- Setting per profile: `always` / `when_ambiguous` / `never`.
- **Jawaban user disimpan sebagai preferensi** di `USER.md`. Contoh: pertama kali ditanya "meeting diingetin berapa menit sebelumnya?" → jawab 15 → berikutnya langsung pasang 15 tanpa nanya. Makin lama makin jarang nanya.

### 4.3 Todo "someday" (tanpa waktu)
- Contoh: "mau baca One Piece ch.10, nggak tau kapan".
- Bukan reminder (tidak ada jam). Agar tidak tenggelam:
  - rekap rutin (mis. Minggu malam): "masih ada 5 hal, termasuk One Piece ch.10";
  - ditawarkan saat user bilang lagi senggang;
  - progres bisa diupdate ("udah sampai ch.12").
- Penyimpanan: **tabel sendiri** (`reminder | todo | note`), bukan beads — beads untuk tugas kode, supaya kanban proyek tidak tercampur.

### 4.4 Channel: Telegram
- Dipilih sebagai channel utama asisten (notifikasi HP lebih andal, bot mudah dibuat).
- Discord tetap ada untuk notifikasi worker.
- Akses dibatasi ke user ID tertentu (allowlist), seperti integrasi Discord sekarang.

### 4.5 Harus jalan 24/7
Reminder tidak berguna kalau mesin mati → asisten dijalankan di VPS.

---

## 5. Strategi context & hemat token

### Prinsip
> Context dijaga **kecil dan stabil** (biar cache kena), **fakta disimpan di database**, sisanya **diambil saat perlu**. Yang dibuang hanya yang bisa diambil lagi, jadi kemampuan agen tidak turun.

Sumber boros utama: seluruh riwayat **dikirim ulang tiap langkah**. 40 langkah dengan riwayat yang tumbuh sampai 50k token ≈ ±1 juta token input.

### 5.1 Enam cara hemat (urut dampak)

1. **Prompt caching**
   - Urutan prompt stabil: `persona → tool → memori → riwayat (append-only)`.
   - Hal yang berubah (jam sekarang, dsb.) ditaruh di pesan terakhir, bukan system prompt.
   - Memori di-snapshot saat run mulai (sudah begitu).
   - Compaction merusak cache → jarang tapi sekali jalan ringkas banyak.
   - Claude: pasang `cache_control`. OpenAI: otomatis selama prefix sama.
2. **Bersihkan output tool lama**
   - Output tool yang lewat N langkah diganti stub, mis. `[shell: bun test → exit=0, 12 lulus · output lengkap #r123]`.
   - Output lengkap tetap di DB; agen bisa memanggil `recall("#r123")`.
   - ⚠️ Stub **bergulir** tiap langkah merusak cache (lihat 9.1) → stub dibuat **per batch**, bersamaan dengan compaction.
3. **Batas token absolut, bukan persen window**
   - Worker: compaction mulai ±35–40k token.
   - Asisten: target 3–6k token per pesan.
   - Ganti model ke window 1M tidak membuat biaya ikut meledak.
4. **Pisahkan fakta dari obrolan** — reminder/todo/preferensi masuk tabel/memori, bukan riwayat chat.
5. **Retrieval** — semua chat lama disimpan di SQLite FTS; tool `search_history` untuk "minggu lalu gua bilang apa soal X?".
6. **Model sesuai tugas** — chat, ringkasan, klasifikasi → model murah; coding/review → model kuat. Kirim hanya definisi tool milik profile.

### 5.2 Kapan auto clear

**Asisten (Telegram)** — tidak pernah satu sesi tanpa ujung:

| Pemicu | Aksi |
|---|---|
| Ganti hari (mis. jam 04:00) | Sesi ditutup, diringkas ke log harian |
| Diam > ±3 jam (bisa diatur) | Sama seperti di atas |
| Perintah `/new` | Clear manual |
| Riwayat > ±20 pesan | Pesan lama diringkas, sisakan ±8 terakhir |

Context sesi baru: persona + memori + **reminder & todo hari ini** + ringkasan singkat sesi terakhir (±2–4k token).

> Usulan: gabungan reset harian + reset karena diam lama. **Belum diputuskan final.**

**Worker (goal)**:

| Pemicu | Aksi |
|---|---|
| Bead selesai | Context dibuang; agen menulis **catatan serah-terima**; bead berikutnya mulai dari catatan itu |
| Output tool lewat N langkah | Diganti stub (5.1 #2) |
| Riwayat > ±40k token | Compaction pakai model murah |
| Budget goal habis | Berhenti & lapor (sudah ada) |

### 5.3 Ukur dulu
Dashboard menampilkan: token per panggilan, **cache hit rate**, biaya per goal / per hari, dan token terbesar per jenis tool. Optimasi berdasarkan angka, bukan tebakan.

Perkiraan kasar (belum diukur): caching + pembersihan output tool + compaction lebih awal dapat menurunkan biaya worker ±3–5×.

---

## 6. Urutan implementasi

| Fase | Isi | Catatan |
|---|---|---|
| 0 | Instrumentasi token & cache hit di dashboard | Baseline sebelum optimasi |
| 1 | Fondasi profile + memori 3 lapis + filter tool + prompt caching | Dipakai kedua mode |
| 2 | Hemat token worker: stub output tool, `recall`, compaction absolut, catatan serah-terima | |
| 3 | Mode chat + profile `asisten` via Telegram: reminder, todo someday, askBack, search history, auto clear | Fitur harian, paling terasa |
| 4 | Delegasi asisten → worker + alur review otomatis coder → reviewer | "Naik satu level" |

Perkiraan fase 1: ±300–500 baris tambahan.

---

## 7. Keputusan

| Topik | Status |
|---|---|
| Channel utama asisten | ✅ **Telegram** |
| Basis kode | ✅ **Fork Pralite** (`evan00144/pralite`) |
| Aturan auto clear asisten | ⏳ Usulan: reset harian + diam lama (rekomendasi: 10.6) |
| Akses profile | ⏳ Hanya via asisten (delegasi), atau bisa chat langsung ke worker juga? (rekomendasi: 10.6) |
| Penyimpanan todo/reminder | ⏳ Usulan: tabel sendiri, bukan beads (rekomendasi: 10.5) |
| Sandbox shell | ⏳ Perlu dipikirkan sebelum jalan di VPS (rekomendasi: 10.7) |
| Arsitektur asisten ↔ workspace | ⏳ **Baru** — Harness terikat 1 workspace (9.3). Rekomendasi: proses asisten terpisah + DB workspace sebagai antrean (10.1). Harus diputuskan sebelum fase 3 |
| Satuan budget goal | ⏳ **Baru** — token mentah vs token berbobot biaya (9.2, 10.3) |

## 8. Risiko

- **Scope melebar**: dua produk (asisten + coding agent) setengah jadi → kerjakan bertahap sesuai fase.
- **Keamanan**: shell tanpa sandbox + bot Telegram yang bisa delegasi ke worker = akses shell dari HP. Wajib allowlist user ID dan isolasi proses di VPS.
- **Zona waktu**: sumber bug reminder paling umum → simpan absolut, tampilkan WIB.
- **Biaya chat**: tiap pesan memanggil LLM → model murah untuk asisten.

---

## 9. Temuan dari review kode (2026-12-08)

Hal-hal di kode yang memengaruhi rencana di atas.

### 9.1 Prompt caching vs stub output tool
- Cache provider berbasis **prefix**: satu byte berubah di tengah → semua sesudahnya tidak kena cache.
- Stub bergulir ("output yang lewat N langkah diganti stub") mengubah prefix **tiap langkah** → cache hit ≈ 0, justru lebih mahal dari sekarang.
- Compaction (`loadMessages` mengurutkan ringkasan di depan, `src/agent/loop.ts:350`) juga menulis ulang prefix — itu tidak masalah selama jarang.
- Urutan render di API Anthropic tetap **tools → system → messages**. Jadi urutan "persona → tool → memori" di 5.1 dalam praktiknya: tools → system (persona + memori + brief) → riwayat.
- System prompt saat ini stabil **dalam satu run** (waktu `now()` dan progres bead dihitung sekali saat run mulai, `src/goals.ts:325`), tapi selalu berbeda antar-run.

### 9.2 Akuntansi token akan salah setelah caching
- `src/providers/claude.ts:820` menjumlahkan `input_tokens + cache_read + cache_creation` ke satu angka `input`.
- `goals.used_tokens` dan budget goal menghitung token cache dengan harga penuh → efek caching **tidak terlihat** di budget maupun dashboard.
- ChatGPT (`input_tokens_details.cached_tokens`) dan OpenCode Go (`prompt_tokens_details.cached_tokens`) juga melaporkan cached tokens, tapi belum dibaca (`src/providers/chatgpt.ts:290`, `src/providers/opencode-go.ts:81`).

### 9.3 Harness terikat satu workspace
- `Harness` = 1 workspace: DB, memori, beads, scheduler semuanya di `<workspace>/.pralite` (`src/config.ts:98`). Satu proses `serve` = satu workspace.
- Asisten tidak punya workspace, tapi harus bisa mendelegasikan ke worker di proyek X, Y, Z → perlu desain eksplisit (lihat 10.1).
- Yang sudah membantu: watcher otomatis mengambil goal `active` yang tidak punya pemilik/lease (`src/watcher.ts:69`), dan SQLite WAL aman dipakai banyak proses.

### 9.4 Zona waktu sudah bermasalah sekarang
- `parseWhen` (`src/followups.ts`) memakai `Date.parse`: ISO **tanpa offset** dibaca dalam zona waktu server. Di VPS ber-UTC, "2026-12-09T10:00" meleset 7 jam dari WIB.

### 9.5 "Shell read-only" tidak bisa dijamin
- Shell = `sh -c` tanpa sandbox (`src/agent/tools.ts:730`). Profile `reviewer` dengan "shell read-only" hanya janji di prompt, bukan batasan nyata.

### 9.6 Compaction memakai model default
- `maybeCompact` memanggil `h.provider.chat` dengan model pilihan global (`src/agent/loop.ts:377`) → meringkas pakai Opus kalau default-nya Opus. Belum ada konsep "model per keperluan".

### 9.7 Yang sudah tersedia dan bisa dipakai ulang
| Ada di kode | Dipakai untuk |
|---|---|
| `kind: "chat"` di tabel `runs` & `RunSpec` (belum dipakai) | Run mode asisten |
| Allowlist + parser perintah di `src/integrations/discord.ts` | Pola integrasi Telegram |
| `Scheduler.tick` (`src/scheduler.ts`) | Pengirim reminder tanpa LLM |
| Migrasi `ALTER TABLE … ADD COLUMN` idempoten (`src/db.ts:183`) | `goals.profile`, kolom usage baru |
| `h.hooks.beforeTool/afterTool` | Konfirmasi tool berbahaya, audit log |
| Pesan asli tidak pernah dihapus (lineage compaction) | Sumber `recall` & `search_history` |

---

## 10. Rekomendasi (best practice)

### 10.1 Arsitektur: asisten sebagai proses terpisah, DB workspace sebagai antrean
```
~/.pralite/
  USER.md, profiles/<nama>/…           ← global (lihat bagian 3)
  workspaces.json                      ← registry: nama → path proyek
  assistant/pralite.db                 ← sesi chat, reminder, todo, note, log harian
<proyek>/.pralite/pralite.db           ← goals/runs proyek (sudah ada)
```
- **Delegasi** = asisten menulis goal berstatus `active` (+ kolom `profile`, `origin='assistant'`) langsung ke DB workspace tujuan. Proses `serve` workspace itu mengambilnya lewat watcher yang **sudah ada** — hampir tanpa kode baru, dan tidak perlu RPC.
- **Kabar balik** = asisten membaca tabel `events` workspace (polling ringan per beberapa detik, simpan `last_event_id` per workspace) → kirim ke Telegram.
- Kalau `serve` workspace tidak jalan: asisten bisa menjalankan `Harness` workspace itu di prosesnya sendiri (lease mencegah dobel).
- Alasan tidak memilih Harness multi-workspace: refactor besar di `Harness`, `Config`, gateway & dashboard, dan satu crash menjatuhkan semua proyek. Proses terpisah juga memudahkan isolasi keamanan (10.7).
- Catatan: fase 1 (profile + memori 3 lapis) **tidak** terblokir keputusan ini, karena lokasi memori global sudah di `~/.pralite`. Yang wajib diputuskan sebelum **fase 3**.

### 10.2 Prompt caching yang benar
- **Prefix stabil, ekor berubah.** Tools (urutan tetap, hanya milik profile) → persona → USER/MEMORY/PROJECT (snapshot per run) → brief goal/bead → riwayat append-only. Waktu sekarang & info yang sering berubah masuk di **pesan user terakhir**, bukan system.
- **Claude:** `cache_control` di akhir system prompt dan di pesan terakhir (breakpoint bergulir). Untuk asisten yang jeda antar-pesannya bisa > 5 menit, pertimbangkan TTL 1 jam di blok system. Ada batas minimum panjang prefix agar bisa di-cache — prompt asisten yang sangat kecil mungkin tidak ter-cache sama sekali, dan itu tidak apa-apa (memang sudah murah).
- **OpenAI-compatible:** otomatis selama prefix sama; kirim `prompt_cache_key` = id run/sesi kalau provider mendukung, supaya request diarahkan ke cache yang sama.
- **Stub output tool per batch:** saat compaction terpicu, sekalian (a) ringkas pesan lama, (b) ganti output tool yang lebih tua dari K langkah dengan stub `[shell: … · #m<id>]`. Stub dibuat saat render (`loadMessages`), DB tidak diubah; `#m<id>` = id pesan di tabel `messages` → `recall` tinggal `SELECT`. Hasilnya: prefix berubah sekali per compaction, bukan tiap langkah.
- Anthropic punya fitur context editing di server yang melakukan hal mirip, tapi karena ada 3 provider, implementasi di harness lebih konsisten dan bisa diuji.

### 10.3 Usage & budget (fase 0)
- Ubah `ChatResponse.usage` jadi `{ input, cacheRead, cacheWrite, output }` dengan `input` = token **tidak** ter-cache. Semua provider dinormalisasi ke bentuk ini.
- Tambah kolom di `runs`: `tokens_cache_read`, `tokens_cache_write` (migrasi idempoten).
- Tabel harga per model di config (`pricing: { "<provider>/<model>": { in, cacheRead, cacheWrite, out } }` per 1 juta token) → dashboard menampilkan biaya per run/goal/hari + cache hit rate = `cacheRead / (input + cacheRead + cacheWrite)`.
- Budget goal sebaiknya dalam **token berbobot biaya** (atau langsung USD) supaya caching & model murah benar-benar memperpanjang budget. Pertahankan kolom `budget_tokens` untuk kompatibilitas; tambah `budget_usd` opsional.
- Ukur baseline 1–2 minggu **sebelum** fase 2, supaya klaim "hemat 3–5×" bisa dibuktikan.

### 10.4 Profile
- `toolset` diubah dari union tetap jadi **allowlist nama tool** di `profile.json`; 4 toolset sekarang menjadi preset default supaya perilaku lama tidak berubah.
- Validasi `profile.json` saat load (pakai `validateArgs` yang sudah ada atau schema kecil); error jelas kalau salah ketik.
- **Model per keperluan:** `models: { main, summarize, classify }` di profile; compaction & klasifikasi memakai `summarize`/`classify` (model murah). Butuh parameter `purpose` di jalur `provider.chat`.
- Simpan `goals.profile` (default `coder`) supaya run yang dilanjutkan (resume) tetap memakai profile yang sama.

### 10.5 Memori 3 lapis
- **Migrasi otomatis sekali jalan:** `USER.md` workspace → digabung ke `~/.pralite/USER.md`; `MEMORY.md` workspace → `PROJECT.md`. Buat backup `.bak`, jangan hapus aslinya di rilis pertama.
- File global sekarang dipakai **banyak proses** → tulis atomik (tulis ke file sementara lalu `rename`) dan baca ulang sebelum ubah, supaya tidak saling menimpa.
- Batas karakter tetap per lapis; usulan awal: USER 2000, MEMORY profile 3000, PROJECT 4000.
- Reminder/todo/note: **setuju tabel sendiri** di DB asisten (`items(kind, title, due_at, rrule, tz, status, progress, …)`), bukan beads — kanban proyek tetap bersih, dan query "hari ini / minggu ini" jadi mudah.

### 10.6 Asisten & reminder
- **Waktu:** LLM wajib mengeluarkan ISO **dengan offset** (`2026-12-09T10:00:00+07:00`); tool menolak ISO tanpa offset. Simpan epoch ms UTC + `tz` user. Perbaiki juga `parseWhen` untuk follow-up (fase 0, kecil).
- **Berulang:** simpan aturan (harian/mingguan/hari tertentu) + `tz`, hitung kemunculan berikutnya dalam zona waktu user setiap kali satu reminder terkirim — jangan simpan banyak baris ke depan.
- **Pengiriman andal:** klaim dulu (`UPDATE … SET status='sending' WHERE id=? AND status='pending'`) lalu kirim → cegah dobel kirim antar-proses; retry kalau Telegram gagal; reminder yang terlewat saat mesin mati dikirim dengan tanda "terlambat", bukan dibuang diam-diam.
- **Auto clear:** setuju gabungan **reset harian (04:00 waktu user) + diam > 3 jam + `/new`**. Ringkasan sesi ditulis dengan model murah ke log harian (FTS) sebagai bahan `search_history`.
- **Akses profile:** mulai dari **hanya lewat asisten** (satu pintu, satu allowlist, permukaan serangan kecil). Untuk debugging, worker tetap bisa diakses dari dashboard (sudah ada) — tidak perlu chat langsung ke worker dari Telegram di fase awal.
- **askBack:** simpan jawaban sebagai preferensi berformat jelas (`pref: reminder_meeting_lead=15m`) supaya mudah dicari & diganti, bukan kalimat bebas.

### 10.7 Keamanan sebelum VPS
- **Isolasi worker:** jalankan proses worker sebagai user Unix terpisah tanpa sudo, atau di container (bubblewrap/Docker) yang hanya me-mount folder proyek. Kredensial provider jangan ikut ter-mount ke shell agen.
- **Reviewer:** sampai sandbox ada, profile `reviewer` **tanpa shell** (`read_file`, `list_dir`, baca diff git lewat tool khusus). Jangan andalkan "read-only" di prompt.
- **Telegram:** allowlist **user ID dan chat ID**; tolak grup kecuali diizinkan eksplisit. Delegasi yang menyentuh shell/deploy minta konfirmasi tombol inline sebelum goal dibuat (pakai `hooks.beforeTool` atau langkah konfirmasi di tool `delegate`).
- **Gateway:** tetap bind `127.0.0.1` di VPS, akses dashboard lewat SSH tunnel atau Tailscale — jangan buka port ke publik meski sudah ada token.
- Audit log tool berbahaya (shell, write_file, delegate) ke tabel `events` — sudah sebagian lewat `tool.start/tool.end`.

### 10.8 Urutan fase yang disarankan (revisi)
| Fase | Isi | Tambahan dari review |
|---|---|---|
| 0 | Instrumentasi | Normalisasi usage (10.3), tabel harga, cache hit rate di dashboard, **perbaikan `parseWhen`** |
| 1 | Profile + memori 3 lapis + filter tool + caching | Migrasi memori (10.5), tulis atomik, model per keperluan (10.4) |
| 2 | Hemat token worker | Stub per batch saat compaction (10.2), `recall` via id pesan, compaction pakai model murah, catatan serah-terima |
| 2.5 | Keamanan | Sandbox/user terpisah + reviewer tanpa shell (10.7) — **wajib sebelum asisten di VPS** |
| 3 | Asisten Telegram | Proses terpisah (10.1), reminder andal (10.6), auto clear, search_history |
| 4 | Delegasi + coder → reviewer | Goal ditulis ke DB workspace, kabar balik via `events` (10.1), konfirmasi inline |

Setiap fase: tambah test di `test/harness.test.ts` (mock provider sudah ada), terutama untuk zona waktu, klaim pengiriman reminder, stub/recall, dan migrasi memori.

---

## 11. Status implementasi (2026-12-08)

| Fase | Yang dibangun | Lokasi |
|---|---|---|
| 0 | Usage `input/cacheRead/cacheWrite/output` di semua provider; kolom cache & `cost_usd` di `runs`; tabel harga `pricing`; token berbobot untuk budget + `budget_usd`; `pralite usage` & panel pemakaian di dashboard; `parseWhen` memakai zona waktu user | `src/pricing.ts`, `src/time.ts`, `src/agent/loop.ts` (`account`) |
| 1 | Profile bawaan + `profile.json` tervalidasi; allowlist tool; model per keperluan (`models.main/summarize`, `cheapModel` provider); memori 3 lapis + migrasi + tulis atomik; `goals.profile`; caching: bagian stabil system di depan + breakpoint (Claude), `prompt_cache_key` (ChatGPT), waktu dipindah ke ekor | `src/profiles.ts`, `src/memory.ts`, `src/goals.ts` (`prompt`) |
| 2 | Stub output tool per batch (`runs.stub_before`, dirender saat load, DB tidak diubah) + `recall`; compaction batas absolut 40k + model murah; catatan serah-terima (`bead_close.handoff`) | `src/agent/loop.ts` |
| 2.5 | Env kredensial tidak diwariskan ke shell; `tools.sandbox` bwrap/docker (rahasia & `.pralite` disembunyikan, jaringan bisa diputus); reviewer tanpa shell & hanya `write_report`; klaim follow-up atomik | `src/agent/tools.ts` |
| 3 | `pralite assistant` (proses & DB terpisah), Telegram (allowlist user+chat, tombol inline), reminder andal (klaim, retry/backoff, klaim basi, terlambat, berulang, snooze), todo + rekap mingguan, catatan, FTS `search_history`, sesi auto-reset + ringkasan, askBack via `pref:` | `src/assistant/*`, `src/integrations/telegram.ts` |
| 4 | Registry `workspaces.json`; `delegate` menulis goal ke DB workspace tujuan; konfirmasi tombol untuk profile ber-shell; kabar balik dari `events`; asisten bisa meng-host worker (lease mencegah dobel); evaluasi goal oleh `reviewer` | `src/assistant/assistant.ts` |

Keputusan yang diambil saat implementasi (mengikuti rekomendasi bagian 10): asisten = proses terpisah; item asisten di tabel sendiri; akses profile hanya lewat asisten (+ dashboard); auto clear = reset harian 04:00 + diam 3 jam + `/new`; budget = token berbobot (+ USD opsional).

Masih terbuka / belum diukur:
- Baseline biaya sebelum vs sesudah (perlu 1–2 minggu data nyata; angka "hemat 3–5×" belum terbukti).
- Model murah default hanya untuk Claude (`claude-haiku-5-5`); ChatGPT/OpenCode perlu `provider.chatgptCheap` / `provider.opencodeGoCheap` diisi manual.
- Harga ChatGPT/OpenCode tidak diisi (langganan) → biaya tercatat 0, token tetap tercatat.
- `prompt_cache_key` untuk backend ChatGPT dan cache OpenCode Go belum diverifikasi dengan akun sungguhan.
- Sandbox default masih `none` supaya perilaku lokal tidak berubah — wajib diubah ke `bwrap`/`docker` sebelum asisten di VPS.
