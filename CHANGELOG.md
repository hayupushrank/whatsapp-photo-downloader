# Changelog

All notable changes to **WhatsApp Photo Downloader (`WA Drive Batcher`)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [Unreleased]

---

## [0.2.0-beta.9] - 2026-12-30

### Fixed
- **First-Time Spotlight Tour (`SpotlightTour.tsx`)**: Updated tour targets to match the real sidebar (`nav-batches`, `nav-validation`, `nav-report`, `nav-settings`), included `nav-batches` in Simple Mode, and fixed stale keyboard shortcut `useEffect` deps.
- **Simple Home Deep-Link Routing (`App.tsx`, `ValidationWorkspace.tsx`)**: Clicking Home Step 2 (Browse), Step 3 (Exceptions), and Step 4 (KDMP List) now opens the exact intended sub-view and filter state via `intentNonce`.
- **Local Indonesia Timestamps (`formatters.ts`, `ScanPreviewDialog.tsx`, `KdmpListPage.tsx`)**: Added `formatLocalDateTimeMinute()` so timestamps display in the user's local timezone (WIB/WITA/WIT) instead of raw UTC (`+7/+8h` offset bug).
- **`Perlu Cek Saja` Filter Honesty (`ValidationWorkspace.tsx`)**: Removed the misleading fallback that displayed all photos when a site had 0 exceptions; shows a clear "All clear / zero exceptions" state instead.
- **Validation Workspace Undo Snackbar**: Added 5-second **Undo** snackbar after single-photo approve/reject (`A`/`R` hotkeys or buttons).
- **Silent `Copy Code.gs` & Export Error Handling (`SimpleSettingsView.tsx`, `ReportPage.tsx`, `KdmpExportMenu.tsx`)**: Added spinner/copied/error feedback for `Copy Code.gs`, Retry alert when `ReportPage` fails to load counts (never shows fake `0` rows), and blob `fetch()` download feedback/error handling for `.xlsx`, `.csv`, and `.pdf`.
- **Once-Per-Start Scan Confirmation (`4599dd6`)**: Regular history scans now show `Konfirmasi Foto yang Akan Diunduh` only once after Start (from stopped/`Idle`), auto-downloading remaining groups/rescans until Stopped.

### Changed
- **Safer & Calmer UX**:
  - Added confirmation dialog before enabling `autoDeleteAfterDriveSync` in both Simple & Advanced Settings.
  - Collapsed the setup steps inside first-launch `CloudSetupDialog` by default to reduce intimidation.
  - Kept `Pick Groups` and `Open Output Folder` visible in Simple Mode's TopBar menu, and set clean overlay `zIndex` layering (`FloatingNoticeDock` = `snackbar + 1`).
  - Fixed `Re-sort` tooltip in `KdmpToolbar.tsx`, replaced cryptic `D:`/`W:` badges with clear `Drive N`/`WA N`, fixed `SheetsExportDialog` Settings tab hint (`Settings → System`), and added `#advanced-mode-card` smooth scroll target.
- **Plain-Language EN/ID Polish**: Localized `QrCodeCard` and `GroupPickerDialog` header/QR/filter strings (fixing contradictory QR copy), calmed `DangerZoneSection` wording, and removed raw dev jargon (`node server.js`, `SQLite`) from user-facing banners & settings descriptions.

---

## [0.2.0-beta.8] - 2026-12-30

### Added
- **Auto-Delete Local Files After Successful Drive Sync (`googleSheets.autoDeleteAfterDriveSync`, default `false`)**:
  - Added opt-in warning toggle in **Settings → Google Sheets** and **Simple Settings** (EN + ID).
  - Added `src/services/driveSyncCleanup.js` (`deleteSyncedPhotoLocalFiles()`, `deleteSyncedCollageLocalFiles()`, `pruneEmptyDir()`).
  - Deletes local raw, validated, and KDMP collage files (`collages/` + `validated/<FOLDER>/_combined_<nik>.jpg`) **only** after a confirmed Google Drive URL / upload success — any failed or pending file stays untouched on disk.
  - Prunes empty local folders while preserving SQLite records (`photos`, `hashes`, `processed_messages`, cached `drive_url`) across disk reconciliation so WhatsApp never re-downloads synced photos.
  - Added unit & integration tests in `test/drive-cleanup.test.js`.

### Fixed
- **Preserve Manually Validated KDMP Status on Restart / Re-Sync (`486682b`)**:
  - `applyAutoStatusToSite()` now accepts `respectManualValidation` (default `true` in `recalculateAllKdmpStatuses()`) so startup backfill never reverts manually saved `Done` rows back to `Pending`.
