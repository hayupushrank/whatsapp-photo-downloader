const fsp = require('fs/promises');
const {
    DEFAULT_MEDIA_FILTERS,
    MAX_LOG_ENTRIES,
    createEmptyState,
    normalizeGroupsList,
    normalizeGoogleSheetsSettings,
    normalizeValidationSettings,
} = require('./defaults');

/**
 * Initialize SQLite pragmas, core tables, and idempotent column migrations.
 */
function initializeSchema(db) {
    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS groups (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            output_folder TEXT NOT NULL DEFAULT '',
            date_from TEXT NOT NULL DEFAULT '',
            date_to TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS batches (
            batch_id TEXT PRIMARY KEY,
            folder_name TEXT NOT NULL,
            group_name TEXT NOT NULL DEFAULT '',
            output_root TEXT,
            sender TEXT NOT NULL DEFAULT '',
            anchor_key TEXT NOT NULL DEFAULT '',
            photo_count INTEGER NOT NULL DEFAULT 0,
            first_timestamp TEXT NOT NULL DEFAULT '',
            last_timestamp TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'Queued',
            sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS photos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            batch_id TEXT NOT NULL REFERENCES batches(batch_id) ON DELETE CASCADE,
            filename TEXT NOT NULL,
            file_path TEXT NOT NULL DEFAULT '',
            group_name TEXT NOT NULL DEFAULT '',
            sender TEXT NOT NULL DEFAULT '',
            sender_name TEXT NOT NULL DEFAULT '',
            sender_number TEXT NOT NULL DEFAULT '',
            timestamp TEXT NOT NULL DEFAULT '',
            downloaded_at TEXT NOT NULL DEFAULT '',
            caption TEXT NOT NULL DEFAULT '',
            sha256 TEXT NOT NULL DEFAULT '',
            message_id TEXT,
            is_duplicate INTEGER NOT NULL DEFAULT 0,
            duplicate_of TEXT,
            drive_url TEXT,
            drive_file_id TEXT,
            sheet_exported_at TEXT,
            sheet_row_key TEXT,
            validation_status TEXT NOT NULL DEFAULT 'pending',
            validated_at TEXT,
            validated_folder TEXT,
            validated_file_path TEXT,
            photo_lat REAL,
            photo_lng REAL,
            photo_accuracy_m REAL,
            photo_captured_at TEXT,
            district TEXT,
            village TEXT,
            regency TEXT,
            province TEXT,
            validation_source TEXT,
            validation_error TEXT,
            ocr_text TEXT,
            UNIQUE(batch_id, filename)
        );

        CREATE INDEX IF NOT EXISTS idx_photos_batch_id ON photos(batch_id);
        CREATE INDEX IF NOT EXISTS idx_photos_sheet_exported ON photos(sheet_exported_at);
        CREATE INDEX IF NOT EXISTS idx_photos_drive_url ON photos(drive_url);

        CREATE TABLE IF NOT EXISTS hashes (
            hash_key TEXT PRIMARY KEY,
            batch_id TEXT,
            group_name TEXT NOT NULL DEFAULT '',
            folder_name TEXT NOT NULL DEFAULT '',
            filename TEXT NOT NULL DEFAULT '',
            sender TEXT NOT NULL DEFAULT '',
            timestamp TEXT NOT NULL DEFAULT '',
            saved_at TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS processed_messages (
            message_id TEXT PRIMARY KEY,
            sha256 TEXT,
            batch_id TEXT,
            folder_name TEXT,
            filename TEXT,
            is_duplicate INTEGER NOT NULL DEFAULT 0,
            album_id TEXT,
            skipped_filtered INTEGER NOT NULL DEFAULT 0,
            reason TEXT,
            group_name TEXT,
            saved_at TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS albums (
            album_id TEXT PRIMARY KEY,
            total_photos INTEGER NOT NULL DEFAULT 0,
            downloaded_count INTEGER NOT NULL DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS retry_queue (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL DEFAULT 'photo',
            message_id TEXT,
            album_id TEXT,
            group_name TEXT NOT NULL DEFAULT '',
            sender TEXT NOT NULL DEFAULT '',
            sender_number TEXT,
            timestamp TEXT NOT NULL DEFAULT '',
            caption TEXT NOT NULL DEFAULT '',
            estimated_count INTEGER NOT NULL DEFAULT 1,
            plus_overlay_count INTEGER NOT NULL DEFAULT 0,
            attempts INTEGER NOT NULL DEFAULT 1,
            last_error TEXT NOT NULL DEFAULT '',
            added_at TEXT NOT NULL DEFAULT '',
            last_attempt_at TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'Queued'
        );

        CREATE TABLE IF NOT EXISTS stats (
            key TEXT PRIMARY KEY,
            value INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS geocode_cache (
            coord_key TEXT PRIMARY KEY,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            district TEXT NOT NULL DEFAULT '',
            village TEXT NOT NULL DEFAULT '',
            regency TEXT NOT NULL DEFAULT '',
            province TEXT NOT NULL DEFAULT '',
            display_name TEXT NOT NULL DEFAULT '',
            provider TEXT NOT NULL DEFAULT '',
            cached_at TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS sop_training_samples (
            id TEXT PRIMARY KEY,
            category_id TEXT NOT NULL,
            embedding_json TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'manual',
            sample_ref TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_sop_training_cat ON sop_training_samples(category_id);

        CREATE TABLE IF NOT EXISTS kdmp_sites (
            nik_kdmp TEXT PRIMARY KEY,
            nama_kdmp TEXT NOT NULL DEFAULT '',
            desa TEXT NOT NULL DEFAULT '',
            kecamatan TEXT NOT NULL DEFAULT '',
            kabupaten TEXT NOT NULL DEFAULT '',
            provinsi TEXT NOT NULL DEFAULT '',
            drive_folder_id TEXT NOT NULL DEFAULT '',
            drive_folder_url TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'Waiting',
            reason TEXT NOT NULL DEFAULT '',
            photo_count INTEGER NOT NULL DEFAULT 0,
            wa_photo_count INTEGER NOT NULL DEFAULT 0,
            drive_photo_count INTEGER NOT NULL DEFAULT 0,
            collage_local_path TEXT NOT NULL DEFAULT '',
            collage_drive_url TEXT NOT NULL DEFAULT '',
            collage_drive_id TEXT NOT NULL DEFAULT '',
            collage_updated_at TEXT,
            last_validated_at TEXT,
            last_exported_at TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_kdmp_sites_status ON kdmp_sites(status);
        CREATE INDEX IF NOT EXISTS idx_kdmp_sites_nama ON kdmp_sites(nama_kdmp);
        CREATE INDEX IF NOT EXISTS idx_kdmp_sites_desa ON kdmp_sites(desa);
        CREATE INDEX IF NOT EXISTS idx_kdmp_sites_kecamatan ON kdmp_sites(kecamatan);
        CREATE INDEX IF NOT EXISTS idx_kdmp_sites_updated ON kdmp_sites(updated_at);
        CREATE INDEX IF NOT EXISTS idx_kdmp_sites_list_order ON kdmp_sites(photo_count, status, updated_at);

        CREATE TABLE IF NOT EXISTS kdmp_photos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nik_kdmp TEXT NOT NULL REFERENCES kdmp_sites(nik_kdmp) ON DELETE CASCADE,
            source TEXT NOT NULL,
            source_key TEXT NOT NULL,
            filename TEXT NOT NULL,
            local_path TEXT NOT NULL DEFAULT '',
            drive_file_id TEXT NOT NULL DEFAULT '',
            drive_url TEXT NOT NULL DEFAULT '',
            mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT '',
            UNIQUE(nik_kdmp, source, source_key)
        );

        CREATE INDEX IF NOT EXISTS idx_kdmp_photos_nik ON kdmp_photos(nik_kdmp);
        CREATE INDEX IF NOT EXISTS idx_kdmp_photos_source ON kdmp_photos(source);
        CREATE INDEX IF NOT EXISTS idx_kdmp_photos_site_source ON kdmp_photos(nik_kdmp, source, sort_order, id);

        CREATE TABLE IF NOT EXISTS kdmp_validation_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nik_kdmp TEXT NOT NULL,
            nama_kdmp TEXT NOT NULL DEFAULT '',
            photo_count INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            collage_drive_url TEXT NOT NULL DEFAULT '',
            validated_at TEXT NOT NULL,
            exported_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_kdmp_val_logs_nik ON kdmp_validation_logs(nik_kdmp);
        CREATE INDEX IF NOT EXISTS idx_kdmp_val_logs_exported ON kdmp_validation_logs(exported_at);
    `);

    // Idempotent ALTER TABLE upgrades for groups date range override columns & kdmp sort_order
    try {
        const kdmpCols = db.prepare('PRAGMA table_info(kdmp_sites)').all();
        if (kdmpCols.length > 0 && !kdmpCols.some((c) => c.name === 'sort_order')) {
            db.exec('ALTER TABLE kdmp_sites ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;');
        }
        db.exec('CREATE INDEX IF NOT EXISTS idx_kdmp_sites_sort_order ON kdmp_sites(sort_order ASC, photo_count DESC);');
        const kdmpPhotoCols = db.prepare('PRAGMA table_info(kdmp_photos)').all();
        if (kdmpPhotoCols.length > 0 && !kdmpPhotoCols.some((c) => c.name === 'review_status')) {
            db.exec("ALTER TABLE kdmp_photos ADD COLUMN review_status TEXT NOT NULL DEFAULT '';");
        }
    } catch {
        // Ignore if table not yet created
    }
    const existingGroupCols = new Set(db.prepare('PRAGMA table_info(groups)').all().map((c) => c.name));
    if (!existingGroupCols.has('date_from')) {
        db.exec("ALTER TABLE groups ADD COLUMN date_from TEXT NOT NULL DEFAULT ''");
    }
    if (!existingGroupCols.has('date_to')) {
        db.exec("ALTER TABLE groups ADD COLUMN date_to TEXT NOT NULL DEFAULT ''");
    }

    // Idempotent ALTER TABLE upgrades for pre-validation wa_foto.db files
    const existingCols = new Set(db.prepare('PRAGMA table_info(photos)').all().map((c) => c.name));
    const optionalColumns = [
        ['sender_name', "TEXT NOT NULL DEFAULT ''"],
        ['sender_number', "TEXT NOT NULL DEFAULT ''"],
        ['downloaded_at', "TEXT NOT NULL DEFAULT ''"],
        ['validation_status', "TEXT NOT NULL DEFAULT 'pending'"],
        ['validated_at', 'TEXT'],
        ['validated_folder', 'TEXT'],
        ['validated_file_path', 'TEXT'],
        ['photo_lat', 'REAL'],
        ['photo_lng', 'REAL'],
        ['photo_accuracy_m', 'REAL'],
        ['photo_captured_at', 'TEXT'],
        ['district', 'TEXT'],
        ['village', 'TEXT'],
        ['regency', 'TEXT'],
        ['province', 'TEXT'],
        ['validation_source', 'TEXT'],
        ['validation_error', 'TEXT'],
        ['ocr_text', 'TEXT'],
        ['sop_category', 'TEXT'],
        ['sop_confidence', 'REAL'],
        ['sop_source', 'TEXT'],
        ['sop_reason', 'TEXT'],
        ['doc_audit_json', 'TEXT'],
        ['reviewed_at', 'TEXT'],
        ['review_note', 'TEXT'],
    ];
    for (const [col, def] of optionalColumns) {
        if (!existingCols.has(col)) {
            db.exec(`ALTER TABLE photos ADD COLUMN ${col} ${def}`);
        }
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_photos_validation_status ON photos(validation_status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_photos_validated_folder ON photos(validated_folder)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_photos_group_name ON photos(group_name)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_photos_sop_category ON photos(sop_category)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_photos_timestamp ON photos(timestamp)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_photos_reviewed_at ON photos(reviewed_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_batches_group_name ON batches(group_name)');

    // Idempotent ALTER TABLE upgrades for smart retry classification columns
    const existingRetryCols = new Set(db.prepare('PRAGMA table_info(retry_queue)').all().map((c) => c.name));
    const retryOptionalCols = [
        ['error_category', "TEXT NOT NULL DEFAULT 'UNKNOWN'"],
        ['retryable', 'INTEGER NOT NULL DEFAULT 1'],
        ['next_retry_at', 'TEXT'],
    ];
    for (const [col, def] of retryOptionalCols) {
        if (!existingRetryCols.has(col)) {
            db.exec(`ALTER TABLE retry_queue ADD COLUMN ${col} ${def}`);
        }
    }
}

async function tryReadJson(filePath) {
    try {
        const raw = await fsp.readFile(filePath, 'utf8');
        if (!raw.trim()) return null;
        return JSON.parse(raw);
    } catch (err) {
        if (err.code !== 'ENOENT') {
            console.error(`[storage] Failed to read ${filePath}:`, err.message);
        }
        return null;
    }
}

/**
 * Hydrate a legacy `state.json` object into the normalized v3 state structure
 * for one-time import into SQLite.
 */
function hydrateLegacyState(raw) {
    const base = createEmptyState();
    const batches = Array.isArray(raw.batches) ? raw.batches : [];
    const totalAcrossBatches = batches.reduce((sum, b) => sum + (Number(b.photoCount) || 0), 0);
    const dupTagged =
        raw.stats?.duplicatesTagged !== undefined
            ? Number(raw.stats.duplicatesTagged) || 0
            : batches.reduce(
                (sum, b) => sum + (Array.isArray(b.photos) ? b.photos.filter((p) => p.isDuplicate).length : 0),
                0
            );

    const rawSettings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    const normalizedGroups = normalizeGroupsList(rawSettings.groups, rawSettings.groupName);
    const firstEnabled = normalizedGroups.find((g) => g.enabled) || normalizedGroups[0];

    const mergedSettings = {
        ...base.settings,
        ...rawSettings,
        groups: normalizedGroups,
        groupName: firstEnabled ? firstEnabled.name : String(rawSettings.groupName || '').trim(),
        mediaFilters: {
            ...DEFAULT_MEDIA_FILTERS,
            ...(rawSettings.mediaFilters && typeof rawSettings.mediaFilters === 'object'
                ? rawSettings.mediaFilters
                : {}),
        },
        googleSheets: normalizeGoogleSheetsSettings(rawSettings.googleSheets),
        validation: normalizeValidationSettings(rawSettings.validation),
    };

    // Sanitize poisoned album records (completed: true with 0 totalPhotos)
    const rawAlbums = raw.albums && typeof raw.albums === 'object' ? raw.albums : {};
    const sanitizedAlbums = {};
    for (const [albumId, rec] of Object.entries(rawAlbums)) {
        if (rec && rec.completed && (!rec.totalPhotos || Number(rec.totalPhotos) <= 0)) {
            continue;
        }
        sanitizedAlbums[albumId] = rec;
    }

    return {
        version: 3,
        settings: mergedSettings,
        hashes: raw.hashes && typeof raw.hashes === 'object' ? raw.hashes : {},
        processedMessageIds:
            raw.processedMessageIds && typeof raw.processedMessageIds === 'object'
                ? raw.processedMessageIds
                : {},
        albums: sanitizedAlbums,
        batches,
        retryQueue: Array.isArray(raw.retryQueue) ? raw.retryQueue : [],
        logs: Array.isArray(raw.logs) ? raw.logs.slice(-MAX_LOG_ENTRIES) : [],
        stats: {
            totalSaved: Math.max(
                Number(raw.stats?.totalSaved) || 0,
                totalAcrossBatches,
                Object.keys(raw.hashes || {}).length
            ),
            duplicatesTagged: dupTagged,
            duplicatesSkipped: Number(raw.stats?.duplicatesSkipped) || 0,
            filteredSkipped: Number(raw.stats?.filteredSkipped) || 0,
            failedCount:
                Number(raw.stats?.failedCount) || (Array.isArray(raw.retryQueue) ? raw.retryQueue.length : 0),
        },
        updatedAt: raw.updatedAt || new Date().toISOString(),
    };
}

module.exports = {
    initializeSchema,
    tryReadJson,
    hydrateLegacyState,
};
