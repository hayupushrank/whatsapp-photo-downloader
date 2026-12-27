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
const { REJECTED_FOLDER_KEY } = require('../../services/photoValidator');
const { computeFolderSopChecklist } = require('../../services/sopCriteria');

function createValidationRouter(controller) {
    const router = express.Router();

    // Run photo validation (OCR watermark + map geocoding -> validated/KDKMP_{district}_{village})
    router.post('/api/validation/run', async (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const result = await controller.validatePhotos({
                batchIds: Array.isArray(body.batchIds) ? body.batchIds : null,
                includeAlreadyValidated: Boolean(body.includeAlreadyValidated),
                onlyNeedsReview: Boolean(body.onlyNeedsReview),
            });
            return res.json(result);
        } catch (err) {
            controller.emitLog('error', `Photo validation failed: ${err.message}`);
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    // Stop an active photo validation pass after the current photo
    router.post('/api/validation/stop', (_req, res) => {
        return res.json(controller.cancelValidation());
    });

    // List all validated folders (KDKMP_* and _needs_review)
    router.get('/api/validation/folders', (_req, res) => {
        return res.json({
            ok: true,
            validatedRoot: controller.storage.resolveValidatedRootDir(),
            folders: controller.storage.getValidatedFolderSummaries(),
        });
    });

    // Get detailed photo list for a validated folder
    router.get('/api/validation/folders/:folderName', (req, res) => {
        const folderName = String(req.params.folderName || '').trim();
        if (!isSafePathSegment(folderName)) {
            return res.status(400).json({ ok: false, error: 'Invalid validated folder name.' });
        }
        const photos = controller.storage.getValidatedFolderPhotos(folderName);
        return res.json({
            ok: true,
            folderName,
            photos,
            sopChecklist: computeFolderSopChecklist(photos),
        });
    });

    // Stream a photo file from a validated or rejected folder for thumbnails & Lightbox
    router.get('/api/validation/folders/:folderName/photos/:filename', (req, res) => {
        const folderName = String(req.params.folderName || '').trim();
        const filename = String(req.params.filename || '').trim();
        if (!isSafePathSegment(folderName) || !isSafePathSegment(filename)) {
            return res.status(400).json({ ok: false, error: 'Invalid path.' });
        }
        if (!isAllowedImageFilename(filename)) {
            return res.status(400).json({ ok: false, error: 'Unsupported file type.' });
        }

        if (folderName === REJECTED_FOLDER_KEY) {
            const rejectedRoot = controller.storage.resolveRejectedRootDir();
            const rejectedPhotos = controller.storage.getValidatedFolderPhotos(REJECTED_FOLDER_KEY);
            const matched = rejectedPhotos.find(
                (p) => p.validatedFilename === filename || p.filename === filename
            );
            const rawCandidate = matched && (matched.validatedFilePath || matched.filePath);
            const safePath = rawCandidate
                ? resolveContainedRelativeFile(rejectedRoot, rawCandidate)
                : resolveContainedPath(rejectedRoot, filename);
            if (!safePath || !fs.existsSync(safePath)) {
                return res.status(404).json({ ok: false, error: 'Rejected photo file not found on disk.' });
            }
            res.setHeader('Cache-Control', 'private, max-age=300');
            return res.sendFile(safePath);
        }

        const rootDir = controller.storage.resolveValidatedRootDir();
        const filePath = resolveContainedPath(rootDir, folderName, filename);
        if (!filePath || !fs.existsSync(filePath)) {
            return res.status(404).json({ ok: false, error: 'Validated photo file not found on disk.' });
        }
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.sendFile(filePath);
    });

    // Manually validate / reassign a photo (e.g. from _needs_review -> KDKMP_{district}_{village})
    router.post('/api/validation/manual', async (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const result = await controller.manualValidatePhoto({
                batchId: String(body.batchId || ''),
                filename: String(body.filename || ''),
                district: body.district || '',
                village: body.village || '',
                lat: body.lat ?? null,
                lng: body.lng ?? null,
            });
            return res.json(result);
        } catch (err) {
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    // Open the validated root folder, rejected root folder, or a specific validated folder in OS Explorer
    router.post('/api/validation/open-folder', async (req, res) => {
        try {
            const rootDir = controller.storage.resolveValidatedRootDir();
            const subFolder = req.body && req.body.folderName ? String(req.body.folderName).trim() : '';
            let targetDir = rootDir;
            if (subFolder === REJECTED_FOLDER_KEY) {
                targetDir = controller.storage.resolveRejectedRootDir();
            } else if (subFolder) {
                const candidate = resolveContainedPath(rootDir, subFolder);
                if (!candidate) {
                    return res.status(400).json({ ok: false, error: 'Invalid validated folder name.' });
                }
                targetDir = candidate;
            }
            if (isRunningInDocker()) {
                return res.json({
                    ok: true,
                    inDocker: true,
                    path: targetDir,
                    message: `Running in Docker — open this mapped validated folder on your host machine: ${targetDir}`,
                });
            }
            await openLocalFolder(targetDir);
            controller.emitLog('info', `Opened validated folder: ${targetDir}`);
            return res.json({ ok: true, path: targetDir });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    return router;
}

module.exports = { createValidationRouter };
