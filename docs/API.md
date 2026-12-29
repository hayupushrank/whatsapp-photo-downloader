# REST & SSE API Reference

All endpoints are served on `127.0.0.1:3000` by default locally, or `0.0.0.0:3000` inside Docker (configurable via `HOST` and `PORT`).

When `APP_PASSWORD` is configured, all `/api/*` endpoints (including `/api/events`) require either a signed `wa_session` `HttpOnly` cookie (set by `POST /api/auth/login`) or an `Authorization: Bearer <password>` header. `/api/health` and `/api/auth/*` remain accessible without authentication.

Every HTTP response includes an `X-Request-Id` correlation header. Unhandled route errors and unknown `/api/*` paths return structured JSON via `errorMiddleware.js`:

```json
{ "ok": false, "error": "Human-readable message", "code": "VALIDATION_ERROR", "requestId": "req-..." }
```

---

## Health & Authentication (`createApp.js`, `authMiddleware.js`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Unauthenticated health check (`{ ok, state, inDocker, uptimeSec, startedAt, apiCapabilities }`) used by Docker `HEALTHCHECK`, launchers, and stale-backend detection. |
| `GET` | `/api/auth/status` | Returns `{ ok: true, authRequired, authenticated }`. |
| `POST` | `/api/auth/login` | Authenticates `{ "password": "..." }` with timing-safe comparison and sets `wa_session` (`HttpOnly; SameSite=Lax`). |
| `POST` | `/api/auth/logout` | Clears the `wa_session` cookie. |

---

## Dashboard Analytics (`dashboardRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/dashboard/stats` | Aggregated SQLite analytics (`summary`, `dailyActivity`, `validationBreakdown`, `sheetsBreakdown`, `byDistrict`, `byVillage`, `byGroup`, `topSenders`, `mapClusters`). Query params: `range` (`7d`\|`30d`\|`all`), `group` (optional exact group name). |
| `GET` | `/api/dashboard/coverage.csv` | Downloads an RFC-4180 CSV summary of District / Village validated folder coverage matching the optional `range` and `group` filters. |

---

## Watcher & Real-Time Events (`watcherRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Full runtime status (including `qrDataUrl`, `qrUpdatedAt`, `inDocker`, `headless`, `authEnabled`), settings, batch summaries, validated folder summaries, retry queue, logs, and stats. |
| `GET` | `/api/events` | Server-Sent Events stream emitting `snapshot` and `log` events with 20s keepalives. |
| `PUT` | `/api/settings` | Validate and persist partial settings updates to SQLite. |
| `POST` | `/api/watcher/start` | Start monitoring enabled groups, resume from Paused, or launch first-time group discovery when 0 groups are enabled. |
| `POST` | `/api/watcher/pause` | Pause cleanly after finishing the current photo (keeps browser open). |
| `POST` | `/api/watcher/stop` | Stop watcher, clear any active QR data URL, flush SQLite state, and close Playwright browser (pass `{ "force": true }` for immediate force-reset). |
| `POST` | `/api/watcher/rescan` | Queue a fresh full-history scan across all enabled groups. |
| `POST` | `/api/retry` | Retry queued transient failures (skips `Permanent` items unless a specific `{ "id": "<retryId>" }` is given). |
| `DELETE` | `/api/retry` | Bulk clear Retry Queue. Query param `mode=all` (default) or `mode=permanent`. |
| `DELETE` | `/api/retry/:id` | Dismiss a single item from the retry queue. |
| `GET` | `/api/whatsapp/groups` | Scan WhatsApp sidebar titles. Query params: `category` (default `groups`), `launch=true\|1` (open WA if closed). |
| `POST` | `/api/whatsapp/groups/confirm` | Save selected groups (`{ "groupNames": [...], "startMonitoring": true }`) and optionally start monitoring immediately. |
| `POST` | `/api/whatsapp/profile/reset` | Stop watcher and clear local Chromium profile folder (`wa_profile*`) so next start prompts a clean QR scan without touching SQLite or photos. |
| `GET` | `/api/system/factory-reset/preview` | Preview what **Factory Reset** will wipe (batches, photos, folders, profiles) and confirm how many trained SOP samples will be preserved. |
| `POST` | `/api/system/factory-reset` | Wipe runtime photos, custom folders, SQLite user tables, logs, and browser profiles while strictly preserving `sop_training_samples`, `data/models/`, and `data/tessdata/`. |
| `POST` | `/api/system/open-app` | Loopback-only (`127.0.0.1` / `::1`) endpoint used by `Start-App.bat` / `start-app.sh` when the server is already running: opens or focuses the app in Playwright Tab 1, falling back to the default browser if Playwright cannot launch. |
| `GET` | `/api/system/version` | Return current app version, platform, Docker mode, and `isInstalled` flag. |
| `GET` | `/api/system/update-check` | Check GitHub Releases (6h cache, `?force=1` bypass) for a newer release and matching platform installer asset. |
| `POST` | `/api/system/update-install` | Loopback-only (`127.0.0.1` / `::1`) endpoint that downloads the verified HTTPS `Setup.exe`, checks SHA-256 digest, launches `/SILENT`, and exits cleanly for zero-data-loss upgrade. |
| `POST` | `/api/system/shutdown` | Loopback-only (`127.0.0.1` / `::1`) graceful shutdown used by `Stop-App.bat`, `stop-app.sh`, and the Windows System Tray to close Playwright Chromium, flush SQLite, and exit Node cleanly. |

