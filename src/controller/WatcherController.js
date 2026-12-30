const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const { StateStorage } = require('../storage/StateStorage');
const { loadDevConfig } = require('../config/devConfig');
const { resolveEffectiveDateRange } = require('../storage/defaults');
const {
    rebuildLegacyWhatsAppKdmpRows,
    syncWhatsAppBatchPhotosToKdmp,
    recalculateAllKdmpStatuses,
} = require('../storage/kdmpQueries');
const { SseBroadcaster } = require('./sseBroadcaster');
const {
    BatchManager,
    resolveGroupOutputFolder,
} = require('../services/batcher');
const { createDriveUploader } = require('../services/driveUploader');
const {
    testSheetsConnection,
    exportPhotosToGoogleSheet,
} = require('../services/sheetsExporter');
const { deleteSyncedPhotoLocalFiles } = require('../services/driveSyncCleanup');
const {
    REJECTED_FOLDER_KEY,
    LocalOcrEngine,
    reverseGeocode,
    copyPhotoToValidatedFolder,
    movePhotoToRejectedFolder,
} = require('../services/photoValidator');
const {
    NON_SOP_CATEGORY_ID,
    getSopCategoryById,
} = require('../services/sopCriteria');
const { SopPhotoClassifier } = require('../services/sopVisionClassifier');
const { WhatsAppExtractor } = require('../whatsapp/WhatsAppExtractor');
const {
    createInitialValidationProgress,
    rewriteValidatedFolders,
    validatePhotos,
    cancelValidation,
    manualValidatePhoto,
} = require('./validationRunner');
const {
    rescueRejectedPhotoIfNeeded,
    reanalyzeSinglePhoto,
    applyPhotoInspectionDecision,
    bulkInspectPhotos,
    testLocalPhotoBuffer,
} = require('./inspectorRunner');
const {
    getFactoryResetPreview,
    executeFactoryReset,
} = require('./factoryResetRunner');
const {
    createInitialProgress,
    downloadPhotoQueue,
    runHistoryScanAndDownload,
    runWatcherLoop,
} = require('./historyScanner');
const { runDownloadByCaption } = require('./captionDownloadRunner');
const {
    getMessageKey,
    processSinglePhotoMessage,
} = require('./mediaProcessor');
const { retryFailed } = require('./retryRunner');
const {
    getDefaultPaths,
    isHeadlessMode,
    isRunningInDocker,
    resolveBindHost,
} = require('../utils/appPaths');

const HOST = resolveBindHost();
const PORT = Number(process.env.PORT) || 3000;

/**
 * Coordinates the WhatsApp Web watcher loop, slow-pacing delays,
 * batch clustering, dup_ duplicate tagging, full-history scanning,
 * progress reporting, validation pipeline, retry queue, and SSE live updates.
 */
class WatcherController {
    constructor({ storage, extractorFactory, uploaderFactory, ocrEngine, geocodeFn, sopClassifier } = {}) {
        this.storage = storage || new StateStorage();
        this.batcher = new BatchManager(this.storage);
        this.uploaderFactory = uploaderFactory || createDriveUploader;
        this.ocrEngine = ocrEngine || new LocalOcrEngine();
        this.geocodeFn = geocodeFn || reverseGeocode;
        this.sopClassifier =
            sopClassifier ||
            new SopPhotoClassifier({
                storage: this.storage,
                ocrEngine: this.ocrEngine,
                logFn: (lvl, msg) => this.emitLog(lvl, msg, null, { module: 'ocr' }),
            });

        this.startedAt = new Date().toISOString();
        this.state = 'Idle'; // Idle | Starting | Waiting for QR | Selecting Groups | Confirming Download | Running | Pausing | Paused | Stopping | Error
        this.statusDetail = 'Ready to start';
        this.qrDataUrl = null;
        this.qrUpdatedAt = null;
        this.currentBatch = null;
        this.pendingScanReview = null;
        this._pendingScanConfirm = null;
        this.progress = createInitialProgress();
        this.validationProgress = createInitialValidationProgress();
        this._validationCancelRequested = false;
        this._validationPromise = null;
        this.discoveredChats = {
            scanning: false,
            categories: [],
            selectedCategory: 'Groups',
            groups: [],
            scannedSteps: 0,
            scannedAt: null,
            error: null,
        };
        this.pauseRequested = false;
        this.stopRequested = false;
        this.rescanRequested = false;
        this.finishScanRequested = false;
        this.isRetrying = false;
        this._historyDoneGroups = new Set();
        this._initialHistoryConfirmDone = false;
        this._loopPromise = null;
        this._discoveryPromise = null;
        this._activeRunToken = 0;
        this._stopGraceTimeoutMs = 10000;
        this._isScanningGroups = false;
        this._sse = new SseBroadcaster(() => this.getPublicStatus());
        this._sseClients = this._sse._clients;
        this._diskSyncTimer = null;
        this._isReconcilingDisk = false;
        this._broadcastTimer = null;
        this._lastBroadcastAt = 0;
        this._onShutdownRequest = null;

        const makeExtractor =
            extractorFactory ||
            (() =>
                new WhatsAppExtractor({
                    profileDir: getDefaultPaths().profileDir,
                    logFn: (level, message, meta) => this.emitLog(level, message, meta, { module: 'whatsapp' }),
                    onStatusHint: (hint) => {
                        if (hint.toLowerCase().includes('qr')) {
                            this.state = 'Waiting for QR';
                        }
                        this.statusDetail = hint;
                        this.broadcastState();
                    },
                    onQrUpdate: (dataUrl) => {
                        this.setQrCode(dataUrl);
                    },
                }));

        this.extractor = makeExtractor();
    }

    setQrCode(dataUrl) {
        const nextUrl = dataUrl ? String(dataUrl) : null;
        const changed = nextUrl !== this.qrDataUrl;
        this.qrDataUrl = nextUrl;
        this.qrUpdatedAt = nextUrl ? new Date().toISOString() : null;
        if (nextUrl && this.state === 'Starting') {
            this.state = 'Waiting for QR';
        }
        if (changed) {
            this.broadcastState();
        }
    }

