# Changelog

All notable changes to **WhatsApp Photo Downloader (`WA Drive Batcher`)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [Unreleased]

### Added
- **Bilingual `ID | EN` Top Bar Switcher & Zero-Dependency i18n Engine**:
  - Added typed translation tables & context (`client/src/i18n/translations.ts`, `client/src/i18n/I18nContext.tsx`) defaulting to **Bahasa Indonesia (`ID`)** with instant live `ID | EN` switching persisted in `localStorage`.
  - Localized Top Bar, Sidebar navigation, Dashboard & Workflow Pipeline, Downloads/Batches, Photo Inspector (including 15-item SOP display labels), Validated Villages, Full-Screen Terminal Log, and Settings without changing disk/folder naming templates.
- **Interactive 9-Step Spotlight Product Tour**:
  - Added zero-dependency SVG cutout spotlight & viewport-clamped coach-mark tour (`client/src/components/SpotlightTour.tsx`) with inline `ID | EN` language selection on Welcome, keyboard navigation (`←`/`→`/`Enter`/`Esc`), automatic page switching across views, first-visit auto-launch (`wa-drive-batcher-tour-v1-done`), and one-click replay from Help.
- **Top Bar Help (`?`) Menu & 3-Tab Reference Dialog**:
  - Added `client/src/components/HelpDialog.tsx` and Top Bar `?` dropdown with **Start Product Tour**, **5-Step Workflow Cheat Sheet**, **Keyboard Shortcuts**, and **15-Item / 34-Photo SOP Quick Reference** table.

### Fixed
- **Resilient Lazy-Chunk Recovery & Asset 404 Hardening**:
  - Updated `src/http/createApp.js` to send `Cache-Control: no-store` on `index.html` and return HTTP `404` for missing `/assets/*` files instead of `200` HTML.
  - Added loop-guarded `lazyWithRetry()` (`client/src/utils/lazyWithRetry.ts`), `vite:preloadError` handling, and `sessionStorage` active-tab restore so open tabs seamlessly recover after an app rebuild or upgrade without showing an error screen.

---

## [0.2.0-beta.1] - 2026-12-27

### Added
- **15-Item / 34-Photo Hybrid SOP Filter & Vision Classifier (`AUCMA_Document_Mandatory.pdf` + `DOKUMENTASI_POD_KDMP.pdf`)**:
  - Added full 15-category SOP specification (`src/services/sopCriteria.js`) totaling **34 required photos** across `#01`–`#14` (including `#05` Freezer `SD-616AIC` ×4, `#06` Showcase `SC-469AI` ×4, `#08` BAPB/Surat Jalan/DN ×4, `#09` Babinsa Signing ×1, `#11` Power & Temp Display ×8, `#12` Interior ×4, `#13` Electrical Setup ×2) plus optional `#15` 3-Ply Copy Strip (`15_rangkap_dokumen_3_ply`).
  - Implemented `SopPhotoClassifier` & `TrainablePrototypeHead` (`src/services/sopVisionClassifier.js`) combining fast OCR shortcuts (`SD-616AIC`, `SC-469AI`, `BAPB`, `Delivery Note`, `Surat Jalan`, `3-Ply`), local ONNX CLIP visual embeddings (`@huggingface/transformers`), and optional Gemini Vision escalation (`src/services/geminiClient.js`) with **Document 1 compliance auditing** (stamps, signatures, date, overlap, scribbles) and automatic knowledge distillation into SQLite `sop_training_samples`.
  - Added REST endpoints (`src/http/routes/sopRoutes.js`): `GET /api/sop/spec`, `GET /api/sop/checklist`, `POST /api/sop/label`, `POST /api/sop/train-folder`, `POST /api/sop/model/warmup`, and `DELETE /api/sop/training-samples`.
- **Zero-Scroll In-App Photo Inspector & Validator**:
  - Added viewport-locked 3-pane desktop Inspector (`client/src/components/inspector/InspectorPage.tsx`, `PhotoCanvasViewer.tsx`, `InspectorDetailPane.tsx`, `MiniGpsMap.tsx`, `LocalPhotoTesterDialog.tsx`) with zero outer page scroll, zoom/pan/rotate canvas, keyboard shortcuts (`A` approve, `R` reject, arrow navigation), pinned top action bar, and 3 compact detail tabs (`SOP (N/34)`, `Location`, `OCR & Info`).
  - Included clickable 15-item / 34-photo SOP checklist chips, interactive Leaflet GPS pin map, bulk approve/reject, and a pure in-memory **Local Photo Tester** dry-run (`POST /api/inspector/test-local`) that evaluates OCR + Geocode + SOP without touching SQLite or disk.
  - Added backend inspector runner & routes (`src/controller/inspectorRunner.js`, `src/http/routes/inspectorRoutes.js`).