- **Auto-Reopen `Done` → `Pending` Only When Brand-New Photos Arrive (`c4c0fcb`)**:
  - `syncWhatsAppBatchPhotosToKdmp()`, `linkBatchToKdmp()`, and `upsertDriveFolderPhotos()` check `(nik_kdmp, source, source_key)` before upserting: unchanged re-syncs keep `Done` + collage + log history untouched, while `1+` brand-new photos flip `Done` → `Pending`, clear stale collage metadata, preserve existing user notes, and append a `Pending — New photo(s) added (+N)` validation log row.

---

## [0.2.0-beta.7] - 2026-12-30

### Added
- **First-Time Google Drive & Sheets Setup Wizard (`client/src/components/CloudSetupDialog.tsx`)**:
  - Prompts new users once before the Spotlight Product Tour (skips automatically if already dismissed or configured), without blocking startup.
  - Lets users choose between **Google Drive for Desktop App** (`driveSyncMode: 'local_app'`, with official download link `https://www.google.com/drive/download/` and native/web local folder picker) and **Apps Script (Cloud Link / Script)** (`driveSyncMode: 'apps_script'`, with Drive folder link, Web App URL, live **Test Connection**, and 4-step guide with 1-click **Copy `Code.gs`**).
  - Re-openable anytime from **Help (`?`)**, **Settings → Google Sheets**, and **Simple Settings**.
- **Simultaneous Dual Download & Validation Progress (`FloatingNoticeDock.tsx`, `statusBadges.ts`)**:
  - Split progress tracking into `deriveWatcherDownloadDisplay()` and `deriveValidationProgressDisplay()` so validation never masks download progress.
  - Renders separate Download and Validation rows + progress bars in `FloatingNoticeDock` (including on Home/Dashboard) with a Validation **`Stop`** button.
  - Removed the forced jump to `Validated Folders` inside `handleValidatePhotos` so users stay on their current page.
- **Autosave Combined KDMP Collage Inside Each Validated Folder**:
  - `buildAndSaveKdmpCollage()` now saves `_combined_<nik>.jpg` inside `validated/KDKMP_{DISTRICT}_{VILLAGE}/` alongside the master `<driveSyncFolder>/collages/<nik>.jpg` whenever a site is **`Done`** (and `decideKdmpPhotos()` auto-builds it when approvals reach **`Done`**).
  - `syncKdmpPhotosWithValidatedFolder()` and `applyKdmpPhotosDecision()` automatically remove `_combined_<nik>.jpg` when a site moves back to `Pending`/`Waiting`.
- **Modular EN/ID Translation Architecture (`client/src/i18n/messages/`)**:
  - Added modular `cloudAndDialogs.ts`, `validationAndKdmp.ts`, and `dashboardAndSettings.ts` dictionaries merged into `translations.ts` with strict compile-time 1:1 `EN`/`ID` parity.
  - Migrated `CloudSetupDialog`, `ReportPage`, `ScanPreviewDialog`, `DownloadByCaptionDialog`, `FloatingNoticeDock`, `SidebarNav` (removing the `t('common.cancel') === 'Batal'` hack), `AboutUpdatesCard`, `KdmpToolbar`, `KdmpColumnVisibilityPopover`, `KdmpHeaderFilterPopover`, `MiniGpsMap`, `TopAppBar`, and `HelpDialog` to `t('...')`.

### Fixed
- **Missing `REJECTED_FOLDER_KEY` Import (`src/controller/photoAnalysisPipeline.js`)**: Fixed `ReferenceError: REJECTED_FOLDER_KEY is not defined` during `POST /api/validation/run` (`findBatchKopdesReference()`), with regression test in `test/validation.test.js`.
- **Node 22 `node:sqlite` Compatibility (`src/storage/StateStorage.js`)**: Fixed `recordSavedPhoto()` falling back to `existing?.folderName || ''` instead of binding `undefined` `batch.folderName`.
- **Dead Code & Duplicate Cleanup**: Removed unused `src/services/sopConstants.js`, unused local imports (`kdmpRunner.js`, `mediaProcessor.js`, `validationRoutes.js`, `StateStorage.js`), dead wrapper methods `_getMessageKey`/`_saveExtractedPhoto` in `WatcherController.js`, broken `isLoopbackAddress` import in `devConfigRoutes.js`, deduplicated `parseWhatsAppSourceKey` across `storage/kdmp/status.js` and `kdmpValidatedSync.js`, and renamed `formatShortTime` → `formatUtcMinute` in `ScanPreviewDialog.tsx`.

### CI / Docs
- Added `.github/workflows/ci.yml` (Node 22 `npm run build && npm test`), fixed `docker-publish.yml` `enable=${{ contains(github.ref_name, '-') }}` tag expression, and added top status/stack badges in `README.md`.

