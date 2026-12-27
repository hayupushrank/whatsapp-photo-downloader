# WhatsApp Photo Downloader (`WA Drive Batcher`)

> **Beta Release (`v0.2.0-beta.1`)** · MIT Licensed · Zero-Install Windows App, Local-First Node.js & Docker-Ready (`linux/amd64` + `linux/arm64`)

A local-first Node.js + Playwright + React (MUI v7 + TanStack Table) desktop & web application that safely collects photos (including hidden `+N` albums) from one or more WhatsApp Web groups, filters and classifies them against a **15-item / 34-photo SOP checklist** using hybrid OCR + local CLIP AI + optional Gemini Vision, lets you inspect & approve photos in a zero-scroll built-in **Photo Inspector**, organizes validated photos into standardized `KDKMP_{district}_{village}` folders with content-based auto-renaming and rich `manifest.json` files, and exports photo links to Google Sheets.

> Your WhatsApp Web session (`wa_profile/`), SQLite database (`data/wa_foto.db`), and photos stay completely on your machine or private server/NAS.

---

## Key Features

- **Zero-Install Windows App & One-Click Launchers**: Ship a single-file `WA-Drive-Batcher-Setup.exe` (~98 MB, no Node.js or Admin rights required) or portable ZIP with a native GUI `WA Drive Batcher.exe` launcher (custom icon, zero terminal window, first-launch Chromium download splash, System Tray menu), plus `Start-App.bat` / `Stop-App.bat` (Windows) and `Start-App.command` / `start-app.sh` (macOS/Linux) with a shared **2-tab Playwright browser** (Tab 1 = App, Tab 2 = WhatsApp Web).
- **Bilingual `ID | EN` UI, Help (`?`) Guide & Interactive 9-Step Spotlight Tour**: Defaults to Bahasa Indonesia (`ID`) with a 1-click `ID | EN` switcher in the Top Bar, auto-runs a 9-step dark spotlight coach-mark product tour on first launch, and includes a Help (`?`) menu with **Replay Product Tour**, a 5-step workflow cheat sheet, keyboard shortcuts, and the 15-item / 34-photo SOP reference table.
- **15-Item / 34-Photo Hybrid SOP AI Filter & Document Audit**: Pre-filters and classifies photos against `DOKUMENTASI_POD_KDMP.pdf` (14 required items = 34 photos + 1 optional 3-ply copy strip) and audits `AUCMA_Document_Mandatory.pdf` BAPB / Surat Jalan / Delivery Note compliance (stamps, signatures, date, overlap) using fast OCR shortcuts, local ONNX CLIP prototypes (`@huggingface/transformers`), and optional Gemini Vision fallback — with online retraining and privacy-safe training-seed portability.
- **Zero-Scroll In-App Photo Inspector & Auto-Renaming**: Viewport-locked 3-pane desktop workspace with zoom/pan/rotate canvas, keyboard shortcuts (`A`/`R`/arrows), pinned decision bar, 3-tab right detail pane (`SOP (N/34)` clickable checklist, interactive Leaflet `Location` map, `OCR & Info`), bulk approve/reject, pure in-memory **Local Photo Tester** dry-run, and automatic content-based renaming in `validated/` folders (e.g. `05_Label_Freezer_SD616AIC_01.jpg`).
- **Operational Workspace & Analytics Dashboard**: Pipeline-grouped collapsible sidebar (`Dashboard`, `Batches`, `Inspect & Validate`, `Validated Folders`, `Activity & Errors`, `Settings`), live workflow pipeline bar, KPI cards, Daily Activity chart, Validation/Sheets/Duplicates donuts, interactive Leaflet GPS map, District/Village coverage bar chart, dedicated 5-tab Settings page, CSV export, and one-click drill-down.
- **Full-Screen Dark ANSI Terminal Activity Log**: Edge-to-edge always-dark `#0d1117` console filling 100% viewport width & height with line numbers, non-wrapping 24h `HH:mm:ss` timestamps, Wrap toggle, Copy Line / Copy All, Jump to Bottom, live SSE badge, searchable filters, `.jsonl`/`txt.log` downloads, and a full-height sticky-header Retry Queue.
- **Factory Reset (Testing Mode)**: One-click reset in **Settings → Danger Zone** that clears photos, SQLite records, logs, and WhatsApp sessions while strictly preserving your trained SOP knowledge base (`sop_training_samples`, `data/models/`, `data/tessdata/`).
- **Cross-Device Docker Bundle (`amd64` + `arm64`)**: Runs identically on Windows 10/11, macOS (Apple Silicon & Intel), and Linux/NAS with headless Chromium, pre-baked offline OCR, live in-dashboard QR scanning, optional `APP_PASSWORD` LAN authentication, and an optional `rclone` Google Drive sync sidecar.
- **First-Time Interactive Group Discovery & Multi-Group Rotation**: Click **Start & Scan Groups** with zero groups pre-configured — WhatsApp Web opens for QR sign-in, scans your **Groups** tab (and custom Lists/Categories), and lets you pick one or more groups with optional per-group output folders and per-group duplicate scoping.
- **Two-Phase Full-History Scan, Hidden `+N` Albums & Duplicate Controls**: Scans chronologically from oldest history to latest with live progress bar, extracts collapsed multi-photo albums (skipping videos, preventing carousel drift), and either tags repeats with `dup_` or skips duplicates silently via `duplicateMode`.
- **Configurable Templates & 3-Layer Media Exception Filters**: Routes matched captions (`\bKDKMP_[A-Za-z0-9_-]+\b`, uppercased) to `{date}_{sender}_{match}` and uncaptioned photos to `{sender}-{date}`, while blocking link/map thumbnails, stickers, emojis, GIFs, documents, avatars, and tiny/low-res files.
- **Photo Validation Pipeline (OCR + Map Geocoding + Village Snapping)**:
  - Local `tesseract.js` OCR (bottom 40% → top 30% → full-image fallback + optional Gemini Vision fallback) + OpenStreetMap Nominatim / BigDataCloud (or Google Maps API) reverse geocoding with SQLite `geocode_cache` and configurable **Village Snap Radius** (default `500 m`).
  - Automatically rejects photos missing a camera timestamp watermark into `<Drive Sync Folder>/rejected/<batchFolder>/` (tracked in SQLite, excluded from Sheets, rescuable in **Inspect & Validate**).
  - Writes validated copies into `validated/KDKMP_{district}_{village}/` with content-based filenames and rich `manifest.json` files.
