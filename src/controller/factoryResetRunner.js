const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const { getDefaultPaths } = require('../utils/appPaths');
const { normalizePathForCompare, isSameOrSubpath } = require('../utils/pathSafety');
const { createInitialValidationProgress } = require('./validationRunner');

const normalizeForCompare = normalizePathForCompare;

/**
 * Guardrail preventing catastrophic directory wipes (filesystem roots, user home/Desktop/Documents,
 * application root, or any directory containing or inside data/models/tessdata).
 */
function isSafeToWipeDirectory(dirPath, options = {}) {
    const raw = String(dirPath || '').trim();
    if (!raw) {
        return { safe: false, reason: 'Path is empty.' };
    }

    const resolved = path.resolve(raw);
    const parsed = path.parse(resolved);
    if (normalizeForCompare(resolved) === normalizeForCompare(parsed.root)) {
        return { safe: false, reason: 'Refused: filesystem root directory cannot be wiped.' };
    }

    const homeDir = path.resolve(options.homeDir || os.homedir());
    const exactProtected = [
        homeDir,
        path.join(homeDir, 'Desktop'),
        path.join(homeDir, 'Documents'),
        path.join(homeDir, 'Downloads'),
        path.join(homeDir, 'Pictures'),
        path.join(homeDir, 'Videos'),
        path.join(homeDir, 'AppData'),
        path.resolve(options.appRoot || process.cwd()),
    ];

    for (const prot of exactProtected) {
        if (normalizeForCompare(resolved) === normalizeForCompare(prot)) {
            return { safe: false, reason: `Refused: protected system/app directory (${prot}).` };
        }
    }

    const defaults = options.defaultPaths || getDefaultPaths();
    const knowledgeRoots = [
        options.dataDir || defaults.dataDir,
        options.modelsDir || defaults.modelsDir,
        options.tessdataDir || defaults.tessdataDir,
    ]
        .filter(Boolean)
        .map((p) => path.resolve(p));

    for (const kr of knowledgeRoots) {
        // Refuse wiping a knowledge-base directory, anything inside it, OR any ancestor containing it
        if (isSameOrSubpath(resolved, kr) || isSameOrSubpath(kr, resolved)) {
            return {
                safe: false,
                reason: `Refused: overlaps protected app data / model cache (${kr}).`,
            };
        }
    }

    return { safe: true, reason: null };
}

/**
 * Collect deduplicated photo/output directories that Factory Reset will wipe.
 */
function collectResetTargetDirectories(storage, options = {}) {
    const settings = storage.getSettings();
    const defaults = options.defaultPaths || getDefaultPaths();
    const candidates = new Set();

    if (settings.driveSyncFolder) {
        candidates.add(path.resolve(settings.driveSyncFolder));
    }
    if (defaults.outputDir) {
        candidates.add(path.resolve(defaults.outputDir));
    }

    const groups = Array.isArray(settings.groups) ? settings.groups : [];
    for (const g of groups) {
        if (g && g.outputFolder && String(g.outputFolder).trim()) {
            candidates.add(path.resolve(String(g.outputFolder).trim()));
        }
    }

    const validatedDir = storage.resolveValidatedRootDir();
    if (validatedDir) candidates.add(path.resolve(validatedDir));

    const rejectedDir = storage.resolveRejectedRootDir();
    if (rejectedDir) candidates.add(path.resolve(rejectedDir));

    // Also include any distinct outputRoot referenced by existing batches
    for (const b of storage.getBatches()) {
        if (b && b.outputRoot && String(b.outputRoot).trim()) {
            candidates.add(path.resolve(String(b.outputRoot).trim()));
        }
    }

    // Deduplicate nested paths: if parent is already a safe candidate, don't list its children separately
    const sorted = Array.from(candidates).sort((a, b) => a.length - b.length);
    const deduped = [];
    for (const dir of sorted) {
        const coveredBySafeParent = deduped.some(
            (existing) => existing.safe && isSameOrSubpath(dir, existing.path)
        );
        if (coveredBySafeParent) continue;

        const guard = isSafeToWipeDirectory(dir, {
            defaultPaths: defaults,
            dataDir: options.dataDir || (storage.dbPath ? path.dirname(storage.dbPath) : defaults.dataDir),
            modelsDir: options.modelsDir || defaults.modelsDir,
            tessdataDir: options.tessdataDir || defaults.tessdataDir,
            appRoot: options.appRoot,
            homeDir: options.homeDir,
        });
        deduped.push({
            path: dir,
            safe: guard.safe,
            reason: guard.reason,
            exists: fs.existsSync(dir),
        });
    }

    return deduped;
}

