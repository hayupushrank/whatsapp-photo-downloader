const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const {
    listKdmpSitesForExport,
    summarizeKdmpFilters,
    getKdmpDetail,
    getKdmpPhotoById,
    upsertKdmpMasterRows,
    syncWhatsAppBatchPhotosToKdmp,
    linkBatchToKdmp,
    upsertDriveFolderPhotos,
    recordKdmpValidation,
    updateSiteCollageMeta,
    updateKdmpSite,
    deleteKdmpSite,
    reorderKdmpSites,
    getKdmpExportRows,
    markKdmpExported,
    computeKdmpAutoStatus,
} = require('../storage/kdmpQueries');
const { getDevConfig } = require('../config/devConfig');
const { escapeCsvCell } = require('../utils/csv');
const { buildKdmpXlsxBuffer, buildKdmpPdfBuffer } = require('../services/kdmpExporter');
const { generateKdmpCollage } = require('../services/collageGenerator');
const { deleteSyncedCollageLocalFiles } = require('../services/driveSyncCleanup');
const {
    getCombinedCollageFilename,
    removeCombinedCollageFromValidatedFolder,
    resolveTargetValidatedFolder,
    syncKdmpPhotosWithValidatedFolder,
    applyKdmpPhotosDecision,
} = require('./kdmpValidatedSync');
const {
    extractDriveFolderId,
    scanDriveFolderViaScript,
    fetchDriveFileBuffer,
    fetchKdmpMasterFromSheet,
    uploadCollageToDrive,
    exportKdmpToGoogleSheet,
} = require('../services/sheetsExporter');
const { getDefaultPaths } = require('../utils/appPaths');

function resolveDriveCacheDir() {
    return path.join(getDefaultPaths().dataDir, 'drive_cache');
}

function resolveCollagesDir(controller) {
    const driveRoot = controller.storage.getSettings().driveSyncFolder || getDefaultPaths().outputDir;
    return path.join(driveRoot, 'collages');
}

/**
 * Parse CSV/TSV text (auto-detecting comma, semicolon, or tab delimiter) into KDMP master rows.
 */
function parseKdmpCsvText(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
        throw new Error('CSV must include a header row and at least one KDMP row.');
    }

    const firstLine = lines[0];
    const counts = {
        ',': (firstLine.match(/,/g) || []).length,
        ';': (firstLine.match(/;/g) || []).length,
        '\t': (firstLine.match(/\t/g) || []).length,
    };
    const delimiter = counts['\t'] >= counts[','] && counts['\t'] >= counts[';']
        ? '\t'
        : counts[';'] > counts[',']
          ? ';'
          : ',';

    const splitLine = (line) => {
        const out = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i += 1) {
            const ch = line[i];
            if (ch === '"') {
                if (inQuotes && line[i + 1] === '"') {
                    cur += '"';
                    i += 1;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (ch === delimiter && !inQuotes) {
                out.push(cur.trim());
                cur = '';
            } else {
                cur += ch;
            }
        }
        out.push(cur.trim());
        return out;
    };

    const headers = splitLine(lines[0]).map((h) => h.toLowerCase());
    const findCol = (patterns) =>
        headers.findIndex((h) => patterns.some((p) => h.includes(p)));

    const nikIdx = findCol(['nik']);
    const namaIdx = findCol(['nama', 'name', 'kdmp', 'kdkmp']);
    const desaIdx = findCol(['desa', 'kelurahan', 'village']);
    const kecIdx = findCol(['kecamatan', 'district']);
    const kabIdx = findCol(['kabupaten', 'kota', 'regency']);
    const provIdx = findCol(['provinsi', 'province']);
    const driveIdx = findCol(['drive', 'folder', 'link', 'url']);

    if (nikIdx < 0) {
        throw new Error('Could not find a "NIK" column in the header row (e.g. NIK KDMP, Nama KDMP, Desa, Kecamatan).');
    }

    const rows = [];
    for (let i = 1; i < lines.length; i += 1) {
        const cols = splitLine(lines[i]);
        const nik = String(cols[nikIdx] || '').trim();
        if (!nik) continue;
        rows.push({
            nikKdmp: nik,
            namaKdmp: namaIdx >= 0 ? cols[namaIdx] || '' : '',
            desa: desaIdx >= 0 ? cols[desaIdx] || '' : '',
            kecamatan: kecIdx >= 0 ? cols[kecIdx] || '' : '',
            kabupaten: kabIdx >= 0 ? cols[kabIdx] || '' : '',
            provinsi: provIdx >= 0 ? cols[provIdx] || '' : '',
            driveFolderUrl: driveIdx >= 0 ? cols[driveIdx] || '' : '',
        });
    }
    return rows;
}

