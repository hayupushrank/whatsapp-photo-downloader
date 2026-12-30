const path = require('path');
const { getDevConfig } = require('../../config/devConfig');
const { normalizeNikKdmp, normalizeKdmpStatus, slugPart, slugifyFolderToNik } = require('./normalize');
const { extractKdmpIdentity, buildSiteIndex, addSiteToIndex, matchKdmpByText } = require('./identity');
const { recalcSiteCountsInDb } = require('./mutations');
const { applyAutoStatusToSite } = require('./status');

function reopenSiteOnNewPhotos(db, nik, newCount, now) {
    if (!db || !nik || newCount <= 0) return false;
    const site = db
        .prepare(
            'SELECT nik_kdmp, nama_kdmp, photo_count, status, reason, collage_drive_url FROM kdmp_sites WHERE nik_kdmp = ?'
        )
        .get(nik);
    if (!site || site.status !== 'Done') return false;

    const reopenReason = `New photo(s) added (+${newCount})`;
    const nextReason = String(site.reason || '').trim() || reopenReason;
    db.prepare(
        `UPDATE kdmp_sites
         SET status = 'Pending',
             reason = ?,
             collage_local_path = '',
             collage_updated_at = NULL,
             updated_at = ?
         WHERE nik_kdmp = ?`
    ).run(nextReason, now, nik);

    db.prepare(
        `INSERT INTO kdmp_validation_logs (
            nik_kdmp, nama_kdmp, photo_count, status, reason, collage_drive_url, validated_at
        ) VALUES (?, ?, ?, 'Pending', ?, ?, ?)`
    ).run(
        nik,
        site.nama_kdmp || nik,
        Number(site.photo_count) || 0,
        reopenReason,
        site.collage_drive_url || '',
        now
    );
    return true;
}

/**
 * Upgrade an existing `kdkmp_<desa>` primary key to `kdkmp_<desa>_<kecamatan>` cleanly
 * inside a SQLite savepoint, preserving status, reason, photos, collage metadata & logs.
 */
