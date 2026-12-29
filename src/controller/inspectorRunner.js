const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const {
    NEEDS_REVIEW_FOLDER,
    REJECTED_FOLDER_KEY,
    DEFAULT_VILLAGE_SNAP_RADIUS_METERS,
    hasTimestampWatermark,
    renderValidatedFolderName,
    resolveVillageScopeFolder,
    copyPhotoToValidatedFolder,
    movePhotoToRejectedFolder,
} = require('../services/photoValidator');
const {
    NON_SOP_CATEGORY_ID,
    getSopCategoryById,
    isValidSopCategoryId,
    evaluateDocAuditCompliance,
} = require('../services/sopCriteria');
const { guessMimeTypeFromFilename } = require('../utils/pathSafety');
const {
    parseOptionalCoordinate,
    removeStaleValidatedCopy,
    rewriteValidatedFolders,
    cleanupEmptyRawBatchDir,
} = require('./validationRunner');
const { analyzePhotoWatermarkAndLocation, findBatchKopdesReference } = require('./photoAnalysisPipeline');
const { syncSingleInspectorDecisionToKdmp } = require('../storage/kdmpQueries');

const DOC_CATEGORY_ID = '08_dokumen_bapb_surat_jalan';

/**
 * Merge a human Document 1 compliance checklist override with any existing audit object
 * and recompute compliance issues cleanly via canonical `evaluateDocAuditCompliance`.
 */
function normalizeDocAuditOverride(existingAudit, override) {
    if (!override || typeof override !== 'object') {
        return existingAudit && typeof existingAudit === 'object' ? existingAudit : null;
    }
    const base = existingAudit && typeof existingAudit === 'object' ? existingAudit : {};
    return evaluateDocAuditCompliance(
        {
            docType: override.docType ?? base.docType ?? 'BAPB_P2',
            hasSignatures:
                override.hasSignatures !== undefined ? Boolean(override.hasSignatures) : base.hasSignatures !== false,
            dateFilled: override.dateFilled !== undefined ? Boolean(override.dateFilled) : base.dateFilled !== false,
            stampCount: override.stampCount !== undefined ? override.stampCount : base.stampCount,
            stampOverlapsSignature:
                override.stampOverlapsSignature !== undefined
                    ? Boolean(override.stampOverlapsSignature)
                    : Boolean(base.stampOverlapsSignature),
            hasScribbles:
                override.hasScribbles !== undefined ? Boolean(override.hasScribbles) : Boolean(base.hasScribbles),
        },
        { preserveRawIssues: false, requireStampOnNonBapb: true }
    );
}

function getFreshInspectorPhoto(storage, batchId, filename) {
    const res = storage.getInspectorPhotos({ batchId, limit: 500 });
    return res.photos.find((p) => p.batchId === batchId && p.filename === filename) || null;
}

/**
 * Rescue a photo physically back from `rejected/` into its raw batch folder when an operator
 * approves or moves it back to needs_review.
 */
async function rescueRejectedPhotoIfNeeded(storage, batch, photo, currentFilePath) {
    if (photo.validationStatus !== 'rejected') {
        return { filePath: currentFilePath, rescued: false };
    }
    const loc = storage.resolveBatchDirectory(batch);
    if (!loc) {
        return { filePath: currentFilePath, rescued: false };
    }
    await fsp.mkdir(loc.batchDir, { recursive: true });
    const targetPath = path.join(loc.batchDir, photo.filename);
    if (path.resolve(currentFilePath) !== path.resolve(targetPath)) {
        try {
            await fsp.rename(currentFilePath, targetPath);
        } catch (err) {
            if (err && err.code === 'EXDEV') {
                await fsp.copyFile(currentFilePath, targetPath);
                await fsp.rm(currentFilePath, { force: true });
            } else {
                throw err;
            }
        }
    }
    return { filePath: targetPath, rescued: true };
}

/**
 * Re-run single-photo OCR + optional Gemini watermark fallback + Reverse Geocode +
 * Hybrid SOP Vision + Document 1 compliance audit, persisting fresh extracted fields in SQLite
 * without moving files on disk (so the operator can inspect before clicking Approve or Reject).
 */
