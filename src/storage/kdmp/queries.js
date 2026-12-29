const { getDevConfig } = require('../../config/devConfig');
const { VALID_KDMP_STATUSES, normalizeNikKdmp, normalizeKdmpStatus } = require('./normalize');

function mapSiteRow(r) {
    if (!r) return null;
    return {
        nikKdmp: r.nik_kdmp,
        namaKdmp: r.nama_kdmp || '',
        desa: r.desa || '',
        kecamatan: r.kecamatan || '',
        kabupaten: r.kabupaten || '',
        provinsi: r.provinsi || '',
        driveFolderId: r.drive_folder_id || '',
        driveFolderUrl: r.drive_folder_url || '',
        status: normalizeKdmpStatus(r.status),
        reason: r.reason || '',
        photoCount: Number(r.photo_count) || 0,
        waPhotoCount: Number(r.wa_photo_count) || 0,
        drivePhotoCount: Number(r.drive_photo_count) || 0,
        collageLocalPath: r.collage_local_path || '',
        collageDriveUrl: r.collage_drive_url || '',
        collageDriveId: r.collage_drive_id || '',
        collageUpdatedAt: r.collage_updated_at || null,
        hasCollage: Boolean(r.collage_local_path || r.collage_drive_url),
        collageUrl:
            r.collage_local_path
                ? `/api/kdmp/${encodeURIComponent(r.nik_kdmp)}/collage?t=${encodeURIComponent(r.collage_updated_at || r.updated_at || '')}`
                : '',
        sortOrder: Number(r.sort_order) || 0,
        lastValidatedAt: r.last_validated_at || null,
        lastExportedAt: r.last_exported_at || null,
        updatedAt: r.updated_at || '',
    };
}

function mapPhotoRow(r) {
    const baseUrl = `/api/kdmp/${encodeURIComponent(r.nik_kdmp)}/photos/${r.id}`;
    return {
        id: Number(r.id),
        nikKdmp: r.nik_kdmp,
        source: r.source,
        sourceKey: r.source_key,
        filename: r.filename,
        localPath: r.local_path || '',
        driveFileId: r.drive_file_id || '',
        driveUrl: r.drive_url || '',
        mimeType: r.mime_type || 'image/jpeg',
        sortOrder: Number(r.sort_order) || 0,
        createdAt: r.created_at || '',
        reviewStatus: r.review_status || '',
        imageUrl: baseUrl,
        thumbUrl: `${baseUrl}?thumb=1`,
    };
}

function buildKdmpFilterSql({
    search = '',
    status = 'all',
    source = 'all',
    nik = '',
    nama = '',
    reason = '',
    hasPhotos = 'all',
    includeStatus = true,
} = {}) {
    const clauses = [];
    const params = [];

    const normSearch = String(search || '').trim().toLowerCase();
    if (normSearch) {
        const like = `%${normSearch}%`;
        clauses.push(
            `(LOWER(nik_kdmp) LIKE ? OR LOWER(nama_kdmp) LIKE ? OR LOWER(desa) LIKE ? OR ` +
                `LOWER(kecamatan) LIKE ? OR LOWER(kabupaten) LIKE ? OR LOWER(reason) LIKE ?)`
        );
        for (let i = 0; i < 6; i += 1) params.push(like);
    }

    const normNik = String(nik || '').trim().toLowerCase();
    if (normNik) {
        clauses.push('LOWER(nik_kdmp) LIKE ?');
        params.push(`%${normNik}%`);
    }

    const normNama = String(nama || '').trim().toLowerCase();
    if (normNama) {
        const like = `%${normNama}%`;
        clauses.push(
            '(LOWER(nama_kdmp) LIKE ? OR LOWER(desa) LIKE ? OR LOWER(kecamatan) LIKE ? OR LOWER(kabupaten) LIKE ?)'
        );
        for (let i = 0; i < 4; i += 1) params.push(like);
    }

    const normReason = String(reason || '').trim().toLowerCase();
    if (normReason) {
        clauses.push('LOWER(reason) LIKE ?');
        params.push(`%${normReason}%`);
    }

    const normSource = String(hasPhotos !== 'all' ? hasPhotos : source || 'all')
        .trim()
        .toLowerCase();
    if (normSource === 'yes' || normSource === 'with_photos') {
        clauses.push('photo_count > 0');
    } else if (normSource === 'no' || normSource === 'no_photos') {
        clauses.push('photo_count = 0');
    } else if (normSource === 'drive') {
        clauses.push('drive_photo_count > 0');
    } else if (normSource === 'whatsapp') {
        clauses.push('wa_photo_count > 0');
    }

    if (includeStatus) {
        const normStatus = String(status || 'all').trim();
        if (normStatus && normStatus !== 'all' && VALID_KDMP_STATUSES.has(normStatus)) {
            clauses.push('status = ?');
            params.push(normStatus);
        }
    }

    return {
        where: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
        params,
    };
}