function buildKdmpExportCsv(db, filterOpts = {}) {
    const sites = listKdmpSitesForExport(db, filterOpts);
    const header = ['nik_kdmp', 'nama_kdmp', 'desa', 'kecamatan', 'kabupaten', 'provinsi', 'jumlah_photo', 'timestamp', 'status', 'reason', 'image_url'];
    const lines = [header.join(',')];
    for (const s of sites) {
        lines.push(
            [
                s.nikKdmp,
                s.namaKdmp,
                s.desa,
                s.kecamatan,
                s.kabupaten,
                s.provinsi,
                s.photoCount,
                s.lastValidatedAt || '',
                s.status,
                s.reason,
                s.collageDriveUrl || '',
            ]
                .map(escapeCsvCell)
                .join(',')
        );
    }
    return lines.join('\r\n');
}

async function buildKdmpExportXlsx(db, filterOpts = {}) {
    const sites = listKdmpSitesForExport(db, filterOpts);
    return buildKdmpXlsxBuffer(sites, { filterSummary: summarizeKdmpFilters(filterOpts) });
}

async function buildKdmpExportPdf(db, filterOpts = {}) {
    const sites = listKdmpSitesForExport(db, filterOpts);
    return buildKdmpPdfBuffer(sites, { filterSummary: summarizeKdmpFilters(filterOpts) });
}

async function resolvePhotoBuffer(controller, photo) {
    if (photo.source === 'drive' && photo.driveFileId) {
        const sheetsSettings = controller.storage.getSettings().googleSheets || {};
        const fetched = await fetchDriveFileBuffer(sheetsSettings, photo.driveFileId, {
            cacheDir: resolveDriveCacheDir(),
            fetchImpl: controller._fetchImpl || globalThis.fetch,
        });
        return { buffer: fetched.buffer, mimeType: fetched.mimeType };
    }
    if (photo.localPath) {
        const buffer = await fsp.readFile(photo.localPath);
        return { buffer, mimeType: photo.mimeType || 'image/jpeg' };
    }
    throw new Error('Photo file is unavailable locally or on Drive.');
}

async function buildAndSaveKdmpCollage(controller, nikKdmp, { statusOverride = null, reasonOverride = null } = {}) {
    const db = controller.storage.db;
    const detail = getKdmpDetail(db, nikKdmp);
    if (!detail) throw new Error(`KDMP "${nikKdmp}" not found.`);

    const { site, photos } = detail;
    const eligiblePhotos = photos.filter(
        (p) => p.validationStatus !== 'rejected' && p.reviewStatus !== 'rejected'
    );
    const items = [];
    for (const p of eligiblePhotos.slice(0, 60)) {
        try {
            if (p.source === 'drive' && p.driveFileId) {
                const resolved = await resolvePhotoBuffer(controller, p);
                items.push({ buffer: resolved.buffer, filename: p.filename, source: 'drive' });
            } else if (p.localPath) {
                items.push({ localPath: p.localPath, filename: p.filename, source: 'whatsapp' });
            }
        } catch {
            // Skip unreachable individual photo while building collage
        }
    }

    const effectiveStatus = statusOverride || site.status;
    const safeFile = site.nikKdmp.replace(/[^A-Za-z0-9_-]/g, '_');
    const outputPath = path.join(resolveCollagesDir(controller), `${safeFile}.jpg`);
    const result = await generateKdmpCollage({
        nikKdmp: site.nikKdmp,
        namaKdmp: site.namaKdmp,
        status: effectiveStatus,
        reason: reasonOverride !== null ? reasonOverride : site.reason,
        timestamp: new Date().toISOString(),
        items,
        outputPath,
    });

    const settings = controller.storage.getSettings();
    const driveRoot = settings.driveSyncFolder || getDefaultPaths().outputDir;
    const validatedRootDir = settings.validation?.validatedFolder || path.join(driveRoot, 'validated');
    const folderTemplate = settings.validation?.folderTemplate || 'KDKMP_{DISTRICT}_{VILLAGE}';
    const folderName = resolveTargetValidatedFolder(site, folderTemplate);
    let folderCollagePath = null;

    if (effectiveStatus === 'Done') {
        const kdmpFolderDir = path.join(validatedRootDir, folderName);
        await fsp.mkdir(kdmpFolderDir, { recursive: true });
        folderCollagePath = path.join(kdmpFolderDir, getCombinedCollageFilename(site.nikKdmp));
        await fsp.copyFile(outputPath, folderCollagePath);
    } else {
        await removeCombinedCollageFromValidatedFolder(validatedRootDir, site, folderTemplate);
    }

    updateSiteCollageMeta(db, site.nikKdmp, { collageLocalPath: outputPath });
    return {
        ...result,
        folderCollagePath,
    };
}