async function reanalyzeSinglePhoto(controller, { batchId, filename, fetchImpl = globalThis.fetch }) {
    const matches = controller.storage.getPhotosForValidation({ specificPhoto: { batchId, filename } });
    const photo = matches[0];
    if (!photo) {
        throw new Error('Photo not found in database.');
    }
    if (!photo.filePath || !fs.existsSync(photo.filePath)) {
        throw new Error(`Photo file missing on disk: ${photo.filename}`);
    }

    const settings = controller.storage.getSettings();
    const imgBuffer = await fsp.readFile(photo.filePath);
    const mimeType = guessMimeTypeFromFilename(photo.filename);
    const knownVillageFolders = controller.storage
        .getValidatedFolderSummaries()
        .filter((f) => f.status === 'validated');

    // Look up an already-resolved #01 Kopdes Front photo in the same batch for Tier 4b fallback
    const batchKopdesRef = findBatchKopdesReference(controller.storage, batchId, {
        excludeFilename: filename,
    });

    const analysis = await analyzePhotoWatermarkAndLocation({
        imageBuffer: imgBuffer,
        filename: photo.filename,
        mimeType,
        existingPhoto: photo,
        batchKopdesRef,
        settings,
        ocrEngine: controller.ocrEngine,
        geocodeFn: controller.geocodeFn,
        storage: controller.storage,
        knownVillageFolders,
        fetchImpl,
        readOnlyGeocode: false,
        logFn: (lvl, msg) => controller.emitLog(lvl, msg, null, { module: 'ocr' }),
    });

    const { meta, effectiveLat, effectiveLng, district, village, regency, province, scopeMatch } = analysis;
    const validationSource = analysis.validationSource || `${analysis.sourceTag}-reanalyze`;

    let sopResult = null;
    if (controller.sopClassifier) {
        try {
            sopResult = await controller.sopClassifier.classify(imgBuffer, {
                mimeType,
                settings: {
                    ...settings,
                    sopFilter: {
                        ...(settings.sopFilter || {}),
                        enabled: true,
                    },
                },
                fetchImpl,
                precomputedOcrMeta: meta,
            });
        } catch (sopErr) {
            controller.emitLog('warn', `SOP re-analysis failed for ${photo.filename}: ${sopErr.message}`, null, {
                module: 'ocr',
            });
        }
    }

    const nextCapturedAt =
        meta.captureTimestamp ||
        (sopResult && sopResult.ocrMeta && sopResult.ocrMeta.captureTimestamp) ||
        photo.photoCapturedAt ||
        null;
    const nextOcrText =
        (meta.rawText && meta.rawText.trim()) ||
        (sopResult && sopResult.ocrMeta && sopResult.ocrMeta.rawText) ||
        photo.ocrText ||
        null;

    await controller.storage.updatePhotoInspection({
        batchId,
        filename,
        photoLat: effectiveLat,
        photoLng: effectiveLng,
        photoAccuracyM: meta.accuracyMeters ?? photo.photoAccuracyM,
        photoCapturedAt: nextCapturedAt,
        district,
        village,
        regency,
        province,
        ocrText: nextOcrText ? String(nextOcrText).slice(0, 1200) : null,
        validationSource,
        ...(sopResult
            ? {
                  sopCategory: sopResult.categoryId || undefined,
                  sopConfidence: sopResult.confidence,
                  sopSource: sopResult.source || 'reanalyze',
                  sopReason: sopResult.reason || null,
                  docAudit: sopResult.docAudit || (sopResult.categoryId === DOC_CATEGORY_ID ? photo.docAudit : null),
              }
            : {}),
    });

    const updatedPhoto = getFreshInspectorPhoto(controller.storage, batchId, filename);
    controller.emitLog(
        'info',
        `Re-analyzed ${photo.filename}: ${district || village ? `${district}/${village}` : 'no GPS/address'}${sopResult && sopResult.categoryId ? `, SOP=${sopResult.categoryId}` : ''}.`,
        null,
        { module: 'ocr' }
    );
    controller.broadcastState();

    return {
        ok: true,
        photo: updatedPhoto,
        suggestedFolder: scopeMatch.folderName,
        hasTimestampWatermark: hasTimestampWatermark({
            captureTimestamp: nextCapturedAt,
            rawText: nextOcrText || '',
        }),
        sopDecision: sopResult ? sopResult.decision : null,
        message: `Re-analyzed ${photo.filename}.`,
    };
}

/**
 * Apply an explicit human inspection decision ('approve' | 'reject' | 'needs_review')
 * with optional editable District/Village/Lat/Lng, SOP Category, Document 1 checklist override,
 * and reviewNote — updating disk files, manifests, SQLite audit trail, and local CLIP prototypes.
 */
