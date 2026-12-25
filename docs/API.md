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
| `GET` | `/api/health` | Unauthenticated health check (`{ ok, state, inDocker, uptimeSec }`) used by Docker `HEALTHCHECK` and reverse proxies. |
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

---

## Batches & Photos (`batchesRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/batches/sync` | Reconcile SQLite batches, photos, `validated/` copies, and `retry_queue` with disk (returns `removedBatches`, `removedPhotos`, `removedRetries`, `resetValidatedPhotos`, `skippedUnmounted`). |
| `GET` | `/api/batches/:batchId` | Return full batch detail including `photos[]`. |
| `DELETE` | `/api/batches/:batchId` | Remove batch from SQLite and clear matching stale retries. Query/body `deleteFiles=true` (default) also deletes the folder on disk; `false` keeps files on disk. |
| `GET` | `/api/batches/:batchId/photos/:filename` | Stream an image file safely (blocks traversal & non-image extensions; sets `Cache-Control: private, max-age=3600`). |
| `POST` | `/api/open-folder` | Open the root sync folder or a specific batch subfolder (`{ "batchId", "folderName" }`) in the OS file explorer (in Docker, returns `{ ok: true, inDocker: true, path, message }` safely). |

---

## Photo Validation (`validationRoutes.js`)

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/validation/run` | Run OCR + map reverse-geocoding validation. Body: `{ "batchIds": [...], "includeAlreadyValidated": false, "onlyNeedsReview": false }`. |
| `POST` | `/api/validation/stop` | Cancel active validation after the current photo finishes. |
| `GET` | `/api/validation/folders` | List validated folder summaries (`KDKMP_*` and `_needs_review`) and `validatedRoot` path. |
| `GET` | `/api/validation/folders/:folderName` | Return detailed validated photo entries for a validated folder. |
| `GET` | `/api/validation/folders/:folderName/photos/:filename` | Stream a validated photo image safely (`Cache-Control: private, max-age=300`). |
| `POST` | `/api/validation/manual` | Manually assign location (`{ "batchId", "filename", "district", "village", "lat", "lng" }`), move photo to `validated/KDKMP_*`, and rewrite affected `manifest.json` files. |
| `POST` | `/api/validation/open-folder` | Open `validated/` root or a specific subfolder (`{ "folderName" }`) in OS file explorer (returns host-path notice in Docker). |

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