async function validateKdmpSite(controller, { nikKdmp, status, reason = '', skipCollage = false }) {
    const db = controller.storage.db;
    const detailBefore = getKdmpDetail(db, nikKdmp);
    if (!detailBefore) throw new Error(`KDMP "${nikKdmp}" not found.`);

    // Require a note/reason when manually overriding a site to Done before meeting strict 34-photo SOP quota
    const cleanReason = String(reason || '').trim();
    if (status === 'Done' && !cleanReason) {
        const autoCheck = computeKdmpAutoStatus(db, detailBefore.site.nikKdmp);
        if (autoCheck.approvedQuota < autoCheck.totalRequired) {
            throw new Error(
                `Manual Done requires a reason/note because only ${autoCheck.approvedQuota}/${autoCheck.totalRequired} required SOP photo(s) are approved.`
            );
        }
    }

    const shouldSkipCollage = Boolean(skipCollage);
    let validatedSync = null;
    if (!shouldSkipCollage && detailBefore.photos.length > 0) {
        try {
            validatedSync = await syncKdmpPhotosWithValidatedFolder(controller, {
                site: detailBefore.site,
                photos: detailBefore.photos,
                nextStatus: status,
                reason,
                resolveDriveBuffer: resolvePhotoBuffer,
            });
            if (validatedSync.copiedCount > 0) {
                controller.emitLog(
                    'info',
                    `Copied ${validatedSync.copiedCount} photo(s) for ${nikKdmp} to validated/${validatedSync.folderName}${validatedSync.skippedMissing > 0 ? ` (${validatedSync.skippedMissing} missing skipped)` : ''}.`,
                    null,
                    { module: 'storage' }
                );
            } else if (validatedSync.movedToReviewCount > 0) {
                controller.emitLog(
                    'info',
                    `Moved ${validatedSync.movedToReviewCount} photo(s) for ${nikKdmp} to validated/_needs_review/.`,
                    null,
                    { module: 'storage' }
                );
            }
        } catch (err) {
            controller.emitLog('warn', `Validated folder sync skipped for ${nikKdmp}: ${err.message}`, null, {
                module: 'storage',
            });
        }
    }

    let collageLocalPath = null;
    if (!shouldSkipCollage && detailBefore.photos.length > 0) {
        try {
            const collageRes = await buildAndSaveKdmpCollage(controller, nikKdmp, {
                statusOverride: status,
                reasonOverride: reason,
            });
            collageLocalPath = collageRes.outputPath;
        } catch (err) {
            controller.emitLog('warn', `Collage generation skipped for ${nikKdmp}: ${err.message}`, null, {
                module: 'storage',
            });
        }
    }

    const saved = recordKdmpValidation(db, {
        nikKdmp,
        status,
        reason,
        collageLocalPath,
    });

    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({ source: 'validate', nikKdmp });
    }
    if (!shouldSkipCollage && typeof controller.broadcastState === 'function') {
        controller.broadcastState({ immediate: true });
    }

    controller.emitLog(
        'success',
        `KDMP ${nikKdmp} marked ${saved.detail.site.status}${reason ? ` — ${reason}` : ''}.`,
        null,
        { module: 'storage' }
    );

    const sheetsSettings = controller.storage.getSettings().googleSheets || {};
    let autoExported = false;
    let autoExportError = null;
    if (sheetsSettings.autoSyncKdmpOnValidate && sheetsSettings.webAppUrl) {
        try {
            await exportKdmpRowsToSheets(controller, { nikKdmps: [nikKdmp] });
            autoExported = true;
        } catch (err) {
            autoExportError = err.message;
            controller.emitLog('warn', `Auto-export to Sheets failed for ${nikKdmp}: ${err.message}`, null, {
                module: 'sheets',
            });
        }
    }

    const folderNote =
        validatedSync?.copiedCount > 0
            ? ` (${validatedSync.copiedCount} copied to validated/${validatedSync.folderName})`
            : validatedSync?.movedToReviewCount > 0
              ? ` (${validatedSync.movedToReviewCount} moved to validated/_needs_review)`
              : '';

    return {
        ok: true,
        ...saved.detail,
        validatedSync,
        autoExported,
        autoExportError,
        message: autoExported
            ? `Saved ${nikKdmp} as ${saved.detail.site.status}${folderNote} & synced to Google Sheets.`
            : `Saved ${nikKdmp} as ${saved.detail.site.status}${folderNote}.`,
    };
}