- **SQLite Persistence, Mount-Aware Disk Sync & Google Sheets Export**: Node built-in `node:sqlite` (`data/wa_foto.db`, WAL mode), automatic mount-aware **Sync with Disk**, and zero-OAuth Google Sheets export (`Code.gs`) with local paths and/or Drive URLs.

---

## Quickstart

### Option A: Windows Zero-Install Installer or Portable App (Recommended for Non-Technical Users)

No Node.js, no terminal, and no Administrator rights required:

1. Download **`WA-Drive-Batcher-Setup.exe`** from the GitHub Releases page (or build it yourself with `npm run package:win`).
2. Double-click **`WA-Drive-Batcher-Setup.exe`** → click **Install** → a **WA Drive Batcher** icon appears on your Desktop & Start Menu.
3. Double-click the **WA Drive Batcher** icon:
   - First launch shows a progress bar while downloading Chromium once into `%LocalAppData%\WA Drive Batcher\browsers`.
   - The app opens automatically in Tab 1, and a **System Tray** icon appears in the bottom-right taskbar (**Open App**, **Open Output Folder**, **Restart**, **Stop & Exit**).
   - Clicking **Start Watcher** opens WhatsApp Web in Tab 2; closing the browser window or clicking **Stop & Exit** shuts down cleanly.

*(Prefer portable? Unzip `WA-Drive-Batcher-win-x64-portable.zip` anywhere and double-click `WA Drive Batcher.exe`.)*

### Option B: Docker (Cross-OS / Server / NAS)

Works identically on Windows 10/11, macOS (Apple Silicon & Intel), and Linux/NAS with zero Node.js or browser setup:

```bash
git clone https://github.com/hayupushrank/whatsapp-photo-downloader.git
cd whatsapp-photo-downloader
cp .env.example .env

# Pull pre-built multi-arch image from GHCR (or use `docker compose up -d --build` to build locally)
docker compose pull
docker compose up -d
```

Pre-built multi-arch images (`linux/amd64`, `linux/arm64`) are published to:
- `ghcr.io/hayupushrank/whatsapp-photo-downloader:latest`
- `ghcr.io/hayupushrank/whatsapp-photo-downloader:0.2.0-beta.1`

Then open **http://localhost:3000**, click **Start & Scan Groups**, and scan the live WhatsApp QR code directly inside the dashboard. See [docs/DOCKER_DEPLOYMENT.md](docs/DOCKER_DEPLOYMENT.md) for Google Drive bind-mounts, `rclone` NAS sync, optional `APP_PASSWORD` protection, and multi-arch builds.

### Option C: Run Natively with Node.js (Developers)

Requires **Node.js `>= 22.5.0`** (for built-in `node:sqlite`).

```bash
git clone https://github.com/hayupushrank/whatsapp-photo-downloader.git
cd whatsapp-photo-downloader

# 1. Install backend dependencies
npm install

# 2. Install frontend dependencies and build the React + MUI dashboard
npm run install:client
npm run build

# 3. Install Playwright Chromium (recommended for native runs; avoids post-restart Edge hangs)
npm run install:browser

# 4. Start the local server (http://127.0.0.1:3000) — or double-click Start-App.bat / Start-App.command
npm start
```

Then open **http://127.0.0.1:3000** in your browser (or double-click `Start-App.bat` on Windows / `Start-App.command` on macOS to open the app directly in Playwright Chromium Tab 1).

---

## First-Time Workflow

