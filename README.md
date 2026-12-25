# WhatsApp Photo Downloader (`WA Drive Batcher`)

> **Beta Release (`v0.1.0-beta.3`)** · MIT Licensed · Local-first & Docker-ready (`linux/amd64` + `linux/arm64`)

A local-first Node.js + Playwright + React (MUI v7 + TanStack Table) web application that safely collects photos (including hidden `+N` albums) from one or more WhatsApp Web groups, organizes them into configurable batch folders synced with Google Drive, validates watermark GPS/address metadata into standardized `KDKMP_{district}_{village}` folders with rich `manifest.json` files, and exports photo links to Google Sheets.

> Your WhatsApp Web session (`wa_profile/`), SQLite database (`data/wa_foto.db`), and photos stay completely on your machine or private server/NAS.

---

## Key Features

- **Interactive Analytics Dashboard & Collapsible Navigation**: Left collapsible sidebar (`Dashboard`, `Batches`, `Validated Folders`, `Logs & Retry`), live KPI cards, Daily Activity chart, Validation/Sheets/Duplicates donuts, interactive Leaflet GPS coverage map, District/Village coverage bar chart, Group/Sender breakdown, CSV export, and one-click drill-down into Batches and Validated Folders.
- **Cross-Device Docker Bundle (`amd64` + `arm64`)**: Runs identically on Windows 10/11, macOS (Apple Silicon & Intel), and Linux/NAS with headless Chromium, pre-baked offline OCR, live in-dashboard QR scanning, optional `APP_PASSWORD` LAN authentication, and an optional `rclone` Google Drive sync sidecar.
- **First-Time Interactive Group Discovery**: Click **Start & Scan Groups** with zero groups pre-configured — WhatsApp Web opens for QR sign-in (with live QR streamed directly into the dashboard), scans your **Groups** tab (and custom WhatsApp Lists/Categories), and lets you pick which groups to monitor.
- **Resilient Browser Lifecycle & Session Recovery**: Prefers bundled **Playwright Chromium** first (with configurable Browser Engine selector and fallback to Chrome/Edge), automatically clears stale `SingletonLock` files after PC restarts, isolates mismatched Edge/Chromium profiles, bounds Stop with a **Force Stop** escape hatch, and provides one-click **Reset Browser Session** in Settings.
- **Multi-Group Rotation & Per-Group Folders**: Monitor multiple WhatsApp groups with optional per-group output directories and per-group duplicate scoping.
- **Two-Phase Full-History Scan & Progress Bar**: Scans from oldest history to latest, counts undownloaded photos & hidden `+N` albums, then downloads chronologically with human-like scroll/save delays and live Pause/Resume.
- **Hidden `+N` Album Extraction**: Opens collapsed multi-photo albums (e.g. `3 visible + 37 hidden = 40`), extracts every photo (skipping videos), reconciles progress totals, and supports per-photo caption overrides.
- **Per-Group Duplicate Handling (`dup_` or Skip)**: Uses SHA-256 hashing per group with overlapping synthetic-album coalescing and Media Viewer boundary guards, plus a Settings toggle to either preserve repeats with a `dup_` prefix (default) or skip duplicates silently.
- **Configurable Caption & Fallback Folder Templates**: Matches captions (default `\bKDKMP_[A-Za-z0-9_-]+\b`, uppercased) into `{date}_{sender}_{match}` and routes uncaptioned photos to `{sender}-{date}`.
- **3-Layer Media Exception Filters**: Automatically skips link/Google Maps preview thumbnails, stickers (`.webp`), emojis, GIFs, PDF/document previews, contact avatars, and files below configurable KB / pixel thresholds.
- **Photo Validation Pipeline (OCR + Map Geocoding)**:
  - Runs 100% local `tesseract.js` OCR (bottom 40% → top 30% → full-image fallback, plus optional Gemini Vision fallback) to read timestamp, GPS coordinates, or printed addresses (`Kec.` / `Desa`).
  - Reverse-geocodes coordinates via free **OpenStreetMap Nominatim + BigDataCloud** (or optional Google Maps Geocoding API) with persistent SQLite coordinate caching (`geocode_cache`) and **village-scope coordinate snapping** (configurable radius, default `500 m`) so slightly offset GPS points inside the same village merge into one `KDKMP_{district}_{village}` folder.
  - Automatically **rejects photos missing a camera timestamp watermark** (configurable in Settings), physically moving them out of raw batches into `<Drive Sync Folder>/rejected/<batchFolder>/` (tracked in SQLite so they are never re-downloaded, excluded from Google Sheets by default, and inspectable/rescuable in **Validated Folders**).
  - Copies validated photos non-destructively into `validated/KDKMP_{district}_{village}/` (or `validated/_needs_review/` when timestamp is present but location is unreadable) and writes a rich `manifest.json` containing sender name, sender number, WhatsApp group, uploaded/captured/downloaded/validated timestamps, coordinates, and total photo count.
- **SQLite Persistence & Mount-Aware Disk Reconciliation**: Uses Node's built-in `node:sqlite` (`data/wa_foto.db`, WAL mode) with automatic migration from legacy `data/state.json`, mount-aware **Sync with Disk** (prunes deleted group/batch folders, clears stale Retry Queue entries for deleted folders, and resets deleted `validated/` copies back to `pending` while still guarding disconnected external drives).
- **Structured Rotating Logs & Smart Retry Queue**: Dual output to `data/txt.log` and daily `data/logs/app-YYYY-MM-DD.jsonl` with buffered async writes, `5 MB` rotation, configurable log level & retention pruning (default `14` days), automatic secret redaction, ANSI/Playwright Call-log cleanup, searchable Log Explorer with `.jsonl`/`txt.log` downloads, categorized Retry Queue with exponential backoff & `Permanent` auto-marking, bulk **Clear Permanent** / **Clear All**, and a global React `ErrorBoundary`.
- **Google Sheets Export (Zero OAuth Boilerplate)**: Exports local paths and/or real Google Drive file URLs via a copy-pasteable Google Apps Script Web App (`Code.gs`), with duplicate-row prevention and missing-Drive-URL re-sync.

---

## Quickstart

### Option A: Docker (Recommended for Cross-OS / Server / NAS)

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
- `ghcr.io/hayupushrank/whatsapp-photo-downloader:0.1.0-beta.3`

Then open **http://localhost:3000**, click **Start & Scan Groups**, and scan the live WhatsApp QR code directly inside the dashboard. See [docs/DOCKER_DEPLOYMENT.md](docs/DOCKER_DEPLOYMENT.md) for Google Drive bind-mounts, `rclone` NAS sync, optional `APP_PASSWORD` protection, and multi-arch builds.

### Option B: Run Natively with Node.js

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

# 4. Start the local server (http://127.0.0.1:3000)
npm start
```

Then open **http://127.0.0.1:3000** in your browser.

---

## First-Time Workflow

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
| `npm run build` | Type-check (`tsc --noEmit`) and build the React + MUI frontend into `client/dist/` |
| `npm run dev:client` | Run Vite dev server on `http://127.0.0.1:5173` proxying `/api` to `:3000` |
| `npm run install:client` | Install frontend npm packages in `client/` |
| `npm run install:browser` | Download Playwright Chromium binary |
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