    async init() {
        await this.storage.init();
        loadDevConfig(this.storage.db);
        if (this.sopClassifier) {
            this.sopClassifier.syncTrainedSamplesFromStorage();
        }
        // Recover any stale 'Saving' batches left over from a previous interrupted run before reconciling
        for (const batch of this.storage.getBatches()) {
            if (batch.status === 'Saving') {
                await this.storage.setBatchStatus(batch.batchId, 'Done');
            }
        }
        await this.reconcileWithDisk({ silent: false });
        // One-time backfill: populate KDMP List automatically if empty while WhatsApp batches exist
        try {
            const db = this.storage.db;
            const batches = this.storage.getBatches();
            if (db && batches.length > 0) {
                const migRes = rebuildLegacyWhatsAppKdmpRows(
                    db,
                    batches,
                    this.storage.getSettings().driveSyncFolder
                );
                if (migRes.migrated && (migRes.removedLegacyRows > 0 || migRes.createdSites > 0 || migRes.indexedPhotos > 0)) {
                    const parts = [];
                    if (migRes.removedLegacyRows > 0) {
                        parts.push(`cleaned ${migRes.removedLegacyRows} legacy row(s)`);
                    }
                    parts.push(`${migRes.createdSites} site(s), ${migRes.indexedPhotos} photo(s)`);
                    if (migRes.restoredStatuses > 0) {
                        parts.push(`restored ${migRes.restoredStatuses} status(es)`);
                    }
                    this.emitLog(
                        'info',
                        `Synced KDMP List from WhatsApp batches (${parts.join(', ')}).`,
                        null,
                        { module: 'storage' }
                    );
                } else if (!migRes.migrated) {
                    const syncRes = syncWhatsAppBatchPhotosToKdmp(
                        db,
                        batches,
                        this.storage.getSettings().driveSyncFolder
                    );
                    if (syncRes.createdSites > 0 || syncRes.indexedPhotos > 0) {
                        this.emitLog(
                            'info',
                            `Synced KDMP List from WhatsApp batches (${syncRes.createdSites} new site(s), ${syncRes.indexedPhotos} photo(s) indexed).`,
                            null,
                            { module: 'storage' }
                        );
                    }
                    if (Array.isArray(syncRes.unmatchedBatches) && syncRes.unmatchedBatches.length > 0) {
                        const unlinkedPhotos = syncRes.unmatchedBatches.reduce(
                            (sum, b) => sum + (Number(b.photoCount) || 0),
                            0
                        );
                        this.emitLog(
                            'warn',
                            `${syncRes.unmatchedBatches.length} WhatsApp batch(es) (${unlinkedPhotos} photo(s)) without caption/location remain unlinked in KDMP List.`,
                            null,
                            { module: 'storage' }
                        );
                    }
                }
                // Recalculate auto-status (Waiting / Pending / Done 34-SOP) for rows without manual notes
                const statusRes = recalculateAllKdmpStatuses(db, { onlyIfEmptyReason: true });
                if (statusRes.updatedCount > 0) {
                    this.emitLog(
                        'info',
                        `Updated auto-status for ${statusRes.updatedCount} KDMP row(s) (${statusRes.waitingCount} Waiting, ${statusRes.pendingCount} Pending, ${statusRes.doneCount} Done).`,
                        null,
                        { module: 'storage' }
                    );
                }
            }
        } catch (err) {
            this.emitLog('warn', `KDMP startup backfill skipped: ${err.message}`, null, { module: 'storage' });
        }
        const hashCount = this.storage.getAllHashesCount();
        const msgCount = this.storage.getProcessedMessagesCount();
        this.emitLog(
            'info',
            `State loaded cleanly (${hashCount} known SHA-256 hashes, ${msgCount} downloaded message IDs, ${this.storage.getBatches().length} batches, ${this.storage.getRetryQueue().length} queued retries).`
        );
        await this.storage.flush();
    }

    /**
     * Reconcile state batches & photos with disk, rewriting manifest.json when
     * individual photos were removed and broadcasting an SSE snapshot if changed.
     */
    async reconcileWithDisk({ silent = false, manual = false } = {}) {
        if (this._isReconcilingDisk) {
            return {
                changed: false,
                removedBatches: 0,
                removedPhotos: 0,
                removedRetries: 0,
                resetValidatedPhotos: 0,
                skippedUnmounted: 0,
            };
        }
        this._isReconcilingDisk = true;
        try {
            const settings = this.storage.getSettings();
            const result = await this.storage.reconcileWithDisk({
                allowMissingBaseDir: Boolean(manual),
                rewriteManifestFn: async (batch) => {
                    const root = batch.outputRoot || settings.driveSyncFolder;
                    const uploader = this.uploaderFactory({ ...settings, driveSyncFolder: root });
                    const manifest = this.batcher.buildManifest(batch);
                    await uploader.writeManifest(batch.folderName, manifest);
                },
            });

            if (result.changed) {
                for (const gKey of result.affectedGroups || []) {
                    this._historyDoneGroups.delete(gKey);
                }
                if (result.removedBatches > 0 && (!result.affectedGroups || result.affectedGroups.length === 0)) {
                    this._historyDoneGroups.clear();
                }
                if (!silent) {
                    const parts = [];
                    if (result.removedBatches > 0 || result.removedPhotos > 0) {
                        parts.push(
                            `pruned ${result.removedBatches} deleted batch folder(s) and ${result.removedPhotos} missing photo record(s)`
                        );
                    }
                    if (result.removedRetries > 0) {
                        parts.push(`cleared ${result.removedRetries} stale retry item(s)`);
                    }
                    if (result.resetValidatedPhotos > 0) {
                        parts.push(`reset ${result.resetValidatedPhotos} missing validated photo(s) to pending`);
                    }
                    this.emitLog('info', `Synced with disk: ${parts.join(', ')}.`, null, { module: 'storage' });
                }
                this.broadcastState();
            }

            if (!silent && result.skippedUnmounted > 0) {
                this.emitLog(
                    'warn',
                    `Skipped ${result.skippedUnmounted} batch(es) during disk sync because their drive/root folder is currently unavailable.`,
                    null,
                    { module: 'storage' }
                );
            }

            return result;
        } finally {
            this._isReconcilingDisk = false;
        }
    }

    async deleteBatch(batchId, { deleteFiles = true } = {}) {
        const result = await this.storage.deleteBatch(batchId, { deleteFiles });
        if (result.removed) {
            if (result.groupName) {
                this._historyDoneGroups.delete(result.groupName.trim().toLowerCase());
            } else {
                this._historyDoneGroups.clear();
            }
            const retrySuffix =
                result.removedRetries > 0 ? ` and cleared ${result.removedRetries} retry item(s)` : '';
            this.emitLog(
                'info',
                result.deletedFromDisk
                    ? `Deleted batch folder "${result.folderName}" from disk and list${retrySuffix}.`
                    : `Removed batch "${result.folderName}" from list (kept files on disk)${retrySuffix}.`,
                null,
                { module: 'storage' }
            );
            this.broadcastState();
        }
        return result;
    }

    async clearActivityLogs() {
        const res = await this.storage.clearLogs();
        this.broadcastState();
        return {
            ok: true,
            clearedCount: res.clearedCount,
            logFilePath: res.logFilePath,
            message: `Cleared ${res.clearedCount} log entries from panel (saved in ${path.basename(res.logFilePath)}).`,
        };
    }

    async testGoogleSheets(overrideConfig = null) {
        const current = this.storage.getSettings().googleSheets;
        const effective = {
            ...current,
            ...(overrideConfig && typeof overrideConfig === 'object' ? overrideConfig : {}),
        };
        return testSheetsConnection(effective);
    }

