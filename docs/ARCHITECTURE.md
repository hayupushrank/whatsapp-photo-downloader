# Architecture Overview

## Directory Structure

```text
whatsapp-photo-downloader/
├── server.js                           # Thin HTTP + graceful-shutdown entry point
├── package.json
├── Dockerfile                          # Multi-stage amd64/arm64 build (Node 22 + Chromium + offline OCR)
├── docker-compose.yml                  # Main service + optional rclone Google Drive sync sidecar
├── .env.example                        # Sample Docker environment variables
├── .github/workflows/
│   └── docker-publish.yml              # Automated multi-arch GHCR Docker publish workflow
├── scripts/
│   ├── docker-build-multiarch.sh       # Linux/macOS Docker Buildx helper
│   └── docker-build-multiarch.ps1      # Windows PowerShell Docker Buildx helper
├── src/
│   ├── controller/
│   │   ├── WatcherController.js        # Lifecycle state machine, scan/download/retry loop, live QR & SSE hub
│   │   └── validationRunner.js         # OCR + geocoding photo validation & manual override runner
│   ├── http/
│   │   ├── authMiddleware.js           # Optional APP_PASSWORD cookie/Bearer auth & /api/auth/*
│   │   ├── createApp.js                # Express app assembly, /api/health, static client/dist & SPA fallback
│   │   └── routes/
│   │       ├── watcherRoutes.js        # /api/status, /api/events, /api/settings, /api/watcher/*, /api/retry*, /api/whatsapp/*
│   │       ├── batchesRoutes.js        # /api/batches/*, /api/open-folder
│   │       ├── validationRoutes.js     # /api/validation/*
│   │       ├── sheetsRoutes.js         # /api/sheets/*
│   │       ├── logsRoutes.js           # /api/logs*
│   │       └── fsRoutes.js             # /api/browse-folder, /api/fs/*
│   ├── services/
│   │   ├── batcher.js                  # Folder templates, caption regex, image header parser, exception filters
│   │   ├── driveUploader.js            # Atomic local-disk writer for Google Drive sync folders
│   │   ├── photoValidator.js           # Watermark parser, LocalOcrEngine, Gemini fallback, reverse geocoder, manifest writer
│   │   └── sheetsExporter.js           # Apps Script Web App client & Code.gs generator
│   ├── storage/
│   │   ├── defaults.js                 # Default settings & normalizers
│   │   ├── schema.js                   # SQLite DDL & legacy state.json hydrator
│   │   ├── photoQueries.js             # Joined SQL queries (Sheets export, validation, validated folders, geocode cache)
│   │   ├── diskReconciler.js           # Disk-vs-DB sync, reference pruning, batch deletion
│   │   └── StateStorage.js             # Node built-in node:sqlite (WAL) store + append-only txt.log
│   ├── utils/
│   │   ├── appPaths.js                 # Portable vs OS AppData vs Docker path & runtime env resolver
│   │   ├── pathSafety.js               # Path-traversal containment & allowed image extensions
│   │   └── osDialogs.js                # Native Explorer/Notepad/FolderPicker & FS directory listing
│   └── whatsapp/
│       ├── selectors.js                # WhatsApp Web DOM selectors
│       ├── parsers.js                  # Pure timestamp, album counter, chronological merge & sidebar title parsers
│       ├── scroller.js                 # Unified #main scroll container helpers
│       ├── chatScanner.js              # Category/List tabs, sidebar scanner, visible & full-history message scanner
│       ├── mediaViewer.js              # Single photo & hidden +N album modal/drawer extraction
│       └── WhatsAppExtractor.js        # Playwright coordinator (headless QR capture + native Edge/Chrome fallback)
├── client/                             # React 19 + TypeScript + Vite + MUI v7 + TanStack Table v8
│   └── src/
│       ├── constants/defaults.ts       # Shared frontend defaults & template preview
│       ├── utils/formatters.ts         # Date/time formatting utilities
│       ├── hooks/useWatcherStream.ts   # Auth-gated SSE client with automatic polling fallback
│       └── components/
│           ├── TopAppBar.tsx
│           ├── StatusProgressCard.tsx
│           ├── QrCodeCard.tsx          # Live WhatsApp QR code display & enlarge modal
│           ├── LoginGate.tsx           # Optional APP_PASSWORD sign-in screen
│           ├── BatchesTable.tsx
│           ├── ValidatedFoldersPanel.tsx
│           ├── LogsAndRetryPanel.tsx
│           ├── GroupPickerDialog.tsx
│           ├── SheetsExportDialog.tsx
│           ├── FolderBrowserDialog.tsx
│           ├── SettingsDrawer.tsx
│           └── settings/               # 5 focused SettingsDrawer section components
├── test/                               # Node built-in test runner suites (20 tests)
│   ├── helpers.js
│   ├── batcher.test.js
│   ├── storage.test.js
│   ├── whatsapp.test.js
│   ├── sheets.test.js
│   ├── validation.test.js
│   └── deployment.test.js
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

## Photo Validation Pipeline

```mermaid
flowchart TD
    SRC["Downloaded Photo on Disk"] --> OCR1["Local OCR: Bottom 40% Crop (tesseract.js)"]
    OCR1 -->|No GPS/Address| OCR2["Local OCR: Top 30% Crop"]
    OCR2 -->|No GPS/Address| OCR3["Local OCR: Full-Image Fallback"]
    OCR3 -->|Still empty & Gemini key set| GEM["Optional Gemini Vision Fallback"]
    OCR1 -->|Found GPS| CACHE["Check SQLite geocode_cache (4-decimal grid ~11m)"]
    OCR2 -->|Found GPS| CACHE
    OCR3 -->|Found GPS| CACHE
    GEM -->|Found GPS| CACHE
    CACHE -->|Miss| GEO["Reverse Geocode: Google Maps OR Nominatim + BigDataCloud"]
    GEO --> SAVEGEO["Save to SQLite geocode_cache"]
    CACHE -->|Hit| RESOLVE["Render KDKMP_District_Village"]
    SAVEGEO --> RESOLVE
    OCR1 -->|Printed Address Only| RESOLVE
    RESOLVE -->|Resolved| COPY["Copy to validated/KDKMP_District_Village/ + Write manifest.json"]
    RESOLVE -->|Unresolved| REVIEW["Copy to validated/_needs_review/ for Manual Assignment"]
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
- **Disk Reconciliation**: Runs automatically at startup, before starting a watcher pass, every 5 seconds while at least one SSE dashboard client is connected, and on demand via **Sync with Disk** (`POST /api/batches/sync`). Includes an unmounted-root safety guard (if a parent sync root folder disappears completely, batch records are preserved instead of wiped).