---

## [0.2.0-beta.6] - 2026-12-29

### Added
- **Unified `Validation` Workspace (`client/src/components/validation/ValidationWorkspace.tsx`)**:
  - Merged **Inspect + Validate + Review** into one viewport-locked workspace (`calc(100vh - 64px)`), eliminating stretched layouts and blank gaps.
  - Defaults to **`Table / Bulk`** (`KdmpListPage`) and remembers your last selected view in `localStorage` (`wa-drive-batcher-validation-view-mode`).
  - 3-column split mode provides KDMP sites queue, dark zoomable photo stage + bottom thumbnail strip with checkboxes & batch Approve/Reject, and collapsible right panel with SOP category + example preview, Village/District autocomplete, live `X/34` progress bar, KDMP site status, Remark, Collage preview, and pinned single-line `Approve (A)` / `Reject (R)`.
- **Dedicated `Report` Hub (`client/src/components/ReportPage.tsx`)**:
  - Focused export page showing live `Total / Done / Pending / Waiting` summary cards, **`Export Done Only`** switch (default on), **Google Sheets**, **Excel (`.xlsx`)**, **CSV**, **PDF Report**, and **Open Validated Folder**.
- **Canonical 5-Step Workflow & `Export Done Only` Toggle**:
  - Added shared `computeRecommendedWorkflowStep()` (`client/src/utils/workflowSteps.ts`) used by both `SimpleHomePage` and `WorkflowPipelineBar` to highlight exactly one next step (`1 → 2 → 3 → 4 → 5`) with 1-click **`Validate Pending`**.
  - Added **`Export Done Only`** switch to `KdmpExportMenu` (`status: 'Done'` for CSV/XLSX/PDF, `onlyValidated: true` for Google Sheets).
- **On-Demand "Download by Caption" & Fast WhatsApp In-Chat Search (`POST /api/watcher/download-by-caption`)**:
  - Added `src/whatsapp/captionMatcher.js` (`any` / `all` / `regex` modes with bidi stripping and forward/backward same-sender burst companion inheritance) and `DownloadByCaptionDialog.tsx`, accessible from Simple Home, Inspector, and Batches.
  - Added `src/whatsapp/inChatSearch.js` to jump straight to matching messages via WhatsApp Web's built-in in-chat Search drawer (falling back to scroll scan only for `regex` or when the search drawer is unavailable).
  - Added live matched-count reporting and **`Stop & Review Found`** (`POST /api/watcher/finish-scan`) so users can stop scanning early and review everything matched so far.
- **Pause After Scan & Confirm Before Download (`Confirming Download`)**:
  - Both regular `Start Watcher` history scans and **Download by Caption** now hold matched items in `ScanPreviewDialog.tsx` (`POST /api/watcher/confirm-download` & `/api/watcher/cancel-download`) so zero files download until the user reviews and confirms selected items (with clean `Stop` unblock).
- **Per-Photo & Batch Approve/Reject in KDMP Detail Modal (`POST /api/kdmp/:nik/photos/decision`)**:
  - Added idempotent `kdmp_photos.review_status` column and enriched `GET /api/kdmp/:nik` with live `validationStatus`, `sopCategory`, `batchId`, `waFilename`, and `reviewNote`.
  - Added checkboxes, status pills (`Approved` / `Rejected` / `Review`), grayed-out rejected cards (kept visible for undo), quick card `✓` / `✕` buttons, sticky batch bar (**Select All**, **Approve (N)**, **Reject (N)**), and lightbox **Approve / Reject** buttons (reusing the right-panel Remark box as the note).
- **KDMP Verify Modal ↔ `validated/` Folder Sync**:
  - Saving **`Done`** (`!skipCollage`) copies linked WhatsApp and Google Drive photos into `validated/KDKMP_{DISTRICT}_{VILLAGE}/` and marks matching WA `photos` rows `validated`; saving **`Pending`** or **`Waiting`** moves previously validated files into `validated/_needs_review/` (removing empty folders) and marks WA rows `needs_review`. Fast inline dropdown edits (`skipCollage: true`) stay instant.
- **Strict 34-Photo SOP Auto-Status (`src/storage/kdmp/status.js`)**:
  - Auto-assigns **`Waiting`** (`0` photos), **`Done`** (all 14 required non-conditional SOP categories meet `minExpectedCount`, totaling 34 approved `validated` photos), or **`Pending`** (unreviewed or missing required quotas), auto-filling short reasons only when empty and never overwriting user-entered notes. Runs after sync/decision and on startup backfill.