    async exportToGoogleSheets({
        batchIds = null,
        linkMode = null,
        includeAlreadyExported = false,
        onlyMissingDriveUrl = false,
        fetchImpl = globalThis.fetch,
    } = {}) {
        const settings = this.storage.getSettings();
        const sheetsSettings = settings.googleSheets || {};
        const effectiveLinkMode = ['both', 'drive', 'local'].includes(linkMode)
            ? linkMode
            : sheetsSettings.linkMode || 'both';

        const rows = this.storage.getPhotosForSheetExport({
            batchIds: Array.isArray(batchIds) && batchIds.length > 0 ? batchIds : null,
            includeAlreadyExported: Boolean(includeAlreadyExported),
            onlyMissingDriveUrl: Boolean(onlyMissingDriveUrl),
        });

        if (rows.length === 0) {
            return {
                ok: true,
                inserted: 0,
                updated: 0,
                resolvedDriveUrls: 0,
                pendingDriveSync: 0,
                totalProcessed: 0,
                message: onlyMissingDriveUrl
                    ? 'All photos already have Google Drive URLs cached.'
                    : 'No unexported photos to send to Google Sheets.',
            };
        }

        let deletedLocalFiles = 0;
        const driveSyncFolder = settings.driveSyncFolder || '';
        const validatedRootDir = this.storage.resolveValidatedRootDir();
        const shouldAutoDelete = Boolean(sheetsSettings.autoDeleteAfterDriveSync);

        const result = await exportPhotosToGoogleSheet({
            rows,
            sheetsSettings,
            linkMode: effectiveLinkMode,
            fetchImpl,
            onChunkComplete: async (chunkResults, chunkRows) => {
                const byKey = new Map(chunkResults.map((r) => [r.photoKey, r]));
                const updates = chunkRows.map((row) => {
                    const matched = byKey.get(row.photoKey) || {};
                    return {
                        batchId: row.batchId,
                        filename: row.filename,
                        photoKey: row.photoKey,
                        driveUrl: matched.driveUrl || row.driveUrl || '',
                        driveFileId: matched.driveFileId || row.driveFileId || '',
                    };
                });
                await this.storage.markPhotosSheetExported(updates);

                if (shouldAutoDelete) {
                    for (let i = 0; i < updates.length; i += 1) {
                        const upd = updates[i];
                        const srcRow = chunkRows[i];
                        if (!upd.driveUrl) continue; // Keep failed/pending files untouched!
                        const delRes = await deleteSyncedPhotoLocalFiles({
                            row: {
                                ...srcRow,
                                driveUrl: upd.driveUrl,
                                driveFileId: upd.driveFileId,
                            },
                            driveSyncFolder,
                            validatedRootDir,
                        });
                        deletedLocalFiles += delRes.deletedCount;
                    }
                }
            },
        });

        const parts = [];
        if (result.inserted > 0) parts.push(`${result.inserted} new row(s) added`);
        if (result.updated > 0) parts.push(`${result.updated} row(s) updated`);
        if (result.resolvedDriveUrls > 0) parts.push(`${result.resolvedDriveUrls} Drive URL(s) resolved`);
        if (result.pendingDriveSync > 0) parts.push(`${result.pendingDriveSync} awaiting Drive sync`);
        if (deletedLocalFiles > 0) parts.push(`${deletedLocalFiles} local file(s) deleted`);

        const summary =
            parts.length > 0
                ? `Google Sheets export complete: ${parts.join(', ')}.`
                : `Google Sheets export checked ${result.totalProcessed} photo(s).`;

        this.emitLog(result.pendingDriveSync > 0 ? 'warn' : 'success', summary);
        this.broadcastState();

        return {
            ...result,
            deletedLocalFiles,
            message: summary,
        };
    }

    validatePhotos(options = {}) {
        return validatePhotos(this, options);
    }

    cancelValidation() {
        return cancelValidation(this);
    }

    manualValidatePhoto(options) {
        return manualValidatePhoto(this, options);
    }

    getInspectorPhotos(filters = {}) {
        return this.storage.getInspectorPhotos(filters);
    }

    reanalyzeSinglePhoto(options) {
        return reanalyzeSinglePhoto(this, options);
    }

    applyPhotoInspectionDecision(options) {
        return applyPhotoInspectionDecision(this, options);
    }

    bulkInspectPhotos(options) {
        return bulkInspectPhotos(this, options);
    }

    testLocalPhotoBuffer(options) {
        return testLocalPhotoBuffer(this, options);
    }

    getFactoryResetPreview() {
        return getFactoryResetPreview(this);
    }

    factoryReset() {
        return executeFactoryReset(this);
    }

    setAppBrowserConfig({ appUrl = null, onBrowserClosed = null } = {}) {
        if (appUrl) this._defaultAppUrl = String(appUrl);
        if (typeof onBrowserClosed === 'function') this._defaultOnBrowserClosed = onBrowserClosed;
    }

    async openAppBrowserTab(appUrl = null, { onBrowserClosed = null } = {}) {
        if (!this.extractor || typeof this.extractor.openAppTab !== 'function') {
            return { opened: false };
        }
        const resolvedUrl =
            String(appUrl || this._defaultAppUrl || `http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`);
        const resolvedCloseCb =
            typeof onBrowserClosed === 'function' ? onBrowserClosed : this._defaultOnBrowserClosed || null;
        const settings = this.storage.getSettings();
        return this.extractor.openAppTab(resolvedUrl, {
            browserChannel: settings.browserChannel,
            onBrowserClosed: resolvedCloseCb,
        });
    }

    async closeBrowserCompletely() {
        if (this.extractor && typeof this.extractor.close === 'function') {
            await this.extractor.close({ closeContext: true }).catch(() => {});
        }
    }

    requestAppShutdown() {
        if (typeof this._onShutdownRequest === 'function') {
            this._onShutdownRequest();
            return true;
        }
        return false;
    }

