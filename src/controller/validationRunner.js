const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const {
    NEEDS_REVIEW_FOLDER,
    renderValidatedFolderName,
    extractWatermarkWithGemini,
    copyPhotoToValidatedFolder,
    writeValidatedManifest,
} = require('../services/photoValidator');

function createInitialValidationProgress() {
    return {
        running: false,
        total: 0,
        completed: 0,
        validatedCount: 0,
        needsReviewCount: 0,
        failedCount: 0,
        percent: 0,
        currentLabel: '',
    };
}

/**
 * Parse an optional numeric coordinate (lat or lng), returning fallback if blank/whitespace/non-finite.
 */
function parseOptionalCoordinate(value, fallback = null) {
    if (value === null || value === undefined) return fallback;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed) return fallback;
        const parsed = Number(trimmed);
        return Number.isFinite(parsed) ? parsed : fallback;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Remove a stale copied photo if a re-validation moves it to a different validated folder.
 * Returns the previous folder name if a stale copy existed (so its manifest can be rewritten), or null.
 */
async function removeStaleValidatedCopy(photo, targetFolderName) {
    const prevFolder = photo.validatedFolder;
    if (!prevFolder || prevFolder === targetFolderName) return null;

    if (photo.validatedFilePath && fs.existsSync(photo.validatedFilePath)) {
        await fsp.rm(photo.validatedFilePath, { force: true }).catch(() => {});
    }
    return prevFolder;
}

/**
 * Atomically rewrite manifest.json for every touched validated folder, or prune the directory if empty.
 */
async function rewriteValidatedFolders(storage, validatedRootDir, folderNames) {
    for (const folderName of folderNames) {
        if (!folderName) continue;
        const folderPhotos = storage.getValidatedFolderPhotos(folderName);
        if (folderPhotos.length === 0) {
            const emptyDir = path.resolve(validatedRootDir, folderName);
            if (fs.existsSync(emptyDir)) {
                await fsp.rm(emptyDir, { recursive: true, force: true }).catch(() => {});
            }
        } else {
            await writeValidatedManifest(validatedRootDir, folderName, folderPhotos);
        }
    }
}

/**
 * Validate downloaded photos: OCR watermark timestamp + GPS/address ->
 * reverse geocode to District (Kecamatan) & Village (Desa) ->
 * copy into validated/KDKMP_{district}_{village}/ -> write rich manifest.json.
 */