- **SOP Content-Based Auto-Renaming in `validated/` Folders**:
  - Added `buildSopValidatedFilename()` (`src/services/photoValidator.js`) so validated photos are automatically named by content (e.g. `05_Label_Freezer_SD616AIC_01.jpg`, `08_Dokumen_BAPB_Surat_Jalan_02.jpg`, preserving `dup_` prefix) while raw batch files stay untouched as audit sources. Re-labeling or rejecting automatically cleans up stale copies and updates `manifest.json` (`filename` + `originalFilename`).
- **Factory Reset (Testing Mode)**:
  - Added `GET /api/system/factory-reset/preview` and `POST /api/system/factory-reset` (`src/controller/factoryResetRunner.js`, `DangerZoneSection.tsx`) with strict path-safety guardrails to wipe photos, SQLite state, logs, and WhatsApp profiles back to clean defaults while **strictly preserving** the trained SOP knowledge base (`sop_training_samples`, `data/models/`, `data/tessdata/`).
- **Full-Screen Dark ANSI Terminal Activity Log**:
  - Revamped `LogsAndRetryPanel.tsx` into an always-dark `#0d1117` terminal spanning 100% width × `calc(100vh - 64px)` height with zero outer page scroll, line-number gutter, non-wrapping 24-hour `HH:mm:ss` timestamps, Wrap toggle, per-line & Copy All buttons, automatic Jump to Bottom, live SSE indicator, dark JSON detail blocks, and a full-height sticky-header **Errors & Retry Queue** tab.
- **One-Click Launchers & Zero-Install Desktop Packaging (`Setup.exe`, Portable `.exe` & macOS/Linux)**:
  - Added shared 2-tab Playwright browser mode (`WA_OPEN_APP_IN_PLAYWRIGHT=1`): **Tab 1** opens the App UI, **Start Watcher** opens **Tab 2** for WhatsApp Web, **Stop Watcher** closes only Tab 2, and closing the browser or running `Stop-App.bat` / `POST /api/system/shutdown` shuts down everything cleanly.
  - Added double-clickable Windows launchers (`Start-App.bat`, `Stop-App.bat`) and macOS/Linux launchers (`Start-App.command`, `start-app.sh`, `stop-app.sh`).
  - Added zero-install Windows release packager (`npm run package:win` → `scripts/package-win.js`) bundling portable `node.exe`, trimming `~338 MB` of non-`win32-x64`/web binaries, generating a custom multi-resolution `.ico` (`scripts/packaging/generate-icon.js`), compiling a native Windows GUI launcher (`WA Drive Batcher.exe` via `Launcher.cs` with first-launch Chromium download splash & System Tray menu, zero terminal window) and a single-file no-Admin installer (`WA-Drive-Batcher-Setup.exe` via `Installer.cs`), plus privacy-safe SOP training seed export/auto-import (`scripts/packaging/export-sop-seed.js`) and `npm run package:unix` (`scripts/package-unix.js`).
- **Expanded Automated Test Suite**: Added `test/sop.test.js`, `test/inspector.test.js`, `test/factoryReset.test.js`, and expanded `validation`, `whatsapp`, and `deployment` suites (**35 passing tests** across 11 suites).

### Changed
- **Operational Workspace UI/UX Revamp**: Reorganized navigation into pipeline-grouped views (`Dashboard`, `Batches`, `Inspect & Validate`, `Validated Folders`, `Activity & Errors`, `Settings`), added `WorkflowPipelineBar.tsx`, replaced `SettingsDrawer` with a dedicated 5-tab `SettingsPage.tsx`, added `SopChecklistBanner.tsx`, shared `useLeafletMap.ts` & `statusBadges.ts`, and split lazy route chunks cleanly.
- **Backend Deep Modularization**: Refactored `WatcherController.js` and `photoValidator.js` into focused runners and services (`geminiClient.js`, `photoAnalysisPipeline.js`, `mediaProcessor.js`, `historyScanner.js`, `retryRunner.js`, `inspectorRunner.js`, `factoryResetRunner.js`).
- **Fast Cold Boot & Dev Server**: Lazy-loaded `playwright` (cutting cold boot from ~806 ms to ~230 ms), added instant SSE/HTTP socket teardown on shutdown, added `scripts/dev-server.js` (`npm run dev:server`) with debounced mtime+size watching, and added stale-backend detection (`__CLIENT_BUILD_TIME__` + `/api/health` `apiCapabilities`).

