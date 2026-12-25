const path = require('path');
const { NEEDS_REVIEW_FOLDER, REJECTED_FOLDER_KEY } = require('../services/photoValidator');

function parseRangeCutoffIso(range, now = new Date()) {
    const r = String(range || 'all').trim().toLowerCase();
    if (r === '7d') {
        return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    }
    if (r === '30d') {
        return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    }
    return null;
}

function toDayKey(iso) {
    const s = String(iso || '').trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
}

function escapeCsvCell(value) {
    const str = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

/**
 * Aggregate full Dashboard analytics directly from SQLite (`photos`, `batches`, `groups`, `stats`).
 */
function queryDashboardStats(
    db,
    {
        range = 'all',
        group = '',
        filteredSkippedTotal = 0,
        now = new Date(),
    } = {}
) {
    const normalizedRange = ['7d', '30d', 'all'].includes(String(range || '').toLowerCase())
        ? String(range).toLowerCase()
        : 'all';
    const selectedGroup = String(group || '').trim();
    const cutoffIso = parseRangeCutoffIso(normalizedRange, now);

    if (!db) {
        return {
            filters: { range: normalizedRange, group: selectedGroup },
            availableGroups: [],
            summary: {
                totalPhotos: 0,
                totalBatches: 0,
                validatedCount: 0,
                pendingCount: 0,
                needsReviewCount: 0,
                rejectedCount: 0,
                errorCount: 0,
                validatedRatePct: 0,
                districtsCount: 0,
                villagesCount: 0,
                uniqueSenders: 0,
                exportedCount: 0,
                driveUrlCount: 0,
                sheetsRatePct: 0,
                duplicatesCount: 0,
                filteredSkipped: Number(filteredSkippedTotal) || 0,
            },
            dailyActivity: [],
            validationBreakdown: { validated: 0, pending: 0, needsReview: 0, rejected: 0, error: 0 },
            sheetsBreakdown: { withDriveUrl: 0, exportedLocalOnly: 0, notExported: 0 },
            byDistrict: [],
            byVillage: [],
            byGroup: [],
            topSenders: [],
            mapClusters: [],
        };
    }

    // Collect distinct WhatsApp groups across configured groups, batches, and photos
    const groupSet = new Set();
    for (const r of db.prepare(`SELECT name FROM groups WHERE name IS NOT NULL AND TRIM(name) != ''`).all()) {
        groupSet.add(r.name.trim());
    }
    for (const r of db.prepare(`SELECT DISTINCT group_name FROM batches WHERE group_name IS NOT NULL AND TRIM(group_name) != ''`).all()) {
        groupSet.add(r.group_name.trim());
    }
    for (const r of db.prepare(`SELECT DISTINCT group_name FROM photos WHERE group_name IS NOT NULL AND TRIM(group_name) != ''`).all()) {
        groupSet.add(r.group_name.trim());
    }
    const availableGroups = Array.from(groupSet).sort((a, b) => a.localeCompare(b));

    const where = [];
    const params = [];

    if (selectedGroup) {
        where.push(`COALESCE(NULLIF(TRIM(p.group_name), ''), TRIM(b.group_name)) = ?`);
        params.push(selectedGroup);
    }
    if (cutoffIso) {
        where.push(`COALESCE(NULLIF(p.timestamp, ''), NULLIF(p.downloaded_at, ''), b.last_timestamp) >= ?`);
        params.push(cutoffIso);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db
        .prepare(
            `SELECT
                p.batch_id AS batchId,
                b.folder_name AS batchFolderName,
                COALESCE(NULLIF(TRIM(p.group_name), ''), TRIM(b.group_name), '') AS groupName,
                p.filename,
                p.sender,
                p.sender_name AS senderName,
                p.sender_number AS senderNumber,
                p.timestamp,
                p.downloaded_at AS downloadedAt,
                p.is_duplicate AS isDuplicate,
                p.drive_url AS driveUrl,
                p.sheet_exported_at AS sheetExportedAt,
                p.validation_status AS validationStatus,
                p.validated_at AS validatedAt,
                p.validated_folder AS validatedFolder,
                p.validated_file_path AS validatedFilePath,
                p.photo_lat AS photoLat,
                p.photo_lng AS photoLng,
                p.district,
                p.village,
                p.regency,
                p.province
             FROM photos p
             JOIN batches b ON b.batch_id = p.batch_id
             ${whereClause}
             ORDER BY COALESCE(NULLIF(p.timestamp, ''), p.downloaded_at) ASC, p.id ASC`
        )
        .all(...params);

    const batchIds = new Set();
    const senderSet = new Set();
    const districtSet = new Set();
    const villageKeySet = new Set();

    let validatedCount = 0;
    let pendingCount = 0;
    let needsReviewCount = 0;
    let rejectedCount = 0;
    let errorCount = 0;
    let withDriveUrl = 0;
    let exportedLocalOnly = 0;
    let notExported = 0;
    let duplicatesCount = 0;

    const dailyMap = new Map();
    const districtMap = new Map();
    const villageMap = new Map();
    const groupMap = new Map();
    const senderMap = new Map();
    const clusterMap = new Map();

    const ensureDay = (dayKey) => {
        if (!dayKey) return null;
        let rec = dailyMap.get(dayKey);
        if (!rec) {
            rec = { date: dayKey, uploaded: 0, downloaded: 0, validated: 0 };
            dailyMap.set(dayKey, rec);
        }
        return rec;
    };

    for (const r of rows) {
        batchIds.add(r.batchId);
        if (r.isDuplicate) duplicatesCount += 1;

        const status = r.validationStatus || 'pending';
        if (status === 'validated') validatedCount += 1;
        else if (status === 'needs_review') needsReviewCount += 1;
        else if (status === 'rejected') rejectedCount += 1;
        else if (status === 'error') errorCount += 1;
        else pendingCount += 1;

        const hasDrive = Boolean(r.driveUrl && String(r.driveUrl).trim());
        const hasSheet = Boolean(r.sheetExportedAt && String(r.sheetExportedAt).trim());
        if (hasDrive) withDriveUrl += 1;
        else if (hasSheet) exportedLocalOnly += 1;
        else notExported += 1;

        // Daily time-series buckets
        const uploadDay = toDayKey(r.timestamp);
        if (uploadDay) ensureDay(uploadDay).uploaded += 1;
        const downloadDay = toDayKey(r.downloadedAt || r.timestamp);
        if (downloadDay) ensureDay(downloadDay).downloaded += 1;
        if (status === 'validated') {
            const valDay = toDayKey(r.validatedAt);
            if (valDay) ensureDay(valDay).validated += 1;
        }

        // Group breakdown
        const gLabel = r.groupName || '(Ungrouped)';
        let gRec = groupMap.get(gLabel);
        if (!gRec) {
            gRec = { groupName: gLabel, photoCount: 0, batchIds: new Set(), validatedCount: 0 };
            groupMap.set(gLabel, gRec);
        }
        gRec.photoCount += 1;
        gRec.batchIds.add(r.batchId);
        if (status === 'validated') gRec.validatedCount += 1;

        // Sender breakdown
        const senderKey = (r.senderNumber || r.sender || r.senderName || 'Unknown').trim();
        if (senderKey) {
            senderSet.add(senderKey);
            let sRec = senderMap.get(senderKey);
            if (!sRec) {
                sRec = {
                    sender: senderKey,
                    senderName: r.senderName || '',
                    senderNumber: r.senderNumber || '',
                    photoCount: 0,
                    validatedCount: 0,
                };
                senderMap.set(senderKey, sRec);
            }
            if (!sRec.senderName && r.senderName) sRec.senderName = r.senderName;
            if (!sRec.senderNumber && r.senderNumber) sRec.senderNumber = r.senderNumber;
            sRec.photoCount += 1;
            if (status === 'validated') sRec.validatedCount += 1;
        }

        // Geographic breakdown (District & Village)
        const district = String(r.district || '').trim();
        const village = String(r.village || '').trim();
        const regency = String(r.regency || '').trim();
        const province = String(r.province || '').trim();
        const lat = r.photoLat !== null && r.photoLat !== undefined ? Number(r.photoLat) : null;
        const lng = r.photoLng !== null && r.photoLng !== undefined ? Number(r.photoLng) : null;

        if (district) {
            districtSet.add(district.toLowerCase());
            let dRec = districtMap.get(district);
            if (!dRec) {
                dRec = { district, photoCount: 0, villages: new Set(), validatedCount: 0 };
                districtMap.set(district, dRec);
            }
            dRec.photoCount += 1;
            if (village) dRec.villages.add(village.toLowerCase());
            if (status === 'validated') dRec.validatedCount += 1;
        }

        if (
            r.validatedFolder &&
            r.validatedFolder !== NEEDS_REVIEW_FOLDER &&
            r.validatedFolder !== REJECTED_FOLDER_KEY
        ) {
            const vKey = `${district.toLowerCase()}|${village.toLowerCase()}|${r.validatedFolder}`;
            villageKeySet.add(vKey);
            let vRec = villageMap.get(r.validatedFolder);
            if (!vRec) {
                vRec = {
                    folderName: r.validatedFolder,
                    district,
                    village,
                    regency,
                    province,
                    photoCount: 0,
                    lat,
                    lng,
                    groups: new Set(),
                    senders: new Set(),
                    lastValidatedAt: r.validatedAt || '',
                };
                villageMap.set(r.validatedFolder, vRec);
            }
            vRec.photoCount += 1;
            if (vRec.lat === null && lat !== null) vRec.lat = lat;
            if (vRec.lng === null && lng !== null) vRec.lng = lng;
            if (r.groupName) vRec.groups.add(r.groupName);
            if (senderKey) vRec.senders.add(senderKey);
            if (r.validatedAt && r.validatedAt > vRec.lastValidatedAt) {
                vRec.lastValidatedAt = r.validatedAt;
            }
        }

        // Map cluster (grouped by validatedFolder or 4-decimal coordinate bucket)
        if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
            const clusterKey = r.validatedFolder || `coord:${lat.toFixed(4)},${lng.toFixed(4)}`;
            let cRec = clusterMap.get(clusterKey);
            if (!cRec) {
                cRec = {
                    clusterKey,
                    folderName: r.validatedFolder || '',
                    status: r.validatedFolder === NEEDS_REVIEW_FOLDER ? 'needs_review' : status,
                    district,
                    village,
                    regency,
                    province,
                    photoCount: 0,
                    latSum: 0,
                    lngSum: 0,
                    groups: new Set(),
                    lastValidatedAt: r.validatedAt || '',
                    samplePhotos: [],
                };
                clusterMap.set(clusterKey, cRec);
            }
            cRec.photoCount += 1;
            cRec.latSum += lat;
            cRec.lngSum += lng;
            if (!cRec.district && district) cRec.district = district;
            if (!cRec.village && village) cRec.village = village;
            if (!cRec.regency && regency) cRec.regency = regency;
            if (r.groupName) cRec.groups.add(r.groupName);
            if (r.validatedAt && r.validatedAt > cRec.lastValidatedAt) {
                cRec.lastValidatedAt = r.validatedAt;
            }
            if (cRec.samplePhotos.length < 4) {
                cRec.samplePhotos.push({
                    batchId: r.batchId,
                    filename: r.filename,
                    validatedFilename: r.validatedFilePath ? path.basename(r.validatedFilePath) : r.filename,
                    validatedFolder: r.validatedFolder || '',
                    timestamp: r.timestamp || '',
                    sender: r.senderName || r.senderNumber || r.sender || '',
                });
            }
        }
    }

    const totalPhotos = rows.length;
    const exportedCount = withDriveUrl + exportedLocalOnly;
    const validatedRatePct = totalPhotos > 0 ? Math.round((validatedCount / totalPhotos) * 100) : 0;
    const sheetsRatePct = totalPhotos > 0 ? Math.round((exportedCount / totalPhotos) * 100) : 0;

    const dailyActivity = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

    const byDistrict = Array.from(districtMap.values())
        .map((d) => ({
            district: d.district,
            photoCount: d.photoCount,
            villageCount: d.villages.size,
            validatedCount: d.validatedCount,
        }))
        .sort((a, b) => b.photoCount - a.photoCount || a.district.localeCompare(b.district))
        .slice(0, 12);

    const byVillage = Array.from(villageMap.values())
        .map((v) => ({
            folderName: v.folderName,
            district: v.district,
            village: v.village,
            regency: v.regency,
            province: v.province,
            photoCount: v.photoCount,
            lat: v.lat,
            lng: v.lng,
            groups: Array.from(v.groups),
            senders: Array.from(v.senders),
            lastValidatedAt: v.lastValidatedAt,
        }))
        .sort((a, b) => b.photoCount - a.photoCount || a.folderName.localeCompare(b.folderName));

    const byGroup = Array.from(groupMap.values())
        .map((g) => ({
            groupName: g.groupName,
            photoCount: g.photoCount,
            batchCount: g.batchIds.size,
            validatedCount: g.validatedCount,
        }))
        .sort((a, b) => b.photoCount - a.photoCount || a.groupName.localeCompare(b.groupName));

    const topSenders = Array.from(senderMap.values())
        .sort((a, b) => b.photoCount - a.photoCount || a.sender.localeCompare(b.sender))
        .slice(0, 10);

    const mapClusters = Array.from(clusterMap.values())
        .map((c) => ({
            clusterKey: c.clusterKey,
            folderName: c.folderName,
            status: c.status,
            district: c.district,
            village: c.village,
            regency: c.regency,
            province: c.province,
            photoCount: c.photoCount,
            lat: Number((c.latSum / c.photoCount).toFixed(6)),
            lng: Number((c.lngSum / c.photoCount).toFixed(6)),
            groups: Array.from(c.groups),
            lastValidatedAt: c.lastValidatedAt,
            samplePhotos: c.samplePhotos,
        }))
        .sort((a, b) => b.photoCount - a.photoCount);

    return {
        filters: { range: normalizedRange, group: selectedGroup },
        availableGroups,
        summary: {
            totalPhotos,
            totalBatches: batchIds.size,
            validatedCount,
            pendingCount,
            needsReviewCount,
            rejectedCount,
            errorCount,
            validatedRatePct,
            districtsCount: districtSet.size,
            villagesCount: villageKeySet.size,
            uniqueSenders: senderSet.size,
            exportedCount,
            driveUrlCount: withDriveUrl,
            sheetsRatePct,
            duplicatesCount,
            filteredSkipped: Number(filteredSkippedTotal) || 0,
        },
        dailyActivity,
        validationBreakdown: {
            validated: validatedCount,
            pending: pendingCount,
            needsReview: needsReviewCount,
            rejected: rejectedCount,
            error: errorCount,
        },
        sheetsBreakdown: {
            withDriveUrl,
            exportedLocalOnly,
            notExported,
        },
        byDistrict,
        byVillage,
        byGroup,
        topSenders,
        mapClusters,
    };
}

/**
 * Render RFC-4180 CSV summarizing District / Village coverage from dashboard stats.
 */
function buildCoverageCsv(stats) {
    const header = [
        'Validated Folder',
        'District (Kecamatan)',
        'Village (Desa)',
        'Regency',
        'Province',
        'Total Photos',
        'Latitude',
        'Longitude',
        'WhatsApp Groups',
        'Senders',
        'Last Validated At',
    ];
    const lines = [header.map(escapeCsvCell).join(',')];

    for (const v of stats.byVillage || []) {
        lines.push(
            [
                v.folderName,
                v.district,
                v.village,
                v.regency,
                v.province,
                v.photoCount,
                v.lat !== null && v.lat !== undefined ? v.lat.toFixed(6) : '',
                v.lng !== null && v.lng !== undefined ? v.lng.toFixed(6) : '',
                (v.groups || []).join('; '),
                (v.senders || []).join('; '),
                v.lastValidatedAt || '',
            ]
                .map(escapeCsvCell)
                .join(',')
        );
    }

    return `${lines.join('\r\n')}\r\n`;
}

module.exports = {
    queryDashboardStats,
    buildCoverageCsv,
};
