# Pralite Mobile (Android) — Rencana Arsitektur & Roadmap

Dokumen ini menjadi panduan desain, arsitektur koneksi, peta fitur, dan tahapan pengembangan aplikasi Android **Pralite Mobile** (`mobile/`).

## 1. Tujuan & Prinsip Desain

- **Satu repo, folder terpisah:** Aplikasi mobile berada di `mobile/` dengan `package.json`, `tsconfig.json`, dan dependensi sendiri agar tidak mengganggu runtime Bun maupun pengujian backend (`bun test`, `bun run typecheck`).
- **Fully integrated:** Seluruh kemampuan utama Pralite (Beranda, Chat Asisten, Agenda Asisten, Goals & Beads, Pemakaian & Biaya, Sistem & Channel, serta inspeksi file/diff ringan) dapat diakses dari HP.
- **Mobile-first, bukan desktop dikecilkan:** Layout dirancang untuk penggunaan satu tangan (Bottom Tabs, daftar vertikal sebagai pengganti Kanban 4 kolom horizontal, collapsible tool-call di chat, kartu aksi cepat untuk hal yang butuh perhatian).
- **Multi-server / Multi-workspace:** Karena satu proses `pralite serve` melayani satu workspace, aplikasi mendukung banyak profil server dan perpindahan cepat antar profil.

---

## 2. Arsitektur Koneksi (Cloudflare Tunnel + Auth)

### 2.1 Topologi Jaringan

```text
[Pralite Mobile (Android)]
        │  HTTPS (TLS otomatis dari Cloudflare Edge)
        │  Headers:
        │    Authorization: Bearer <pralite-gateway-token>
        │    CF-Access-Client-Id: <opsional>
        │    CF-Access-Client-Secret: <opsional>
        ▼
[Cloudflare Tunnel / Zero Trust]
        │  Outbound encrypted tunnel (nol port terbuka di VPS/PC)
        ▼
[cloudflared] ──► [pralite serve @ 127.0.0.1:18790]
                        │
                        ├── REST API (/api/*)
                        ├── SSE Stream (/api/events)
                        └── SQLite WAL ◄──► [pralite assistant]
```

### 2.2 Autentikasi & Pairing

- **Kredensial utama:** `Authorization: Bearer <token>` (sudah didukung di `src/gateway.ts` dan lolos pemeriksaan CSRF karena native HTTP client tidak mengirim header `Origin`).
- **Cloudflare Access (opsional):** Service Token dikirim lewat header `CF-Access-Client-Id` dan `CF-Access-Client-Secret` (tidak bentrok dengan header `Authorization`).
- **Penyimpanan aman:** Seluruh profil server dan token disimpan di `expo-secure-store` (Android Keystore).
- **Alur Connect / Pairing:**
  1. **Scan QR (Utama):** Format payload URI `pralite://connect?url=...&token=...&cfId=...&cfSecret=...&name=...` atau JSON `{ url, token, cfClientId?, cfClientSecret?, name? }`.
  2. **Manual Input (Fallback):** Input URL tunnel → ping `GET /healthz` untuk verifikasi koneksi, versi Pralite, dan status proses `pralite assistant` → input Gateway Token (+ opsional CF Access Service Token) → verifikasi `GET /api/overview` → simpan profil.

### 2.3 Real-time & Resiliensi Jaringan

- **Workspace & Goals (SSE):** Terhubung ke `GET /api/events` menggunakan `react-native-sse` (mendukung custom headers).
  - Server mengirim `: ping` setiap 15 detik (aman dari idle timeout Cloudflare ~100 detik) dan me-replay 80 event terakhir saat reconnect.
  - Client menerapkan **exponential backoff reconnect** saat jaringan berpindah (Wi-Fi ↔ seluler) atau edge putus, diikuti sinkronisasi ulang `GET /api/state`.
  - Koneksi SSE otomatis di-pause saat app masuk background (`AppState`) dan disambung ulang saat kembali aktif agar hemat baterai.
- **Chat Asisten (Pulse Polling):** Mengikuti pola dashboard web — polling ringan ke `GET /api/chat/pulse` (1–1,5 detik saat menunggu balasan di `outbox`, 5–10 detik saat idle) dan kirim pesan lewat `POST /api/chat/send`.
- **Notifikasi Background (Fase Lanjutan):** Tahap awal mengandalkan notifikasi Telegram/WhatsApp bawaan Pralite. Jika dibutuhkan push native di kemudian hari, dapat ditambahkan integrasi `ntfy` / FCM di `src/alerts.ts` dan `src/assistant/`.