### Fixed
- **Clean `EADDRINUSE` Error Handling**: Added `server.on('error')` handling in `server.js` so port conflicts exit cleanly with an actionable message instead of an uncaught exception stack trace.
- **Inspector & Validation File Consistency**: Cleaned up stale validated files on relabel/reject/manual-override, guarded Leaflet map instance reuse, and ensured `WhatsAppExtractor.close({ closeContext: false })` preserves Tab 1 while closing Tab 2.

---

## [0.1.0-beta.3] - 2026-12-25

### Added
- **Village-Scope Coordinate Grouping**:
  - Updated `reverseGeocode()` to prioritize official **Village / Desa / Kelurahan** over sub-village labels (`hamlet`, `neighbourhood`, `quarter`) and strip `Desa`, `Kel.`, `Dusun`, and `Blok` prefixes.
  - Added `resolveVillageScopeFolder()` & `haversineMeters()` to merge spelling variants (`Gintung Kidul` = `Gintungkidul`), inherit districts for missing-district matches within `5 km`, and snap slightly offset coordinates within a configurable **Village Snap Radius** (default `500 m`, `0–5000 m` in Settings) into the same `KDKMP_{district}_{village}` folder without ever crossing different official districts.
- **Timestamp-Watermark Rejection (`rejected/` Folder)**:
  - Added `hasTimestampWatermark()` and `movePhotoToRejectedFolder()` (`src/services/photoValidator.js`) plus configurable **Require Timestamp Watermark** (default `true`) and **Rejected Folder Name** (`rejected`) settings.
  - Photos missing a recognizable camera timestamp watermark are marked `rejected`, physically **moved** out of their raw batch folder into `<driveSyncFolder>/rejected/<batchFolder>/` (cleaning empty raw folders and writing `rejected/manifest.json`), kept tracked in SQLite so Watcher never re-downloads them and Disk Sync preserves them, excluded from Google Sheets export by default, and surfaced under `_rejected` in **Validated Folders** and the **Dashboard** donut with manual rescue via **Assign Location**.
- **Configurable Duplicate Photo Action (`duplicateMode`)**:
  - Added **Duplicate Photo Action** in Settings (`Tag with dup_` default vs. `Skip duplicates silently`) backed by `storage.recordDuplicateSkipped()`.
- **Expanded Tests**: Added unit & integration tests for village-scope snapping, timestamp-watermark rejection/relocation, overlapping synthetic album coalescing, and `duplicateMode: 'skip'` (**27 passing tests** across 8 suites).

### Fixed
- **False Album `#slide` Duplicates (`parsers.js` & `mediaViewer.js`)**:
  - Coalesced overlapping WhatsApp Web synthetic `album-<first>-<last>-<count>` slices sharing the same `<first>` or `<last>` message anchor in `mergeChronologicalPhotoPass()`, always keeping the larger superset album.
  - Removed the `+ 4` Media Viewer carousel slide overshoot (`maxSlides = expectedItems`), checked Media Viewer header sender changes on every slide (`slideIdx > 0`) to prevent walking into another sender's album, and added stalled-slide SHA-256 detection.

---

## [0.1.0-beta.2] - 2026-12-25

### Added
- **Interactive Analytics Dashboard & Collapsible Left Sidebar**:
  - Collapsible desktop sidebar (`SidebarNav.tsx`) with mobile drawer support and a compact live watcher/validation/QR status banner (`CompactLiveBanner.tsx`) on secondary views.
  - Lazy-loaded Analytics Dashboard (`client/src/components/dashboard/`) powered by `@mui/x-charts` and `leaflet` (light/dark adaptive tiles): KPI summary cards, Daily Activity line chart, Validation / Sheets / Duplicates pipeline donuts, interactive GPS map with clustered validated pins, District/Village coverage bar chart, Group & Sender breakdown, one-click drill-down to Batches & Validated Folders, and RFC-4180 CSV export (`GET /api/dashboard/coverage.csv`).
  - SQLite aggregation engine (`src/storage/dashboardQueries.js`) and REST router (`src/http/routes/dashboardRoutes.js`, `GET /api/dashboard/stats?range=7d|30d|all&group=...`).
