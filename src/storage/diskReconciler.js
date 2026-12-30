const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { resolveContainedPath, isSameOrSubpath } = require('../utils/pathSafety');
const { resolveGroupOutputFolder, extractPhoneDigits } = require('../services/batcher');

async function pathExistsAsync(targetPath) {
    if (!targetPath) return false;
    try {
        await fsp.access(targetPath);
        return true;
    } catch {
        return false;
    }
}

/**
 * Resolve the parent root directory and full folder path on disk for a batch record.
 */
function resolveBatchDirectory(batch, defaultDriveSyncFolder) {
    if (!batch || !batch.folderName) return null;
    const parentRoot = path.resolve(batch.outputRoot || defaultDriveSyncFolder);
    const batchDir = resolveContainedPath(parentRoot, batch.folderName);
    if (!batchDir) return null;
    return { parentRoot, batchDir };
}

/**
 * Determine whether the storage volume / mount for `targetParentRoot` is available so we
 * can distinguish a user-deleted subfolder from a disconnected external / Google Drive.
 *
 * - If `targetParentRoot` itself exists -> mounted (`true`).
 * - If `targetParentRoot` is a subfolder inside `defaultDriveSyncFolder`:
 *     - If `defaultDriveSyncFolder` exists -> mounted (`true`), meaning the user deleted the
 *       group or validated subfolder while the drive remained online.
 *     - If `defaultDriveSyncFolder` does NOT exist:
 *         - Background/auto sync (`allowMissingBaseDir = false`): guard (`false`).
 *         - Manual Sync Disk (`allowMissingBaseDir = true`): mounted iff the OS volume root
 *           and immediate parent directory of `defaultDriveSyncFolder` exist.
 * - If `targetParentRoot` is a custom folder outside `defaultDriveSyncFolder`:
 *     - Background/auto sync (`allowMissingBaseDir = false`): guard (`false`).
 *     - Manual Sync Disk (`allowMissingBaseDir = true`): mounted iff its OS volume root
 *       and immediate parent directory exist.
 */
function isMountAvailableForPath(targetParentRoot, defaultDriveSyncFolder, { allowMissingBaseDir = false } = {}) {
    if (!targetParentRoot) return false;
    const resolvedTarget = path.resolve(targetParentRoot);
    if (fs.existsSync(resolvedTarget)) {
        return true;
    }

    const baseRoot = defaultDriveSyncFolder ? path.resolve(defaultDriveSyncFolder) : null;
    if (baseRoot && isSameOrSubpath(resolvedTarget, baseRoot)) {
        if (fs.existsSync(baseRoot)) {
            return true;
        }
        if (!allowMissingBaseDir) {
            return false;
        }
        const volRoot = path.parse(baseRoot).root;
        const baseParent = path.dirname(baseRoot);
        return Boolean(volRoot && fs.existsSync(volRoot) && baseParent && fs.existsSync(baseParent));
    }

    if (!allowMissingBaseDir) {
        return false;
    }
    const volRoot = path.parse(resolvedTarget).root;
    const targetParent = path.dirname(resolvedTarget);
    return Boolean(volRoot && fs.existsSync(volRoot) && targetParent && fs.existsSync(targetParent));
}

/**
 * Normalize a timestamp or folder string into a Set of YYYY-MM-DD date tokens.
 */
function collectDateTokens(values = []) {
    const dates = new Set();
    for (const raw of values) {
        if (!raw) continue;
        const str = String(raw);
        const matches = str.match(/\b(\d{4}-\d{2}-\d{2})\b/g);
        if (matches) {
            for (const m of matches) dates.add(m);
        }
        const parsed = new Date(str);
        if (!Number.isNaN(parsed.getTime())) {
            const y = parsed.getFullYear();
            const mo = String(parsed.getMonth() + 1).padStart(2, '0');
            const d = String(parsed.getDate()).padStart(2, '0');
            dates.add(`${y}-${mo}-${d}`);
            dates.add(parsed.toISOString().slice(0, 10));
        }
    }
    return dates;
}

