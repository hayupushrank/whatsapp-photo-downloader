const { normalizeNikKdmp, normalizeKdmpStatus } = require('./normalize');
const { getKdmpDetail } = require('./queries');

function recalcSiteCountsInDb(db, nikKdmp) {
    const row = db
        .prepare(
            `SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN source = 'whatsapp' THEN 1 ELSE 0 END) AS wa_cnt,
                SUM(CASE WHEN source = 'drive' THEN 1 ELSE 0 END) AS drive_cnt
             FROM kdmp_photos
             WHERE nik_kdmp = ?`
        )
        .get(nikKdmp);
    db.prepare(
        `UPDATE kdmp_sites
         SET photo_count = ?, wa_photo_count = ?, drive_photo_count = ?, updated_at = ?
         WHERE nik_kdmp = ?`
    ).run(
        Number(row?.total) || 0,
        Number(row?.wa_cnt) || 0,
        Number(row?.drive_cnt) || 0,
        new Date().toISOString(),
        nikKdmp
    );
}

/**
 * Bulk upsert master KDMP records inside one SQLite transaction, preserving
 * existing verification status, reason, photo counts, sort_order, and collage URLs.
 */
function upsertKdmpMasterRows(db, rows) {
    if (!db || !Array.isArray(rows) || rows.length === 0) {
        return { inserted: 0, updated: 0, skipped: 0 };
    }
    const now = new Date().toISOString();
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    const selectStmt = db.prepare('SELECT nik_kdmp FROM kdmp_sites WHERE nik_kdmp = ?');
    const insertStmt = db.prepare(
        `INSERT INTO kdmp_sites (
            nik_kdmp, nama_kdmp, desa, kecamatan, kabupaten, provinsi,
            drive_folder_id, drive_folder_url, status, reason, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updateStmt = db.prepare(
        `UPDATE kdmp_sites
         SET nama_kdmp = COALESCE(NULLIF(?, ''), nama_kdmp),
             desa = COALESCE(NULLIF(?, ''), desa),
             kecamatan = COALESCE(NULLIF(?, ''), kecamatan),
             kabupaten = COALESCE(NULLIF(?, ''), kabupaten),
             provinsi = COALESCE(NULLIF(?, ''), provinsi),
             drive_folder_id = COALESCE(NULLIF(?, ''), drive_folder_id),
             drive_folder_url = COALESCE(NULLIF(?, ''), drive_folder_url),
             updated_at = ?
         WHERE nik_kdmp = ?`
    );

    db.exec('BEGIN IMMEDIATE');
    try {
        for (const raw of rows) {
            const nik = normalizeNikKdmp(raw?.nikKdmp);
            if (!nik) {
                skipped += 1;
                continue;
            }
            const exists = selectStmt.get(nik);
            const nama = String(raw.namaKdmp || '').trim();
            const desa = String(raw.desa || '').trim();
            const kecamatan = String(raw.kecamatan || '').trim();
            const kabupaten = String(raw.kabupaten || '').trim();
            const provinsi = String(raw.provinsi || '').trim();
            const folderId = String(raw.driveFolderId || '').trim();
            const folderUrl = String(raw.driveFolderUrl || '').trim();
            if (exists) {
                updateStmt.run(nama, desa, kecamatan, kabupaten, provinsi, folderId, folderUrl, now, nik);
                updated += 1;
            } else {
                insertStmt.run(
                    nik,
                    nama || nik,
                    desa,
                    kecamatan,
                    kabupaten,
                    provinsi,
                    folderId,
                    folderUrl,
                    normalizeKdmpStatus(raw.status),
                    String(raw.reason || '').trim(),
                    now
                );
                inserted += 1;
            }
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }

    return { inserted, updated, skipped };
}

function recordKdmpValidation(db, { nikKdmp, status, reason = '', collageLocalPath = null }) {
    if (!db || !nikKdmp) throw new Error('nikKdmp is required.');
    const norm = normalizeNikKdmp(nikKdmp);
    const site = db.prepare('SELECT * FROM kdmp_sites WHERE nik_kdmp = ?').get(norm);
    if (!site) throw new Error(`KDMP "${norm}" not found.`);

    const nextStatus = normalizeKdmpStatus(status);
    const nextReason = String(reason || '').trim();
    const now = new Date().toISOString();

    db.prepare(
        `UPDATE kdmp_sites
         SET status = ?,
             reason = ?,
             collage_local_path = COALESCE(?, collage_local_path),
             collage_updated_at = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE collage_updated_at END,
             last_validated_at = ?,
             updated_at = ?
         WHERE nik_kdmp = ?`
    ).run(
        nextStatus,
        nextReason,
        collageLocalPath,
        collageLocalPath,
        collageLocalPath,
        now,
        now,
        now,
        norm
    );

    const logRes = db
        .prepare(
            `INSERT INTO kdmp_validation_logs (
                nik_kdmp, nama_kdmp, photo_count, status, reason, collage_drive_url, validated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
            norm,
            site.nama_kdmp || norm,
            Number(site.photo_count) || 0,
            nextStatus,
            nextReason,
            site.collage_drive_url || '',
            now
        );

    return {
        detail: getKdmpDetail(db, norm),
        logId: Number(logRes.lastInsertRowid),
    };
}

function updateSiteCollageMeta(db, nikKdmp, { collageLocalPath = null, collageDriveUrl = null, collageDriveId = null } = {}) {
    if (!db || !nikKdmp) return;
    const norm = normalizeNikKdmp(nikKdmp);
    const now = new Date().toISOString();
    db.prepare(
        `UPDATE kdmp_sites
         SET collage_local_path = COALESCE(NULLIF(?, ''), collage_local_path),
             collage_drive_url = COALESCE(NULLIF(?, ''), collage_drive_url),
             collage_drive_id = COALESCE(NULLIF(?, ''), collage_drive_id),
             collage_updated_at = ?,
             updated_at = ?
         WHERE nik_kdmp = ?`
    ).run(collageLocalPath || '', collageDriveUrl || '', collageDriveId || '', now, now, norm);
}

/**
 * Persist manual drag-to-reorder row positions inside `kdmp_sites.sort_order`.
 */
function reorderKdmpSites(db, orderedNiks = [], offset = 0) {
    if (!db || !Array.isArray(orderedNiks) || orderedNiks.length === 0) {
        return { updated: 0 };
    }
    const base = Math.max(0, Number(offset) || 0);
    const stmt = db.prepare('UPDATE kdmp_sites SET sort_order = ? WHERE nik_kdmp = ?');
    let updated = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
        orderedNiks.forEach((rawNik, idx) => {
            const norm = normalizeNikKdmp(rawNik);
            if (!norm) return;
            const res = stmt.run(base + idx + 1, norm);
            updated += Number(res.changes) || 0;
        });
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }

    return { updated };
}