async function exportKdmpRowsToSheets(controller, { nikKdmps = null, onlyValidated = false, filters = null } = {}) {
    const db = controller.storage.db;
    const sheetsSettings = controller.storage.getSettings().googleSheets || {};
    if (!sheetsSettings.webAppUrl) {
        throw new Error('Google Sheets Web App URL is not configured. Open Settings first.');
    }
    const fetchImpl = controller._fetchImpl || globalThis.fetch;

    let effectiveNiks = nikKdmps;
    if (!effectiveNiks && filters && typeof filters === 'object') {
        const matched = listKdmpSitesForExport(db, filters);
        effectiveNiks = matched.map((s) => s.nikKdmp);
        if (effectiveNiks.length === 0) {
            return {
                ok: true,
                inserted: 0,
                updated: 0,
                logsAppended: 0,
                collagesUploaded: 0,
                message: 'No KDMP records match the active filter.',
            };
        }
    }

    const { sites, logs } = getKdmpExportRows(db, { nikKdmps: effectiveNiks, onlyValidated });
    if (sites.length === 0 && logs.length === 0) {
        return {
            ok: true,
            inserted: 0,
            updated: 0,
            logsAppended: 0,
            collagesUploaded: 0,
            message: 'No KDMP records ready to export.',
        };
    }

    // Upload local collage images for sites that have photos and a local collage file
    const collageUpdates = [];
    const uploadedCollagePaths = new Map();
    const siteDriveMap = new Map();
    let collagesUploaded = 0;

    for (const s of sites) {
        let driveUrl = s.collageDriveUrl || '';
        let driveId = s.collageDriveId || '';
        let localPath = s.collageLocalPath || '';

        if (!localPath && s.photoCount > 0) {
            try {
                const built = await buildAndSaveKdmpCollage(controller, s.nikKdmp);
                localPath = built.outputPath || '';
            } catch {
                // Skip collage if unavailable
            }
        }

        if (localPath) {
            try {
                const buf = await fsp.readFile(localPath);
                const uploaded = await uploadCollageToDrive(
                    sheetsSettings,
                    { nikKdmp: s.nikKdmp, buffer: buf },
                    { fetchImpl }
                );
                driveUrl = uploaded.viewUrl;
                driveId = uploaded.fileId;
                collageUpdates.push({ nikKdmp: s.nikKdmp, driveUrl, driveId });
                uploadedCollagePaths.set(s.nikKdmp, { site: s, localPath });
                collagesUploaded += 1;
            } catch (err) {
                controller.emitLog('warn', `Collage upload failed for ${s.nikKdmp}: ${err.message}`, null, {
                    module: 'sheets',
                });
            }
        }
        siteDriveMap.set(s.nikKdmp, { driveUrl, driveId });
    }

    const sitePayload = sites.map((s) => {
        const d = siteDriveMap.get(s.nikKdmp) || {};
        return {
            nikKdmp: s.nikKdmp,
            namaKdmp: s.namaKdmp,
            photoCount: s.photoCount,
            timestamp: s.lastValidatedAt || s.updatedAt || '',
            status: s.status,
            reason: s.reason,
            collageDriveUrl: d.driveUrl || '',
            collageDriveId: d.driveId || '',
        };
    });

    const logPayload = logs.map((lg) => {
        const d = siteDriveMap.get(lg.nikKdmp) || {};
        return {
            ...lg,
            collageDriveUrl: d.driveUrl || lg.collageDriveUrl || '',
            collageDriveId: d.driveId || '',
        };
    });

    const exportRes = await exportKdmpToGoogleSheet({
        sheetsSettings,
        sites: sitePayload,
        logs: logPayload,
        fetchImpl,
    });

    markKdmpExported(db, {
        exportedNiks: sites.map((s) => s.nikKdmp),
        collageUpdates,
        exportedLogIds: logs.map((l) => ({ id: l.id, nikKdmp: l.nikKdmp })),
    });

    let deletedCollages = 0;
    if (sheetsSettings.autoDeleteAfterDriveSync && uploadedCollagePaths.size > 0) {
        const settings = controller.storage.getSettings();
        const driveSyncFolder = settings.driveSyncFolder || getDefaultPaths().outputDir;
        const validatedRootDir = settings.validation?.validatedFolder || path.join(driveSyncFolder, 'validated');
        const folderTemplate = settings.validation?.folderTemplate || 'KDKMP_{DISTRICT}_{VILLAGE}';
        const clearLocalStmt = db.prepare(
            "UPDATE kdmp_sites SET collage_local_path = '' WHERE nik_kdmp = ?"
        );
        for (const [nik, { site: sObj, localPath }] of uploadedCollagePaths.entries()) {
            const folderName = resolveTargetValidatedFolder(sObj, folderTemplate);
            const folderCollagePath = path.join(
                validatedRootDir,
                folderName,
                getCombinedCollageFilename(nik)
            );
            const delRes = await deleteSyncedCollageLocalFiles({
                localPath,
                folderCollagePath,
                driveSyncFolder,
                validatedRootDir,
            });
            deletedCollages += delRes.deletedCount;
            if (!fs.existsSync(localPath)) {
                clearLocalStmt.run(nik);
            }
        }
    }

    return {
        ok: true,
        ...exportRes,
        collagesUploaded,
        deletedCollages,
        message: `Exported ${sites.length} KDMP row(s) (${exportRes.inserted} new, ${exportRes.updated} updated), ${collagesUploaded} collage image(s) uploaded${deletedCollages > 0 ? `, ${deletedCollages} local collage file(s) deleted` : ''}, ${exportRes.logsAppended} history row(s) logged.`,
    };
}