- **Auto-Sync New WhatsApp & Drive Photos + Live SSE Table Refresh**:
  - Automatically calls `syncWhatsAppBatchPhotosToKdmp()` on touched batches at the end of `downloadPhotoQueue()`, runs additive startup backfill even when `kdmp_sites` is populated, logs unlinked batches, standardizes Drive folder names via `extractKdmpIdentity()`, emits `kdmp-updated`, and silently refreshes `KdmpListPage` without resetting scroll, page, filters, or active inline edits.
- **Village & District Autocomplete Suggestions (`GET /api/kdmp/locations`)**:
  - Added `<Autocomplete freeSolo>` (`LocationSuggestFields.tsx`) in both Simple and Advanced Inspector views sourced from `kdmp_sites` + `photos`, auto-filling District when a unique Village match is picked.

### Changed
- **Clean Unnumbered 5-Item Sidebar**:
  - Unified both Simple and Advanced modes to **Home · Download · Validation · Report · Settings** (Advanced keeps `Validated Villages` and `Activity & Retries` under System).
- **Simple-Mode Spotlight Tour & Help Copy**:
  - Filtered `SpotlightTour` to skip Advanced-only routes in Simple Mode, added a `KDMP` step, and updated `help.wf.step4.desc` (EN + ID) for right-panel `Approve`/`Reject`, KDMP per-photo/batch review, and non-draggable rows.
- **Inspector Defaults to `Needs Review`**:
  - `InspectorPage.tsx` now defaults to `['needs_review']` (only photos that failed app validation and need manual human approval), keeping all other filters selectable in the dropdown.
- **Inspector Right-Panel Action Footer**:
  - Moved **`Approve`** / **`Reject`** (`whiteSpace: 'nowrap'`, equal `36px` height, `(A)` / `(R)` in tooltips) + `⋮` overflow icon to the bottom of `InspectorDetailPane`, removed the wrapping left-queue footer, and added `pb: 1.5` breathing room in the queue list.

### Fixed
- **Backend State Conflict & Race Fixes**:
  - `syncKdmpPhotosWithValidatedFolder()` skips `rejected` photos during `Done` copy and `Pending`/`Waiting` moves; `buildAndSaveKdmpCollage()` excludes `rejected` photos; `applyKdmpPhotosDecision()` and sync helpers invalidate stale collages.
  - `validateKdmpSite()` and `updateKdmpRecord()` require a non-empty reason/note when manually overriding a site to `Done` before meeting the strict 34-photo SOP quota.
  - `syncSingleInspectorDecisionToKdmp()` keeps rejected WA photos in `kdmp_photos` with `review_status = 'rejected'` (consistent with the KDMP Detail Modal undo flow).
  - Fixed the `autoValidateOnDownload` race in `historyScanner.js` by awaiting `validatePhotos()` before `syncWhatsAppBatchPhotosToKdmp()`.
  - Fixed `handleOpenKdmpSettings()` routing to `'system'` (Google Sheets settings) instead of `'groups'`.
- **Viewport-Lock Layout Fix**:
  - Fixed missing `inspect`/`validation` entries in `App.tsx` viewport-lock logic (`calc(100vh - 64px); overflow: hidden;`).
- **Resilient WhatsApp Web Sidebar Search Box**:
  - Broadened `SELECTORS.sidebarSearchBox` with `<input>` selectors (EN + ID) and added `sidebarSearchTrigger` click retry, `<input>` `inputValue()` clearing, `#pane-side` direct scroll fallback, and `#side` DOM diagnostics on failure.
- **KDMP Status Overwrite & Legacy Migration Restore**:
  - Fixed `syncWhatsAppBatchPhotosToKdmp()` resetting manually edited `Pending`/`Done` rows back to `Waiting` (`&&` → `||`), and passed `{ autoStatus: false }` inside `rebuildLegacyWhatsAppKdmpRows()` so legacy user remarks restore before auto-status runs.
- **Simple Home Centering & Sidebar/Step UI Polish**:
  - Dead-centered `SimpleHomePage` unconditionally with outer flex `justifyContent: 'center'`, removed the `1600px` `<Container>` cap in `App.tsx`, fixed collapsed `SidebarNav` version label (`v0` → `0.2.0`), kept **Step 1** highlighted while scanning/running, and removed the duplicate `Stop` button inside Step 1.

---

## [0.2.0-beta.5] - 2026-12-29

### Added
- **KDMP List Edit & Delete Actions (`PUT /api/kdmp/:nik`, `DELETE /api/kdmp/:nik`)**:
  - Expanded frozen right **Action** column (`116px`) with compact icon-only **Verify**, **Edit**, and **Delete** buttons and hover tooltips.
  - Added full **Edit KDMP** modal (safe transactional NIK renaming re-linking `kdmp_photos` & `kdmp_validation_logs`, Drive folder URL parsing, collision checks) and Delete confirmation dialog protecting original WhatsApp & Google Drive photos.
