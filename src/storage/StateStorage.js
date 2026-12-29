const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const { getDefaultPaths, resolveAppInstallDir } = require('../utils/appPaths');
const { AppLogger, normalizeLogLevel } = require('../utils/logger');
const { cleanErrorMessage, classifyRetryError } = require('../utils/errors');
const {
    DEFAULT_MEDIA_FILTERS,
    DEFAULT_GOOGLE_SHEETS_SETTINGS,
    DEFAULT_VALIDATION_SETTINGS,
    DEFAULT_SOP_FILTER_SETTINGS,
    DEFAULT_SETTINGS,
    MAX_LOG_ENTRIES,
    createEmptyState,
    normalizeGroupsList,
    normalizeGoogleSheetsSettings,
    normalizeValidationSettings,
    normalizeSopFilterSettings,
    makePhotoRowKey,
} = require('./defaults');
const { normalizeDateOnlyString } = require('../whatsapp/parsers');
const { computeFolderSopChecklist } = require('../services/sopCriteria');
const { initializeSchema, tryReadJson, hydrateLegacyState } = require('./schema');
const {
    queryPhotosForSheetExport,
    queryPhotosForValidation,
    queryValidatedFolderPhotos,
    queryValidatedFolderSummaries,
    queryInspectorPhotos,
    queryRejectedPhotoByFilename,
    getCachedGeocode,
    saveCachedGeocode,
} = require('./photoQueries');
const { queryDashboardStats } = require('./dashboardQueries');
const {
    resolveBatchDirectory,
    reconcileStateWithDisk,
    deleteBatchFromStorage,
} = require('./diskReconciler');

function toFiniteOrNull(val) {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
}

/**
 * SQLite-backed state store (Node built-in `node:sqlite` DatabaseSync, WAL mode)
 * with automatic one-time migration from legacy `data/state.json` and continuous
 * append-only activity log persistence to `data/txt.log`.
 */
class StateStorage {
    constructor(storagePath = getDefaultPaths().dbPath, options = {}) {
        const resolvedInput = path.resolve(storagePath);
        if (/\.json$/i.test(resolvedInput)) {
            this.legacyJsonPath = resolvedInput;
            this.dbPath = resolvedInput.replace(/\.json$/i, '.db');
        } else {
            this.dbPath = resolvedInput;
            this.legacyJsonPath = options.legacyJsonPath
                ? path.resolve(options.legacyJsonPath)
                : path.join(path.dirname(this.dbPath), 'state.json');
        }
        this.backupFilePath = `${this.legacyJsonPath}.bak`;
        this.logFilePath = options.logFilePath
            ? path.resolve(options.logFilePath)
            : path.join(path.dirname(this.dbPath), 'txt.log');
        this.sopSeedFilePath =
            options.sopSeedFilePath !== undefined
                ? options.sopSeedFilePath
                    ? path.resolve(options.sopSeedFilePath)
                    : null
                : path.join(resolveAppInstallDir(), 'seed', 'sop_training_samples.json');

        this.db = null;
        this.state = createEmptyState();
        this._closed = false;
        this.logger = new AppLogger({
            logFilePath: this.logFilePath,
            echoToConsole: false,
            ...(options.loggerOptions || {}),
        });
    }

    getLogFilePath() {
        return this.logFilePath;
    }

    async init() {
        await fsp.mkdir(path.dirname(this.dbPath), { recursive: true });
        await fsp.mkdir(path.dirname(this.logFilePath), { recursive: true });

        this._openDatabase();

        const schemaInitialized = this._getMeta('initialized_v3') === '1';

        if (!schemaInitialized) {
            const loaded = await tryReadJson(this.legacyJsonPath);
            if (loaded) {
                this.state = hydrateLegacyState(loaded);
                this._backfillPhotoFilePaths();
                this._syncAllToDb();
                this._setMeta('initialized_v3', '1');
                try {
                    const migratedBak = `${this.legacyJsonPath}.migrated.bak`;
                    if (!fs.existsSync(migratedBak)) {
                        await fsp.copyFile(this.legacyJsonPath, migratedBak);
                    }
                } catch {
                    // Best-effort backup
                }
                this.addLog('info', `Migrated legacy JSON state into SQLite (${path.basename(this.dbPath)}).`);
                return this.state;
            }

            const backup = await tryReadJson(this.backupFilePath);
            if (backup) {
                this.state = hydrateLegacyState(backup);
                this._backfillPhotoFilePaths();
                this._syncAllToDb();
                this._setMeta('initialized_v3', '1');
                this.addLog('warn', 'Primary state.json was unreadable; recovered from state.json.bak into SQLite.');
                return this.state;
            }

            this.state = createEmptyState();
            this._syncAllToDb();
            this._setMeta('initialized_v3', '1');
            this.seedSopTrainingSamplesIfEmpty();
            return this.state;
        }

        this._loadFromDb();
        this.seedSopTrainingSamplesIfEmpty();
        this.logger.configure({
            level: this.state.settings.logLevel,
            retentionDays: this.state.settings.logRetentionDays,
        });
        return this.state;
    }