async function syncDriveIntoKdmp(controller, driveUrl = '') {
    const settings = controller.storage.getSettings();
    const sheetsSettings = settings.googleSheets || {};
    const effectiveUrl = String(driveUrl || sheetsSettings.driveSourceUrl || '').trim();
    if (!effectiveUrl) {
        throw new Error('Paste a Google Drive folder link first.');
    }
    const scanned = await scanDriveFolderViaScript(sheetsSettings, effectiveUrl, {
        fetchImpl: controller._fetchImpl || globalThis.fetch,
    });
    const saved = upsertDriveFolderPhotos(controller.storage.db, scanned.subfolders);

    if (effectiveUrl !== sheetsSettings.driveSourceUrl) {
        await controller.storage.updateSettings({
            googleSheets: { ...sheetsSettings, driveSourceUrl: effectiveUrl },
        });
    }

    controller.emitLog(
        'success',
        `Synced Drive folder "${scanned.folderName}": ${saved.indexedPhotos} photo(s) across ${saved.touchedCount} KDMP folder(s) (${saved.matchedFolders} matched, ${saved.createdSites} new).`,
        null,
        { module: 'sheets' }
    );
    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({
            source: 'drive',
            indexedPhotos: saved.indexedPhotos,
            createdSites: saved.createdSites,
        });
    }
    return {
        ok: true,
        folderName: scanned.folderName,
        ...saved,
        message: `Synced ${saved.indexedPhotos} photo(s) from "${scanned.folderName}" (${saved.matchedFolders} matched, ${saved.createdSites} new KDMP row(s)).`,
    };
}

