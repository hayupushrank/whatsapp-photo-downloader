const path = require('path');
const crypto = require('crypto');

const { StateStorage } = require('../storage/StateStorage');
const {
    BatchManager,
    computeSha256,
    extractAnchorCode,
    evaluatePhotoException,
    resolveGroupOutputFolder,
    resolveExtension,
    formatPhotoFilename,
} = require('../services/batcher');
const { createDriveUploader } = require('../services/driveUploader');
const {
    testSheetsConnection,
    exportPhotosToGoogleSheet,
} = require('../services/sheetsExporter');
const {
    LocalOcrEngine,
    reverseGeocode,
} = require('../services/photoValidator');
const { WhatsAppExtractor } = require('../whatsapp/WhatsAppExtractor');
const { randomBetween, interruptibleSleep } = require('../whatsapp/parsers');
const {
    createInitialValidationProgress,
    validatePhotos,
    cancelValidation,
    manualValidatePhoto,
} = require('./validationRunner');
const {
    getDefaultPaths,
    isHeadlessMode,
    isRunningInDocker,
    resolveBindHost,
} = require('../utils/appPaths');

const HOST = resolveBindHost();
const PORT = Number(process.env.PORT) || 3000;

function createInitialProgress() {
    return {
        phase: 'idle', // 'idle' | 'scanning' | 'downloading' | 'monitoring'
        currentGroup: null,
        groupIndex: 0,
        totalGroups: 0,
        scannedTotal: 0,
        alreadyDownloaded: 0,
        totalToDownload: 0,
        completed: 0,
        savedCount: 0,
        duplicateCount: 0,
        failedCount: 0,
        percent: 0,
        scrollSteps: 0,
        currentLabel: '',
    };
}

/**
 * Coordinates the WhatsApp Web watcher loop, slow-pacing delays,
 * batch clustering, dup_ duplicate tagging, full-history scanning,
 * progress reporting, validation pipeline, retry queue, and SSE live updates.
 */
