# Docker & Cross-Device Deployment Guide

Run **WA Drive Batcher (`WA Foto`)** smoothly on **Windows 10/11 (x64)**, **macOS (Apple Silicon & Intel)**, and **Linux / NAS servers (Synology, TrueNAS, Unraid, Raspberry Pi)** with zero Node.js or Playwright setup on the target device.

---

## Why Docker Works Smoothly Across Devices

- **Multi-Architecture (`linux/amd64` + `linux/arm64`)**: One image runs natively on Intel/AMD PCs, Apple Silicon Macs, and ARM/x86 NAS devices.
- **Headless Chromium + Live In-Dashboard QR Code**: No display server or VNC required — WhatsApp Web's QR code streams directly into the web dashboard (`http://<device-ip>:3000`) and auto-refreshes until scanned.
- **Pre-Baked Offline OCR (`eng.traineddata`)**: Built into `/opt/tessdata` inside the image so photo validation works immediately offline even with a fresh `/app/data` volume.
- **1 GB `/dev/shm` + `init: true`**: Configured in `docker-compose.yml` to prevent Chromium shared-memory crashes during large `+40` photo album extractions.
- **Optional LAN / NAS Password Protection**: Set `APP_PASSWORD` in `.env` to protect the dashboard and all API/SSE routes with a signed `HttpOnly` session cookie.

---

## Quick Start (Any Device with Docker)

1. Clone the repository and copy `.env.example` to `.env`:
   ```bash
   git clone https://github.com/hayupushrank/whatsapp-photo-downloader.git
   cd whatsapp-photo-downloader
   cp .env.example .env
   ```
2. *(Optional)* Edit `.env`:
   - Set `HOST_OUTPUT_DIR` to your local Google Drive sync folder (see OS examples below).
   - Set `APP_PASSWORD` if accessing the dashboard from other devices on your LAN/NAS.
   - Set `TZ` (defaults to `Asia/Jakarta`).
3. Start using the pre-built multi-arch GHCR image (or build locally):
   ```bash
   # Pull pre-built image from GHCR (amd64 + arm64)
   docker compose pull
   docker compose up -d

   # Or build locally from source
   docker compose up -d --build
   ```
4. Open **`http://localhost:3000`** (or `http://<server-ip>:3000` on LAN).
5. Click **Start & Scan Groups** → scan the live QR code displayed right inside the dashboard using **WhatsApp → Settings → Linked Devices** → pick your WhatsApp group(s) → monitor!

---

## OS-Specific Google Drive Sync Setup

### Windows 10/11 (Docker Desktop + Google Drive for Desktop)
Set `HOST_OUTPUT_DIR` in `.env` using forward slashes:
```env
HOST_OUTPUT_DIR=G:/My Drive/WA_Foto_Batches
```
> **Note**: In Docker Desktop → **Settings → Resources → File Sharing**, ensure the Google Drive letter (e.g. `G:\`) is allowed, or sync a subfolder on `C:`/`D:`/`E:` to Google Drive for Desktop.

### macOS (Docker Desktop / OrbStack + Google Drive for Desktop)
```env
HOST_OUTPUT_DIR=/Users/yourname/Library/CloudStorage/GoogleDrive-you@gmail.com/My Drive/WA_Foto_Batches
```

### Headless Linux / NAS (Synology, TrueNAS, Unraid, Raspberry Pi)
Google Drive for Desktop does not run on headless Linux/NAS servers. Use the built-in optional **`rclone` sidecar profile**:

1. Create a one-time `rclone.conf` for your Google Drive remote (on any PC with a browser, run `rclone config` to create a remote named `gdrive`, then copy `rclone.conf` into `./rclone/rclone.conf` on your server).
2. Configure `.env`:
   ```env
   HOST_OUTPUT_DIR=/srv/wa_foto/output_batches
   RCLONE_CONFIG_DIR=./rclone
   RCLONE_REMOTE=gdrive:WA_Foto
   RCLONE_INTERVAL_SEC=60
   ```
3. Start both `wa-foto` and `rclone-sync`:
   ```bash
   docker compose --profile rclone up -d --build
   ```
`rclone-sync` copies new photos and `validated/` folders to Google Drive every 60 seconds without deleting files (`rclone copy`).

---

## Persistent Volumes & Safe Upgrades

Three directories hold all persistent state outside the container:

| Host Path | Container Path | Purpose |
| --- | --- | --- |
| `./data` | `/app/data` | SQLite DB (`wa_foto.db`), rotating `txt.log` & `logs/app-YYYY-MM-DD.jsonl` (downloadable in-dashboard) |
| `./wa_profile` | `/app/wa_profile` | Persistent WhatsApp Web login session (no re-scanning QR after upgrades!) |
| `${HOST_OUTPUT_DIR}` | `/app/output_batches` | Downloaded batch folders & `validated/KDKMP_*` folders |

To upgrade to a newer image without losing your WhatsApp login or SQLite database:
```bash
docker compose pull
docker compose up -d
```

---

## Building & Publishing a Multi-Arch Image (`amd64` + `arm64`)

### Manual Buildx Script
- **Linux / macOS**:
  ```bash
  ./scripts/docker-build-multiarch.sh ghcr.io/hayupushrank/whatsapp-photo-downloader:0.1.0-beta.3 --push
  ```
- **Windows PowerShell**:
  ```powershell
  .\scripts\docker-build-multiarch.ps1 -ImageTag "ghcr.io/hayupushrank/whatsapp-photo-downloader:0.1.0-beta.3" -Push
  ```

### Automated GitHub Actions (GHCR)
Push any version tag (e.g. `git tag v0.1.0-beta.3 && git push origin v0.1.0-beta.3`) or trigger **Publish Multi-Arch Docker Image (GHCR)** manually in GitHub Actions. It builds and pushes `linux/amd64` and `linux/arm64` automatically to `ghcr.io/hayupushrank/whatsapp-photo-downloader` via [docker-publish.yml](../.github/workflows/docker-publish.yml).

---

## Environment Variables Reference

| Variable | Default (Docker) | Default (Native) | Description |
| --- | --- | --- | --- |
| `HOST` | `0.0.0.0` | `127.0.0.1` | Network bind interface |
| `PORT` | `3000` | `3000` | HTTP port |
| `IN_DOCKER` | `true` | `false` | Enables Docker-safe folder browser & path notices |
| `HEADLESS` | `true` | `false` | Runs Playwright Chromium headless with desktop Chrome UA |
| `BROWSER_CHANNEL` | *(bundled Chromium)* | `auto` | Native `auto` prefers bundled Playwright Chromium first before Chrome/Edge (`auto`, `chromium`, `chrome`, or `msedge`) |
| `APP_PASSWORD` | *(empty — disabled)* | *(empty — disabled)* | Optional login password for LAN / NAS access |
| `WA_DATA_ROOT` | *(auto-detect)* | *(portable → AppData)* | Override base root for `data/`, `wa_profile/`, `output_batches/` |
| `WA_DATA_DIR` | `/app/data` | `<root>/data` | Override SQLite & `txt.log` directory |
| `WA_PROFILE_DIR` | `/app/wa_profile` | `<root>/wa_profile` | Override WhatsApp Web Chromium profile directory |
| `WA_OUTPUT_DIR` | `/app/output_batches` | `<root>/output_batches` | Override default downloaded/validated output root |
| `WA_TESSDATA_DIR` | `/opt/tessdata` | `<dataDir>/tessdata` | Override OCR `eng.traineddata` cache directory |
| `TZ` | `Asia/Jakarta` | System timezone | Timezone for batch `{date}` names and logs |