- **Google Sheets-Smooth TanStack KDMP Datatable & Multi-Format Export**:
  - Upgraded `KdmpListPage` to `@tanstack/react-table` with pointer-based column drag-to-reorder (floating ghost header + blue vertical insertion guide), exact 1:1 cursor-tracking column resize with trailing spacer column & 60fps vertical guide line, persistent row drag-to-reorder (`kdmp_sites.sort_order` + `POST /api/kdmp/reorder`), per-column header filter/sort popovers, column visibility toggle, layout reset, and spreadsheet keyboard navigation (`Arrows`, `Tab`, `Enter`, `Esc`).
  - Added instant **optimistic inline editing** with custom Notion/Sheets-style soft-tinted **`KdmpStatusSelect`** pill dropdown and click-to-edit **Reason / Remark** cell, spinner → checkmark feedback, `skipCollage: true` (`<20ms` saves), and zero row jumping on edit.
  - Added single **Export** dropdown supporting **Google Sheets**, styled **Excel (`.xlsx`)** via `exceljs`, **CSV**, and landscape **PDF** with embedded collage thumbnails via `pdfkit` — all matching active filters.
- **Standardized KDMP NIK & Name Formatting + Auto-Sync**:
  - Automatically syncs every Photo Inspector **Approve / Reject / Needs Review** action into `KDMP List` with lowercase `kdkmp_<desa>_<kecamatan>` NIKs and Title Case `Koperasi Desa <Desa>` / `Koperasi Kelurahan <Kel>` names, blocks phone numbers (`08...`/`628...`), splits mixed-village WhatsApp driver batches per photo, upgrades `kdkmp_<desa>` → `kdkmp_<desa>_<kecamatan>` seamlessly, and runs safe startup migration preserving existing statuses/remarks and CSV/Drive rows.
- **Movable Notification Dock & Relocated Update Controls**:
  - Made `FloatingNoticeDock` draggable (both expanded header and minimized pill, viewport-clamped, `localStorage`-persisted, double-click to reset).
  - Moved `Check Updates` out of `HelpDialog` into a reusable `AboutUpdatesCard` in Settings (Simple & Advanced System tab) plus a quiet clickable version footer in `SidebarNav`.
- **Inspector Layout Ergonomics**:
  - Moved **Approve (A)**, **Reject (R)**, and **`⋯` More Actions** below the left Queue panel (with center fallback when Queue is collapsed) and made the right detail panel collapsible (`localStorage`-persisted).
- **Hidden Developer Runtime Config (`/#/__dev`)**:
  - Added loopback-only `/api/dev/*` endpoints and hidden `/#/__dev` console centralizing core tunables (updater repo/TTLs/timeouts, collage/thumbnail settings, KDMP caps, OCR/geocode/AI timeouts, Sheets chunk size, SSE throttle, log limits) with SQLite persistence, instant runtime reload, reset-to-defaults, and optional passphrase lock.
- **KDMP POD Verification Hub (7,500+ rows · Google Drive Link · Combined Collage · Sheets Export)**:
  - Added indexed SQLite tables `kdmp_sites`, `kdmp_photos`, and `kdmp_validation_logs`, bulk CSV/TSV import, Drive link sync via extended `Code.gs`, and `sharp`-backed combined collage generator.
- **Auto-Update Checker & Zero-Data-Loss Installer Upgrades**:
  - Added `src/services/appUpdater.js` with `releases.atom` fallback on HTTP `403`/`429`, SHA-256 verification, and `/SILENT` zero-data-loss Windows upgrades.
- **Inspector Auto-Hide After Approve / Reject (with Quick Undo)**:
  - Immediately hides reviewed photos from the active queue with an Undo Snackbar.