- **Zero-Dependency Structured Rotating Logging & Typed Error Handling**:
  - Added `AppLogger` (`src/utils/logger.js`) with buffered async writes (250 ms flush batching, immediate flush on errors), dual human-readable `data/txt.log` + daily structured `data/logs/app-YYYY-MM-DD.jsonl` output, automatic `5 MB` file rotation, configurable retention pruning (`1–90` days, default `14`), module tags (`watcher`, `whatsapp`, `ocr`, `http`, `storage`, `sheets`, `retry`, `process`), automatic secret redaction (`APP_PASSWORD`, API keys, Bearer tokens, cookies), and ANSI escape-code stripping.
  - Added typed `AppError` hierarchy (`ValidationError`, `AuthError`, `NotFoundError`, `ConflictError`, `ExternalServiceError`, `BrowserError`, `StorageError`), Playwright `Call log:` + ANSI cleanup, and smart `classifyRetryError()` with error categories (`DOM_UNMOUNTED`, `MEDIA_VIEWER`, `TIMEOUT`, `NETWORK`, `BROWSER_CLOSED`, `PERMANENT`), exponential backoff (`15s → 240s`), and automatic `Permanent` status after `maxRetryAttempts` (`src/utils/errors.js`).
  - Added Express request correlation (`X-Request-Id`), `asyncHandler`, structured JSON 404 for unknown `/api/*` paths, central error handler (`src/http/errorMiddleware.js`), and process-level `unhandledRejection` / `uncaughtException` crash log flushers in `server.js`.
  - Added `GET /api/logs/files`, `GET /api/logs/download?format=txt|jsonl&file=...`, and `DELETE /api/retry?mode=all|permanent`.
  - Added global React `ErrorBoundary.tsx`, upgraded `LogsAndRetryPanel.tsx` (text search, module dropdown, level chips, expandable structured details, one-click `.jsonl` & `txt.log` downloads, error category chips, **Clear Permanent** & **Clear All** bulk actions), and **Logging & Retry Policy** controls in Settings (`Log Level`, `Log Retention (days)`, `Max Retry Attempts`).
- **Browser Session Recovery & Boot Options**:
  - Added `POST /api/whatsapp/profile/reset` and **Reset Browser Session** button in Settings to clear local Chromium profiles cleanly without touching SQLite or downloaded photos.
  - Added configurable **Browser Engine** selector (`Auto`, `Playwright Chromium`, `Google Chrome`, `Microsoft Edge`) and optional `autoStartOnBoot` setting.
  - Added **Force Stop** button escape hatch in `TopAppBar` when a browser shutdown takes longer than 5 seconds (`POST /api/watcher/stop` with `{ "force": true }`).
- **Automated Tests**: Added `test/dashboard.test.js`, `test/logging.test.js`, and expanded `test/whatsapp.test.js` & `test/storage.test.js` (**26 passing tests** across 8 suites).

### Changed
- **Native Playwright Launch Order**: Native `auto` mode now prefers bundled **Playwright Chromium** first (with 20s per-channel launch timeout and fallback to Chrome/Edge) instead of system Microsoft Edge, avoiding post-PC-restart Edge hangs.
- **Profile Engine Isolation**: Automatically isolates Playwright Chromium into `wa_profile_chromium/` when an existing `wa_profile/` was created by Microsoft Edge, preventing Chromium profile-format hangs.
- **Disk Reconciliation**: `POST /api/batches/sync` now reports `removedRetries`, `resetValidatedPhotos`, and `skippedUnmounted` alongside removed batches and photos.
- **`.gitignore` Hardening**: Added `data/logs/`, `*.jsonl`, and `wa_profile_*/` so rotated logs and engine-isolated browser profiles are never accidentally committed.

### Fixed
- **Post-Restart Watcher Startup & Stop Lockout**: Fixed Microsoft Edge hanging for 180s on `launchPersistentContext` after PC restart, cleaned stale `SingletonLock` / `lockfile` artifacts before launch, made `launch()` and `goto()` cleanly interruptible on Stop, bounded graceful Stop to 10s with automatic force-close fallback, and added `_activeRunToken` race guards so restarting after Stop always resumes cleanly.
- **Sync Disk Skipping Deleted Group Subfolders**: Fixed `reconcileStateWithDisk()` misidentifying deleted per-group subfolders (e.g. `output_batches/<Group Name>`) inside a mounted `driveSyncFolder` as an unmounted drive.
- **Stale Retry Queue After Folder Deletion**: Deleting a group folder (including retry-only groups with 0 saved batches) or deleting a matching single batch folder now automatically clears stale items from `retry_queue` so the next Watcher scan starts fresh from WhatsApp history.
- **Deleted `validated/` Files & SQLite Sync Metadata**: Deleting a photo copy inside `validated/` now resets its `validationStatus` back to `pending` on Disk Sync (dropping empty Validated Folders), and `_syncAllToDb()` now preserves `error_category`, `retryable`, `next_retry_at`, and null GPS coordinates.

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