---

## Batches & Photos (`batchesRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/batches/sync` | Reconcile SQLite batches, photos, `validated/` copies, and `retry_queue` with disk (returns `removedBatches`, `removedPhotos`, `removedRetries`, `resetValidatedPhotos`, `skippedUnmounted`). |
| `GET` | `/api/batches/:batchId` | Return full batch detail including `photos[]`. |
| `DELETE` | `/api/batches/:batchId` | Remove batch from SQLite and clear matching stale retries. Query/body `deleteFiles=true` (default) also deletes the folder on disk; `false` keeps files on disk. |
| `GET` | `/api/batches/:batchId/photos/:filename` | Stream an image file safely (blocks traversal & non-image extensions; sets `Cache-Control: private, max-age=3600`). Pass `?thumb=1` (and optional `&w=320`) for a cached resized JPEG thumbnail with strong `ETag` / `304 Not Modified`. |
| `POST` | `/api/open-folder` | Open the root sync folder or a specific batch subfolder (`{ "batchId", "folderName" }`) in the OS file explorer (in Docker, returns `{ ok: true, inDocker: true, path, message }` safely). |

---

## Photo Validation (`validationRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/validation/run` | Run OCR + map reverse-geocoding validation. Body: `{ "batchIds": [...], "includeAlreadyValidated": false, "onlyNeedsReview": false }`. |
| `POST` | `/api/validation/stop` | Cancel active validation after the current photo finishes. |
| `GET` | `/api/validation/folders` | List validated folder summaries (`KDKMP_*` and `_needs_review`) and `validatedRoot` path. |
| `GET` | `/api/validation/folders/:folderName` | Return detailed validated photo entries for a validated folder. |
| `GET` | `/api/validation/folders/:folderName/photos/:filename` | Stream a validated or rejected (`_rejected`) photo image safely (`Cache-Control: private, max-age=300`). Supports `?thumb=1` (& optional `&w=320`) cached resized thumbnails with strong `ETag` / `304 Not Modified`. |
| `POST` | `/api/validation/manual` | Manually assign location (`{ "batchId", "filename", "district", "village", "lat", "lng" }`), move photo to `validated/KDKMP_*`, and rewrite affected `manifest.json` files. |
| `POST` | `/api/validation/open-folder` | Open `validated/` root or a specific subfolder (`{ "folderName" }`) in OS file explorer (returns host-path notice in Docker). |

---