async function applyPhotoInspectionDecision(
    controller,
    {
        batchId,
        filename,
        action,
        district = undefined,
        village = undefined,
        lat = undefined,
        lng = undefined,
        sopCategory = undefined,
        reviewNote = undefined,
        docAuditOverride = undefined,
        trainModel = true,
        skipKdmpSync = false,
        fetchImpl = globalThis.fetch,
    }
) {
    const cleanAction = String(action || '').trim().toLowerCase();
    if (!['approve', 'reject', 'needs_review'].includes(cleanAction)) {
        throw new Error(`Invalid inspection action: ${action}. Expected approve, reject, or needs_review.`);
    }

    const batch = controller.storage.getBatchById(batchId);
    if (!batch) {
        throw new Error('Batch not found.');
    }
    const matches = controller.storage.getPhotosForValidation({ specificPhoto: { batchId, filename } });
    const photo = matches[0];
    if (!photo) {
        throw new Error('Photo not found in database.');
    }
    if (!photo.filePath || !fs.existsSync(photo.filePath)) {
        throw new Error(`Photo file missing on disk: ${photo.filename}`);
    }

    const cleanSopCategory =
        sopCategory !== undefined && sopCategory !== null && String(sopCategory).trim() !== ''
            ? String(sopCategory).trim()
            : undefined;
    if (cleanSopCategory && !isValidSopCategoryId(cleanSopCategory)) {
        throw new Error(`Invalid SOP category: ${cleanSopCategory}`);
    }

    const settings = controller.storage.getSettings();
    const valSettings = settings.validation || {};
    const validatedRootDir = controller.storage.resolveValidatedRootDir();
    const rejectedRootDir = controller.storage.resolveRejectedRootDir();
    await fsp.mkdir(validatedRootDir, { recursive: true });

    const now = new Date().toISOString();
    const touchedFolders = new Set();
    const noteToSave = reviewNote !== undefined ? String(reviewNote || '').trim() : photo.reviewNote;
    const prevFolder = photo.validatedFolder || null;

    let finalFilePath = photo.filePath;
    let finalValidatedFolder = null;
    let finalSopCategory = cleanSopCategory !== undefined ? cleanSopCategory : photo.sopCategory;
    let finalDocAudit = photo.docAudit || null;

    if (cleanAction === 'approve') {
        if (finalSopCategory === NON_SOP_CATEGORY_ID) {
            finalSopCategory = undefined;
        }
        const rescue = await rescueRejectedPhotoIfNeeded(controller.storage, batch, photo, photo.filePath);
        finalFilePath = rescue.filePath;
        if (rescue.rescued) {
            touchedFolders.add(REJECTED_FOLDER_KEY);
        }

        let finalDistrict = district !== undefined ? String(district || '').trim() : String(photo.district || '').trim();
        let finalVillage = village !== undefined ? String(village || '').trim() : String(photo.village || '').trim();
        let finalRegency = photo.regency || '';
        let finalProvince = photo.province || '';
        const parsedLat = lat !== undefined ? parseOptionalCoordinate(lat, null) : photo.photoLat;
        const parsedLng = lng !== undefined ? parseOptionalCoordinate(lng, null) : photo.photoLng;
        let isSubVillageFallback = false;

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
                isSubVillageFallback = Boolean(geo.isSubVillageFallback);
            }
        }

        if (!finalDistrict && !finalVillage) {
            throw new Error('Provide District/Village or valid Lat/Lng coordinates to approve this photo.');
        }

        const knownVillageFolders = controller.storage
            .getValidatedFolderSummaries()
            .filter((f) => f.status === 'validated');
        const snapRadiusMeters =
            valSettings.villageSnapRadiusMeters !== undefined && valSettings.villageSnapRadiusMeters !== null
                ? Number(valSettings.villageSnapRadiusMeters)
                : DEFAULT_VILLAGE_SNAP_RADIUS_METERS;

        const scopeMatch = resolveVillageScopeFolder({
            lat: parsedLat,
            lng: parsedLng,
            district: finalDistrict,
            village: finalVillage,
            regency: finalRegency,
            template: valSettings.folderTemplate,
            existingFolders: knownVillageFolders,
            snapRadiusMeters,
            isSubVillageFallback,
        });

        const targetFolderName =
            scopeMatch.folderName && scopeMatch.folderName !== NEEDS_REVIEW_FOLDER
                ? scopeMatch.folderName
                : renderValidatedFolderName(
                      valSettings.folderTemplate,
                      {
                          district: finalDistrict,
                          village: finalVillage,
                          regency: finalRegency,
                      },
                      { allowIncomplete: true }
                  );
        if (scopeMatch.district) finalDistrict = scopeMatch.district;
        if (scopeMatch.village) finalVillage = scopeMatch.village;
        if (scopeMatch.regency) finalRegency = scopeMatch.regency;

        if (finalSopCategory === DOC_CATEGORY_ID) {
            finalDocAudit = normalizeDocAuditOverride(photo.docAudit, docAuditOverride);
        } else if (cleanSopCategory && cleanSopCategory !== DOC_CATEGORY_ID) {
            finalDocAudit = null;
        }

        const staleFolder = await removeStaleValidatedCopy(photo, targetFolderName);
        if (staleFolder) touchedFolders.add(staleFolder);

        const copyRes = await copyPhotoToValidatedFolder({
            sourcePath: finalFilePath,
            validatedRootDir,
            folderName: targetFolderName,
            preferredFilename: photo.filename,
            sha256: photo.sha256,
            sopCategory: finalSopCategory || null,
            isDuplicate: Boolean(photo.isDuplicate),
            existingValidatedFilePath: photo.validatedFilePath || null,
        });

        await controller.storage.savePhotoValidationResult({
            batchId,
            filename,
            validationStatus: 'validated',
            validatedAt: now,
            validatedFolder: targetFolderName,
            validatedFilePath: copyRes.validatedFilePath,
            newFilePath: rescue.rescued ? finalFilePath : null,
            photoLat: parsedLat,
            photoLng: parsedLng,
            photoAccuracyM: photo.photoAccuracyM,
            photoCapturedAt: photo.photoCapturedAt,
            district: finalDistrict,
            village: finalVillage,
            regency: finalRegency,
            province: finalProvince,
            validationSource: 'inspector-approve',
            validationError: null,
            reviewedAt: now,
            reviewNote: noteToSave,
            ...(cleanSopCategory !== undefined
                ? {
                      sopCategory: finalSopCategory || null,
                      sopConfidence: 1,
                      sopSource: 'manual',
                      sopReason: finalSopCategory
                          ? `Approved & labeled as ${finalSopCategory} in Inspector`
                          : 'Approved in Inspector',
                  }
                : {}),
            ...(docAuditOverride !== undefined || cleanSopCategory !== undefined ? { docAudit: finalDocAudit } : {}),
        });

        finalValidatedFolder = targetFolderName;
        touchedFolders.add(targetFolderName);
    } else if (cleanAction === 'reject') {
        const staleFolder = await removeStaleValidatedCopy(photo, REJECTED_FOLDER_KEY);
        if (staleFolder) touchedFolders.add(staleFolder);

        let rejectedFilePath = photo.filePath;
        if (photo.validationStatus !== 'rejected') {
            const rawDirBeforeMove = path.dirname(photo.filePath);
            const moveRes = await movePhotoToRejectedFolder({
                sourcePath: photo.filePath,
                rejectedRootDir,
                batchFolderName: batch.folderName,
                preferredFilename: photo.filename,
                sha256: photo.sha256,
            });
            rejectedFilePath = moveRes.rejectedFilePath;
            await cleanupEmptyRawBatchDir(rawDirBeforeMove);
        }

        finalFilePath = rejectedFilePath;
        finalValidatedFolder = REJECTED_FOLDER_KEY;
        finalSopCategory = cleanSopCategory || NON_SOP_CATEGORY_ID;

        await controller.storage.savePhotoValidationResult({
            batchId,
            filename,
            validationStatus: 'rejected',
            validatedAt: now,
            validatedFolder: REJECTED_FOLDER_KEY,
            validatedFilePath: rejectedFilePath,
            newFilePath: rejectedFilePath,
            photoLat: lat !== undefined ? parseOptionalCoordinate(lat, photo.photoLat) : photo.photoLat,
            photoLng: lng !== undefined ? parseOptionalCoordinate(lng, photo.photoLng) : photo.photoLng,
            photoAccuracyM: photo.photoAccuracyM,
            photoCapturedAt: photo.photoCapturedAt,
            district: district !== undefined ? String(district || '').trim() : photo.district || '',
            village: village !== undefined ? String(village || '').trim() : photo.village || '',
            regency: photo.regency || '',
            province: photo.province || '',
            validationSource: 'inspector-reject',
            validationError: noteToSave || 'Rejected in Photo Inspector.',
            reviewedAt: now,
            reviewNote: noteToSave,
            sopCategory: finalSopCategory,
            sopConfidence: 1,
            sopSource: 'manual',
            sopReason: noteToSave ? `Rejected in Inspector: ${noteToSave}` : 'Rejected in Inspector',
            docAudit: null,
        });

        touchedFolders.add(REJECTED_FOLDER_KEY);
    } else {
        // action === 'needs_review'
        const rescue = await rescueRejectedPhotoIfNeeded(controller.storage, batch, photo, photo.filePath);
        finalFilePath = rescue.filePath;
        if (rescue.rescued) {
            touchedFolders.add(REJECTED_FOLDER_KEY);
        }

        const staleFolder = await removeStaleValidatedCopy(photo, NEEDS_REVIEW_FOLDER);
        if (staleFolder) touchedFolders.add(staleFolder);

        const copyRes = await copyPhotoToValidatedFolder({
            sourcePath: finalFilePath,
            validatedRootDir,
            folderName: NEEDS_REVIEW_FOLDER,
            preferredFilename: photo.filename,
            sha256: photo.sha256,
        });

        if (finalSopCategory === DOC_CATEGORY_ID) {
            finalDocAudit = normalizeDocAuditOverride(photo.docAudit, docAuditOverride);
        }

        await controller.storage.savePhotoValidationResult({
            batchId,
            filename,
            validationStatus: 'needs_review',
            validatedAt: now,
            validatedFolder: NEEDS_REVIEW_FOLDER,
            validatedFilePath: copyRes.validatedFilePath,
            newFilePath: rescue.rescued ? finalFilePath : null,
            photoLat: lat !== undefined ? parseOptionalCoordinate(lat, photo.photoLat) : photo.photoLat,
            photoLng: lng !== undefined ? parseOptionalCoordinate(lng, photo.photoLng) : photo.photoLng,
            photoAccuracyM: photo.photoAccuracyM,
            photoCapturedAt: photo.photoCapturedAt,
            district: district !== undefined ? String(district || '').trim() : photo.district || '',
            village: village !== undefined ? String(village || '').trim() : photo.village || '',
            regency: photo.regency || '',
            province: photo.province || '',
            validationSource: 'inspector-needs-review',
            validationError: noteToSave || 'Marked as Needs Review in Inspector.',
            reviewedAt: now,
            reviewNote: noteToSave,
            ...(cleanSopCategory !== undefined
                ? {
                      sopCategory: finalSopCategory || null,
                      sopConfidence: 1,
                      sopSource: 'manual',
                      sopReason: `Labeled ${finalSopCategory} (Needs Review)`,
                  }
                : {}),
            ...(docAuditOverride !== undefined ? { docAudit: finalDocAudit } : {}),
        });

        finalValidatedFolder = NEEDS_REVIEW_FOLDER;
        touchedFolders.add(NEEDS_REVIEW_FOLDER);
    }

    if (prevFolder && prevFolder !== finalValidatedFolder) {
        touchedFolders.add(prevFolder);
    }

    await rewriteValidatedFolders(controller.storage, validatedRootDir, touchedFolders, rejectedRootDir);

    // Retrain local CLIP prototype if SOP category was explicitly set or rejected
    let trained = false;
    const categoryToTrain =
        cleanAction === 'reject'
            ? finalSopCategory || NON_SOP_CATEGORY_ID
            : cleanSopCategory && isValidSopCategoryId(cleanSopCategory)
              ? cleanSopCategory
              : null;
    if (trainModel && categoryToTrain && controller.sopClassifier && fs.existsSync(finalFilePath)) {
        try {
            const imgBuf = await fsp.readFile(finalFilePath);
            await controller.sopClassifier.addTrainingSampleFromBuffer({
                imageBuffer: imgBuf,
                categoryId: categoryToTrain,
                source: 'manual',
                sampleRef: `${batch.folderName}/${filename}`,
            });
            trained = true;
        } catch (trainErr) {
            controller.emitLog(
                'warn',
                `Saved inspection decision for ${filename}, but local model training skipped: ${trainErr.message}`,
                null,
                { module: 'ocr' }
            );
        }
    }

    const updatedPhoto = getFreshInspectorPhoto(controller.storage, batchId, filename);

    // Keep the KDMP List datatable immediately in sync on every Inspector Approve/Reject/Flag decision
    if (!skipKdmpSync) {
        try {
            const kdmpRes = syncSingleInspectorDecisionToKdmp(controller.storage.db, {
                batch,
                photo: updatedPhoto || photo,
                action: cleanAction,
                validatedFolder: finalValidatedFolder || '',
                validatedFilePath: updatedPhoto?.validatedFilePath || finalFilePath,
                district: updatedPhoto?.district || (district !== undefined ? String(district || '').trim() : photo.district || ''),
                village: updatedPhoto?.village || (village !== undefined ? String(village || '').trim() : photo.village || ''),
                reviewNote: noteToSave,
                now,
            });
            if (kdmpRes && typeof controller.notifyKdmpUpdated === 'function') {
                controller.notifyKdmpUpdated({ source: 'inspector', nikKdmp: kdmpRes.nikKdmp });
            }
        } catch (syncErr) {
            controller.emitLog('warn', `KDMP table auto-sync skipped for ${filename}: ${syncErr.message}`, null, {
                module: 'storage',
            });
        }
    }

    const catSpec = finalSopCategory ? getSopCategoryById(finalSopCategory) : null;
    const actionLabel =
        cleanAction === 'approve'
            ? `Approved ${filename} -> validated/${finalValidatedFolder}`
            : cleanAction === 'reject'
              ? `Rejected ${filename} -> ${path.basename(rejectedRootDir)}/`
              : `Flagged ${filename} as Needs Review`;

    controller.emitLog(
        cleanAction === 'reject' ? 'warn' : 'success',
        `${actionLabel}${catSpec ? ` [${catSpec.shortLabel}]` : ''}${trained ? ' (local AI updated)' : ''}.`,
        null,
        { module: 'ocr' }
    );
    controller.broadcastState();

    return {
        ok: true,
        action: cleanAction,
        validatedFolder: finalValidatedFolder,
        trained,
        photo: updatedPhoto,
        message: `${actionLabel}.`,
    };
}