async function validatePhotos(
    controller,
    {
        batchIds = null,
        includeAlreadyValidated = false,
        onlyNeedsReview = false,
        fetchImpl = globalThis.fetch,
    } = {}
) {
    if (controller.validationProgress.running) {
        return {
            ok: false,
            alreadyRunning: true,
            message: 'Photo validation is already running.',
            validation: { ...controller.validationProgress },
        };
    }

    const targets = controller.storage.getPhotosForValidation({
        batchIds: Array.isArray(batchIds) && batchIds.length > 0 ? batchIds : null,
        includeAlreadyValidated: Boolean(includeAlreadyValidated),
        onlyNeedsReview: Boolean(onlyNeedsReview),
    });

    if (targets.length === 0) {
        return {
            ok: true,
            total: 0,
            validatedCount: 0,
            needsReviewCount: 0,
            failedCount: 0,
            message: onlyNeedsReview
                ? 'No needs-review photos to re-validate.'
                : 'All photos are already validated.',
        };
    }

    const settings = controller.storage.getSettings();
    const valSettings = settings.validation || {};
    const validatedRootDir = controller.storage.resolveValidatedRootDir();
    await fsp.mkdir(validatedRootDir, { recursive: true });

    controller._validationCancelRequested = false;
    controller.validationProgress = {
        running: true,
        total: targets.length,
        completed: 0,
        validatedCount: 0,
        needsReviewCount: 0,
        failedCount: 0,
        percent: 0,
        currentLabel: `Starting validation for ${targets.length} photo(s)...`,
    };
    controller.emitLog('info', `Starting photo validation for ${targets.length} photo(s)...`);
    controller.broadcastState();

    const touchedValidatedFolders = new Set();

    const runWork = async () => {
        try {
            for (let i = 0; i < targets.length; i += 1) {
                if (controller._validationCancelRequested) {
                    controller.emitLog('warn', 'Photo validation stopped by user.');
                    break;
                }

                const photo = targets[i];
                controller.validationProgress.currentLabel = `Validating ${i + 1}/${targets.length}: ${photo.folderName}/${photo.filename}`;
                controller.broadcastState();

                try {
                    if (!photo.filePath || !fs.existsSync(photo.filePath)) {
                        throw new Error(`Source photo file not found on disk: ${photo.filePath}`);
                    }

                    const imgBuffer = await fsp.readFile(photo.filePath);
                    let meta = await controller.ocrEngine.extractWatermark(imgBuffer);
                    let sourceTag = 'ocr';

                    // Optional Gemini Vision fallback if local OCR could not read GPS or printed address
                    if (
                        meta.lat === null &&
                        !meta.district &&
                        !meta.village &&
                        valSettings.geminiApiKey
                    ) {
                        try {
                            const ext = path.extname(photo.filename).toLowerCase();
                            const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
                            const aiMeta = await extractWatermarkWithGemini(
                                imgBuffer,
                                mime,
                                valSettings.geminiApiKey,
                                fetchImpl
                            );
                            if (aiMeta && (aiMeta.lat !== null || aiMeta.district || aiMeta.village)) {
                                meta = aiMeta;
                                sourceTag = 'gemini';
                            }
                        } catch (aiErr) {
                            controller.emitLog('warn', `Gemini fallback skipped for ${photo.filename}: ${aiErr.message}`);
                        }
                    }

                    let district = meta.district || '';
                    let village = meta.village || '';
                    let regency = meta.regency || '';
                    let province = meta.province || '';
                    let validationSource = sourceTag;

                    // Reverse geocode GPS coordinates to District (Kecamatan) & Village (Desa)
                    if (meta.lat !== null && meta.lng !== null) {
                        const geo = await controller.geocodeFn({
                            lat: meta.lat,
                            lng: meta.lng,
                            googleMapsApiKey: valSettings.googleMapsApiKey || '',
                            storage: controller.storage,
                            fetchImpl,
                        });
                        if (geo) {
                            if (geo.district) district = geo.district;
                            if (geo.village) village = geo.village;
                            if (geo.regency) regency = geo.regency;
                            if (geo.province) province = geo.province;
                            validationSource = `${sourceTag}+${geo.provider || 'geocode'}${geo.fromCache ? '(cached)' : ''}`;
                        }
                    } else if (district || village) {
                        validationSource = `${sourceTag}-address`;
                    }

                    const isResolved = Boolean(district || village);
                    const targetFolderName = isResolved
                        ? renderValidatedFolderName(valSettings.folderTemplate, {
                            district,
                            village,
                            regency,
                        })
                        : NEEDS_REVIEW_FOLDER;
                    const status = isResolved && targetFolderName !== NEEDS_REVIEW_FOLDER ? 'validated' : 'needs_review';

                    const staleFolder = await removeStaleValidatedCopy(photo, targetFolderName);
                    if (staleFolder) touchedValidatedFolders.add(staleFolder);

                    const copyRes = await copyPhotoToValidatedFolder({
                        sourcePath: photo.filePath,
                        validatedRootDir,
                        folderName: targetFolderName,
                        preferredFilename: photo.filename,
                        sha256: photo.sha256,
                    });

                    await controller.storage.savePhotoValidationResult({
                        batchId: photo.batchId,
                        filename: photo.filename,
                        validationStatus: status,
                        validatedAt: new Date().toISOString(),
                        validatedFolder: targetFolderName,
                        validatedFilePath: copyRes.validatedFilePath,
                        photoLat: meta.lat,
                        photoLng: meta.lng,
                        photoAccuracyM: meta.accuracyMeters,
                        photoCapturedAt: meta.captureTimestamp,
                        district,
                        village,
                        regency,
                        province,
                        validationSource,
                        validationError:
                            status === 'needs_review'
                                ? 'Could not detect GPS coordinates or district/village address in watermark.'
                                : null,
                        ocrText: meta.rawText ? meta.rawText.slice(0, 600) : null,
                    });

                    touchedValidatedFolders.add(targetFolderName);

                    if (status === 'validated') {
                        controller.validationProgress.validatedCount += 1;
                    } else {
                        controller.validationProgress.needsReviewCount += 1;
                    }
                } catch (err) {
                    controller.validationProgress.failedCount += 1;
                    // Preserve any previously resolved GPS/district/village metadata on transient failures
                    await controller.storage.savePhotoValidationResult({
                        batchId: photo.batchId,
                        filename: photo.filename,
                        validationStatus: 'error',
                        validatedAt: new Date().toISOString(),
                        validatedFolder: photo.validatedFolder || null,
                        validatedFilePath: photo.validatedFilePath || null,
                        validationError: err.message,
                        preserveExistingLocation: true,
                    });
                    controller.emitLog('error', `Validation failed for ${photo.folderName}/${photo.filename}: ${err.message}`);
                }

                controller.validationProgress.completed += 1;
                controller.validationProgress.percent = Math.round(
                    (controller.validationProgress.completed / Math.max(1, controller.validationProgress.total)) * 100
                );
                controller.broadcastState();
            }

            await rewriteValidatedFolders(controller.storage, validatedRootDir, touchedValidatedFolders);
        } finally {
            controller.validationProgress.running = false;
            controller.validationProgress.currentLabel = `Finished: ${controller.validationProgress.validatedCount} validated, ${controller.validationProgress.needsReviewCount} needs review, ${controller.validationProgress.failedCount} error(s).`;
            controller.emitLog(
                controller.validationProgress.failedCount > 0 || controller.validationProgress.needsReviewCount > 0
                    ? 'warn'
                    : 'success',
                `Photo validation complete: ${controller.validationProgress.validatedCount} validated, ${controller.validationProgress.needsReviewCount} needs review, ${controller.validationProgress.failedCount} failed.`
            );
            controller.broadcastState();
        }

        return {
            ok: true,
            total: controller.validationProgress.total,
            completed: controller.validationProgress.completed,
            validatedCount: controller.validationProgress.validatedCount,
            needsReviewCount: controller.validationProgress.needsReviewCount,
            failedCount: controller.validationProgress.failedCount,
            message: `Validated ${controller.validationProgress.validatedCount} photo(s) (${controller.validationProgress.needsReviewCount} needs review, ${controller.validationProgress.failedCount} error(s)).`,
        };
    };

    controller._validationPromise = runWork().finally(() => {
        controller._validationPromise = null;
    });
    return controller._validationPromise;
}