async function importKdmpMasterFromSheet(controller, sheetName = '') {
    const sheetsSettings = controller.storage.getSettings().googleSheets || {};
    const fetched = await fetchKdmpMasterFromSheet(sheetsSettings, sheetName, {
        fetchImpl: controller._fetchImpl || globalThis.fetch,
    });
    const res = upsertKdmpMasterRows(controller.storage.db, fetched.rows);
    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({ source: 'import-sheet', inserted: res.inserted, updated: res.updated });
    }
    return {
        ok: true,
        sheetName: fetched.sheetName,
        ...res,
        message: `Imported ${res.inserted} new and updated ${res.updated} KDMP row(s) from "${fetched.sheetName}".`,
    };
}

function importKdmpMasterCsv(controller, csvText) {
    const rows = parseKdmpCsvText(csvText);
    const res = upsertKdmpMasterRows(controller.storage.db, rows);
    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({ source: 'import-csv', inserted: res.inserted, updated: res.updated });
    }
    return {
        ok: true,
        parsedRows: rows.length,
        ...res,
        message: `Imported ${res.inserted} new and updated ${res.updated} KDMP row(s) from CSV.`,
    };
}

function syncWhatsAppIntoKdmp(controller) {
    const settings = controller.storage.getSettings();
    const res = syncWhatsAppBatchPhotosToKdmp(
        controller.storage.db,
        controller.storage.getBatches(),
        settings.driveSyncFolder,
        { autoCreate: Boolean(getDevConfig().kdmpAutoCreateOnSync) }
    );
    const unlinkedCount = Array.isArray(res.unmatchedBatches) ? res.unmatchedBatches.length : 0;
    const unlinkedPhotos = unlinkedCount
        ? res.unmatchedBatches.reduce((sum, b) => sum + (Number(b.photoCount) || 0), 0)
        : 0;
    if (unlinkedCount > 0) {
        controller.emitLog(
            'warn',
            `Sync WA: ${unlinkedCount} batch(es) (${unlinkedPhotos} photo(s)) without caption/location stayed unlinked.`,
            null,
            { module: 'storage' }
        );
    }
    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({
            source: 'whatsapp',
            indexedPhotos: res.indexedPhotos,
            createdSites: res.createdSites,
            unlinkedBatches: unlinkedCount,
        });
    }
    const unlinkedSuffix =
        unlinkedCount > 0 ? ` (${unlinkedPhotos} photo(s) without caption/location stayed unlinked)` : '';
    return {
        ok: true,
        ...res,
        unlinkedBatchesCount: unlinkedCount,
        unlinkedPhotosCount: unlinkedPhotos,
        message: `Synced ${res.indexedPhotos} photo(s) across ${res.touchedCount || 0} KDMP site(s) (${res.createdSites || 0} new)${unlinkedSuffix}.`,
    };
}

function manualLinkBatchToKdmp(controller, { batchId, nikKdmp }) {
    const batch = controller.storage.getBatchById(batchId);
    if (!batch) throw new Error('WhatsApp batch not found.');
    const settings = controller.storage.getSettings();
    const res = linkBatchToKdmp(controller.storage.db, batch, nikKdmp, settings.driveSyncFolder);
    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({ source: 'manual-link', nikKdmp: res.nikKdmp });
    }
    return {
        ok: true,
        ...res,
        message: `Linked ${res.linkedPhotos} photo(s) from "${batch.folderName}" to ${res.nikKdmp}.`,
    };
}

