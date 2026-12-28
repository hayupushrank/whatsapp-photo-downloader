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
        p.validation_error AS validationError,
        p.sop_category AS sopCategory,
        p.sop_confidence AS sopConfidence,
        p.sop_source AS sopSource,
        p.sop_reason AS sopReason,
        p.doc_audit_json AS docAuditJson,
        p.ocr_text AS ocrText,
        p.reviewed_at AS reviewedAt,
        p.review_note AS reviewNote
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

    let docAudit = null;
    if (r.docAuditJson) {
        try {
            docAudit = JSON.parse(r.docAuditJson);
        } catch {
            docAudit = null;
        }
    }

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
        sopCategory: r.sopCategory || '',
        sopConfidence:
            r.sopConfidence !== null && r.sopConfidence !== undefined ? Number(r.sopConfidence) : null,
        sopSource: r.sopSource || '',
        sopReason: r.sopReason || '',
        docAudit,
        ocrText: r.ocrText || '',
        reviewedAt: r.reviewedAt || null,
        reviewNote: r.reviewNote || '',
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

function queryInspectorPhotos(
    db,
    defaultDriveRoot,
    {
        status = 'all',
        group = '',
        batchId = '',
        validatedFolder = '',
        sopCategory = '',
        search = '',
        limit = 200,
        offset = 0,
    } = {}
) {
    if (!db) {
        return {
            total: 0,
            counts: {
                all: 0,
                pending: 0,
                needs_review: 0,
                rejected: 0,
                validated: 0,
                doc_warnings: 0,
                unreviewed: 0,
            },
            photos: [],
        };
    }

    const normGroup = String(group || '').trim();
    const normBatch = String(batchId || '').trim();
    const normValFolder = String(validatedFolder || '').trim();
    const normSop = String(sopCategory || '').trim();
    const normSearch = String(search || '').trim().toLowerCase();

    // Push scope filters directly into SQL so large DBs avoid full-table JS deserialization
    const scopeClauses = [];
    const scopeParams = [];

    if (normGroup) {
        scopeClauses.push("COALESCE(NULLIF(p.group_name, ''), b.group_name, '') = ?");
        scopeParams.push(normGroup);
    }
    if (normBatch) {
        scopeClauses.push('p.batch_id = ?');
        scopeParams.push(normBatch);
    }
    if (normValFolder) {
        scopeClauses.push('p.validated_folder = ?');
        scopeParams.push(normValFolder);
    }
    if (normSop) {
        if (normSop === 'unclassified') {
            scopeClauses.push("(p.sop_category IS NULL OR p.sop_category = '')");
        } else {
            scopeClauses.push('p.sop_category = ?');
            scopeParams.push(normSop);
        }
    }
    if (normSearch) {
        const likePattern = `%${normSearch}%`;
        scopeClauses.push(
            `(LOWER(COALESCE(p.filename, '')) LIKE ? OR LOWER(COALESCE(b.folder_name, '')) LIKE ? OR ` +
                `LOWER(COALESCE(NULLIF(p.group_name, ''), b.group_name, '')) LIKE ? OR ` +
                `LOWER(COALESCE(p.sender, '')) LIKE ? OR LOWER(COALESCE(p.sender_name, '')) LIKE ? OR ` +
                `LOWER(COALESCE(p.sender_number, '')) LIKE ? OR LOWER(COALESCE(p.district, '')) LIKE ? OR ` +
                `LOWER(COALESCE(p.village, '')) LIKE ? OR LOWER(COALESCE(p.validated_folder, '')) LIKE ? OR ` +
                `LOWER(COALESCE(p.caption, '')) LIKE ? OR LOWER(COALESCE(p.sop_category, '')) LIKE ? OR ` +
                `LOWER(COALESCE(p.review_note, '')) LIKE ?)`
        );
        for (let i = 0; i < 12; i += 1) scopeParams.push(likePattern);
    }

    const scopeWhere = scopeClauses.length > 0 ? `WHERE ${scopeClauses.join(' AND ')}` : '';
    const hasDocWarnExpr =
        "(p.doc_audit_json IS NOT NULL AND p.doc_audit_json != '' AND p.doc_audit_json LIKE '%\"issues\":[%' AND p.doc_audit_json NOT LIKE '%\"issues\":[]%')";

    // Single SQL aggregation for all 7 tab counts in the active scope
    const countRow = db
        .prepare(
            `SELECT
                COUNT(*) AS all_cnt,
                SUM(CASE WHEN p.validation_status = 'validated' THEN 1 ELSE 0 END) AS validated_cnt,
                SUM(CASE WHEN p.validation_status = 'needs_review' THEN 1 ELSE 0 END) AS needs_review_cnt,
                SUM(CASE WHEN p.validation_status = 'rejected' THEN 1 ELSE 0 END) AS rejected_cnt,
                SUM(CASE WHEN p.validation_status IS NULL OR p.validation_status = '' OR p.validation_status IN ('pending', 'error') THEN 1 ELSE 0 END) AS pending_cnt,
                SUM(CASE WHEN ${hasDocWarnExpr} THEN 1 ELSE 0 END) AS doc_warnings_cnt,
                SUM(CASE WHEN p.reviewed_at IS NULL OR p.reviewed_at = '' THEN 1 ELSE 0 END) AS unreviewed_cnt
             FROM photos p
             JOIN batches b ON b.batch_id = p.batch_id
             ${scopeWhere}`
        )
        .get(...scopeParams);

    const counts = {
        all: Number(countRow?.all_cnt) || 0,
        pending: Number(countRow?.pending_cnt) || 0,
        needs_review: Number(countRow?.needs_review_cnt) || 0,
        rejected: Number(countRow?.rejected_cnt) || 0,
        validated: Number(countRow?.validated_cnt) || 0,
        doc_warnings: Number(countRow?.doc_warnings_cnt) || 0,
        unreviewed: Number(countRow?.unreviewed_cnt) || 0,
    };

    const ALLOWED_STATUS_TOKENS = new Set([
        'pending',
        'needs_review',
        'rejected',
        'validated',
        'doc_warnings',
        'unreviewed',
    ]);
    const rawStatusTokens = String(status || 'all')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    const hasAllToken = rawStatusTokens.length === 0 || rawStatusTokens.includes('all');
    const uniqueStatusTokens = hasAllToken
        ? []
        : Array.from(new Set(rawStatusTokens.filter((tok) => ALLOWED_STATUS_TOKENS.has(tok))));

    const pageClauses = [...scopeClauses];
    const pageParams = [...scopeParams];

    if (uniqueStatusTokens.length > 0) {
        const statusParts = [];
        for (const tok of uniqueStatusTokens) {
            if (tok === 'doc_warnings') {
                statusParts.push(hasDocWarnExpr);
            } else if (tok === 'unreviewed') {
                statusParts.push("(p.reviewed_at IS NULL OR p.reviewed_at = '')");
            } else if (tok === 'pending') {
                statusParts.push(
                    "(p.validation_status IS NULL OR p.validation_status = '' OR p.validation_status IN ('pending', 'error'))"
                );
            } else {
                statusParts.push('p.validation_status = ?');
                pageParams.push(tok);
            }
        }
        if (statusParts.length > 0) {
            pageClauses.push(`(${statusParts.join(' OR ')})`);
        }
    }

    const pageWhere = pageClauses.length > 0 ? `WHERE ${pageClauses.join(' AND ')}` : '';
    const totalRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM photos p JOIN batches b ON b.batch_id = p.batch_id ${pageWhere}`)
        .get(...pageParams);
    const total = Number(totalRow?.cnt) || 0;

    // Allow internal bulk queries (e.g. reclassifyPending) up to 5000 without silent 500-item truncation
    const safeLimit = Math.max(1, Math.min(5000, Number(limit) || 200));
    const safeOffset = Math.max(0, Number(offset) || 0);

    const pageRows = db
        .prepare(
            `${PHOTO_JOIN_SELECT}
             ${pageWhere}
             ORDER BY COALESCE(NULLIF(p.timestamp, ''), p.downloaded_at) DESC, p.id DESC
             LIMIT ? OFFSET ?`
        )
        .all(...pageParams, safeLimit, safeOffset);

    const page = pageRows.map((r) => {
        const mapped = mapJoinedPhotoRow(r, defaultDriveRoot);
        const hasDocWarnings = Boolean(
            mapped.docAudit && Array.isArray(mapped.docAudit.issues) && mapped.docAudit.issues.length > 0
        );
        let imageUrl = `/api/batches/${encodeURIComponent(mapped.batchId)}/photos/${encodeURIComponent(mapped.filename)}`;
        if (mapped.validationStatus === 'rejected') {
            imageUrl = `/api/validation/folders/${encodeURIComponent(REJECTED_FOLDER_KEY)}/photos/${encodeURIComponent(mapped.validatedFilename || mapped.filename)}`;
        } else if (mapped.validatedFolder && mapped.validatedFolder !== REJECTED_FOLDER_KEY) {
            imageUrl = `/api/validation/folders/${encodeURIComponent(mapped.validatedFolder)}/photos/${encodeURIComponent(mapped.validatedFilename || mapped.filename)}`;
        }
        return {
            ...mapped,
            hasDocWarnings,
            imageUrl,
            thumbUrl: `${imageUrl}?thumb=1`,
        };
    });

    return {
        total,
        counts,
        photos: page,
    };
}

/**
 * Direct O(1)-indexed lookup for a single rejected photo by filename (eliminates N+1 full scans).
 */
function queryRejectedPhotoByFilename(db, defaultDriveRoot, filename) {
    if (!db || !filename) return null;
    const clean = path.basename(String(filename));
    const row = db
        .prepare(
            `${PHOTO_JOIN_SELECT}
             WHERE p.validation_status = 'rejected'
               AND (p.filename = ? OR p.validated_file_path LIKE ? OR p.file_path LIKE ?)
             ORDER BY p.id DESC
             LIMIT 1`
        )
        .get(clean, `%${clean}`, `%${clean}`);
    return row ? mapJoinedPhotoRow(row, defaultDriveRoot) : null;
}

module.exports = {
    PHOTO_JOIN_SELECT,
    mapJoinedPhotoRow,
    queryPhotosForSheetExport,
    queryPhotosForValidation,
    queryValidatedFolderPhotos,
    queryValidatedFolderSummaries,
    queryInspectorPhotos,
    queryRejectedPhotoByFilename,
    getCachedGeocode,
    saveCachedGeocode,
};