function cancelValidation(controller) {
    if (!controller.validationProgress.running) {
        return { ok: true, stopped: false, message: 'Validation is not running.' };
    }
    controller._validationCancelRequested = true;
    controller.validationProgress.currentLabel = 'Stopping validation after current photo...';
    controller.broadcastState();
    return { ok: true, stopped: true, message: 'Stopping photo validation after current photo.' };
}

/**
 * Manually assign or override location (District + Village, or Lat/Lng) for a photo
 * (commonly used to resolve `_needs_review` items) and rewrite affected manifests.
 */
async function manualValidatePhoto(
    controller,
    {
        batchId,
        filename,
        district = '',
        village = '',
        lat = null,
        lng = null,
        fetchImpl = globalThis.fetch,
    }
) {
    const matches = controller.storage.getPhotosForValidation({ specificPhoto: { batchId, filename } });
    const photo = matches[0];
    if (!photo) {
        throw new Error('Photo not found in database.');
    }
    if (!photo.filePath || !fs.existsSync(photo.filePath)) {
        throw new Error(`Source photo file missing on disk: ${photo.filePath}`);
    }

    const settings = controller.storage.getSettings();
    const valSettings = settings.validation || {};
    const validatedRootDir = controller.storage.resolveValidatedRootDir();

    let finalDistrict = String(district || '').trim();
    let finalVillage = String(village || '').trim();
    let finalRegency = photo.regency || '';
    let finalProvince = photo.province || '';
    const parsedLat = parseOptionalCoordinate(lat, photo.photoLat);
    const parsedLng = parseOptionalCoordinate(lng, photo.photoLng);

    if ((!finalDistrict || !finalVillage) && parsedLat !== null && parsedLng !== null) {
        const geo = await controller.geocodeFn({
            lat: parsedLat,
            lng: parsedLng,
            googleMapsApiKey: valSettings.googleMapsApiKey || '',
            storage: controller.storage,
            fetchImpl,
        });
        if (geo) {
            if (!finalDistrict && geo.district) finalDistrict = geo.district;
            if (!finalVillage && geo.village) finalVillage = geo.village;
            if (geo.regency) finalRegency = geo.regency;
            if (geo.province) finalProvince = geo.province;
        }
    }

    if (!finalDistrict && !finalVillage) {
        throw new Error('Provide at least District or Village name (or valid Lat/Lng coordinates).');
    }

    const targetFolderName = renderValidatedFolderName(valSettings.folderTemplate, {
        district: finalDistrict,
        village: finalVillage,
        regency: finalRegency,
    });

    const staleFolder = await removeStaleValidatedCopy(photo, targetFolderName);

    const copyRes = await copyPhotoToValidatedFolder({
        sourcePath: photo.filePath,
        validatedRootDir,
        folderName: targetFolderName,
        preferredFilename: photo.filename,
        sha256: photo.sha256,
    });

    await controller.storage.savePhotoValidationResult({
        batchId: photo.batchId,
        filename: photo.filename,
        validationStatus: 'validated',
        validatedAt: new Date().toISOString(),
        validatedFolder: targetFolderName,
        validatedFilePath: copyRes.validatedFilePath,
        photoLat: parsedLat,
        photoLng: parsedLng,
        photoAccuracyM: photo.photoAccuracyM,
        photoCapturedAt: photo.photoCapturedAt,
        district: finalDistrict,
        village: finalVillage,
        regency: finalRegency,
        province: finalProvince,
        validationSource: 'manual',
        validationError: null,
    });

    const foldersToRewrite = new Set([targetFolderName]);
    if (staleFolder) foldersToRewrite.add(staleFolder);
    await rewriteValidatedFolders(controller.storage, validatedRootDir, foldersToRewrite);

    controller.emitLog('success', `Manually validated ${photo.filename} -> ${targetFolderName}`);
    controller.broadcastState();

    return {
        ok: true,
        validatedFolder: targetFolderName,
        validatedFilePath: copyRes.validatedFilePath,
        district: finalDistrict,
        village: finalVillage,
        message: `Moved ${photo.filename} to validated/${targetFolderName}.`,
    };
}

module.exports = {
    createInitialValidationProgress,
    parseOptionalCoordinate,
    validatePhotos,
    cancelValidation,
    manualValidatePhoto,
};