## SOP AI Filter & Training (`sopRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/sop/spec` | Return the 15-category / 34-photo SOP specification (`categories`, `nonSopCategoryId`, `defaultInstruction`), trained sample counts, and local CLIP model status. |
| `GET` | `/api/sop/samples` | Return the catalog of all 37 official SOP reference example photos from `samples/` grouped by category (`available`, `totalFiles`, `samples[]`, `byCategory`) with human-readable `slotLabel`, `url`, and `thumbUrl`. |
| `GET` | `/api/sop/samples/:filename` | Stream an official SOP reference example photo safely (`Cache-Control: public, max-age=86400`). Supports `?thumb=1&w=160` cached resized thumbnails with strong `ETag` / `304 Not Modified`. |
| `GET` | `/api/sop/checklist` | Compute 15-item / 34-photo completeness checklists (`completedRequiredPhotos`, `totalRequiredPhotos`, `photoCompletenessPct`, `missingCategories`, `docAuditWarnings`) for batches and validated folders. |
| `POST` | `/api/sop/label` | Assign or override a photo's SOP category (`{ "batchId", "filename", "categoryId", "trainModel": true }`), rescue rejected photos when labeled as SOP, auto-rename already-validated copies in `validated/`, and retrain the local CLIP prototype head. |
| `POST` | `/api/sop/train-folder` | Batch-import labeled sample photos from either subfolder layout (`<folderPath>/01..15/*.jpg` or `non_sop/`) OR flat prefixed files (`<folderPath>/01_Lokasi_Kopdes_01.jpg`..`15_*.jpg`, honoring optional `manifest.json` `trainEligible: false` exclusions and SHA-256 deduplication). |
| `POST` | `/api/sop/model/warmup` | Pre-load the local ONNX CLIP model into memory and build zero-shot + trained prototypes. |
| `DELETE` | `/api/sop/training-samples` | Clear all learned `sop_training_samples` rows from SQLite and reset the local classifier back to zero-shot defaults. |

---

## Photo Inspector & Dry-Run Tester (`inspectorRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/inspector/photos` | Filterable photo inspection queue with live status badge counts (`all`, `pending`, `validated`, `needs_review`, `rejected`, `doc_warnings`, `unreviewed`). Query params: `status`, `group`, `sopCategory`, `search`, `limit`, `offset`. `status` accepts a single value or a comma-separated multi-select list (e.g. `status=pending,needs_review`) whose matches are combined with OR; omitting it or passing `all` returns every photo. |
| `POST` | `/api/inspector/photos/reanalyze` | Re-run OCR + reverse geocode + SOP classification on a single photo (`{ "batchId", "filename" }`) without moving files on disk. |
| `POST` | `/api/inspector/photos/decision` | Apply an inspection decision (`action: "approve" \| "reject" \| "needs_review"`) with optional District/Village, GPS, SOP category, Document 1 compliance override, review note, and `trainModel`. Automatically copies/renames in `validated/` or moves to `rejected/` and updates `manifest.json`. |
| `POST` | `/api/inspector/photos/bulk` | Bulk action (`approve` \| `reject` \| `needs_review` \| `revalidate` \| `reclassify`) across `{ batchId, filename }` items. When `action: "reclassify"` and `reclassifyPending: true`, re-runs SOP classification across all Pending photos in place (parallel 3× concurrency) without moving files. |
| `POST` | `/api/inspector/test-local` | Pure in-memory dry-run (`{ "imageBase64", "filename" }`, up to `10 MB`) returning predicted verdict, watermark OCR, geocoded folder, SOP category, and Document 1 audit without mutating SQLite or disk. |

---

## Google Sheets Export (`sheetsRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/sheets/script-template` | Return the copy-pasteable Google Apps Script (`Code.gs`) source. |
| `POST` | `/api/sheets/test` | Ping the configured (or overridden) Apps Script Web App URL and verify Drive parent folder access. |
| `POST` | `/api/sheets/export` | Export photos in chunks of 40. Body: `{ "batchIds": [...], "linkMode": "both"\|"drive"\|"local", "includeAlreadyExported": false, "onlyMissingDriveUrl": false }`. |

---

## Activity Logs (`logsRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `DELETE` | `/api/logs` | Clear the in-memory UI activity log list while preserving rotating disk logs (`data/txt.log` & `data/logs/*.jsonl`). |
| `GET` | `/api/logs/files` | List active and rotated log files with sizes and timestamps. |
| `GET` | `/api/logs/download` | Download `data/txt.log` (`?format=txt`), today's structured JSONL (`?format=jsonl`), or a specific rotated file (`?file=<name>`). |
| `POST` | `/api/logs/open` | Open `data/txt.log` detached in the OS text editor (returns host-path notice in Docker). |

