# Architecture Overview

## Directory Structure

```text
whatsapp-photo-downloader/
├── server.js                           # Thin HTTP + 2-tab Playwright + graceful-shutdown entry point
├── package.json
├── Start-App.bat / Stop-App.bat        # One-click Windows 2-tab Playwright launchers
├── Start-App.command / start-app.sh / stop-app.sh  # macOS Finder & Linux launchers
├── Dockerfile                          # Multi-stage amd64/arm64 build (Node 22 + Chromium + offline OCR)
├── docker-compose.yml                  # Main service + optional rclone Google Drive sync sidecar
├── .env.example                        # Sample Docker environment variables
├── .github/workflows/
│   └── docker-publish.yml              # Automated multi-arch GHCR Docker publish workflow
├── samples/
│   ├── 01_Lokasi_Kopdes_01.jpg ... 15_Rangkap_3Ply_Dokumen_03_Biru_WILOG.jpg  # 37 official SOP reference photos (34 required + 3 optional)
│   └── manifest.json                   # Machine-readable sample index (categoryId, page, SHA-256, trainEligible)
├── seed/
│   └── sop_training_samples.json       # Bundled privacy-safe 15-category CLIP prototype seed (44 vectors)
├── scripts/
│   ├── dev-server.js                   # Fast debounced mtime+size auto-restarting dev server
│   ├── extract-pdf-samples.js          # Lossless PDF SOP example extractor (37 images) & idempotent CLIP trainer
│   ├── package-win.js                  # Zero-install Windows Setup.exe & Portable ZIP builder
│   ├── package-unix.js                 # Clean macOS & Linux tarball release builder
│   ├── packaging/
│   │   ├── generate-icon.js            # Zero-dependency multi-res PNG-in-ICO icon generator
│   │   ├── export-sop-seed.js          # Privacy-safe sop_training_samples seed exporter (CLI + packaging hook)
│   │   ├── Launcher.cs                 # Native Windows GUI launcher (Splash + Chromium setup + System Tray)
│   │   └── Installer.cs                # Native no-Admin Windows Setup Wizard (embedded payload.zip)
│   ├── docker-build-multiarch.sh       # Linux/macOS Docker Buildx helper
│   └── docker-build-multiarch.ps1      # Windows PowerShell Docker Buildx helper
├── src/
│   ├── controller/
│   │   ├── WatcherController.js        # Lifecycle state machine, SSE hub & runner coordinator
│   │   ├── historyScanner.js           # Two-phase history scan & multi-group loop runner
│   │   ├── mediaProcessor.js           # Single photo & hidden +N album download/SOP pre-gate processor
│   │   ├── retryRunner.js              # Exponential-backoff retry pass runner
│   │   ├── photoAnalysisPipeline.js    # Shared OCR + Geocode + SOP analysis helper
│   │   ├── validationRunner.js         # Batch OCR + geocoding validation & manual override runner
│   │   ├── inspectorRunner.js          # Photo Inspector queue, decision, bulk & dry-run tester runner
│   │   └── factoryResetRunner.js       # Guardrailed testing factory reset preserving trained SOP knowledge
│   ├── http/
│   │   ├── authMiddleware.js           # Optional APP_PASSWORD cookie/Bearer auth & /api/auth/*
│   │   ├── errorMiddleware.js          # X-Request-Id correlation, asyncHandler & central JSON error handler
│   │   ├── createApp.js                # Express app assembly, /api/health, static client/dist & SPA fallback
│   │   └── routes/
│   │       ├── watcherRoutes.js        # /api/status, /api/events, /api/settings, /api/watcher/*, /api/retry*, /api/whatsapp/*, /api/system/*
│   │       ├── batchesRoutes.js        # /api/batches/*, /api/open-folder
│   │       ├── validationRoutes.js     # /api/validation/*
│   │       ├── sopRoutes.js            # /api/sop/* (15-item/34-photo spec, checklist, labeling & training)
│   │       ├── inspectorRoutes.js      # /api/inspector/* (queue, reanalyze, decisions, bulk & local dry-run)
│   │       ├── sheetsRoutes.js         # /api/sheets/*
│   │       ├── logsRoutes.js           # /api/logs, /api/logs/files, /api/logs/download, /api/logs/open
│   │       ├── fsRoutes.js             # /api/browse-folder, /api/fs/*
│   │       └── dashboardRoutes.js      # /api/dashboard/stats, /api/dashboard/coverage.csv
│   ├── services/
│   │   ├── batcher.js                  # Folder templates, caption regex, image header parser, exception filters
│   │   ├── driveUploader.js            # Atomic local-disk writer for Google Drive sync folders
│   │   ├── geminiClient.js             # Shared Gemini Vision REST client (OCR + SOP + Document 1 audit)
│   │   ├── photoValidator.js           # Watermark parser, LocalOcrEngine, reverse geocoder, SOP auto-renamer & manifest writer
│   │   ├── sopCriteria.js              # 15-category / 34-photo SOP spec, OCR shortcuts & checklist calculator
│   │   ├── sopVisionClassifier.js      # Local ONNX CLIP embedder + TrainablePrototypeHead + hybrid classifier
│   │   └── sheetsExporter.js           # Apps Script Web App client & Code.gs generator
│   ├── storage/
│   │   ├── defaults.js                 # Default settings & normalizers (incl. SOP, logging, retry & browser engine)
│   │   ├── schema.js                   # SQLite DDL, idempotent migrations & legacy state.json hydrator
│   │   ├── photoQueries.js             # Joined SQL queries (Sheets, validation, inspector queue, geocode cache)
│   │   ├── dashboardQueries.js         # SQLite dashboard aggregations, GPS map clusters & CSV coverage builder
│   │   ├── diskReconciler.js           # Mount-aware disk sync, validated/ reset, retry cleanup & batch deletion
│   │   └── StateStorage.js             # Node built-in node:sqlite (WAL) store, SOP seed auto-import & structured logger
│   ├── utils/
│   │   ├── appPaths.js                 # Portable vs OS AppData vs Docker vs WA_APP_ROOT path resolver
│   │   ├── errors.js                   # Typed AppError hierarchy, Playwright ANSI/Call-log cleanup & retry classifier
│   │   ├── logger.js                   # Zero-dependency buffered rotating logger (txt.log + daily .jsonl + redaction)
│   │   ├── pathSafety.js               # Path-traversal containment, dangerous-root guard & allowed image extensions
│   │   ├── thumbnailCache.js           # LRU resized JPEG thumbnail cache (?thumb=1 + strong ETag/304 via sharp)
│   │   └── osDialogs.js                # Native Explorer/Notepad/FolderPicker & FS directory listing
│   └── whatsapp/
│       ├── selectors.js                # WhatsApp Web DOM selectors
│       ├── parsers.js                  # Pure timestamp, album counter, chronological merge & sidebar title parsers
│       ├── scroller.js                 # Unified #main scroll container helpers
│       ├── chatScanner.js              # Category/List tabs, sidebar scanner, visible & full-history message scanner
│       ├── mediaViewer.js              # Single photo & hidden +N album modal/drawer extraction
│       └── WhatsAppExtractor.js        # Lazy-loaded Playwright coordinator (2-tab App+WA mode, lock cleanup, interruptible launch)
├── client/                             # React 19 + TypeScript + Vite + MUI v7 + TanStack Table v8
│   └── src/
│       ├── i18n/                       # Zero-dependency bilingual ID/EN translations & I18nProvider
│       ├── constants/defaults.ts       # Shared frontend defaults, 15-item/34-photo SOP options & filename previews
│       ├── utils/formatters.ts         # Date/time & 24h terminal timestamp formatting utilities
│       ├── utils/statusBadges.ts       # Shared status chip/color helpers
│       ├── utils/lazyWithRetry.ts      # Loop-guarded React.lazy() stale-chunk auto-reload wrapper
│       ├── hooks/useWatcherStream.ts   # Auth-gated SSE client with automatic polling fallback
│       ├── hooks/useLeafletMap.ts      # Reusable adaptive Light/Dark Leaflet map lifecycle hook
│       ├── hooks/useSopSamples.ts      # Session-cached loader for the 37 official SOP example photos
│       └── components/
│           ├── ErrorBoundary.tsx       # Global React render crash boundary with recovery actions
│           ├── TopAppBar.tsx           # Context-aware header with Watcher controls, ID|EN switcher, Help (?) & theme toggle
│           ├── HelpDialog.tsx          # 3-tab bilingual Help dialog (Workflow, Shortcuts, 34-Photo Visual SOP Reference)
│           ├── SopSampleLightbox.tsx   # Full-resolution dark-stage Lightbox & filmstrip for official SOP example photos
│           ├── SpotlightTour.tsx       # Interactive 9-step SVG cutout spotlight product tour & coach marks
│           ├── SidebarNav.tsx          # Pipeline-grouped collapsible left navigation sidebar
│           ├── CompactLiveBanner.tsx   # Compact watcher/validation/QR status bar for secondary views
│           ├── StatusProgressCard.tsx
│           ├── SopChecklistBanner.tsx  # 34-photo / 14-item SOP completeness banner
│           ├── QrCodeCard.tsx          # Live WhatsApp QR code display & enlarge modal
│           ├── LoginGate.tsx           # Optional APP_PASSWORD sign-in screen
│           ├── BatchesTable.tsx
│           ├── ValidatedFoldersPanel.tsx
│           ├── LogsAndRetryPanel.tsx   # Full-screen dark ANSI Terminal Log + sticky-header Retry Queue
│           ├── GroupPickerDialog.tsx
│           ├── SheetsExportDialog.tsx
│           ├── FolderBrowserDialog.tsx
│           ├── dashboard/              # Lazy-loaded Analytics Dashboard + WorkflowPipelineBar + Leaflet GPS Map
│           ├── inspector/              # Lazy-loaded Zero-Scroll Photo Inspector, Canvas, MiniGpsMap & Local Tester
│           └── settings/               # Lazy-loaded 5-tab SettingsPage (Groups, Naming, Validation, SOP AI, System & Danger Zone)
├── test/                               # Node built-in test runner suites (43 tests across 12 suites)
│   ├── helpers.js
│   ├── batcher.test.js
│   ├── storage.test.js
│   ├── whatsapp.test.js
│   ├── sheets.test.js
│   ├── validation.test.js
│   ├── deployment.test.js
│   ├── dashboard.test.js
│   ├── logging.test.js
│   ├── sop.test.js
│   ├── inspector.test.js
│   ├── factoryReset.test.js
│   └── performance-and-errors.test.js
└── docs/                               # Architecture, API reference, Docker & Google Sheets guides
```

