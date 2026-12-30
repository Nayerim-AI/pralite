# Changelog

Semua perubahan penting Pralite dicatat di sini. Format mengikuti [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/),
versi mengikuti [Semantic Versioning](https://semver.org/lang/id/). Selama masih `0.x`, versi minor (0.**y**.0) boleh membawa
perubahan yang tidak kompatibel — selalu baca bagian **Perlu diperhatikan saat upgrade**.

## [Belum dirilis]

### Ditambahkan
- **Mode Aspri v2 (Follow-Up First, Self-Service, & Isolasi Ketat):**
  - **Mode fast-alert (`fastAlertMode`: `off` / `escalate_only` / `all`) & peran grup (`aspriMode`: `work` / `casual` / `off`):** atur langsung dari dashboard maupun lewat chat (tool `aspri_settings`) agar user bisa mematikan notif `@mention` yang dobel dengan WhatsApp dan fokus pada rekap follow-up saja.
  - **Sintesis Briefing 3 Status (🔴 Belum di-follow up · 🟡 Sedang jalan / delegasi · 🟢 Sudah beres) + Carryover Lintas Hari:** briefing harian disintesis 1× oleh model dengan bahasa langsung ("kamu"), daftar anggota grup (`roster`) untuk membedakan staf internal vs vendor/pihak luar (`(luar grup)`), auto-resolve pertanyaan yang sudah dijawab (`resolved_msg_ids`), dan pelacakan item terbuka dari hari kemarin.
  - **Sandbox DM terisolasi untuk user Aspri (`wa-aspri.json -> users`):** user Aspri tambahan bisa chat langsung, minta rekap grupnya, balas kartu 1-klik, dan ubah setelan Aspri-nya sendiri lewat chat tanpa perlu masuk `wa-allow.json`, dengan memori pribadi (`USER.md`), `search_history`, `items`, dan akses `group_digest`/`group_search`/`group_draft_send` yang 100% terisolasi hanya ke grup miliknya sendiri.
  - **Anti-nyamber pesan manual (`fromMe`):** saat pemilik mengetik manual dari HP akun WhatsApp bot di DM, bot mendeteksi pesan manual tersebut dan tidak menyela ketika lawan bicara membalasnya.
- **Mode Aspri multi-nomor (`wa-aspri.json -> users`):** kini bisa mendaftarkan beberapa nomor WhatsApp sebagai pengguna Aspri langsung dari dashboard tanpa restart. Tiap nomor memiliki nama, panggilan/alias, status triage proaktif, dan jadwal briefing `HH:MM` sendiri, serta hanya memantau grup yang berisi nomornya. Non-owner tetap terisolasi tanpa akses server/memori owner (draf selalu mode copy-paste, tombol kartu & perintah DM `todo aku` / `reminder aku` khusus data miliknya sendiri).
- **Jadwal briefing Aspri presisi menit (`HH:MM`):** `briefingHours` kini mendukung format `HH:MM` (mis. `8, 13:30, 17:45`) selain jam bulat `0–23`, langsung bisa diatur dari dashboard.

### Diperbaiki
- **Isolasi grup & identitas Owner utama di Mode Aspri:** profil Owner utama kini hanya memakai nomornya sendiri (`allowNumbers[0]` + `ownerLids`) dan hanya memantau grup tempat nomornya terdaftar (`groupsOf`), sehingga tidak lagi menerima alert/briefing dari grup milik user Aspri lain dan mencegah panggilan triage dobel.
- **Judul kartu proposal tidak terpotong di tengah kata & tidak dobel PIC:** menggunakan pemotongan di batas kata (`clipWords`) tanpa mengulang `[PIC]` jika judul sudah menyebut nama PIC, serta deteksi burst multi-bubble (2 menit) di Tier 1 Heuristic Gate.
- **False-positive `whatsapp.error` & retry startup Telegram:** mengabaikan `messageHistoryBundle`, `messageHistoryNotice`, dan `extendedTextMessage` kosong agar tidak memicu error palsu, serta menambahkan retry otomatis dengan backoff untuk `getMe` / `setMyCommands` Telegram saat boot sebelum jam NTP tersinkron.

### Diubah
- **Optimasi kualitas & anti-spam Mode Aspri WhatsApp:**
  - Menggabungkan chat beruntun dari pengirim/topik yang sama dalam 10 menit menjadi 1 kartu `needs_owner` (plus instruksi agar tidak mengirim alert jika pemilik sudah membalas di grup).
  - Dedup proposal `owner_commitments` & `owner_tasks` berdasarkan `msg_id` dalam satu batch maupun terhadap proposal pending (`waprop:*`), serta menyaring pengumuman aksi sesaat agar tidak membuat todo palsu.
  - Merapikan briefing harian: menampilkan detail poin per grup aktif (Butuh kamu/ACC/Mendesak, Keputusan, dan Tugas/janji) yang diurutkan berdasarkan prioritas tanpa memotong kata di tengah kalimat, memisahkan ringkasan grup *Aman* & *Sepi* di bagian bawah, membersihkan tanda kutip nyasar di draf, serta mempersempit jendela cold-start triage dari 24 jam menjadi 2 jam.

## [0.20.0] — 2026-12-26

Mode Aspri WhatsApp (triage proaktif, briefing harian, draf balasan, STT voice note, dan pengaturan `allowNumbers` live dari dashboard) serta upgrade besar aplikasi Android (0.6.0).

### Ditambahkan
- **Mode Aspri (Asisten Pribadi) untuk grup WhatsApp observe:**
  - **Nomor pemilik WhatsApp (`allowNumbers`) bisa diatur langsung dari dashboard tanpa restart** (`~/.pralite/wa-allow.json`, `POST /api/whatsapp/allow` khusus pemilik), termasuk peringatan otomatis di panel Mode Aspri jika daftar nomor pemilik masih kosong.
  - **Metadata grup & pengaturan runtime tanpa restart** (`~/.pralite/wa-group-meta.json` & `~/.pralite/wa-aspri.json`, tanpa mengubah `wa-groups.json`): atur alias grup, peran grup, `ownerAliases` global maupun khusus per grup, jam briefing harian, mode triage, izin kirim draf (`allowApprovedSend`), prefiks bot, dan API key STT langsung dari dashboard (`POST /api/whatsapp/group-meta`, `POST /api/whatsapp/aspri`, `POST /api/stt`) tanpa restart.
  - **Transkripsi Voice Note opsional (STT OpenAI-compatible):** default mati (*no-op*) jika tidak dikonfigurasi; mendukung Groq `whisper-large-v3-turbo`, OpenAI Whisper, atau self-hosted (`POST /api/stt` / `whatsapp.stt`), lengkap dengan deduplikasi SHA-256 dan batas harian per grup (`whatsapp.groupVoicePerDay`).
  - **Rekap & pencarian lintas grup:** `group_digest(group="all")` untuk merangkum semua grup sekaligus dalam satu panggilan, ditambah tool `group_search` (khusus chat pribadi pemilik) untuk mencari pesan & ringkasan harian lintas grup.
  - **2-Tier Heuristic + Structured Triage (`whatsapp.triageEnabled`):** gerbang heuristik 0-token (deteksi janji pemilik, mention/`@lid`, `whatsapp.ownerAliases`, dan eskalasi *high-stakes*) dengan *sliding debounce* (`triageDebounceSec` / `triageMaxWaitSec`), membaca ulang pesan terbaru agar edit/hapus tercermin, lalu ekstraksi JSON terstruktur tanpa tool (`tools: []`) untuk mencegah *prompt injection*.
  - **Konfirmasi 1-klik janji/tugas & Executive Briefing harian:** janji/tugas pemilik dari grup ditawarkan sebagai kartu 1-klik di WA pribadi (`whatsapp.aspriChannel`) dan disimpan ke tabel `items` dengan `source_ref` (anti-duplikat) dan `meta` asal grup, ditambah jadwal briefing gabungan (`whatsapp.briefingHours`) serta endpoint `GET /api/whatsapp/group-context` untuk melihat cuplikan konteks pesan asal.
  - **Draf balasan & koordinasi lintas grup (`group_draft_send`):** tidak pernah mengirim langsung ke grup — menampilkan kartu pratinjau bertombol (mode *One-Tap Copy* sebagai default untuk grup eksternal/klien, atau kirim via bot setelah ACC lewat jalur terpisah `sendApprovedGroupDraft()` dengan *quote-reply* dan token sekali-pakai; `send()` standar tetap memblokir keras mode `observe`).
- **Pralite Mobile — Upgrade UI/UX & Fitur (OTA-ready):**
  - **Fondasi UI & Feedback:** `ToastProvider` (termasuk tombol *Urungkan*), `SkeletonList` saat loading awal, `ConfirmSheet` untuk aksi destruktif (hapus server, batal goal, hapus catatan/memori, cabut/hapus user), `OfflineBanner`, serta 3 tema tampilan (*Carbon Dark*, *OLED Black*, *Clean Light*).
  - **Rich Content & Form:** `MarkdownRenderer` dengan blok kode dan tombol *Salin*, `DiffViewer` berwarna untuk Git diff, `SmartComposer` ramah keyboard Android, serta pemilih tanggal/jam kustom untuk Reminder.
  - **Header & Beranda Command Center:** Quick Server Switcher, Pencarian Cepat lintas modul (Chat, Agenda, Goals, File Workspace), Quick Action Bar, kartu *Live Activity* saat goal berjalan, dan mini gauge kuota di kartu KPI Biaya 24j.
  - **Chat Workspace:** Smart Auto-Scroll dengan tombol mengambang *"↓ Pesan baru"*, menu tekan-tahan pesan (*Salin/Bagikan*, *Simpan ke Catatan*, *Jadikan Todo*, *Buat Goal dari Pesan*), serta lintas-tautan *"Tanyakan di Chat"* dari preview file.
  - **Agenda / Asisten:** Full Edit untuk Reminder, Todo, dan Catatan; filter tag catatan dengan preview Markdown; aksi cepat dengan *Undo Toast*.
  - **Goals:** Template Goal cepat, *Run Inspector* untuk membaca log percakapan & tool worker per run, tombol *+ Budget* token langsung, dan klik *File Output* untuk preview isi/Git diff.
  - **Sistem & Workspace:** *Model Picker* interaktif untuk model Worker & Asisten, tombol *Salin/Bagikan* Pairing URI, *Rotasi Token* & *Hapus User Permanen* di Multi-User, pencarian file cepat & filter status Git di Workspace Explorer.

## [0.19.0] — 2026-12-25

Provider Ollama Cloud & sisa kuota langganan, asisten bisa cek server & kerjakan tugas ringan, memori yang lebih andal (termasuk optimasi prompt caching & dedup gambar di grup), serta pembaruan aplikasi Android (0.5.0).

### Ditambahkan
- **Ollama Cloud sebagai provider.** Isi API key-nya (atau alamat server Ollama sendiri) di dashboard, aplikasi Android, atau `pralite login ollama`; modelnya langsung bisa dipilih. Kalau tidak dipilih, Ollama jadi cadangan terakhir saat provider lain gagal.
- **Sisa kuota langganan** (OpenCode Go: 5 jam, minggu, bulan; Ollama Cloud: kredit) di halaman pemakaian, aplikasi Android, `pralite usage`, `/usage` di Telegram, dan `/usage` baru di Discord. Bisa juga tanya asisten "cek usage" atau "sisa kuota berapa?".
- **Asisten bisa mengecek server sendiri.** "cek pralite", "kenapa layanan X mati?", atau "server aman?" langsung dijawab di chat dari status layanan, log, jadwal, docker, RAM, dan disk, tanpa membuat goal dan tanpa tombol konfirmasi. Hanya membaca; token dan password di log disensor; tidak tersedia di grup, profile *pribadi*, atau profile yang delegasinya dimatikan. Status layanan butuh systemd (Linux).
- **Tugas ringan.** Delegasi kecil seperti "restart nginx" dikerjakan sekali jalan tanpa dipecah jadi banyak langkah, dan hasilnya langsung jadi jawaban. Tugas yang menulis kode atau punya perintah cek tetap diperiksa reviewer. Bisa juga dipilih sendiri: centang *tugas ringan* di form dashboard, `/goal ukuran:ringan` di Discord, atau `pralite goal add ... --ringan`.
- Bilang "udah cukup" atau "batalin" ke asisten benar-benar menghentikan goal. Temuan yang sudah ada tetap dikirim sebagai rangkuman.
- Goal yang macet menunjukkan apa yang sudah ketemu, lalu bertanya dengan tiga pilihan: *Cukup, pakai temuan yang ada*, *Coba lagi*, atau *Batalkan*.

### Diubah
- Biaya OpenCode Go sekarang terisi (harga daftar yang dilaporkan OpenCode) dan dihitung sebagai langganan, bukan "biaya ditagih". Goal yang memakai batas biaya (`budget_usd`) dengan OpenCode Go jadi ikut dihitung.
- **Penalaran model disimpan antar langkah** (ChatGPT dan OpenCode Go). Dulu dibuang setiap kali agen memakai tool, jadi model harus berpikir lagi dari awal di langkah berikutnya. SubQ di OpenCode Go sekarang memakai Responses API supaya ini bisa. Kalau server menolaknya, Pralite otomatis mengirim seperti dulu.
- Goal dipecah jadi langkah sesedikit mungkin (paling banyak 6, dulu 2–8), tanpa langkah terpisah untuk mendata, mencatat, atau menulis laporan.
- **Optimasi memori & hemat token di grup WhatsApp:** blok aturan statis prompt grup dipisah untuk *prompt caching* lintas-sesi (tetap awet saat `group_memory` diperbarui), daftar anggota di pesan grup dirampingkan untuk grup besar (tetap menyertakan anggota aktif & anggota yang disebut), dan deskripsi gambar grup kini di-deduplikasi memakai hash SHA-256 agar gambar yang diteruskan berulang tidak memanggil model ulang.

### Diperbaiki
- Pencarian riwayat chat (`search_history` / `chat_fts`) kini terisolasi per `chat_id` sehingga riwayat pemilik, grup, dan user non-owner tidak lagi tercampur.
- Aplikasi Android: total biaya, token, grafik harian, dan biaya per model di halaman pemakaian tidak lagi selalu $0.
- Goal yang kehabisan langkah tidak lagi mengulang dari nol sampai tiga kali: menjelang batas, agen disuruh menyimpulkan temuannya, dan percobaan berikutnya melanjutkan yang tersisa. Kalau mentok lagi, goal langsung bertanya ke kamu.
- Agen tidak lagi cepat lupa isi file atau log yang baru dibacanya. Output lama dulu dipangkas setelah 6 hasil tool, seberapa pun kecilnya, sehingga agen berulang kali mengambilnya lagi; sekarang yang terbaru tetap diingat sampai kira-kira 24.000 token (`memory.stubKeepTokens`), dan riwayat baru diringkas di 64.000 token (dulu 40.000).
- Model yang sudah dihentikan provider tidak lagi membuat goal dan chat langsung gagal: Pralite memakai model default provider itu (atau provider berikutnya) dan mengabarimu supaya memilih model baru.
- Menjawab goal yang macet sekarang benar-benar mencoba lagi. Sebelumnya langkah itu langsung ditahan lagi dengan pertanyaan yang sama.
- Goal yang dibatalkan atau dijeda dari proses lain (chat, CLI) berhenti dalam beberapa detik, tidak menunggu agennya selesai.
- **Asisten akhirnya ingat ucapanmu.** "Gak usah pake emoji", "gua alergi kacang", atau "budget maks 150rb per bulan" dulu ditolak karena tidak cocok dengan pola kata tertentu; sekarang disimpan. Setiap yang disimpan ditampilkan di akhir balasan, dan bisa dihapus dengan bilang "lupakan itu".
- Password, PIN, dan API key yang ditulis dalam kalimat biasa (mis. "password wifi kopi1234") tidak lagi bisa masuk ke memori.
- Jawaban yang membahas kegagalan lain (log, kuota, layanan) tidak lagi diganti dengan "Belum ada tool yang dijalankan".
- Pencarian memori, catatan, dan knowledge base tidak lagi kosong hanya karena satu kata tidak ada: hasil yang paling mendekati ditampilkan dengan keterangan kata yang cocok.

## [0.18.1] — 2026-12-24

Pesan WhatsApp grup yang gagal didekripsi sekarang meninggalkan jejak yang bisa dilacak.

### Diperbaiki
- WhatsApp: pesan grup yang gagal didekripsi sekarang dicatat bersama alasannya dan pengirimnya (nomor/ID dan nama tampilan, bukan isi pesan). Sebelumnya hanya tertulis `stub=2`, sehingga tidak ketahuan siapa yang pesannya tidak terbaca (dan karena itu tidak dibalas).

## [0.18.0] — 2026-12-24

Asisten bisa menjalankan **skrip terjadwal (cron)**, dan penolakan sementara dari backend model OpenCode Go tidak lagi menggagalkan run.

### Ditambahkan
- **Cron: skrip terjadwal dari asisten.** Taruh skrip (`.sh`, `.py`, `.ts`, atau program lain) di `~/.pralite/scripts`, lalu atur jadwal dan tujuannya di dashboard (asisten → *cron*) atau lewat `pralite cron`. Yang dicetak skrip dikirim ke chat Telegram, WhatsApp, atau thread Discord tanpa memakai LLM; tanpa output berarti tanpa pesan, dan kalau gagal kamu dikabari sebabnya. Jam mengikuti zona waktu config, jadwal yang terlewat saat mesin mati dijalankan sekali begitu hidup lagi, dan riwayat hasilnya tersimpan. Dashboard hanya bisa memilih skrip yang sudah ada di folder itu, tidak bisa menulis perintah.

### Diperbaiki
- OpenCode Go: penolakan dari backend model (HTTP 400 `model_rejected_request` / `upstream_error`) tidak lagi langsung menggagalkan run. Ini dianggap sementara, jadi dicoba ulang lalu pindah ke provider berikutnya. Sebelumnya satu penolakan seperti itu menggagalkan run yang sudah berjalan sejam (dan ringkasan sesinya), padahal kuota masih ada dan request berikutnya lancar.
- Pesan error OpenCode Go sekarang memuat konteks request (model, jumlah pesan, jumlah alat, ukuran body; bukan isi pesan) dan menampilkan 600 karakter dari respons, supaya kasus serupa bisa dilacak dari log.

## [0.17.0] — 2026-12-23

Aplikasi Android (0.4.0, APK ada di rilis ini) punya **tampilan tablet**, dashboard dapat tema opsional **Code Garden**, dan menu "/" di Telegram terpasang sendiri.

### Ditambahkan
- **Aplikasi Android: tampilan tablet.** Menu pindah ke kiri; di layar lebar (tablet mendatar) daftar dan isi chat, goal, dan file tampil berdampingan, kartu jadi dua kolom, dan form jadi dialog di tengah. Mengikuti lebar jendela, jadi split-screen juga pas; tampilan HP tidak berubah. Tampilannya terpasang otomatis lewat OTA, tapi supaya layar bisa diputar di tablet Android 15 ke bawah perlu pasang APK 0.4.0 sekali (HP tetap tegak).
- Aplikasi Android: teks yang belum dikirim tidak hilang saat pindah percakapan atau goal.
- **Tema & layout Code Garden** (opsional, tampilan default tidak berubah): tiap goal jadi tanaman pot yang tumbuh saat dikerjakan, layu saat butuh kamu, dan mekar saat selesai, di bawah langit pixel siang/malam. Hanya menyala kalau dipilih di galeri; langit, tanaman, dan petak kebunnya juga bisa dipasang terpisah sebagai mod di layout lain. Diadaptasi dari Code Garden karya jparkerweb (Apache-2.0, lihat `dashboard/garden/`).
- Layout bisa membawa mod sendiri (`mods` di berkas layout).
- Telegram: menu "/" bot dipasang otomatis saat asisten start (`/today`, `/todo`, `/new`, `/usage`, `/whatsnew`, `/help`). Menu lama di bot yang sama, termasuk yang khusus chat pribadi atau grup, ditimpa.
- `AGENTS.md`: panduan singkat untuk agen & kontributor, termasuk cara rilis.

### Diperbaiki
- Dashboard: tombol di bar atas halaman goal tidak lagi saling menimpa di layar laptop (lebar ≤ 1536 px, sejak 0.16.0); kalau tidak muat, turun ke baris kedua.
- Aplikasi Android: tombol saringan di Chat, Asisten, dan Goals tidak lagi gepeng menempel ke kotak cari saat daftarnya panjang.
- Contoh tag di catatan rilis tidak lagi dianggap GitHub sebagai mention akun orang lain; ada test yang menjaganya.

## [0.16.0] — 2026-12-23

Bot WhatsApp bisa **menyimak dan merangkum grup**, Pralite punya **aplikasi Android** (0.3.0, APK ada di rilis ini) dan **multi-user**,
login provider serta key pencarian web bisa diatur dari dashboard maupun HP, dan pencarian web tidak lagi mentok saat diminta mengulang.

### Ditambahkan
- **Aplikasi Android** (`mobile/`): beranda, chat, asisten, goals, dan sistem, tersambung ke server lewat scan QR dari dashboard (tombol *mobile*). Update berikutnya diambil otomatis dari server Pralite (OTA), tanpa pasang ulang APK.
- **Multi-user**: pemilik bisa memberi token terpisah untuk anggota/kolaborator dengan akses terbatas (chat pribadi, grup tertentu, goals, sistem).
- **Mode observe grup WhatsApp + rangkuman lewat chat pribadi**: bot bisa diam total di grup (`whatsapp.observeGroups`, atau otomatis untuk grup yang berisi nomor `allowNumbers` — `whatsapp.autoGroups`, default aktif) dan hanya mencatat obrolan. Pemilik minta rangkuman lewat chat pribadi (tool `group_digest`); anggota grup yang tidak terdaftar boleh minta rangkuman grup yang dia ikuti dalam mode terbatas (`whatsapp.groupDigestPerDay`, default 5/hari). Patokan default: sejak peminta terakhir bicara di grup atau rangkuman terakhirnya.
- Catatan obrolan grup (`group_log`, `whatsapp.groupLogDays`, default 30 hari) untuk semua grup yang dilayani; pesan ditarik/diedit ikut diperbarui. Di grup aktif, obrolan sebelum mention ikut sebagai konteks.
- Observe grup lanjutan: tanya-jawab isi grup lewat chat pribadi; voice note/dokumen/gambar tercatat (gambar dideskripsikan model, `whatsapp.groupImagesPerDay`); ringkasan harian tersimpan untuk rentang panjang (`group_day`, `whatsapp.groupSummaryDays`); kiriman otomatis opt-in (**otomatis on**, **pantau …**) saat disebut/ketinggalan/kata kunci dibahas (`whatsapp.groupAutoMin`, `groupQuietMin`, `groupAutoPerDay`, `groupQuietHours`); alert "ada yang nyebut kamu" untuk pemilik; perintah privasi anggota (**data aku**, **jangan catat aku**, **catat aku lagi**, **hapus data aku**); pemilik dikabari saat bot masuk grup baru.
- Dashboard: mode tiap grup WhatsApp (ikut config / aktif / observe / mati) bisa diatur dari kartu WhatsApp di halaman koneksi — berlaku tanpa restart (`~/.pralite/wa-groups.json`, endpoint `POST /api/whatsapp/group`).
- Dashboard: jatah harian WhatsApp (`groupDigestPerDay` chat pribadi anggota, `groupActivePerDay` tanya di grup aktif) bisa diubah dari kartu WhatsApp — berlaku tanpa restart (`~/.pralite/wa-limits.json`, endpoint `POST /api/whatsapp/limits`; kosong = ikut config).
- Dashboard: batas tanya harian bisa **beda per grup aktif** (kolom *tanya/hari* di daftar grup; kosong = ikut jatah umum, 0 = tanpa batas), berlaku tanpa restart. Pertanyaan yang ditolak karena kuota habis tidak lagi ikut dihitung, jadi menaikkan batas langsung berlaku hari itu juga.
- Mention ke bot di grup observe kini dibalas lewat chat pribadi orang yang memanggil (bot tetap diam di grup).
- Rangkuman & jawaban grup lebih luwes: paham slang/candaan/balasan, boleh menyimpulkan wajar (ditandai "kayaknya"), kutipan harus persis; pemakaian LLM tercatat terpisah (`group_ask`, `group_day`, `group_image`).
- Grup aktif lebih rapi: jawaban kosong jadi reaksi 👍 (bukan pesan "👍"), penanya tidak di-tag ulang, satu anggota menyuruh diam tidak membungkam pertanyaan anggota lain, permintaan ambigu ditafsirkan wajar; kuota `whatsapp.groupActivePerDay` (default 150/grup/hari); OTP/PIN/password/token disensor sebelum dicatat & dikirim ke model.
- Jatah tanya/rangkuman anggota lewat chat pribadi naik jadi 20/hari (`groupDigestPerDay`, sebelumnya 5); bot memberi tahu saat sisa ≤ 2.
- Kabar nyala/mati ke grup (`notifyLifecycleGroups`) hanya setelah bot mati ≥ 2 menit; tidak ada lagi "🔴 berhenti sebentar" tiap restart.
- Tag anggota di balasan grup lebih andal: nama sebagian yang unik (`@Nana`) ikut jadi mention sungguhan; model diberi tahu siapa saja yang bisa di-tag (anggota yang belum pernah chat belum diketahui ID-nya).
- Grup yang belum dilayani tetap dicatat diam-diam (`whatsapp.logAllGroups`, default aktif; hemat: tanpa model) → saat grup dinyalakan, riwayatnya sudah ada untuk dianalisis. Mode "mati" di dashboard = tidak dicatat.
- Grup aktif lebih "nyimak": saat di-mention, bot tahu nama grup, jumlah & nama anggota (metadata grup + nama yang pernah terlihat di obrolan, admin ditandai), dan bisa memakai tool `group_digest` untuk tanya/rangkum isi obrolan **grup itu sendiri** (default 24 jam; grup lain tetap tidak bisa diintip).
- Anggota grup dikenali dari metadata grup (nomor & LID), diperbarui saat bot masuk grup / anggota berubah. Kartu WhatsApp di dashboard menampilkan mode tiap grup.
- **Key Brave Search dan Jina Reader bisa diisi dari dashboard** (sistem → pencarian web). Key diuji dulu; yang ditolak tidak disimpan. Langsung dipakai `pralite serve` dan `pralite assistant` tanpa restart.
  - `web_search` memakai Brave, lalu Jina, lalu Bing; kalau satu gagal atau kosong, lanjut ke berikutnya. Tanpa key, tetap Bing seperti sebelumnya.
  - `web_fetch` membaca ulang lewat Jina Reader kalau halamannya kosong atau menolak bot (403/429/503). Hanya kalau key Jina diisi; alamat lokal tidak pernah dikirim.
  - Key ditolak atau kredit habis: tercatat di log dan dikabarkan lewat chat (maks. sekali sehari), pencarian tetap jalan lewat cadangan.
- **Login provider dari dashboard** — tidak perlu lagi membuka terminal server. Tombol **login** di samping pilihan model (juga di beranda, halaman sistem, dan opsi "→ login …" di dropdown model saat provider belum login / ditolak):
  - ChatGPT dan Claude (langganan, lewat CLI Claude Code): buka tautan resminya, lalu tempel alamat/kode hasilnya — jalan juga kalau Pralite di server dan browser di laptop.
  - OpenCode Go dan Claude Console: API key diuji ke provider sebelum disimpan; key yang ditolak tidak menimpa key lama.
  - Login baru langsung berlaku di `pralite serve` **dan** `pralite assistant` tanpa restart (jeda 15 menit karena "login ditolak" ikut gugur).
- **Aplikasi Android 0.3.0 menyusul dashboard**: login provider, key Brave/Jina, dan jatah tanya (umum & per grup) bisa diatur dari layar Sistem, dan ikut berubah kalau diatur dari dashboard. Khusus pemilik; di server versi lama bagiannya disembunyikan. Masuk lewat update otomatis (OTA), tanpa pasang ulang APK.
- Satu tag rilis untuk Pralite dan aplikasi Android: APK ditempel ke rilis `vX.Y.Z`, dan pengecekan versi di aplikasi membacanya dari sana (tag `mobile-v*` tetap dikenali).

### Perlu diperhatikan saat upgrade
- Bot kini mencatat obrolan **semua** grup tempat ia berada (disimpan `groupLogDays` hari), termasuk yang belum dilayani. Set `whatsapp.logAllGroups: false` atau mode "mati" per grup kalau tidak mau.
- Dengan `allowNumbers` terisi, grup yang berisi nomor itu sekarang **otomatis dilayani (mode observe: diam, mencatat)**. Set `whatsapp.autoGroups: false` kalau tidak mau.
- Grup aktif (`allowGroups`) kini juga dicatat untuk rangkuman.

### Diperbaiki
- Update aplikasi Android dari server Pralite yang berjalan di Windows tidak lagi gagal (unduhan selalu ditolak 401).
- Rangkuman untuk orang yang belum pernah ngomong di grup tidak lagi dibuka "Selama kamu ga bales", dan waktu mulainya tidak lebih awal dari awal catatan.
- Rangkuman bot yang diteruskan/ditempel ke grup dan notif nyala/mati bot tidak lagi ikut dirangkum; mention ke bot tercatat sebagai `@Asisten`.
- **Bot tidak lagi mentok saat diminta mencari ulang.** Larangan "pencarian yang sama sudah 2x" dan batas 40 panggilan web dulu dihitung selama sesi chat (bisa seharian), jadi "coba cari lagi" ditolak; sekarang dihitung per pesan user. Prompt juga meminta pencarian benar-benar dijalankan ulang.
- Saat pencarian/halaman web memang kosong atau diblokir, jawaban jujur seperti "pencariannya gagal, coba …" tidak lagi diganti dengan "Tool yang tercatat berhasil: web_search."
- `web_fetch` pada situs yang isinya dimuat lewat JavaScript kini memakai meta description/Open Graph, JSON-LD, dan data Inertia/Next.js di HTML (tanpa browser); kalau tetap kosong, model diarahkan ke halaman/sumber lain.
- `web_search` yang tidak menemukan apa pun mencoba membuka situsnya langsung: domain yang ditulis di kueri, atau `<merek>.id/.co.id/.com` untuk kueri pendek (maks 3 permintaan; hasilnya ditandai belum tentu situs yang dimaksud).
- API key Claude Console yang diganti saat proses berjalan langsung dipakai (sebelumnya baru setelah restart).
- Kabar proaktif (mis. hasil delegasi) untuk chat terminal `cli` tidak lagi dikirim ke API Telegram saat `pralite assistant` jalan dengan Telegram — sebelumnya gagal "chat not found" dan dicoba ulang tiap tick; sekarang dicetak ke log/konsol.

## [0.15.0] — 2026-12-15

Bot WhatsApp grup kini punya **memori sendiri per grup**.

### Perlu diperhatikan saat upgrade
- Prompt grup dibekukan per sesi: kirim `@bot /new` sekali di tiap grup agar tool & memori grup aktif.

### Ditambahkan
- **Memori per grup WhatsApp**: tool `group_memory` (add/replace/remove) di profile `grup` menyimpan fakta tahan lama tentang grup itu sendiri (kv `groupmem:<chat>`, maks 1.500 karakter, kredensial ditolak) dan menyuntikkannya ke prompt grup tersebut saja — tidak terlihat di grup lain maupun chat pribadi pemilik.

## [0.14.1] — 2026-12-15

**Pembaruan keamanan — disarankan untuk semua instalasi.** Pengerasan untuk produksi: keamanan dashboard & tool agen, proses yang pulih sendiri setelah gangguan, rem biaya,
serta backup, pemantauan, dan update yang bisa dibatalkan.

### Perlu diperhatikan saat upgrade
- Restart `pralite serve` **dan** `pralite assistant` (atau `pralite update --restart`), lalu muat ulang dashboard dengan Ctrl+F5 — skrip dashboard pindah ke file terpisah karena CSP baru.
- Login dashboard lewat token sekarang menyimpan **cookie sesi bertanda tangan**; cookie `pralite_token` lama tidak diterima lagi → buka sekali `http://<ip>:18790/?token=<token>` atau login dengan PIN.
- PIN **baru** minimal 6 digit (PIN lama 4–5 digit tetap bisa dipakai login).
- `pralite.config.json` di workspace tidak bisa lagi mengubah `gateway`, `discord`, `telegram`, `whatsapp`, `assistant`, `pricing`, sandbox (`tools.sandbox*`), `tools.web.allowPrivate`/`searxngUrl`/`braveKey`, `provider.opencodeGo.baseUrl`, maupun menyalakan `tools.shell` — atur di `~/.pralite/config.json`. Kunci yang diabaikan / salah ketik / bertipe salah dicetak sebagai peringatan saat start (`pralite doctor` juga menampilkannya). JSON config yang rusak sekarang menghentikan start dengan pesan yang menyebut file-nya (sebelumnya diam-diam diabaikan).
- Delegasi dengan perintah cek (`check_cmd`) selalu minta konfirmasi, walau profile worker-nya tanpa shell.
- Goal yang jalan bersamaan dibatasi 3 (`goal.maxConcurrent`), tambahan budget otomatis maksimal 3 kali (`goal.maxBudgetExtensions`).

### Keamanan
- Dashboard: celah XSS di renderer markdown (URL di dalam tautan bisa menyisipkan atribut) ditutup; Content-Security-Policy tanpa script inline, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`.
- Tool file agen: symlink yang mengarah ke luar workspace (atau rusak) ditolak saat baca & tulis; `.git` tidak bisa ditulis lewat `write_file`. Git yang dijalankan harness di host (dashboard, `git_diff`, notebook) mematikan `core.fsmonitor`, hooks, `ext::`, textconv & external diff — `.git/config` buatan agen tidak bisa menjalankan program di host. Di sandbox bwrap/docker `.git/config` & `.git/hooks` read-only, dan file kredensial lain (`.git-credentials`, `.netrc`, `.npmrc`, `~/.claude`, `~/.docker`, `~/.kube`, gcloud, gnupg) ikut ditutup; env berbau rahasia (`*_TOKEN`, `*_SECRET`, `*_API_KEY`, …) tidak diwariskan ke shell.
- `web_fetch`: semua alamat hasil DNS diperiksa (nama publik yang mengarah ke 127.0.0.1/10.x, DNS rebinding, IPv4-in-IPv6, multicast, `.lan`, titik di akhir nama) — jaringan lokal tetap tertutup.
- Login: batas percobaan gagal global lintas IP (selain per IP), body `/api/login` maks 4 KB, koneksi menganggur ditutup, path workspace tidak lagi tampil di halaman login, arsip unduhan folder tidak menyertakan token/DB/`.git`.

### Diperbaiki
- Internet putus / DNS gagal / koneksi diputus di tengah jawaban dianggap gangguan sementara: provider berikutnya dicoba, lalu goal menunggu dan dicoba lagi otomatis — tidak lagi langsung "gagal". Berlaku juga untuk Claude Code CLI ("Connection error") dan refresh token ChatGPT saat server OpenAI 5xx.
- Setelah restart/mati listrik: worker untuk delegasi yang masih berjalan dihidupkan lagi, pesan dashboard yang sedang diproses diantre ulang (bukan hilang), dan kabar delegasi yang belum sempat terkirim dikirim ulang. Kabar delegasi yang gagal terkirim (Telegram/internet putus) dicoba lagi tiap 10 menit; event yang sudah terpangkas tidak lagi membuat kabar "selesai" hilang.
- `.beads/issues.jsonl` dan `auth.json` aman ditulis beberapa proses sekaligus (kunci file, baca ulang sebelum mengubah, tulis atomik) — sebelumnya serve, asisten, dan worker bisa saling menimpa langkah/kredensial. `auth.json` yang rusak tidak lagi ditimpa kosong; refresh token ChatGPT diserialisasi lintas proses.
- Proses yang lease goal-nya direbut proses lain berhenti mengerjakan goal itu (tidak dikerjakan dobel); run tidak lagi ditandai mati hanya karena heartbeat telat sebentar.
- Shell agen: timeout/abort membunuh seluruh grup proses (termasuk proses latar), kontainer docker ikut dihentikan, output dibatasi 1 MB per stream.
- Goal "menunggu" tanpa follow-up & tanpa jadwal bangun tidak lagi diam selamanya — dieskalasi ke user.
- Reminder tidak terkirim dua kali kalau pencatatan sesudah kirim gagal. Ringkasan sesi & kabar delegasi diberi batas waktu dan tidak lagi menahan reminder.
- Bot Discord menyambung ulang kalau heartbeat tidak dibalas (koneksi zombie setelah Wi-Fi/NAT putus), dengan jeda bertahap; status "dijeda" ikut dilaporkan.
- `unhandledRejection` / `uncaughtException` di `serve`/`assistant` dicatat ke log, tidak mematikan proses.
- Git di dashboard dibatasi waktu dan tidak mengambil kunci index (tidak bertabrakan dengan git agen). Laporan pemakaian di dashboard di-cache 30 detik dan memakai indeks baru.

### Ditambahkan
- **Rem biaya**: budget goal dicek di setiap langkah (run dihentikan di tengah dan bisa dilanjutkan), tambahan budget otomatis dibatasi (`goal.maxBudgetExtensions`), batas token harian (`goal.dailyTokenLimit`), batas goal bersamaan (`goal.maxConcurrent`), batas 40 panggilan web per run dan penolakan panggilan web yang sama persis berulang.
- **Peringatan** ke Telegram & Discord: provider menolak login, semua provider gagal, batas token harian tercapai, proses asisten mati > 5 menit. Peringatan & error ditulis ke journald dengan awalan `[pralite]`.
- `pralite doctor`: cek config, DB, login provider (dicoba sungguhan), sandbox, disk, unit systemd, proses asisten.
- `GET /healthz` tanpa login untuk monitor uptime.
- `pralite backup` (+ `backup list`): satu arsip berisi snapshot DB konsisten, `~/.pralite`, dan data semua workspace terdaftar; 7 terakhir disimpan. `pralite update` membuat backup dulu.
- `pralite update --rollback`: kode kembali ke versi sebelum update terakhir. `--restart` me-restart semua unit sekaligus (unit tempat perintah berjalan paling akhir) lalu mengecek unit-nya hidup lagi.
- Perawatan harian otomatis (`retention.days`, default 30; `pralite maintenance` untuk manual): percakapan agen goal lama dihapus, epic selesai diarsipkan ke `.beads/archive.jsonl`, VACUUM kalau perlu.
- Contoh unit systemd di `contrib/systemd/` (serve, assistant, backup harian).

## [0.14.0] — 2026-12-15

Asisten hadir di WhatsApp — chat pribadi dan grup (dengan reminder, todo, catatan milik grup), bisa melihat dan menyimpan gambar — plus akses per channel dengan batas delegasi, dan `pralite update` untuk memperbarui tanpa git manual.

### Diperbaiki
- Pencarian web (Bing tanpa API) kadang membalas hasil acak yang tidak nyambung — termasuk konten dewasa — untuk sebagian kueri. Sekarang dua pasar diminta sekaligus (dan dua lagi kalau hasilnya masih sedikit), hasil yang tidak menyinggung kata kunci dibuang, dan kalau tidak ada yang relevan agen disuruh ganti kata kunci atau langsung membuka situs resmi. Mengurangi token terbuang di riset.
- Kabar proaktif ke chat dashboard (delegasi selesai, reminder) sebelumnya tidak pernah muncul — sekarang tampil di transkrip sebagai "kabar dari asisten".
- `web_fetch` memberi tanda jelas kalau situs menolak (HTTP 4xx/5xx) supaya agen pindah ke sumber lain; potongan teks per panggilan diperkecil (6rb karakter, lanjut pakai offset).

### Ditambahkan
- **Asisten di WhatsApp** (Baileys, tanpa biaya, tanpa browser): `pralite login whatsapp --phone <nomor-bot>` menautkan nomor lewat kode pairing, lalu `pralite assistant` ikut melayani WhatsApp. Hanya chat pribadi dari `whatsapp.allowNumbers`; tombol jadi pilihan bernomor; sambung ulang otomatis; status & nomor yang ditolak tampil di halaman sistem dashboard. Tidak resmi — pakai nomor sekunder.
- **Akses per channel**: tiap channel bisa memakai profile asisten berbeda, dan tiap profile chat punya batas delegasi (boleh/tidak, workspace mana, worker mana) — diatur di tab baru **asisten → akses** di dashboard, berlaku tanpa restart, ditegakkan di server.
- **Asisten di grup WhatsApp**: grup di `whatsapp.allowGroups`, menjawab hanya kalau di-mention atau pesannya di-reply, membalas dengan kutipan pesan penanya. Profile bawaan baru `grup` (`shared: true`): tanya-jawab + web + reminder/todo/catatan milik grup (terisolasi per `chat_id`: grup tak bisa melihat/mengubah item pemilik atau grup lain; daftar pribadi pemilik tak memuat item grup; reminder grup default tanpa follow-up), prompt tanpa memori/KB/agenda/info server pemilik; kalau profile channel grup rusak, jatuhnya ke `grup`, bukan ke asisten penuh.
- **Gambar di WhatsApp**: foto yang dikirim dilihat model (vision di provider Claude, ChatGPT, dan Claude Code CLI via `--input-format stream-json`), bisa disimpan ke catatan (kolom baru `items.attachments`) dan dikirim ulang lewat tool `image_send`. Di grup, album tanpa tag ikut terlampir saat pengirimnya men-tag bot (±3 menit), reply ke foto + tag juga. Hemat token: hanya gambar dari 3 pesan user terakhir (maks 4) yang dikirim ke model, sisanya jadi penanda teks.
- Pilihan bernomor (mis. tombol reminder) bisa dipakai dengan **me-reply pesan bertombol itu** — di grup ini satu-satunya cara ("Reply pesan ini dengan angka"), langsung dijalankan tanpa model, hanya untuk reminder/todo milik grup itu dan mencatat siapa yang menekan. Di chat pribadi, reply ke pesan bertombol lama juga berlaku.
- **Notif nyala/mati di WhatsApp**: notif lifecycle asisten (nyala, mau berhenti, mati mendadak) juga dikirim ke `whatsapp.allowNumbers`, dan — opt-in `whatsapp.notifyLifecycleGroups: true` — kabar singkat ke grup di `allowGroups`. Notif nyala dikirim setelah WhatsApp benar-benar tersambung.
- Profile bawaan baru `pribadi`: asisten pribadi (reminder, todo, catatan, web, memori) tanpa akses ke proyek/worker — default untuk WhatsApp.
- `pralite update`: perbarui kode Pralite tanpa `git pull` manual. Di branch → fast-forward ke upstream; di tag rilis atau `--tag` → tag rilis terbaru (tidak pernah mundur). `bun install` otomatis kalau dependensi berubah, catatan rilis yang baru ditampilkan, dan `--restart` me-restart unit systemd `pralite*`. `--dry-run` hanya mengecek. Perubahan lokal / branch menyimpang tidak ditimpa.

### Perlu diperhatikan saat upgrade
- Dependensi baru `baileys` — jalankan `bun install` (atau `pralite update`, otomatis).
- Chat WhatsApp default memakai profile `pribadi` (tanpa delegasi). Untuk asisten penuh di WhatsApp, ganti di dashboard → asisten → akses.

## [0.13.0] — 2026-12-11

Asisten jadi serba bisa: bisa mencari di web sendiri, agen worker bisa bertanya ke user di tempat pekerjaannya dimulai, dan reminder yang tidak direspon diingatkan lagi.

### Ditambahkan
- **Akses web untuk asisten & worker**: tool `web_search` (default Bing tanpa API key — DuckDuckGo diblokir ISP Indonesia; opsional Brave Search API atau SearXNG) dan `web_fetch` (buka URL jadi teks, redirect dicek per lompatan, jaringan lokal/privat diblokir). Atur lewat `tools.web` di config (`enabled`, `search`, `braveKey`, `searxngUrl`, `allowPrivate`, `timeoutMs`). (#57)
- **Asisten serba bisa**: pertanyaan umum dijawab langsung, info terkini (cuaca, berita, harga, jadwal) dicari sendiri lewat web lengkap dengan sumbernya — tidak lagi menjawab "gak bisa cek" atau mendelegasikan pencarian singkat ke worker. Cuaca memakai wttr.in. (#57)
- Researcher dan reviewer ikut mendapat `web_search`/`web_fetch`; sebelumnya researcher tidak punya akses jaringan sama sekali sehingga riset web selalu berhenti terblokir. (#57)
- **Agen bisa bertanya ke user** (tool `ask_user`, dengan pilihan jawaban opsional). Pertanyaan muncul di tempat pekerjaan itu dimulai: goal dari halaman goal dashboard → kartu "❓ Agen butuh jawabanmu" (tombol pilihan + kotak jawab); delegasi dari chat dashboard → kartu pertanyaan di chat dashboard; delegasi dari Telegram → pesan + tombol di Telegram; goal/delegasi dari Discord → thread goal / chat Discord. Menjawab dari mana pun membuka lagi langkah yang menunggu dengan jawabannya, lalu goal lanjut otomatis. (#58)
- Goal yang berhenti karena semua langkah tersisa terblokir tanpa pertanyaan otomatis dibuatkan pertanyaan dari catatan langkahnya — termasuk goal lama yang sudah terlanjur macet di "perlu review". (#58)
- **Follow-up reminder yang tidak direspon**: dikirim ulang (🔔 + tombol "✓ Oke, udah" / "+10 mnt") tiap 10 menit, maksimal 3 kali, sampai kamu menekan tombol atau membalas apa pun di chat itu. Bisa diatur per reminder (`nag_every`, `nag_max` — mis. "bangunin jam 10 malam" otomatis lebih rapat) atau global lewat `assistant.nagEveryMin` / `assistant.nagMax` (0 = mati). (#59)

### Diperbaiki
- Filter channel di halaman Chat (semua · Telegram · Discord · terminal · dashboard) kini membungkus ke baris berikutnya: label tidak terpotong ("Telegra") dan tombol aktif tidak menyembul keluar sidebar, termasuk di tema Pokédex. (#56)

### Perlu diperhatikan saat upgrade
- Restart `pralite serve` **dan** `pralite assistant` (semua proses Pralite), lalu muat ulang dashboard dengan Ctrl+F5 (CSS/JS lama tersimpan di browser). Kolom DB baru (`goals.question`, `items.nag_every`, `items.nag_max`, tabel `nags`) dibuat otomatis saat start.
- **Follow-up reminder aktif secara default** (10 menit × 3) untuk semua reminder, termasuk yang sudah ada. Matikan dengan `assistant.nagMax: 0` di config asisten kalau tidak mau.
- Asisten & worker kini membuat permintaan keluar ke internet (Bing, situs yang dibuka). Matikan dengan `tools.web.enabled: false` kalau mesinnya tidak boleh mengakses web.
- Kalau kamu menimpa `tools` di `~/.pralite/profiles/<nama>/profile.json`, tambahkan `web_search`, `web_fetch` (dan `ask_user` untuk profile worker) secara manual — profile dengan daftar tool sendiri tidak otomatis mendapat tool baru.

## [0.12.1] — 2026-12-09

Perbaikan dari uji coba di Orange Pi: chat dashboard, konfirmasi delegasi, asisten yang melihat semua goal, budget yang tidak memotong goal yang masih maju, ID bead yang mudah dibaca, dan tampilan dashboard.

### Diperbaiki
- **Chat baru di dashboard benar-benar membuka sesi baru**: sebelumnya tombol *chat baru* menyambung ke sesi dashboard yang masih terbuka. Pesan dashboard/Discord kini diproses berurutan per chat. (#54)
- **Konfirmasi delegasi muncul di chat asalnya**: kartu bertombol *Jalankan / Batal* tampil langsung di chat dashboard dan sebagai tombol di Discord, tidak lagi dilempar ke Telegram. (#54)
- **Asisten melihat semua goal**: tool `goal_list` mencakup goal di semua workspace (termasuk yang dibuat dari dashboard/Discord), dan `goal_instruct` meneruskan keputusan user ke goal yang sudah ada (mis. target deploy untuk goal yang terblokir) tanpa membuat delegasi baru. (#54)
- **Asisten benar-benar bisa memakai `goal_list`/`goal_instruct`** (tool baru sempat tidak ditawarkan ke model), arahan ke goal tidak lagi menjalankan goal di proses asisten (diambil proses pemilik workspace), dan goal yang dijeda ikut dibangunkan. Chat terminal tetap mendapat kartu konfirmasi; kabar delegasi dari dashboard tidak lagi mencoba melampirkan file ke Telegram. (#54)
- **Budget tidak lagi memotong goal yang masih maju**: saat budget token habis tapi ada langkah yang selesai sejak jatah terakhir, goal otomatis mendapat satu jatah lagi (`goal.defaultBudgetTokens`) dan lanjut sampai beres (`goal.autoExtendBudget`, default aktif). Goal yang berputar di tempat tetap berhenti; klik *lanjutkan* atau beri instruksi = satu jatah lagi (sebelumnya ditolak "naikkan budget dulu"). Batas biaya `budget_usd` tetap batas keras. (#54)
- Ruang kosong besar di bawah halaman dashboard (status bar ikut melar) saat Pixel Office tersembunyi sudah hilang. (#54)
- Dialog *sesi baru* tidak lagi melebar dan perlu digeser ke samping karena deskripsi profile yang panjang. (#54)
- **ID bead mudah dibaca**: bead induk memakai slug judul (`deploy-aplikasi-peluang`, anaknya `deploy-aplikasi-peluang.1`), bukan kode acak `hx-li4`. Bead lama tidak diubah. (#54)
- **Goal tidak lagi menimpa hasil goal lain**: worker diminta membuat proyek baru di foldernya sendiri di dalam workspace (bukan di root) dan menaruh laporan lepas di `hasil/`. (#54)

### Perlu diperhatikan saat upgrade
- Restart `pralite serve` **dan** `pralite assistant`, lalu muat ulang dashboard dengan Ctrl+F5 (CSS lama tersimpan di browser).
- Goal yang kehabisan budget token kini otomatis mendapat jatah tambahan selama masih ada langkah yang selesai. Matikan dengan `goal.autoExtendBudget: false` kalau ingin budget sebagai batas keras; `budget_usd` tetap batas keras.
- Bead baru memakai ID dari judul (`deploy-aplikasi-peluang`) — skrip yang mengandalkan pola `hx-xxx` perlu menyesuaikan. Bead lama tidak berubah.

## [0.12.0] — 2026-12-09

Chat dashboard interaktif, goal yang tahan gangguan provider, thread Discord tersambung ke sesi (slash command), tipografi Telegram, catatan "yang baru", notifikasi lifecycle, dan lima tema/layout baru.

### Ditambahkan
- **Tema, Layout & Mod Pokédex MK-I (`anthonymq/pokemon-herdr`)**: perangkat Kanto Pokédex dengan tema **`pokedex`** (`Kanto MK-I / Pokédex`), layout **`pokedex` (`Pokédex MK-I`)**, mod **`pokedex-deck`** + **`pokedex-bezel`** — sasis merah delima (`#b81933`), lensa pemindai sian berdenyut, kartu partner LCD krem (`#d6ecb6`) per goal & asisten dengan sprite makhluk piksel SVG prosedural yang berevolusi sesuai XP, modal **Trainer Card** (level, lencana, tas Poké Ball, penggantian Lead) & **Kanto Dex** interaktif, serta mini-game tangkap makhluk liar di **Tall Grass** (`Caught / 18`). (#46)
- **Tema, Layout & Mod EVA Command HUD (`Dylan0203/herdr-layout-eva`)**: pusat komando akhir 90-an bergaya NERV/MAGI dengan tema **`eva`** (`NERV Command / EVA`), layout **`eva` (`EVA Command HUD`)**, dan mod **`eva-deck`** + **`eva-hud`** — menghadirkan Command Deck animasi **`中央管制`**, Signal Field oranye/ungu interaktif (*HOLD*/*SCHEMATIC*), telemetri `機体状態 HOST` real-time, triad `DISTRIBUTED CONTROL` berdigit vektor 7-segment (`ACTIVE`/`HOLD`/`STANDBY`), banner hazard `警告` untuk item blocked, tipografi *Shippori Mincho*, peta kontur topografi, dan kontrol `MOTION ON/OFF`. (#46)
- **Tema, Layout & Mod Islands (`CodeyPacker/herdr-mods`)** (MIT): peningkatan layout `Islands` dengan bilah atas transparan & tab berbentuk *pill* beraksen (`Pill terpisah` / `Pill gabung` / `Bilah utuh`), pilihan kartu transparan kaca, kartu footer pintasan & pilihan sidebar membulat, tema baru **Slate Dark (`slate-dark`)** dan **Islands Violet (`aurora-islands`)**, serta mod **Islands Pill Chrome (`islands-pills`)**. (#46)
- **Tema, Layout & Mod Pixel HQ** terinspirasi [`bnhan2710/pixel-hq`](https://github.com/bnhan2710/pixel-hq) (MIT): markas malam engineering Catppuccin (`#1e1e2e`, aksen safir `#89b4fa`, sudut 0px) dengan pet piksel prosedural (`crab`, `bot`, `penguin`, `arch`/Antigravity, `herald`, `sheep`), jendela skyline kota waktu nyata, pohon progres tumbuh, server rack berkedip + boombox, tumpukan kertas konteks (`10%`/lembar), bar HP/SP, dan ticker board di atas ruang kerja (`Ctrl+Shift+I` untuk buka/tutup). (#46)
- **Tema, Layout & Mod Pixel Office** terinspirasi [`DustyPolk/herdr-office`](https://github.com/DustyPolk/herdr-office) (MIT): strip kantor pixel-art interaktif di atas ruang kerja (`Ctrl+Shift+I` untuk buka/tutup, tinggi dapat di-resize 170–520px), lengkap dengan palet **Office Cream**, karakter agen chibi per goal & asisten, intern hewan untuk bead aktif, kucing kantor, whiteboard status real-time, pizza party, jendela waktu & cuaca opsional. (#46)
- **Chat dashboard interaktif**: pesan yang dikirim langsung tampil, disusul indikator "asisten sedang mengetik…" atau "menjalankan <tool>…" selama asisten bekerja. Transkrip diperbarui tiap detik selama menunggu (tool dan langkah asisten muncul satu per satu), sesi baru langsung terlihat begitu asisten mulai, dan proses asisten mengambil pesan dashboard tiap detik (sebelumnya menunggu tick 5 detik di belakang reminder/delegasi). Gagal kirim tampil di bawah kolom pesan tanpa pop-up dan teksnya tidak hilang. (#52)
- **Discord memakai slash command**: `/goal`, `/chat`, `/new`, `/status`, `/pause`, `/resume`, `/instruksi`, `/followup`, `/model`, `/whatsnew`, `/help` didaftarkan otomatis saat bot online (dengan pilihan argumen dan deskripsi), menggantikan perintah berawalan `!`. Penolakan izin hanya terlihat oleh pengirimnya. (#52)
- **Thread Discord tersambung ke sesi**: tiap goal baru mendapat thread berisi progresnya; teks biasa di thread itu jadi instruksi ke goal. `/chat [judul]` membuat thread yang tersambung ke sesi asisten pribadi (satu thread = satu chat, sama seperti Telegram) dan DM ke bot langsung jadi sesi asisten. Sesi Discord muncul di halaman Chat dashboard dan bisa dibalas dari sana. (#52)
- **Yang baru**: tombol **baru** di dashboard menampilkan catatan rilis dari CHANGELOG; setelah update, catatan versi baru muncul otomatis sekali. Juga `pralite whatsnew [versi]`, serta `/whatsnew` di Telegram dan Discord. (#52)
- Baris status goal menampilkan aktivitas agen secara live (menjalankan tool apa, menunggu model, berapa lama). (#52)
- **Notifikasi lifecycle gateway ala Hermes**: `pralite serve` dan `pralite assistant` kini mengirim notif Telegram/Discord saat nyala, mau berhenti (SIGINT/SIGTERM), dan saat terdeteksi mati mendadak pada startup berikutnya — isi informatif (waktu lokal, versi, host/PID, workspace/profile, lama berjalan sesi sebelumnya, durasi mati; berhenti bersih vs mati mendadak dibedakan dari state `lifecycle:*` di kv). Penerima mengikuti setting existing: Telegram ke semua `telegram.allowUsers`, Discord ke `discord.channelId` mengikuti `discord.notify`; Telegram bisa dimatikan dengan `telegram.notifyLifecycle: false` (default aktif bila channel terkonfigurasi). Pengiriman best-effort berbatas 3 detik saat shutdown supaya tidak menahan `systemctl stop`/restart. (#47)

### Diperbaiki
- **Goal tidak lagi macet karena gangguan provider.** Provider kena limit atau error sesaat → goal *menunggu* dan otomatis dicoba lagi (jeda bertingkat 1 menit–2 jam), melanjutkan run yang sama dari titik terakhir tanpa menghabiskan jatah gagal langkah. Provider belum login → goal dijeda dengan pesan jelas. Sebelumnya goal cepat jatuh ke "perlu review" atau dijeda selamanya. (#52)
- Menunggu jawaban model yang lama (effort tinggi) tidak lagi dianggap macet: batasnya `watcher.llmStallMs` (default 15 menit), terpisah dari `stallMs`. Provider/tool yang mengabaikan sinyal abort tidak lagi membuat run menggantung selamanya. (#52)
- Evaluasi goal yang gagal/macet tidak lagi membuat langkah "Lengkapi kekurangan goal" berisi pesan error; reviewer yang lupa memberi keputusan diminta sekali lagi. Planner yang gagal kini menyebut alasannya. (#52)
- Dashboard menjelaskan goal aktif yang tidak sedang dikerjakan proses mana pun, dan goal yang menunggu provider (dengan tombol *coba sekarang*). (#52)
- **Tipografi Telegram** setara dashboard: markdown balasan (tebal, miring, `kode`, blok kode, daftar, judul, kutipan, tautan, tabel) dirender sebagai HTML Telegram; kalau Telegram menolak, pesan dikirim ulang sebagai teks polos. Pesan panjang dipecah di batas baris tanpa merusak blok kode. (#52)
- Dashboard di Windows: DB asisten kini terbaca (sebelumnya chat, pemakaian, dan item asisten kosong karena flag buka SQLite ditolak di Windows). (#52)

### Perlu diperhatikan saat upgrade
- Perintah Discord berawalan `!` tidak berlaku lagi — pakai slash command (`/goal`, `/status`, …). Undang ulang bot dengan scope `bot` **dan** `applications.commands` plus izin *Create Public Threads* dan *Send Messages in Threads*, supaya slash command dan thread muncul. (#52)

## [0.11.0] — 2026-12-09

### Ditambahkan
- **Pralite mengenali sistemnya sendiri**: prompt worker dan asisten kini memuat blok `# SISTEM PRALITE` yang dibuat otomatis. Isinya lokasi kode Pralite yang sedang berjalan beserta versi dan branch/tag-nya, sifat workspace (folder proyek atau folder data Pralite saja, bukan repo kode), lokasi state, aturan restart semua proses setelah update, dan peringatan kalau kode di disk sudah berbeda dari yang dimuat proses. (#48)

### Diperbaiki
- Asisten tidak lagi menebak path di kriteria delegasi. Path hanya ditulis kalau pasti; kalau tidak, target disebut dengan nama. Worker dan reviewer mengikuti maksud kriteria yang jelas meski path di teksnya keliru, jadi goal tidak berhenti di "perlu review" hanya karena path. Sebelumnya, goal "pull tag terbaru Pralite" tertahan karena kriteria menyebut folder workspace sebagai repo. (#48)
- Dokumentasi deploy systemd di README: kode dan workspace dipisah, dan setelah update semua unit `pralite*` direstart. (#48)
- Goal tidak lagi berhenti di "perlu review" hanya karena **temuan sampingan** worker. Temuan sampingan adalah bead yang dibuat dengan `discovered_from` bead lain lalu blocked, mis. butuh restart padahal goal-nya read-only. Kalau sisa bead tinggal temuan seperti ini, kriteria goal tetap dievaluasi dan temuannya masuk laporan sebagai tindak lanjut. Bead yang blocked karena memang menunggu keputusan user tetap menahan goal seperti sebelumnya. (#50)

### Keamanan
- `pralite serve` tidak lagi mencetak URL berisi `?token=` kalau stdout bukan terminal (systemd, docker, redirect ke file). Sebelumnya token akses gateway ikut tersimpan di journalctl. Di terminal interaktif URL bertoken tetap ditampilkan; di log hanya path file token. **Kalau Pralite sudah pernah jalan di systemd, anggap token lama sudah terekspos:** hapus `<workspace>/.pralite/gateway-token` lalu restart supaya token baru dibuat. (#49)

### Perlu diperhatikan saat upgrade
- Restart **semua** proses Pralite (`serve` dan `assistant`), mis. `systemctl restart 'pralite*'`. Worker goal delegasi di-host oleh proses `assistant`, jadi kalau hanya `serve` yang direstart, worker tetap memakai kode lama.
- Kalau `serve` pernah jalan di systemd/docker dengan token gateway, rotasi tokennya: hapus `<workspace>/.pralite/gateway-token`, lalu restart.

## [0.10.0] — 2026-12-09

### Ditambahkan
- **Effort bisa diatur untuk semua provider**: skala `low | medium | high | xhigh | max` untuk Claude API, Claude Code (`--effort`), ChatGPT (`reasoning.effort`), dan OpenCode Go (`reasoning_effort`). Atur per provider di config (`provider.<nama>.effort`), default workspace lewat `pralite effort <level>` atau pilihan effort di header dashboard, dan per profile lewat `pralite effort <level> --profile <nama>` / field `effort` di `profile.json`. Nilai yang salah ketik ditolak saat config dimuat. (#44)

## [0.9.0] — 2026-12-09

### Ditambahkan
- **Knowledge base riwayat kerja**: `pralite kb import|status|search|read|clear` mengimpor catatan kurasi (`Proyek/<Topik>.md`, `Perjalanan.md`, `Pelajaran.md`) ke `~/.pralite/kb/` dengan sensor kredensial. Agen worker dan asisten mendapat katalog topik di prompt serta tool baca-saja `kb_search` dan `kb_read`; topik dicocokkan ke workspace lewat `aliases`. (#42)

## [0.8.2] — 2026-12-09

### Diubah
- Kartu konfirmasi delegasi di Telegram memisahkan judul, workspace dan worker, kriteria, perintah cek, serta peringatan akses shell agar mudah dipindai. (#40)

### Diperbaiki
- Indikator “sedang mengetik” di Telegram diperbarui selama asisten menyiapkan balasan, tanpa mengirim pesan status tambahan. (#40)

## [0.8.1] — 2026-12-08

### Diperbaiki
- **Balasan pertama di chat dashboard langsung muncul** saat sesi baru terbentuk, tanpa perlu memuat ulang halaman. (#38)

## [0.8.0] — 2026-12-08

Workspace Inspector & live code editor CodeMirror 6 di dashboard, pengaturan model dari seluruh halaman, dan pembatalan goal.

### Ditambahkan
- **Workspace Inspector & Live Code Editor** di halaman goal dan chat: file explorer (tree, search nama/isi, CRUD/upload/download, badge Git), editor kode CodeMirror 6 langsung edit dengan autosave, deteksi konflik disk (SHA-256), toolbar & split preview Markdown, diff viewer Unified/Split (`Working Tree` & `vs Branch`), dan browser riwayat `Commits`. Tab `Memori`, `Runs`, dan `Log` tetap tergabung dalam tab bar scrollable, serta panel dapat di-dock, di-resize, dan di-expand penuh. (#36)
- **Ganti model dari semua halaman dashboard**: dropdown model default workspace (`#globalModel`) kini tampil di
  header seluruh halaman (tidak lagi hanya di `#/goal`); kontrol ganti model asisten (`POST /api/assistant/model`,
  otomatis disinkronkan ke proses `pralite assistant` yang sedang berjalan) di halaman **Chat**, **Asisten**, dan
  **Sistem**; serta pengaturan model per profile (`POST /api/profiles/:name/model`) dan input ID model manual di
  halaman **Sistem**. (#33)
- **Batalkan goal** dari dashboard (tombol "batalkan" di header goal, dengan alasan opsional), `POST /api/goals/:id/cancel`,
  dan `pralite goal cancel <id> [alasan]`. Run yang jalan dihentikan, bead tersisa dan epic ditutup, follow-up pending
  dibatalkan. Goal berstatus `cancelled` keluar dari "Butuh perhatian", tidak dibangunkan lagi oleh watcher/follow-up,
  dan tidak bisa dilanjutkan — buat goal baru kalau perlu. (#35)

### Diperbaiki
- Worker tidak lagi berhenti tanpa menutup bead saat menolak `bead_update`/`bead_close` dengan alasan "dilarang" atau
  "tidak tersedia" tanpa menyebut error aslinya: klaim itu kini ikut memicu teguran harness. Larangan tool bead warisan
  run lama juga dibuang dari kriteria goal baru, kriteria yang dibaca worker, dan deskripsi bead. (#35)

## [0.7.0] — 2026-12-08

Asisten bisa mempelajari preferensi eksplisit dari percakapan, serta mencari, membaca, mengubah, dan menghapus catatan.

### Ditambahkan
- **Pembelajaran preferensi dari chat**: preferensi eksplisit dan koreksi bahasa sehari-hari dapat disimpan; koreksi
  menggantikan nilai lama dan permintaan sekali pakai tidak mengubah preferensi. (#32)
- **Pencarian memori sesuai kebutuhan** dengan `memory.promptMode: "search"`. Default tetap `full`. Aturan tetap
  dapat dipin secara terpisah lewat `pralite memory pin`. (#32)
- **Kelola catatan dari chat**: cocokkan kata kunci di judul, isi, atau tag, baca catatan lengkap, edit di tempat,
  dan hapus tanpa mengganggu catatan lain. Asisten meminta klarifikasi kalau target belum jelas. (#32)

### Diperbaiki
- Asisten membedakan pencarian kosong dari kegagalan tool dan mengoreksi klaim kegagalan yang tidak tercatat
  tanpa mengulang penulisan yang sudah berhasil. (#32)

## [0.6.3] — 2026-12-08

Konfirmasi delegasi di Telegram jadi ringkas: cukup kartu dengan tombol, tanpa pesan susulan yang mengulang isinya.

### Diubah
- **Kartu konfirmasi delegasi jadi satu-satunya balasan** di Telegram. Sebelumnya asisten mengirim teks tambahan yang
  mengulang kriteria dan meminta "tolong tekan tombol, belum jalan". Teks itu sering tiba setelah tombol ditekan
  sehingga menyesatkan. Teks model tetap tercatat di riwayat. Chat CLI/dashboard (yang tidak menerima kartu) tetap
  mendapat teksnya. (#30)

## [0.6.2] — 2026-12-08

Kuota langganan Claude Code yang habis dilaporkan dengan jelas dan memicu failover, bukan error fatal.

### Diperbaiki
- **Kuota langganan Claude Code habis kini dikenali sebagai limit**, bukan error fatal. CLI melaporkan limit 5 jam
  sebagai `subtype: success` + `is_error` dengan teks "You've hit your 5-hour limit", yang tidak cocok dengan pola
  lama. Sekarang klasifikasi memakai `api_error_status`/`api_error` dulu, jadi failover dan cooldown provider jalan.
  Pesan error menyertakan teks asli CLI (mis. jam reset), bukan lagi "Claude Code gagal (success, fatal)". (#28)

## [0.6.1] — 2026-12-08

Perbaikan lanjutan 0.6.0: worker tidak lagi disuruh mengabaikan tool bead saat delegasi diulang.

### Diperbaiki
- **Salah diagnosis "tool tidak tersedia" tidak lagi diwariskan.** Progres kerja yang dibaca asisten (sejak 0.6.0)
  ikut membawa kalimat worker lama "bead_close/bead_update tidak tersedia". Akibatnya asisten menulis
  "jangan pakai bead_update/bead_close" di kriteria delegasi ulang, dan goal baru macet di needs_review lagi.
  Sekarang kalimat semacam itu dibuang dari progres delegasi dan catatan bead yang dibaca ulang worker. Asisten juga
  diminta tidak menulis aturan soal tool/tracker internal di kriteria, dan worker diingatkan bahwa tool bead selalu
  tersedia. (#26)

## [0.6.0] — 2026-12-08

Reminder lebih fleksibel (aturan ulang RRULE + alert sebelum jatuh tempo), asisten berhenti menanyakan status yang sudah
beres, dan worker tidak lagi macet saat model salah jalur memanggil tool.

### Ditambahkan
- **Aturan ulang reminder pakai RRULE (RFC 5545)**: `FREQ` (DAILY/WEEKLY/MONTHLY/YEARLY), `INTERVAL`, `BYDAY` termasuk
  urutan (`-1FR` = Jumat terakhir), `BYMONTHDAY` termasuk negatif (`-1` = hari terakhir bulan), `BYMONTH`, `BYSETPOS`,
  `COUNT`, `UNTIL`. Ditulis sendiri tanpa dependency. Waktu yang diberikan otomatis digeser ke kemunculan pertama
  yang cocok dengan aturan, dan aturan yang tidak mungkin terjadi ditolak. (#22)
- **Alert sebelum jatuh tempo** (`alerts`, mis. `-P1D`, `-PT2H`, atau `1d,2h`) menempel di reminder yang sama, jadi tidak
  perlu reminder terpisah. Hitungan hari pakai kalender lokal sehingga jamnya tetap sama. Alert dikirim dengan tombol
  "✓ Udah beres" (jatuh tempo kemunculan itu dilewati) dan "Ingetin 1 jam lagi". Kalau mesin sempat mati, alert yang
  terlewat diringkas jadi satu, dan dilewati kalau jatuh temponya sudah lewat. (#22)
- Tool `reminder_update` untuk asisten (ubah waktu/judul/aturan/alert tanpa membatalkan lalu membuat ulang). (#22)
- Hasil `reminder_add` / `reminder_update` berisi `next` (6 kejadian berikutnya, alert ditandai ⚠️), `repeat_label`,
  dan `warnings` untuk jebakan umum (mis. `BYMONTHDAY=31` yang dilewati di bulan pendek). `dry_run=true` menghitung
  jadwal tanpa menyimpan. (#22)
- Dashboard: label aturan yang mudah dibaca, input alert, dan daftar kejadian berikutnya di tiap reminder. (#22)

### Diperbaiki
- **Asisten tidak lagi menanyakan status reminder berulang-ulang.** Kejadian di luar chat (reminder/alert terkirim,
  tombol Selesai/Tunda/Udah beres, konfirmasi delegasi, kabar delegasi, ubahan item dari dashboard) dicatat lalu
  disisipkan sekali di awal pesan user berikutnya, jadi model tahu statusnya sudah final. (#23)
- Pemadatan riwayat chat asisten memakai prompt sendiri: status item tidak dibekukan di ringkasan, dan tindak lanjut
  basi dari ringkasan lama tidak diwariskan. Sebelumnya ringkasan menyalin "statusnya perlu dicek" terus-menerus. (#23)
- Aturan prompt: jangan menawarkan cek status yang tidak diminta, dan "nanti gua kabari" hanya untuk delegasi. (#23)
- **Worker tidak lagi macet karena mengira tool "tidak tersedia".** Dengan provider `claude-code`, model (terutama Haiku)
  kadang memanggil tool Pralite (`bead_close`, `bead_update`) sebagai tool native CLI, ditolak dengan
  "No such tool available", lalu menyerah. Akibatnya bead ditandai blocked dan goal berhenti di needs_review padahal
  pekerjaannya sudah beres. Sekarang instruksi provider menegaskan tidak ada tool native, provider mengulang sekali
  dengan teguran saat pola ini muncul (usage kedua percobaan dijumlah), dan agent loop menegur model lalu melanjutkan
  run (maks. 2x, event `run.tool_misfire`), alih-alih menganggapnya jawaban akhir. (#24)
- **Kabar delegasi needs_review/failed tidak lagi bilang "laporannya kosong".** Kalau worker berhenti sebelum menulis
  `hasil/<goal>.md`, rangkuman asisten memakai progres kerja (status & catatan tiap bead + jawaban terakhir worker).
  `delegation_status report=true` juga mengembalikan `progress` saat laporan akhir belum ada. (#24)

### Perlu diperhatikan saat upgrade
- Kolom baru di tabel `items` (`alerts`, `alerts_sent`, `fire_at`, `fired`) ditambahkan otomatis. Singkatan lama
  (`daily`, `weekdays`, `weekly:mon,thu`, `monthly:15`) diubah sekali jadi RRULE. Singkatan itu masih diterima sebagai
  input. (#22)
- Kalau `profile.json` asisten menimpa daftar `tools`, tambahkan `reminder_update` secara manual. (#22)

## [0.5.0] — 2026-12-08

Kabar hasil delegasi di Telegram jadi rapi dan informatif: dirangkum asisten dari laporan akhir, laporan lengkap
dilampirkan.

### Diubah
- **Kabar delegasi di Telegram dirangkum asisten**: saat delegasi selesai / gagal / perlu keputusan / budget habis,
  asisten membaca laporan akhir (`hasil/<goal>.md`) dan mengirim rangkuman yang rapi untuk HP (temuan utama, yang perlu
  dicek, langkah lanjut), bukan lagi catatan internal pemeriksa. Laporan lengkap dilampirkan sebagai file. Kalau model
  gagal / kuota habis, tetap dikabari dengan versi mentah. Pemakaian tercatat dengan purpose `delegation_report`. (#20)
- `delegation_status` punya opsi `report=true` supaya asisten bisa menjawab pertanyaan lanjutan dari isi laporan. (#20)

## [0.4.0] — 2026-12-08

Dashboard jadi pusat pantauan: semua chat asisten (Telegram, terminal, dashboard) bisa dibaca, dicari, dan dibalas
dari dashboard; reminder/todo/catatan bisa dikelola; ada beranda ringkasan dan halaman sistem.

### Ditambahkan
- **Navigasi halaman** (`#/beranda`, `#/chat`, `#/asisten`, `#/goal`, `#/pemakaian`, `#/sistem`) menggantikan dialog
  pemakaian/koneksi. Pintasan `b` `c` `a` `o` `u` `s`. (#18)
- **Beranda**: status proses & channel, biaya/token hari ini, chat terbaru, agenda, goal yang butuh perhatian, error 24 jam,
  dan timeline aktivitas gabungan semua proses. (#18)
- **Chat**: daftar sesi per hari dengan pratinjau, transkrip bubble (panggilan tool bisa dibuka, ringkasan otomatis,
  ringkasan sesi), pencarian isi chat (FTS5), filter channel, update live (polling ringan), titik notifikasi pesan baru. (#18)
- **Kirim dari dashboard** lewat tabel `outbox` yang diproses `pralite assistant`: *tanya asisten* (jadi pesan kamu di
  sesi itu, balasan juga dikirim ke Telegram), *kirim sebagai bot* (teks apa adanya ke Telegram), atau ngobrol langsung
  dengan asisten dari dashboard (chat `web`, tidak dikirim ke Telegram). (#18)
- **Asisten**: tambah/ubah/tunda/selesai/batal reminder (termasuk aturan ulang), todo (+ progres), catatan; daftar
  delegasi dengan status goal terkini; memori USER & PROFILE asisten. (#18)
- **Sistem**: koneksi, info proses, sumber data, log event lintas proses (filter error/sumber/teks), config aktif
  (rahasia disamarkan). (#18)
- Bot Telegram menyimpan nama chat (kv `chat:<id>`) supaya dashboard menampilkan nama, bukan ID. (#18)

### Perlu diperhatikan saat upgrade
- Restart **kedua** proses (`pralite serve` dan `pralite assistant`): tabel `outbox` dibuat otomatis, dan pesan dari
  dashboard hanya diproses oleh asisten versi baru. (#18)

## [0.3.0] — 2026-12-08

Pemakaian model kini tercatat per panggilan dan bisa dilihat dari Telegram, CLI, dan dashboard; biaya Claude Code
tidak lagi $0 dan cache-nya benar-benar kena antar-request.

### Ditambahkan
- **Tracking pemakaian per panggilan** (`llm_calls`): waktu, tujuan (utama/kompaksi/ringkasan sesi), model asli, token,
  biaya, latensi; laporan lintas workspace + asisten lewat `pralite usage --days/--source/--runs`, `/usage [hari]` di
  Telegram, dan dialog **pemakaian** di dashboard (grafik harian per model, hemat dari cache, riwayat run + transkrip). (#16)
- **Dialog koneksi** di dashboard: status Telegram/Discord/terminal, heartbeat asisten, sesi chat + transkrip, delegasi. (#16)

### Diperbaiki
- Biaya Claude Code tidak lagi $0: alias `sonnet`/`opus`/`haiku` dipetakan ke tabel harga, model asli dibaca dari CLI;
  biaya langganan dicatat sebagai setara harga API, dipisah dari biaya ditagih. (#16)
- Cache Claude Code kena antar-request (system stabil + daftar tool lewat `--system-prompt-file`). (#16)
- Ringkasan sesi asisten ikut tercatat di pemakaian. (#16)

### Perlu diperhatikan saat upgrade
- Migrasi otomatis saat start: tabel `llm_calls` (diisi sekali dari `runs` lama) dan kolom `chat_sessions.channel`. (#16)

## [0.2.0] — 2026-12-08

Rilis besar pertama setelah MVP: provider Claude, Discord & Telegram, dashboard ADE "Notebook" dengan tab Hasil,
profile + memori 3 lapis + hemat token, login PIN, dan galeri tema.

### Ditambahkan
- **Provider Claude Code** (CLI resmi `claude`, login langganan) sebagai provider utama, dengan **Claude Console**
  (`ant auth login`, SDK resmi) sebagai fallback. (#1, #14)
- **Ganti model**: default global (`pralite model`, dropdown dashboard, `!model` di Discord) dan per goal; daftar model
  diambil paralel dari tiap provider dengan timeout dan error per provider. (#4, #5, #6)
- **Integrasi Discord**: perintah `!goal`, `!status`, `!pause`, `!resume`, `!fu`, `!model`, `!i`, notifikasi goal
  selesai/gagal, follow-up jalan, dan run macet; hanya user di `discord.allowUsers` yang boleh memberi perintah. (#2)
- **Dashboard ADE "Notebook"** bertema terminal: daftar sesi, satu sel per langkah, instruksi ke agen yang sedang jalan,
  sisipkan langkah, panel file + diff. (#3, #4)
- **Tab Hasil**: hasil akhir goal ditulis agen ke `hasil/<goal-id>.md` (bisa dibuka & diunduh), draf laporan terakhir
  selama goal berjalan, checklist langkah beserta hasilnya, daftar file yang dibuat agen; markdown dirender. Rincian
  kerja agen dipindah ke tab Proses. (#7)
- **Profile** bawaan (`coder`, `reviewer`, `researcher`, `ops`, `asisten`) + `profile.json` sendiri: allowlist tool,
  model per keperluan, aturan bertanya balik. Evaluasi goal dikerjakan `reviewer`. (#9)
- **Memori 3 lapis**: `USER.md` global, `MEMORY.md` per profile, `PROJECT.md` per workspace; memori lama dimigrasi
  otomatis. (#9)
- **Hemat token & biaya**: prompt caching, output tool lama dipangkas jadi stub (`recall`), compaction dengan model
  murah, catatan serah-terima antar langkah; biaya per run/goal/hari, cache hit rate, `pralite usage`, `--budget-usd`. (#9)
- **Asisten pribadi via Telegram** (`pralite assistant`, `pralite chat`): reminder, todo, catatan, cari riwayat,
  delegasi ke worker di proyek lain. (#9)
- **Sandbox shell** opsional (`tools.sandbox: "bwrap" | "docker"`). (#9)
- **Login PIN dashboard** (`/login`, `pralite pin set|clear|status`): PIN di-hash scrypt, sesi bertanda tangan HMAC,
  batas percobaan per IP. (#12)
- **Galeri tema, layout & mod** (tombol *galeri* / `g`, `pralite theme ...`): 11 tema, 9 layout, 6 mod bawaan; bisa
  dikustomisasi lewat file di `.pralite/` atau `~/.pralite/`. (#13)
- **Versi** tampil di `pralite version` / `-v`, status bar dashboard, dan User-Agent.

### Diubah
- Gateway default hanya di `127.0.0.1`; bind ke alamat lain otomatis butuh token (atau PIN). (#2)
- Konfigurasi global di `~/.pralite/config.json` (bisa dipindah dengan `PRALITE_HOME`), lalu `pralite.config.json`
  di workspace. Zona waktu user lewat `timezone` (default `Asia/Jakarta`). (#9)
- Panel kanan dashboard (file, memori, runs, log) tersembunyi secara default — buka dengan tombol *panel* atau `\`. (#7)

### Keamanan
- Token gateway + cookie HttpOnly/SameSite=Strict, proteksi CSRF dan DNS rebinding. (#2)
- Kredensial provider/bot tidak lagi diwariskan ke shell agen; `reviewer` tidak punya akses shell. (#9)
- Header `Authorization` dikirim saat mengambil daftar model OpenCode Go / router OpenAI-compatible. (#12)

### Perlu diperhatikan saat upgrade dari 0.1.0
- Jalankan `git pull` lalu `bun install` (ada dependensi baru `@anthropic-ai/sdk`), kemudian restart `pralite serve`.
- Dashboard yang diakses dari jaringan (bukan `127.0.0.1`) sekarang **wajib** token atau PIN. Pakai URL `?token=...`
  yang dicetak saat `serve`, atau pasang PIN (`pralite pin set`, sebaiknya ≥ 8 digit).
- Memori lama `.pralite/memory/MEMORY.md` + `USER.md` dipindah otomatis ke susunan 3 lapis saat pertama jalan.
- Database mendapat kolom/tabel baru secara otomatis; tidak perlu migrasi manual.

## [0.1.0] — 2026-12-07

MVP pertama.

### Ditambahkan
- Goal dengan rencana → kerja per langkah (bead) → evaluasi kriteria, budget token, perintah cek.
- Watcher: run macet di-abort & dilanjutkan, run dari proses mati dilanjutkan, lease goal.
- Follow-up terjadwal oleh agen maupun user.
- `.beads` (format `bd`) + kanban, memori agen, dashboard web dengan SSE.
- Provider ChatGPT (OAuth) dan OpenCode Go dengan failover.

[Belum dirilis]: https://github.com/Nayerim-AI/pralite/compare/v0.17.0...HEAD
[0.17.0]: https://github.com/Nayerim-AI/pralite/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/Nayerim-AI/pralite/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/Nayerim-AI/pralite/compare/v0.14.1...v0.15.0
[0.14.1]: https://github.com/Nayerim-AI/pralite/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/Nayerim-AI/pralite/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/Nayerim-AI/pralite/compare/v0.12.1...v0.13.0
[0.12.1]: https://github.com/Nayerim-AI/pralite/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/Nayerim-AI/pralite/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/Nayerim-AI/pralite/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/Nayerim-AI/pralite/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/Nayerim-AI/pralite/compare/v0.8.2...v0.9.0
[0.8.2]: https://github.com/Nayerim-AI/pralite/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/Nayerim-AI/pralite/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/Nayerim-AI/pralite/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/Nayerim-AI/pralite/compare/v0.6.3...v0.7.0
[0.6.3]: https://github.com/Nayerim-AI/pralite/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/Nayerim-AI/pralite/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/Nayerim-AI/pralite/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/Nayerim-AI/pralite/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Nayerim-AI/pralite/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Nayerim-AI/pralite/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Nayerim-AI/pralite/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Nayerim-AI/pralite/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Nayerim-AI/pralite/releases/tag/v0.1.0