function normalizeMatchToken(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
}

function collectBatchSenderKeys(batch) {
    const digits = new Set();
    const names = new Set();

    const addSender = (rawSender, rawNumber = '') => {
        const d1 = extractPhoneDigits(rawNumber);
        if (d1) digits.add(d1);
        const d2 = extractPhoneDigits(rawSender);
        if (d2) digits.add(d2);
        const norm = String(rawSender || '').trim().toLowerCase();
        if (norm) names.add(norm);
    };

    addSender(batch.sender);
    if (Array.isArray(batch.photos)) {
        for (const p of batch.photos) {
            addSender(p.sender, p.senderNumber);
            if (p.senderName) {
                const n = String(p.senderName).trim().toLowerCase();
                if (n) names.add(n);
            }
        }
    }

    return { digits, names };
}

function doesRetryMatchBatch(item, batch) {
    if (!item || !batch) return false;
    const itemGroup = String(item.groupName || '').trim().toLowerCase();
    const batchGroup = String(batch.groupName || '').trim().toLowerCase();
    if (itemGroup !== batchGroup) return false;

    const { digits, names } = collectBatchSenderKeys(batch);
    const itemDigits = extractPhoneDigits(item.senderNumber) || extractPhoneDigits(item.sender);
    const itemName = String(item.sender || '').trim().toLowerCase();

    const senderMatches =
        (itemDigits && digits.has(itemDigits)) ||
        (itemName && names.has(itemName));
    if (!senderMatches) return false;

    const anchorNorm = normalizeMatchToken(batch.anchorKey);
    const captionNorm = normalizeMatchToken(item.caption);
    if (anchorNorm) {
        if (captionNorm && captionNorm.includes(anchorNorm)) {
            return true;
        }
    }

    const batchDates = collectDateTokens([batch.firstTimestamp, batch.lastTimestamp, batch.folderName]);
    const itemDates = collectDateTokens([item.timestamp, item.addedAt]);
    for (const d of itemDates) {
        if (batchDates.has(d)) {
            if (!anchorNorm || !captionNorm) {
                return true;
            }
        }
    }

    return false;
}

/**
 * Remove stale retry_queue items when their group folder or matching batch folder is deleted.
 */