    /**
     * Label or correct a photo's SOP category (01..14 or non_sop), rescue from rejected/
     * or quarantine to rejected/ as needed, and retrain local CLIP prototypes immediately.
     */
    async labelPhotoSop({ batchId, filename, categoryId, trainModel = true }) {
        const batch = this.storage.getBatchById(batchId);
        if (!batch) {
            throw new Error('Batch not found.');
        }
        const photo = Array.isArray(batch.photos)
            ? batch.photos.find((p) => p.filename === filename)
            : null;
        if (!photo) {
            throw new Error('Photo not found in batch.');
        }

        const loc = this.storage.resolveBatchDirectory(batch);
        const currentFilePath =
            photo.filePath && fs.existsSync(photo.filePath)
                ? photo.filePath
                : loc
                  ? path.join(loc.batchDir, photo.filename)
                  : null;
        if (!currentFilePath || !fs.existsSync(currentFilePath)) {
            throw new Error(`Photo file not found on disk: ${photo.filename}`);
        }

        const rejectedRootDir = this.storage.resolveRejectedRootDir();
        let nextFilePath = currentFilePath;
        let rescued = false;
        let quarantined = false;

        if (categoryId !== NON_SOP_CATEGORY_ID && photo.validationStatus === 'rejected' && loc) {
            const rescue = await rescueRejectedPhotoIfNeeded(this.storage, batch, photo, currentFilePath);
            nextFilePath = rescue.filePath;
            rescued = rescue.rescued;
            await this.storage.updatePhotoSopLabel({
                batchId,
                filename,
                sopCategory: categoryId,
                sopConfidence: 1,
                sopSource: 'manual',
                sopReason: `Manually rescued and labeled as ${categoryId}`,
                newValidationStatus: 'pending',
                newFilePath: nextFilePath,
                clearRejectedFolder: true,
            });
            await rewriteValidatedFolders(
                this.storage,
                this.storage.resolveValidatedRootDir(),
                new Set([REJECTED_FOLDER_KEY]),
                rejectedRootDir
            );
        } else if (categoryId === NON_SOP_CATEGORY_ID && photo.validationStatus !== 'rejected') {
            const moveRes = await movePhotoToRejectedFolder({
                sourcePath: currentFilePath,
                rejectedRootDir,
                batchFolderName: batch.folderName,
                preferredFilename: photo.filename,
                sha256: photo.sha256,
            });
            nextFilePath = moveRes.rejectedFilePath;
            quarantined = true;
            await this.storage.savePhotoValidationResult({
                batchId,
                filename,
                validationStatus: 'rejected',
                validatedAt: new Date().toISOString(),
                validatedFolder: REJECTED_FOLDER_KEY,
                validatedFilePath: moveRes.rejectedFilePath,
                newFilePath: moveRes.rejectedFilePath,
                validationSource: 'manual-sop-reject',
                validationError: 'Manually marked as non-SOP photo.',
                sopCategory: NON_SOP_CATEGORY_ID,
                sopConfidence: 1,
                sopSource: 'manual',
                sopReason: 'Manually rejected as non-SOP',
            });
            await rewriteValidatedFolders(
                this.storage,
                this.storage.resolveValidatedRootDir(),
                new Set([REJECTED_FOLDER_KEY]),
                rejectedRootDir
            );
        } else {
            await this.storage.updatePhotoSopLabel({
                batchId,
                filename,
                sopCategory: categoryId,
                sopConfidence: 1,
                sopSource: 'manual',
                sopReason: `Manually labeled as ${categoryId}`,
            });

            // If this photo is already validated, auto-rename its file inside validated/<folder>/ to match the new SOP category
            if (
                photo.validationStatus === 'validated' &&
                photo.validatedFolder &&
                photo.validatedFolder !== REJECTED_FOLDER_KEY
            ) {
                const validatedRootDir = this.storage.resolveValidatedRootDir();
                const copyRes = await copyPhotoToValidatedFolder({
                    sourcePath: nextFilePath,
                    validatedRootDir,
                    folderName: photo.validatedFolder,
                    preferredFilename: photo.filename,
                    sha256: photo.sha256,
                    sopCategory: categoryId,
                    isDuplicate: Boolean(photo.isDuplicate),
                    existingValidatedFilePath: photo.validatedFilePath || null,
                });
                await this.storage.savePhotoValidationResult({
                    batchId,
                    filename,
                    validationStatus: 'validated',
                    validatedAt: photo.validatedAt || new Date().toISOString(),
                    validatedFolder: photo.validatedFolder,
                    validatedFilePath: copyRes.validatedFilePath,
                    photoLat: photo.photoLat,
                    photoLng: photo.photoLng,
                    photoAccuracyM: photo.photoAccuracyM,
                    photoCapturedAt: photo.photoCapturedAt,
                    district: photo.district || '',
                    village: photo.village || '',
                    regency: photo.regency || '',
                    province: photo.province || '',
                    validationSource: photo.validationSource || 'manual',
                    validationError: null,
                });
                await rewriteValidatedFolders(
                    this.storage,
                    validatedRootDir,
                    new Set([photo.validatedFolder]),
                    rejectedRootDir
                );
            }
        }

        let trainingResult = null;
        if (trainModel && this.sopClassifier) {
            try {
                const imgBuf = await fsp.readFile(nextFilePath);
                trainingResult = await this.sopClassifier.addTrainingSampleFromBuffer({
                    imageBuffer: imgBuf,
                    categoryId,
                    source: 'manual',
                    sampleRef: `${batch.folderName}/${filename}`,
                });
            } catch (trainErr) {
                this.emitLog(
                    'warn',
                    `Saved label for ${filename}, but local model training skipped: ${trainErr.message}`,
                    null,
                    { module: 'ocr' }
                );
            }
        }

        const catSpec = getSopCategoryById(categoryId);
        const labelDisplay = catSpec ? catSpec.shortLabel : 'Non-SOP';
        this.emitLog(
            'success',
            rescued
                ? `Rescued ${filename} from rejected/ -> ${labelDisplay}${trainingResult ? ' & updated local vision model' : ''}.`
                : quarantined
                  ? `Moved ${filename} to rejected/ (Non-SOP)${trainingResult ? ' & updated local vision model' : ''}.`
                  : `Labeled ${filename} as ${labelDisplay}${trainingResult ? ' & updated local vision model' : ''}.`,
            null,
            { module: 'ocr' }
        );
        this.broadcastState();

        return {
            ok: true,
            batchId,
            filename,
            categoryId,
            rescued,
            quarantined,
            trained: Boolean(trainingResult),
            modelStatus: this.sopClassifier ? this.sopClassifier.getModelStatus() : null,
            message: rescued
                ? `Rescued ${filename} and labeled as ${labelDisplay}.`
                : `Labeled ${filename} as ${labelDisplay}.`,
        };
    }

    async trainSopFromFolder(folderPath) {
        const res = await this.sopClassifier.trainFromDirectory(folderPath);
        this.emitLog(
            'success',
            `Trained local SOP vision model from folder: imported ${res.importedCount} sample(s) across ${res.trainedCategories} category(ies).`,
            null,
            { module: 'ocr' }
        );
        this.broadcastState();
        return {
            ...res,
            modelStatus: this.sopClassifier.getModelStatus(),
            message: `Imported ${res.importedCount} training photo(s) across ${res.trainedCategories} category(ies).`,
        };
    }

    _ensureDiskSyncTimer() {
        if (this._diskSyncTimer || this._sseClients.size === 0) return;
        this._diskSyncTimer = setInterval(() => {
            if (this._sseClients.size === 0) {
                this._stopDiskSyncTimer();
                return;
            }
            if (this.validationProgress.running || this.state === 'Running') {
                return;
            }
            this.reconcileWithDisk({ silent: false }).catch((err) => {
                this.emitLog('warn', `Background disk sync skipped: ${err.message}`, null, { module: 'storage' });
            });
        }, 15000);
        if (typeof this._diskSyncTimer.unref === 'function') {
            this._diskSyncTimer.unref();
        }
    }

    _stopDiskSyncTimer() {
        if (this._diskSyncTimer) {
            clearInterval(this._diskSyncTimer);
            this._diskSyncTimer = null;
        }
    }

    getPublicStatus() {
        const snapshot = this.storage.getSnapshot();
        return {
            runtime: {
                state: this.state,
                statusDetail: this.statusDetail,
                currentBatch: this.currentBatch,
                pendingScanReview: this.pendingScanReview,
                progress: { ...this.progress },
                validation: { ...this.validationProgress },
                discoveredChats: {
                    ...this.discoveredChats,
                    categories: Array.isArray(this.discoveredChats.categories)
                        ? this.discoveredChats.categories.map((c) => ({ ...c }))
                        : [],
                    groups: Array.isArray(this.discoveredChats.groups) ? [...this.discoveredChats.groups] : [],
                },
                isRetrying: this.isRetrying,
                qrDataUrl: this.qrDataUrl,
                qrUpdatedAt: this.qrUpdatedAt,
                inDocker: isRunningInDocker(),
                headless: isHeadlessMode(),
                authEnabled: Boolean(String(process.env.APP_PASSWORD || '').trim()),
                host: HOST,
                port: PORT,
                platform: process.platform,
                startedAt: this.startedAt,
                apiCapabilities: ['inspector', 'factoryReset', 'sop'],
            },
            ...snapshot,
        };
    }

    registerSseClient(res) {
        this._sseClients.add(res);
        this._sendSseEvent(res, 'snapshot', this.getPublicStatus());
        this._ensureDiskSyncTimer();
    }

