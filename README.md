# mc-esgui

Dashboard web/PWA dan Terminal UI untuk memantau ekonomi server Minecraft (`/shop`, `/jobs`, `/quests`, `/riwayat`, `/baltop`, dan ranking aktivitas) tanpa membuka game.

Dibangun dengan Node.js 22, React 19, Vite 6, Tailwind CSS v4, DaisyUI v5, dan Ink.

## Yang bisa dilakukan

- Melihat katalog harga Shop, tren perubahan harga, kalkulator borongan, dan grafik histori.
- Membandingkan keuntungan crafting dan bonus payout Jobs (termasuk daftar Quest dan Leaderboard).
- Menggunakan keranjang beli/jual, cek isi tas, dan transaksi langsung saat terhubung ke plugin Bridge server.
- Mendukung banyak akun web dengan persetujuan admin, verifikasi username Minecraft (`/mcbridge link`), dan tema gelap/terang.
- Dipasang sebagai aplikasi PWA di Android maupun iOS (butuh HTTPS).
- Dijalankan sebagai Terminal UI ringan (`npm start` atau `npm run offline`).

## Dua mode sumber data

| Mode | Nilai `.env` | Cara kerja |
|---|---|---|
| Bridge API | `MC_DATA_SOURCE=bridge` | Mengambil data langsung dari plugin backend server lewat HMAC v2. Mendukung akun Bedrock (Floodgate) tanpa bot login. |
| Bot crawler | `MC_DATA_SOURCE=bot` atau `auto` | Membaca menu game memakai Mineflayer (bisa lewat ViaProxy untuk versi protokol terbaru). |

## Mulai cepat dengan Docker

```bash
git clone https://github.com/bukharyay/mc-esgui.git
cd mc-esgui
cp .env.example .env
# Edit .env sesuai server kamu

docker compose up -d --build
```

Buka `http://127.0.0.1:8080`. Data aplikasi disimpan di named volume `mc_esgui_data`.

### Dengan Cloudflare Tunnel (HTTPS untuk PWA)

Isi `MC_WEB_TRUSTED_HOSTS`, `MC_WEB_TRUST_CF=true`, dan `CLOUDFLARE_TUNNEL_TOKEN` di `.env`, lalu arahkan Public Hostname di Cloudflare Zero Trust ke `http://127.0.0.1:8081`:

```bash
docker compose --profile tunnel up -d --build
```

Jika memakai Nginx dengan sertifikat TLS sendiri, salin `nginx/ssl.conf.example` ke `nginx/local.conf` dan sesuaikan mount volume di `compose.yaml`.

Untuk merestart seluruh stack tanpa memutus namespace jaringan `nginx`, `web`, dan `cloudflared`, jalankan:

```bash
docker compose up -d --force-recreate
```

## Menjalankan lokal tanpa Docker

Prasyarat: Node.js `>= 22`.

```bash
npm ci && npm --prefix web ci
cp .env.example .env

npm run web:build
npm run web:online     # mode online / sinkron awal
# atau untuk Terminal UI:
npm start
```

## Reset password admin

```bash
# Docker
docker compose exec web npm run admin:reset -- --generate

# Lokal
npm run admin:reset -- --list
npm run admin:reset -- --generate
```

## Memasang PWA di HP

Buka alamat **HTTPS** aplikasi (build produksi / Docker):
- **Android (Chrome/Edge):** menu titik tiga -> **Tambahkan ke layar utama** -> **Instal**.
- **iPhone/iPad (Safari):** tombol **Share** -> **Add to Home Screen**.

## Konfigurasi `.env`

Seluruh daftar variabel dan penjelasannya ada di [.env.example](.env.example). Variabel yang paling sering diubah:

| Variabel | Fungsi |
|---|---|
| `MC_DATA_SOURCE` | `auto`, `bridge`, atau `bot` |
| `MC_BRIDGE_ENABLED`, `MC_BRIDGE_URL`, `MC_BRIDGE_SECRET` | Koneksi ke plugin Bridge backend |
| `MC_BRIDGE_AUTH_SCHEME`, `MC_BRIDGE_KEY_ID`, `MC_BRIDGE_CA_FILE` | Skema HMAC (`v2`/`v1`), key ID, dan file CA self-signed |
| `MC_WEB_TRUSTED_HOSTS`, `MC_WEB_TRUST_CF` | Domain HTTPS reverse proxy dan trust `CF-Connecting-IP` khusus tunnel |
| `CLOUDFLARE_TUNNEL_TOKEN` | Token opsional untuk profile `tunnel` |
| `MC_ADMIN_USERNAME`, `MC_ADMIN_PASSWORD` | Akun admin awal (kosongkan password untuk mode Guest-only) |
| `MC_HOST`, `MC_PORT`, `MC_USERNAME`, `MC_ALLOW_MICROSOFT_AUTH` | Koneksi bot Mineflayer/ViaProxy dan opsi login Microsoft Java |

## Shortcut Makefile

Di Linux, macOS, WSL, atau Git Bash tersedia shortcut: `make help`, `make docker-up`, `make docker-down`, `make docker-restart`, `make tunnel-up`, `make docker-logs`, dan `make admin-reset`.

## Catatan keamanan

- Jangan pernah commit `.env`, `certs/`, atau isi `data/` selain `data/recipes.json`.
- `MC_BRIDGE_SECRET` hanya dipakai di backend dan tidak pernah dikirim ke browser.
- Password web di-hash dengan `scrypt`; cookie sesi memakai `HttpOnly; SameSite=Lax` dan otomatis `Secure` lewat HTTPS reverse proxy tepercaya.
- Akses HTTP lokal (`127.0.0.1:8080`) memaksa `Host 127.0.0.1:4173` dan membuang header `CF-Connecting-IP` dari klien agar tidak bisa dipalsukan.

## Struktur singkat

```text
src/       Server HTTP/SSE, adapter Bridge, bot Mineflayer, auth, dan TUI
web/       Frontend React 19 + Vite 6 + Tailwind v4 + DaisyUI v5 + PWA
nginx/     Konfigurasi reverse proxy HTTP lokal, tunnel, dan contoh TLS
data/      Resep crafting (recipes.json); data runtime di-ignore
```
