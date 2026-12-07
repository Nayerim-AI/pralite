# Pralite — Catatan Referensi & Rancangan

Status: MVP terimplementasi (lihat README.md). Dokumen ini = catatan desain.
Tanggal: 2026-12-07

## 1. Referensi

| Sumber | Yang diambil |
|---|---|
| Hermes Agent (Nous Research) | Agent loop eksplisit (plan → act → observe), hook sebelum/sesudah tool, kompresi konteks yang menyimpan lineage, skills + memori persisten |
| OpenClaw | Gateway tunggal yang long-running, sesi diserialisasi per session key, SQLite per agen, Control UI dari gateway, **heartbeat / event-driven wake** (HEARTBEAT.md, cron) |
| Claw Dash | Pola dashboard: Gateway WS → client → EventCollector → UI |
| nanobot / PicoClaw | Bukti bahwa versi minimal cukup beberapa ribu baris |
| Beads (`bd`, Steve Yegge) | Issue tracker untuk agen: `.beads/`, `bd ready` (kerja tanpa blocker), dependency `blocks / related / parent-child / discovered-from` |
| beads-ui, beads-kanban, beady | Contoh UI kanban di atas data beads |

Catatan beads: versi klasik = SQLite cache + `.beads/issues.jsonl` (source of truth, di-commit ke git).
Versi bd v1.x pindah ke Dolt; JSONL hanya ekspor. Port Rust `br` tetap memakai format klasik.
Nama field JSONL belum diverifikasi — cek README/spec repo sebelum implementasi.

## 2. Stack (diputuskan 2026-12-07)

- Bahasa: **TypeScript** (satu bahasa untuk backend + dashboard).
- Runtime: **Bun** — TS jalan langsung, `bun:sqlite` bawaan, `Bun.serve` untuk HTTP/SSE,
  `bun build --compile` → satu executable. Fallback: Node 22+ (`node:sqlite`) jika ada masalah di Windows.
- Storage: SQLite (`bun:sqlite`) + `.beads/issues.jsonl`.
- Validasi: `zod` untuk skema tool & config.
- Provider default: **ChatGPT plan** (Sign in with ChatGPT, OAuth PKCE + dynamic client registration, `api.openai.com/v1/responses`) → failover ke **OpenCode Go** → **Claude** (OAuth Claude Console via `ant auth login`, SDK `@anthropic-ai/sdk`, `claude-opus-5-5`) (`opencode.ai/inference/go/openai/v1`, chat completions, header `x-opencode-session`).
- MCP: belum (rencana).
- Dashboard: HTML + JS polos (tanpa build), disajikan gateway; real-time via SSE.
- Satu paket: `src/` (core, beads, watcher, scheduler, gateway, providers) + `dashboard/`. Tanpa dependency runtime.

## 3. Komponen

```
harness/
├─ core/        agent loop, tool registry, hooks
├─ store/       SQLite: sessions, messages, tool_calls, events, runs, followups, goals
├─ beads/       modul .beads bawaan (format klasik, kompatibel bd/br)
├─ watcher/     checkpoint, deteksi stall/crash, resume, file watch
├─ scheduler/   follow-up & heartbeat
├─ gateway/     HTTP API + SSE event stream
└─ dashboard/   monitoring + kanban + goals
```

## 4. Fitur

### 4.1 Watcher (sadar progres & bisa melanjutkan)
- Tiap run menulis **checkpoint** setelah setiap langkah (kolom `runs.checkpoint` di SQLite)
  (goal, bead aktif, langkah terakhir, ringkasan konteks, tool call yang belum selesai).
- Run mengirim **heartbeat** ke store tiap N detik.
- Watcher memeriksa:
  - run `running` tanpa heartbeat > timeout → tandai `stalled` → resume dari checkpoint;
  - proses mati / restart gateway → run yang belum selesai di-resume otomatis;
  - perubahan `.beads/issues.jsonl` atau file workspace → event wake.
- Saat resume, agen menerima "progress brief": checkpoint + event terakhir + bead `in_progress`,
  sehingga tidak mengulang pekerjaan yang sudah selesai.
- Tool call yang tidak idempoten ditandai; jika terputus di tengah, agen diminta memverifikasi dulu sebelum mengulang.

### 4.2 Follow-up
- Tool agen: `followup_schedule(when, note, bead_id?)`, `followup_list`, `followup_cancel`.
- Disimpan di tabel `followups`; scheduler membangunkan agen saat jatuh tempo
  (mirip heartbeat/cron OpenClaw), membawa catatan + konteks bead terkait.
- Jenis: waktu tetap ("cek lagi 15 menit"), kondisi ("saat file X berubah"), dan heartbeat periodik
  yang membaca `HEARTBEAT.md`. Jika tidak ada yang perlu dikerjakan, agen membalas `HEARTBEAT_OK` dan tidak menambah riwayat.
- User juga bisa membuat follow-up dari dashboard.

### 4.3 Goals
- Goal = tujuan jangka panjang + **kriteria selesai** + budget (token/biaya/waktu/iterasi).
- Setiap goal dipetakan ke **epic bead**; subtugas = child bead (`parent-child`).
- Loop goal: ambil `bd ready` di bawah epic → kerjakan → tutup bead → evaluasi kriteria.
- Evaluasi selesai: perintah cek (mis. tes lulus) dan/atau LLM judge.
- Berhenti jika kriteria terpenuhi, budget habis, atau butuh persetujuan user.
- Progres goal = jumlah child bead closed / total.

### 4.4 Beads bawaan + Kanban
- Implementasi native format klasik (SQLite + `issues.jsonl`) supaya tidak bergantung pada binary `bd`,
  tetapi tetap bisa dibaca `bd`/`br` dan viewer komunitas.
- Tool agen: `bead_create`, `bead_ready`, `bead_update`, `bead_close`, `bead_dep_add`, `bead_show`.
- Bead yang ditemukan saat bekerja → `discovered-from` bead induk.
- Kanban di dashboard: kolom `open / in_progress / blocked / closed`, drag-and-drop,
  filter per goal (epic), badge agen yang sedang mengerjakan.

## 5. Dashboard

- Run aktif + status (running / stalled / waiting / done), timeline tool call, token & biaya, error.
- Kanban beads.
- Goals dengan progress bar & budget terpakai.
- Antrian follow-up (jatuh tempo berikutnya).
- Kontrol: stop, resume, approve tool, tambah follow-up.

## 6. Keterkaitan

```
Goal ──► Epic bead ──► child beads ──► Run (agent loop)
                                         │  checkpoint + heartbeat
                                         ▼
                              Watcher ── stall/crash ──► resume
                              Scheduler ── follow-up jatuh tempo ──► wake
                                         │
                                         ▼
                             events (SQLite) ──SSE──► Dashboard
```

## 7. Pertanyaan terbuka
1. Dashboard memantau agen itu sendiri, atau agen yang memantau server/sistem?
2. ~~Bahasa~~ → TypeScript (Bun)
3. ~~Provider~~ → ChatGPT plan + OpenCode Go (failover)
4. Kanal: web + CLI dulu, atau Telegram/WhatsApp juga?
5. ~~Beads~~ → JSONL native, format = ekspor `bd` (bisa `bd import`)
6. Memori agen → berbatas ala Hermes (MEMORY.md/USER.md) + alokasi context window