    unregisterSseClient(res) {
        this._sseClients.delete(res);
        if (this._sseClients.size === 0) {
            this._stopDiskSyncTimer();
        }
    }

    closeAllSseClients() {
        this._stopDiskSyncTimer();
        this._sse.closeAll();
    }

    _sendSseEvent(res, eventName, data) {
        this._sse.send(res, eventName, data);
    }

    broadcast(eventName, data) {
        this._sse.broadcast(eventName, data);
    }

    broadcastState(options = {}) {
        this._sse.broadcastSnapshot(options);
    }

    notifyKdmpUpdated(meta = {}) {
        this.broadcast('kdmp-updated', { at: new Date().toISOString(), ...meta });
    }

    _inferLogModule(message) {
        const m = String(message || '').toLowerCase();
        if (/google sheets|apps script|drive url/.test(m)) return 'sheets';
        if (/validation|validated|ocr|gemini|geocode/.test(m)) return 'ocr';
        if (/synced with disk|deleted batch|state loaded|sqlite|migrated/.test(m)) return 'storage';
        if (/retry|dismissed retry/.test(m)) return 'retry';
        if (/whatsapp|chromium|browser|qr|album|group/.test(m)) return 'whatsapp';
        return 'watcher';
    }

    emitLog(level, message, meta = null, options = {}) {
        const mod = options.module || this._inferLogModule(message);
        const entry = this.storage.addLog(level, message, meta, { ...options, module: mod });
        if (!entry) return null;
        const prefix = `[${entry.level.toUpperCase()}] [${entry.module}]`;
        const line = `${entry.timestamp} ${prefix} ${entry.message}`;
        if (entry.level === 'error') console.error(line);
        else if (entry.level === 'warn') console.warn(line);
        else console.log(line);
        this.broadcast('log', entry);
        return entry;
    }

    async start() {
        if (this.state === 'Stopping') {
            return { started: false, message: 'Watcher is currently stopping. Wait a moment or click Force Stop.' };
        }
        if (
            this.state === 'Running' ||
            this.state === 'Starting' ||
            this.state === 'Waiting for QR' ||
            this.state === 'Confirming Download'
        ) {
            return { started: false, message: `Watcher is already ${this.state}.` };
        }

        const settings = this.storage.getSettings();
        const enabledGroups = this.storage.getEnabledGroups();

        // Sync state with disk before starting so deleted folders can be cleanly re-downloaded
        await this.reconcileWithDisk({ silent: false });

        // First-time / 0-groups flow: launch WhatsApp Web, wait for QR login, scan Groups tab,
        // and let the user pick which group(s) to monitor in the dashboard modal.
        if (enabledGroups.length === 0) {
            if (this.state === 'Selecting Groups' && this.extractor.isOpen()) {
                this.broadcastState();
                return {
                    started: true,
                    selectingGroups: true,
                    message: 'Choose one or more WhatsApp groups to start monitoring.',
                };
            }

            this.pauseRequested = false;
            this.stopRequested = false;
            this.rescanRequested = false;
            this.progress = createInitialProgress();
            this.state = 'Starting';
            this.statusDetail = 'Launching WhatsApp Web to scan your groups...';
            this.broadcastState();

            this._discoveryPromise = this._runFirstTimeGroupDiscovery().finally(() => {
                this._discoveryPromise = null;
            });

            return {
                started: true,
                selectingGroups: true,
                message: 'Launching WhatsApp Web to scan your groups...',
            };
        }

        // Verify every enabled group's resolved output folder is writable before launching browser
        const verifiedDirs = new Set();
        for (const group of enabledGroups) {
            const targetRoot = resolveGroupOutputFolder(group, settings.driveSyncFolder);
            if (verifiedDirs.has(targetRoot)) continue;
            verifiedDirs.add(targetRoot);
            const uploader = this.uploaderFactory({ ...settings, driveSyncFolder: targetRoot });
            const check = await uploader.verifyDestination();
            this.emitLog('info', `[${group.name}] ${check.message}`);
        }

        // Resume from Paused cleanly
        if (this.state === 'Paused' && this._loopPromise) {
            this.pauseRequested = false;
            this.stopRequested = false;
            this.state = 'Running';
            this.statusDetail = `Watching ${enabledGroups.length} group(s)`;
            this.emitLog('info', 'Resumed watcher from paused state.');
            this.broadcastState();
            return { started: true, message: 'Watcher resumed.' };
        }

        this.pauseRequested = false;
        this.stopRequested = false;
        this.rescanRequested = false;
        this.finishScanRequested = false;
        this._historyDoneGroups.clear();
        this._initialHistoryConfirmDone = false;
        this.progress = createInitialProgress();
        this.state = 'Starting';
        this.statusDetail = this.extractor.isOpen()
            ? `Starting photo scan for ${enabledGroups.length} selected group(s)...`
            : 'Launching Chromium browser...';
        this.broadcastState();

        this._activeRunToken += 1;
        const runToken = this._activeRunToken;
        this._loopPromise = this._runWatcherLoop(runToken).finally(() => {
            if (this._activeRunToken === runToken) {
                this._loopPromise = null;
            }
        });

        return { started: true, message: `Watcher started (${enabledGroups.length} group(s)).` };
    }

    async startDownloadByCaption(options = {}) {
        if (
            this.state === 'Running' ||
            this.state === 'Starting' ||
            this.state === 'Waiting for QR' ||
            this.state === 'Confirming Download'
        ) {
            throw new Error(`Stop the watcher first before starting a Caption Download (currently ${this.state}).`);
        }
        if (this.state === 'Stopping') {
            throw new Error('Watcher is currently stopping. Wait a moment and try again.');
        }

        const { parseCaptionQuery } = require('../whatsapp/captionMatcher');
        const compiled = parseCaptionQuery({ query: options.query, matchMode: options.matchMode });
        const groupNames = Array.isArray(options.groupNames)
            ? options.groupNames.map((g) => String(g || '').trim()).filter(Boolean)
            : [];
        if (groupNames.length === 0) {
            throw new Error('Select at least one WhatsApp group.');
        }

        this.pauseRequested = false;
        this.stopRequested = false;
        this.rescanRequested = false;
        this.finishScanRequested = false;
        this.progress = createInitialProgress();
        this.state = 'Starting';
        this.statusDetail = `Preparing caption search "${compiled.raw}"...`;
        this.broadcastState({ immediate: true });

        this._activeRunToken += 1;
        const runToken = this._activeRunToken;
        this._loopPromise = runDownloadByCaption(
            this,
            {
                ...options,
                groupNames,
                query: compiled.raw,
                matchMode: compiled.mode,
            },
            runToken
        ).finally(() => {
            if (this._activeRunToken === runToken) {
                this._loopPromise = null;
            }
        });

        return {
            started: true,
            message: `Scanning ${groupNames.length} group(s) for caption "${compiled.raw}"...`,
        };
    }