0. *(Optional)* Follow the built-in **9-Step Spotlight Product Tour** on first launch (or switch `ID | EN` / replay the tour anytime via the **`?`** Help button in the Top Bar).
1. Click **Start & Scan Groups** in the top bar.
2. Scan the WhatsApp Web QR code (displayed live inside the dashboard in headless/Docker mode, or in the Chromium window natively) via **WhatsApp → Settings → Linked Devices → Link a Device**. Your session is saved persistently in `wa_profile/`.
3. Wait for the **Groups** tab scan to finish; optionally switch to any custom WhatsApp **List / Category** chip inside the Group Picker modal.
4. Check one or more groups and click **Start Monitoring Selected**.
5. Watch the live progress bar scan history, download all photos (including hidden `+N` albums), and populate **Downloaded Batches**.
6. Switch to the **Validated Folders** tab and click **Validate Pending** to OCR watermarks, reverse-geocode District & Village, copy photos into `validated/KDKMP_{district}_{village}/`, and generate each folder's `manifest.json`.
7. *(Optional)* Click **Export to Sheets** to push photo paths and Google Drive links to your Google Sheet. See [docs/GOOGLE_SHEETS_SETUP.md](docs/GOOGLE_SHEETS_SETUP.md).

---

## Folder Naming & Templates

### Downloaded Batch Folders
Configured under **Settings → Naming Rules**:

| Setting | Default | Tokens |
| --- | --- | --- |
| Caption Pattern Regex | `\bKDKMP_[A-Za-z0-9_-]+\b` | Matched text is uppercased for `{match}` |
| Folder Template (Matched) | `{date}_{sender}_{match}` | `{date}`, `{sender}`, `{match}`, `{time}` |
| Fallback Template (No Match) | `{sender}-{date}` | `{date}`, `{sender}`, `{time}` |

### Validated Folders
Configured under **Settings → Photo Validation**:

| Setting | Default | Tokens |
| --- | --- | --- |
| Validated Output Folder | `<Drive Sync Folder>/validated` | Any absolute folder path |
| Validated Folder Template | `KDKMP_{district}_{village}` | `{district}`, `{village}`, `{regency}` |

Photos without readable GPS coordinates or address text are copied into `validated/_needs_review/` where you can assign a District/Village or Latitude/Longitude manually in the dashboard.

---

## NPM Scripts

| Command | Description |
| --- | --- |
| `npm start` | Start Express + SSE backend serving the built React UI (`127.0.0.1:3000` locally, `0.0.0.0:3000` in Docker) |
| `npm run dev:server` | Fast auto-restarting backend dev server (mtime+size debounced watcher, instant socket teardown) |
| `npm run build` | Type-check (`tsc --noEmit`) and build the React + MUI frontend into `client/dist/` |
| `npm run dev:client` | Run Vite dev server on `http://127.0.0.1:5173` proxying `/api` to `:3000` |
| `npm run install:client` | Install frontend npm packages in `client/` |
| `npm run install:browser` | Download Playwright Chromium binary |
| `npm run package:win` | Build zero-install Windows `WA-Drive-Batcher-Setup.exe`, portable ZIP & native GUI `WA Drive Batcher.exe` |
| `npm run package:unix` | Build clean macOS & Linux release archive (`WA-Drive-Batcher-unix.tar.gz`) |
| `npm test` | Run all modular Node unit & integration test suites (`test/*.test.js`) |

---

## Documentation

- [Docker & Cross-Device Deployment Guide](docs/DOCKER_DEPLOYMENT.md)
- [Architecture & Module Map](docs/ARCHITECTURE.md)
- [REST & SSE API Reference](docs/API.md)
- [Google Sheets Apps Script Setup Guide](docs/GOOGLE_SHEETS_SETUP.md)
- [Changelog](CHANGELOG.md)

---

## Troubleshooting

- **WhatsApp Web QR keeps asking to scan or browser hangs after PC restart**: Ensure `wa_profile/` (or `wa_profile_chromium/`) is writable and only one server instance is running. If a browser launch hangs, click **Force Stop** (appears 5s after clicking Stop), or open **Settings → Advanced & Recovery → Reset Browser Session** to clear stale Chromium profile data without losing SQLite records or photos.
- **Deleted a folder in Explorer, still seeing it or stale retries in the UI**: Click **Sync with Disk** in the Batches toolbar (also runs automatically at startup and every 5s while the dashboard is open). It removes deleted batch/group folders, clears stale Retry Queue items for deleted folders, and resets missing `validated/` copies back to `pending`.
- **Inspecting errors or sharing diagnostics**: Open **Logs & Retry** to filter by level, module, or keyword, expand structured details (`code`, `requestId`, `meta`), or download `txt.log` / daily `.jsonl` logs directly from the browser (secrets and API keys are automatically redacted).
- **OCR missed a blurry photo**: Open the **Validated Folders** tab → expand `_needs_review` → click **Assign Location** (enter District/Village or Lat/Lng), or configure an optional Gemini API key in Settings for automatic fallback on unreadable watermarks.
- **Google Drive URLs show as pending after export**: Wait for Google Drive for Desktop / `rclone` to finish uploading the new folder, then click **Export to Sheets → Re-sync Missing Drive URLs**.

---

## License

Released under the [MIT License](LICENSE).