### Changed
- **Deep Modular Refactor & Performance Upgrades**:
  - Split `src/storage/kdmpQueries.js` into `src/storage/kdmp/{normalize,identity,queries,sync,mutations}.js` + thin facade.
  - Extracted `src/storage/snapshotBuilder.js` (single-pass counters + O(1) hash/message counts + aligned 250-log limit fixing SSE truncation), `src/controller/sseBroadcaster.js`, `src/utils/csv.js`, `src/utils/sharpLoader.js`, and `src/services/sopConstants.js`.
  - Split `KdmpListPage.tsx` into modular hooks/components (`useKdmpTablePrefs`, `useColumnReorder`, `useColumnResize`, `useRowReorder`, `KdmpToolbar`, `KdmpColumnVisibilityPopover`, `KdmpStatusSelect`, `KdmpExportMenu`, `KdmpHeaderFilterPopover`) and extracted `inspectorDraft.ts`.
  - Eliminated O(photos × sites) scans in `matchKdmpByText` via preloaded `buildSiteIndex`, hoisted prepared statements in bulk sync, eliminated duplicate `COUNT(*)` queries in `listKdmpSites`/`listKdmpSitesForExport`, added SQLite indexes (`sort_order`, `(photo_count, status, updated_at)`, `(nik_kdmp, source, sort_order, id)`), and wrapped `KdmpListPage` in `React.memo` with narrow props to stop unnecessary SSE re-renders.
  - Updated in-app **Help & User Guide** (`EN` & `ID`), `README.md`, and `docs/API.md`.
  - **Table Polish**: Autofit full 100% screen width (`ResizeObserver` distributing spare width across Name & Location and Reason / Remark while preserving 1:1 manual edge resizing), removed row dragging (`useRowReorder.ts`), added frozen left `#` row numbering, widened `TERAKHIR VALIDASI` to `176px`, bumped prefs key to `v3`, and added rich MUI hover tooltips for truncated text.

---

## [0.2.0-beta.4] - 2026-12-29

### Added
- **Simple Mode (Default) + Advanced Mode Toggle**:
  - Added `UiModeContext` (`localStorage`-persisted, defaulting to **Simple Mode**) so non-technical users land on a calm, jargon-free 3-step experience while keeping 100% of power features one toggle away.
  - **Calm 3-Step Home Screen** (`SimpleHomePage.tsx`): *(1) Collect Photos*, *(2) Check Photos*, *(3) Open & Share*, with inline WhatsApp QR & live progress bar only when active, plus a quiet 3-number summary strip.
  - **Slim 4-Item Sidebar & Minimal Top Bar**: Simple Mode shows only **Home**, **Review Photos**, **Saved Folders**, and **Settings**, and keeps only the primary Start/Stop button, `ID | EN`, Help (`?`), and Theme toggle in the Top Bar.
  - **Single-Page Simple Settings** (`SimpleSettingsView.tsx`): consolidates WhatsApp Groups, Download Date Range, Save Folder, optional Google Sheets link, and a visible **Advanced Mode** switch (also available in Advanced Settings header to switch back).
  - **Simplified Review Photos Pane**: replaces the 3 technical Inspector tabs in Simple Mode with one clean scrolling view (Photo Category + example viewer, `"X of 34 required photos ready"` progress bar with collapsible checklist, Village & District fields, optional Note); hides raw OCR, Lat/Lng numbers, Doc-1 checkboxes, confidence scores, `Re-Classify SOP`, and `Test Local Photo` unless Advanced Mode is enabled.
  - Added plain-language bilingual (`ID` & `EN`) strings across Simple Mode with zero technical jargon.
- **WhatsApp Download Date Range Filter (Global Default + Per-Group Override)**:
  - Added strict `YYYY-MM-DD` date filtering (`downloadDateFrom` / `downloadDateTo` globally + optional `groups.date_from` / `groups.date_to` SQLite override columns), inclusive local calendar days (`00:00:00` – `23:59:59`).
  - Added reusable `DateRangePresetBar` (`All Dates`, `Today`, `Last 7 Days`, `Last 30 Days`, `Custom`) inside **Settings → Groups & Drive** and **Group Picker**.
  - Added WhatsApp chat date-divider fallback (`TODAY`, `HARI INI`, `YESTERDAY`, `KEMARIN`, localized dates) with safe unknown-date inclusion, 2-step early-stop history scanning, auto-rescan on changed ranges, and live monitoring End Date enforcement.
  - Added `test/dateRange.test.js` (**46 / 46** passing tests).

---

## [0.2.0-beta.3] - 2026-12-28

### Added
- **Multi-select Status filter**: `GET /api/inspector/photos` now accepts a comma-separated `status` list (e.g. `status=pending,needs_review`) and returns the combined matches. The Inspector shows it as a **Status** checklist dropdown with live counts and a one-click clear.
- **Focus Mode in Photo Inspector**: one button hides the queue strip so the photo gets the most space; turning it off restores the previous layout.
- **Floating Notice Dock** (`FloatingNoticeDock.tsx`): a top-right floating card for live download/validation progress, the WhatsApp QR prompt, and the "Backend Server Needs Restart" warning. It takes no page space, minimizes to a small pill, and re-opens only when a new warning arrives.
- **Clickable breadcrumbs** in the Top Bar (`Overview › Section › Sub-context`) covering drilled-down batch/group, active Inspector photo or group, Validated Folders search, and the active Settings tab. Clicking a parent crumb goes back or clears the drill-down.
- **`POST /api/system/open-app`** (loopback only): re-clicking `Start-App.bat` / `start-app.sh` while the server is running now opens or focuses the app in Playwright Tab 1.