    /**
     * Auto-seed bundled SOP visual training prototypes into an empty SQLite table on first boot.
     * Strictly no-op if samples already exist or if no seed file is bundled.
     */
    seedSopTrainingSamplesIfEmpty(seedFilePath = this.sopSeedFilePath) {
        if (!this.db || !seedFilePath) return 0;
        try {
            if (!fs.existsSync(seedFilePath)) return 0;
            const existingRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM sop_training_samples').get();
            if ((Number(existingRow?.cnt) || 0) > 0) return 0;

            const raw = fs.readFileSync(seedFilePath, 'utf8');
            const parsed = JSON.parse(raw);
            const samples = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.samples) ? parsed.samples : [];
            if (samples.length === 0) return 0;

            let inserted = 0;
            const now = new Date().toISOString();
            this._runTransaction(() => {
                const stmt = this.db.prepare(
                    `INSERT OR IGNORE INTO sop_training_samples (id, category_id, embedding_json, source, sample_ref, created_at)
                     VALUES (?, ?, ?, ?, ?, ?)`
                );
                for (const item of samples) {
                    const categoryId = String(item?.categoryId || '').trim();
                    const emb = Array.isArray(item?.embedding) ? item.embedding : null;
                    if (!categoryId || !emb || emb.length === 0) continue;
                    const rounded = emb.map((v) => Math.round(Number(v) * 1e6) / 1e6);
                    const id = String(item?.id || `seed-${crypto.randomBytes(6).toString('hex')}`);
                    const source = String(item?.source || 'seeded');
                    const createdAt = String(item?.createdAt || now);
                    stmt.run(id, categoryId, JSON.stringify(rounded), source, 'bundled-seed', createdAt);
                    inserted += 1;
                }
                if (inserted > 0) {
                    this._setMeta('updatedAt', now);
                }
            });

            if (inserted > 0) {
                this.addLog(
                    'info',
                    `Loaded ${inserted} bundled SOP training prototype(s) into local knowledge base.`,
                    null,
                    { module: 'storage' }
                );
            }
            return inserted;
        } catch (err) {
            this.addLog(
                'warn',
                `Failed to load bundled SOP seed (${seedFilePath}): ${err?.message || err}`,
                null,
                { module: 'storage' }
            );
            return 0;
        }
    }

    _openDatabase() {
        if (this.db) return;
        this.db = new DatabaseSync(this.dbPath);
        initializeSchema(this.db);
    }

    close() {
        this._closed = true;
        if (this.logger) {
            if (this.logger._flushTimer) {
                clearTimeout(this.logger._flushTimer);
                this.logger._flushTimer = null;
            }
            this.logger._closed = true;
        }
        if (this.db) {
            try {
                this.db.close();
            } catch {
                // Ignore if already closed
            }
            this.db = null;
        }
    }

    _getMeta(key) {
        if (!this.db) return null;
        const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
        return row ? row.value : null;
    }

    _setMeta(key, value) {
        if (!this.db) return;
        this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));
    }

    _runTransaction(fn) {
        if (!this.db) return;
        this.db.exec('BEGIN IMMEDIATE');
        try {
            fn();
            this.db.exec('COMMIT');
        } catch (err) {
            try {
                this.db.exec('ROLLBACK');
            } catch {
                // Ignore rollback failure
            }
            throw err;
        }
    }

    _resolvePhotoFilePath(batch, filename) {
        if (!batch || !filename) return '';
        const root = batch.outputRoot || this.state.settings.driveSyncFolder;
        return path.resolve(root, batch.folderName, filename);
    }

    _backfillPhotoFilePaths() {
        for (const batch of this.state.batches) {
            if (!Array.isArray(batch.photos)) batch.photos = [];
            for (const photo of batch.photos) {
                if (!photo.filePath) {
                    photo.filePath = this._resolvePhotoFilePath(batch, photo.filename);
                }
                if (!photo.sheetRowKey) {
                    photo.sheetRowKey = makePhotoRowKey(batch.batchId, photo.filename);
                }
            }
        }
    }

    _writeSettingsAndGroupsInTx() {
        const upsertSetting = this.db.prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)');
        const settingsCopy = { ...this.state.settings };
        delete settingsCopy.groups;
        for (const [k, v] of Object.entries(settingsCopy)) {
            upsertSetting.run(k, JSON.stringify(v));
        }

        this.db.exec('DELETE FROM groups');
        const insertGroup = this.db.prepare(
            'INSERT INTO groups (id, name, enabled, output_folder, date_from, date_to, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        const groups = Array.isArray(this.state.settings.groups) ? this.state.settings.groups : [];
        groups.forEach((g, idx) => {
            insertGroup.run(
                g.id,
                g.name,
                g.enabled ? 1 : 0,
                g.outputFolder || '',
                normalizeDateOnlyString(g.dateFrom),
                normalizeDateOnlyString(g.dateTo),
                idx
            );
        });
    }

    _writeStatsInTx() {
        const upsertStat = this.db.prepare('INSERT OR REPLACE INTO stats (key, value) VALUES (?, ?)');
        const s = this.state.stats || {};
        upsertStat.run('totalSaved', Number(s.totalSaved) || 0);
        upsertStat.run('duplicatesTagged', Number(s.duplicatesTagged) || 0);
        upsertStat.run('duplicatesSkipped', Number(s.duplicatesSkipped) || 0);
        upsertStat.run('filteredSkipped', Number(s.filteredSkipped) || 0);
        upsertStat.run('failedCount', Number(s.failedCount) || 0);
    }

    _syncAllToDb() {
        if (!this.db) return;
        this.state.updatedAt = new Date().toISOString();
        this._runTransaction(() => {
            this._writeSettingsAndGroupsInTx();
            this._writeStatsInTx();
            this._setMeta('updatedAt', this.state.updatedAt);

            this.db.exec('DELETE FROM photos');
            this.db.exec('DELETE FROM batches');

            const insertBatch = this.db.prepare(`
                INSERT INTO batches (
                    batch_id, folder_name, group_name, output_root, sender,
                    anchor_key, photo_count, first_timestamp, last_timestamp, status, sort_order
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            const insertPhoto = this.db.prepare(`
                INSERT OR REPLACE INTO photos (
                    batch_id, filename, file_path, group_name, sender, sender_name, sender_number,
                    timestamp, downloaded_at, caption, sha256, message_id, is_duplicate, duplicate_of,
                    drive_url, drive_file_id, sheet_exported_at, sheet_row_key,
                    validation_status, validated_at, validated_folder, validated_file_path,
                    photo_lat, photo_lng, photo_accuracy_m, photo_captured_at,
                    district, village, regency, province, validation_source, validation_error, ocr_text,
                    sop_category, sop_confidence, sop_source, sop_reason, doc_audit_json,
                    reviewed_at, review_note
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                )
            `);

            this.state.batches.forEach((b, idx) => {
                const photos = Array.isArray(b.photos) ? b.photos : [];
                insertBatch.run(
                    b.batchId,
                    b.folderName,
                    b.groupName || '',
                    b.outputRoot || null,
                    b.sender || '',
                    b.anchorKey || '',
                    Number(b.photoCount) || photos.length,
                    b.firstTimestamp || '',
                    b.lastTimestamp || '',
                    b.status || 'Queued',
                    idx
                );
                for (const p of photos) {
                    const filePath = p.filePath || this._resolvePhotoFilePath(b, p.filename);
                    insertPhoto.run(
                        b.batchId,
                        p.filename,
                        filePath,
                        p.groupName || b.groupName || '',
                        p.sender || b.sender || '',
                        p.senderName || '',
                        p.senderNumber || '',
                        p.timestamp || '',
                        p.downloadedAt || '',
                        p.caption || '',
                        p.sha256 || '',
                        p.messageId || null,
                        p.isDuplicate ? 1 : 0,
                        p.duplicateOf || null,
                        p.driveUrl || null,
                        p.driveFileId || null,
                        p.sheetExportedAt || null,
                        p.sheetRowKey || makePhotoRowKey(b.batchId, p.filename),
                        p.validationStatus || 'pending',
                        p.validatedAt || null,
                        p.validatedFolder || null,
                        p.validatedFilePath || null,
                        toFiniteOrNull(p.photoLat),
                        toFiniteOrNull(p.photoLng),
                        toFiniteOrNull(p.photoAccuracyM),
                        p.photoCapturedAt || null,
                        p.district || null,
                        p.village || null,
                        p.regency || null,
                        p.province || null,
                        p.validationSource || null,
                        p.validationError || null,
                        p.ocrText || null,
                        p.sopCategory || null,
                        toFiniteOrNull(p.sopConfidence),
                        p.sopSource || null,
                        p.sopReason || null,
                        p.docAudit ? JSON.stringify(p.docAudit) : null,
                        p.reviewedAt || null,
                        p.reviewNote || null
                    );
                }
            });

            this.db.exec('DELETE FROM hashes');
            const insertHash = this.db.prepare(`
                INSERT INTO hashes (
                    hash_key, batch_id, group_name, folder_name, filename, sender, timestamp, saved_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const [hashKey, rec] of Object.entries(this.state.hashes || {})) {
                if (!rec) continue;
                insertHash.run(
                    hashKey,
                    rec.batchId || null,
                    rec.groupName || '',
                    rec.folderName || '',
                    rec.filename || '',
                    rec.sender || '',
                    rec.timestamp || '',
                    rec.savedAt || ''
                );
            }

            this.db.exec('DELETE FROM processed_messages');
            const insertProc = this.db.prepare(`
                INSERT INTO processed_messages (
                    message_id, sha256, batch_id, folder_name, filename,
                    is_duplicate, album_id, skipped_filtered, reason, group_name, saved_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const [msgId, rec] of Object.entries(this.state.processedMessageIds || {})) {
                if (!rec) continue;
                insertProc.run(
                    msgId,
                    rec.sha256 || null,
                    rec.batchId || null,
                    rec.folderName || null,
                    rec.filename || null,
                    rec.isDuplicate ? 1 : 0,
                    rec.albumId || null,
                    rec.skippedFiltered ? 1 : 0,
                    rec.reason || null,
                    rec.groupName || null,
                    rec.savedAt || ''
                );
            }

            this.db.exec('DELETE FROM albums');
            const insertAlbum = this.db.prepare(`
                INSERT INTO albums (album_id, total_photos, downloaded_count, completed, updated_at)
                VALUES (?, ?, ?, ?, ?)
            `);
            for (const [albumId, rec] of Object.entries(this.state.albums || {})) {
                if (!rec) continue;
                insertAlbum.run(
                    albumId,
                    Number(rec.totalPhotos) || 0,
                    Number(rec.downloadedCount) || 0,
                    rec.completed ? 1 : 0,
                    rec.updatedAt || ''
                );
            }

            this.db.exec('DELETE FROM retry_queue');
            const insertRetry = this.db.prepare(`
                INSERT INTO retry_queue (
                    id, kind, message_id, album_id, group_name, sender, sender_number,
                    timestamp, caption, estimated_count, plus_overlay_count,
                    attempts, last_error, error_category, retryable, next_retry_at,
                    added_at, last_attempt_at, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const item of this.state.retryQueue || []) {
                insertRetry.run(
                    item.id,
                    item.kind || 'photo',
                    item.messageId || null,
                    item.albumId || null,
                    item.groupName || '',
                    item.sender || 'UnknownSender',
                    item.senderNumber || null,
                    item.timestamp || '',
                    item.caption || '',
                    Math.max(1, Number(item.estimatedCount) || 1),
                    Number(item.plusOverlayCount) || 0,
                    Number(item.attempts) || 1,
                    item.lastError || '',
                    item.errorCategory || 'UNKNOWN',
                    item.retryable === false ? 0 : 1,
                    item.nextRetryAt || null,
                    item.addedAt || '',
                    item.lastAttemptAt || '',
                    item.status || 'Queued'
                );
            }
        });
    }

    _loadFromDb() {
        const base = createEmptyState();

        const rawSettings = {};
        for (const row of this.db.prepare('SELECT key, value_json FROM settings').all()) {
            try {
                rawSettings[row.key] = JSON.parse(row.value_json);
            } catch {
                // Ignore malformed setting entry
            }
        }
        const groupRows = this.db
            .prepare('SELECT id, name, enabled, output_folder, date_from, date_to FROM groups ORDER BY sort_order ASC')
            .all();
        const groups = normalizeGroupsList(
            groupRows.map((r) => ({
                id: r.id,
                name: r.name,
                enabled: Boolean(r.enabled),
                outputFolder: r.output_folder || '',
                dateFrom: r.date_from || '',
                dateTo: r.date_to || '',
            })),
            rawSettings.groupName || ''
        );
        const primaryEnabled = groups.find((g) => g.enabled) || groups[0];

        const mergedSettings = {
            ...base.settings,
            ...rawSettings,
            groups,
            groupName: primaryEnabled ? primaryEnabled.name : String(rawSettings.groupName || '').trim(),
            mediaFilters: {
                ...DEFAULT_MEDIA_FILTERS,
                ...(rawSettings.mediaFilters && typeof rawSettings.mediaFilters === 'object'
                    ? rawSettings.mediaFilters
                    : {}),
            },
            googleSheets: normalizeGoogleSheetsSettings(rawSettings.googleSheets),
            validation: normalizeValidationSettings(rawSettings.validation),
            sopFilter: normalizeSopFilterSettings(rawSettings.sopFilter),
        };

        const batchRows = this.db
            .prepare(
                `SELECT batch_id, folder_name, group_name, output_root, sender, anchor_key,
                        photo_count, first_timestamp, last_timestamp, status
                 FROM batches ORDER BY sort_order ASC`
            )
            .all();
        const photoRows = this.db
            .prepare(
                `SELECT batch_id, filename, file_path, group_name, sender, sender_name, sender_number,
                        timestamp, downloaded_at, caption, sha256, message_id, is_duplicate, duplicate_of,
                        drive_url, drive_file_id, sheet_exported_at, sheet_row_key,
                        validation_status, validated_at, validated_folder, validated_file_path,
                        photo_lat, photo_lng, photo_accuracy_m, photo_captured_at,
                        district, village, regency, province, validation_source, validation_error, ocr_text,
                        sop_category, sop_confidence, sop_source, sop_reason, doc_audit_json,
                        reviewed_at, review_note
                 FROM photos ORDER BY id ASC`
            )
            .all();

        const photosByBatch = new Map();
        for (const p of photoRows) {
            if (!photosByBatch.has(p.batch_id)) photosByBatch.set(p.batch_id, []);
            photosByBatch.get(p.batch_id).push({
                batch: '',
                sender: p.sender || '',
                senderName: p.sender_name || '',
                senderNumber: p.sender_number || '',
                timestamp: p.timestamp || '',
                downloadedAt: p.downloaded_at || '',
                caption: p.caption || '',
                sha256: p.sha256 || '',
                filename: p.filename,
                filePath: p.file_path || '',
                ...(p.message_id ? { messageId: p.message_id } : {}),
                isDuplicate: Boolean(p.is_duplicate),
                ...(p.duplicate_of ? { duplicateOf: p.duplicate_of } : {}),
                ...(p.drive_url ? { driveUrl: p.drive_url } : {}),
                ...(p.drive_file_id ? { driveFileId: p.drive_file_id } : {}),
                ...(p.sheet_exported_at ? { sheetExportedAt: p.sheet_exported_at } : {}),
                sheetRowKey: p.sheet_row_key || makePhotoRowKey(p.batch_id, p.filename),
                validationStatus: p.validation_status || 'pending',
                ...(p.validated_at ? { validatedAt: p.validated_at } : {}),
                ...(p.validated_folder ? { validatedFolder: p.validated_folder } : {}),
                ...(p.validated_file_path ? { validatedFilePath: p.validated_file_path } : {}),
                ...(p.photo_lat !== null && p.photo_lat !== undefined ? { photoLat: Number(p.photo_lat) } : {}),
                ...(p.photo_lng !== null && p.photo_lng !== undefined ? { photoLng: Number(p.photo_lng) } : {}),
                ...(p.photo_accuracy_m !== null && p.photo_accuracy_m !== undefined
                    ? { photoAccuracyM: Number(p.photo_accuracy_m) }
                    : {}),
                ...(p.photo_captured_at ? { photoCapturedAt: p.photo_captured_at } : {}),
                ...(p.district ? { district: p.district } : {}),
                ...(p.village ? { village: p.village } : {}),
                ...(p.regency ? { regency: p.regency } : {}),
                ...(p.province ? { province: p.province } : {}),
                ...(p.validation_source ? { validationSource: p.validation_source } : {}),
                ...(p.validation_error ? { validationError: p.validation_error } : {}),
                ...(p.ocr_text ? { ocrText: p.ocr_text } : {}),
                ...(p.sop_category ? { sopCategory: p.sop_category } : {}),
                ...(p.sop_confidence !== null && p.sop_confidence !== undefined
                    ? { sopConfidence: Number(p.sop_confidence) }
                    : {}),
                ...(p.sop_source ? { sopSource: p.sop_source } : {}),
                ...(p.sop_reason ? { sopReason: p.sop_reason } : {}),
                ...(p.doc_audit_json
                    ? (() => {
                          try {
                              return { docAudit: JSON.parse(p.doc_audit_json) };
                          } catch {
                              return {};
                          }
                      })()
                    : {}),
                ...(p.reviewed_at ? { reviewedAt: p.reviewed_at } : {}),
                ...(p.review_note ? { reviewNote: p.review_note } : {}),
            });
        }

        const batches = batchRows.map((b) => {
            const bPhotos = (photosByBatch.get(b.batch_id) || []).map((p) => ({
                ...p,
                batch: b.folder_name,
            }));
            return {
                batchId: b.batch_id,
                folderName: b.folder_name,
                groupName: b.group_name || '',
                outputRoot: b.output_root || null,
                sender: b.sender || '',
                anchorKey: b.anchor_key || '',
                photoCount: bPhotos.length > 0 ? bPhotos.length : Number(b.photo_count) || 0,
                firstTimestamp: b.first_timestamp || '',
                lastTimestamp: b.last_timestamp || '',
                status: b.status || 'Queued',
                photos: bPhotos,
            };
        });

        const hashes = {};
        for (const r of this.db.prepare('SELECT * FROM hashes').all()) {
            hashes[r.hash_key] = {
                batchId: r.batch_id,
                groupName: r.group_name || '',
                folderName: r.folder_name || '',
                filename: r.filename || '',
                sender: r.sender || '',
                timestamp: r.timestamp || '',
                savedAt: r.saved_at || '',
            };
        }

        const processedMessageIds = {};
        for (const r of this.db.prepare('SELECT * FROM processed_messages').all()) {
            if (r.skipped_filtered) {
                processedMessageIds[r.message_id] = {
                    skippedFiltered: true,
                    reason: r.reason || 'Filtered non-photo',
                    groupName: r.group_name || '',
                    savedAt: r.saved_at || '',
                };
            } else {
                processedMessageIds[r.message_id] = {
                    sha256: r.sha256 || '',
                    batchId: r.batch_id,
                    folderName: r.folder_name || '',
                    filename: r.filename || '',
                    isDuplicate: Boolean(r.is_duplicate),
                    ...(r.album_id ? { albumId: r.album_id } : {}),
                    savedAt: r.saved_at || '',
                };
            }
        }

        const albums = {};
        for (const r of this.db.prepare('SELECT * FROM albums').all()) {
            if (r.completed && (!r.total_photos || Number(r.total_photos) <= 0)) continue;
            albums[r.album_id] = {
                totalPhotos: Number(r.total_photos) || 0,
                downloadedCount: Number(r.downloaded_count) || 0,
                completed: Boolean(r.completed),
                updatedAt: r.updated_at || '',
            };
        }

        const retryQueue = this.db
            .prepare('SELECT * FROM retry_queue')
            .all()
            .map((r) => {
                const cleanedError = cleanErrorMessage(r.last_error || '');
                const fallbackClass = classifyRetryError(
                    cleanedError,
                    Number(r.attempts) || 1,
                    Number(mergedSettings.maxRetryAttempts) || 5
                );
                const category =
                    r.error_category && r.error_category !== 'UNKNOWN'
                        ? r.error_category
                        : fallbackClass.category;
                const retryable =
                    r.retryable !== undefined && r.retryable !== null
                        ? Boolean(r.retryable)
                        : fallbackClass.retryable;
                return {
                    id: r.id,
                    kind: r.kind || 'photo',
                    messageId: r.message_id || null,
                    albumId: r.album_id || null,
                    groupName: r.group_name || '',
                    sender: r.sender || 'UnknownSender',
                    senderNumber: r.sender_number || null,
                    timestamp: r.timestamp || '',
                    caption: r.caption || '',
                    estimatedCount: Math.max(1, Number(r.estimated_count) || 1),
                    plusOverlayCount: Number(r.plus_overlay_count) || 0,
                    attempts: Number(r.attempts) || 1,
                    lastError: cleanedError,
                    errorCategory: category,
                    retryable,
                    nextRetryAt: r.next_retry_at || null,
                    addedAt: r.added_at || '',
                    lastAttemptAt: r.last_attempt_at || '',
                    status: r.status || (retryable ? 'Queued' : 'Permanent'),
                };
            });

        const statsMap = {};
        for (const r of this.db.prepare('SELECT key, value FROM stats').all()) {
            statsMap[r.key] = Number(r.value) || 0;
        }
        const totalAcrossBatches = batches.reduce((sum, b) => sum + (Number(b.photoCount) || 0), 0);

        this.state = {
            version: 3,
            settings: mergedSettings,
            hashes,
            processedMessageIds,
            albums,
            batches,
            retryQueue,
            logs: [],
            stats: {
                totalSaved: statsMap.totalSaved !== undefined ? statsMap.totalSaved : totalAcrossBatches,
                duplicatesTagged: statsMap.duplicatesTagged || 0,
                duplicatesSkipped: statsMap.duplicatesSkipped || 0,
                filteredSkipped: statsMap.filteredSkipped || 0,
                failedCount: retryQueue.length,
            },
            updatedAt: this._getMeta('updatedAt') || new Date().toISOString(),
        };
    }

    async flush() {
        if (this.logger) {
            await this.logger.flush();
        }
    }

    getSettings() {
        return {
            ...this.state.settings,
            groups: Array.isArray(this.state.settings.groups)
                ? this.state.settings.groups.map((g) => ({ ...g }))
                : [],
            mediaFilters: {
                ...DEFAULT_MEDIA_FILTERS,
                ...(this.state.settings.mediaFilters || {}),
            },
            googleSheets: normalizeGoogleSheetsSettings(this.state.settings.googleSheets),
            validation: normalizeValidationSettings(this.state.settings.validation),
            sopFilter: normalizeSopFilterSettings(this.state.settings.sopFilter),
        };
    }

    resolveValidatedRootDir() {
        const s = this.getSettings();
        const custom = String(s.validation?.validatedFolder || '').trim();
        return custom ? path.resolve(custom) : path.resolve(s.driveSyncFolder, 'validated');
    }

    resolveRejectedRootDir() {
        const s = this.getSettings();
        const raw = String(s.validation?.rejectedFolderName || 'rejected').trim() || 'rejected';
        return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(s.driveSyncFolder, raw);
    }

    getEnabledGroups() {
        const groups = Array.isArray(this.state.settings.groups) ? this.state.settings.groups : [];
        return groups.filter((g) => g.enabled && g.name && g.name.trim()).map((g) => ({ ...g }));
    }

    async updateSettings(patch) {
        const merged = { ...this.state.settings, ...patch };

        let nextGroups;
        if (Array.isArray(patch.groups)) {
            nextGroups = normalizeGroupsList(patch.groups);
        } else if (patch.groupName !== undefined) {
            const trimmedName = String(patch.groupName || '').trim();
            const existingGroups = normalizeGroupsList(this.state.settings.groups);
            if (!trimmedName) {
                nextGroups = existingGroups;
            } else if (existingGroups.length === 0) {
                nextGroups = normalizeGroupsList([], trimmedName);
            } else {
                const idx = existingGroups.findIndex((g) => g.name.toLowerCase() === trimmedName.toLowerCase());
                if (idx >= 0) {
                    existingGroups[idx].enabled = true;
                    nextGroups = existingGroups;
                } else {
                    nextGroups = [
                        { id: crypto.randomUUID(), name: trimmedName, enabled: true, outputFolder: '' },
                        ...existingGroups.slice(1),
                    ];
                }
            }
        } else {
            nextGroups = normalizeGroupsList(this.state.settings.groups, merged.groupName);
        }

        const primaryEnabled = nextGroups.find((g) => g.enabled) || nextGroups[0];
        const primaryGroupName = primaryEnabled ? primaryEnabled.name : '';

        try {
            // eslint-disable-next-line no-new
            new RegExp(merged.captionRegex, 'i');
        } catch (err) {
            throw new Error(`Invalid Caption Regex: ${err.message}`);
        }

        const timeWindow = Number(merged.timeWindowMinutes);
        if (!Number.isFinite(timeWindow) || timeWindow < 1 || timeWindow > 1440) {
            throw new Error('Batch Time Window must be between 1 and 1440 minutes.');
        }

        const scrollMin = Number(merged.scrollDelayMinMs);
        const scrollMax = Number(merged.scrollDelayMaxMs);
        if (!Number.isFinite(scrollMin) || !Number.isFinite(scrollMax) || scrollMin < 500 || scrollMax < scrollMin) {
            throw new Error('Scroll Delay min/max must be >= 500 ms and max >= min.');
        }

        const saveMin = Number(merged.saveDelayMinMs);
        const saveMax = Number(merged.saveDelayMaxMs);
        if (!Number.isFinite(saveMin) || !Number.isFinite(saveMax) || saveMin < 300 || saveMax < saveMin) {
            throw new Error('Save Delay min/max must be >= 300 ms and max >= min.');
        }

        const maxScrolls = Number(merged.maxScrollStepsPerPass);
        if (!Number.isFinite(maxScrolls) || maxScrolls < 1 || maxScrolls > 100) {
            throw new Error('Max Scroll Steps per pass must be between 1 and 100.');
        }

        const pollInterval = Number(merged.pollIntervalMs);
        if (!Number.isFinite(pollInterval) || pollInterval < 5000 || pollInterval > 600000) {
            throw new Error('Poll Interval must be between 5000 ms and 600000 ms.');
        }

        if (!['caption-fallback', 'hybrid', 'anchor', 'time-window'].includes(merged.batchMode)) {
            throw new Error('Batch mode must be caption-fallback, hybrid, anchor, or time-window.');
        }

        const folderTemplate = String(merged.folderTemplate || '').trim() || DEFAULT_SETTINGS.folderTemplate;
        const fallbackFolderTemplate =
            String(merged.fallbackFolderTemplate || '').trim() || DEFAULT_SETTINGS.fallbackFolderTemplate;
        if (/[\\/]|(\.\.)/.test(folderTemplate) || /[\\/]|(\.\.)/.test(fallbackFolderTemplate)) {
            throw new Error('Folder templates cannot contain path separators (/, \\) or "..".');
        }

        const rawFilters = {
            ...DEFAULT_MEDIA_FILTERS,
            ...(this.state.settings.mediaFilters || {}),
            ...(patch.mediaFilters && typeof patch.mediaFilters === 'object' ? patch.mediaFilters : {}),
        };
        const minFileSizeKb = Number(rawFilters.minFileSizeKb);
        if (!Number.isFinite(minFileSizeKb) || minFileSizeKb < 0 || minFileSizeKb > 10240) {
            throw new Error('Minimum File Size (KB) must be between 0 and 10240.');
        }
        const minImageDimensionPx = Number(rawFilters.minImageDimensionPx);
        if (!Number.isFinite(minImageDimensionPx) || minImageDimensionPx < 0 || minImageDimensionPx > 4000) {
            throw new Error('Minimum Image Resolution (px) must be between 0 and 4000.');
        }

        const normalizedMediaFilters = {
            excludeLinkPreviews: Boolean(rawFilters.excludeLinkPreviews),
            excludeStickers: Boolean(rawFilters.excludeStickers),
            excludeEmojis: Boolean(rawFilters.excludeEmojis),
            excludeGifs: Boolean(rawFilters.excludeGifs),
            excludeDocumentsAndAvatars: Boolean(rawFilters.excludeDocumentsAndAvatars),
            requireMediaViewer: Boolean(rawFilters.requireMediaViewer),
            minFileSizeKb,
            minImageDimensionPx,
        };

        const normalizedGoogleSheets = normalizeGoogleSheetsSettings(
            patch.googleSheets,
            this.state.settings.googleSheets
        );
        if (normalizedGoogleSheets.webAppUrl && !/^https?:\/\//i.test(normalizedGoogleSheets.webAppUrl)) {
            throw new Error('Google Sheets Web App URL must start with https:// (or http:// for local tests).');
        }

        const normalizedValidation = normalizeValidationSettings(
            patch.validation,
            this.state.settings.validation
        );
        if (/[\\/]|(\.\.)/.test(normalizedValidation.folderTemplate)) {
            throw new Error('Validated folder template cannot contain path separators (/, \\) or "..".');
        }

        const normalizedSopFilter = normalizeSopFilterSettings(
            patch.sopFilter,
            this.state.settings.sopFilter
        );

        const rawBrowserChannel = String(merged.browserChannel || 'auto').trim().toLowerCase();
        const normalizedBrowserChannel = ['auto', 'chromium', 'chrome', 'msedge'].includes(rawBrowserChannel)
            ? rawBrowserChannel
            : 'auto';

        const rawDupMode = String(merged.duplicateMode || 'tag').trim().toLowerCase();
        const normalizedDuplicateMode = ['tag', 'skip'].includes(rawDupMode) ? rawDupMode : 'tag';

        const downloadDateFrom = normalizeDateOnlyString(merged.downloadDateFrom, {
            strict: true,
            label: 'Download Start Date',
        });
        const downloadDateTo = normalizeDateOnlyString(merged.downloadDateTo, {
            strict: true,
            label: 'Download End Date',
        });
        if (downloadDateFrom && downloadDateTo && downloadDateFrom > downloadDateTo) {
            throw new Error('Download Start Date cannot be after Download End Date.');
        }

        // Strict validation for optional per-group date range overrides
        const rawGroupInputs = Array.isArray(patch.groups) ? patch.groups : null;
        if (rawGroupInputs) {
            for (const item of rawGroupInputs) {
                const labelName = String(item?.name || 'Group').trim() || 'Group';
                const gFrom = normalizeDateOnlyString(item?.dateFrom, {
                    strict: true,
                    label: `Start Date for "${labelName}"`,
                });
                const gTo = normalizeDateOnlyString(item?.dateTo, {
                    strict: true,
                    label: `End Date for "${labelName}"`,
                });
                if (gFrom && gTo && gFrom > gTo) {
                    throw new Error(`Start Date cannot be after End Date for group "${labelName}".`);
                }
            }
        }

        const normalizedLogLevel = normalizeLogLevel(merged.logLevel, 'info');
        const logRetentionDays = Number(merged.logRetentionDays ?? DEFAULT_SETTINGS.logRetentionDays);
        if (!Number.isFinite(logRetentionDays) || logRetentionDays < 1 || logRetentionDays > 90) {
            throw new Error('Log retention days must be between 1 and 90.');
        }
        const maxRetryAttempts = Number(merged.maxRetryAttempts ?? DEFAULT_SETTINGS.maxRetryAttempts);
        if (!Number.isFinite(maxRetryAttempts) || maxRetryAttempts < 1 || maxRetryAttempts > 20) {
            throw new Error('Max retry attempts must be between 1 and 20.');
        }

        this.state.settings = {
            ...merged,
            groupName: primaryGroupName,
            groups: nextGroups,
            mediaFilters: normalizedMediaFilters,
            googleSheets: normalizedGoogleSheets,
            validation: normalizedValidation,
            sopFilter: normalizedSopFilter,
            driveSyncFolder: String(merged.driveSyncFolder || '').trim() || DEFAULT_SETTINGS.driveSyncFolder,
            duplicateMode: normalizedDuplicateMode,
            folderTemplate,
            fallbackFolderTemplate,
            timeWindowMinutes: timeWindow,
            scrollDelayMinMs: scrollMin,
            scrollDelayMaxMs: scrollMax,
            saveDelayMinMs: saveMin,
            saveDelayMaxMs: saveMax,
            maxScrollStepsPerPass: maxScrolls,
            scanFullHistory: merged.scanFullHistory !== undefined ? Boolean(merged.scanFullHistory) : true,
            downloadDateFrom,
            downloadDateTo,
            pollIntervalMs: pollInterval,
            browserChannel: normalizedBrowserChannel,
            autoStartOnBoot: Boolean(merged.autoStartOnBoot),
            logLevel: normalizedLogLevel,
            logRetentionDays,
            maxRetryAttempts,
        };
        if (this.logger) {
            this.logger.configure({
                level: normalizedLogLevel,
                retentionDays: logRetentionDays,
            });
        }

        this.state.updatedAt = new Date().toISOString();
        if (this.db) {
            this._runTransaction(() => {
                this._writeSettingsAndGroupsInTx();
                this._setMeta('updatedAt', this.state.updatedAt);
            });
        }
        return this.getSettings();
    }

    _hashKey(sha256, groupName = null) {
        const g = String(groupName || '').trim().toLowerCase();
        return g ? `${g}::${sha256}` : sha256;
    }

    getHashRecord(sha256, groupName = null) {
        const g = String(groupName || '').trim().toLowerCase();
        if (g) {
            const scoped = this.state.hashes[`${g}::${sha256}`];
            if (scoped) return scoped;
            const legacy = this.state.hashes[sha256];
            if (legacy) {
                const legacyGroup = String(legacy.groupName || '').trim().toLowerCase();
                if (!legacyGroup || legacyGroup === g) return legacy;
            }
            return null;
        }
        return this.state.hashes[sha256] || null;
    }

    getAllHashesCount() {
        return Object.keys(this.state.hashes).length;
    }

    hasProcessedMessage(messageId) {
        return Boolean(messageId && this.state.processedMessageIds[messageId]);
    }

    getProcessedMessagesCount() {
        return Object.keys(this.state.processedMessageIds).length;
    }

    isAlbumCompleted(albumId) {
        return Boolean(albumId && this.state.albums[albumId]?.completed);
    }

    countProcessedForAlbum(albumId) {
        if (!albumId) return 0;
        let count = 0;
        for (const [key, rec] of Object.entries(this.state.processedMessageIds)) {
            if (rec?.albumId === albumId || key.startsWith(`${albumId}#`)) {
                count += 1;
            }
        }
        return count;
    }

    async upsertAlbumProgress(albumId, { totalPhotos, downloadedCount, completed }) {
        if (!albumId) return;
        const prev = this.state.albums[albumId] || {};
        const next = {
            totalPhotos: totalPhotos ?? prev.totalPhotos ?? 0,
            downloadedCount: downloadedCount ?? prev.downloadedCount ?? 0,
            completed: completed !== undefined ? Boolean(completed) : Boolean(prev.completed),
            updatedAt: new Date().toISOString(),
        };
        this.state.albums[albumId] = next;
        this.state.updatedAt = next.updatedAt;

        if (this.db) {
            this._runTransaction(() => {
                this.db
                    .prepare(
                        `INSERT OR REPLACE INTO albums (album_id, total_photos, downloaded_count, completed, updated_at)
                         VALUES (?, ?, ?, ?, ?)`
                    )
                    .run(albumId, next.totalPhotos, next.downloadedCount, next.completed ? 1 : 0, next.updatedAt);
                this._setMeta('updatedAt', this.state.updatedAt);
            });
        }
    }

    getBatches() {
        return this.state.batches;
    }

    getBatchById(batchId) {
        return this.state.batches.find((b) => b.batchId === batchId) || null;
    }

    /**
     * Insert or update a batch record using `ON CONFLICT(batch_id) DO UPDATE`
     * (never `INSERT OR REPLACE`, which would trigger `ON DELETE CASCADE` on child photos).
     */
    upsertBatch(batchRecord) {
        const idx = this.state.batches.findIndex((b) => b.batchId === batchRecord.batchId);
        let saved;
        if (idx === -1) {
            this.state.batches.unshift(batchRecord);
            saved = this.state.batches[0];
        } else {
            this.state.batches[idx] = { ...this.state.batches[idx], ...batchRecord };
            saved = this.state.batches[idx];
        }

        if (this.db) {
            this._runTransaction(() => {
                this.db
                    .prepare(
                        `INSERT INTO batches (
                            batch_id, folder_name, group_name, output_root, sender,
                            anchor_key, photo_count, first_timestamp, last_timestamp, status, sort_order
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(batch_id) DO UPDATE SET
                            folder_name = excluded.folder_name,
                            group_name = excluded.group_name,
                            output_root = excluded.output_root,
                            sender = excluded.sender,
                            anchor_key = excluded.anchor_key,
                            photo_count = excluded.photo_count,
                            first_timestamp = excluded.first_timestamp,
                            last_timestamp = excluded.last_timestamp,
                            status = excluded.status`
                    )
                    .run(
                        saved.batchId,
                        saved.folderName,
                        saved.groupName || '',
                        saved.outputRoot || null,
                        saved.sender || '',
                        saved.anchorKey || '',
                        Number(saved.photoCount) || 0,
                        saved.firstTimestamp || '',
                        saved.lastTimestamp || '',
                        saved.status || 'Queued',
                        idx === -1 ? -Date.now() : idx
                    );
            });
        }
        return saved;
    }

    async recordSavedPhoto({
        batch,
        sha256,
        filename,
        filePath = null,
        sender,
        senderName = '',
        senderNumber = '',
        timestamp,
        caption,
        groupName = null,
        messageId = null,
        albumId = null,
        isDuplicate = false,
        duplicateOf = null,
        driveUrl = null,
        driveFileId = null,
        validationStatus = 'pending',
        validatedFolder = null,
        validatedFilePath = null,
        validationError = null,
        sopCategory = null,
        sopConfidence = null,
        sopSource = null,
        sopReason = null,
        docAudit = null,
        photoCapturedAt = null,
        photoLat = null,
        photoLng = null,
        photoAccuracyM = null,
        ocrText = null,
    }) {
        const savedAt = new Date().toISOString();
        const effectiveGroup = String(groupName || batch.groupName || this.state.settings.groupName || '').trim();
        const hashKey = this._hashKey(sha256, effectiveGroup);
        const resolvedFilePath = filePath ? path.resolve(filePath) : this._resolvePhotoFilePath(batch, filename);
        const sheetRowKey = makePhotoRowKey(batch.batchId, filename);
        const cleanSenderName = String(senderName || '').trim();
        const cleanSenderNumber = String(senderNumber || '').trim();
        const effValStatus = validationStatus || 'pending';
        const effSopConf = toFiniteOrNull(sopConfidence);
        const effLat = toFiniteOrNull(photoLat);
        const effLng = toFiniteOrNull(photoLng);
        const effAcc = toFiniteOrNull(photoAccuracyM);

        let insertedHash = false;
        if (effValStatus !== 'rejected' && !this.state.hashes[hashKey]) {
            this.state.hashes[hashKey] = {
                batchId: batch.batchId,
                groupName: effectiveGroup,
                folderName: batch.folderName,
                filename,
                sender,
                timestamp,
                savedAt,
            };
            insertedHash = true;
        }

        if (messageId) {
            this.state.processedMessageIds[messageId] = {
                sha256,
                batchId: batch.batchId,
                folderName: batch.folderName,
                filename,
                isDuplicate: Boolean(isDuplicate),
                ...(albumId ? { albumId } : {}),
                savedAt,
            };
        }

        const existing = this.getBatchById(batch.batchId);
        if (existing) {
            existing.photoCount = (existing.photoCount || 0) + 1;
            existing.lastTimestamp = timestamp > existing.lastTimestamp ? timestamp : existing.lastTimestamp;
            if (timestamp < existing.firstTimestamp) {
                existing.firstTimestamp = timestamp;
            }
            if (!Array.isArray(existing.photos)) existing.photos = [];
            existing.photos.push({
                batch: existing.folderName,
                sender,
                senderName: cleanSenderName,
                senderNumber: cleanSenderNumber,
                timestamp,
                downloadedAt: savedAt,
                caption: caption || '',
                sha256,
                filename,
                filePath: resolvedFilePath,
                ...(messageId ? { messageId } : {}),
                isDuplicate: Boolean(isDuplicate),
                ...(duplicateOf ? { duplicateOf } : {}),
                ...(driveUrl ? { driveUrl } : {}),
                ...(driveFileId ? { driveFileId } : {}),
                sheetRowKey,
                validationStatus: effValStatus,
                ...(effValStatus === 'rejected' ? { validatedAt: savedAt } : {}),
                ...(validatedFolder ? { validatedFolder } : {}),
                ...(validatedFilePath ? { validatedFilePath } : {}),
                ...(validationError ? { validationError } : {}),
                ...(effLat !== null ? { photoLat: effLat } : {}),
                ...(effLng !== null ? { photoLng: effLng } : {}),
                ...(effAcc !== null ? { photoAccuracyM: effAcc } : {}),
                ...(photoCapturedAt ? { photoCapturedAt } : {}),
                ...(ocrText ? { ocrText } : {}),
                ...(sopCategory ? { sopCategory } : {}),
                ...(effSopConf !== null ? { sopConfidence: effSopConf } : {}),
                ...(sopSource ? { sopSource } : {}),
                ...(sopReason ? { sopReason } : {}),
                ...(docAudit ? { docAudit } : {}),
            });
        }

        if (isDuplicate) {
            this.state.stats.duplicatesTagged = (this.state.stats.duplicatesTagged || 0) + 1;
        }

        const totalAcrossBatches = this.state.batches.reduce((sum, b) => sum + (Number(b.photoCount) || 0), 0);
        this.state.stats.totalSaved = Math.max(totalAcrossBatches, Object.keys(this.state.hashes).length);
        this.state.updatedAt = savedAt;

        if (this.db) {
            this._runTransaction(() => {
                if (existing) {
                    this.db
                        .prepare(
                            `UPDATE batches
                             SET photo_count = ?, first_timestamp = ?, last_timestamp = ?
                             WHERE batch_id = ?`
                        )
                        .run(existing.photoCount, existing.firstTimestamp, existing.lastTimestamp, existing.batchId);
                }

                this.db
                    .prepare(
                        `INSERT OR REPLACE INTO photos (
                            batch_id, filename, file_path, group_name, sender, sender_name, sender_number,
                            timestamp, downloaded_at, caption, sha256, message_id, is_duplicate, duplicate_of,
                            drive_url, drive_file_id, sheet_exported_at, sheet_row_key,
                            validation_status, validated_at, validated_folder, validated_file_path,
                            photo_lat, photo_lng, photo_accuracy_m, photo_captured_at,
                            validation_error, ocr_text,
                            sop_category, sop_confidence, sop_source, sop_reason, doc_audit_json
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                    )
                    .run(
                        batch.batchId,
                        filename,
                        resolvedFilePath,
                        effectiveGroup,
                        sender || '',
                        cleanSenderName,
                        cleanSenderNumber,
                        timestamp || '',
                        savedAt,
                        caption || '',
                        sha256 || '',
                        messageId || null,
                        isDuplicate ? 1 : 0,
                        duplicateOf || null,
                        driveUrl || null,
                        driveFileId || null,
                        sheetRowKey,
                        effValStatus,
                        effValStatus === 'rejected' ? savedAt : null,
                        validatedFolder || null,
                        validatedFilePath || null,
                        effLat,
                        effLng,
                        effAcc,
                        photoCapturedAt || null,
                        validationError || null,
                        ocrText || null,
                        sopCategory || null,
                        effSopConf,
                        sopSource || null,
                        sopReason || null,
                        docAudit ? JSON.stringify(docAudit) : null
                    );

                if (insertedHash) {
                    this.db
                        .prepare(
                            `INSERT OR IGNORE INTO hashes (
                                hash_key, batch_id, group_name, folder_name, filename, sender, timestamp, saved_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
                        )
                        .run(
                            hashKey,
                            batch.batchId,
                            effectiveGroup,
                            batch.folderName,
                            filename,
                            sender || '',
                            timestamp || '',
                            savedAt
                        );
                }

                if (messageId) {
                    this.db
                        .prepare(
                            `INSERT OR REPLACE INTO processed_messages (
                                message_id, sha256, batch_id, folder_name, filename,
                                is_duplicate, album_id, skipped_filtered, reason, group_name, saved_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
                        )
                        .run(
                            messageId,
                            sha256 || '',
                            batch.batchId,
                            batch.folderName,
                            filename,
                            isDuplicate ? 1 : 0,
                            albumId || null,
                            effectiveGroup,
                            savedAt
                        );
                }

                this._writeStatsInTx();
                this._setMeta('updatedAt', savedAt);
            });
        }
    }

    async recordFilteredSkipped({ messageId = null, reason = '', groupName = '' } = {}) {
        const savedAt = new Date().toISOString();
        const reasonStr = String(reason || 'Filtered non-photo');
        const groupStr = String(groupName || '').trim();
        if (messageId) {
            this.state.processedMessageIds[messageId] = {
                skippedFiltered: true,
                reason: reasonStr,
                groupName: groupStr,
                savedAt,
            };
        }
        this.state.stats.filteredSkipped = (this.state.stats.filteredSkipped || 0) + 1;
        this.state.updatedAt = savedAt;

        if (this.db) {
            this._runTransaction(() => {
                if (messageId) {
                    this.db
                        .prepare(
                            `INSERT OR REPLACE INTO processed_messages (
                                message_id, sha256, batch_id, folder_name, filename,
                                is_duplicate, album_id, skipped_filtered, reason, group_name, saved_at
                            ) VALUES (?, NULL, NULL, NULL, NULL, 0, NULL, 1, ?, ?, ?)`
                        )
                        .run(messageId, reasonStr, groupStr, savedAt);
                }
                this._writeStatsInTx();
                this._setMeta('updatedAt', savedAt);
            });
        }
    }

    async recordDuplicateSkipped({ messageId = null, sha256 = '', groupName = '', albumId = null, duplicateOf = '' } = {}) {
        const savedAt = new Date().toISOString();
        const groupStr = String(groupName || '').trim();
        const reasonStr = duplicateOf ? `Skipped duplicate of ${duplicateOf}` : 'Skipped duplicate';
        if (messageId) {
            this.state.processedMessageIds[messageId] = {
                sha256: sha256 || '',
                batchId: null,
                folderName: '',
                filename: '',
                isDuplicate: true,
                ...(albumId ? { albumId } : {}),
                skippedFiltered: true,
                reason: reasonStr,
                groupName: groupStr,
                savedAt,
            };
        }
        this.state.stats.duplicatesSkipped = (this.state.stats.duplicatesSkipped || 0) + 1;
        this.state.updatedAt = savedAt;

        if (this.db) {
            this._runTransaction(() => {
                if (messageId) {
                    this.db
                        .prepare(
                            `INSERT OR REPLACE INTO processed_messages (
                                message_id, sha256, batch_id, folder_name, filename,
                                is_duplicate, album_id, skipped_filtered, reason, group_name, saved_at
                            ) VALUES (?, ?, NULL, NULL, NULL, 1, ?, 1, ?, ?, ?)`
                        )
                        .run(messageId, sha256 || null, albumId || null, reasonStr, groupStr, savedAt);
                }
                this._writeStatsInTx();
                this._setMeta('updatedAt', savedAt);
            });
        }
    }

    async setBatchStatus(batchId, status) {
        const batch = this.getBatchById(batchId);
        if (batch) {
            batch.status = status;
            this.state.updatedAt = new Date().toISOString();
            if (this.db) {
                this._runTransaction(() => {
                    this.db.prepare('UPDATE batches SET status = ? WHERE batch_id = ?').run(status, batchId);
                    this._setMeta('updatedAt', this.state.updatedAt);
                });
            }
        }
    }

    resolveBatchDirectory(batch) {
        return resolveBatchDirectory(batch, this.state.settings.driveSyncFolder);
    }

    getPhotosForSheetExport(options = {}) {
        return queryPhotosForSheetExport(this.db, path.resolve(this.state.settings.driveSyncFolder), options);
    }

    getCachedGeocode(coordKey) {
        return getCachedGeocode(this.db, coordKey);
    }

    saveCachedGeocode(record) {
        return saveCachedGeocode(this.db, record);
    }

    getPhotosForValidation(options = {}) {
        return queryPhotosForValidation(this.db, path.resolve(this.state.settings.driveSyncFolder), options);
    }

    getValidatedFolderPhotos(folderName) {
        return queryValidatedFolderPhotos(this.db, path.resolve(this.state.settings.driveSyncFolder), folderName);
    }

    getValidatedFolderSummaries() {
        return queryValidatedFolderSummaries(this.db);
    }

    getInspectorPhotos(filters = {}) {
        return queryInspectorPhotos(this.db, path.resolve(this.state.settings.driveSyncFolder), filters);
    }

    getRejectedPhotoByFilename(filename) {
        return queryRejectedPhotoByFilename(
            this.db,
            path.resolve(this.state.settings.driveSyncFolder),
            filename
        );
    }

    async markPhotosSheetExported(updates = []) {
        if (!Array.isArray(updates) || updates.length === 0) return 0;
        const now = new Date().toISOString();
        let count = 0;

        const updateStmt = this.db
            ? this.db.prepare(
                `UPDATE photos
                 SET sheet_exported_at = COALESCE(?, sheet_exported_at),
                     sheet_row_key = COALESCE(?, sheet_row_key),
                     drive_url = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE drive_url END,
                     drive_file_id = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE drive_file_id END
                 WHERE batch_id = ? AND filename = ?`
            )
            : null;

        const apply = () => {
            for (const item of updates) {
                const { batchId, filename, photoKey, driveUrl, driveFileId, exportedAt } = item;
                if (!batchId || !filename) continue;
                const ts = exportedAt || now;
                const rowKey = photoKey || makePhotoRowKey(batchId, filename);
                const cleanUrl = driveUrl ? String(driveUrl).trim() : '';
                const cleanId = driveFileId ? String(driveFileId).trim() : '';

                if (updateStmt) {
                    updateStmt.run(
                        ts,
                        rowKey,
                        cleanUrl || null,
                        cleanUrl || null,
                        cleanUrl || null,
                        cleanId || null,
                        cleanId || null,
                        cleanId || null,
                        batchId,
                        filename
                    );
                }

                const batch = this.getBatchById(batchId);
                if (batch && Array.isArray(batch.photos)) {
                    const photo = batch.photos.find((p) => p.filename === filename);
                    if (photo) {
                        photo.sheetExportedAt = ts;
                        photo.sheetRowKey = rowKey;
                        if (cleanUrl) photo.driveUrl = cleanUrl;
                        if (cleanId) photo.driveFileId = cleanId;
                    }
                }
                count += 1;
            }
            this.state.updatedAt = now;
            if (this.db) {
                this._setMeta('updatedAt', now);
            }
        };

        if (this.db) {
            this._runTransaction(apply);
        } else {
            apply();
        }
        return count;
    }

    async savePhotoValidationResult({
        batchId,
        filename,
        validationStatus,
        validatedAt,
        validatedFolder,
        validatedFilePath,
        newFilePath = null,
        photoLat = null,
        photoLng = null,
        photoAccuracyM = null,
        photoCapturedAt = null,
        district = '',
        village = '',
        regency = '',
        province = '',
        validationSource = '',
        validationError = null,
        ocrText = null,
        reviewedAt = undefined,
        reviewNote = undefined,
        sopCategory = undefined,
        sopConfidence = undefined,
        sopSource = undefined,
        sopReason = undefined,
        docAudit = undefined,
        preserveExistingLocation = false,
    }) {
        const ts = validatedAt || new Date().toISOString();
        const latVal = toFiniteOrNull(photoLat);
        const lngVal = toFiniteOrNull(photoLng);
        const accVal = toFiniteOrNull(photoAccuracyM);
        const hasReviewUpdate = reviewedAt !== undefined || reviewNote !== undefined;
        const hasSopUpdate =
            sopCategory !== undefined ||
            sopConfidence !== undefined ||
            sopSource !== undefined ||
            sopReason !== undefined ||
            docAudit !== undefined;
        const sopConfVal = toFiniteOrNull(sopConfidence);

        if (this.db) {
            this._runTransaction(() => {
                if (preserveExistingLocation) {
                    this.db
                        .prepare(
                            `UPDATE photos
                             SET validation_status = ?,
                                 validated_at = ?,
                                 validation_error = ?
                             WHERE batch_id = ? AND filename = ?`
                        )
                        .run(validationStatus || 'error', ts, validationError || null, batchId, filename);
                } else {
                    this.db
                        .prepare(
                            `UPDATE photos
                             SET file_path = COALESCE(?, file_path),
                                 validation_status = ?,
                                 validated_at = ?,
                                 validated_folder = ?,
                                 validated_file_path = ?,
                                 photo_lat = ?,
                                 photo_lng = ?,
                                 photo_accuracy_m = ?,
                                 photo_captured_at = ?,
                                 district = ?,
                                 village = ?,
                                 regency = ?,
                                 province = ?,
                                 validation_source = ?,
                                 validation_error = ?,
                                 ocr_text = COALESCE(?, ocr_text)
                             WHERE batch_id = ? AND filename = ?`
                        )
                        .run(
                            newFilePath || null,
                            validationStatus || 'validated',
                            ts,
                            validatedFolder || null,
                            validatedFilePath || null,
                            latVal,
                            lngVal,
                            accVal,
                            photoCapturedAt || null,
                            district || null,
                            village || null,
                            regency || null,
                            province || null,
                            validationSource || null,
                            validationError || null,
                            ocrText || null,
                            batchId,
                            filename
                        );
                }

                if (hasReviewUpdate) {
                    this.db
                        .prepare(
                            `UPDATE photos
                             SET reviewed_at = CASE WHEN ? = 1 THEN ? ELSE reviewed_at END,
                                 review_note = CASE WHEN ? = 1 THEN ? ELSE review_note END
                             WHERE batch_id = ? AND filename = ?`
                        )
                        .run(
                            reviewedAt !== undefined ? 1 : 0,
                            reviewedAt || null,
                            reviewNote !== undefined ? 1 : 0,
                            reviewNote ? String(reviewNote).trim() : null,
                            batchId,
                            filename
                        );
                }

                if (hasSopUpdate) {
                    this.db
                        .prepare(
                            `UPDATE photos
                             SET sop_category = CASE WHEN ? = 1 THEN ? ELSE sop_category END,
                                 sop_confidence = CASE WHEN ? = 1 THEN ? ELSE sop_confidence END,
                                 sop_source = CASE WHEN ? = 1 THEN ? ELSE sop_source END,
                                 sop_reason = CASE WHEN ? = 1 THEN ? ELSE sop_reason END,
                                 doc_audit_json = CASE WHEN ? = 1 THEN ? ELSE doc_audit_json END
                             WHERE batch_id = ? AND filename = ?`
                        )
                        .run(
                            sopCategory !== undefined ? 1 : 0,
                            sopCategory || null,
                            sopConfidence !== undefined ? 1 : 0,
                            sopConfVal,
                            sopSource !== undefined ? 1 : 0,
                            sopSource || null,
                            sopReason !== undefined ? 1 : 0,
                            sopReason || null,
                            docAudit !== undefined ? 1 : 0,
                            docAudit ? JSON.stringify(docAudit) : null,
                            batchId,
                            filename
                        );
                }

                this._setMeta('updatedAt', ts);
            });
        }

        const batch = this.getBatchById(batchId);
        if (batch && Array.isArray(batch.photos)) {
            const photo = batch.photos.find((p) => p.filename === filename);
            if (photo) {
                if (newFilePath) {
                    photo.filePath = newFilePath;
                }
                photo.validationStatus = validationStatus || 'validated';
                photo.validatedAt = ts;
                photo.validationError = validationError || undefined;
                if (!preserveExistingLocation) {
                    photo.validatedFolder = validatedFolder || undefined;
                    photo.validatedFilePath = validatedFilePath || undefined;
                    photo.photoLat = latVal !== null ? latVal : undefined;
                    photo.photoLng = lngVal !== null ? lngVal : undefined;
                    photo.photoAccuracyM = accVal !== null ? accVal : undefined;
                    photo.photoCapturedAt = photoCapturedAt || undefined;
                    photo.district = district || undefined;
                    photo.village = village || undefined;
                    photo.regency = regency || undefined;
                    photo.province = province || undefined;
                    photo.validationSource = validationSource || undefined;
                    if (ocrText !== null && ocrText !== undefined) {
                        photo.ocrText = ocrText;
                    }
                }
                if (reviewedAt !== undefined) {
                    photo.reviewedAt = reviewedAt || undefined;
                }
                if (reviewNote !== undefined) {
                    photo.reviewNote = reviewNote ? String(reviewNote).trim() : undefined;
                }
                if (sopCategory !== undefined) {
                    photo.sopCategory = sopCategory || undefined;
                }
                if (sopConfidence !== undefined) {
                    photo.sopConfidence = sopConfVal !== null ? sopConfVal : undefined;
                }
                if (sopSource !== undefined) {
                    photo.sopSource = sopSource || undefined;
                }
                if (sopReason !== undefined) {
                    photo.sopReason = sopReason || undefined;
                }
                if (docAudit !== undefined) {
                    photo.docAudit = docAudit || undefined;
                }
            }
        }
        this.state.updatedAt = ts;
    }

    async updatePhotoInspection({
        batchId,
        filename,
        photoLat = undefined,
        photoLng = undefined,
        photoAccuracyM = undefined,
        photoCapturedAt = undefined,
        district = undefined,
        village = undefined,
        regency = undefined,
        province = undefined,
        ocrText = undefined,
        validationSource = undefined,
        sopCategory = undefined,
        sopConfidence = undefined,
        sopSource = undefined,
        sopReason = undefined,
        docAudit = undefined,
        reviewedAt = undefined,
        reviewNote = undefined,
    }) {
        const now = new Date().toISOString();
        const latVal =
            photoLat !== undefined
                ? photoLat !== null && photoLat !== '' && Number.isFinite(Number(photoLat))
                    ? Number(photoLat)
                    : null
                : undefined;
        const lngVal =
            photoLng !== undefined
                ? photoLng !== null && photoLng !== '' && Number.isFinite(Number(photoLng))
                    ? Number(photoLng)
                    : null
                : undefined;
        const accVal =
            photoAccuracyM !== undefined
                ? photoAccuracyM !== null && photoAccuracyM !== '' && Number.isFinite(Number(photoAccuracyM))
                    ? Number(photoAccuracyM)
                    : null
                : undefined;
        const confVal =
            sopConfidence !== undefined
                ? sopConfidence !== null && Number.isFinite(Number(sopConfidence))
                    ? Number(sopConfidence)
                    : null
                : undefined;

        if (this.db) {
            this._runTransaction(() => {
                this.db
                    .prepare(
                        `UPDATE photos
                         SET photo_lat = CASE WHEN ? = 1 THEN ? ELSE photo_lat END,
                             photo_lng = CASE WHEN ? = 1 THEN ? ELSE photo_lng END,
                             photo_accuracy_m = CASE WHEN ? = 1 THEN ? ELSE photo_accuracy_m END,
                             photo_captured_at = CASE WHEN ? = 1 THEN ? ELSE photo_captured_at END,
                             district = CASE WHEN ? = 1 THEN ? ELSE district END,
                             village = CASE WHEN ? = 1 THEN ? ELSE village END,
                             regency = CASE WHEN ? = 1 THEN ? ELSE regency END,
                             province = CASE WHEN ? = 1 THEN ? ELSE province END,
                             ocr_text = CASE WHEN ? = 1 THEN ? ELSE ocr_text END,
                             validation_source = CASE WHEN ? = 1 THEN ? ELSE validation_source END,
                             sop_category = CASE WHEN ? = 1 THEN ? ELSE sop_category END,
                             sop_confidence = CASE WHEN ? = 1 THEN ? ELSE sop_confidence END,
                             sop_source = CASE WHEN ? = 1 THEN ? ELSE sop_source END,
                             sop_reason = CASE WHEN ? = 1 THEN ? ELSE sop_reason END,
                             doc_audit_json = CASE WHEN ? = 1 THEN ? ELSE doc_audit_json END,
                             reviewed_at = CASE WHEN ? = 1 THEN ? ELSE reviewed_at END,
                             review_note = CASE WHEN ? = 1 THEN ? ELSE review_note END
                         WHERE batch_id = ? AND filename = ?`
                    )
                    .run(
                        latVal !== undefined ? 1 : 0,
                        latVal ?? null,
                        lngVal !== undefined ? 1 : 0,
                        lngVal ?? null,
                        accVal !== undefined ? 1 : 0,
                        accVal ?? null,
                        photoCapturedAt !== undefined ? 1 : 0,
                        photoCapturedAt || null,
                        district !== undefined ? 1 : 0,
                        district || null,
                        village !== undefined ? 1 : 0,
                        village || null,
                        regency !== undefined ? 1 : 0,
                        regency || null,
                        province !== undefined ? 1 : 0,
                        province || null,
                        ocrText !== undefined ? 1 : 0,
                        ocrText || null,
                        validationSource !== undefined ? 1 : 0,
                        validationSource || null,
                        sopCategory !== undefined ? 1 : 0,
                        sopCategory || null,
                        confVal !== undefined ? 1 : 0,
                        confVal ?? null,
                        sopSource !== undefined ? 1 : 0,
                        sopSource || null,
                        sopReason !== undefined ? 1 : 0,
                        sopReason || null,
                        docAudit !== undefined ? 1 : 0,
                        docAudit ? JSON.stringify(docAudit) : null,
                        reviewedAt !== undefined ? 1 : 0,
                        reviewedAt || null,
                        reviewNote !== undefined ? 1 : 0,
                        reviewNote ? String(reviewNote).trim() : null,
                        batchId,
                        filename
                    );
                this._setMeta('updatedAt', now);
            });
        }

        const batch = this.getBatchById(batchId);
        if (batch && Array.isArray(batch.photos)) {
            const photo = batch.photos.find((p) => p.filename === filename);
            if (photo) {
                if (latVal !== undefined) photo.photoLat = latVal !== null ? latVal : undefined;
                if (lngVal !== undefined) photo.photoLng = lngVal !== null ? lngVal : undefined;
                if (accVal !== undefined) photo.photoAccuracyM = accVal !== null ? accVal : undefined;
                if (photoCapturedAt !== undefined) photo.photoCapturedAt = photoCapturedAt || undefined;
                if (district !== undefined) photo.district = district || undefined;
                if (village !== undefined) photo.village = village || undefined;
                if (regency !== undefined) photo.regency = regency || undefined;
                if (province !== undefined) photo.province = province || undefined;
                if (ocrText !== undefined) photo.ocrText = ocrText || undefined;
                if (validationSource !== undefined) photo.validationSource = validationSource || undefined;
                if (sopCategory !== undefined) photo.sopCategory = sopCategory || undefined;
                if (confVal !== undefined) photo.sopConfidence = confVal !== null ? confVal : undefined;
                if (sopSource !== undefined) photo.sopSource = sopSource || undefined;
                if (sopReason !== undefined) photo.sopReason = sopReason || undefined;
                if (docAudit !== undefined) photo.docAudit = docAudit || undefined;
                if (reviewedAt !== undefined) photo.reviewedAt = reviewedAt || undefined;
                if (reviewNote !== undefined) photo.reviewNote = reviewNote ? String(reviewNote).trim() : undefined;
            }
        }
        this.state.updatedAt = now;
        return true;
    }

    async reconcileWithDisk(options = {}) {
        return reconcileStateWithDisk(this, options);
    }

    async deleteBatch(batchId, options = {}) {
        return deleteBatchFromStorage(this, batchId, options);
    }

    getRetryQueue() {
        return this.state.retryQueue;
    }

    async enqueueRetry({
        messageId,
        kind = 'photo',
        albumId = null,
        groupName = null,
        sender,
        senderNumber = null,
        timestamp,
        caption,
        estimatedCount = 1,
        plusOverlayCount = 0,
        error,
    }) {
        const existing = this.state.retryQueue.find(
            (item) => item.messageId && messageId && item.messageId === messageId
        );
        const now = new Date().toISOString();
        const effectiveGroup = String(groupName || this.state.settings.groupName || '').trim();
        const maxAttempts = Number(this.state.settings.maxRetryAttempts) || DEFAULT_SETTINGS.maxRetryAttempts;
        const nextAttempts = existing ? existing.attempts + 1 : 1;
        const classified = classifyRetryError(error, nextAttempts, maxAttempts);
        let item;
        if (existing) {
            existing.attempts = nextAttempts;
            existing.kind = kind || existing.kind || 'photo';
            if (albumId) existing.albumId = albumId;
            if (effectiveGroup) existing.groupName = effectiveGroup;
            if (senderNumber) existing.senderNumber = senderNumber;
            if (estimatedCount > 1) existing.estimatedCount = estimatedCount;
            if (plusOverlayCount > 0) existing.plusOverlayCount = plusOverlayCount;
            existing.lastError = classified.cleanMessage;
            existing.errorCategory = classified.category;
            existing.retryable = classified.retryable;
            existing.nextRetryAt = classified.nextRetryAt;
            existing.lastAttemptAt = now;
            existing.status = classified.status;
            item = existing;
        } else {
            item = {
                id: crypto.randomUUID(),
                kind: kind || 'photo',
                messageId: messageId || null,
                albumId: albumId || (kind === 'album' ? messageId || null : null),
                groupName: effectiveGroup,
                sender: sender || 'UnknownSender',
                senderNumber: senderNumber || null,
                timestamp: timestamp || now,
                caption: caption || '',
                estimatedCount: Math.max(1, Number(estimatedCount) || 1),
                plusOverlayCount: Number(plusOverlayCount) || 0,
                attempts: 1,
                lastError: classified.cleanMessage,
                errorCategory: classified.category,
                retryable: classified.retryable,
                nextRetryAt: classified.nextRetryAt,
                addedAt: now,
                lastAttemptAt: now,
                status: classified.status,
            };
            this.state.retryQueue.push(item);
        }
        this.state.stats.failedCount = this.state.retryQueue.length;
        this.state.updatedAt = now;

        if (this.db) {
            this._runTransaction(() => {
                this.db
                    .prepare(
                        `INSERT OR REPLACE INTO retry_queue (
                            id, kind, message_id, album_id, group_name, sender, sender_number,
                            timestamp, caption, estimated_count, plus_overlay_count,
                            attempts, last_error, error_category, retryable, next_retry_at,
                            added_at, last_attempt_at, status
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                    )
                    .run(
                        item.id,
                        item.kind,
                        item.messageId,
                        item.albumId,
                        item.groupName,
                        item.sender,
                        item.senderNumber,
                        item.timestamp,
                        item.caption,
                        item.estimatedCount,
                        item.plusOverlayCount,
                        item.attempts,
                        item.lastError,
                        item.errorCategory,
                        item.retryable ? 1 : 0,
                        item.nextRetryAt,
                        item.addedAt,
                        item.lastAttemptAt,
                        item.status
                    );
                this._writeStatsInTx();
                this._setMeta('updatedAt', now);
            });
        }
    }

    async clearRetryQueue({ mode = 'all' } = {}) {
        const before = this.state.retryQueue.length;
        if (before === 0) return 0;

        if (mode === 'permanent') {
            this.state.retryQueue = this.state.retryQueue.filter(
                (item) => item.status !== 'Permanent' && item.retryable !== false
            );
        } else {
            this.state.retryQueue = [];
        }

        const removedCount = before - this.state.retryQueue.length;
        if (removedCount > 0) {
            this.state.stats.failedCount = this.state.retryQueue.length;
            this.state.updatedAt = new Date().toISOString();
            if (this.db) {
                this._runTransaction(() => {
                    if (mode === 'permanent') {
                        this.db
                            .prepare(`DELETE FROM retry_queue WHERE status = 'Permanent' OR retryable = 0`)
                            .run();
                    } else {
                        this.db.prepare('DELETE FROM retry_queue').run();
                    }
                    this._writeStatsInTx();
                    this._setMeta('updatedAt', this.state.updatedAt);
                });
            }
        }
        return removedCount;
    }

    async removeRetryItem(id) {
        const before = this.state.retryQueue.length;
        this.state.retryQueue = this.state.retryQueue.filter((item) => item.id !== id);
        if (this.state.retryQueue.length !== before) {
            this.state.stats.failedCount = this.state.retryQueue.length;
            this.state.updatedAt = new Date().toISOString();
            if (this.db) {
                this._runTransaction(() => {
                    this.db.prepare('DELETE FROM retry_queue WHERE id = ?').run(id);
                    this._writeStatsInTx();
                    this._setMeta('updatedAt', this.state.updatedAt);
                });
            }
            return true;
        }
        return false;
    }

    addLog(level, message, meta = null, options = {}) {
        const entry = this.logger.log(level, message, meta, {
            ...options,
            silentConsole: true,
        });
        if (!entry) return null;

        this.state.logs.push(entry);
        if (this.state.logs.length > MAX_LOG_ENTRIES) {
            this.state.logs = this.state.logs.slice(-MAX_LOG_ENTRIES);
        }
        return entry;
    }

    async clearLogs() {
        await this.flush();
        const clearedCount = this.state.logs.length;
        this.state.logs = [];
        return { clearedCount, logFilePath: this.logFilePath };
    }

    async addSopTrainingSample({ categoryId, embedding, source = 'manual', sampleRef = '' }) {
        if (!categoryId || !Array.isArray(embedding) || embedding.length === 0) return null;
        const id = crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const rounded = embedding.map((v) => Number(Number(v).toFixed(6)));
        if (this.db) {
            this._runTransaction(() => {
                this.db
                    .prepare(
                        `INSERT INTO sop_training_samples (id, category_id, embedding_json, source, sample_ref, created_at)
                         VALUES (?, ?, ?, ?, ?, ?)`
                    )
                    .run(id, categoryId, JSON.stringify(rounded), source, String(sampleRef || ''), createdAt);
                this._setMeta('updatedAt', createdAt);
            });
        }
        return { id, categoryId, source, sampleRef, createdAt };
    }

    getSopTrainingSamples() {
        if (!this.db) return [];
        const rows = this.db
            .prepare('SELECT id, category_id, embedding_json, source, sample_ref, created_at FROM sop_training_samples')
            .all();
        const out = [];
        for (const r of rows) {
            try {
                const embedding = JSON.parse(r.embedding_json);
                if (Array.isArray(embedding) && embedding.length > 0) {
                    out.push({
                        id: r.id,
                        categoryId: r.category_id,
                        embedding,
                        source: r.source || 'manual',
                        sampleRef: r.sample_ref || '',
                        createdAt: r.created_at || '',
                    });
                }
            } catch {
                // Ignore malformed sample row
            }
        }
        return out;
    }

    getSopTrainingCounts() {
        if (!this.db) return {};
        const rows = this.db
            .prepare('SELECT category_id, COUNT(*) AS cnt FROM sop_training_samples GROUP BY category_id')
            .all();
        const counts = {};
        for (const r of rows) {
            counts[r.category_id] = Number(r.cnt) || 0;
        }
        return counts;
    }

    async clearSopTrainingSamples() {
        if (!this.db) return 0;
        const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM sop_training_samples').get();
        const count = Number(row?.cnt) || 0;
        this._runTransaction(() => {
            this.db.exec('DELETE FROM sop_training_samples');
            this._setMeta('updatedAt', new Date().toISOString());
        });
        return count;
    }

    getFactoryResetCounts() {
        const batches = Array.isArray(this.state.batches) ? this.state.batches : [];
        let photosCount = 0;
        let validatedCount = 0;
        let needsReviewCount = 0;
        let rejectedCount = 0;
        for (const b of batches) {
            const list = Array.isArray(b.photos) ? b.photos : [];
            photosCount += list.length;
            for (const p of list) {
                if (p.validationStatus === 'validated') validatedCount += 1;
                else if (p.validationStatus === 'needs_review') needsReviewCount += 1;
                else if (p.validationStatus === 'rejected') rejectedCount += 1;
            }
        }

        let geocodeCacheCount = 0;
        let trainedSamplesCount = 0;
        let trainedCategoriesCount = 0;
        if (this.db) {
            try {
                geocodeCacheCount = Number(this.db.prepare('SELECT COUNT(*) AS cnt FROM geocode_cache').get()?.cnt) || 0;
            } catch {
                geocodeCacheCount = 0;
            }
            try {
                const counts = this.getSopTrainingCounts();
                trainedCategoriesCount = Object.keys(counts).length;
                trainedSamplesCount = Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
            } catch {
                trainedSamplesCount = 0;
                trainedCategoriesCount = 0;
            }
        }

        return {
            batchesCount: batches.length,
            photosCount,
            validatedCount,
            needsReviewCount,
            rejectedCount,
            retryCount: Array.isArray(this.state.retryQueue) ? this.state.retryQueue.length : 0,
            hashesCount: Object.keys(this.state.hashes || {}).length,
            processedMessagesCount: Object.keys(this.state.processedMessageIds || {}).length,
            geocodeCacheCount,
            trainedSamplesCount,
            trainedCategoriesCount,
        };
    }

    /**
     * Reset all SQLite state, settings, groups, batches, photos, hashes, retries,
     * and geocode cache back to factory defaults — strictly preserving `sop_training_samples`.
     */
    async factoryResetPreservingKnowledgeBase() {
        await this.flush();

        if (this.db) {
            this._runTransaction(() => {
                // Explicitly clear every user/runtime table EXCEPT sop_training_samples
                this.db.exec('DELETE FROM photos');
                this.db.exec('DELETE FROM batches');
                this.db.exec('DELETE FROM hashes');
                this.db.exec('DELETE FROM processed_messages');
                this.db.exec('DELETE FROM albums');
                this.db.exec('DELETE FROM retry_queue');
                this.db.exec('DELETE FROM geocode_cache');
                this.db.exec('DELETE FROM settings');
                this.db.exec('DELETE FROM groups');
                this.db.exec('DELETE FROM stats');
                this.db.exec('DELETE FROM meta');
            });
        }

        this.state = createEmptyState();
        this._syncAllToDb();
        if (this.db) {
            this._setMeta('initialized_v3', '1');
            try {
                this.db.exec('VACUUM');
            } catch {
                // Non-fatal if SQLite busy
            }
        }

        // Remove legacy JSON state backups so a fresh boot never re-migrates old state
        const legacyFiles = [
            this.legacyJsonPath,
            this.backupFilePath,
            `${this.legacyJsonPath}.migrated.bak`,
        ];
        for (const lf of legacyFiles) {
            if (lf && fs.existsSync(lf)) {
                await fsp.rm(lf, { force: true }).catch(() => {});
            }
        }

        if (this.logger) {
            this.logger.configure({
                level: this.state.settings.logLevel,
                retentionDays: this.state.settings.logRetentionDays,
            });
        }

        const counts = this.getSopTrainingCounts();
        const preservedSamplesCount = Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
        return {
            preservedSamplesCount,
            preservedCategoriesCount: Object.keys(counts).length,
        };
    }

    async updatePhotoSopLabel({
        batchId,
        filename,
        sopCategory,
        sopConfidence = 1,
        sopSource = 'manual',
        sopReason = 'Manually labeled by user',
        newValidationStatus = null,
        newFilePath = null,
        clearRejectedFolder = false,
    }) {
        const now = new Date().toISOString();
        if (this.db) {
            this._runTransaction(() => {
                this.db
                    .prepare(
                        `UPDATE photos
                         SET sop_category = ?,
                             sop_confidence = ?,
                             sop_source = ?,
                             sop_reason = ?,
                             file_path = COALESCE(?, file_path),
                             validation_status = COALESCE(?, validation_status),
                             validated_folder = CASE WHEN ? = 1 THEN NULL ELSE validated_folder END,
                             validated_file_path = CASE WHEN ? = 1 THEN NULL ELSE validated_file_path END,
                             validation_error = CASE WHEN ? = 1 THEN NULL ELSE validation_error END
                         WHERE batch_id = ? AND filename = ?`
                    )
                    .run(
                        sopCategory || null,
                        Number.isFinite(Number(sopConfidence)) ? Number(sopConfidence) : 1,
                        sopSource || 'manual',
                        sopReason || null,
                        newFilePath || null,
                        newValidationStatus || null,
                        clearRejectedFolder ? 1 : 0,
                        clearRejectedFolder ? 1 : 0,
                        clearRejectedFolder ? 1 : 0,
                        batchId,
                        filename
                    );
                this._setMeta('updatedAt', now);
            });
        }

        const batch = this.getBatchById(batchId);
        if (batch && Array.isArray(batch.photos)) {
            const photo = batch.photos.find((p) => p.filename === filename);
            if (photo) {
                photo.sopCategory = sopCategory || undefined;
                photo.sopConfidence = Number.isFinite(Number(sopConfidence)) ? Number(sopConfidence) : 1;
                photo.sopSource = sopSource || 'manual';
                photo.sopReason = sopReason || undefined;
                if (newFilePath) photo.filePath = newFilePath;
                if (newValidationStatus) photo.validationStatus = newValidationStatus;
                if (clearRejectedFolder) {
                    delete photo.validatedFolder;
                    delete photo.validatedFilePath;
                    delete photo.validationError;
                }
            }
        }
        this.state.updatedAt = now;
        return true;
    }

    getDashboardStats(options = {}) {
        return queryDashboardStats(this.db, {
            ...options,
            filteredSkippedTotal: this.state.stats?.filteredSkipped || 0,
        });
    }

    getSnapshot() {
        // Group in-memory photos by validatedFolder in a single O(N) pass to avoid N+1 SQLite queries on every SSE broadcast
        const photosByValidatedFolder = new Map();
        for (const b of this.state.batches) {
            for (const p of Array.isArray(b.photos) ? b.photos : []) {
                if (p && p.validatedFolder) {
                    if (!photosByValidatedFolder.has(p.validatedFolder)) {
                        photosByValidatedFolder.set(p.validatedFolder, []);
                    }
                    photosByValidatedFolder.get(p.validatedFolder).push(p);
                }
            }
        }

        const validatedSummaries = this.getValidatedFolderSummaries().map((vf) => {
            if (vf.status !== 'validated') return vf;
            const folderPhotos = photosByValidatedFolder.get(vf.folderName) || [];
            const checklist = computeFolderSopChecklist(folderPhotos);
            return {
                ...vf,
                sopCompletedRequired: checklist.completedRequired,
                sopTotalRequired: checklist.totalRequiredCategories,
                sopCompletedPhotos: checklist.completedRequiredPhotos,
                sopTotalRequiredPhotos: checklist.totalRequiredPhotos,
                sopDocWarningsCount: checklist.docAuditWarnings.length,
            };
        });

        return {
            settings: this.getSettings(),
            batches: this.state.batches.map((b) => {
                const photos = Array.isArray(b.photos) ? b.photos : [];
                const exportedCount = photos.filter((p) => Boolean(p.sheetExportedAt)).length;
                const driveUrlCount = photos.filter((p) => Boolean(p.driveUrl)).length;
                const validatedCount = photos.filter((p) => p.validationStatus === 'validated').length;
                const needsReviewCount = photos.filter((p) => p.validationStatus === 'needs_review').length;
                const rejectedCount = photos.filter((p) => p.validationStatus === 'rejected').length;
                const checklist = computeFolderSopChecklist(photos);
                return {
                    batchId: b.batchId,
                    folderName: b.folderName,
                    groupName: b.groupName || '',
                    outputRoot: b.outputRoot || null,
                    sender: b.sender,
                    anchorKey: b.anchorKey,
                    photoCount: b.photoCount,
                    exportedCount,
                    driveUrlCount,
                    validatedCount,
                    needsReviewCount,
                    rejectedCount,
                    sopCompletedRequired: checklist.completedRequired,
                    sopTotalRequired: checklist.totalRequiredCategories,
                    sopCompletedPhotos: checklist.completedRequiredPhotos,
                    sopTotalRequiredPhotos: checklist.totalRequiredPhotos,
                    sopDocWarningsCount: checklist.docAuditWarnings.length,
                    firstTimestamp: b.firstTimestamp,
                    lastTimestamp: b.lastTimestamp,
                    status: b.status,
                };
            }),
            validatedFolders: validatedSummaries,
            retryQueue: this.state.retryQueue,
            logs: this.state.logs.slice(-200),
            stats: {
                ...this.state.stats,
                knownHashes: Object.keys(this.state.hashes).length,
                knownProcessedMessages: Object.keys(this.state.processedMessageIds).length,
            },
            updatedAt: this.state.updatedAt,
        };
    }
}

module.exports = {
    StateStorage,
    DEFAULT_SETTINGS,
    DEFAULT_MEDIA_FILTERS,
    DEFAULT_GOOGLE_SHEETS_SETTINGS,
    DEFAULT_VALIDATION_SETTINGS,
    DEFAULT_SOP_FILTER_SETTINGS,
};
