# Pralite Mobile (Android)

Aplikasi Android untuk **Pralite** menggunakan React Native + Expo Router + TypeScript, terhubung ke server Pralite melalui **Cloudflare Tunnel (HTTPS)** dan **Gateway Token**.

Dokumen arsitektur dan roadmap lengkap ada di [../docs/MOBILE-PLAN.md](../docs/MOBILE-PLAN.md).

## Struktur Folder

```text
mobile/
├── app/
│   ├── _layout.tsx        # Root providers (React Query, SecureStore hydration, SSE bridge)
│   ├── connect.tsx        # Pairing server (Scan QR + Manual URL/Token + Cloudflare Access)
│   └── (tabs)/
│       ├── _layout.tsx    # 5 Bottom Tabs + Server Switcher + status SSE live
│       ├── index.tsx      # Beranda (/api/overview)
│       ├── chat.tsx       # Chat Asisten (/api/chat/sessions)
│       ├── asisten.tsx    # Reminder, Todo, Catatan (/api/assistant/items)
│       ├── goals.tsx      # Goals & kontrol worker (/api/state, /api/goals/*)
│       └── sistem.tsx     # Login provider, key pencarian web, channel & jatah grup, pemakaian (/api/providers/*, /api/web/keys, /api/whatsapp/*, /api/usage/*)
└── src/
    ├── api/               # Typed REST client, kontrak tipe API, SSE manager (auto-reconnect)
    ├── components/        # Komponen UI & helper format Indonesia; layout.tsx = susunan HP/tablet (SplitView, Columns, Sheet)
    ├── hooks/             # useApi, usePraliteSse, useLayout (lebar jendela: ≥600 menu di kiri, ≥840 dua panel)
    ├── store/             # Multi-server SecureStore + SSE state (Zustand)
    └── theme/             # Design tokens dark theme Pralite
```

## Menjalankan Secara Lokal

Dari folder `mobile/`:

```bash
cd mobile
bun install
bun run typecheck
bun run start        # buka Metro bundler (scan dengan Expo Dev Build / emulator Android)
bun run android      # jalankan langsung di emulator / perangkat Android tersambung
```

> Catatan: Karena aplikasi memakai modul native (`expo-camera`, `expo-secure-store`), gunakan **Expo Development Build** (`npx expo prebuild` / `eas build --profile development`) untuk pengalaman penuh di perangkat Android.

## Menghubungkan ke Server Pralite (Cloudflare Tunnel)

1. Jalankan `pralite serve` di `127.0.0.1:18790` dengan gateway token aktif (`PRALITE_TOKEN` atau `.pralite/gateway-token`).
2. Arahkan `cloudflared` tunnel ke `http://127.0.0.1:18790`.
3. Di aplikasi Android, buka layar **Koneksi Server** lalu:
   - **Scan QR** berformat `pralite://connect?url=https://...&token=...` (atau JSON `{ "url", "token", "cfClientId?", "cfClientSecret?" }`), atau
   - Masukkan **URL Tunnel** & **Gateway Token** secara manual (+ *Cloudflare Access Service Token* jika mengaktifkan Zero Trust Access).
4. Tekan **Tes Koneksi** (`/healthz` + `/api/overview`) lalu **Simpan & Sambungkan**.