---

## Folder Browser (`fsRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/browse-folder` | Trigger native OS folder selection dialog (`{ "initialPath": "..." }`); returns `{ ok: false, fallbackRecommended: true }` automatically in Docker or headless environments. |
| `GET` | `/api/fs/list` | List drives (Windows when `path` is empty) or subdirectories of `path`. |
| `POST` | `/api/fs/mkdir` | Create a new subfolder (`{ "parentPath": "...", "name": "..." }`) with strict path-containment validation. |

---

## KDMP POD Verification Hub (`kdmpRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/kdmp` | Paginated, searchable KDMP table (`search`, `status=all\|Waiting\|Pending\|Done`, `source`, `limit`, `offset`) with live status counts (scales to 7,500+ rows). |
| `GET` | `/api/kdmp/:nik` | Full KDMP record with merged Drive + WhatsApp photos and validation history logs. |
| `POST` | `/api/kdmp/import-csv` | Bulk upsert master KDMP rows from CSV/TSV (`{ "csvText": "..." }`, 10 MB limit). |
| `POST` | `/api/kdmp/import-sheet` | Import master KDMP rows from a Google Sheet tab via Apps Script. |
| `POST` | `/api/kdmp/sync-drive` | Scan a pasted Google Drive folder link via Apps Script (`{ "driveUrl": "..." }`) and index photos into KDMP rows. |
| `POST` | `/api/kdmp/sync-whatsapp` | Auto-match existing WhatsApp batches to KDMP rows (exact `NIK KDMP` first, then village/name). |
| `POST` | `/api/kdmp/link-batch` | Manually link an unmatched WhatsApp batch to a specific `nikKdmp`. |
| `GET` | `/api/kdmp/:nik/photos/:photoId` | Stream a local WA photo or disk-cached Google Drive photo. |
| `GET` | `/api/kdmp/:nik/collage` | Stream the generated combined collage JPEG for a KDMP. |
| `POST` | `/api/kdmp/:nik/collage` | (Re)generate the combined collage JPEG via `sharp` (up to 60 tiles). |
| `POST` | `/api/kdmp/:nik/validate` | Save `{ "status": "Waiting"\|"Pending"\|"Done", "reason": "...", "skipCollage": false }`, record `kdmp_validation_logs`, optionally skip collage regeneration for fast inline table edits, and optionally auto-sync Google Sheets. |
| `POST` | `/api/kdmp/reorder` | Persist manual drag-to-reorder row positions via `{ "orderedNiks": [...], "offset": 0 }` (`sort_order` column). |
| `POST` | `/api/kdmp/export-sheets` | Upload collages to Drive, upsert `KDMP Verification` (`=IMAGE(...)` + `image_url`), and append events to `Validation Log`. Accepts optional `filters`. |
| `GET` | `/api/kdmp/export-csv` | Download an offline UTF-8 CSV export respecting active query/header filters. |
| `GET` | `/api/kdmp/export-xlsx` | Download a styled Excel `.xlsx` workbook (`exceljs`) respecting active filters. |
| `GET` | `/api/kdmp/export-pdf` | Download a landscape A4 PDF report (`pdfkit`) with embedded JPEG collage thumbnails respecting active filters. |

### Hidden Developer Runtime Config *(Loopback Only)*

Accessible exclusively on localhost via `/#/__dev` (never linked in normal UI navigation):

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/dev/status` | Report whether an optional developer passphrase is set and whether the current session token is unlocked. |
| `POST` | `/api/dev/unlock` | Verify developer passphrase and issue a short-lived `x-dev-token`. |
| `GET` | `/api/dev/config` | Return `{ defaults, overrides, effective, schema }` for all core runtime tunables. |
| `PUT` | `/api/dev/config` | Validate and persist runtime config overrides into SQLite (`meta.dev_config_json`) immediately. |
| `POST` | `/api/dev/config/reset` | Clear all overrides and restore code defaults. |
| `PUT` | `/api/dev/passphrase` | Set, update, or clear the optional developer passphrase. |