function pruneRetryQueueForDeletedFolders(
    storage,
    {
        deletedGroupKeys = new Set(),
        removedBatchRecords = [],
        allowMissingBaseDir = false,
        checkOrphanRetryGroups = true,
    } = {}
) {
    const retryQueue = Array.isArray(storage.state.retryQueue) ? storage.state.retryQueue : [];
    if (retryQueue.length === 0) return 0;

    const settings = storage.state.settings || {};
    const defaultDriveSyncFolder = settings.driveSyncFolder;
    const configuredGroups = Array.isArray(settings.groups) ? settings.groups : [];
    const groupConfigByKey = new Map();
    for (const g of configuredGroups) {
        if (g && g.name) {
            groupConfigByKey.set(String(g.name).trim().toLowerCase(), g);
        }
    }

    const effectiveDeletedGroups = new Set(deletedGroupKeys);

    // Any group that lost batches and now has 0 surviving batches clears all its retries
    const survivingCountByGroup = new Map();
    for (const b of storage.state.batches || []) {
        const gKey = String(b.groupName || '').trim().toLowerCase();
        survivingCountByGroup.set(gKey, (survivingCountByGroup.get(gKey) || 0) + 1);
    }
    for (const removedBatch of removedBatchRecords) {
        const gKey = String(removedBatch.groupName || '').trim().toLowerCase();
        if ((survivingCountByGroup.get(gKey) || 0) === 0) {
            effectiveDeletedGroups.add(gKey);
        }
    }

    // Also check retry-only groups (0 saved batches) whose output folder was deleted on disk
    if (checkOrphanRetryGroups && defaultDriveSyncFolder) {
        const resolvedBase = path.resolve(defaultDriveSyncFolder);
        const seenRetryGroups = new Set();
        for (const item of retryQueue) {
            const rawGroup = String(item.groupName || '').trim();
            const gKey = rawGroup.toLowerCase();
            if (seenRetryGroups.has(gKey) || effectiveDeletedGroups.has(gKey)) continue;
            seenRetryGroups.add(gKey);

            if (!rawGroup) {
                // Legacy untagged retry item: clear only if base folder is missing on manual sync
                if (
                    !fs.existsSync(resolvedBase) &&
                    isMountAvailableForPath(resolvedBase, defaultDriveSyncFolder, { allowMissingBaseDir })
                ) {
                    effectiveDeletedGroups.add('');
                }
                continue;
            }

            const groupCfg = groupConfigByKey.get(gKey) || rawGroup;
            const expectedGroupDir = resolveGroupOutputFolder(groupCfg, defaultDriveSyncFolder);
            if (
                expectedGroupDir &&
                !fs.existsSync(expectedGroupDir) &&
                isMountAvailableForPath(expectedGroupDir, defaultDriveSyncFolder, { allowMissingBaseDir })
            ) {
                effectiveDeletedGroups.add(gKey);
            }
        }
    }

    const beforeCount = retryQueue.length;
    const keptRetries = retryQueue.filter((item) => {
        const gKey = String(item.groupName || '').trim().toLowerCase();
        if (effectiveDeletedGroups.has(gKey)) {
            return false;
        }
        if (removedBatchRecords.length > 0 && removedBatchRecords.some((b) => doesRetryMatchBatch(item, b))) {
            return false;
        }
        return true;
    });

    const removedCount = beforeCount - keptRetries.length;
    if (removedCount > 0) {
        storage.state.retryQueue = keptRetries;
        storage.state.stats.failedCount = keptRetries.length;
    }
    return removedCount;
}

/**
 * Prune processedMessageIds, albums, hashes, and recompute stats after one or more
 * batches or individual photos have been removed.
 */