/**
 * Re-run ONLY the SOP Vision + OCR classifier on a single photo without moving files
 * or changing its validated location. Ideal for batch re-classification after model updates.
 */
async function reclassifySinglePhotoSop(controller, { batchId, filename, fetchImpl = globalThis.fetch }) {
    const batch = controller.storage.getBatchById(batchId);
    if (!batch) throw new Error(`Batch not found: ${batchId}`);
    const photo = (batch.photos || []).find((p) => p.filename === filename);
    if (!photo) throw new Error(`Photo not found: ${filename}`);
    if (!photo.filePath || !fs.existsSync(photo.filePath)) {
        throw new Error(`Photo file missing on disk: ${photo.filename}`);
    }
    if (!controller.sopClassifier) {
        throw new Error('SOP classifier is not initialized.');
    }

    const settings = controller.storage.getSettings();
    const imgBuffer = await fsp.readFile(photo.filePath);
    const mimeType = guessMimeTypeFromFilename(photo.filename);

    // Reuse persisted OCR metadata from SQLite when available so bulk Re-Classify skips redundant bottom-band OCR
    const precomputedOcrMeta =
        photo.ocrText || photo.photoCapturedAt || photo.photoLat !== undefined
            ? {
                  rawText: photo.ocrText || '',
                  captureTimestamp: photo.photoCapturedAt || null,
                  lat: photo.photoLat ?? null,
                  lng: photo.photoLng ?? null,
                  accuracyMeters: photo.photoAccuracyM ?? null,
                  fullImageScanned: false,
              }
            : null;

    const sopResult = await controller.sopClassifier.classify(imgBuffer, {
        mimeType,
        precomputedOcrMeta,
        settings: {
            ...settings,
            sopFilter: {
                ...(settings.sopFilter || {}),
                enabled: true,
            },
        },
        fetchImpl,
    });

    if (!sopResult) {
        throw new Error(`SOP classification returned no result for ${filename}`);
    }

    const nextOcrText =
        (sopResult.ocrMeta && sopResult.ocrMeta.rawText && sopResult.ocrMeta.rawText.trim()) ||
        photo.ocrText ||
        null;

    await controller.storage.updatePhotoInspection({
        batchId,
        filename,
        ocrText: nextOcrText ? String(nextOcrText).slice(0, 1200) : null,
        sopCategory: sopResult.categoryId || null,
        sopConfidence: sopResult.confidence,
        sopSource: sopResult.source || 'reclassify',
        sopReason: sopResult.reason || null,
        docAudit: sopResult.docAudit || (sopResult.categoryId === DOC_CATEGORY_ID ? photo.docAudit : null),
    });

    return {
        ok: true,
        sopCategory: sopResult.categoryId || null,
        sopConfidence: sopResult.confidence,
        sopSource: sopResult.source || 'reclassify',
    };
}