    async _runFirstTimeGroupDiscovery() {
        try {
            const settings = this.storage.getSettings();
            if (!this.extractor.isOpen()) {
                await this.extractor.launch({
                    shouldInterrupt: () => this.stopRequested,
                    browserChannel: settings.browserChannel,
                });
            }
            if (this.stopRequested) {
                this.state = 'Idle';
                this.statusDetail = 'Stopped cleanly';
                this.broadcastState();
                return;
            }

            const loggedIn = await this.extractor.waitForLogin(() => this.stopRequested);
            if (!loggedIn || this.stopRequested) {
                this.state = 'Idle';
                this.statusDetail = 'Stopped cleanly';
                this.broadcastState();
                return;
            }

            this.statusDetail = 'Scanning WhatsApp Groups...';
            this.broadcastState();

            const discovered = await this.scanWhatsAppGroups({ category: 'groups', launchIfClosed: false });
            if (this.stopRequested) {
                this.state = 'Idle';
                this.statusDetail = 'Stopped cleanly';
                this.broadcastState();
                return;
            }

            this.state = 'Selecting Groups';
            this.statusDetail = `Found ${discovered.groups.length} group(s) in "${discovered.selectedCategory}". Choose which group(s) to monitor.`;
            this.broadcastState();
        } catch (err) {
            this.emitLog('error', `Group discovery failed: ${err.message}`);
            this.discoveredChats = {
                ...this.discoveredChats,
                scanning: false,
                error: err.message,
            };
            this.state = 'Error';
            this.statusDetail = `Error: ${err.message}`;
            this.broadcastState();
        }
    }

    /**
     * Scan WhatsApp Web's sidebar for clean group/chat titles within a specific
     * WhatsApp filter tab or custom List/Category (defaults to "Groups").
     */
    async scanWhatsAppGroups({ category = 'groups', launchIfClosed = false } = {}) {
        if (this._isScanningGroups) {
            return { ok: true, ...this.discoveredChats };
        }
        this._isScanningGroups = true;
        this.discoveredChats = {
            ...this.discoveredChats,
            scanning: true,
            error: null,
        };
        this.broadcastState();

        const prevState = this.state;
        let launchedHere = false;

        try {
            if (!this.extractor.isOpen()) {
                if (!launchIfClosed) {
                    throw new Error(
                        'WhatsApp Web is not open yet. Click Start Watcher or enable launch to open WhatsApp Web and scan groups.'
                    );
                }
                launchedHere = true;
                this.stopRequested = false;
                this.state = 'Starting';
                this.statusDetail = 'Launching WhatsApp Web to scan groups...';
                this.broadcastState();
                const settings = this.storage.getSettings();
                await this.extractor.launch({
                    shouldInterrupt: () => this.stopRequested,
                    browserChannel: settings.browserChannel,
                });
                const loggedIn = await this.extractor.waitForLogin(() => this.stopRequested);
                if (!loggedIn || this.stopRequested) {
                    throw new Error('WhatsApp Web login was cancelled.');
                }
            }

            const raw =
                typeof this.extractor.listAvailableChats === 'function'
                    ? await this.extractor.listAvailableChats({
                        category,
                        shouldInterrupt: () => this.stopRequested,
                    })
                    : [];

            let categories = [];
            let selectedCategory = category || 'Groups';
            let groups = [];
            let scannedSteps = 1;

            if (Array.isArray(raw)) {
                groups = raw;
            } else if (raw && typeof raw === 'object') {
                categories = Array.isArray(raw.categories) ? raw.categories : [];
                selectedCategory = raw.selectedCategory || category || 'Groups';
                groups = Array.isArray(raw.groups) ? raw.groups : [];
                scannedSteps = Number(raw.scannedSteps) || 1;
            }

            this.discoveredChats = {
                scanning: false,
                categories,
                selectedCategory,
                groups,
                scannedSteps,
                scannedAt: new Date().toISOString(),
                error: null,
            };

            if (launchedHere) {
                const enabledCount = this.storage.getEnabledGroups().length;
                this.state = enabledCount === 0 ? 'Selecting Groups' : prevState === 'Idle' ? 'Selecting Groups' : prevState;
                this.statusDetail = `Found ${groups.length} chat(s) in "${selectedCategory}". Select group(s) to add.`;
            }

            this.emitLog(
                'info',
                `Scanned WhatsApp "${selectedCategory}": found ${groups.length} chat(s) (${categories.length} filter tab(s) detected).`
            );
            this.broadcastState();

            return { ok: true, ...this.discoveredChats };
        } catch (err) {
            this.discoveredChats = {
                ...this.discoveredChats,
                scanning: false,
                error: err.message,
            };
            if (launchedHere) {
                this.state = prevState;
                this.statusDetail = prevState === 'Idle' ? 'Ready to start' : this.statusDetail;
            }
            this.broadcastState();
            throw err;
        } finally {
            this._isScanningGroups = false;
        }
    }

    /**
     * When global or per-group download date ranges change in Settings, clear
     * `_historyDoneGroups` for affected group(s) so the next cycle rescans cleanly.
     */
    invalidateHistoryForDateRangeChanges(prevSettings, nextSettings) {
        const prevGroups = Array.isArray(prevSettings?.groups) ? prevSettings.groups : [];
        const nextGroups = Array.isArray(nextSettings?.groups) ? nextSettings.groups : [];
        const prevMap = new Map(prevGroups.map((g) => [g.name.trim().toLowerCase(), g]));
        const changedGroupNames = [];

        for (const ng of nextGroups) {
            const key = ng.name.trim().toLowerCase();
            const pg = prevMap.get(key);
            const prevEff = resolveEffectiveDateRange(pg || null, prevSettings);
            const nextEff = resolveEffectiveDateRange(ng, nextSettings);
            if (prevEff.dateFrom !== nextEff.dateFrom || prevEff.dateTo !== nextEff.dateTo) {
                this._historyDoneGroups.delete(key);
                changedGroupNames.push(ng.name);
            }
        }

        const globalChanged =
            String(prevSettings?.downloadDateFrom || '') !== String(nextSettings?.downloadDateFrom || '') ||
            String(prevSettings?.downloadDateTo || '') !== String(nextSettings?.downloadDateTo || '');

        if (globalChanged) {
            // Also clear any previously cached keys not present in nextGroups
            for (const gKey of Array.from(this._historyDoneGroups)) {
                const ng = nextGroups.find((g) => g.name.trim().toLowerCase() === gKey);
                if (!ng || (!ng.dateFrom && !ng.dateTo)) {
                    this._historyDoneGroups.delete(gKey);
                }
            }
        }

        if (changedGroupNames.length > 0 || globalChanged) {
            if (this.state === 'Running') {
                this.rescanRequested = true;
            }
            const label =
                changedGroupNames.length > 0
                    ? changedGroupNames.join(', ')
                    : 'all groups inheriting global range';
            this.emitLog(
                'info',
                `Download date range updated — queued fresh history scan for: ${label}.`,
                null,
                { module: 'watcher' }
            );
        }

        return { changedGroups: changedGroupNames, globalChanged };
    }

