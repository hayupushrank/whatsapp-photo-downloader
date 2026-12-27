const fs = require('fs');
const path = require('path');
const express = require('express');

const { isRunningInDocker } = require('../../utils/appPaths');
const {
    isSafePathSegment,
    resolveContainedPath,
    resolveContainedRelativeFile,
    isAllowedImageFilename,
} = require('../../utils/pathSafety');
const { openLocalFolder } = require('../../utils/osDialogs');
const { computeFolderSopChecklist } = require('../../services/sopCriteria');

function createBatchesRouter(controller) {
    const router = express.Router();

    // Reconcile Batch Folders, Validated Copies & Retry Queue with actual folders & photos on disk
    router.post('/api/batches/sync', async (_req, res) => {
        try {
            const result = await controller.reconcileWithDisk({ silent: false, manual: true });
            let message;
            if (result.changed) {
                const parts = [];
                if (result.removedBatches > 0) parts.push(`removed ${result.removedBatches} deleted folder(s)`);
                if (result.removedPhotos > 0) parts.push(`${result.removedPhotos} missing photo(s)`);
                if (result.removedRetries > 0) parts.push(`cleared ${result.removedRetries} stale retry item(s)`);
                if (result.resetValidatedPhotos > 0) {
                    parts.push(`reset ${result.resetValidatedPhotos} missing validated photo(s)`);
                }
                message = `Synced: ${parts.join(', ')}.`;
            } else if (result.skippedUnmounted > 0) {
                message = `Skipped ${result.skippedUnmounted} batch(es) because the output drive/root is currently unavailable.`;
            } else {
                message = 'All batch folders are already in sync with disk.';
            }
            return res.json({ ok: true, ...result, message });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    // Delete a batch from list (and optionally from disk)
    router.delete('/api/batches/:batchId', async (req, res) => {
        try {
            const deleteFilesParam =
                req.query?.deleteFiles !== undefined
                    ? String(req.query.deleteFiles).toLowerCase() !== 'false'
                    : req.body?.deleteFiles !== undefined
                      ? Boolean(req.body.deleteFiles)
                      : true;
            const result = await controller.deleteBatch(req.params.batchId, {
                deleteFiles: deleteFilesParam,
            });
            if (!result.removed) {
                return res.status(404).json({ ok: false, error: result.error || 'Batch not found.' });
            }
            const retryNote =
                result.removedRetries > 0 ? ` and cleared ${result.removedRetries} retry item(s)` : '';
            return res.json({
                ok: true,
                ...result,
                message: result.deletedFromDisk
                    ? `Deleted "${result.folderName}" from disk and list${retryNote}.`
                    : `Removed "${result.folderName}" from list${retryNote}.`,
            });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    // Full batch detail including photos[] (loaded on-demand when expanding a batch row)
    router.get('/api/batches/:batchId', (req, res) => {
        const batch = controller.storage.getBatchById(req.params.batchId);
        if (!batch) {
            return res.status(404).json({ ok: false, error: 'Batch not found.' });
        }
        const photos = Array.isArray(batch.photos) ? batch.photos : [];
        return res.json({
            ok: true,
            batch: {
                batchId: batch.batchId,
                folderName: batch.folderName,
                sender: batch.sender,
                anchorKey: batch.anchorKey,
                photoCount: batch.photoCount,
                firstTimestamp: batch.firstTimestamp,
                lastTimestamp: batch.lastTimestamp,
                status: batch.status,
                photos,
                sopChecklist: computeFolderSopChecklist(photos),
            },
        });
    });

    // Safely stream a saved photo thumbnail/full-res image for a batch
    router.get('/api/batches/:batchId/photos/:filename', (req, res) => {
        const batch = controller.storage.getBatchById(req.params.batchId);
        if (!batch) {
            return res.status(404).json({ ok: false, error: 'Batch not found.' });
        }

        const rawFilename = String(req.params.filename || '');
        if (!isSafePathSegment(rawFilename)) {
            return res.status(400).json({ ok: false, error: 'Invalid photo filename.' });
        }
        if (!isAllowedImageFilename(rawFilename)) {
            return res.status(400).json({ ok: false, error: 'Only image files can be served.' });
        }

        const resolved = controller.storage.resolveBatchDirectory(batch);
        if (!resolved || !resolved.batchDir) {
            return res.status(400).json({ ok: false, error: 'Invalid batch folder.' });
        }

        let filePath = resolveContainedPath(resolved.batchDir, rawFilename);
        if (!filePath || filePath === resolved.batchDir) {
            return res.status(400).json({ ok: false, error: 'Invalid photo path.' });
        }

        if (!fs.existsSync(filePath)) {
            // If photo was rejected & moved to rejected/<batchFolder>/, serve it from rejectedRootDir
            const photoRec = Array.isArray(batch.photos)
                ? batch.photos.find((p) => p.filename === rawFilename)
                : null;
            if (photoRec && photoRec.validationStatus === 'rejected' && photoRec.filePath) {
                const rejectedRoot = controller.storage.resolveRejectedRootDir();
                const safeRejected = resolveContainedRelativeFile(rejectedRoot, photoRec.filePath);
                if (safeRejected && fs.existsSync(safeRejected)) {
                    filePath = safeRejected;
                }
            }
        }

        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ ok: false, error: 'Photo file not found on disk.' });
        }

        res.setHeader('Cache-Control', 'private, max-age=3600');
        return res.sendFile(filePath);
    });

    // Open the configured Google Drive output folder (or a specific batch subfolder)
    router.post('/api/open-folder', async (req, res) => {
        try {
            const settings = controller.storage.getSettings();
            const requestedBatchId = req.body && req.body.batchId ? String(req.body.batchId) : '';
            const requestedSub = req.body && req.body.folderName ? String(req.body.folderName) : '';

            let rootDir = path.resolve(settings.driveSyncFolder);
            let subFolder = requestedSub;

            if (requestedBatchId) {
                const batch = controller.storage.getBatchById(requestedBatchId);
                if (batch) {
                    if (batch.outputRoot) {
                        rootDir = path.resolve(batch.outputRoot);
                    }
                    subFolder = batch.folderName;
                }
            }

            let targetDir = rootDir;
            if (subFolder) {
                const candidate = resolveContainedPath(rootDir, subFolder);
                if (!candidate) {
                    return res.status(400).json({ ok: false, error: 'Invalid batch folder name.' });
                }
                targetDir = candidate;
            }

            if (isRunningInDocker()) {
                return res.json({
                    ok: true,
                    inDocker: true,
                    path: targetDir,
                    message: `Running in Docker — open this mapped folder on your host machine: ${targetDir}`,
                });
            }

            await openLocalFolder(targetDir);
            controller.emitLog('info', `Opened output folder: ${targetDir}`);
            return res.json({ ok: true, path: targetDir });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    return router;
}

module.exports = { createBatchesRouter };
