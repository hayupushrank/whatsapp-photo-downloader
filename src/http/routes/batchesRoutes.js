const fs = require('fs');
const path = require('path');
const express = require('express');

const { isRunningInDocker } = require('../../utils/appPaths');
const { isSafePathSegment, resolveContainedPath, isAllowedImageFilename } = require('../../utils/pathSafety');
const { openLocalFolder } = require('../../utils/osDialogs');

function createBatchesRouter(controller) {
    const router = express.Router();

    // Reconcile Batch Folders list with actual folders & photos on disk
    router.post('/api/batches/sync', async (_req, res) => {
        try {
            const result = await controller.reconcileWithDisk({ silent: false });
            const message = result.changed
                ? `Synced: removed ${result.removedBatches} deleted folder(s) and ${result.removedPhotos} missing photo(s).`
                : 'All batch folders are already in sync with disk.';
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
            return res.json({
                ok: true,
                ...result,
                message: result.deletedFromDisk
                    ? `Deleted "${result.folderName}" from disk and list.`
                    : `Removed "${result.folderName}" from list.`,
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
                photos: Array.isArray(batch.photos) ? batch.photos : [],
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

        const filePath = resolveContainedPath(resolved.batchDir, rawFilename);
        if (!filePath || filePath === resolved.batchDir) {
            return res.status(400).json({ ok: false, error: 'Invalid photo path.' });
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