### 2.4 Multi-User & Hak Akses Berbasis Scope (RBAC Ringan)

Satu instance server Pralite dan **satu APK Android yang sama** mendukung baik **Owner** maupun **User non-owner** (ruang asisten pribadi masing-masing + akses grup bersama tertentu) dengan isolasi penuh yang ditegakkan di backend (`src/gateway.ts`, bukan hanya disembunyikan di UI).

#### Model Akun & Token (`~/.pralite/users.json` + hash token di `auth.json`)

```json
{
  "id": "budi",
  "name": "Budi",
  "role": "member",
  "profile": "pribadi",
  "scopes": {
    "personalSpace": true,
    "groups": ["wa:1203456@g.us"],
    "goals": false,
    "workspaces": [],
    "usage": false,
    "system": false
  }
}
```

- **`owner` (master token / token role `owner`):** Akses penuh ke semua endpoint, semua 5 tab (*Beranda, Chat, Asisten, Goals, Sistem*), memori global `~/.pralite/USER.md`, dan shell/goals.
- **`member` (user non-owner):**
  - **Ruang pribadi sendiri (`personalSpace: true`):**
    - Chat pribadi memakai `chat_id = "usr:<userId>"` (terisolasi dari chat owner & user lain).
    - Item pribadi (reminder, todo, catatan) tersimpan dengan `chat_id = "usr:<userId>"` (memperluas `ItemScope` di `src/assistant/items.ts`).
    - Memori preferensi terpisah di `~/.pralite/users/<userId>/USER.md` (memperluas `AgentMemory` di `src/memory.ts`, tanpa pernah membaca `~/.pralite/USER.md` milik owner atau KB owner).
    - Memakai profile chat terbatas (default `pribadi`, tanpa tool delegasi/shell).
  - **Ruang grup bersama (`groups: ["wa:..."]`):**
    - Hanya dapat melihat sesi chat/rangkuman grup yang ada di `scopes.groups`, serta reminder/todo/catatan milik grup tersebut (`ItemScope = { chat: groupId }`), memakai profile `grup` dan `group_memory` grup itu.
  - **Blokir keras di server (`403 Forbidden`):** Endpoint `/api/goals*`, `/api/beads*`, `/api/runs*`, `/api/fs/*`, `/api/git/*`, `/api/usage/*`, `/api/system/*`, `/api/channels`, `/api/look*`, serta chat/item di luar scope user ditolak langsung di `src/gateway.ts`.
  - **SSE (`/api/events`):** User tanpa izin `goals`/`system` tidak membuka stream event workspace (atau hanya menerima event dalam scope miliknya).
- **`collaborator` (opsional):** Dapat diberi izin `goals: true` untuk workspace tertentu tanpa akses ke chat pribadi / item pribadi owner.

#### Endpoint Identitas (`GET /api/me`) & Adaptasi UI Android

Saat app Android selesai konek (scan QR pairing khusus user dari `pralite user add` / dashboard web), app memanggil `GET /api/me`:

```json
{
  "id": "budi",
  "name": "Budi",
  "role": "member",
  "profile": "pribadi",
  "scopes": {
    "personalSpace": true,
    "groups": [{ "id": "wa:1203456@g.us", "name": "Tim Produk" }],
    "goals": false,
    "usage": false,
    "system": false
  }
}
```

UI Android otomatis menyesuaikan tab berdasarkan respons `/api/me`:
- **`owner`:** 5 tab penuh (*Beranda, Chat, Asisten, Goals, Sistem*).
- **`member` (pribadi + grup X):** Hanya menampilkan tab yang relevan:
  - **Chat** (ruang pribadi user + grup yang diizinkan, lengkap dengan switcher ruang)
  - **Agenda** (Reminder, Todo, Catatan — bisa switch antara *Pribadi* vs *Grup X*)
  - **Akun** (info profil, daftar grup yang diikuti, ganti/hapus server, keluar)
- Jika owner mencabut akses (`pralite user revoke <id>`), request berikutnya menerima `401` dan sesi di HP user otomatis keluar.

---

## 3. Stack Teknis (`mobile/`)