---

## System Data Flow

```mermaid
flowchart LR
    WA["WhatsApp Web (Playwright Chromium)"] --> EXT["WhatsAppExtractor (src/whatsapp/)"]
    EXT --> CTRL["WatcherController (src/controller/)"]
    CTRL --> FILT["BatchManager & Media Filters (src/services/batcher.js)"]
    FILT --> DISK["LocalDriveSyncUploader (output_batches/)"]
    CTRL --> DB["StateStorage (data/wa_foto.db + data/txt.log)"]
    CTRL --> VAL["validationRunner + photoValidator (OCR + Map Geocode)"]
    VAL --> VALDISK["Validated Folders (validated/KDKMP_District_Village/)"]
    DB --> SHEETS["sheetsExporter (Apps Script Web App)"]
    CTRL --> HTTP["Express REST + SSE (src/http/)"]
    HTTP <--> UI["React + MUI + TanStack Table (127.0.0.1:3000)"]
```

---

## Photo Validation Pipeline (Strict 5-Tier Location Priority)

```mermaid
flowchart TD
    SRC["Downloaded Photo (#01 Kopdes Front First per Batch)"] --> OCR["Multi-Worker OCR Pool (Reuses Persisted OCR or Bottom/Top/Full Scan + Optional Gemini)"]
    OCR --> T1{"Tier 1: WhatsApp Caption Location?"}
    T1 -->|Yes| RES["Resolve Village Scope + Fill Missing District via GPS/Forward Geocode"]
    T1 -->|No| T2{"Tier 2: Watermark Printed Address?"}
    T2 -->|Yes| RES
    T2 -->|No| T3{"Tier 3: Watermark GPS?"}
    T3 -->|Yes| GEO["Reverse Geocode (Split-Minus + Ocean Guard + Indonesian -Lat Flip + SQLite Cache)"]
    GEO --> RES
    T3 -->|No| T4A{"Tier 4a: Kopdes Front Wall Sign?"}
    T4A -->|Yes| FWD["Forward Geocode Kopdes Sign + Seed Batch Ref"]
    FWD --> RES
    T4A -->|No| T4B{"Tier 4b: Same-Batch #01 Reference?"}
    T4B -->|Yes| RES
    T4B -->|No| TS{"Has Timestamp Watermark?"}
    TS -->|Yes| REVIEW["Copy to validated/_needs_review/"]
    TS -->|No| REJECT["Move to rejected/<batchFolder>/"]
    RES --> COPY["Copy & Auto-Rename to validated/KDKMP_District_Village/ (+no-watermark if unwatermarked trusted tier) + manifest.json"]
```