function buildKdmpOrderSql({ sortBy = 'default', sortDir = 'asc' } = {}) {
    const dir = String(sortDir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    const key = String(sortBy || 'default').toLowerCase();
    if (key === 'manual') {
        return 'ORDER BY CASE WHEN sort_order > 0 THEN 0 ELSE 1 END ASC, sort_order ASC, photo_count DESC, nik_kdmp ASC';
    }
    if (key === 'nik' || key === 'nikkdmp') return `ORDER BY nik_kdmp ${dir}`;
    if (key === 'nama' || key === 'namakdmp') return `ORDER BY LOWER(nama_kdmp) ${dir}, nik_kdmp ASC`;
    if (key === 'photos' || key === 'photocount') return `ORDER BY photo_count ${dir}, nik_kdmp ASC`;
    if (key === 'status') {
        return `ORDER BY CASE status WHEN 'Pending' THEN 0 WHEN 'Waiting' THEN 1 ELSE 2 END ${dir}, nik_kdmp ASC`;
    }
    if (key === 'reason') return `ORDER BY LOWER(reason) ${dir}, nik_kdmp ASC`;
    if (key === 'updated' || key === 'lastvalidatedat') {
        return `ORDER BY COALESCE(last_validated_at, updated_at) ${dir}, nik_kdmp ASC`;
    }
    return `ORDER BY
                CASE WHEN photo_count > 0 THEN 0 ELSE 1 END ASC,
                CASE status WHEN 'Pending' THEN 0 WHEN 'Waiting' THEN 1 ELSE 2 END ASC,
                updated_at DESC,
                nik_kdmp ASC`;
}

function summarizeKdmpFilters(filters = {}) {
    const parts = [];
    if (filters.status && filters.status !== 'all') parts.push(`Status: ${filters.status}`);
    if (filters.search) parts.push(`Search: "${filters.search}"`);
    if (filters.nik) parts.push(`NIK: "${filters.nik}"`);
    if (filters.nama) parts.push(`Name: "${filters.nama}"`);
    if (filters.reason) parts.push(`Reason: "${filters.reason}"`);
    if (filters.hasPhotos && filters.hasPhotos !== 'all') parts.push(`Photos: ${filters.hasPhotos}`);
    return parts.join(', ');
}

/**
 * Fast SQL-paginated listing of KDMP verification rows using a SINGLE aggregate count query.
 */
function listKdmpSites(db, opts = {}) {
    if (!db) {
        return {
            total: 0,
            counts: { all: 0, Waiting: 0, Pending: 0, Done: 0, withPhotos: 0 },
            sites: [],
        };
    }

    const cfg = getDevConfig();
    const maxCap = Math.max(100, Number(cfg.kdmpExportRowCap) || 10000);
    const { limit = Number(cfg.kdmpDefaultPageSize) || 50, offset = 0 } = opts;

    const scopeSql = buildKdmpFilterSql({ ...opts, includeStatus: false });
    const countRow = db
        .prepare(
            `SELECT
                COUNT(*) AS all_cnt,
                SUM(CASE WHEN status = 'Waiting' THEN 1 ELSE 0 END) AS waiting_cnt,
                SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending_cnt,
                SUM(CASE WHEN status = 'Done' THEN 1 ELSE 0 END) AS done_cnt,
                SUM(CASE WHEN photo_count > 0 THEN 1 ELSE 0 END) AS with_photos_cnt
             FROM kdmp_sites
             ${scopeSql.where}`
        )
        .get(...scopeSql.params);

    const counts = {
        all: Number(countRow?.all_cnt) || 0,
        Waiting: Number(countRow?.waiting_cnt) || 0,
        Pending: Number(countRow?.pending_cnt) || 0,
        Done: Number(countRow?.done_cnt) || 0,
        withPhotos: Number(countRow?.with_photos_cnt) || 0,
    };

    const normStatus = String(opts.status || 'all').trim();
    const total =
        normStatus && normStatus !== 'all' && VALID_KDMP_STATUSES.has(normStatus)
            ? counts[normStatus]
            : counts.all;

    const pageSql = buildKdmpFilterSql({ ...opts, includeStatus: true });
    const safeLimit = Math.max(1, Math.min(maxCap, Number(limit) || 50));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const orderSql = buildKdmpOrderSql(opts);

    const rows = db
        .prepare(`SELECT * FROM kdmp_sites ${pageSql.where} ${orderSql} LIMIT ? OFFSET ?`)
        .all(...pageSql.params, safeLimit, safeOffset);

    return {
        total,
        counts,
        sites: rows.map(mapSiteRow),
    };
}

/**
 * Lightweight export query (skips aggregate status COUNT query completely).
 */
function listKdmpSitesForExport(db, opts = {}) {
    if (!db) return [];
    const maxCap = Math.max(100, Number(getDevConfig().kdmpExportRowCap) || 10000);
    const pageSql = buildKdmpFilterSql({ ...opts, includeStatus: true });
    const orderSql = buildKdmpOrderSql(opts);
    return db
        .prepare(`SELECT * FROM kdmp_sites ${pageSql.where} ${orderSql} LIMIT ?`)
        .all(...pageSql.params, maxCap)
        .map(mapSiteRow);
}

function getKdmpDetail(db, nikKdmp) {
    if (!db || !nikKdmp) return null;
    const norm = normalizeNikKdmp(nikKdmp);
    const row = db.prepare('SELECT * FROM kdmp_sites WHERE nik_kdmp = ?').get(norm);
    if (!row) return null;
    const photos = db
        .prepare('SELECT * FROM kdmp_photos WHERE nik_kdmp = ? ORDER BY source ASC, sort_order ASC, id ASC')
        .all(norm)
        .map(mapPhotoRow);

    // Enrich each photo with live validation_status, sop_category & batchId from `photos` table
    const batchIds = new Set();
    const parsedByPhotoId = new Map();
    for (const p of photos) {
        if (p.source === 'whatsapp' && p.sourceKey && p.sourceKey.includes('::')) {
            const sep = p.sourceKey.indexOf('::');
            const batchId = p.sourceKey.slice(0, sep);
            const waFilename = p.sourceKey.slice(sep + 2);
            batchIds.add(batchId);
            parsedByPhotoId.set(p.id, { batchId, waFilename });
        }
    }
    const metaByKey = new Map();
    if (batchIds.size > 0) {
        try {
            const ids = Array.from(batchIds);
            const ph = ids.map(() => '?').join(',');
            const metaRows = db
                .prepare(
                    `SELECT batch_id, filename, validation_status, sop_category, review_note
                     FROM photos WHERE batch_id IN (${ph})`
                )
                .all(...ids);
            for (const m of metaRows) {
                metaByKey.set(`${m.batch_id}::${m.filename}`, m);
            }
        } catch {
            // `photos` table may be absent in stripped unit tests
        }
    }
    for (const p of photos) {
        const parsed = parsedByPhotoId.get(p.id);
        const meta = parsed ? metaByKey.get(`${parsed.batchId}::${parsed.waFilename}`) : null;
        p.batchId = parsed ? parsed.batchId : '';
        p.waFilename = parsed ? parsed.waFilename : '';
        p.sopCategory = meta?.sop_category || '';
        p.validationStatus = meta?.validation_status || p.reviewStatus || 'pending';
        p.reviewNote = meta?.review_note || '';
    }
    const validationLogs = db
        .prepare(
            'SELECT id, nik_kdmp AS nikKdmp, nama_kdmp AS namaKdmp, photo_count AS photoCount, status, reason, collage_drive_url AS collageDriveUrl, validated_at AS validatedAt, exported_at AS exportedAt FROM kdmp_validation_logs WHERE nik_kdmp = ? ORDER BY id DESC LIMIT 40'
        )
        .all(norm);
    return {
        site: mapSiteRow(row),
        photos,
        validationLogs,
    };
}

function getKdmpPhotoById(db, nikKdmp, photoId) {
    if (!db) return null;
    const norm = normalizeNikKdmp(nikKdmp);
    const row = db
        .prepare('SELECT * FROM kdmp_photos WHERE nik_kdmp = ? AND id = ?')
        .get(norm, Number(photoId));
    return row ? mapPhotoRow(row) : null;
}

/**
 * Distinct Village (Desa) and District (Kecamatan) suggestions merged from `kdmp_sites`
 * and existing batch photos, with village -> district mapping for auto-fill UX.
 */
function listLocationSuggestions(db) {
    const villageMap = new Map(); // lower -> display
    const districtMap = new Map(); // lower -> display
    const villageToDistricts = new Map(); // lowerVillage -> Map(lowerDist -> displayDist)

    const record = (villageRaw, districtRaw) => {
        const v = String(villageRaw || '').trim();
        const d = String(districtRaw || '').trim();
        if (v) {
            const vk = v.toLowerCase();
            if (!villageMap.has(vk)) villageMap.set(vk, v);
            if (d) {
                if (!villageToDistricts.has(vk)) villageToDistricts.set(vk, new Map());
                villageToDistricts.get(vk).set(d.toLowerCase(), d);
            }
        }
        if (d) {
            const dk = d.toLowerCase();
            if (!districtMap.has(dk)) districtMap.set(dk, d);
        }
    };

    if (db) {
        try {
            const sites = db
                .prepare("SELECT DISTINCT desa, kecamatan FROM kdmp_sites WHERE desa != '' OR kecamatan != ''")
                .all();
            for (const s of sites) record(s.desa, s.kecamatan);
        } catch {
            // Table may not exist yet in stripped unit tests
        }
        try {
            const photos = db
                .prepare("SELECT DISTINCT village, district FROM photos WHERE village != '' OR district != ''")
                .all();
            for (const p of photos) record(p.village, p.district);
        } catch {
            // Table may not exist yet in stripped unit tests
        }
    }

    const pairs = {};
    for (const [vk, distMap] of villageToDistricts.entries()) {
        if (distMap.size === 1) {
            pairs[vk] = Array.from(distMap.values())[0];
        }
    }

    const sortAlpha = (a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' });
    return {
        villages: Array.from(villageMap.values()).sort(sortAlpha),
        districts: Array.from(districtMap.values()).sort(sortAlpha),
        villageToDistrict: pairs,
    };
}

module.exports = {
    mapSiteRow,
    mapPhotoRow,
    buildKdmpFilterSql,
    buildKdmpOrderSql,
    summarizeKdmpFilters,
    listKdmpSites,
    listKdmpSitesForExport,
    getKdmpDetail,
    getKdmpPhotoById,
    listLocationSuggestions,
};