function resolveProfileDir(controller) {
    if (controller.extractor && controller.extractor.profileDir) {
        return path.resolve(controller.extractor.profileDir);
    }
    return getDefaultPaths().profileDir;
}

/**
 * Build a live preview of everything Factory Reset will delete vs. preserve.
 */
function getFactoryResetPreview(controller) {
    const defaults = getDefaultPaths();
    const counts = controller.storage.getFactoryResetCounts();
    const targetFolders = collectResetTargetDirectories(controller.storage, { defaultPaths: defaults });
    const profileDir = resolveProfileDir(controller);

    return {
        willDelete: {
            batchesCount: counts.batchesCount,
            photosCount: counts.photosCount,
            validatedCount: counts.validatedCount,
            needsReviewCount: counts.needsReviewCount,
            rejectedCount: counts.rejectedCount,
            retryCount: counts.retryCount,
            hashesCount: counts.hashesCount,
            processedMessagesCount: counts.processedMessagesCount,
            geocodeCacheCount: counts.geocodeCacheCount,
            folders: targetFolders,
            profileDir,
            profileExists: fs.existsSync(profileDir),
            logFilePath: controller.storage.getLogFilePath(),
            logsDir: controller.storage.logger ? controller.storage.logger.logsDir : null,
            authCookie: true,
            browserLocalStorage: true,
        },
        willPreserve: {
            trainedSamplesCount: counts.trainedSamplesCount,
            trainedCategoriesCount: counts.trainedCategoriesCount,
            modelsDir: defaults.modelsDir,
            tessdataDir: defaults.tessdataDir,
        },
    };
}

async function wipeDirectoryContents(dirPath) {
    let removedEntries = 0;
    const warnings = [];

    if (!fs.existsSync(dirPath)) {
        return { removedEntries, warnings };
    }

    let entries = [];
    try {
        entries = await fsp.readdir(dirPath, { withFileTypes: true });
    } catch (err) {
        return { removedEntries, warnings: [`Could not read ${dirPath}: ${err.message}`] };
    }

    for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        try {
            await fsp.rm(fullPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
            removedEntries += 1;
        } catch (err) {
            warnings.push(`Could not delete ${fullPath}: ${err.message}`);
        }
    }

    return { removedEntries, warnings };
}

/**
 * Execute full Factory Reset:
 * 1. Force-stop watcher & cancel validation so Chromium/file handles release cleanly
 * 2. Wipe all safe configured output/group/validated/rejected folder contents
 * 3. Wipe WhatsApp Web Chromium profile & cookies (`wa_profile/`)
 * 4. Clear log files (`txt.log*` + `logs/*.jsonl`)
 * 5. Reset SQLite tables & settings to factory defaults (KEEPING `sop_training_samples`!)
 * 6. Re-sync in-memory CLIP vision classifier prototypes from preserved knowledge base
 */