---

## SQLite Schema (`data/wa_foto.db`)

```mermaid
erDiagram
    meta {
        TEXT key PK
        TEXT value
    }
    batches {
        TEXT batch_id PK
        TEXT folder_name
        TEXT group_name
        TEXT output_root
        TEXT sender
        TEXT anchor_key
        INTEGER photo_count
        TEXT first_timestamp
        TEXT last_timestamp
        TEXT status
        INTEGER sort_order
    }
    photos {
        INTEGER id PK
        TEXT batch_id FK
        TEXT filename
        TEXT file_path
        TEXT sender
        TEXT sender_name
        TEXT sender_number
        TEXT timestamp
        TEXT downloaded_at
        TEXT caption
        TEXT sha256
        TEXT message_id
        INTEGER is_duplicate
        TEXT duplicate_of
        TEXT drive_url
        TEXT drive_file_id
        TEXT sheet_exported_at
        TEXT sheet_row_key
        TEXT validation_status
        TEXT validated_at
        TEXT validated_folder
        TEXT validated_file_path
        REAL photo_lat
        REAL photo_lng
        REAL photo_accuracy_m
        TEXT photo_captured_at
        TEXT district
        TEXT village
        TEXT regency
        TEXT province
        TEXT validation_source
        TEXT validation_error
        TEXT ocr_text
        TEXT sop_category
        REAL sop_confidence
        TEXT sop_source
        TEXT sop_reason
        TEXT doc_audit_json
        TEXT reviewed_at
        TEXT review_note
    }
    sop_training_samples {
        TEXT id PK
        TEXT category_id
        TEXT embedding_json
        TEXT source
        TEXT sample_ref
        TEXT created_at
    }
    hashes {
        TEXT hash_key PK
        TEXT sha256
        TEXT group_name
        TEXT batch_id
        TEXT folder_name
        TEXT filename
        TEXT saved_at
    }
    processed_messages {
        TEXT message_id PK
        TEXT batch_id
        TEXT filename
        TEXT album_id
        INTEGER skipped_filtered
        TEXT reason
        TEXT group_name
        TEXT saved_at
    }
    albums {
        TEXT album_id PK
        INTEGER total_photos
        INTEGER downloaded_count
        INTEGER completed
        TEXT updated_at
    }
    retry_queue {
        TEXT id PK
        TEXT kind
        TEXT message_id
        TEXT album_id
        TEXT group_name
        TEXT sender
        TEXT sender_number
        TEXT timestamp
        TEXT caption
        INTEGER estimated_count
        INTEGER plus_overlay_count
        INTEGER attempts
        TEXT last_error
        TEXT error_category
        INTEGER retryable
        TEXT next_retry_at
        TEXT added_at
        TEXT last_attempt_at
        TEXT status
    }
    geocode_cache {
        TEXT coord_key PK
        REAL lat
        REAL lng
        TEXT district
        TEXT village
        TEXT regency
        TEXT province
        TEXT display_name
        TEXT provider
        TEXT cached_at
    }
    batches ||--o{ photos : "has many (ON DELETE CASCADE)"
```