function pruneReferencesForRemovedPhotos(state, countProcessedForAlbumFn, removedBatchIds, removedFilesByBatch = new Map()) {
    const affectedAlbumIds = new Set();

    const isRemoved = (batchId, filename) => {
        if (!batchId) return false;
        if (removedBatchIds.has(batchId)) return true;
        const fileSet = removedFilesByBatch.get(batchId);
        return Boolean(fileSet && filename && fileSet.has(filename));
    };

    // 1. Prune processedMessageIds (preserving skippedFiltered entries)
    for (const [msgKey, rec] of Object.entries(state.processedMessageIds)) {
        if (!rec || rec.skippedFiltered) continue;
        if (isRemoved(rec.batchId, rec.filename)) {
            if (rec.albumId) {
                affectedAlbumIds.add(rec.albumId);
            } else {
                const hashPos = msgKey.indexOf('#');
                if (hashPos > 0) {
                    affectedAlbumIds.add(msgKey.slice(0, hashPos));
                }
            }
            delete state.processedMessageIds[msgKey];
        }
    }

    // 2. Reconcile affected album completion records so deleted album photos can be re-downloaded
    for (const albumId of affectedAlbumIds) {
        if (!state.albums[albumId]) continue;
        const remainingCount = countProcessedForAlbumFn(albumId);
        if (remainingCount <= 0) {
            delete state.albums[albumId];
        } else {
            const prev = state.albums[albumId];
            state.albums[albumId] = {
                ...prev,
                downloadedCount: remainingCount,
                completed: prev.totalPhotos > 0 && remainingCount >= prev.totalPhotos,
                updatedAt: new Date().toISOString(),
            };
        }
    }

    // 3. Prune hashes (promoting a surviving photo in the same group if one shares the same SHA-256)
    const survivingByGroupAndSha = new Map();
    for (const batch of state.batches) {
        const gKey = String(batch.groupName || '').trim().toLowerCase();
        for (const photo of batch.photos || []) {
            if (!photo.sha256) continue;
            const mapKey = `${gKey}::${photo.sha256}`;
            if (!survivingByGroupAndSha.has(mapKey)) {
                survivingByGroupAndSha.set(mapKey, { batch, photo });
            }
            const anyKey = `::${photo.sha256}`;
            if (!survivingByGroupAndSha.has(anyKey)) {
                survivingByGroupAndSha.set(anyKey, { batch, photo });
            }
        }
    }

    for (const [hashKey, rec] of Object.entries(state.hashes)) {
        if (!rec || !isRemoved(rec.batchId, rec.filename)) continue;
        const sepIdx = hashKey.indexOf('::');
        const sha = sepIdx >= 0 ? hashKey.slice(sepIdx + 2) : hashKey;
        const gKey = sepIdx >= 0 ? hashKey.slice(0, sepIdx) : String(rec.groupName || '').trim().toLowerCase();
        const replacement =
            survivingByGroupAndSha.get(`${gKey}::${sha}`) ||
            (!gKey ? survivingByGroupAndSha.get(`::${sha}`) : null);

        if (replacement) {
            state.hashes[hashKey] = {
                batchId: replacement.batch.batchId,
                groupName: replacement.batch.groupName || rec.groupName || '',
                folderName: replacement.batch.folderName,
                filename: replacement.photo.filename,
                sender: replacement.photo.sender || replacement.batch.sender,
                timestamp: replacement.photo.timestamp,
                savedAt: new Date().toISOString(),
            };
        } else {
            delete state.hashes[hashKey];
        }
    }

    // 4. Recompute accurate stats from surviving batches
    let totalSaved = 0;
    let dupTagged = 0;
    for (const batch of state.batches) {
        const count = Array.isArray(batch.photos) ? batch.photos.length : Number(batch.photoCount) || 0;
        batch.photoCount = count;
        totalSaved += count;
        if (Array.isArray(batch.photos)) {
            dupTagged += batch.photos.filter((p) => p.isDuplicate).length;
        }
    }
    state.stats.totalSaved = totalSaved;
    state.stats.duplicatesTagged = dupTagged;
    state.stats.failedCount = Array.isArray(state.retryQueue) ? state.retryQueue.length : 0;
}

/**
 * Reconcile persisted batches, photos, validated/ copies, and retry_queue with disk.
 */
