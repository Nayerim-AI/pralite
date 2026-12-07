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