    /**
     * Save user-selected WhatsApp group(s) into SQLite settings and optionally
     * start monitoring immediately in the already-open WhatsApp Web session.
     */
    async confirmSelectedGroups({
        groupNames = [],
        startMonitoring = true,
        dateFrom = undefined,
        dateTo = undefined,
    } = {}) {
        const cleaned = [];
        const seen = new Set();
        for (const raw of Array.isArray(groupNames) ? groupNames : []) {
            const name = String(raw || '').trim();
            if (!name) continue;
            const key = name.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            cleaned.push(name);
        }

        if (cleaned.length === 0) {
            throw new Error('Select at least one WhatsApp group first.');
        }

        const currentSettings = this.storage.getSettings();
        const existingGroups = Array.isArray(currentSettings.groups)
            ? currentSettings.groups.map((g) => ({ ...g }))
            : [];

        let addedCount = 0;
        let enabledExistingCount = 0;
        for (const name of cleaned) {
            const existing = existingGroups.find((g) => g.name.toLowerCase() === name.toLowerCase());
            if (existing) {
                if (!existing.enabled) {
                    existing.enabled = true;
                    enabledExistingCount += 1;
                }
            } else {
                existingGroups.push({
                    id: crypto.randomUUID(),
                    name,
                    enabled: true,
                    outputFolder: '',
                    dateFrom: '',
                    dateTo: '',
                });
                addedCount += 1;
            }
        }

        const settingsPatch = { groups: existingGroups };
        if (dateFrom !== undefined) settingsPatch.downloadDateFrom = String(dateFrom || '').trim();
        if (dateTo !== undefined) settingsPatch.downloadDateTo = String(dateTo || '').trim();

        const updatedSettings = await this.storage.updateSettings(settingsPatch);
        this.invalidateHistoryForDateRangeChanges(currentSettings, updatedSettings);
        this.emitLog(
            'success',
            `Configured ${cleaned.length} WhatsApp group(s) (${addedCount} added, ${enabledExistingCount} re-enabled): ${cleaned.join(', ')}`
        );
        this.broadcastState();

        let startedResult = null;
        if (
            startMonitoring &&
            (this.state === 'Selecting Groups' || this.state === 'Idle' || this.state === 'Error')
        ) {
            startedResult = await this.start();
        }

        return {
            ok: true,
            addedCount,
            enabledExistingCount,
            settings: updatedSettings,
            started: Boolean(startedResult?.started),
            message: startedResult?.started
                ? `Saved ${cleaned.length} group(s) and started monitoring.`
                : `Added ${addedCount} group(s) to Settings.`,
        };
    }

    _buildScanReviewKey(item, index) {
        if (!item) return `item-${index}`;
        const base =
            item.kind === 'album' ? item.albumId || item.messageId : getMessageKey(item);
        return String(base || `item-${index}`);
    }

    _clearPendingScanConfirm(result = { confirmed: false, selectedItems: [] }) {
        const pending = this._pendingScanConfirm;
        this._pendingScanConfirm = null;
        this.pendingScanReview = null;
        if (pending && typeof pending.resolve === 'function') {
            pending.resolve(result);
        }
    }

    /**
     * Pause after scanning a group and hold matched items in memory until the user
     * explicitly confirms which items to download (or skips / stops).
     */
    awaitScanConfirmation(pendingPhotos, meta = {}) {
        const items = Array.isArray(pendingPhotos) ? pendingPhotos : [];
        if (items.length === 0) {
            return Promise.resolve({ confirmed: false, selectedItems: [] });
        }
        this._clearPendingScanConfirm({ confirmed: false, selectedItems: [] });

        const byKey = new Map();
        const reviewItems = items.map((item, idx) => {
            let key = this._buildScanReviewKey(item, idx);
            if (byKey.has(key)) key = `${key}#${idx}`;
            byKey.set(key, item);
            const photoCount = Math.max(
                1,
                Number(item.estimatedRemaining || item.estimatedCount || 1)
            );
            return {
                key,
                kind: item.kind === 'album' ? 'album' : 'photo',
                sender: String(item.senderNumber || item.sender || 'UnknownSender'),
                timestamp: String(item.timestamp || ''),
                caption: String(item.caption || ''),
                photoCount,
            };
        });

        const estimatedPhotos = reviewItems.reduce((sum, r) => sum + r.photoCount, 0);
        const review = {
            id: crypto.randomUUID(),
            mode: meta.mode === 'caption' ? 'caption' : 'history',
            groupName: String(meta.groupName || ''),
            query: String(meta.query || ''),
            scannedTotal: Number(meta.scannedTotal) || estimatedPhotos,
            alreadyDownloaded: Number(meta.alreadyDownloaded) || 0,
            skippedOutOfRange: Number(meta.skippedOutOfRange) || 0,
            estimatedPhotos,
            items: reviewItems,
        };

        this.pendingScanReview = review;
        this.state = 'Confirming Download';
        this.progress = {
            ...this.progress,
            phase: 'confirming',
            currentGroup: review.groupName,
            scannedTotal: review.scannedTotal,
            alreadyDownloaded: review.alreadyDownloaded,
            totalToDownload: estimatedPhotos,
            completed: 0,
            percent: 0,
            currentLabel:
                review.mode === 'caption'
                    ? `Waiting to confirm ${estimatedPhotos} photo(s) matching "${review.query}" in "${review.groupName}"`
                    : `Waiting to confirm ${estimatedPhotos} photo(s) in "${review.groupName}"`,
        };
        this.statusDetail = this.progress.currentLabel;
        this.emitLog(
            'info',
            `Scan paused for confirmation: ${reviewItems.length} item(s) (~${estimatedPhotos} photo(s)) ready in "${review.groupName}".`,
            null,
            { module: 'whatsapp' }
        );
        this.broadcastState({ immediate: true });

        return new Promise((resolve) => {
            this._pendingScanConfirm = { reviewId: review.id, byKey, resolve };
        });
    }

    confirmScanDownload(selectedKeys = []) {
        if (!this._pendingScanConfirm || !this.pendingScanReview) {
            throw new Error('No scanned photos are currently waiting for confirmation.');
        }
        const keys = Array.isArray(selectedKeys) ? selectedKeys.map((k) => String(k)) : [];
        const { byKey } = this._pendingScanConfirm;
        const selectedItems = [];
        const seen = new Set();
        for (const key of keys) {
            if (seen.has(key)) continue;
            const item = byKey.get(key);
            if (item) {
                seen.add(key);
                selectedItems.push(item);
            }
        }
        if (selectedItems.length === 0) {
            throw new Error('Select at least one photo or album to download.');
        }

        const estimatedSelected = selectedItems.reduce(
            (sum, item) => sum + Math.max(1, Number(item.estimatedRemaining || item.estimatedCount || 1)),
            0
        );
        const groupName = this.pendingScanReview.groupName;
        this.state = 'Running';
        this.statusDetail = `Starting download of ~${estimatedSelected} selected photo(s) from "${groupName}"...`;
        this._clearPendingScanConfirm({ confirmed: true, selectedItems });
        this.emitLog(
            'info',
            `Confirmed download of ${selectedItems.length} item(s) (~${estimatedSelected} photo(s)) from "${groupName}".`,
            null,
            { module: 'whatsapp' }
        );
        this.broadcastState({ immediate: true });
        return {
            ok: true,
            selectedCount: selectedItems.length,
            message: `Starting download of ${estimatedSelected} selected photo(s) from "${groupName}".`,
        };
    }

