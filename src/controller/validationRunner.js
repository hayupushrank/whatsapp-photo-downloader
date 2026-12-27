const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const {
    NEEDS_REVIEW_FOLDER,
    REJECTED_FOLDER_KEY,
    DEFAULT_VILLAGE_SNAP_RADIUS_METERS,
    renderValidatedFolderName,
    resolveVillageScopeFolder,
    copyPhotoToValidatedFolder,
    movePhotoToRejectedFolder,
    writeValidatedManifest,
} = require('../services/photoValidator');
const { analyzePhotoWatermarkAndLocation, findBatchKopdesReference } = require('./photoAnalysisPipeline');

function createInitialValidationProgress() {
    return {
        running: false,
        total: 0,
        completed: 0,
        validatedCount: 0,
        needsReviewCount: 0,
        rejectedCount: 0,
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
 * Never delete a rejected photo's primary file (it IS the source file now).
 */
async function removeStaleValidatedCopy(photo, targetFolderName) {
    const prevFolder = photo.validatedFolder;
    if (!prevFolder || prevFolder === targetFolderName) return null;

    if (
        prevFolder !== REJECTED_FOLDER_KEY &&
        photo.validatedFilePath &&
        photo.validatedFilePath !== photo.filePath &&
        fs.existsSync(photo.validatedFilePath)
    ) {
        await fsp.rm(photo.validatedFilePath, { force: true }).catch(() => {});
    }
    return prevFolder;
}

/**
 * Atomically rewrite manifest.json for every touched validated/rejected folder, or prune empty folders.
 */
async function rewriteValidatedFolders(storage, validatedRootDir, folderNames, rejectedRootDir = null) {
    for (const folderName of folderNames) {
        if (!folderName) continue;
        const folderPhotos = storage.getValidatedFolderPhotos(folderName);
        if (folderName === REJECTED_FOLDER_KEY) {
            if (!rejectedRootDir) continue;
            if (folderPhotos.length === 0) {
                const manifestPath = path.resolve(rejectedRootDir, 'manifest.json');
                if (fs.existsSync(manifestPath)) {
                    await fsp.rm(manifestPath, { force: true }).catch(() => {});
                }
            } else {
                await writeValidatedManifest(rejectedRootDir, REJECTED_FOLDER_KEY, folderPhotos);
            }
            continue;
        }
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
 * After moving a rejected photo out of a raw batch folder, prune the raw directory if no
 * non-rejected image files remain in it (keeping the SQLite batch/photo records intact).
 */
async function cleanupEmptyRawBatchDir(sourceDir) {
    if (!sourceDir || !fs.existsSync(sourceDir)) return;
    try {
        const entries = await fsp.readdir(sourceDir);
        const remainingMedia = entries.filter(
            (name) => !name.startsWith('.') && name.toLowerCase() !== 'manifest.json'
        );
        if (remainingMedia.length === 0) {
            await fsp.rm(sourceDir, { recursive: true, force: true });
        }
    } catch {
        // Non-fatal cleanup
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

    const targetsRaw = controller.storage.getPhotosForValidation({
        batchIds: Array.isArray(batchIds) && batchIds.length > 0 ? batchIds : null,
        includeAlreadyValidated: Boolean(includeAlreadyValidated),
        onlyNeedsReview: Boolean(onlyNeedsReview),
    });

    if (targetsRaw.length === 0) {
        return {
            ok: true,
            total: 0,
            validatedCount: 0,
            needsReviewCount: 0,
            rejectedCount: 0,
            failedCount: 0,
            message: onlyNeedsReview
                ? 'No needs-review photos to re-validate.'
                : 'All photos are already validated.',
        };
    }

    // Process #01 Kopdes Front photos first within each batch so earlier photos in the same batch
    // without caption/address/GPS can inherit the Kopdes Front reference folder (Tier 4b).
    const targets = [...targetsRaw].sort((a, b) => {
        if (a.batchId !== b.batchId) return 0;
        const aFront = a.sopCategory === '01_lokasi_kopdes' ? 0 : 1;
        const bFront = b.sopCategory === '01_lokasi_kopdes' ? 0 : 1;
        return aFront - bFront;
    });

    const settings = controller.storage.getSettings();
    const valSettings = settings.validation || {};
    const requireTimestamp = valSettings.requireTimestampWatermark !== false;
    const validatedRootDir = controller.storage.resolveValidatedRootDir();
    const rejectedRootDir = controller.storage.resolveRejectedRootDir();
    await fsp.mkdir(validatedRootDir, { recursive: true });

    // Pre-seed per-batch Kopdes Front references from any already-validated #01_lokasi_kopdes photo
    const batchKopdesRefMap = new Map();
    for (const b of controller.storage.state.batches || []) {
        const ref = findBatchKopdesReference(controller.storage, b.batchId);
        if (ref) batchKopdesRefMap.set(b.batchId, ref);
    }

    // Seed known village folders & centroids from SQLite so slightly different coordinates
    // within the same village region merge into the same KDKMP_{district}_{village} folder.
    const knownVillageFolders = controller.storage
        .getValidatedFolderSummaries()
        .filter((f) => f.status === 'validated')
        .map((f) => ({ ...f }));

    const registerVillageFolder = ({ folderName, district, village, regency, lat, lng }) => {
        if (!folderName || folderName === NEEDS_REVIEW_FOLDER || folderName === REJECTED_FOLDER_KEY) return;
        const existing = knownVillageFolders.find((f) => f.folderName === folderName);
        if (existing) {
            if (!existing.district && district) existing.district = district;
            if (!existing.village && village) existing.village = village;
            if (!existing.regency && regency) existing.regency = regency;
            if (
                (existing.lat === null || existing.lat === undefined) &&
                lat !== null &&
                lat !== undefined &&
                Number.isFinite(Number(lat))
            ) {
                existing.lat = Number(lat);
                existing.lng = Number(lng);
            }
            return;
        }
        knownVillageFolders.push({
            folderName,
            status: 'validated',
            district: district || '',
            village: village || '',
            regency: regency || '',
            lat: lat !== null && lat !== undefined && Number.isFinite(Number(lat)) ? Number(lat) : null,
            lng: lng !== null && lng !== undefined && Number.isFinite(Number(lng)) ? Number(lng) : null,
        });
    };

    controller._validationCancelRequested = false;
    controller.validationProgress = {
        running: true,
        total: targets.length,
        completed: 0,
        validatedCount: 0,
        needsReviewCount: 0,
        rejectedCount: 0,
        failedCount: 0,
        percent: 0,
        currentLabel: `Starting validation for ${targets.length} photo(s)...`,
    };
    controller.emitLog('info', `Starting photo validation for ${targets.length} photo(s)...`, null, { module: 'ocr' });
    controller.broadcastState({ immediate: true });

    const touchedValidatedFolders = new Set();
    const allowReuseExistingOcr = !includeAlreadyValidated && !onlyNeedsReview;
    const snapRadiusMeters =
        valSettings.villageSnapRadiusMeters !== undefined && valSettings.villageSnapRadiusMeters !== null
            ? Number(valSettings.villageSnapRadiusMeters)
            : DEFAULT_VILLAGE_SNAP_RADIUS_METERS;

    // Stage A (parallelizable): Read image from disk and run OCR + geocoding
    const analyzeOnePhoto = async (photo) => {
        if (!photo.filePath || !fs.existsSync(photo.filePath)) {
            throw new Error(`Source photo file not found on disk: ${photo.filePath}`);
        }
        const imgBuffer = await fsp.readFile(photo.filePath);
        return analyzePhotoWatermarkAndLocation({
            imageBuffer: imgBuffer,
            filename: photo.filename,
            existingPhoto: photo,
            batchKopdesRef: batchKopdesRefMap.get(photo.batchId) || null,
            settings,
            ocrEngine: controller.ocrEngine,
            geocodeFn: controller.geocodeFn,
            storage: controller.storage,
            knownVillageFolders,
            fetchImpl,
            readOnlyGeocode: false,
            reuseExistingOcr: allowReuseExistingOcr,
            logFn: (lvl, msg) => controller.emitLog(lvl, msg, null, { module: 'ocr' }),
        });
    };

    // Stage B (serialized per photo): Re-snap village scope against live knownVillageFolders, copy/move file & save SQLite
    const commitOnePhoto = async (photo, precomputedAnalysis = null, precomputedError = null) => {
        if (controller._validationCancelRequested) return;
        const seq = controller.validationProgress.completed + 1;
        controller.validationProgress.currentLabel = `Validating ${seq}/${targets.length}: ${photo.folderName}/${photo.filename}`;
        controller.broadcastState();

        try {
            if (precomputedError) throw precomputedError;
            const analysis = precomputedAnalysis || (await analyzeOnePhoto(photo));
            const { meta, sourceTag, hasTimestamp } = analysis;

            // Re-apply pure in-memory village scope resolution against the latest knownVillageFolders
            // so concurrent batch analysis never misses a sibling photo's newly registered village folder!
            let {
                district,
                village,
                regency,
                province,
                effectiveLat,
                effectiveLng,
                validationSource: rawValidationSource,
                scopeMatch,
                kopdesSignResolved,
                locationTier,
                missingWatermarkExempt,
            } = analysis;

            if (locationTier !== 'batch-kopdes-ref' && locationTier !== 'none') {
                const resnapped = resolveVillageScopeFolder({
                    lat: effectiveLat,
                    lng: effectiveLng,
                    district,
                    village,
                    regency,
                    template: valSettings.folderTemplate,
                    existingFolders: knownVillageFolders,
                    snapRadiusMeters,
                    isSubVillageFallback: Boolean(analysis.isSubVillageFallback),
                });
                if (resnapped.folderName && resnapped.folderName !== scopeMatch.folderName) {
                    scopeMatch = resnapped;
                    if (resnapped.district) district = resnapped.district;
                    if (resnapped.village) village = resnapped.village;
                    if (resnapped.regency) regency = resnapped.regency;
                    if (resnapped.matchedBy === 'village-proximity') {
                        rawValidationSource = `${rawValidationSource}+village-snap(${resnapped.distanceMeters}m)`;
                    } else if (resnapped.matchedBy === 'village-name') {
                        rawValidationSource = `${rawValidationSource}+village-merge`;
                    }
                    const resolvedTrusted =
                        Boolean(scopeMatch.folderName && scopeMatch.folderName !== NEEDS_REVIEW_FOLDER) &&
                        (locationTier === 'caption' || locationTier === 'kopdes-sign');
                    missingWatermarkExempt = !hasTimestamp && resolvedTrusted;
                }
            }

            // 1. Reject photos missing a camera timestamp watermark -> move to rejected/
            //    (Exempt when resolved via Tier 1 Caption or Tier 4 Kopdes Front sign/reference; mark +no-watermark instead!)
            if (requireTimestamp && !hasTimestamp && !missingWatermarkExempt) {
                const rawDirBeforeMove = path.dirname(photo.filePath);
                const staleFolder = await removeStaleValidatedCopy(photo, REJECTED_FOLDER_KEY);
                if (staleFolder) touchedValidatedFolders.add(staleFolder);

                const moveRes = await movePhotoToRejectedFolder({
                    sourcePath: photo.filePath,
                    rejectedRootDir,
                    batchFolderName: photo.folderName,
                    preferredFilename: photo.filename,
                    sha256: photo.sha256,
                });

                await cleanupEmptyRawBatchDir(rawDirBeforeMove);

                await controller.storage.savePhotoValidationResult({
                    batchId: photo.batchId,
                    filename: photo.filename,
                    validationStatus: 'rejected',
                    validatedAt: new Date().toISOString(),
                    validatedFolder: REJECTED_FOLDER_KEY,
                    validatedFilePath: moveRes.rejectedFilePath,
                    newFilePath: moveRes.rejectedFilePath,
                    photoLat: meta.lat,
                    photoLng: meta.lng,
                    photoAccuracyM: meta.accuracyMeters,
                    photoCapturedAt: null,
                    district: '',
                    village: '',
                    regency: '',
                    province: '',
                    validationSource: `${sourceTag}-no-timestamp`,
                    validationError: 'Rejected: missing camera timestamp watermark.',
                    ocrText: meta.rawText ? meta.rawText.slice(0, 600) : null,
                });

                touchedValidatedFolders.add(REJECTED_FOLDER_KEY);
                controller.validationProgress.rejectedCount += 1;
                controller.emitLog(
                    'warn',
                    `Rejected ${photo.folderName}/${photo.filename} (no timestamp watermark) -> moved to ${path.basename(rejectedRootDir)}/${moveRes.relativeSubpath}`,
                    { batchId: photo.batchId, filename: photo.filename },
                    { module: 'ocr' }
                );
            } else {
                const isResolved = Boolean(
                    scopeMatch.folderName && scopeMatch.folderName !== NEEDS_REVIEW_FOLDER
                );
                const targetFolderName = isResolved ? scopeMatch.folderName : NEEDS_REVIEW_FOLDER;
                const status = isResolved ? 'validated' : 'needs_review';
                const finalValidationSource = missingWatermarkExempt
                    ? `${rawValidationSource}+no-watermark`
                    : rawValidationSource;
                const finalValidationError = missingWatermarkExempt
                    ? `No timestamp watermark (validated via ${locationTier})`
                    : status === 'needs_review'
                      ? 'Could not detect caption, watermark address, GPS coordinates, or Kopdes front sign.'
                      : null;

                // Record Kopdes Front reference for same-batch Tier 4b inheritance
                if (isResolved && (kopdesSignResolved || photo.sopCategory === '01_lokasi_kopdes')) {
                    batchKopdesRefMap.set(photo.batchId, {
                        folderName: targetFolderName,
                        district,
                        village,
                        regency,
                        province,
                        lat: effectiveLat,
                        lng: effectiveLng,
                        sourceFilename: photo.filename,
                    });
                }

                const staleFolder = await removeStaleValidatedCopy(photo, targetFolderName);
                if (staleFolder) touchedValidatedFolders.add(staleFolder);

                const copyRes = await copyPhotoToValidatedFolder({
                    sourcePath: photo.filePath,
                    validatedRootDir,
                    folderName: targetFolderName,
                    preferredFilename: photo.filename,
                    sha256: photo.sha256,
                    sopCategory: photo.sopCategory || null,
                    isDuplicate: Boolean(photo.isDuplicate),
                    existingValidatedFilePath: photo.validatedFilePath || null,
                });

                await controller.storage.savePhotoValidationResult({
                    batchId: photo.batchId,
                    filename: photo.filename,
                    validationStatus: status,
                    validatedAt: new Date().toISOString(),
                    validatedFolder: targetFolderName,
                    validatedFilePath: copyRes.validatedFilePath,
                    photoLat: effectiveLat,
                    photoLng: effectiveLng,
                    photoAccuracyM: meta.accuracyMeters,
                    photoCapturedAt: meta.captureTimestamp,
                    district,
                    village,
                    regency,
                    province,
                    validationSource: finalValidationSource,
                    validationError: finalValidationError,
                    ocrText: meta.rawText ? meta.rawText.slice(0, 600) : null,
                });

                touchedValidatedFolders.add(targetFolderName);
                if (status === 'validated') {
                    registerVillageFolder({
                        folderName: targetFolderName,
                        district,
                        village,
                        regency,
                        lat: effectiveLat,
                        lng: effectiveLng,
                    });
                    controller.validationProgress.validatedCount += 1;
                } else {
                    controller.validationProgress.needsReviewCount += 1;
                }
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
            controller.emitLog(
                'error',
                `Validation failed for ${photo.folderName}/${photo.filename}: ${err.message}`,
                { batchId: photo.batchId, filename: photo.filename },
                { module: 'ocr' }
            );
        }

        controller.validationProgress.completed += 1;
        controller.validationProgress.percent = Math.round(
            (controller.validationProgress.completed / Math.max(1, controller.validationProgress.total)) * 100
        );
        controller.broadcastState();
    };

    const runWork = async () => {
        try {
            // Group targets by batchId so each batch's #01 Kopdes Front photo runs first (seeding Tier-4b),
            // then OCR/geocode runs concurrently (2x pool) for remaining photos while folder snapping & DB saves commit deterministically in order!
            const byBatch = new Map();
            for (const photo of targets) {
                const key = photo.batchId || '__default__';
                if (!byBatch.has(key)) byBatch.set(key, []);
                byBatch.get(key).push(photo);
            }

            for (const batchPhotos of byBatch.values()) {
                if (controller._validationCancelRequested) {
                    controller.emitLog('warn', 'Photo validation stopped by user.', null, { module: 'ocr' });
                    break;
                }
                const frontPhotos = batchPhotos.filter((p) => p.sopCategory === '01_lokasi_kopdes');
                const restPhotos = batchPhotos.filter((p) => p.sopCategory !== '01_lokasi_kopdes');

                for (const fp of frontPhotos) {
                    if (controller._validationCancelRequested) break;
                    await commitOnePhoto(fp);
                }

                if (restPhotos.length > 0 && !controller._validationCancelRequested) {
                    const analyses = new Array(restPhotos.length);
                    const errors = new Array(restPhotos.length);
                    const concurrency = Math.min(2, restPhotos.length);
                    let cursor = 0;
                    await Promise.all(
                        Array.from({ length: concurrency }, async () => {
                            while (cursor < restPhotos.length && !controller._validationCancelRequested) {
                                const idx = cursor++;
                                try {
                                    analyses[idx] = await analyzeOnePhoto(restPhotos[idx]);
                                } catch (err) {
                                    errors[idx] = err;
                                }
                            }
                        })
                    );
                    for (let i = 0; i < restPhotos.length; i += 1) {
                        if (controller._validationCancelRequested) break;
                        await commitOnePhoto(restPhotos[i], analyses[i] || null, errors[i] || null);
                    }
                }
            }

            await rewriteValidatedFolders(
                controller.storage,
                validatedRootDir,
                touchedValidatedFolders,
                rejectedRootDir
            );
        } finally {
            controller.validationProgress.running = false;
            controller.validationProgress.currentLabel = `Finished: ${controller.validationProgress.validatedCount} validated, ${controller.validationProgress.rejectedCount} rejected, ${controller.validationProgress.needsReviewCount} needs review, ${controller.validationProgress.failedCount} error(s).`;
            controller.emitLog(
                controller.validationProgress.failedCount > 0 ||
                    controller.validationProgress.needsReviewCount > 0 ||
                    controller.validationProgress.rejectedCount > 0
                    ? 'warn'
                    : 'success',
                `Photo validation complete: ${controller.validationProgress.validatedCount} validated, ${controller.validationProgress.rejectedCount} rejected, ${controller.validationProgress.needsReviewCount} needs review, ${controller.validationProgress.failedCount} failed.`,
                null,
                { module: 'ocr' }
            );
            controller.broadcastState({ immediate: true });
        }

        return {
            ok: true,
            total: controller.validationProgress.total,
            completed: controller.validationProgress.completed,
            validatedCount: controller.validationProgress.validatedCount,
            needsReviewCount: controller.validationProgress.needsReviewCount,
            rejectedCount: controller.validationProgress.rejectedCount,
            failedCount: controller.validationProgress.failedCount,
            message: `Validated ${controller.validationProgress.validatedCount} photo(s) (${controller.validationProgress.rejectedCount} rejected, ${controller.validationProgress.needsReviewCount} needs review, ${controller.validationProgress.failedCount} error(s)).`,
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

    const targetFolderName = renderValidatedFolderName(
        valSettings.folderTemplate,
        {
            district: finalDistrict,
            village: finalVillage,
            regency: finalRegency,
        },
        { allowIncomplete: true }
    );

    const staleFolder = await removeStaleValidatedCopy(photo, targetFolderName);

    const copyRes = await copyPhotoToValidatedFolder({
        sourcePath: photo.filePath,
        validatedRootDir,
        folderName: targetFolderName,
        preferredFilename: photo.filename,
        sha256: photo.sha256,
        sopCategory: photo.sopCategory || null,
        isDuplicate: Boolean(photo.isDuplicate),
        existingValidatedFilePath: photo.validatedFilePath || null,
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
    await rewriteValidatedFolders(
        controller.storage,
        validatedRootDir,
        foldersToRewrite,
        controller.storage.resolveRejectedRootDir()
    );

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
    removeStaleValidatedCopy,
    rewriteValidatedFolders,
    cleanupEmptyRawBatchDir,
    validatePhotos,
    cancelValidation,
    manualValidatePhoto,
};
