const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { resolveContainedPath } = require('../utils/pathSafety');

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
}

/**
 * Reconcile persisted batches & photos with actual folders/files on disk.
 */
async function reconcileStateWithDisk(storage, { rewriteManifestFn = null } = {}) {
    const removedBatchIds = new Set();
    const removedFilesByBatch = new Map();
    const affectedGroups = new Set();
    const survivingBatches = [];
    const batchesToRewriteManifest = [];
    let removedBatchesCount = 0;
    let removedPhotosCount = 0;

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

        // Unmounted-root safety guard
        if (!fs.existsSync(loc.parentRoot)) {
            survivingBatches.push(batch);
            continue;
        }

        if (!fs.existsSync(loc.batchDir)) {
            removedBatchIds.add(batch.batchId);
            removedBatchesCount += 1;
            removedPhotosCount += Array.isArray(batch.photos)
                ? batch.photos.length
                : Number(batch.photoCount) || 0;
            if (batch.groupName) affectedGroups.add(batch.groupName.trim().toLowerCase());
            continue;
        }

        const photos = Array.isArray(batch.photos) ? batch.photos : [];
        if (photos.length > 0) {
            const keptPhotos = [];
            const missingFiles = new Set();

            for (const photo of photos) {
                const filePath = path.join(loc.batchDir, photo.filename);
                if (fs.existsSync(filePath)) {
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
                batchesToRewriteManifest.push(batch);
            }
        }

        survivingBatches.push(batch);
    }

    const changed = removedBatchesCount > 0 || removedPhotosCount > 0;
    if (!changed) {
        return {
            changed: false,
            removedBatches: 0,
            removedPhotos: 0,
            affectedGroups: [],
        };
    }

    storage.state.batches = survivingBatches;
    pruneReferencesForRemovedPhotos(
        storage.state,
        (id) => storage.countProcessedForAlbum(id),
        removedBatchIds,
        removedFilesByBatch
    );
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
        affectedGroups: Array.from(affectedGroups),
    };
}

/**
 * Delete a batch from state (and optionally disk), pruning all associated references.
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
    pruneReferencesForRemovedPhotos(
        storage.state,
        (id) => storage.countProcessedForAlbum(id),
        removedBatchIds
    );
    storage._syncAllToDb();

    return {
        removed: true,
        batchId: batch.batchId,
        folderName: batch.folderName,
        groupName: batch.groupName || '',
        deletedFromDisk,
    };
}

module.exports = {
    resolveBatchDirectory,
    pruneReferencesForRemovedPhotos,
    reconcileStateWithDisk,
    deleteBatchFromStorage,
};