    cancelScanDownload() {
        if (!this._pendingScanConfirm || !this.pendingScanReview) {
            return { ok: true, message: 'No pending scan review to cancel.' };
        }
        const groupName = this.pendingScanReview.groupName;
        this.state = 'Running';
        this.statusDetail = `Skipped downloading scanned photos from "${groupName}".`;
        this._clearPendingScanConfirm({ confirmed: false, selectedItems: [] });
        this.emitLog(
            'info',
            `Skipped downloading scanned photos from "${groupName}".`,
            null,
            { module: 'whatsapp' }
        );
        this.broadcastState({ immediate: true });
        return {
            ok: true,
            message: `Skipped downloading photos from "${groupName}".`,
        };
    }

    finishScanAndReview() {
        if (this.progress.phase !== 'scanning') {
            return { ok: false, message: 'No group scan is currently running.' };
        }
        this.finishScanRequested = true;
        this.statusDetail = 'Finishing scan early — preparing matched photos for review...';
        this.emitLog(
            'info',
            'Early scan finish requested — opening review with photos found so far.',
            null,
            { module: 'whatsapp' }
        );
        this.broadcastState({ immediate: true });
        return {
            ok: true,
            message: 'Stopping scan and opening review with photos found so far.',
        };
    }

    async requestRescan() {
        if (this.state === 'Confirming Download') {
            return { ok: false, message: 'Confirm or skip the pending scan review first.' };
        }
        if (this.state === 'Running') {
            if (this.progress.phase === 'scanning' || this.progress.phase === 'downloading') {
                return { ok: false, message: 'A history scan or download pass is already in progress.' };
            }
            this._historyDoneGroups.clear();
            this.rescanRequested = true;
            this.emitLog('info', 'Full history rescan requested for all enabled groups...');
            this.broadcastState();
            return { ok: true, message: 'Full history rescan queued.' };
        }
        return this.start();
    }

    async pause() {
        if (this.state !== 'Running' && this.state !== 'Starting' && this.state !== 'Waiting for QR') {
            return { paused: false, message: `Cannot pause while ${this.state}.` };
        }
        this.pauseRequested = true;
        this.state = 'Pausing';
        this.statusDetail = 'Finishing current item before pausing...';
        this.emitLog('info', 'Pause requested — finishing current file cleanly.');
        this.broadcastState();
        return { paused: true, message: 'Pause requested.' };
    }

    async stop({ closeBrowser = true, force = false } = {}) {
        if (this.state === 'Idle' && !force) {
            this._stopDiskSyncTimer();
            if (closeBrowser) await this.extractor.close();
            return { stopped: true, message: 'Already stopped.' };
        }

        if (this.state === 'Stopping' && !force) {
            return { stopped: false, message: 'Already stopping — click Force Stop if it does not finish in a few seconds.' };
        }

        const prevState = this.state;
        this.stopRequested = true;
        this.pauseRequested = false;
        this.finishScanRequested = false;
        this._initialHistoryConfirmDone = false;
        this._clearPendingScanConfirm({ confirmed: false, selectedItems: [] });

        if (typeof this.extractor.abortActiveLaunch === 'function') {
            this.extractor.abortActiveLaunch();
        }

        if (force) {
            this._activeRunToken += 1;
            this._loopPromise = null;
            this._discoveryPromise = null;
            this.discoveredChats.scanning = false;
            this.emitLog('warn', 'Force Stop requested — resetting watcher state and closing browser.');
            if (closeBrowser) {
                await this.extractor.close().catch(() => {});
            }
            await this.storage.flush();
            this.currentBatch = null;
            this.qrDataUrl = null;
            this.qrUpdatedAt = null;
            this.progress = createInitialProgress();
            this.state = 'Idle';
            this.statusDetail = 'Force stopped cleanly — ready to start';
            this.broadcastState();
            return { stopped: true, forced: true, message: 'Watcher force-stopped and reset to Idle.' };
        }

        this.state = 'Stopping';
        this.statusDetail = 'Stopping watcher and closing browser safely...';
        this.emitLog('info', 'Stop requested — persisting state and shutting down browser safely.');
        this.broadcastState();

        if (closeBrowser && (prevState === 'Starting' || prevState === 'Waiting for QR' || prevState === 'Selecting Groups')) {
            await this.extractor.close().catch(() => {});
        }

        const pendingPromises = [this._loopPromise, this._discoveryPromise].filter(Boolean);
        let timedOut = false;
        if (pendingPromises.length > 0) {
            const graceMs = Math.max(200, Number(this._stopGraceTimeoutMs) || 10000);
            await Promise.race([
                Promise.allSettled(pendingPromises),
                new Promise((resolve) => {
                    setTimeout(() => {
                        timedOut = true;
                        resolve();
                    }, graceMs);
                }),
            ]);
        }

        if (timedOut) {
            this._activeRunToken += 1;
            this._loopPromise = null;
            this._discoveryPromise = null;
            this.emitLog('warn', 'Graceful stop timed out — force-closing browser and resetting to Idle.');
        }

        this.discoveredChats.scanning = false;
        await this.storage.flush();
        if (closeBrowser) {
            await this.extractor.close().catch(() => {});
        }

        this.currentBatch = null;
        this.qrDataUrl = null;
        this.qrUpdatedAt = null;
        this.progress = createInitialProgress();
        this.state = 'Idle';
        this.statusDetail = timedOut ? 'Stopped (timeout recovery) — ready to start' : 'Stopped cleanly';
        this.broadcastState();
        return { stopped: true, timedOut, message: 'Watcher stopped cleanly.' };
    }

    async resetWhatsAppProfile() {
        if (this.state !== 'Idle' && this.state !== 'Error') {
            await this.stop({ closeBrowser: true, force: true });
        }
        if (typeof this.extractor.resetProfile !== 'function') {
            throw new Error('Browser profile reset is not supported by the current extractor.');
        }
        const res = await this.extractor.resetProfile();
        this.statusDetail = 'WhatsApp browser profile reset — click Start Watcher to scan QR';
        this.broadcastState();
        return {
            ok: true,
            removed: res.removed || [],
            message: 'WhatsApp browser profile cleared cleanly. Click Start Watcher to scan a fresh QR code.',
        };
    }

    async _waitIfPaused() {
        if (!this.pauseRequested || this.stopRequested) return false;
        this.state = 'Paused';
        this.statusDetail = 'Paused cleanly (browser kept open)';
        await this.storage.flush();
        this.broadcastState();

        while (this.pauseRequested && !this.stopRequested) {
            await new Promise((r) => setTimeout(r, 300));
        }

        if (this.stopRequested) return true;
        this.state = 'Running';
        this.statusDetail = `Watching "${this.storage.getSettings().groupName}"`;
        this.broadcastState();
        return false;
    }

    _runWatcherLoop(runToken = this._activeRunToken) {
        return runWatcherLoop(this, runToken);
    }

    _runHistoryScanAndDownload(uploader, settings, shouldInterrupt, groupCtx = {}) {
        return runHistoryScanAndDownload(this, uploader, settings, shouldInterrupt, groupCtx);
    }

    _downloadPhotoQueue(pendingItems, uploader, settings, meta = {}) {
        return downloadPhotoQueue(this, pendingItems, uploader, settings, meta);
    }

    _processSinglePhotoMessage(msg, uploader, settings, shouldInterrupt, options = {}) {
        return processSinglePhotoMessage(this, msg, uploader, settings, shouldInterrupt, options);
    }

    retryFailed(specificId = null) {
        return retryFailed(this, specificId);
    }
}

module.exports = {
    HOST,
    PORT,
    createInitialProgress,
    WatcherController,
};