/**
 * Bounded parallel runner for independent async photo tasks (OCR / CLIP batching).
 */
async function runWithConcurrency(items, concurrency, workerFn) {
    const list = Array.isArray(items) ? items : [];
    const limit = Math.max(1, Math.min(Number(concurrency) || 1, list.length || 1));
    let cursor = 0;
    const workers = Array.from({ length: limit }, async () => {
        while (cursor < list.length) {
            const idx = cursor++;
            await workerFn(list[idx], idx);
        }
    });
    await Promise.all(workers);
}

/**
 * Execute a bulk inspection action ('approve' | 'reject' | 'needs_review' | 'revalidate' | 'reclassify')
 * across selected photos (or all pending photos when action === 'reclassify' && reclassifyPending).
 * Uses bounded parallel worker concurrency (3x) for read-heavy 'reclassify' / 'revalidate' actions.
 */
async function bulkInspectPhotos(
    controller,
    {
        items = [],
        action,
        reclassifyPending = false,
        reviewNote = undefined,
        sopCategory = undefined,
        district = undefined,
        village = undefined,
        trainModel = true,
        fetchImpl = globalThis.fetch,
    }
) {
    const cleanAction = String(action || '').trim().toLowerCase();
    if (!['approve', 'reject', 'needs_review', 'revalidate', 'reclassify'].includes(cleanAction)) {
        throw new Error(`Invalid bulk action: ${action}`);
    }

    let targetItems = Array.isArray(items) ? items : [];
    if (cleanAction === 'reclassify' && reclassifyPending && targetItems.length === 0) {
        const pendingQuery = controller.storage.getInspectorPhotos({ status: 'pending', limit: 5000, offset: 0 });
        targetItems = (pendingQuery.photos || []).map((p) => ({
            batchId: p.batchId,
            filename: p.filename,
        }));
    }

    if (targetItems.length === 0) {
        if (cleanAction === 'reclassify' && reclassifyPending) {
            return {
                ok: true,
                action: cleanAction,
                processed: 0,
                succeeded: 0,
                failed: 0,
                errors: [],
                message: 'No pending photos to re-classify.',
            };
        }
        throw new Error('Select at least one photo for bulk action.');
    }

    let succeeded = 0;
    let failed = 0;
    const errors = [];

    const executeOne = async (item) => {
        const batchId = String(item?.batchId || '').trim();
        const filename = String(item?.filename || '').trim();
        if (!batchId || !filename) {
            failed += 1;
            errors.push({ batchId, filename, error: 'Missing batchId or filename.' });
            return;
        }
        try {
            if (cleanAction === 'reclassify') {
                await reclassifySinglePhotoSop(controller, { batchId, filename, fetchImpl });
            } else if (cleanAction === 'revalidate') {
                await reanalyzeSinglePhoto(controller, { batchId, filename, fetchImpl });
            } else {
                await applyPhotoInspectionDecision(controller, {
                    batchId,
                    filename,
                    action: cleanAction,
                    district,
                    village,
                    sopCategory,
                    reviewNote,
                    trainModel,
                    fetchImpl,
                });
            }
            succeeded += 1;
        } catch (err) {
            failed += 1;
            errors.push({ batchId, filename, error: err.message });
        }
    };

    // Parallelize OCR/CLIP-heavy 'reclassify' & 'revalidate' (3 concurrent workers); keep file-moving mutations serialized
    const concurrency = cleanAction === 'reclassify' ? 3 : cleanAction === 'revalidate' ? 2 : 1;
    await runWithConcurrency(targetItems, concurrency, executeOne);

    if (cleanAction === 'reclassify') {
        controller.emitLog(
            'info',
            `Re-classified SOP for ${succeeded}/${targetItems.length} photo(s)${failed > 0 ? ` (${failed} failed)` : ''}.`,
            null,
            { module: 'ocr' }
        );
        controller.broadcastState({ immediate: true });
    }

    return {
        ok: true,
        action: cleanAction,
        processed: targetItems.length,
        succeeded,
        failed,
        errors,
        message: `Bulk ${cleanAction}: ${succeeded}/${targetItems.length} succeeded${failed > 0 ? `, ${failed} failed` : ''}.`,
    };
}

