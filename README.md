# Pralite

Agent harness ringan (TypeScript + Bun) terinspirasi Hermes Agent & OpenClaw:
goals, watcher, follow-up, `.beads` bawaan + kanban, memori agen berbatas, dan dashboard monitoring.

## Mulai

```bash
bun install
bun run demo                      # demo tanpa API key → http://127.0.0.1:18799

# provider (urutan default: chatgpt → opencode-go → claude, failover otomatis)
bun src/cli.ts login chatgpt      # Sign in with ChatGPT (pakai ChatGPT plan)
bun src/cli.ts login opencode-go  # API key OpenCode Go (atau --from-opencode / env OPENCODE_API_KEY)
bun src/cli.ts login claude       # OAuth Claude Console via `ant auth login` (atau --key / env ANTHROPIC_API_KEY)
bun src/cli.ts providers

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
| **Memori agen** | `MEMORY.md` (catatan agen) & `USER.md` (profil user) di `.pralite/memory`, berbatas karakter; agen harus merangkum kalau penuh. Context window dialokasikan: system 10% · memori 5% · brief 15% · history 70%; history diringkas otomatis dengan lineage. |
| **Dashboard** | KPI, goals (progres & budget), aktivitas live (SSE), kanban, runs + transkrip, follow-up, memori & alokasi context. |

**Catatan Claude:** login memakai OAuth Claude Console (CLI resmi `ant`), ditagih ke organisasi Console per token — bukan ke langganan claude.ai Pro/Max. Default model `claude-opus-5-5`, effort `high`, thinking adaptif, server-side fallback saat ditolak classifier. Atur di `provider.claude` pada config.

Konfigurasi: `pralite.config.json` di workspace (lihat `DEFAULTS` di `src/config.ts`).
Kredensial: `~/.pralite/auth.json` (di luar repo). Data run: `<workspace>/.pralite/pralite.db`.

`bun test` — 12 test (beads, memori, goals, watcher resume/stall, follow-up, parser SSE, failover, compaction).

## Akses dari jaringan (token)

Default dashboard hanya di `127.0.0.1`. Dashboard bisa menyuruh agen menjalankan shell, jadi kalau dibuka ke jaringan wajib token:

```bash
bun src/cli.ts serve --host 0.0.0.0        # token dibuat otomatis → .pralite/gateway-token
# buka sekali: http://<ip>:18790/?token=<token>  (lalu tersimpan sebagai cookie)
```

API juga menerima `Authorization: Bearer <token>`. Request yang mengubah data wajib `Content-Type: application/json` dan Origin yang sama (anti CSRF). Lebih aman lagi: tetap `127.0.0.1` dan pakai `ssh -L 18790:127.0.0.1:18790`.

## Discord

1. Discord Developer Portal → New Application → **Bot** → Reset Token; aktifkan **Message Content Intent**.
2. Undang bot (OAuth2 → URL Generator: scope `bot`, izin *Send Messages* + *Read Message History*).
3. `bun src/cli.ts login discord --key <token-bot>` (atau env `DISCORD_BOT_TOKEN`).
4. `pralite.config.json`:
   ```json
   { "discord": { "channelId": "123…", "allowUsers": ["<ID user Discord Anda>"] } }
   ```
   (Developer Mode → klik kanan nama → Copy User ID. Kalau belum diisi, bot membalas dengan ID Anda.)
5. Jalankan `serve`. Notifikasi masuk ke channel: goal selesai/gagal/perlu review/budget habis/menunggu follow-up (beserta jamnya), follow-up jatuh tempo, run macet.

Perintah (di channel itu atau DM ke bot, awali `!` atau mention bot):
`!goal <judul> | <kriteria>` · `!status` · `!pause <id>` · `!resume <id>` · `!fu` · `!fu now <fu_id>` · `!help`

## Dashboard (ADE notebook)

Satu goal = satu **sesi**. Tampilan tengah seperti notebook: tiap langkah (bead) jadi sel berisi perintah shell (dengan exit code), file yang ditulis, dan jawaban agen.

- **Kolom instruksi** di bawah: arahan dikirim ke run yang sedang jalan; kalau agen sedang menunggu, arahan jadi langkah baru dan goal dilanjutkan.
- **+ sisipkan langkah** di antara sel: bead baru, langkah sesudahnya otomatis menunggu langkah baru itu.
- **Ganti model**: dropdown kanan atas (default semua goal) dan di kolom instruksi (khusus goal ini). Juga `pralite model opencode-go/kimi-k3`, `pralite model goal <id> chatgpt/gpt-6.2-sol`, atau `!model ...` di Discord.
- Panel kanan: file yang berubah + diff (`git status`), memori, runs/transkrip, log live.
- Keyboard: `j`/`k` pindah sesi, `/` instruksi, `n` sesi baru, `1`–`4` tab kanan, `ctrl+k` cari sesi.