async function reconcileStateWithDisk(storage, { rewriteManifestFn = null, allowMissingBaseDir = false } = {}) {
    const removedBatchIds = new Set();
    const removedFilesByBatch = new Map();
    const removedBatchRecords = [];
    const deletedGroupKeys = new Set();
    const affectedGroups = new Set();
    const survivingBatches = [];
    const batchesToRewriteManifest = [];
    let removedBatchesCount = 0;
    let removedPhotosCount = 0;
    let resetValidatedPhotosCount = 0;
    let skippedUnmountedCount = 0;

    const settings = storage.state.settings || {};
    const defaultDriveSyncFolder = settings.driveSyncFolder;
    const validatedRoot =
        typeof storage.resolveValidatedRootDir === 'function'
            ? storage.resolveValidatedRootDir()
            : defaultDriveSyncFolder
              ? path.resolve(defaultDriveSyncFolder, 'validated')
              : null;
    const validatedRootMounted = validatedRoot
        ? isMountAvailableForPath(validatedRoot, defaultDriveSyncFolder, { allowMissingBaseDir })
        : false;

    for (const batch of storage.state.batches) {
        if (batch.status === 'Saving') {
            survivingBatches.push(batch);
            continue;
        }

        const loc = storage.resolveBatchDirectory(batch);
        if (!loc) {
            survivingBatches.push(batch);
            continue;
        }

        // Unmounted-drive safety guard (distinguishes deleted subfolder from disconnected drive)
        if (!isMountAvailableForPath(loc.parentRoot, defaultDriveSyncFolder, { allowMissingBaseDir })) {
            skippedUnmountedCount += 1;
            survivingBatches.push(batch);
            continue;
        }

        const parentMissing = !(await pathExistsAsync(loc.parentRoot));
        const batchDirMissing = parentMissing || !(await pathExistsAsync(loc.batchDir));
        const photos = Array.isArray(batch.photos) ? batch.photos : [];

        const autoDeleteEnabled = Boolean(
            storage.getSettings().googleSheets?.autoDeleteAfterDriveSync
        );

        // If all raw files in a batch were moved to rejected/ OR intentionally removed after confirmed Drive sync,
        // keep the batch alive so SQLite records, Drive URLs, and WhatsApp dedup hashes stay intact.
        let hasSurvivingRejected = false;
        let hasSyncedDrivePhoto = false;
        if (batchDirMissing) {
            for (const p of photos) {
                if (p.validationStatus === 'rejected' && p.filePath && (await pathExistsAsync(p.filePath))) {
                    hasSurvivingRejected = true;
                    break;
                }
                if (autoDeleteEnabled && String(p.driveUrl || '').trim()) {
                    hasSyncedDrivePhoto = true;
                }
            }
        }

        if (batchDirMissing && !hasSurvivingRejected && !hasSyncedDrivePhoto) {
            removedBatchIds.add(batch.batchId);
            removedBatchRecords.push(batch);
            removedBatchesCount += 1;
            removedPhotosCount += photos.length > 0 ? photos.length : Number(batch.photoCount) || 0;
            const gKey = String(batch.groupName || '').trim().toLowerCase();
            if (gKey) {
                affectedGroups.add(gKey);
                if (parentMissing) deletedGroupKeys.add(gKey);
            }
            continue;
        }

        if (photos.length > 0) {
            const keptPhotos = [];
            const missingFiles = new Set();

            const checkResults = await Promise.all(
                photos.map(async (photo) => {
                    const isRejected = photo.validationStatus === 'rejected';
                    const filePath =
                        isRejected && photo.filePath
                            ? photo.filePath
                            : path.join(loc.batchDir, photo.filename);
                    const rawExists = await pathExistsAsync(filePath);
                    let validatedMissing = false;
                    if (
                        rawExists &&
                        !isRejected &&
                        validatedRootMounted &&
                        (photo.validatedFilePath ||
                            photo.validatedFolder ||
                            photo.validationStatus === 'validated' ||
                            photo.validationStatus === 'needs_review')
                    ) {
                        const expectedValidatedPath =
                            photo.validatedFilePath ||
                            (photo.validatedFolder && validatedRoot
                                ? path.join(validatedRoot, photo.validatedFolder, photo.filename)
                                : '');
                        if (expectedValidatedPath && !(await pathExistsAsync(expectedValidatedPath))) {
                            validatedMissing = true;
                        }
                    }
                    return { photo, rawExists, validatedMissing };
                })
            );

            for (const { photo, rawExists, validatedMissing } of checkResults) {
                const isDriveSynced = autoDeleteEnabled && Boolean(String(photo.driveUrl || '').trim());
                if (rawExists) {
                    if (validatedMissing && !isDriveSynced) {
                        photo.validationStatus = 'pending';
                        delete photo.validatedAt;
                        delete photo.validatedFolder;
                        delete photo.validatedFilePath;
                        delete photo.validationSource;
                        delete photo.validationError;
                        resetValidatedPhotosCount += 1;
                    }
                    keptPhotos.push(photo);
                } else if (isDriveSynced) {
                    keptPhotos.push(photo);
                } else {
                    missingFiles.add(photo.filename);
                }
            }

            if (missingFiles.size > 0) {
                removedPhotosCount += missingFiles.size;
                if (batch.groupName) affectedGroups.add(batch.groupName.trim().toLowerCase());

                if (keptPhotos.length === 0) {
                    removedBatchIds.add(batch.batchId);
                    removedBatchRecords.push(batch);
                    removedBatchesCount += 1;
                    continue;
                }

                removedFilesByBatch.set(batch.batchId, missingFiles);
                batch.photos = keptPhotos;
                batch.photoCount = keptPhotos.length;
                const timestamps = keptPhotos
                    .map((p) => p.timestamp)
                    .filter(Boolean)
                    .sort();
                if (timestamps.length > 0) {
                    batch.firstTimestamp = timestamps[0];
                    batch.lastTimestamp = timestamps[timestamps.length - 1];
                }
                if (!batchDirMissing) {
                    batchesToRewriteManifest.push(batch);
                }
            }
        }

        survivingBatches.push(batch);
    }

    // Apply surviving batches BEFORE pruning retries so emptied-group counts are exact
    storage.state.batches = survivingBatches;

    const removedRetriesCount = pruneRetryQueueForDeletedFolders(storage, {
        deletedGroupKeys,
        removedBatchRecords,
        allowMissingBaseDir,
        checkOrphanRetryGroups: true,
    });

    const changed =
        removedBatchesCount > 0 ||
        removedPhotosCount > 0 ||
        removedRetriesCount > 0 ||
        resetValidatedPhotosCount > 0;

    if (!changed) {
        return {
            changed: false,
            removedBatches: 0,
            removedPhotos: 0,
            removedRetries: 0,
            resetValidatedPhotos: 0,
            skippedUnmounted: skippedUnmountedCount,
            affectedGroups: [],
        };
    }

    if (removedBatchesCount > 0 || removedPhotosCount > 0) {
        pruneReferencesForRemovedPhotos(
            storage.state,
            (id) => storage.countProcessedForAlbum(id),
            removedBatchIds,
            removedFilesByBatch
        );
    } else {
        storage.state.stats.failedCount = Array.isArray(storage.state.retryQueue)
            ? storage.state.retryQueue.length
            : 0;
    }

    storage.state.updatedAt = new Date().toISOString();
    storage._syncAllToDb();

    if (typeof rewriteManifestFn === 'function') {
        for (const updatedBatch of batchesToRewriteManifest) {
            try {
                await rewriteManifestFn(updatedBatch);
            } catch {
                // Non-fatal if folder became read-only
            }
        }
    }

    return {
        changed: true,
        removedBatches: removedBatchesCount,
        removedPhotos: removedPhotosCount,
        removedRetries: removedRetriesCount,
        resetValidatedPhotos: resetValidatedPhotosCount,
        skippedUnmounted: skippedUnmountedCount,
        affectedGroups: Array.from(affectedGroups),
    };
}