async function executeFactoryReset(controller) {
    const warnings = [];
    const defaults = getDefaultPaths();
    const targetFolders = collectResetTargetDirectories(controller.storage, { defaultPaths: defaults });

    // 1. Stop any running watcher or validation job first
    if (controller.state !== 'Idle' && controller.state !== 'Error') {
        await controller.stop({ closeBrowser: true, force: true }).catch((err) => {
            warnings.push(`Watcher stop warning: ${err.message}`);
        });
    } else if (controller.extractor && typeof controller.extractor.close === 'function') {
        await controller.extractor.close().catch(() => {});
    }

    if (controller.validationProgress && controller.validationProgress.running) {
        controller.cancelValidation();
        if (controller._validationPromise) {
            await Promise.race([
                controller._validationPromise.catch(() => {}),
                new Promise((resolve) => setTimeout(resolve, 5000)),
            ]);
        }
    }

    controller._stopDiskSyncTimer();
    controller._historyDoneGroups.clear();
    controller.currentBatch = null;
    controller.qrDataUrl = null;
    controller.qrUpdatedAt = null;
    controller.validationProgress = createInitialValidationProgress();
    controller.discoveredChats = {
        scanning: false,
        categories: [],
        selectedCategory: 'Groups',
        groups: [],
        scannedSteps: 0,
        scannedAt: null,
        error: null,
    };

    // 2. Wipe photo/output directories (contents only, honoring safety guardrail)
    const wipedFolders = [];
    let removedFolderEntries = 0;
    for (const folder of targetFolders) {
        if (!folder.safe) {
            warnings.push(`Skipped wiping "${folder.path}": ${folder.reason}`);
            continue;
        }
        if (!folder.exists) continue;
        const res = await wipeDirectoryContents(folder.path);
        removedFolderEntries += res.removedEntries;
        warnings.push(...res.warnings);
        wipedFolders.push(folder.path);
    }

    // 3. Wipe WhatsApp Web browser profile / cookies
    let profileCleared = false;
    const profileDir = resolveProfileDir(controller);
    if (controller.extractor && typeof controller.extractor.resetProfile === 'function') {
        try {
            await controller.extractor.resetProfile();
            profileCleared = true;
        } catch (err) {
            warnings.push(`WhatsApp profile reset warning: ${err.message}`);
        }
    } else if (fs.existsSync(profileDir)) {
        const guard = isSafeToWipeDirectory(profileDir, { defaultPaths: defaults });
        if (guard.safe) {
            const res = await wipeDirectoryContents(profileDir);
            warnings.push(...res.warnings);
            profileCleared = true;
        }
    }

    // 4. Clear log files cleanly before SQLite reset
    let removedLogFiles = 0;
    if (controller.storage.logger && typeof controller.storage.logger.clearAllLogFiles === 'function') {
        const logRes = await controller.storage.logger.clearAllLogFiles();
        removedLogFiles = logRes.removedFilesCount || 0;
    }

    // 5. Reset SQLite tables & settings to factory defaults (PRESERVING sop_training_samples)
    const preserved = await controller.storage.factoryResetPreservingKnowledgeBase();

    // 6. Recreate default output_batches folder so app is immediately ready
    const freshDefaultOutput = controller.storage.getSettings().driveSyncFolder;
    if (freshDefaultOutput) {
        await fsp.mkdir(path.resolve(freshDefaultOutput), { recursive: true }).catch(() => {});
    }

    // 7. Re-sync in-memory SOP CLIP vision classifier from preserved SQLite knowledge base
    if (controller.sopClassifier && typeof controller.sopClassifier.syncTrainedSamplesFromStorage === 'function') {
        controller.sopClassifier.syncTrainedSamplesFromStorage();
    }

    controller.state = 'Idle';
    controller.statusDetail = 'Factory reset complete — ready for fresh setup';
    controller.emitLog(
        'info',
        `Factory reset complete (preserved ${preserved.preservedSamplesCount} trained SOP model sample(s) across ${preserved.preservedCategoriesCount} category(ies)).`,
        null,
        { module: 'storage' }
    );
    controller.broadcastState();

    return {
        ok: true,
        wiped: {
            folders: wipedFolders,
            removedFolderEntries,
            profileCleared,
            removedLogFiles,
            sqliteReset: true,
            authCookieCleared: true,
        },
        preserved: {
            trainedSamplesCount: preserved.preservedSamplesCount,
            trainedCategoriesCount: preserved.preservedCategoriesCount,
            modelsDir: defaults.modelsDir,
            tessdataDir: defaults.tessdataDir,
        },
        warnings,
        message: `Factory reset complete. Cleared photos, SQLite data, cookies, and logs — preserved ${preserved.preservedSamplesCount} trained model sample(s).`,
    };
}

module.exports = {
    isSafeToWipeDirectory,
    collectResetTargetDirectories,
    getFactoryResetPreview,
    executeFactoryReset,
};
