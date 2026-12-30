const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const {
    NEEDS_REVIEW_FOLDER,
    renderValidatedFolderName,
    copyPhotoToValidatedFolder,
} = require('../services/photoValidator');
const { recalcSiteCountsInDb } = require('../storage/kdmp/mutations');
const { applyAutoStatusToSite, parseWhatsAppSourceKey } = require('../storage/kdmp/status');
const { getKdmpDetail } = require('../storage/kdmp/queries');
const { getDefaultPaths } = require('../utils/appPaths');

function isPathInsideDir(filePath, parentDir) {
    if (!filePath || !parentDir) return false;
    const rel = path.relative(path.resolve(parentDir), path.resolve(filePath));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function moveFileSafely(srcPath, destDir, preferredName) {
    await fsp.mkdir(destDir, { recursive: true });
    const base = path.basename(preferredName || srcPath);
    const ext = path.extname(base) || path.extname(srcPath) || '.jpg';
    const stem = path.basename(base, ext);
    let destPath = path.join(destDir, base);
    if (
        fs.existsSync(destPath) &&
        path.resolve(destPath).toLowerCase() !== path.resolve(srcPath).toLowerCase()
    ) {
        let idx = 1;
        while (fs.existsSync(destPath) && idx <= 999) {
            destPath = path.join(destDir, `${stem}_${idx}${ext}`);
            idx += 1;
        }
    }
    if (path.resolve(destPath).toLowerCase() === path.resolve(srcPath).toLowerCase()) {
        return destPath;
    }
    try {
        await fsp.rename(srcPath, destPath);
    } catch {
        await fsp.copyFile(srcPath, destPath);
        await fsp.rm(srcPath, { force: true }).catch(() => {});
    }
    return destPath;
}

async function removeDirIfEmpty(dirPath, stopAtRoot) {
    if (!dirPath || !isPathInsideDir(dirPath, stopAtRoot)) return;
    try {
        const entries = await fsp.readdir(dirPath);
        if (entries.length === 0) {
            await fsp.rmdir(dirPath);
        }
    } catch {
        // Ignore non-empty or already-removed folder
    }
}

function getCombinedCollageFilename(nikKdmp) {
    const safeFile = String(nikKdmp || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');
    return `_combined_${safeFile}.jpg`;
}

async function removeCombinedCollageFromValidatedFolder(validatedRootDir, site, folderTemplate) {
    const folderName = resolveTargetValidatedFolder(site, folderTemplate);
    if (!folderName) return null;
    const targetDir = path.join(validatedRootDir, folderName);
    const combinedPath = path.join(targetDir, getCombinedCollageFilename(site.nikKdmp));
    if (fs.existsSync(combinedPath)) {
        await fsp.rm(combinedPath, { force: true }).catch(() => {});
        await removeDirIfEmpty(targetDir, validatedRootDir);
        return combinedPath;
    }
    return null;
}

function resolveTargetValidatedFolder(site, folderTemplate) {
    if (site.desa || site.kecamatan || site.kabupaten) {
        const rendered = renderValidatedFolderName(
            folderTemplate,
            {
                district: site.kecamatan || '',
                village: site.desa || '',
                regency: site.kabupaten || '',
            },
            { allowIncomplete: true }
        );
        if (rendered && rendered !== NEEDS_REVIEW_FOLDER) {
            return rendered;
        }
    }
    return String(site.nikKdmp || 'UNKNOWN').replace(/[^A-Za-z0-9_-]/g, '_').toUpperCase();
}

/**
 * Sync linked KDMP photos (WhatsApp + Google Drive) with the `validated/` folder
 * when saving explicitly from the KDMP Verify modal:
 * - Done             -> copy all linked WA & Drive photos into `validated/<FOLDER>/`
 *                       and mark matching WA `photos` rows as `validated`.
 * - Pending/Waiting  -> move any previously validated files for that site into
 *                       `validated/_needs_review/` (removing empty old folder) and mark
 *                       matching WA `photos` rows as `needs_review`.
 */
async function syncKdmpPhotosWithValidatedFolder(
    controller,
    { site, photos, nextStatus, reason = '', resolveDriveBuffer }
) {
    const settings = controller.storage.getSettings();
    const db = controller.storage.db;
    const driveRoot = settings.driveSyncFolder || getDefaultPaths().outputDir;
    const validatedRootDir = settings.validation?.validatedFolder || path.join(driveRoot, 'validated');
    const folderTemplate = settings.validation?.folderTemplate || 'KDKMP_{DISTRICT}_{VILLAGE}';
    const folderName = resolveTargetValidatedFolder(site, folderTemplate);
    const reviewDir = path.join(validatedRootDir, NEEDS_REVIEW_FOLDER);
    const now = new Date().toISOString();

    let copiedCount = 0;
    let movedToReviewCount = 0;
    let skippedMissing = 0;
    const potentiallyEmptyDirs = new Set();

    const findPhotoStmt = db
        ? db.prepare('SELECT * FROM photos WHERE batch_id = ? AND filename = ?')
        : null;
    const updateKdmpLocalPathStmt = db
        ? db.prepare('UPDATE kdmp_photos SET local_path = ? WHERE id = ?')
        : null;

    if (nextStatus === 'Done') {
        const targetDir = path.join(validatedRootDir, folderName);
        await fsp.mkdir(targetDir, { recursive: true });

        for (const p of photos) {
            // Respect explicit per-photo rejected decisions — never resurrect rejected photos into validated/
            if (p.validationStatus === 'rejected' || p.reviewStatus === 'rejected') {
                continue;
            }
            if (p.source === 'drive' && p.driveFileId) {
                if (typeof resolveDriveBuffer !== 'function') {
                    skippedMissing += 1;
                    continue;
                }
                const safeBase = path.basename(String(p.filename || `${p.driveFileId}.jpg`)).replace(
                    /[<>:"/\\|?*]/g,
                    '_'
                );
                const destPath = path.join(targetDir, safeBase);
                if (!fs.existsSync(destPath)) {
                    try {
                        const fetched = await resolveDriveBuffer(controller, p);
                        await fsp.writeFile(destPath, fetched.buffer);
                    } catch {
                        skippedMissing += 1;
                        continue;
                    }
                }
                if (
                    p.localPath &&
                    isPathInsideDir(p.localPath, reviewDir) &&
                    fs.existsSync(p.localPath) &&
                    path.resolve(p.localPath).toLowerCase() !== path.resolve(destPath).toLowerCase()
                ) {
                    await fsp.rm(p.localPath, { force: true }).catch(() => {});
                }
                if (updateKdmpLocalPathStmt && p.id) {
                    updateKdmpLocalPathStmt.run(destPath, p.id);
                }
                copiedCount += 1;
                continue;
            }

            // WhatsApp local photo
            const parsed = parseWhatsAppSourceKey(p.sourceKey);
            const waRow = parsed && findPhotoStmt ? findPhotoStmt.get(parsed.batchId, parsed.filename) : null;
            const sourceCandidates = [waRow?.file_path, p.localPath, waRow?.validated_file_path].filter(Boolean);
            const sourcePath = sourceCandidates.find((cand) => fs.existsSync(cand));
            if (!sourcePath) {
                skippedMissing += 1;
                continue;
            }

            const prevValidatedPath = waRow?.validated_file_path || '';
            const copyRes = await copyPhotoToValidatedFolder({
                sourcePath,
                validatedRootDir,
                folderName,
                preferredFilename: waRow?.filename || p.filename,
                sha256: waRow?.sha256 || '',
                sopCategory: waRow?.sop_category || null,
                isDuplicate: Boolean(waRow?.is_duplicate),
                existingValidatedFilePath: prevValidatedPath || null,
            });

            // Remove stale copy if photo previously lived in a different validated subfolder (e.g. _needs_review)
            if (
                prevValidatedPath &&
                isPathInsideDir(prevValidatedPath, validatedRootDir) &&
                path.resolve(prevValidatedPath).toLowerCase() !== path.resolve(copyRes.validatedFilePath).toLowerCase() &&
                path.resolve(prevValidatedPath).toLowerCase() !== path.resolve(sourcePath).toLowerCase() &&
                fs.existsSync(prevValidatedPath)
            ) {
                const oldDir = path.dirname(prevValidatedPath);
                await fsp.rm(prevValidatedPath, { force: true }).catch(() => {});
                potentiallyEmptyDirs.add(oldDir);
            }

            if (parsed) {
                await controller.storage.savePhotoValidationResult({
                    batchId: parsed.batchId,
                    filename: parsed.filename,
                    validationStatus: 'validated',
                    validatedAt: now,
                    validatedFolder: folderName,
                    validatedFilePath: copyRes.validatedFilePath,
                    district: site.kecamatan || waRow?.district || '',
                    village: site.desa || waRow?.village || '',
                    regency: site.kabupaten || waRow?.regency || '',
                    province: site.provinsi || waRow?.province || '',
                    validationSource: 'kdmp_verify',
                    validationError: null,
                    reviewedAt: now,
                    reviewNote: reason || undefined,
                });
            }
            if (updateKdmpLocalPathStmt && p.id) {
                updateKdmpLocalPathStmt.run(copyRes.validatedFilePath, p.id);
            }
            copiedCount += 1;
        }
    } else {
        // Pending or Waiting -> move previously validated files into validated/_needs_review/
        for (const p of photos) {
            // Preserve explicit per-photo rejected decisions
            if (p.validationStatus === 'rejected' || p.reviewStatus === 'rejected') {
                continue;
            }
            if (p.source === 'drive') {
                if (
                    p.localPath &&
                    isPathInsideDir(p.localPath, validatedRootDir) &&
                    !isPathInsideDir(p.localPath, reviewDir) &&
                    fs.existsSync(p.localPath)
                ) {
                    const oldDir = path.dirname(p.localPath);
                    const movedPath = await moveFileSafely(p.localPath, reviewDir, p.filename);
                    potentiallyEmptyDirs.add(oldDir);
                    if (updateKdmpLocalPathStmt && p.id) {
                        updateKdmpLocalPathStmt.run(movedPath, p.id);
                    }
                    movedToReviewCount += 1;
                }
                continue;
            }

            const parsed = parseWhatsAppSourceKey(p.sourceKey);
            const waRow = parsed && findPhotoStmt ? findPhotoStmt.get(parsed.batchId, parsed.filename) : null;
            const prevValidatedPath = waRow?.validated_file_path || '';
            const primaryPath = waRow?.file_path || '';
            let nextValidatedPath = prevValidatedPath;
            let nextValidatedFolder = waRow?.validated_folder || '';

            const hasMovableValidatedCopy =
                prevValidatedPath &&
                isPathInsideDir(prevValidatedPath, validatedRootDir) &&
                !isPathInsideDir(prevValidatedPath, reviewDir) &&
                path.resolve(prevValidatedPath).toLowerCase() !== path.resolve(primaryPath || '').toLowerCase() &&
                fs.existsSync(prevValidatedPath);

            if (hasMovableValidatedCopy) {
                const oldDir = path.dirname(prevValidatedPath);
                nextValidatedPath = await moveFileSafely(prevValidatedPath, reviewDir, waRow?.filename || p.filename);
                nextValidatedFolder = NEEDS_REVIEW_FOLDER;
                potentiallyEmptyDirs.add(oldDir);
                movedToReviewCount += 1;
            }

            if (parsed && (hasMovableValidatedCopy || waRow?.validation_status === 'validated')) {
                await controller.storage.savePhotoValidationResult({
                    batchId: parsed.batchId,
                    filename: parsed.filename,
                    validationStatus: 'needs_review',
                    validatedAt: now,
                    validatedFolder: nextValidatedFolder || NEEDS_REVIEW_FOLDER,
                    validatedFilePath: nextValidatedPath || primaryPath,
                    district: site.kecamatan || waRow?.district || '',
                    village: site.desa || waRow?.village || '',
                    regency: site.kabupaten || waRow?.regency || '',
                    province: site.provinsi || waRow?.province || '',
                    validationSource: 'kdmp_verify',
                    validationError: reason || `Marked ${nextStatus} in KDMP Verify`,
                    reviewedAt: now,
                    reviewNote: reason || undefined,
                });
                if (updateKdmpLocalPathStmt && p.id && nextValidatedPath) {
                    updateKdmpLocalPathStmt.run(nextValidatedPath, p.id);
                }
            }
        }
    }

    if (nextStatus !== 'Done') {
        const targetDir = path.join(validatedRootDir, folderName);
        const removedPath = await removeCombinedCollageFromValidatedFolder(
            validatedRootDir,
            site,
            folderTemplate
        );
        if (removedPath) {
            potentiallyEmptyDirs.add(targetDir);
        }
    }

    for (const oldDir of potentiallyEmptyDirs) {
        if (path.resolve(oldDir).toLowerCase() !== path.resolve(reviewDir).toLowerCase()) {
            await removeDirIfEmpty(oldDir, validatedRootDir);
        }
    }

    return {
        folderName,
        validatedRootDir,
        copiedCount,
        movedToReviewCount,
        skippedMissing,
    };
}

/**
 * Apply individual or batch Approve / Reject decisions to photos inside the KDMP Detail Modal:
 * - WhatsApp photos reuse `controller.applyPhotoInspectionDecision` with `skipKdmpSync: true` so
 *   rejected photos STAY visible (grayed out with a `Rejected` badge) in the modal for undo!
 * - Google Drive photos copy into `validated/<FOLDER>/` on approve, or move to `_needs_review/` on reject.
 * - Recalculates the KDMP site's auto-status (Waiting / Pending / Done 34-SOP) once at the end.
 */
async function applyKdmpPhotosDecision(
    controller,
    { nikKdmp, photoIds = [], action = 'approve', reviewNote = '', resolveDriveBuffer }
) {
    const cleanAction = String(action || '').trim().toLowerCase();
    if (cleanAction !== 'approve' && cleanAction !== 'reject') {
        throw new Error('action must be "approve" or "reject".');
    }
    const db = controller.storage.db;
    const detail = getKdmpDetail(db, nikKdmp);
    if (!detail) throw new Error(`KDMP "${nikKdmp}" not found.`);

    const targetIds = new Set(
        (Array.isArray(photoIds) ? photoIds : []).map((id) => Number(id)).filter((n) => Number.isFinite(n) && n > 0)
    );
    const targets = detail.photos.filter((p) => targetIds.has(Number(p.id)));
    if (targets.length === 0) {
        throw new Error('Select at least one photo.');
    }

    const settings = controller.storage.getSettings();
    const driveRoot = settings.driveSyncFolder || getDefaultPaths().outputDir;
    const validatedRootDir = settings.validation?.validatedFolder || path.join(driveRoot, 'validated');
    const folderTemplate = settings.validation?.folderTemplate || 'KDKMP_{DISTRICT}_{VILLAGE}';
    const folderName = resolveTargetValidatedFolder(detail.site, folderTemplate);
    const reviewDir = path.join(validatedRootDir, NEEDS_REVIEW_FOLDER);
    const targetDir = path.join(validatedRootDir, folderName);
    const nextReviewStatus = cleanAction === 'approve' ? 'validated' : 'rejected';
    const noteText = String(reviewNote || '').trim();

    const updateKdmpPhotoStmt = db.prepare(
        'UPDATE kdmp_photos SET review_status = ?, local_path = COALESCE(NULLIF(?, \'\'), local_path) WHERE id = ?'
    );
    const potentiallyEmptyDirs = new Set();

    let updatedCount = 0;
    let failedCount = 0;
    const errors = [];

    for (const p of targets) {
        try {
            if (p.source === 'whatsapp') {
                const parsed = parseWhatsAppSourceKey(p.sourceKey);
                if (parsed && typeof controller.applyPhotoInspectionDecision === 'function') {
                    const dec = await controller.applyPhotoInspectionDecision({
                        batchId: parsed.batchId,
                        filename: parsed.filename,
                        action: cleanAction,
                        district: detail.site.kecamatan || undefined,
                        village: detail.site.desa || undefined,
                        reviewNote: noteText || undefined,
                        trainModel: false,
                        skipKdmpSync: true,
                    });
                    const newPath = dec?.photo?.validatedFilePath || dec?.photo?.filePath || '';
                    updateKdmpPhotoStmt.run(nextReviewStatus, newPath, p.id);
                    updatedCount += 1;
                    continue;
                }
            }

            // Google Drive photo (or WA photo missing batch linkage)
            if (cleanAction === 'approve') {
                await fsp.mkdir(targetDir, { recursive: true });
                const safeBase = path.basename(String(p.filename || `${p.driveFileId || p.id}.jpg`)).replace(
                    /[<>:"/\\|?*]/g,
                    '_'
                );
                const destPath = path.join(targetDir, safeBase);
                if (!fs.existsSync(destPath) && p.driveFileId && typeof resolveDriveBuffer === 'function') {
                    const fetched = await resolveDriveBuffer(controller, p);
                    await fsp.writeFile(destPath, fetched.buffer);
                }
                if (
                    p.localPath &&
                    isPathInsideDir(p.localPath, reviewDir) &&
                    fs.existsSync(p.localPath) &&
                    path.resolve(p.localPath).toLowerCase() !== path.resolve(destPath).toLowerCase()
                ) {
                    await fsp.rm(p.localPath, { force: true }).catch(() => {});
                }
                updateKdmpPhotoStmt.run('validated', fs.existsSync(destPath) ? destPath : '', p.id);
            } else {
                let movedPath = '';
                if (
                    p.localPath &&
                    isPathInsideDir(p.localPath, validatedRootDir) &&
                    !isPathInsideDir(p.localPath, reviewDir) &&
                    fs.existsSync(p.localPath)
                ) {
                    const oldDir = path.dirname(p.localPath);
                    movedPath = await moveFileSafely(p.localPath, reviewDir, p.filename);
                    potentiallyEmptyDirs.add(oldDir);
                }
                updateKdmpPhotoStmt.run('rejected', movedPath, p.id);
            }
            updatedCount += 1;
        } catch (err) {
            failedCount += 1;
            errors.push(`${p.filename}: ${err.message}`);
        }
    }

    for (const oldDir of potentiallyEmptyDirs) {
        if (path.resolve(oldDir).toLowerCase() !== path.resolve(reviewDir).toLowerCase()) {
            await removeDirIfEmpty(oldDir, validatedRootDir);
        }
    }

    // Invalidate existing collage so next view/export rebuilds cleanly without rejected photos
    db.prepare(
        "UPDATE kdmp_sites SET collage_local_path = '', collage_updated_at = NULL WHERE nik_kdmp = ?"
    ).run(detail.site.nikKdmp);

    recalcSiteCountsInDb(db, detail.site.nikKdmp);
    applyAutoStatusToSite(db, detail.site.nikKdmp);

    const freshDetail = getKdmpDetail(db, detail.site.nikKdmp);
    if (freshDetail && freshDetail.site.status !== 'Done') {
        await removeCombinedCollageFromValidatedFolder(
            validatedRootDir,
            freshDetail.site,
            folderTemplate
        );
    }

    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({ source: 'photo-decision', nikKdmp: detail.site.nikKdmp });
    }
    if (typeof controller.broadcastState === 'function') {
        controller.broadcastState({ immediate: true });
    }

    controller.emitLog(
        cleanAction === 'reject' ? 'warn' : 'success',
        `KDMP ${detail.site.nikKdmp}: ${cleanAction === 'approve' ? 'approved' : 'rejected'} ${updatedCount} photo(s)${failedCount > 0 ? ` (${failedCount} failed)` : ''}.`,
        null,
        { module: 'storage' }
    );
    return {
        ok: true,
        updatedCount,
        failedCount,
        errors,
        ...freshDetail,
        message:
            cleanAction === 'approve'
                ? `Approved ${updatedCount} photo(s) for ${detail.site.nikKdmp}.`
                : `Rejected ${updatedCount} photo(s) for ${detail.site.nikKdmp}.`,
    };
}

module.exports = {
    getCombinedCollageFilename,
    removeCombinedCollageFromValidatedFolder,
    resolveTargetValidatedFolder,
    syncKdmpPhotosWithValidatedFolder,
    applyKdmpPhotosDecision,
};