function getKdmpExportRows(db, { nikKdmps = null, onlyValidated = false } = {}) {
    if (!db) return { sites: [], logs: [] };
    const { mapSiteRow } = require('./queries');
    const clauses = [];
    const params = [];
    if (Array.isArray(nikKdmps) && nikKdmps.length > 0) {
        const cleaned = nikKdmps.map(normalizeNikKdmp).filter(Boolean);
        if (cleaned.length > 0) {
            clauses.push(`nik_kdmp IN (${cleaned.map(() => '?').join(', ')})`);
            params.push(...cleaned);
        }
    } else if (onlyValidated) {
        clauses.push("(status != 'Waiting' OR last_validated_at IS NOT NULL)");
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const sites = db.prepare(`SELECT * FROM kdmp_sites ${where} ORDER BY nik_kdmp ASC`).all(...params).map(mapSiteRow);

    const logWhere =
        Array.isArray(nikKdmps) && nikKdmps.length > 0
            ? `WHERE exported_at IS NULL AND nik_kdmp IN (${nikKdmps.map(() => '?').join(', ')})`
            : 'WHERE exported_at IS NULL';
    const logParams = Array.isArray(nikKdmps) && nikKdmps.length > 0 ? nikKdmps.map(normalizeNikKdmp) : [];
    const logs = db
        .prepare(
            `SELECT id, nik_kdmp AS nikKdmp, nama_kdmp AS namaKdmp, photo_count AS photoCount, status, reason, collage_drive_url AS collageDriveUrl, validated_at AS validatedAt
             FROM kdmp_validation_logs ${logWhere} ORDER BY id ASC`
        )
        .all(...logParams);

    return { sites, logs };
}

function markKdmpExported(db, { exportedNiks = [], collageUpdates = [], exportedLogIds = [] } = {}) {
    if (!db) return;
    const now = new Date().toISOString();
    const updateCollage = db.prepare(
        `UPDATE kdmp_sites
         SET collage_drive_url = COALESCE(NULLIF(?, ''), collage_drive_url),
             collage_drive_id = COALESCE(NULLIF(?, ''), collage_drive_id),
             last_exported_at = ?
         WHERE nik_kdmp = ?`
    );
    const updateExported = db.prepare('UPDATE kdmp_sites SET last_exported_at = ? WHERE nik_kdmp = ?');
    const updateLog = db.prepare(
        `UPDATE kdmp_validation_logs
         SET exported_at = ?, collage_drive_url = COALESCE(NULLIF(?, ''), collage_drive_url)
         WHERE id = ?`
    );
    const collageMap = new Map(collageUpdates.map((u) => [u.nikKdmp, u]));

    db.exec('BEGIN IMMEDIATE');
    try {
        for (const u of collageUpdates) {
            updateCollage.run(u.driveUrl || '', u.driveId || '', now, u.nikKdmp);
        }
        for (const nik of exportedNiks) {
            updateExported.run(now, nik);
        }
        for (const item of exportedLogIds) {
            const c = collageMap.get(item.nikKdmp);
            updateLog.run(now, c?.driveUrl || '', item.id);
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
}

function updateKdmpSite(db, currentNik, patch = {}) {
    if (!db || !currentNik) throw new Error('NIK KDMP is required.');
    const oldNorm = normalizeNikKdmp(currentNik);
    const existing = db.prepare('SELECT * FROM kdmp_sites WHERE nik_kdmp = ?').get(oldNorm);
    if (!existing) throw new Error(`KDMP "${oldNorm}" not found.`);

    const nextNik =
        patch.nikKdmp !== undefined && String(patch.nikKdmp).trim() !== ''
            ? normalizeNikKdmp(patch.nikKdmp)
            : oldNorm;
    if (!nextNik) throw new Error('NIK KDMP cannot be empty.');

    const renamed = nextNik !== oldNorm;
    if (renamed) {
        const collision = db.prepare('SELECT nik_kdmp FROM kdmp_sites WHERE nik_kdmp = ?').get(nextNik);
        if (collision) {
            throw new Error(`A KDMP record with NIK "${nextNik}" already exists.`);
        }
    }

    const nextNama = patch.namaKdmp !== undefined ? String(patch.namaKdmp).trim() : existing.nama_kdmp;
    const nextDesa = patch.desa !== undefined ? String(patch.desa).trim() : existing.desa;
    const nextKec = patch.kecamatan !== undefined ? String(patch.kecamatan).trim() : existing.kecamatan;
    const nextKab = patch.kabupaten !== undefined ? String(patch.kabupaten).trim() : existing.kabupaten;
    const nextProv = patch.provinsi !== undefined ? String(patch.provinsi).trim() : existing.provinsi;
    const nextDriveUrl =
        patch.driveFolderUrl !== undefined ? String(patch.driveFolderUrl).trim() : existing.drive_folder_url;
    const nextDriveId =
        patch.driveFolderId !== undefined ? String(patch.driveFolderId).trim() : existing.drive_folder_id;
    const nextStatus = patch.status !== undefined ? normalizeKdmpStatus(patch.status) : normalizeKdmpStatus(existing.status);
    const nextReason = patch.reason !== undefined ? String(patch.reason).trim() : existing.reason;
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
        if (renamed) {
            db.prepare(
                `INSERT INTO kdmp_sites (
                    nik_kdmp, nama_kdmp, desa, kecamatan, kabupaten, provinsi,
                    drive_folder_id, drive_folder_url, status, reason,
                    photo_count, wa_photo_count, drive_photo_count,
                    collage_local_path, collage_drive_url, collage_drive_id, collage_updated_at,
                    last_validated_at, last_exported_at, sort_order, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
                nextNik,
                nextNama || nextNik,
                nextDesa,
                nextKec,
                nextKab,
                nextProv,
                nextDriveId,
                nextDriveUrl,
                nextStatus,
                nextReason,
                Number(existing.photo_count) || 0,
                Number(existing.wa_photo_count) || 0,
                Number(existing.drive_photo_count) || 0,
                existing.collage_local_path || '',
                existing.collage_drive_url || '',
                existing.collage_drive_id || '',
                existing.collage_updated_at || null,
                existing.last_validated_at || null,
                existing.last_exported_at || null,
                Number(existing.sort_order) || 0,
                now
            );
            db.prepare('UPDATE kdmp_photos SET nik_kdmp = ? WHERE nik_kdmp = ?').run(nextNik, oldNorm);
            db.prepare('UPDATE kdmp_validation_logs SET nik_kdmp = ?, nama_kdmp = ? WHERE nik_kdmp = ?').run(
                nextNik,
                nextNama || nextNik,
                oldNorm
            );
            db.prepare('DELETE FROM kdmp_sites WHERE nik_kdmp = ?').run(oldNorm);
            recalcSiteCountsInDb(db, nextNik);
        } else {
            db.prepare(
                `UPDATE kdmp_sites
                 SET nama_kdmp = ?, desa = ?, kecamatan = ?, kabupaten = ?, provinsi = ?,
                     drive_folder_id = ?, drive_folder_url = ?, status = ?, reason = ?, updated_at = ?
                 WHERE nik_kdmp = ?`
            ).run(
                nextNama || oldNorm,
                nextDesa,
                nextKec,
                nextKab,
                nextProv,
                nextDriveId,
                nextDriveUrl,
                nextStatus,
                nextReason,
                now,
                oldNorm
            );
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }

    const detail = getKdmpDetail(db, nextNik);
    return {
        ...detail,
        previousNik: oldNorm,
        nikKdmp: nextNik,
        renamed,
    };
}

function deleteKdmpSite(db, nikKdmp) {
    if (!db || !nikKdmp) throw new Error('NIK KDMP is required.');
    const norm = normalizeNikKdmp(nikKdmp);
    const existing = db
        .prepare('SELECT nik_kdmp, nama_kdmp, collage_local_path FROM kdmp_sites WHERE nik_kdmp = ?')
        .get(norm);
    if (!existing) throw new Error(`KDMP "${norm}" not found.`);

    db.exec('BEGIN IMMEDIATE');
    try {
        db.prepare('DELETE FROM kdmp_photos WHERE nik_kdmp = ?').run(norm);
        db.prepare('DELETE FROM kdmp_validation_logs WHERE nik_kdmp = ?').run(norm);
        db.prepare('DELETE FROM kdmp_sites WHERE nik_kdmp = ?').run(norm);
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }

    return {
        deleted: true,
        nikKdmp: norm,
        namaKdmp: existing.nama_kdmp || norm,
        collageLocalPath: existing.collage_local_path || '',
    };
}

module.exports = {
    recalcSiteCountsInDb,
    upsertKdmpMasterRows,
    recordKdmpValidation,
    updateSiteCollageMeta,
    updateKdmpSite,
    deleteKdmpSite,
    reorderKdmpSites,
    getKdmpExportRows,
    markKdmpExported,
};
