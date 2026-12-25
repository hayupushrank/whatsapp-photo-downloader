const path = require('path');
const { NEEDS_REVIEW_FOLDER, REJECTED_FOLDER_KEY } = require('../services/photoValidator');
const { makePhotoRowKey } = require('./defaults');

/**
 * Shared SELECT column projection for `photos p JOIN batches b` queries,
 * eliminating repeated 30-column SELECT definitions across Sheets, Validation, and Folder views.
 */
const PHOTO_JOIN_SELECT = `
    SELECT
        p.batch_id AS batchId,
        b.folder_name AS folderName,
        b.group_name AS batchGroupName,
        b.output_root AS outputRoot,
        p.group_name AS photoGroupName,
        p.filename,
        p.file_path AS filePath,
        p.sender,
        p.sender_name AS senderName,
        p.sender_number AS senderNumber,
        p.timestamp,
        p.downloaded_at AS downloadedAt,
        p.caption,
        p.sha256,
        p.is_duplicate AS isDuplicate,
        p.drive_url AS driveUrl,
        p.drive_file_id AS driveFileId,
        p.sheet_exported_at AS sheetExportedAt,
        p.sheet_row_key AS sheetRowKey,
        p.validation_status AS validationStatus,
        p.validated_at AS validatedAt,
        p.validated_folder AS validatedFolder,
        p.validated_file_path AS validatedFilePath,
        p.photo_lat AS photoLat,
        p.photo_lng AS photoLng,
        p.photo_accuracy_m AS photoAccuracyM,
        p.photo_captured_at AS photoCapturedAt,
        p.district,
        p.village,
        p.regency,
        p.province,
        p.validation_source AS validationSource,
        p.validation_error AS validationError
    FROM photos p
    JOIN batches b ON b.batch_id = p.batch_id
`;

function mapJoinedPhotoRow(r, defaultDriveRoot) {
    const effectiveRoot = path.resolve(r.outputRoot || defaultDriveRoot);
    const fullFilePath = r.filePath || path.resolve(effectiveRoot, r.folderName, r.filename);
    const fullFolderPath = path.resolve(effectiveRoot, r.folderName);

    let relativeFolderParts = [r.folderName];
    const relFromRoot = path.relative(defaultDriveRoot, fullFolderPath);
    if (relFromRoot && !relFromRoot.startsWith('..') && !path.isAbsolute(relFromRoot)) {
        relativeFolderParts = relFromRoot.split(path.sep).filter(Boolean);
    }

    const lat = r.photoLat !== null && r.photoLat !== undefined ? Number(r.photoLat) : null;
    const lng = r.photoLng !== null && r.photoLng !== undefined ? Number(r.photoLng) : null;

    return {
        photoKey: r.sheetRowKey || makePhotoRowKey(r.batchId, r.filename),
        batchId: r.batchId,
        folderName: r.folderName,
        groupName: r.photoGroupName || r.batchGroupName || '',
        relativeFolderParts,
        filename: r.filename,
        validatedFilename: r.validatedFilePath ? path.basename(r.validatedFilePath) : r.filename,
        filePath: fullFilePath,
        sender: r.sender || '',
        senderName: r.senderName || '',
        senderNumber: r.senderNumber || '',
        timestamp: r.timestamp || '',
        downloadedAt: r.downloadedAt || '',
        caption: r.caption || '',
        sha256: r.sha256 || '',
        isDuplicate: Boolean(r.isDuplicate),
        driveUrl: r.driveUrl || '',
        driveFileId: r.driveFileId || '',
        sheetExportedAt: r.sheetExportedAt || null,
        validationStatus: r.validationStatus || 'pending',
        validatedAt: r.validatedAt || '',
        validatedFolder: r.validatedFolder || '',
        validatedFilePath: r.validatedFilePath || '',
        photoLat: lat,
        photoLng: lng,
        photoAccuracyM:
            r.photoAccuracyM !== null && r.photoAccuracyM !== undefined ? Number(r.photoAccuracyM) : null,
        coordinates: lat !== null && lng !== null ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : '',
        photoCapturedAt: r.photoCapturedAt || null,
        district: r.district || '',
        village: r.village || '',
        regency: r.regency || '',
        province: r.province || '',
        validationSource: r.validationSource || '',
        validationError: r.validationError || '',
    };
}