function updateKdmpRecord(controller, currentNik, patch = {}) {
    const cleanPatch = { ...patch };
    if (cleanPatch.driveFolderUrl) {
        const extracted = extractDriveFolderId(cleanPatch.driveFolderUrl);
        if (extracted) cleanPatch.driveFolderId = extracted;
    }
    if (cleanPatch.status === 'Done') {
        const effectiveReason = String(cleanPatch.reason || '').trim();
        if (!effectiveReason) {
            const autoCheck = computeKdmpAutoStatus(controller.storage.db, currentNik);
            if (autoCheck.approvedQuota < autoCheck.totalRequired) {
                throw new Error(
                    `Manual Done requires a reason/note because only ${autoCheck.approvedQuota}/${autoCheck.totalRequired} required SOP photo(s) are approved.`
                );
            }
        }
    }
    const res = updateKdmpSite(controller.storage.db, currentNik, cleanPatch);
    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({ source: 'edit', nikKdmp: res.nikKdmp });
    }
    controller.emitLog(
        'info',
        res.renamed
            ? `Updated KDMP "${res.previousNik}" -> "${res.nikKdmp}".`
            : `Updated KDMP "${res.nikKdmp}".`,
        null,
        { module: 'storage' }
    );
    return {
        ok: true,
        ...res,
        message: res.renamed
            ? `Updated and renamed "${res.previousNik}" to "${res.nikKdmp}".`
            : `Saved changes for "${res.nikKdmp}".`,
    };
}

async function deleteKdmpRecord(controller, nikKdmp) {
    const res = deleteKdmpSite(controller.storage.db, nikKdmp);
    if (typeof controller.notifyKdmpUpdated === 'function') {
        controller.notifyKdmpUpdated({ source: 'delete', nikKdmp: res.nikKdmp });
    }
    if (res.collageLocalPath && fs.existsSync(res.collageLocalPath)) {
        await fsp.rm(res.collageLocalPath, { force: true }).catch(() => {});
    }
    controller.emitLog(
        'warn',
        `Deleted KDMP row "${res.nikKdmp}" (original WhatsApp & Google Drive photos untouched).`,
        null,
        { module: 'storage' }
    );
    return {
        ok: true,
        ...res,
        message: `Deleted "${res.nikKdmp}" from KDMP List.`,
    };
}

function reorderKdmpRows(controller, { orderedNiks = [], offset = 0 } = {}) {
    return reorderKdmpSites(controller.storage.db, orderedNiks, offset);
}

async function decideKdmpPhotos(controller, { nikKdmp, photoIds, action, reviewNote }) {
    const res = await applyKdmpPhotosDecision(controller, {
        nikKdmp,
        photoIds,
        action,
        reviewNote,
        resolveDriveBuffer: resolvePhotoBuffer,
    });
    if (res.site?.status === 'Done' && Array.isArray(res.photos) && res.photos.length > 0) {
        try {
            const collageRes = await buildAndSaveKdmpCollage(controller, res.site.nikKdmp, {
                statusOverride: 'Done',
                reasonOverride: res.site.reason,
            });
            res.site.collageLocalPath = collageRes.outputPath;
            res.site.hasCollage = true;
            if (typeof controller.notifyKdmpUpdated === 'function') {
                controller.notifyKdmpUpdated({ source: 'collage', nikKdmp: res.site.nikKdmp });
            }
        } catch (err) {
            controller.emitLog(
                'warn',
                `Combined collage autosave skipped for ${res.site.nikKdmp}: ${err.message}`,
                null,
                { module: 'storage' }
            );
        }
    }
    return res;
}

module.exports = {
    parseKdmpCsvText,
    buildKdmpExportCsv,
    buildKdmpExportXlsx,
    buildKdmpExportPdf,
    resolvePhotoBuffer,
    buildAndSaveKdmpCollage,
    validateKdmpSite,
    decideKdmpPhotos,
    updateKdmpRecord,
    deleteKdmpRecord,
    reorderKdmpRows,
    exportKdmpRowsToSheets,
    syncDriveIntoKdmp,
    importKdmpMasterFromSheet,
    importKdmpMasterCsv,
    syncWhatsAppIntoKdmp,
    manualLinkBatchToKdmp,
    getKdmpPhotoById,
};