### Changed
- **Inspector filter bar is now a single line**: Search, Status checklist, Group, SOP, Reset, counter, Focus, Queue toggle, and `Tools ▾` (Re-Classify SOP, Test Local Photo, Refresh, Auto-advance) replace the previous two-row tabs + filter strip.
- **Larger, less cluttered Photo Inspector**: full-width layout, photo canvas uses 100% of its height (top toolbar and bottom footer replaced by translucent floating info and zoom/rotate pills), slimmer side panels (204 px queue, 336–356 px details), and the decision header reduced to **Approve**, **Reject**, and a `⋯` menu (Re-Analyze, Flag Review).
- **Symmetric full-width Top Bar**: the brand column now matches the sidebar width (244 px / 68 px collapsed), and the watcher status appears once (the duplicate `Running` chip is gone).
- Removed `CompactLiveBanner.tsx` and the inline stale-backend `<Alert>`; both are replaced by the Floating Notice Dock.

### Fixed
- **`Start-App.bat` did not open Playwright**: `cmd.exe` set `WA_OPEN_APP_IN_PLAYWRIGHT` to `"1 "` (trailing space). The variable is now quoted, and also trimmed and normalized in `server.js`. If Playwright can't launch, the app opens in the default browser instead. Covered by a regression test in `test/deployment.test.js`.

---

## [0.2.0-beta.2] - 2026-12-27

### Added
- **Pre-Trained 15-Category SOP Knowledge Seed (`seed/sop_training_samples.json`) & PDF Sample Extractor**:
  - Added pure-Node lossless PDF example extractor (`scripts/extract-pdf-samples.js`, `npm run samples:extract`) that reads page content-stream `(x, y)` coordinates to extract all 37 official SOP example photos (34 required `#01`–`#14` + 3 optional `#15` 3-ply strips) from `DOKUMENTASI_POD_KDMP.pdf` into `samples/` + `manifest.json` (tracked in repo and bundled into Docker & desktop installers), with idempotent `--train` CLIP bootstrapping.
  - Added cached SOP reference endpoints (`GET /api/sop/samples`, `GET /api/sop/samples/:filename?thumb=1`), inline example thumbnail strips + full-resolution dark-stage Lightbox (`SopSampleLightbox.tsx`) inside **Help & User Guide → SOP Reference (34 Photos)**, and a compact **View Example / Lihat Contoh** button beside the SOP Category selector in **Photo Inspector**.
  - Exported privacy-safe 15-category trained CLIP prototype seed (`seed/sop_training_samples.json`, 44 numeric embeddings, zero PII) via `npm run sop:export-seed` (`scripts/packaging/export-sop-seed.js`) and wired it into fresh clones, `Dockerfile`, and Windows/Unix installers.
  - Extended `SopPhotoClassifier.trainFromDirectory()` to support both subfolder (`<dir>/01..15/*.jpg`) and flat prefixed layouts (`<dir>/01_*.jpg`..`15_*.jpg`) with `manifest.json` exclusion & SHA-256 deduplication.
- **Strict 5-Tier Validation Location Priority Waterfall**:
  - Implemented strict location resolution priority in `src/controller/photoAnalysisPipeline.js` & `src/controller/validationRunner.js`: **(1) WhatsApp Caption** → **(2) Watermark Printed Address** → **(3) GPS Reverse Geocode** → **(4a) Kopdes Front Wall Sign** (`KOPERASI MERAH PUTIH / DESA ...`) + **(4b) Same-Batch `#01` Reference Inheritance** → **(5) `_needs_review`**.
  - Sorts `#01_lokasi_kopdes` photos first per batch so earlier sibling photos inherit the Kopdes Front reference; photos resolved via trusted Tier 1 Caption or Tier 4 Kopdes sign/reference without a camera timestamp watermark are validated cleanly with a `+no-watermark` tag instead of being rejected.
- **One-Click Bulk `Re-Classify SOP` (`POST /api/inspector/photos/bulk`)**:
  - Added `action: "reclassify"` + `reclassifyPending: true` to re-run SOP classification across all Pending photos in place, paired with a bilingual **Klasifikasi Ulang SOP / Re-Classify SOP** toolbar button in Photo Inspector.