| Lapisan | Pilihan | Alasan |
|---|---|---|
| Framework | **React Native + Expo (TypeScript)** | Satu bahasa dengan backend Pralite; cepat untuk fitur *fully integrated*; siap di-build jadi APK mandiri lewat Expo Prebuild / EAS. |
| Routing | **Expo Router** | File-based routing rapi untuk 5 Bottom Tabs + detail screens + modal. |
| Server State & Cache | **@tanstack/react-query** | Caching otomatis, pull-to-refresh, invalidasi dari event SSE, optimistic update. |
| Client State | **Zustand** | Ringan untuk state profil server aktif, status SSE (`connected`/`reconnecting`/`offline`), dan preferensi UI. |
| Secure Storage | **expo-secure-store** | Penyimpanan token & CF Service Token berbasis Android Keystore. |
| SSE Client | **react-native-sse** | Mendukung `Authorization` & `CF-Access-*` custom headers. |
| List Performa | **@shopify/flash-list** | Scroll chat, log, dan beads panjang tetap mulus 60fps. |
| QR Scanner | **expo-camera** | Pairing sekali scan. |
| Styling | **StyleSheet terstruktur + Design Tokens** | Warna & tema konsisten dengan identitas gelap Pralite (`#0e0f0f`, aksen `#7ee2a8`), ringan tanpa overhead runtime berat. |

---

## 4. Peta Navigasi & Fitur Dashboard Android

```text
mobile/app/
├── _layout.tsx                  # Root providers (QueryClient, ServerProvider, Theme, SSE Bridge)
├── connect.tsx                  # Onboarding / Tambah Server (Scan QR + Manual + Test /healthz)
├── (tabs)/
│   ├── _layout.tsx              # 5 Bottom Tabs + Server Switcher header + Live SSE indicator
│   ├── index.tsx                # 1. Beranda (/api/overview)
│   ├── chat.tsx                 # 2. Chat Asisten (/api/chat/sessions, search)
│   ├── asisten.tsx              # 3. Asisten (Reminder, Todo, Catatan, Delegasi, Memori, Akses)
│   ├── goals.tsx                # 4. Goals & Worker (/api/state, /api/goals)
│   └── sistem.tsx               # 5. Sistem & Pemakaian (/api/usage, /api/channels, /api/models, /api/system)
├── chat/[sessionId].tsx         # Detail percakapan native + tool calls collapsible + outbox status
├── goal/[goalId].tsx            # Detail goal (Hasil / Proses Beads / Runs & Log + Instruksi bar)
├── usage/index.tsx              # Laporan biaya & token detail + grafik harian + riwayat run
└── workspace/index.tsx          # Workspace browser ringan + git changes/diff viewer (read-only)
```

### Pemetaan Endpoint Backend ↔ Layar Mobile

| Modul | Endpoint Pralite (`src/gateway.ts`) | Aksi Utama di Android |
|---|---|---|
| Koneksi & Health | `GET /healthz` | Cek konektivitas tunnel, versi, uptime, status asisten |
| Beranda | `GET /api/overview` | Kartu "Butuh Tindakan", KPI, reminder terdekat, timeline |
| Chat | `GET /api/chat/sessions`, `/api/chat/sessions/:id`, `/api/chat/pulse`, `/api/chat/search`, `POST /api/chat/send` | Baca transkrip semua channel, cari chat, kirim pesan/chat baru, konfirmasi delegasi (`dlg:ok`/`dlg:no`) |
| Asisten | `GET/POST /api/assistant/items`, `GET /api/assistant/delegations`, `GET/POST /api/memory`, `GET/POST /api/assistant/routing*` | CRUD Reminder/Todo/Catatan, snooze `+10m`/`+1j`, tandai selesai, kelola memori & routing channel |
| Goals & Beads | `GET /api/state`, `GET /api/events`, `POST /api/goals`, `POST /api/goals/:id/(pause\|resume\|cancel\|budget\|model\|profile\|instruct\|steps)`, `GET /api/goals/:id/hasil`, `GET /api/beads/:id/steps`, `PATCH /api/beads/:id`, `GET /api/runs/:id/messages`, `POST /api/runs/:id/stop` | Buat goal, pantau progress live, baca hasil & file berubah, kirim instruksi, pause/resume/stop |
| Pemakaian | `GET /api/usage/report`, `GET /api/usage/runs`, `GET /api/usage/runs/:src/:id` | Grafik biaya & token harian, breakdown per model, cache savings, transkrip run |
| Sistem & Channel | `GET /api/channels`, `POST /api/whatsapp/group`, `POST /api/whatsapp/limits`, `GET /api/models`, `POST /api/model`, `POST /api/effort`, `POST /api/assistant/model`, `GET /api/system/info`, `GET /api/system/events` | Pantau Telegram/WA/Discord, atur mode grup WA (*aktif/observe/mati*) & limit, ganti model/effort, log event |
| Workspace (Ringan) | `GET /api/fs/info`, `/api/fs/list`, `/api/fs/read`, `/api/git/changes`, `/api/git/diff`, `/api/git/commits` | Review cepat file & git diff hasil kerja agen dari HP |