function queryPhotosForSheetExport(
    db,
    defaultDriveRoot,
    { batchIds = null, includeAlreadyExported = false, onlyMissingDriveUrl = false, includeRejected = false } = {}
) {
    if (!db) return [];
    const where = [];
    const params = [];

    if (!includeRejected) {
        where.push(`(p.validation_status IS NULL OR p.validation_status != 'rejected')`);
    }
    if (Array.isArray(batchIds) && batchIds.length > 0) {
        where.push(`p.batch_id IN (${batchIds.map(() => '?').join(', ')})`);
        params.push(...batchIds);
    }
    if (onlyMissingDriveUrl) {
        where.push(`(p.drive_url IS NULL OR p.drive_url = '')`);
    } else if (!includeAlreadyExported) {
        where.push(`(p.sheet_exported_at IS NULL OR p.sheet_exported_at = '')`);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db
        .prepare(`${PHOTO_JOIN_SELECT} ${whereClause} ORDER BY p.timestamp ASC, p.id ASC`)
        .all(...params);
    return rows.map((r) => mapJoinedPhotoRow(r, defaultDriveRoot));
}

function queryPhotosForValidation(db, defaultDriveRoot, { batchIds = null, includeAlreadyValidated = false, onlyNeedsReview = false, specificPhoto = null } = {}) {
    if (!db) return [];
    const where = [];
    const params = [];

    if (specificPhoto && specificPhoto.batchId && specificPhoto.filename) {
        where.push('p.batch_id = ? AND p.filename = ?');
        params.push(specificPhoto.batchId, specificPhoto.filename);
    } else {
        if (Array.isArray(batchIds) && batchIds.length > 0) {
            where.push(`p.batch_id IN (${batchIds.map(() => '?').join(', ')})`);
            params.push(...batchIds);
        }
        if (onlyNeedsReview) {
            where.push(`p.validation_status IN ('needs_review', 'error')`);
        } else if (!includeAlreadyValidated) {
            where.push(`(p.validation_status IS NULL OR p.validation_status = '' OR p.validation_status IN ('pending', 'error'))`);
        }
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db
        .prepare(`${PHOTO_JOIN_SELECT} ${whereClause} ORDER BY p.timestamp ASC, p.id ASC`)
        .all(...params);
    return rows.map((r) => mapJoinedPhotoRow(r, defaultDriveRoot));
}

function queryValidatedFolderPhotos(db, defaultDriveRoot, folderName) {
    if (!db || !folderName) return [];
    const rows = db
        .prepare(`${PHOTO_JOIN_SELECT} WHERE p.validated_folder = ? ORDER BY p.timestamp ASC, p.id ASC`)
        .all(folderName);
    return rows.map((r) => mapJoinedPhotoRow(r, defaultDriveRoot));
}

function queryValidatedFolderSummaries(db) {
    if (!db) return [];
    const rows = db
        .prepare(
            `SELECT
                p.validated_folder AS folderName,
                p.district,
                p.village,
                p.regency,
                p.province,
                p.photo_lat AS photoLat,
                p.photo_lng AS photoLng,
                p.group_name AS photoGroupName,
                b.group_name AS batchGroupName,
                p.sender,
                p.sender_name AS senderName,
                p.sender_number AS senderNumber,
                p.validated_at AS validatedAt
             FROM photos p
             JOIN batches b ON b.batch_id = p.batch_id
             WHERE p.validated_folder IS NOT NULL AND p.validated_folder != ''
             ORDER BY p.validated_at DESC`
        )
        .all();

    const map = new Map();
    for (const r of rows) {
        let entry = map.get(r.folderName);
        if (!entry) {
            const folderStatus =
                r.folderName === REJECTED_FOLDER_KEY
                    ? 'rejected'
                    : r.folderName === NEEDS_REVIEW_FOLDER
                      ? 'needs_review'
                      : 'validated';
            entry = {
                folderName: r.folderName,
                status: folderStatus,
                district: r.district || '',
                village: r.village || '',
                regency: r.regency || '',
                province: r.province || '',
                photoCount: 0,
                latSum: 0,
                lngSum: 0,
                coordCount: 0,
                groups: new Set(),
                senders: new Set(),
                lastValidatedAt: r.validatedAt || '',
            };
            map.set(r.folderName, entry);
        }
        entry.photoCount += 1;
        if (!entry.district && r.district) entry.district = r.district;
        if (!entry.village && r.village) entry.village = r.village;
        if (!entry.regency && r.regency) entry.regency = r.regency;
        if (!entry.province && r.province) entry.province = r.province;
        if (
            r.photoLat !== null &&
            r.photoLat !== undefined &&
            r.photoLng !== null &&
            r.photoLng !== undefined &&
            Number.isFinite(Number(r.photoLat)) &&
            Number.isFinite(Number(r.photoLng))
        ) {
            entry.latSum += Number(r.photoLat);
            entry.lngSum += Number(r.photoLng);
            entry.coordCount += 1;
        }
        const g = r.photoGroupName || r.batchGroupName || '';
        if (g) entry.groups.add(g);
        const s = r.senderName || r.senderNumber || r.sender || '';
        if (s) entry.senders.add(s);
        if (r.validatedAt && r.validatedAt > entry.lastValidatedAt) {
            entry.lastValidatedAt = r.validatedAt;
        }
    }

    return Array.from(map.values()).map((e) => {
        const avgLat = e.coordCount > 0 ? Number((e.latSum / e.coordCount).toFixed(6)) : null;
        const avgLng = e.coordCount > 0 ? Number((e.lngSum / e.coordCount).toFixed(6)) : null;
        return {
            folderName: e.folderName,
            status: e.status,
            district: e.district,
            village: e.village,
            regency: e.regency,
            province: e.province,
            photoCount: e.photoCount,
            lat: avgLat,
            lng: avgLng,
            coordinates:
                avgLat !== null && avgLng !== null ? `${avgLat.toFixed(6)}, ${avgLng.toFixed(6)}` : '',
            groups: Array.from(e.groups),
            senders: Array.from(e.senders),
            lastValidatedAt: e.lastValidatedAt,
        };
    });
}

function getCachedGeocode(db, coordKey) {
    if (!db || !coordKey) return null;
    const r = db.prepare('SELECT * FROM geocode_cache WHERE coord_key = ?').get(coordKey);
    if (!r) return null;
    return {
        coordKey: r.coord_key,
        lat: Number(r.lat),
        lng: Number(r.lng),
        district: r.district || '',
        village: r.village || '',
        regency: r.regency || '',
        province: r.province || '',
        displayName: r.display_name || '',
        provider: r.provider || '',
        cachedAt: r.cached_at || '',
    };
}

function saveCachedGeocode(db, { coordKey, lat, lng, district, village, regency, province, displayName, provider }) {
    if (!db || !coordKey) return;
    db.prepare(
        `INSERT OR REPLACE INTO geocode_cache (
            coord_key, lat, lng, district, village, regency, province, display_name, provider, cached_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
        coordKey,
        Number(lat) || 0,
        Number(lng) || 0,
        String(district || ''),
        String(village || ''),
        String(regency || ''),
        String(province || ''),
        String(displayName || ''),
        String(provider || ''),
        new Date().toISOString()
    );
}

module.exports = {
    PHOTO_JOIN_SELECT,
    mapJoinedPhotoRow,
    queryPhotosForSheetExport,
    queryPhotosForValidation,
    queryValidatedFolderPhotos,
    queryValidatedFolderSummaries,
    getCachedGeocode,
    saveCachedGeocode,
};
