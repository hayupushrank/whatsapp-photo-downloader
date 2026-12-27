const fs = require('fs');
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
const { asyncHandler } = require('../errorMiddleware');
const { ValidationError, NotFoundError, AppError } = require('../../utils/errors');
const { defaultThumbnailCache } = require('../../utils/thumbnailCache');

function createValidationRouter(controller) {
    const router = express.Router();

    // Run photo validation (OCR watermark + map geocoding -> validated/KDKMP_{district}_{village})
    router.post(
        '/api/validation/run',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            try {
                const result = await controller.validatePhotos({
                    batchIds: Array.isArray(body.batchIds) ? body.batchIds : null,
                    includeAlreadyValidated: Boolean(body.includeAlreadyValidated),
                    onlyNeedsReview: Boolean(body.onlyNeedsReview),
                });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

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
            throw new ValidationError('Invalid validated folder name.');
        }
        const photos = controller.storage.getValidatedFolderPhotos(folderName);
        return res.json({
            ok: true,
            folderName,
            photos,
            sopChecklist: computeFolderSopChecklist(photos),
        });
    });

    // Stream a photo file from a validated or rejected folder for thumbnails (?thumb=1) & Lightbox
    router.get(
        '/api/validation/folders/:folderName/photos/:filename',
        asyncHandler(async (req, res) => {
            const folderName = String(req.params.folderName || '').trim();
            const filename = String(req.params.filename || '').trim();
            if (!isSafePathSegment(folderName) || !isSafePathSegment(filename)) {
                throw new ValidationError('Invalid path.');
            }
            if (!isAllowedImageFilename(filename)) {
                throw new ValidationError('Unsupported file type.');
            }

            if (folderName === REJECTED_FOLDER_KEY) {
                const rejectedRoot = controller.storage.resolveRejectedRootDir();
                const matched = controller.storage.getRejectedPhotoByFilename(filename);
                const rawCandidate = matched && (matched.validatedFilePath || matched.filePath);
                const safePath = rawCandidate
                    ? resolveContainedRelativeFile(rejectedRoot, rawCandidate)
                    : resolveContainedPath(rejectedRoot, filename);
                const sent = await defaultThumbnailCache.sendPhotoResponse(req, res, safePath, {
                    cacheControl: 'private, max-age=300',
                });
                if (!sent) {
                    throw new NotFoundError('Rejected photo file not found on disk.');
                }
                return;
            }

            const rootDir = controller.storage.resolveValidatedRootDir();
            const filePath = resolveContainedPath(rootDir, folderName, filename);
            const sent = await defaultThumbnailCache.sendPhotoResponse(req, res, filePath, {
                cacheControl: 'private, max-age=300',
            });
            if (!sent) {
                throw new NotFoundError('Validated photo file not found on disk.');
            }
        })
    );

    // Manually validate / reassign a photo (e.g. from _needs_review -> KDKMP_{district}_{village})
    router.post(
        '/api/validation/manual',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            try {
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
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Open the validated root folder, rejected root folder, or a specific validated folder in OS Explorer
    router.post(
        '/api/validation/open-folder',
        asyncHandler(async (req, res) => {
            const rootDir = controller.storage.resolveValidatedRootDir();
            const subFolder = req.body && req.body.folderName ? String(req.body.folderName).trim() : '';
            let targetDir = rootDir;
            if (subFolder === REJECTED_FOLDER_KEY) {
                targetDir = controller.storage.resolveRejectedRootDir();
            } else if (subFolder) {
                const candidate = resolveContainedPath(rootDir, subFolder);
                if (!candidate) {
                    throw new ValidationError('Invalid validated folder name.');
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
            controller.emitLog('info', `Opened validated folder: ${targetDir}`, null, { module: 'storage' });
            return res.json({ ok: true, path: targetDir });
        })
    );

    return router;
}

module.exports = { createValidationRouter };
