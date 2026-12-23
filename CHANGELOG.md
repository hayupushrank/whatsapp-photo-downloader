# Changelog

All notable changes to **WhatsApp Photo Downloader (`WA Drive Batcher`)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [0.1.0-beta.1] - 2026-12-23

First public beta release on GitHub (`https://github.com/hayupushrank/whatsapp-photo-downloader`).

### Highlights
- **WhatsApp Web Photo Collector (Playwright)**:
  - Persistent Chromium session (`wa_profile/`), human-like scroll & save pacing delays, Pause/Resume, and Retry Queue isolation.
  - First-time **Start → Scan → Pick Groups → Monitor** flow scanning WhatsApp **Groups** and custom **Lists/Categories** with clean 1-title-per-row parsing.
  - Multi-group rotation with optional per-group output folders and per-group SHA-256 duplicate tagging (`dup_` prefix).
  - Two-phase full-history scan (oldest → latest) with live progress bar and full **hidden `+N` album** extraction (skipping videos, reconciling totals, supporting per-photo caption overrides).
  - Configurable caption regex (`\bKDKMP_[A-Za-z0-9_-]+\b`, forced UPPERCASE) and matched/fallback folder templates (`{date}_{sender}_{match}`, `{sender}-{date}`).
  - 3-layer Media Exception Filters (blocks link/Google Maps thumbnails, stickers, emojis, GIFs, PDF/document previews, avatars, and tiny/low-res images).
- **Photo Validation Pipeline (OCR + Map Reverse Geocoding)**:
  - Local `tesseract.js` OCR (bottom 40% → top 30% → full-image fallback) + optional Gemini Vision fallback for AUCMA GPS and Timemark printed-address watermarks.
  - Free reverse geocoding via OpenStreetMap Nominatim + BigDataCloud (or optional Google Maps Geocoding API) with persistent SQLite `geocode_cache` (4-decimal grid).
  - Non-destructive copy into `validated/KDKMP_{district}_{village}/` (or `validated/_needs_review/` with manual location assignment) and rich per-folder `manifest.json`.
- **SQLite Storage, Disk Sync & Google Sheets Export**:
  - Built-in `node:sqlite` (`data/wa_foto.db`, WAL mode, `ON CONFLICT DO UPDATE` cascade-safe upserts) with legacy `state.json` migration.
  - Automatic & manual **Sync with Disk** with unmounted-root safety guard and per-row Delete dialog.
  - Continuous append-only `data/txt.log` logging preserved even after **Clear History** in the UI.
  - Zero-OAuth Google Sheets export via copy-pasteable Apps Script Web App (`Code.gs`) supporting local paths, Google Drive URLs, duplicate-safe upserts, and missing-Drive-URL re-sync.
- **React + MUI v7 + TanStack Table Dashboard**:
  - Light/Dark Material UI dashboard with live SSE updates (+ automatic polling fallback), expandable thumbnail grids, full-resolution lightbox, activity log filter chip badges, in-app MUI Folder Browser fallback, and modular Settings Drawer sections.
  - Vite `manualChunks` splitting (`mui`, `mui-icons`, `tanstack`, `react-vendor`) with zero `>500 kB` build warnings.
- **Cross-Device Docker Bundle & Portable Runtime**:
  - Multi-stage `Dockerfile` (`linux/amd64` + `linux/arm64`) with Node 22, Playwright Chromium, and pre-baked offline `eng.traineddata` in `/opt/tessdata`.
  - Live in-dashboard WhatsApp Web QR code viewer (`QrCodeCard`) for headless Docker sign-in without VNC.
  - `docker-compose.yml` (`shm_size: 1gb`, `init: true`, healthcheck, host volume mounts, optional `rclone` Google Drive sidecar profile), `.env.example`, multi-arch `buildx` scripts, and GitHub Actions GHCR publish workflow.
  - Optional `APP_PASSWORD` authentication (`HttpOnly` signed cookie + `Bearer` token + `LoginGate` UI) and `/api/health` probe.
  - Native system Microsoft Edge / Google Chrome auto-detection and portable-vs-AppData path auto-detection (`src/utils/appPaths.js`).