/**
 * Pure in-memory dry-run photo tester for the Drag-and-Drop "Test Local Photo" modal.
 * Runs OCR + optional Gemini watermark fallback + Reverse Geocode + Village Folder Preview +
 * Hybrid SOP Vision + Document 1 Audit WITHOUT writing anything to SQLite or disk.
 */
async function testLocalPhotoBuffer(
    controller,
    { buffer, mimeType = 'image/jpeg', filename = 'local-photo.jpg', fetchImpl = globalThis.fetch }
) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new Error('Image buffer is empty.');
    }

    const settings = controller.storage.getSettings();
    const valSettings = settings.validation || {};
    const requireTimestamp = valSettings.requireTimestampWatermark !== false;
    const resolvedMime = guessMimeTypeFromFilename(filename, mimeType);
    const knownVillageFolders = controller.storage
        .getValidatedFolderSummaries()
        .filter((f) => f.status === 'validated');

    const analysis = await analyzePhotoWatermarkAndLocation({
        imageBuffer: buffer,
        filename,
        mimeType: resolvedMime,
        settings,
        ocrEngine: controller.ocrEngine,
        geocodeFn: controller.geocodeFn,
        storage: controller.storage,
        knownVillageFolders,
        fetchImpl,
        readOnlyGeocode: true,
        logFn: (lvl, msg) => controller.emitLog(lvl, msg, null, { module: 'ocr' }),
    });

    const {
        meta,
        sourceTag: ocrSource,
        district,
        village,
        regency,
        province,
        geocodeProvider,
        scopeMatch,
    } = analysis;

    let sopResult = null;
    if (controller.sopClassifier) {
        try {
            sopResult = await controller.sopClassifier.classify(buffer, {
                mimeType: resolvedMime,
                settings: {
                    ...settings,
                    sopFilter: {
                        ...(settings.sopFilter || {}),
                        enabled: true,
                        autoDistillFromGemini: false,
                    },
                },
                fetchImpl,
                precomputedOcrMeta: meta,
            });
        } catch (err) {
            sopResult = {
                decision: 'needs_review',
                categoryId: null,
                confidence: 0,
                source: 'error',
                reason: `SOP classifier error: ${err.message}`,
                docAudit: null,
                hasTimestamp: hasTimestampWatermark(meta),
            };
        }
    }

    const detectedTimestamp = Boolean(
        hasTimestampWatermark(meta) || (sopResult && sopResult.hasTimestamp)
    );
    const captureTimestamp =
        meta.captureTimestamp ||
        (sopResult && sopResult.ocrMeta && sopResult.ocrMeta.captureTimestamp) ||
        null;

    let overallVerdict = 'validated';
    let verdictReason = 'Meets timestamp, location, and SOP criteria.';
    if (requireTimestamp && !detectedTimestamp) {
        overallVerdict = 'rejected';
        verdictReason = 'Would be rejected: missing camera timestamp watermark.';
    } else if (sopResult && sopResult.decision === 'reject') {
        overallVerdict = 'rejected';
        verdictReason = sopResult.reason || 'Would be rejected by SOP criteria.';
    } else if (!scopeMatch.folderName || scopeMatch.folderName === NEEDS_REVIEW_FOLDER) {
        overallVerdict = 'needs_review';
        verdictReason = 'Timestamp detected, but GPS/District/Village could not be resolved automatically.';
    } else if (sopResult && sopResult.decision === 'needs_review') {
        overallVerdict = 'needs_review';
        verdictReason = sopResult.reason || 'Borderline SOP confidence — kept for human review.';
    }

    const catSpec = sopResult && sopResult.categoryId ? getSopCategoryById(sopResult.categoryId) : null;

    return {
        ok: true,
        dryRun: true,
        filename,
        sizeBytes: buffer.length,
        overallVerdict,
        verdictReason,
        hasTimestampWatermark: detectedTimestamp,
        captureTimestamp,
        ocrSource,
        ocrText: meta.rawText || (sopResult && sopResult.ocrMeta && sopResult.ocrMeta.rawText) || '',
        location: {
            lat: meta.lat,
            lng: meta.lng,
            accuracyMeters: meta.accuracyMeters,
            district,
            village,
            regency,
            province,
            geocodeProvider,
            predictedFolder: scopeMatch.folderName || NEEDS_REVIEW_FOLDER,
            matchedBy: scopeMatch.matchedBy || 'none',
            distanceMeters: scopeMatch.distanceMeters ?? null,
        },
        sop: sopResult
            ? {
                  decision: sopResult.decision,
                  categoryId: sopResult.categoryId,
                  categoryLabel: catSpec ? catSpec.label : sopResult.categoryId === NON_SOP_CATEGORY_ID ? 'Non-SOP' : null,
                  shortLabel: catSpec ? catSpec.shortLabel : sopResult.categoryId === NON_SOP_CATEGORY_ID ? 'Non-SOP' : null,
                  confidence: sopResult.confidence,
                  source: sopResult.source,
                  reason: sopResult.reason,
                  docAudit: sopResult.docAudit || null,
              }
            : null,
    };
}

module.exports = {
    normalizeDocAuditOverride,
    rescueRejectedPhotoIfNeeded,
    reanalyzeSinglePhoto,
    applyPhotoInspectionDecision,
    bulkInspectPhotos,
    testLocalPhotoBuffer,
};