function upgradeKdmpSiteNikInDb(db, oldNik, newIdentity) {
    if (!db || !oldNik || !newIdentity?.nikKdmp) return oldNik;
    const oldNorm = normalizeNikKdmp(oldNik);
    const newNorm = normalizeNikKdmp(newIdentity.nikKdmp);
    if (oldNorm === newNorm) return oldNorm;
    if (!oldNorm.startsWith('kdkmp_') || !newNorm.startsWith(`${oldNorm}_`)) return oldNorm;

    const oldRow = db.prepare('SELECT * FROM kdmp_sites WHERE nik_kdmp = ?').get(oldNorm);
    if (!oldRow) return newNorm;

    const sp = 'sp_upgrade_kdmp_nik';
    db.exec(`SAVEPOINT ${sp}`);
    try {
        const targetRow = db.prepare('SELECT * FROM kdmp_sites WHERE nik_kdmp = ?').get(newNorm);
        const now = new Date().toISOString();
        if (!targetRow) {
            db.prepare(
                `INSERT INTO kdmp_sites (
                    nik_kdmp, nama_kdmp, desa, kecamatan, kabupaten, provinsi,
                    drive_folder_id, drive_folder_url, status, reason,
                    photo_count, wa_photo_count, drive_photo_count,
                    collage_local_path, collage_drive_url, collage_drive_id, collage_updated_at,
                    last_validated_at, last_exported_at, sort_order, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
                newNorm,
                newIdentity.namaKdmp || oldRow.nama_kdmp,
                oldRow.desa || newIdentity.desa || '',
                oldRow.kecamatan || newIdentity.kecamatan || '',
                oldRow.kabupaten || '',
                oldRow.provinsi || '',
                oldRow.drive_folder_id || '',
                oldRow.drive_folder_url || '',
                oldRow.status || 'Waiting',
                oldRow.reason || '',
                Number(oldRow.photo_count) || 0,
                Number(oldRow.wa_photo_count) || 0,
                Number(oldRow.drive_photo_count) || 0,
                oldRow.collage_local_path || '',
                oldRow.collage_drive_url || '',
                oldRow.collage_drive_id || '',
                oldRow.collage_updated_at || null,
                oldRow.last_validated_at || null,
                oldRow.last_exported_at || null,
                Number(oldRow.sort_order) || 0,
                now
            );
            db.prepare('UPDATE kdmp_photos SET nik_kdmp = ? WHERE nik_kdmp = ?').run(newNorm, oldNorm);
            db.prepare('UPDATE kdmp_validation_logs SET nik_kdmp = ?, nama_kdmp = ? WHERE nik_kdmp = ?').run(
                newNorm,
                newIdentity.namaKdmp || oldRow.nama_kdmp,
                oldNorm
            );
            db.prepare('DELETE FROM kdmp_sites WHERE nik_kdmp = ?').run(oldNorm);
        } else {
            db.prepare(
                `INSERT OR IGNORE INTO kdmp_photos (
                    nik_kdmp, source, source_key, filename, local_path, drive_file_id, drive_url, mime_type, sort_order, created_at
                ) SELECT ?, source, source_key, filename, local_path, drive_file_id, drive_url, mime_type, sort_order, created_at
                  FROM kdmp_photos WHERE nik_kdmp = ?`
            ).run(newNorm, oldNorm);
            db.prepare('UPDATE kdmp_validation_logs SET nik_kdmp = ? WHERE nik_kdmp = ?').run(newNorm, oldNorm);
            const mergedStatus =
                targetRow.status === 'Waiting' && oldRow.status !== 'Waiting' ? oldRow.status : targetRow.status;
            const mergedReason = targetRow.reason || oldRow.reason || '';
            const mergedLastVal = targetRow.last_validated_at || oldRow.last_validated_at || null;
            db.prepare(
                `UPDATE kdmp_sites
                 SET nama_kdmp = COALESCE(NULLIF(nama_kdmp, ''), ?),
                     desa = COALESCE(NULLIF(desa, ''), ?),
                     kecamatan = COALESCE(NULLIF(kecamatan, ''), ?),
                     status = ?,
                     reason = ?,
                     last_validated_at = ?,
                     updated_at = ?
                 WHERE nik_kdmp = ?`
            ).run(
                newIdentity.namaKdmp || '',
                newIdentity.desa || oldRow.desa || '',
                newIdentity.kecamatan || oldRow.kecamatan || '',
                mergedStatus,
                mergedReason,
                mergedLastVal,
                now,
                newNorm
            );
            db.prepare('DELETE FROM kdmp_photos WHERE nik_kdmp = ?').run(oldNorm);
            db.prepare('DELETE FROM kdmp_sites WHERE nik_kdmp = ?').run(oldNorm);
        }
        recalcSiteCountsInDb(db, newNorm);
        db.exec(`RELEASE ${sp}`);
        return newNorm;
    } catch (err) {
        db.exec(`ROLLBACK TO ${sp}`);
        db.exec(`RELEASE ${sp}`);
        throw err;
    }
}

function resolvePhotoKdmpTarget(
    db,
    { texts, validatedFolder = '', village = '', district = '', autoCreate = false, siteIndex = null }
) {
    const identity = extractKdmpIdentity({ texts, validatedFolder, village, district });
    let nik = matchKdmpByText(db, { texts, village, district }, siteIndex);

    if (nik && identity && identity.nikKdmp.startsWith(`${nik}_`)) {
        const oldNik = nik;
        nik = upgradeKdmpSiteNikInDb(db, oldNik, identity);
        if (siteIndex) {
            siteIndex.byNik.delete(oldNik);
            siteIndex.rows = siteIndex.rows.filter((r) => r.nikKdmp !== oldNik);
            addSiteToIndex(siteIndex, identity);
        }
    }

    if (!nik && autoCreate && identity) {
        return { nik: identity.nikKdmp, identity, isNewCandidate: true };
    }
    return nik ? { nik, identity, isNewCandidate: false } : null;
}

/**
 * Sync existing WhatsApp batch photos into `kdmp_photos` grouped PER PHOTO caption/location.
 * Preloads site index & hoists SQLite prepared statements for fast O(N) execution.
 */
function syncWhatsAppBatchPhotosToKdmp(db, batches, defaultDriveRoot, { autoCreate, autoStatus = true } = {}) {
    if (!db || !Array.isArray(batches)) {
        return { matchedBatches: 0, createdSites: 0, unmatchedBatches: [], indexedPhotos: 0, touchedCount: 0 };
    }
    const shouldAutoCreate = autoCreate !== undefined ? Boolean(autoCreate) : Boolean(getDevConfig().kdmpAutoCreateOnSync);
    const now = new Date().toISOString();
    const siteIndex = buildSiteIndex(db);

    const selectExistsStmt = db.prepare('SELECT nik_kdmp FROM kdmp_sites WHERE nik_kdmp = ?');
    const ensureSite = db.prepare(
        `INSERT INTO kdmp_sites (
            nik_kdmp, nama_kdmp, desa, kecamatan, status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(nik_kdmp) DO UPDATE SET
            nama_kdmp = CASE
                WHEN kdmp_sites.nama_kdmp = kdmp_sites.nik_kdmp AND excluded.nama_kdmp != '' THEN excluded.nama_kdmp
                ELSE kdmp_sites.nama_kdmp
            END,
            desa = COALESCE(NULLIF(kdmp_sites.desa, ''), excluded.desa),
            kecamatan = COALESCE(NULLIF(kdmp_sites.kecamatan, ''), excluded.kecamatan),
            updated_at = excluded.updated_at`
    );
    const existsPhotoStmt = db.prepare(
        "SELECT 1 FROM kdmp_photos WHERE nik_kdmp = ? AND source = 'whatsapp' AND source_key = ?"
    );
    const insertPhoto = db.prepare(
        `INSERT INTO kdmp_photos (
            nik_kdmp, source, source_key, filename, local_path, drive_file_id, drive_url, mime_type, sort_order, created_at
        ) VALUES (?, 'whatsapp', ?, ?, ?, ?, ?, 'image/jpeg', ?, ?)
        ON CONFLICT(nik_kdmp, source, source_key) DO UPDATE SET
            local_path = excluded.local_path,
            filename = excluded.filename,
            drive_url = COALESCE(NULLIF(excluded.drive_url, ''), kdmp_photos.drive_url)`
    );

    const touchedNiks = new Set();
    const newPhotoCounts = new Map();
    let matchedBatches = 0;
    let createdSites = 0;
    let indexedPhotos = 0;
    const unmatchedBatches = [];

    for (const batch of batches) {
        const photos = Array.isArray(batch.photos) ? batch.photos : [];
        if (photos.length === 0) continue;

        const batchAnchorIdentity = extractKdmpIdentity({
            texts: [batch.anchorKey, batch.folderName],
        });
        const root = batch.outputRoot || defaultDriveRoot;
        let lastTarget = null;
        let batchMatchedAny = false;
        const groupedForStatus = new Map();

        photos.forEach((p, idx) => {
            const vf =
                p.validatedFolder && p.validatedFolder !== '_needs_review' && p.validatedFolder !== '_rejected'
                    ? p.validatedFolder
                    : '';
            const village = p.village || '';
            const district = p.district || '';

            let target = resolvePhotoKdmpTarget(db, {
                texts: [p.caption],
                validatedFolder: vf,
                village,
                district,
                autoCreate: shouldAutoCreate,
                siteIndex,
            });

            if (!target && batchAnchorIdentity) {
                target = resolvePhotoKdmpTarget(db, {
                    texts: [batch.anchorKey, batch.folderName],
                    validatedFolder: vf,
                    village,
                    district,
                    autoCreate: shouldAutoCreate,
                    siteIndex,
                });
            }
            if (!target && lastTarget) {
                target = lastTarget;
            }
            if (!target) return;

            lastTarget = target;
            batchMatchedAny = true;
            const nik = target.nik;

            if (shouldAutoCreate && target.identity) {
                const exists = selectExistsStmt.get(nik);
                if (!exists) createdSites += 1;
                ensureSite.run(
                    nik,
                    target.identity.namaKdmp,
                    target.identity.desa,
                    target.identity.kecamatan,
                    'Waiting',
                    now
                );
                addSiteToIndex(siteIndex, target.identity);
            }

            if (!groupedForStatus.has(nik)) groupedForStatus.set(nik, []);
            groupedForStatus.get(nik).push(p);

            if (p.validationStatus === 'rejected') return;
            const localPath = p.validatedFilePath || p.filePath || path.join(root, batch.folderName, p.filename);
            const sourceKey = `${batch.batchId}::${p.filename}`;
            const isNewPhoto = !existsPhotoStmt.get(nik, sourceKey);
            insertPhoto.run(
                nik,
                sourceKey,
                p.validatedFilename || p.filename,
                localPath,
                p.driveFileId || '',
                p.driveUrl || '',
                idx,
                p.timestamp || now
            );
            touchedNiks.add(nik);
            if (isNewPhoto) {
                newPhotoCounts.set(nik, (newPhotoCounts.get(nik) || 0) + 1);
            }
            indexedPhotos += 1;
        });

        for (const nik of groupedForStatus.keys()) {
            touchedNiks.add(nik);
        }

        if (batchMatchedAny) {
            matchedBatches += 1;
        } else {
            unmatchedBatches.push({
                batchId: batch.batchId,
                folderName: batch.folderName,
                photoCount: photos.length,
            });
        }
    }

    if (newPhotoCounts.size > 0) {
        const invalidateCollage = db.prepare(
            "UPDATE kdmp_sites SET collage_local_path = '', collage_updated_at = NULL WHERE nik_kdmp = ?"
        );
        for (const nik of newPhotoCounts.keys()) {
            invalidateCollage.run(nik);
        }
    }
    for (const nik of touchedNiks) {
        recalcSiteCountsInDb(db, nik);
        const addedCount = newPhotoCounts.get(nik) || 0;
        const reopened = autoStatus ? reopenSiteOnNewPhotos(db, nik, addedCount, now) : false;
        if (autoStatus && !reopened) {
            applyAutoStatusToSite(db, nik, { respectManualValidation: true });
        }
    }

    return { matchedBatches, createdSites, unmatchedBatches, indexedPhotos, touchedCount: touchedNiks.size };
}

function isPhoneLegacyRow(nik) {
    return /^(?:08|628)\d{7,13}$/.test(String(nik || '').replace(/\D+/g, ''));
}

/**
 * One-time safe rebuild for legacy auto-created WhatsApp rows into standardized
 * `kdkmp_<desa>_<kecamatan>` / `Koperasi Desa <Desa>` rows while preserving user data.
 */
function rebuildLegacyWhatsAppKdmpRows(db, batches, defaultDriveRoot) {
    if (!db || !Array.isArray(batches)) {
        return { migrated: false, removedLegacyRows: 0, restoredStatuses: 0, createdSites: 0, indexedPhotos: 0 };
    }
    const allSites = db.prepare('SELECT * FROM kdmp_sites').all();
    const legacySites = allSites.filter((r) => {
        if ((Number(r.drive_photo_count) || 0) > 0) return false;
        const nik = String(r.nik_kdmp || '');
        return isPhoneLegacyRow(nik) || /^KDKMP_/.test(nik) || /^KDMP_/.test(nik);
    });

    if (allSites.length > 0 && legacySites.length === 0) {
        return { migrated: false, removedLegacyRows: 0, restoredStatuses: 0, createdSites: 0, indexedPhotos: 0 };
    }

    const savedBySourceKey = new Map();
    const savedByNameKey = new Map();
    const statusRank = { Waiting: 0, Done: 1, Pending: 2 };

    for (const row of legacySites) {
        const hasState = row.status !== 'Waiting' || Boolean(row.reason) || Boolean(row.last_validated_at);
        if (!hasState) continue;
        const snap = {
            status: normalizeKdmpStatus(row.status),
            reason: String(row.reason || '').trim(),
            lastValidatedAt: row.last_validated_at || null,
        };
        const photos = db
            .prepare("SELECT source_key FROM kdmp_photos WHERE nik_kdmp = ? AND source = 'whatsapp'")
            .all(row.nik_kdmp);
        for (const p of photos) {
            if (p.source_key) savedBySourceKey.set(p.source_key, snap);
        }
        const nameKey = slugPart(row.desa || row.kecamatan || row.nama_kdmp);
        if (nameKey) savedByNameKey.set(nameKey, snap);
    }

    const now = new Date().toISOString();
    let syncRes = { matchedBatches: 0, createdSites: 0, indexedPhotos: 0, touchedCount: 0 };
    let restoredStatuses = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
        for (const row of legacySites) {
            db.prepare('DELETE FROM kdmp_photos WHERE nik_kdmp = ?').run(row.nik_kdmp);
            db.prepare('DELETE FROM kdmp_validation_logs WHERE nik_kdmp = ?').run(row.nik_kdmp);
            db.prepare('DELETE FROM kdmp_sites WHERE nik_kdmp = ?').run(row.nik_kdmp);
        }
        syncRes = syncWhatsAppBatchPhotosToKdmp(db, batches, defaultDriveRoot, { autoCreate: true, autoStatus: false });

        const newSites = db.prepare('SELECT nik_kdmp, nama_kdmp, desa, kecamatan, status, reason FROM kdmp_sites').all();
        for (const s of newSites) {
            if (s.status !== 'Waiting' && s.reason) continue;
            let bestSnap = null;
            const linkedPhotos = db
                .prepare("SELECT source_key FROM kdmp_photos WHERE nik_kdmp = ? AND source = 'whatsapp'")
                .all(s.nik_kdmp);
            for (const lp of linkedPhotos) {
                const candidate = savedBySourceKey.get(lp.source_key);
                if (candidate && (!bestSnap || statusRank[candidate.status] >= statusRank[bestSnap.status])) {
                    bestSnap = candidate;
                }
            }
            if (!bestSnap) {
                const k = slugPart(s.desa || s.kecamatan || s.nama_kdmp);
                if (k && savedByNameKey.has(k)) bestSnap = savedByNameKey.get(k);
            }
            if (bestSnap && (bestSnap.status !== 'Waiting' || bestSnap.reason)) {
                db.prepare(
                    `UPDATE kdmp_sites
                     SET status = ?,
                         reason = COALESCE(NULLIF(reason, ''), ?),
                         last_validated_at = COALESCE(last_validated_at, ?),
                         updated_at = ?
                     WHERE nik_kdmp = ?`
                ).run(bestSnap.status, bestSnap.reason, bestSnap.lastValidatedAt, now, s.nik_kdmp);
                restoredStatuses += 1;
            }
            applyAutoStatusToSite(db, s.nik_kdmp, { respectManualValidation: true });
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }

    return {
        migrated: true,
        removedLegacyRows: legacySites.length,
        restoredStatuses,
        createdSites: syncRes.createdSites || 0,
        indexedPhotos: syncRes.indexedPhotos || 0,
        touchedCount: syncRes.touchedCount || 0,
    };
}

function syncSingleInspectorDecisionToKdmp(
    db,
    {
        batch,
        photo,
        action,
        validatedFolder = '',
        validatedFilePath = '',
        district = '',
        village = '',
        reviewNote = '',
        now = new Date().toISOString(),
    }
) {
    if (!db || !batch || !photo) return null;
    const target = resolvePhotoKdmpTarget(db, {
        texts: [photo.caption, batch.anchorKey, batch.folderName],
        validatedFolder,
        village,
        district,
        autoCreate: true,
    });
    if (!target) return null;

    const nik = target.nik;
    const identity = target.identity;
    const siteName = identity?.namaKdmp || '';
    const siteDesa = identity?.desa || village || '';
    const siteKec = identity?.kecamatan || district || '';

    const nextReason =
        action === 'approve'
            ? String(reviewNote || '').trim()
            : String(reviewNote || (action === 'reject' ? `Rejected ${photo.filename} in Inspector` : `Flagged ${photo.filename} for review`)).trim();

    db.prepare(
        `INSERT INTO kdmp_sites (
            nik_kdmp, nama_kdmp, desa, kecamatan, status, reason, last_validated_at, updated_at
        ) VALUES (?, ?, ?, ?, 'Pending', ?, ?, ?)
        ON CONFLICT(nik_kdmp) DO UPDATE SET
            nama_kdmp = CASE
                WHEN kdmp_sites.nama_kdmp = kdmp_sites.nik_kdmp AND excluded.nama_kdmp != '' THEN excluded.nama_kdmp
                ELSE kdmp_sites.nama_kdmp
            END,
            desa = COALESCE(NULLIF(excluded.desa, ''), kdmp_sites.desa),
            kecamatan = COALESCE(NULLIF(excluded.kecamatan, ''), kdmp_sites.kecamatan),
            reason = CASE WHEN excluded.reason != '' THEN excluded.reason ELSE kdmp_sites.reason END,
            last_validated_at = excluded.last_validated_at,
            updated_at = excluded.updated_at`
    ).run(nik, siteName || nik, siteDesa, siteKec, nextReason, now, now);

    const sourceKey = `${batch.batchId}::${photo.filename}`;
    const localPath = validatedFilePath || photo.filePath || '';
    const filename = localPath ? path.basename(localPath) : photo.filename;
    const nextReviewStatus = action === 'reject' ? 'rejected' : action === 'approve' ? 'validated' : 'needs_review';
    // Keep rejected WA photos in kdmp_photos (consistent with KDMP Detail Modal undo behavior)
    db.prepare(
        `INSERT INTO kdmp_photos (
            nik_kdmp, source, source_key, filename, local_path, drive_file_id, drive_url, mime_type, sort_order, review_status, created_at
        ) VALUES (?, 'whatsapp', ?, ?, ?, ?, ?, 'image/jpeg', 0, ?, ?)
        ON CONFLICT(nik_kdmp, source, source_key) DO UPDATE SET
            local_path = excluded.local_path,
            filename = excluded.filename,
            review_status = excluded.review_status`
    ).run(nik, sourceKey, filename, localPath, photo.driveFileId || '', photo.driveUrl || '', nextReviewStatus, photo.timestamp || now);

    // Invalidate stale collage whenever a photo decision changes
    db.prepare(
        "UPDATE kdmp_sites SET collage_local_path = '', collage_updated_at = NULL WHERE nik_kdmp = ?"
    ).run(nik);

    recalcSiteCountsInDb(db, nik);
    const autoRes = applyAutoStatusToSite(db, nik);
    const finalStatus = autoRes ? autoRes.status : 'Pending';
    const updatedSite = db.prepare('SELECT nama_kdmp, photo_count, reason FROM kdmp_sites WHERE nik_kdmp = ?').get(nik);
    db.prepare(
        `INSERT INTO kdmp_validation_logs (
            nik_kdmp, nama_kdmp, photo_count, status, reason, collage_drive_url, validated_at
        ) VALUES (?, ?, ?, ?, ?, '', ?)`
    ).run(
        nik,
        updatedSite?.nama_kdmp || nik,
        Number(updatedSite?.photo_count) || 0,
        finalStatus,
        nextReason || updatedSite?.reason || '',
        now
    );

    return { nikKdmp: nik, status: finalStatus, photoCount: Number(updatedSite?.photo_count) || 0 };
}

function linkBatchToKdmp(db, batch, nikKdmp, defaultDriveRoot) {
    if (!db || !batch || !nikKdmp) throw new Error('batch and nikKdmp are required.');
    const norm = normalizeNikKdmp(nikKdmp);
    const exists = db.prepare('SELECT nik_kdmp FROM kdmp_sites WHERE nik_kdmp = ?').get(norm);
    if (!exists) throw new Error(`KDMP "${norm}" not found in master list.`);

    const now = new Date().toISOString();
    const existsPhotoStmt = db.prepare(
        "SELECT 1 FROM kdmp_photos WHERE nik_kdmp = ? AND source = 'whatsapp' AND source_key = ?"
    );
    const insertPhoto = db.prepare(
        `INSERT INTO kdmp_photos (
            nik_kdmp, source, source_key, filename, local_path, drive_file_id, drive_url, mime_type, sort_order, created_at
        ) VALUES (?, 'whatsapp', ?, ?, ?, ?, ?, 'image/jpeg', ?, ?)
        ON CONFLICT(nik_kdmp, source, source_key) DO UPDATE SET
            local_path = excluded.local_path,
            filename = excluded.filename`
    );

    const photos = Array.isArray(batch.photos) ? batch.photos : [];
    const root = batch.outputRoot || defaultDriveRoot;
    let count = 0;
    let addedCount = 0;
    photos.forEach((p, idx) => {
        if (p.validationStatus === 'rejected') return;
        const localPath = p.validatedFilePath || p.filePath || path.join(root, batch.folderName, p.filename);
        const sourceKey = `${batch.batchId}::${p.filename}`;
        const isNewPhoto = !existsPhotoStmt.get(norm, sourceKey);
        insertPhoto.run(
            norm,
            sourceKey,
            p.validatedFilename || p.filename,
            localPath,
            p.driveFileId || '',
            p.driveUrl || '',
            idx,
            p.timestamp || now
        );
        if (isNewPhoto) addedCount += 1;
        count += 1;
    });

    recalcSiteCountsInDb(db, norm);
    const reopened = reopenSiteOnNewPhotos(db, norm, addedCount, now);
    if (!reopened) {
        applyAutoStatusToSite(db, norm, { respectManualValidation: true });
    }
    return { nikKdmp: norm, linkedPhotos: count, newPhotos: addedCount };
}

function upsertDriveFolderPhotos(db, folders) {
    if (!db || !Array.isArray(folders)) {
        return { matchedFolders: 0, createdSites: 0, indexedPhotos: 0 };
    }
    const now = new Date().toISOString();
    const siteIndex = buildSiteIndex(db);
    const selectExistsStmt = db.prepare('SELECT nik_kdmp FROM kdmp_sites WHERE nik_kdmp = ?');
    const ensureSite = db.prepare(
        `INSERT INTO kdmp_sites (
            nik_kdmp, nama_kdmp, desa, kecamatan, drive_folder_id, drive_folder_url, status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'Waiting', ?)
        ON CONFLICT(nik_kdmp) DO UPDATE SET
            nama_kdmp = CASE
                WHEN kdmp_sites.nama_kdmp = kdmp_sites.nik_kdmp AND excluded.nama_kdmp != '' THEN excluded.nama_kdmp
                ELSE kdmp_sites.nama_kdmp
            END,
            desa = COALESCE(NULLIF(kdmp_sites.desa, ''), excluded.desa),
            kecamatan = COALESCE(NULLIF(kdmp_sites.kecamatan, ''), excluded.kecamatan),
            drive_folder_id = COALESCE(NULLIF(excluded.drive_folder_id, ''), kdmp_sites.drive_folder_id),
            drive_folder_url = COALESCE(NULLIF(excluded.drive_folder_url, ''), kdmp_sites.drive_folder_url),
            updated_at = excluded.updated_at`
    );
    const existsPhotoStmt = db.prepare(
        "SELECT 1 FROM kdmp_photos WHERE nik_kdmp = ? AND source = 'drive' AND source_key = ?"
    );
    const insertPhoto = db.prepare(
        `INSERT INTO kdmp_photos (
            nik_kdmp, source, source_key, filename, local_path, drive_file_id, drive_url, mime_type, sort_order, created_at
        ) VALUES (?, 'drive', ?, ?, '', ?, ?, ?, ?, ?)
        ON CONFLICT(nik_kdmp, source, source_key) DO UPDATE SET
            filename = excluded.filename,
            drive_url = excluded.drive_url,
            mime_type = excluded.mime_type`
    );

    const touchedNiks = new Set();
    const newPhotoCounts = new Map();
    let matchedFolders = 0;
    let createdSites = 0;
    let indexedPhotos = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
        for (const folder of folders) {
            const photos = Array.isArray(folder.photos) ? folder.photos : [];
            if (photos.length === 0) continue;

            const identity = extractKdmpIdentity({ texts: [folder.folderName] });
            let nik = matchKdmpByText(db, { texts: [folder.folderName] }, siteIndex);
            if (!nik) {
                nik = identity?.nikKdmp || slugifyFolderToNik(folder.folderName);
                const existing = selectExistsStmt.get(nik);
                if (!existing) createdSites += 1;
            } else {
                matchedFolders += 1;
            }

            const siteName = identity?.namaKdmp || String(folder.folderName || nik).trim();
            const siteDesa = identity?.desa || '';
            const siteKec = identity?.kecamatan || '';

            ensureSite.run(
                nik,
                siteName,
                siteDesa,
                siteKec,
                String(folder.folderId || '').trim(),
                String(folder.folderUrl || '').trim(),
                now
            );
            addSiteToIndex(siteIndex, { nikKdmp: nik, namaKdmp: siteName, desa: siteDesa, kecamatan: siteKec });
            touchedNiks.add(nik);

            photos.forEach((p, idx) => {
                const fileId = String(p.fileId || '').trim();
                if (!fileId) return;
                const isNewPhoto = !existsPhotoStmt.get(nik, fileId);
                insertPhoto.run(
                    nik,
                    fileId,
                    String(p.name || `${fileId}.jpg`),
                    fileId,
                    String(p.url || `https://drive.google.com/file/d/${fileId}/view`),
                    String(p.mimeType || 'image/jpeg'),
                    idx,
                    now
                );
                if (isNewPhoto) {
                    newPhotoCounts.set(nik, (newPhotoCounts.get(nik) || 0) + 1);
                }
                indexedPhotos += 1;
            });
        }
        if (newPhotoCounts.size > 0) {
            const invalidateCollage = db.prepare(
                "UPDATE kdmp_sites SET collage_local_path = '', collage_updated_at = NULL WHERE nik_kdmp = ?"
            );
            for (const nik of newPhotoCounts.keys()) {
                invalidateCollage.run(nik);
            }
        }
        for (const nik of touchedNiks) {
            recalcSiteCountsInDb(db, nik);
            const addedCount = newPhotoCounts.get(nik) || 0;
            const reopened = reopenSiteOnNewPhotos(db, nik, addedCount, now);
            if (!reopened) {
                applyAutoStatusToSite(db, nik, { respectManualValidation: true });
            }
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }

    return { matchedFolders, createdSites, indexedPhotos, touchedCount: touchedNiks.size };
}

module.exports = {
    upgradeKdmpSiteNikInDb,
    syncWhatsAppBatchPhotosToKdmp,
    rebuildLegacyWhatsAppKdmpRows,
    syncSingleInspectorDecisionToKdmp,
    linkBatchToKdmp,
    upsertDriveFolderPhotos,
};