- **Bilingual `ID | EN` Top Bar Switcher, Help (`?`) Dialog & Interactive 9-Step Spotlight Product Tour**:
  - Added zero-dependency bilingual i18n (`client/src/i18n/`, defaulting to **Bahasa Indonesia (`ID`)**), 3-tab Help dialog (`HelpDialog.tsx`), and 9-step interactive SVG spotlight product tour (`SpotlightTour.tsx`) with first-visit auto-launch and Help replay.
- **Deep Performance Upgrades**:
  - Added `ThumbnailCache` (`src/utils/thumbnailCache.js`, `sharp`-backed LRU resized `?thumb=1` JPEG thumbnails with strong `ETag` + `304 Not Modified`) across batch, validated, and Inspector grids.
  - Upgraded `LocalOcrEngine` to a lazy **multi-worker OCR pool** (`poolSize = 2–3`), eliminated redundant OCR passes (`fullImageScanned` tracking + persisted OCR reuse during bulk Re-Classify & auto-validation), and added bounded parallel batch execution (`3×` for bulk Re-Classify, `2×` OCR/geocode pipelining for Validation with deterministic sequential village snapping).
  - Added 5 new SQLite indexes (`photos.group_name`, `photos.sop_category`, `photos.timestamp`, `photos.reviewed_at`, `batches.group_name`), pushed `queryInspectorPhotos()` filtering & counts into SQL (removing the silent 500-item bulk truncation), added direct O(1) `getRejectedPhotoByFilename()`, throttled SSE `broadcastState()` (150 ms trailing), switched `diskReconciler.js` to async `fsp.access()` on a 15s idle interval, removed duplicate boot `/api/status` fetches, and decoupled Dashboard refetches from unrelated `updatedAt` ticks.
- **Expanded Tests**: Added `test/performance-and-errors.test.js` and expanded `validation.test.js`, `sop.test.js`, and `inspector.test.js` (**43 passing tests** across 12 suites).

### Changed
- **Unified HTTP Error Handling, Timeouts & Logging**:
  - Wired `asyncHandler` and typed `AppError` subclasses (`ValidationError`, `NotFoundError`, `AuthError`) across all 9 HTTP route modules (`src/http/routes/*.js`), guaranteeing uniform `{ ok: false, error, code, requestId }` JSON envelopes, automatic `cleanErrorMessage()` scrubbing, and zero unhandled Express 4 async rejections.
  - Added `AbortSignal.timeout()` guards on Gemini Vision (`30s`), Nominatim / Google Maps / BigDataCloud geocoders (`12s`), Google Apps Script export (`25s`), and frontend `apiRequest` (`30s` default / `5m` long operations + `401` session-expiry redirect).
  - Replaced silent `catch {}` blocks in `StateStorage.seedSopTrainingSamplesIfEmpty()`, `export-sop-seed.js`, `photoAnalysisPipeline.js`, `WatcherController.js` disk sync, and `logger.js` disk flush with structured warnings, and added explicit `{ module }` log tags + level-matched console streams.
- **Codebase Deduplication & Dead-Code Cleanup**:
  - Extracted shared `findBatchKopdesReference()` (`photoAnalysisPipeline.js`) and `writeBufferToRejectedFolder()` (`photoValidator.js`), consolidated numeric coercion via `toFiniteOrNull()` (`StateStorage.js`), removed redundant aliases (`isSubPath`, `normalizeForCompare`) and dead frontend API wrappers (`manualValidatePhoto`, `labelPhotoSop`).

### Fixed
- **`#01 Kopdes Front` CLIP Mislabeling**: Replaced linear zero-shot/few-shot blending in `TrainablePrototypeHead` with modality-calibrated Tip-Adapter exponential kernel fusion (`exp(-16 * (1 - sim))`), added `#08` form footer OCR shortcuts (`SHEET MADE BY`, `APPROVED BY`, `EKSPEDISI / LOGISTICS`) checked before `#01`, added `#01` wall-signage OCR + Stage 2B full-image OCR check, and sharpened `#01` vs `#12` CLIP prompts.
- **`KDKMP_LAUTSULAWESI_UNKNOWN` Geocoding Failure**: Added OCR split-minus latitude recovery (`E-\n4.290032` → `-4.290032`), water-body/ocean name rejection (`isWaterBodyName()`, including poisoned `geocode_cache` bypass), Indonesian southern-hemisphere `-lat` sign-flip recovery, caption location forward-geocoding, and strict no-`UNKNOWN` folder guard (`_needs_review`).
- **Resilient Lazy-Chunk Recovery & Asset 404 Hardening**: Added `Cache-Control: no-store` on `index.html`, strict `404` on missing `/assets/*`, and loop-guarded `lazyWithRetry()` (`client/src/utils/lazyWithRetry.ts`) so open browser tabs seamlessly recover after upgrades.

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