---

## 5. Rencana Peningkatan Backend (Untuk Mobile & Multi-User)

Perubahan di `src/` yang menjaga 100% kompatibilitas mundur dengan setup single-owner saat ini:
1. **Multi-User Scoped Tokens & `GET /api/me` (`src/gateway.ts`, `src/users.ts`):**
   - Manajemen user (`pralite user add/list/revoke`) dengan token unik ber-hash, role (`owner | member | collaborator`), dan `scopes` (`personalSpace`, `groups`, `goals`, `usage`, `system`).
   - Penegakan scope di setiap endpoint API (`/api/chat/*`, `/api/assistant/items`, `/api/memory`, blokir `403` untuk endpoint di luar izin).
2. **Isolasi Memori & Ruang Pribadi per User (`src/memory.ts`, `src/assistant/items.ts`, `src/monitor.ts`):**
   - `chat_id = "usr:<userId>"` untuk chat pribadi & item pribadi user non-owner.
   - `~/.pralite/users/<userId>/USER.md` sebagai memori preferensi terpisah per user (owner tetap memakai `~/.pralite/USER.md`).
3. **CLI Pairing QR (`pralite pair` / `pralite user qr <id>`):** Mencetak QR code + URI `pralite://connect?...` per user (berisi URL tunnel + scoped token + opsional CF Access) untuk pairing instan dari HP.
4. **Header `CF-Connecting-IP` (`src/gateway.ts`):** Opsional via config `gateway.trustProxy`, agar rate-limiter login membaca IP asli di balik Cloudflare Tunnel (bukan `127.0.0.1`).

---

## 6. Tahapan Implementasi (Milestones)

- **Fase 0 — Fondasi & Scaffold (Selesai di tahap ini):**
  - Struktur folder `mobile/` (Expo Router + TypeScript strict).
  - Design system tokens (dark palette Pralite) + komponen dasar (`Card`, `Badge`, `Screen`, `EmptyState`, `StatusDot`).
  - API Client terketik penuh (`mobile/src/api/types.ts`, `mobile/src/api/client.ts`) dengan dukungan Bearer Token + Cloudflare Access headers.
  - SSE Manager (`mobile/src/api/sse.ts`) dengan auto-reconnect + AppState lifecycle.
  - Multi-server SecureStore manager (`mobile/src/store/servers.ts`) + parser payload QR Pairing.
  - Layar **Connect / Pairing** (Manual + Test `/healthz` + siap QR Scanner) dan shell **5 Bottom Tabs** yang sudah terhubung ke API nyata (`/api/overview`, `/api/chat/sessions`, `/api/assistant/items`, `/api/state`, `/api/channels`, `/api/usage/report`).
- **Fase 1 — Chat Asisten & Agenda Lengkap:**
  - Layar detail chat `chat/[sessionId]` dengan Markdown, collapsible tool calls, polling `/api/chat/pulse`, outbox indicator, dan tombol aksi delegasi.
  - Form tambah/ubah Reminder (date/time picker, RRULE preset, alert preset), Todo, Catatan, serta tab Delegasi, Memori, dan Akses.
- **Fase 2 — Kontrol Goals Penuh & Live Monitoring:**
  - Layar detail `goal/[goalId]` (Hasil, Proses Beads, Runs & Log live SSE), modal `+ Goal Baru`, kirim instruksi ke agen, pause/resume/cancel/budget, dan preview file/diff berubah.
- **Fase 3 — Sistem, Pemakaian, QR Scanner & Build APK:**
  - Grafik biaya & pemakaian detail, kontrol mode grup WhatsApp & jatah harian, switcher model/effort, Workspace/Git diff browser, QR Scanner native (`expo-camera`), dan build APK release (`eas build` / Gradle local).