/**
 * Delete a batch from state (and optionally disk), pruning all associated references and matching retries.
 */
async function deleteBatchFromStorage(storage, batchId, { deleteFiles = true } = {}) {
    const batch = storage.getBatchById(batchId);
    if (!batch) {
        return { removed: false, error: 'Batch not found.' };
    }

    let deletedFromDisk = false;
    if (deleteFiles) {
        const loc = storage.resolveBatchDirectory(batch);
        if (loc && fs.existsSync(loc.batchDir)) {
            await fsp.rm(loc.batchDir, { recursive: true, force: true });
            deletedFromDisk = true;
        }
    }

    const removedBatchIds = new Set([batch.batchId]);
    storage.state.batches = storage.state.batches.filter((b) => b.batchId !== batch.batchId);

    const removedRetries = pruneRetryQueueForDeletedFolders(storage, {
        removedBatchRecords: [batch],
        allowMissingBaseDir: false,
        checkOrphanRetryGroups: false,
    });

    pruneReferencesForRemovedPhotos(
        storage.state,
        (id) => storage.countProcessedForAlbum(id),
        removedBatchIds
    );
    storage.state.updatedAt = new Date().toISOString();
    storage._syncAllToDb();

    return {
        removed: true,
        batchId: batch.batchId,
        folderName: batch.folderName,
        groupName: batch.groupName || '',
        deletedFromDisk,
        removedRetries,
    };
}

module.exports = {
    resolveBatchDirectory,
    isMountAvailableForPath,
    pruneRetryQueueForDeletedFolders,
    pruneReferencesForRemovedPhotos,
    reconcileStateWithDisk,
    deleteBatchFromStorage,
};