---

## Real-Time Updates, Live QR & Portable Runtime

- **SSE (`GET /api/events`)**: Pushes `snapshot` events on every state transition/progress/QR update and `log` events on every activity line, with a 20-second keepalive heartbeat. The frontend `useWatcherStream` hook gates connection on authentication and falls back seamlessly to 3-second polling of `GET /api/status` if SSE drops.
- **Headless QR Streaming**: When WhatsApp Web displays a QR code, `WhatsAppExtractor.waitForLogin()` captures a PNG screenshot every ~5 seconds and streams `runtime.qrDataUrl` to `QrCodeCard.tsx`, clearing it immediately once `#pane-side` loads.
- **Portable vs AppData vs Docker Paths (`src/utils/appPaths.js`)**: Resolves runtime directories in priority order: explicit `WA_*` env vars → portable current directory (if writable) → OS per-user AppData fallback (`%LOCALAPPDATA%` / `~/Library/Application Support` / `~/.local/share`).
- **Mount-Aware Disk Reconciliation (`src/storage/diskReconciler.js`)**: Runs automatically at startup, before starting a watcher pass, every 5 seconds while at least one SSE dashboard client is connected, and on demand via **Sync with Disk** (`POST /api/batches/sync`). Distinguishes deleted per-group subfolders inside a mounted `driveSyncFolder` from a disconnected external/Google Drive, automatically clears stale `retry_queue` entries for deleted group folders (including retry-only groups) and matching single-batch deletes, and resets missing `validated/` photo copies back to `pending`.
- **Structured Rotating Logging & Error Handling (`src/utils/logger.js`, `src/utils/errors.js`, `src/http/errorMiddleware.js`)**: Writes buffered, secret-redacted, ANSI-stripped logs to both `data/txt.log` and daily `data/logs/app-YYYY-MM-DD.jsonl` with `5 MB` rotation and configurable retention pruning. All `/api/*` requests carry an `X-Request-Id` header and return consistent `{ ok: false, error, code, requestId }` JSON on errors.