class WatcherController {
    constructor({ storage, extractorFactory, uploaderFactory, ocrEngine, geocodeFn } = {}) {
        this.storage = storage || new StateStorage();
        this.batcher = new BatchManager(this.storage);
        this.uploaderFactory = uploaderFactory || createDriveUploader;
        this.ocrEngine = ocrEngine || new LocalOcrEngine();
        this.geocodeFn = geocodeFn || reverseGeocode;

        this.state = 'Idle'; // Idle | Starting | Waiting for QR | Selecting Groups | Running | Pausing | Paused | Stopping | Error
        this.statusDetail = 'Ready to start';
        this.qrDataUrl = null;
        this.qrUpdatedAt = null;
        this.currentBatch = null;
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
        this.isRetrying = false;
        this._historyDoneGroups = new Set();
        this._loopPromise = null;
        this._discoveryPromise = null;
        this._activeRunToken = 0;
        this._stopGraceTimeoutMs = 10000;
        this._isScanningGroups = false;
        this._sseClients = new Set();
        this._diskSyncTimer = null;
        this._isReconcilingDisk = false;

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
        // Recover any stale 'Saving' batches left over from a previous interrupted run before reconciling
        for (const batch of this.storage.getBatches()) {
            if (batch.status === 'Saving') {
                await this.storage.setBatchStatus(batch.batchId, 'Done');
            }
        }
        await this.reconcileWithDisk({ silent: false });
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
            },
        });

        const parts = [];
        if (result.inserted > 0) parts.push(`${result.inserted} new row(s) added`);
        if (result.updated > 0) parts.push(`${result.updated} row(s) updated`);
        if (result.resolvedDriveUrls > 0) parts.push(`${result.resolvedDriveUrls} Drive URL(s) resolved`);
        if (result.pendingDriveSync > 0) parts.push(`${result.pendingDriveSync} awaiting Drive sync`);

        const summary =
            parts.length > 0
                ? `Google Sheets export complete: ${parts.join(', ')}.`
                : `Google Sheets export checked ${result.totalProcessed} photo(s).`;

        this.emitLog(result.pendingDriveSync > 0 ? 'warn' : 'success', summary);
        this.broadcastState();

        return {
            ...result,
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

    _ensureDiskSyncTimer() {
        if (this._diskSyncTimer || this._sseClients.size === 0) return;
        this._diskSyncTimer = setInterval(() => {
            if (this._sseClients.size === 0) {
                this._stopDiskSyncTimer();
                return;
            }
            this.reconcileWithDisk({ silent: false }).catch(() => {});
        }, 5000);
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

    _sendSseEvent(res, eventName, data) {
        try {
            res.write(`event: ${eventName}\n`);
            res.write(`data: ${JSON.stringify(data)}\n\n`);
        } catch {
            this._sseClients.delete(res);
        }
    }

    broadcast(eventName, data) {
        for (const client of this._sseClients) {
            this._sendSseEvent(client, eventName, data);
        }
    }

    broadcastState() {
        this.broadcast('snapshot', this.getPublicStatus());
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
        console.log(`${entry.timestamp} ${prefix} ${entry.message}`);
        this.broadcast('log', entry);
        return entry;
    }

    async start() {
        if (this.state === 'Stopping') {
            return { started: false, message: 'Watcher is currently stopping. Wait a moment or click Force Stop.' };
        }
        if (this.state === 'Running' || this.state === 'Starting' || this.state === 'Waiting for QR') {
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
        this._historyDoneGroups.clear();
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
     * Save user-selected WhatsApp group(s) into SQLite settings and optionally
     * start monitoring immediately in the already-open WhatsApp Web session.
     */
    async confirmSelectedGroups({ groupNames = [], startMonitoring = true } = {}) {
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
                });
                addedCount += 1;
            }
        }

        const updatedSettings = await this.storage.updateSettings({ groups: existingGroups });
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

    async requestRescan() {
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

    _getMessageKey(msg) {
        if (msg && msg.messageId) return String(msg.messageId);
        return `fallback:${msg?.sender || 'UnknownSender'}|${msg?.timestamp || ''}|${String(
            msg?.caption || ''
        ).slice(0, 40)}`;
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

    async _runWatcherLoop(runToken = this._activeRunToken) {
        const isStale = () => runToken !== this._activeRunToken;
        const shouldInterrupt = () => this.stopRequested || this.pauseRequested || isStale();

        try {
            const initialSettings = this.storage.getSettings();
            await this.extractor.launch({
                shouldInterrupt: () => this.stopRequested || isStale(),
                browserChannel: initialSettings.browserChannel,
            });
            if (this.stopRequested || isStale()) return;

            const loggedIn = await this.extractor.waitForLogin(() => this.stopRequested || isStale());
            if (!loggedIn || this.stopRequested || isStale()) return;

            this.state = 'Running';
            this.statusDetail = 'WhatsApp Web connected — starting group rotation...';
            this.broadcastState();

            while (!this.stopRequested) {
                if (await this._waitIfPaused()) break;

                await this.reconcileWithDisk({ silent: false });
                const currentSettings = this.storage.getSettings();
                const enabledGroups = this.storage.getEnabledGroups();
                if (enabledGroups.length === 0) {
                    this.statusDetail = 'No enabled WhatsApp groups configured in Settings.';
                    this.broadcastState();
                    await interruptibleSleep(currentSettings.pollIntervalMs, shouldInterrupt);
                    continue;
                }

                if (this.rescanRequested) {
                    this._historyDoneGroups.clear();
                    this.rescanRequested = false;
                }

                for (let gIdx = 0; gIdx < enabledGroups.length; gIdx += 1) {
                    if (this.stopRequested) break;
                    if (await this._waitIfPaused()) break;

                    const group = enabledGroups[gIdx];
                    const groupKey = group.name.trim().toLowerCase();
                    const groupOutputRoot = resolveGroupOutputFolder(group, currentSettings.driveSyncFolder);
                    const uploader = this.uploaderFactory({
                        ...currentSettings,
                        driveSyncFolder: groupOutputRoot,
                    });

                    this.progress.currentGroup = group.name;
                    this.progress.groupIndex = gIdx + 1;
                    this.progress.totalGroups = enabledGroups.length;

                    await this.extractor.openGroup(group.name, shouldInterrupt);
                    if (this.stopRequested || this.pauseRequested) break;

                    // PASS 1 (per group): Full History Scan -> Count -> Download All
                    if (!this._historyDoneGroups.has(groupKey)) {
                        const completed = await this._runHistoryScanAndDownload(
                            uploader,
                            currentSettings,
                            shouldInterrupt,
                            {
                                groupName: group.name,
                                outputRoot: groupOutputRoot,
                                groupIndex: gIdx + 1,
                                totalGroups: enabledGroups.length,
                            }
                        );
                        if (this.stopRequested || this.pauseRequested) break;

                        if (completed) {
                            this._historyDoneGroups.add(groupKey);
                            await this.extractor.scrollToBottom();
                        }
                    } else {
                        // PASS 2+: Gentle monitoring at the bottom for newly arrived photos & albums
                        const visible = await this.extractor.scanVisiblePhotoMessages(currentSettings.mediaFilters);
                        const pendingNew = [];
                        for (const msg of visible) {
                            if (msg.kind === 'album') {
                                const albumKey = msg.albumId || msg.messageId;
                                if (!this.storage.isAlbumCompleted(albumKey)) {
                                    const est = Math.max(1, Number(msg.estimatedCount) || 1);
                                    const doneSoFar = Math.min(est, this.storage.countProcessedForAlbum(albumKey));
                                    pendingNew.push({
                                        ...msg,
                                        estimatedRemaining: Math.max(1, est - doneSoFar),
                                    });
                                }
                            } else if (!this.storage.hasProcessedMessage(this._getMessageKey(msg))) {
                                pendingNew.push({ ...msg, estimatedRemaining: 1 });
                            }
                        }

                        if (pendingNew.length > 0) {
                            const estNewPhotos = pendingNew.reduce(
                                (sum, item) => sum + Math.max(1, Number(item.estimatedRemaining || 1)),
                                0
                            );
                            this.emitLog(
                                'info',
                                `[${group.name}] Found ~${estNewPhotos} new undownloaded photo(s). Starting download...`
                            );
                            await this._downloadPhotoQueue(pendingNew, uploader, currentSettings, {
                                groupName: group.name,
                                outputRoot: groupOutputRoot,
                                groupIndex: gIdx + 1,
                                totalGroups: enabledGroups.length,
                                scannedTotal: visible.reduce(
                                    (sum, m) =>
                                        sum + (m.kind === 'album' ? Math.max(1, Number(m.estimatedCount) || 1) : 1),
                                    0
                                ),
                                alreadyDownloaded: 0,
                                preferredDirection: 'down',
                            });
                            if (this.stopRequested) break;

                            this.progress = {
                                ...this.progress,
                                phase: 'monitoring',
                                currentGroup: group.name,
                                groupIndex: gIdx + 1,
                                totalGroups: enabledGroups.length,
                                percent: 100,
                                currentLabel: `[${group.name}] Synced ${this.progress.completed}/${this.progress.totalToDownload} new photo(s) · Monitoring`,
                            };
                        }
                    }

                    // Brief human-like delay before switching to the next group
                    if (gIdx < enabledGroups.length - 1 && !this.stopRequested && !this.pauseRequested) {
                        const switchWait = randomBetween(
                            currentSettings.scrollDelayMinMs,
                            currentSettings.scrollDelayMaxMs
                        );
                        this.statusDetail = `Finished pass on "${group.name}" — switching to next group in ${switchWait} ms...`;
                        this.broadcastState();
                        await interruptibleSleep(switchWait, shouldInterrupt);
                    }
                }

                if (this.stopRequested || this.pauseRequested) continue;

                this.currentBatch = null;
                const groupSummary =
                    enabledGroups.length === 1
                        ? `"${enabledGroups[0].name}"`
                        : `${enabledGroups.length} groups`;
                this.statusDetail = `Monitoring ${groupSummary} — next check in ${Math.round(
                    currentSettings.pollIntervalMs / 1000
                )}s`;
                this.broadcastState();
                await this.storage.flush();

                await interruptibleSleep(
                    currentSettings.pollIntervalMs,
                    () => this.stopRequested || this.pauseRequested || this.rescanRequested
                );
            }
        } catch (err) {
            if (isStale()) return;
            this.state = 'Error';
            this.statusDetail = err.message;
            this.emitLog('error', `Watcher stopped due to error: ${err.message}`);
            await this.storage.flush();
            this.broadcastState();
        } finally {
            if (isStale()) return;
            this.currentBatch = null;
            if (this.stopRequested) {
                await this.storage.flush();
                await this.extractor.close();
                this.qrDataUrl = null;
                this.qrUpdatedAt = null;
                this.progress = createInitialProgress();
                this.state = 'Idle';
                this.statusDetail = 'Stopped cleanly';
                this.broadcastState();
            }
        }
    }

    /**
     * Phase 1: Scan all photos from previous history to the latest and count undownloaded items.
     * Phase 2: Download all undownloaded photos chronologically (oldest -> latest) with live progress.
     */
    async _runHistoryScanAndDownload(uploader, settings, shouldInterrupt, groupCtx = {}) {
        const groupName = groupCtx.groupName || settings.groupName || '';
        const outputRoot =
            groupCtx.outputRoot ||
            (uploader && typeof uploader.getOutputPath === 'function'
                ? uploader.getOutputPath()
                : settings.driveSyncFolder);
        const groupIndex = groupCtx.groupIndex || 1;
        const totalGroups = groupCtx.totalGroups || 1;
        const maxSteps =
            settings.scanFullHistory !== false
                ? 5000
                : Math.max(1, Number(settings.maxScrollStepsPerPass) || 8);

        this.progress = {
            ...createInitialProgress(),
            phase: 'scanning',
            currentGroup: groupName,
            groupIndex,
            totalGroups,
            currentLabel: `Scanning chat history of "${groupName}" to count undownloaded photos...`,
        };
        this.statusDetail = this.progress.currentLabel;
        this.emitLog(
            'info',
            `Scanning group "${groupName}" from previous history to latest to count undownloaded photos...`
        );
        this.broadcastState();

        const scanResult = await this.extractor.scanFullGroupHistory({
            isAlreadyDownloaded: (id) => this.storage.hasProcessedMessage(id),
            isAlbumCompleted: (albumId) => this.storage.isAlbumCompleted(albumId),
            getAlbumDownloadedCount: (albumId) => this.storage.countProcessedForAlbum(albumId),
            mediaFilters: settings.mediaFilters,
            onProgress: ({ scannedTotal, alreadyDownloaded, pendingCount, scrollSteps }) => {
                this.progress = {
                    ...this.progress,
                    phase: 'scanning',
                    currentGroup: groupName,
                    groupIndex,
                    totalGroups,
                    scannedTotal,
                    alreadyDownloaded,
                    totalToDownload: pendingCount,
                    scrollSteps,
                    percent: 0,
                    currentLabel: `Scanning "${groupName}" (step ${scrollSteps}) — found ${scannedTotal} photo(s): ${pendingCount} not downloaded yet, ${alreadyDownloaded} already saved`,
                };
                this.statusDetail = this.progress.currentLabel;
                this.broadcastState();
            },
            shouldInterrupt,
            scrollDelayMinMs: settings.scrollDelayMinMs,
            scrollDelayMaxMs: settings.scrollDelayMaxMs,
            maxSteps,
        });

        if (scanResult.interrupted || this.stopRequested || this.pauseRequested) {
            return false;
        }

        const pendingPhotos = scanResult.pendingPhotos || [];
        const estimatedPendingTotal =
            scanResult.estimatedPendingPhotos ??
            pendingPhotos.reduce(
                (sum, item) => sum + Math.max(1, Number(item.estimatedRemaining || item.estimatedCount || 1)),
                0
            );

        this.emitLog(
            'info',
            `History scan complete (${scanResult.scrollSteps} scroll step(s)): ${scanResult.scannedTotal} total photo(s) found — ${estimatedPendingTotal} to download, ${scanResult.alreadyDownloadedCount} already downloaded.`
        );

        if (pendingPhotos.length === 0) {
            this.progress = {
                ...createInitialProgress(),
                phase: 'monitoring',
                currentGroup: groupName,
                groupIndex,
                totalGroups,
                scannedTotal: scanResult.scannedTotal,
                alreadyDownloaded: scanResult.alreadyDownloadedCount,
                totalToDownload: 0,
                completed: 0,
                percent: 100,
                scrollSteps: scanResult.scrollSteps,
                currentLabel: `All ${scanResult.scannedTotal} photo(s) in "${groupName}" are already downloaded.`,
            };
            this.statusDetail = this.progress.currentLabel;
            this.broadcastState();
            return true;
        }

        await this._downloadPhotoQueue(pendingPhotos, uploader, settings, {
            groupName,
            outputRoot,
            groupIndex,
            totalGroups,
            scannedTotal: scanResult.scannedTotal,
            alreadyDownloaded: scanResult.alreadyDownloadedCount,
            scrollSteps: scanResult.scrollSteps,
            preferredDirection: 'down',
        });

        if (this.stopRequested) return false;

        this.progress = {
            ...this.progress,
            phase: 'monitoring',
            currentGroup: groupName,
            groupIndex,
            totalGroups,
            percent: 100,
            currentLabel: `History sync complete: ${this.progress.completed}/${this.progress.totalToDownload} processed (${this.progress.savedCount} saved, ${this.progress.duplicateCount} dup_, ${this.progress.failedCount} failed)`,
        };
        this.emitLog(
            'success',
            `${this.progress.currentLabel}. Now monitoring bottom of chat for new photos.`
        );
        this.broadcastState();
        return true;
    }

    /**
     * Download a counted queue of photo & album items in chronological order (oldest -> latest),
     * reconciling hidden +N album totals as albums open, updating `this.progress` after every photo,
     * and supporting in-place Pause/Resume.
     */
    async _downloadPhotoQueue(pendingItems, uploader, settings, meta = {}) {
        const groupName = meta.groupName || settings.groupName || '';
        const outputRoot =
            meta.outputRoot ||
            (uploader && typeof uploader.getOutputPath === 'function'
                ? uploader.getOutputPath()
                : settings.driveSyncFolder);
        const groupIndex = meta.groupIndex || 1;
        const totalGroups = meta.totalGroups || 1;
        const initialTotal = pendingItems.reduce(
            (sum, item) => sum + Math.max(1, Number(item.estimatedRemaining || item.estimatedCount || 1)),
            0
        );
        const preferredDirection = meta.preferredDirection || 'down';
        const touchedBatchIds = new Set();

        const recomputePercent = () => {
            const denom = Math.max(1, this.progress.totalToDownload);
            this.progress.percent = Math.min(100, Math.round((this.progress.completed / denom) * 100));
        };

        this.progress = {
            phase: 'downloading',
            currentGroup: groupName,
            groupIndex,
            totalGroups,
            scannedTotal: meta.scannedTotal ?? initialTotal,
            alreadyDownloaded: meta.alreadyDownloaded ?? 0,
            totalToDownload: initialTotal,
            completed: 0,
            savedCount: 0,
            duplicateCount: 0,
            failedCount: 0,
            percent: 0,
            scrollSteps: meta.scrollSteps ?? 0,
            currentLabel: `Preparing to download ${initialTotal} photo(s) from "${groupName}" (oldest → latest)...`,
        };
        this.statusDetail = this.progress.currentLabel;
        this.broadcastState();

        for (let idx = 0; idx < pendingItems.length; idx += 1) {
            if (this.stopRequested) break;
            if (await this._waitIfPaused()) break;

            const item = pendingItems[idx];

            // Hidden +N Album Extraction
            if (item.kind === 'album' && typeof this.extractor.extractAlbumPhotos === 'function') {
                const albumId = item.albumId || item.messageId;
                const estimatedForAlbum = Math.max(1, Number(item.estimatedRemaining || item.estimatedCount || 1));
                let albumReconciled = false;

                this.progress.currentLabel = `Opening album from ${item.senderNumber || item.sender || 'UnknownSender'} (~${estimatedForAlbum} photo(s))...`;
                this.statusDetail = this.progress.currentLabel;
                this.broadcastState();

                try {
                    const albumRes = await this.extractor.extractAlbumPhotos(item, {
                        isItemDownloaded: (itemKey) => this.storage.hasProcessedMessage(itemKey),
                        preferredDirection,
                        shouldInterrupt: () => this.stopRequested || this.pauseRequested,
                        onAlbumOpened: ({ totalPhotos, remainingPhotos, skippedVideos }) => {
                            if (!albumReconciled) {
                                albumReconciled = true;
                                const delta = remainingPhotos - estimatedForAlbum;
                                this.progress.totalToDownload = Math.max(
                                    this.progress.completed,
                                    this.progress.totalToDownload + delta
                                );
                                this.progress.scannedTotal = Math.max(
                                    this.progress.totalToDownload + this.progress.alreadyDownloaded,
                                    this.progress.scannedTotal + delta
                                );
                                recomputePercent();
                                const videoNote = skippedVideos > 0 ? `, skipped ${skippedVideos} video(s)` : '';
                                this.emitLog(
                                    'info',
                                    `Album opened: ${totalPhotos} photo(s) total (${remainingPhotos} remaining${videoNote}).`
                                );
                                this.broadcastState();
                            }
                        },
                        onItemExtracted: async (photoPayload) => {
                            if (this.stopRequested) return;
                            if (await this._waitIfPaused()) return;

                            const perPhotoCaption = photoPayload.caption || '';
                            const perPhotoHasMatch = Boolean(
                                perPhotoCaption && extractAnchorCode(perPhotoCaption, settings.captionRegex)
                            );
                            const effectiveCaption = perPhotoHasMatch
                                ? perPhotoCaption
                                : item.caption || perPhotoCaption;

                            const result = await this._saveExtractedPhoto({
                                msg: {
                                    messageId: photoPayload.itemKey,
                                    sender: photoPayload.sender || item.sender,
                                    senderNumber: photoPayload.senderNumber || item.senderNumber,
                                    timestamp: photoPayload.timestamp || item.timestamp,
                                    caption: effectiveCaption,
                                },
                                extracted: photoPayload,
                                uploader,
                                settings,
                                groupName,
                                outputRoot,
                                albumId,
                            });

                            if (result.batchId) {
                                touchedBatchIds.add(result.batchId);
                            }

                            this.progress.completed += 1;
                            if (result.ok && result.duplicate) {
                                this.progress.duplicateCount += 1;
                            } else if (result.ok && result.saved) {
                                this.progress.savedCount += 1;
                            } else if (!result.ok) {
                                this.progress.failedCount += 1;
                            }
                            if (this.progress.completed > this.progress.totalToDownload) {
                                this.progress.totalToDownload = this.progress.completed;
                            }
                            recomputePercent();
                            this.progress.currentLabel = `Downloading ${this.progress.completed} of ${this.progress.totalToDownload} · ${item.senderNumber || item.sender || 'UnknownSender'} (album)`;
                            this.statusDetail = this.progress.currentLabel;
                            this.broadcastState();

                            await this.storage.upsertAlbumProgress(albumId, {
                                totalPhotos: photoPayload.total || item.estimatedCount,
                                downloadedCount: this.storage.countProcessedForAlbum(albumId),
                                completed: false,
                            });

                            if (result.saved && !this.stopRequested && !this.pauseRequested) {
                                const saveWait = randomBetween(settings.saveDelayMinMs, settings.saveDelayMaxMs);
                                await interruptibleSleep(saveWait, () => this.stopRequested || this.pauseRequested);
                            }
                        },
                        onItemError: async (errPayload) => {
                            await this.storage.enqueueRetry({
                                messageId: errPayload.itemKey,
                                groupName,
                                sender: errPayload.sender || item.sender,
                                senderNumber: errPayload.senderNumber || item.senderNumber,
                                timestamp: errPayload.timestamp || item.timestamp,
                                caption: errPayload.caption || item.caption || '',
                                error: errPayload.error ? errPayload.error.message : 'Album item extraction failed',
                            });
                            this.progress.completed += 1;
                            this.progress.failedCount += 1;
                            recomputePercent();
                            this.emitLog(
                                'error',
                                `Failed album item (${errPayload.itemKey}): ${errPayload.error?.message || 'Unknown error'} — added to Retry Queue.`
                            );
                            this.broadcastState();
                        },
                    });

                    if (!albumRes.interrupted && albumRes.totalPhotos <= 0) {
                        // Never silently mark a 0-photo album as completed; queue it for retry
                        // and advance progress so the bar doesn't stall below 100%.
                        await this.storage.enqueueRetry({
                            kind: 'album',
                            messageId: albumId,
                            albumId,
                            groupName,
                            sender: item.sender,
                            senderNumber: item.senderNumber,
                            timestamp: item.timestamp,
                            caption: item.caption || '',
                            estimatedCount: item.estimatedCount || estimatedForAlbum,
                            plusOverlayCount: item.plusOverlayCount || 0,
                            error: 'Album opened with 0 photos detected (skipped marking completed).',
                        });
                        this.progress.failedCount += 1;
                        if (!albumReconciled) {
                            this.progress.totalToDownload = Math.max(
                                this.progress.completed + 1,
                                this.progress.totalToDownload - (estimatedForAlbum - 1)
                            );
                        }
                        this.progress.completed = Math.min(
                            this.progress.totalToDownload,
                            this.progress.completed + 1
                        );
                        recomputePercent();
                        this.emitLog(
                            'error',
                            `Album from ${item.senderNumber || item.sender} (${albumId}) yielded 0 photos — added to Retry Queue (not marked completed).`
                        );
                        this.broadcastState();
                    } else if (!albumRes.interrupted && !albumRes.hadErrors && albumRes.totalPhotos > 0) {
                        await this.storage.upsertAlbumProgress(albumId, {
                            totalPhotos: albumRes.totalPhotos,
                            downloadedCount: this.storage.countProcessedForAlbum(albumId),
                            completed: true,
                        });
                    }
                } catch (err) {
                    await this.storage.enqueueRetry({
                        kind: 'album',
                        messageId: albumId,
                        albumId,
                        groupName,
                        sender: item.sender,
                        senderNumber: item.senderNumber,
                        timestamp: item.timestamp,
                        caption: item.caption || '',
                        estimatedCount: item.estimatedCount || estimatedForAlbum,
                        plusOverlayCount: item.plusOverlayCount || 0,
                        error: err.message,
                    });
                    this.progress.failedCount += 1;
                    this.progress.completed = Math.min(
                        this.progress.totalToDownload,
                        this.progress.completed + 1
                    );
                    recomputePercent();
                    this.emitLog(
                        'error',
                        `Failed to open album from ${item.senderNumber || item.sender} (${albumId}): ${err.message} — added to Retry Queue.`
                    );
                    this.broadcastState();
                }

                continue;
            }

            // Regular Single Photo Extraction
            this.progress.currentLabel = `Downloading ${this.progress.completed + 1} of ${this.progress.totalToDownload} · ${item.senderNumber || item.sender || 'UnknownSender'}`;
            this.statusDetail = this.progress.currentLabel;
            this.broadcastState();

            const result = await this._processSinglePhotoMessage(
                item,
                uploader,
                settings,
                () => this.stopRequested,
                { preferredDirection, groupName, outputRoot }
            );

            if (result.batchId) {
                touchedBatchIds.add(result.batchId);
            }

            this.progress.completed += 1;
            if (result.ok && result.duplicate) {
                this.progress.duplicateCount += 1;
            } else if (result.ok && result.saved) {
                this.progress.savedCount += 1;
            } else if (!result.ok) {
                this.progress.failedCount += 1;
            }
            recomputePercent();
            this.broadcastState();

            if (result.saved && idx < pendingItems.length - 1 && !this.stopRequested && !this.pauseRequested) {
                const saveWait = randomBetween(settings.saveDelayMinMs, settings.saveDelayMaxMs);
                this.statusDetail = `Saved ${result.filename} (${this.progress.completed}/${this.progress.totalToDownload}) — pacing ${saveWait} ms...`;
                this.broadcastState();
                await interruptibleSleep(saveWait, () => this.stopRequested || this.pauseRequested);
            }
        }

        // Finalize batch status from 'Saving' -> 'Done' (unless already 'Partial/Error')
        for (const batchId of touchedBatchIds) {
            const batch = this.storage.getBatchById(batchId);
            if (batch && batch.status === 'Saving') {
                await this.storage.setBatchStatus(batchId, 'Done');
            }
        }
        await this.storage.flush();
        this.broadcastState();

        // Optional auto-validate after download if enabled in Settings
        if (
            settings.validation?.autoValidateOnDownload &&
            touchedBatchIds.size > 0 &&
            !this.stopRequested &&
            !this.validationProgress.running
        ) {
            this.validatePhotos({ batchIds: Array.from(touchedBatchIds) }).catch((err) => {
                this.emitLog('error', `Auto-validation error: ${err.message}`);
            });
        }
    }

    /**
     * Save already-extracted image bytes into the resolved batch folder, applying
     * per-group `dup_` prefix on duplicate SHA-256 hashes and persisting state + manifest.json.
     */
    async _saveExtractedPhoto({ msg, extracted, uploader, settings, groupName = null, outputRoot = null, albumId = null }) {
        let resolvedBatch = null;
        const effectiveGroup = String(groupName || msg.groupName || settings.groupName || '').trim();
        const effectiveOutputRoot =
            outputRoot ||
            (uploader && typeof uploader.getOutputPath === 'function'
                ? uploader.getOutputPath()
                : settings.driveSyncFolder);

        try {
            const messageKey = this._getMessageKey(msg);
            if (this.storage.hasProcessedMessage(messageKey)) {
                return { ok: true, saved: false, alreadyDownloaded: true };
            }

            const filterCheck = evaluatePhotoException(extracted, settings.mediaFilters);
            if (filterCheck.skip) {
                await this.storage.recordFilteredSkipped({
                    messageId: messageKey,
                    reason: filterCheck.reason,
                    groupName: effectiveGroup,
                });
                this.emitLog(
                    'info',
                    `Skipped filtered item from ${msg.senderNumber || msg.sender}: ${filterCheck.reason}`
                );
                this.broadcastState();
                return { ok: true, saved: false, skippedFiltered: true, reason: filterCheck.reason };
            }

            const sha256 = computeSha256(extracted.buffer);

            const existingHash = this.storage.getHashRecord(sha256, effectiveGroup);
            const isDuplicate = Boolean(existingHash);
            const duplicateOf = isDuplicate ? `${existingHash.folderName}/${existingHash.filename}` : null;

            if (isDuplicate && settings.duplicateMode === 'skip') {
                await this.storage.recordDuplicateSkipped({
                    messageId: messageKey,
                    sha256,
                    groupName: effectiveGroup,
                    albumId,
                    duplicateOf,
                });
                this.emitLog(
                    'info',
                    `Skipped duplicate photo from ${msg.senderNumber || msg.sender} (matches ${duplicateOf})`,
                    null,
                    { module: 'watcher' }
                );
                this.broadcastState();
                return { ok: true, saved: false, skippedDuplicate: true, duplicate: true, duplicateOf };
            }

            const { batch, isNew } = this.batcher.resolveBatch({
                sender: msg.sender,
                senderNumber: msg.senderNumber,
                timestamp: msg.timestamp,
                caption: msg.caption,
                groupName: effectiveGroup,
                outputRoot: effectiveOutputRoot,
            });
            resolvedBatch = batch;

            if (isNew) {
                this.emitLog('info', `Started new batch folder: ${batch.folderName}`);
            }

            this.currentBatch = batch.folderName;
            await this.storage.setBatchStatus(batch.batchId, 'Saving');
            this.broadcastState();

            const nextSequence = (batch.photoCount || 0) + 1;
            const ext = resolveExtension(extracted.mimeType, extracted.originalFilename);
            const filename = formatPhotoFilename(nextSequence, sha256, ext, isDuplicate);

            const saveResult = await uploader.savePhoto({
                folderName: batch.folderName,
                filename,
                buffer: extracted.buffer,
            });

            await this.storage.recordSavedPhoto({
                batch,
                sha256,
                filename,
                filePath: saveResult && saveResult.destinationPath ? saveResult.destinationPath : null,
                sender: msg.senderNumber || msg.sender,
                senderName: msg.sender || '',
                senderNumber: msg.senderNumber || '',
                timestamp: msg.timestamp,
                caption: msg.caption,
                groupName: effectiveGroup,
                messageId: messageKey,
                albumId,
                isDuplicate,
                duplicateOf,
            });

            const updatedBatch = this.storage.getBatchById(batch.batchId);
            const manifest = this.batcher.buildManifest(updatedBatch);
            await uploader.writeManifest(updatedBatch.folderName, manifest);

            const sizeKb = Math.round(extracted.buffer.length / 1024);
            const fallbackNote = extracted.isThumbnailFallback ? ', thumbnail fallback' : '';
            if (isDuplicate) {
                this.emitLog(
                    'warn',
                    `Saved duplicate as ${updatedBatch.folderName}/${filename} (matches ${duplicateOf}, ${sizeKb} KB${fallbackNote})`
                );
            } else {
                this.emitLog(
                    'success',
                    `Saved ${updatedBatch.folderName}/${filename} (${sizeKb} KB${fallbackNote})`
                );
            }
            this.broadcastState();

            return { ok: true, saved: true, duplicate: isDuplicate, filename, batchId: batch.batchId };
        } catch (err) {
            if (resolvedBatch) {
                await this.storage.setBatchStatus(resolvedBatch.batchId, 'Partial/Error');
            }
            await this.storage.enqueueRetry({
                messageId: msg.messageId,
                groupName: effectiveGroup,
                sender: msg.sender,
                senderNumber: msg.senderNumber,
                timestamp: msg.timestamp,
                caption: msg.caption,
                error: err.message,
            });
            this.emitLog(
                'error',
                `Failed to save photo from ${msg.senderNumber || msg.sender} (${msg.messageId || 'no-id'}): ${err.message} — added to Retry Queue.`
            );
            this.broadcastState();
            return { ok: false, saved: false, batchId: resolvedBatch ? resolvedBatch.batchId : null };
        }
    }

    /**
     * Process a single photo message with full error isolation.
     */
    async _processSinglePhotoMessage(msg, uploader, settings, shouldInterrupt, options = {}) {
        const effectiveGroup = options.groupName || msg.groupName || settings.groupName || '';
        const effectiveOutputRoot =
            options.outputRoot ||
            (uploader && typeof uploader.getOutputPath === 'function'
                ? uploader.getOutputPath()
                : settings.driveSyncFolder);

        try {
            const messageKey = this._getMessageKey(msg);

            if (this.storage.hasProcessedMessage(messageKey)) {
                return { ok: true, saved: false, alreadyDownloaded: true };
            }

            const extracted = await this.extractor.extractPhotoByMessageId(
                msg.messageId,
                shouldInterrupt,
                {
                    preferredDirection: options.preferredDirection || 'down',
                    requireMediaViewer: Boolean(settings.mediaFilters?.requireMediaViewer),
                }
            );

            if (extracted && extracted.skippedFiltered) {
                await this.storage.recordFilteredSkipped({
                    messageId: messageKey,
                    reason: extracted.reason,
                    groupName: effectiveGroup,
                });
                this.emitLog(
                    'info',
                    `Skipped filtered item from ${msg.senderNumber || msg.sender}: ${extracted.reason}`
                );
                this.broadcastState();
                return { ok: true, saved: false, skippedFiltered: true, reason: extracted.reason };
            }

            return await this._saveExtractedPhoto({
                msg,
                extracted,
                uploader,
                settings,
                groupName: effectiveGroup,
                outputRoot: effectiveOutputRoot,
            });
        } catch (err) {
            await this.storage.enqueueRetry({
                messageId: msg.messageId,
                groupName: effectiveGroup,
                sender: msg.sender,
                senderNumber: msg.senderNumber,
                timestamp: msg.timestamp,
                caption: msg.caption,
                error: err.message,
            });
            this.emitLog(
                'error',
                `Failed to process photo from ${msg.senderNumber || msg.sender} (${msg.messageId || 'no-id'}): ${err.message} — added to Retry Queue.`
            );
            this.broadcastState();
            return { ok: false, saved: false, batchId: null };
        }
    }

    /**
     * Retry failed items from the Retry Queue (all items or a specific retry id).
     */
    async retryFailed(specificId = null) {
        if (this.isRetrying) {
            return { ok: false, message: 'A retry pass is already running.' };
        }

        const queue = this.storage.getRetryQueue();
        const targets = specificId
            ? queue.filter((i) => i.id === specificId)
            : queue.filter((i) => i.status !== 'Permanent' && i.retryable !== false);
        const skippedPermanent = specificId ? 0 : queue.length - targets.length;
        if (targets.length === 0) {
            return {
                ok: true,
                retried: 0,
                succeeded: 0,
                skippedPermanent,
                message:
                    skippedPermanent > 0
                        ? `All ${skippedPermanent} item(s) reached max retries (marked Permanent). Retry individually or click Clear Permanent.`
                        : 'Retry queue is empty.',
            };
        }

        const settings = this.storage.getSettings();
        const allGroups = settings.groups || [];
        const fallbackGroup = this.storage.getEnabledGroups()[0] || allGroups[0] || null;
        if (!fallbackGroup && !settings.groupName) {
            throw new Error('Configure at least one WhatsApp Group in Settings before retrying.');
        }

        this.isRetrying = true;
        this.emitLog('info', `Retrying ${targets.length} failed item(s)...`);
        this.broadcastState();

        let succeeded = 0;

        try {
            if (!this.extractor.isOpen()) {
                await this.extractor.launch({
                    shouldInterrupt: () => this.stopRequested,
                    browserChannel: settings.browserChannel,
                });
                const loggedIn = await this.extractor.waitForLogin(() => this.stopRequested);
                if (!loggedIn) throw new Error('WhatsApp Web login was interrupted.');
            }

            for (const item of targets) {
                if (this.stopRequested) break;

                const targetGroupName = item.groupName || (fallbackGroup ? fallbackGroup.name : settings.groupName);
                const matchingGroup = allGroups.find(
                    (g) => g.name.toLowerCase() === String(targetGroupName || '').toLowerCase()
                );
                const itemOutputRoot = matchingGroup
                    ? resolveGroupOutputFolder(matchingGroup, settings.driveSyncFolder)
                    : path.resolve(settings.driveSyncFolder);
                const uploader = this.uploaderFactory({
                    ...settings,
                    driveSyncFolder: itemOutputRoot,
                });
                await uploader.verifyDestination();
                await this.extractor.openGroup(targetGroupName, () => this.stopRequested);

                if (item.kind === 'album' && typeof this.extractor.extractAlbumPhotos === 'function') {
                    const albumId = item.albumId || item.messageId;
                    const beforeFailed = this.storage.getRetryQueue().length;
                    await this._downloadPhotoQueue(
                        [
                            {
                                kind: 'album',
                                messageId: albumId,
                                albumId,
                                sender: item.sender,
                                senderNumber: item.senderNumber,
                                timestamp: item.timestamp,
                                caption: item.caption,
                                estimatedCount: item.estimatedCount || 1,
                                estimatedRemaining: Math.max(
                                    1,
                                    (item.estimatedCount || 1) - this.storage.countProcessedForAlbum(albumId)
                                ),
                                plusOverlayCount: item.plusOverlayCount || 0,
                            },
                        ],
                        uploader,
                        settings,
                        {
                            preferredDirection: 'up',
                            groupName: targetGroupName,
                            outputRoot: itemOutputRoot,
                        }
                    );

                    if (this.storage.isAlbumCompleted(albumId)) {
                        await this.storage.removeRetryItem(item.id);
                        succeeded += 1;
                    } else if (
                        this.storage.getRetryQueue().length === beforeFailed &&
                        this.progress.savedCount + this.progress.duplicateCount > 0 &&
                        this.progress.failedCount === 0
                    ) {
                        await this.storage.removeRetryItem(item.id);
                        succeeded += 1;
                    }
                } else {
                    const result = await this._processSinglePhotoMessage(
                        {
                            messageId: item.messageId,
                            groupName: targetGroupName,
                            sender: item.sender,
                            senderNumber: item.senderNumber,
                            timestamp: item.timestamp,
                            caption: item.caption,
                        },
                        uploader,
                        settings,
                        () => this.stopRequested,
                        {
                            preferredDirection: 'up',
                            groupName: targetGroupName,
                            outputRoot: itemOutputRoot,
                        }
                    );

                    if (result.ok) {
                        await this.storage.removeRetryItem(item.id);
                        if (result.batchId) {
                            await this.storage.setBatchStatus(result.batchId, 'Done');
                        }
                        succeeded += 1;
                    }
                }

                const waitMs = randomBetween(settings.saveDelayMinMs, settings.saveDelayMaxMs);
                await interruptibleSleep(waitMs, () => this.stopRequested);
            }

            this.emitLog(
                succeeded === targets.length ? 'success' : 'warn',
                `Retry finished: ${succeeded}/${targets.length} item(s) recovered.`
            );
            return { ok: true, retried: targets.length, succeeded };
        } finally {
            this.isRetrying = false;
            await this.storage.flush();
            this.broadcastState();
        }
    }
}

module.exports = {
    HOST,
    PORT,
    createInitialProgress,
    WatcherController,
};
