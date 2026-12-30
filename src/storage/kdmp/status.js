const { DEFAULT_SOP_CATEGORIES, NON_SOP_CATEGORY_ID } = require('../../services/sopCriteria');

const REQUIRED_SOP_CATEGORIES = DEFAULT_SOP_CATEGORIES.filter(
    (c) => !c.conditional && Number(c.minExpectedCount) > 0
);
const TOTAL_REQUIRED_PHOTOS = REQUIRED_SOP_CATEGORIES.reduce(
    (sum, c) => sum + Number(c.minExpectedCount || 0),
    0
);

function parseWhatsAppSourceKey(sourceKey) {
    const raw = String(sourceKey || '');
    const sep = raw.indexOf('::');
    if (sep <= 0) return null;
    return { batchId: raw.slice(0, sep), filename: raw.slice(sep + 2) };
}

/**
 * Compute automatic KDMP verification status from linked `kdmp_photos` and `photos`:
 * - Waiting : 0 photos linked
 * - Done    : every required non-conditional SOP category hits its minExpectedCount (34 total approved)
 * - Pending : >= 1 photo exists, either unreviewed or missing required SOP category quota(s)
 */
function computeKdmpAutoStatus(db, nikKdmp) {
    const empty = {
        status: 'Waiting',
        autoReason: '',
        totalPhotos: 0,
        approvedTotal: 0,
        approvedQuota: 0,
        totalRequired: TOTAL_REQUIRED_PHOTOS,
        unreviewedCount: 0,
        missingCodes: REQUIRED_SOP_CATEGORIES.map((c) => `#${c.code}`),
    };
    if (!db || !nikKdmp) return empty;

    const kdmpPhotos = db
        .prepare('SELECT source, source_key, filename, review_status FROM kdmp_photos WHERE nik_kdmp = ?')
        .all(nikKdmp);

    if (kdmpPhotos.length === 0) return empty;

    const batchIds = new Set();
    const waKeys = [];
    let unreviewedCount = 0;

    for (const kp of kdmpPhotos) {
        if (kp.source === 'whatsapp') {
            const parsed = parseWhatsAppSourceKey(kp.source_key);
            if (parsed) {
                batchIds.add(parsed.batchId);
                waKeys.push(parsed);
            } else {
                unreviewedCount += 1;
            }
        } else {
            // Drive photos respect explicit review_status when reviewed in KDMP modal
            const rs = String(kp.review_status || '').toLowerCase();
            if (rs !== 'validated' && rs !== 'rejected') {
                unreviewedCount += 1;
            }
        }
    }

    const photoMetaMap = new Map();
    if (batchIds.size > 0) {
        const ids = Array.from(batchIds);
        const placeholders = ids.map(() => '?').join(',');
        try {
            const rows = db
                .prepare(
                    `SELECT batch_id, filename, validation_status, sop_category
                     FROM photos
                     WHERE batch_id IN (${placeholders})`
                )
                .all(...ids);
            for (const r of rows) {
                photoMetaMap.set(`${r.batch_id}::${r.filename}`, r);
            }
        } catch {
            // `photos` table might not exist in stripped unit test DBs
        }
    }

    const categoryCounts = new Map();
    let approvedTotal = 0;

    for (const k of waKeys) {
        const meta = photoMetaMap.get(`${k.batchId}::${k.filename}`);
        if (!meta) {
            unreviewedCount += 1;
            continue;
        }
        const vStatus = String(meta.validation_status || 'pending').toLowerCase();
        const cat = String(meta.sop_category || '').trim();
        if (vStatus === 'validated') {
            approvedTotal += 1;
            if (cat && cat !== NON_SOP_CATEGORY_ID) {
                categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);
            }
        } else if (vStatus !== 'rejected') {
            unreviewedCount += 1;
        }
    }

    let approvedQuota = 0;
    const missingCodes = [];
    for (const cat of REQUIRED_SOP_CATEGORIES) {
        const count = categoryCounts.get(cat.id) || 0;
        const req = Number(cat.minExpectedCount) || 0;
        approvedQuota += Math.min(count, req);
        if (count < req) missingCodes.push(`#${cat.code}`);
    }

    if (missingCodes.length === 0 && approvedQuota >= TOTAL_REQUIRED_PHOTOS) {
        return {
            status: 'Done',
            autoReason: '',
            totalPhotos: kdmpPhotos.length,
            approvedTotal,
            approvedQuota,
            totalRequired: TOTAL_REQUIRED_PHOTOS,
            unreviewedCount,
            missingCodes: [],
        };
    }

    let autoReason = '';
    if (approvedTotal === 0 && unreviewedCount > 0) {
        autoReason = `Unreviewed (${unreviewedCount} photo(s))`;
    } else if (missingCodes.length > 0) {
        const preview = missingCodes.slice(0, 4).join(', ');
        const more = missingCodes.length > 4 ? ` +${missingCodes.length - 4}` : '';
        autoReason = `${approvedQuota}/${TOTAL_REQUIRED_PHOTOS} approved · missing ${preview}${more}`;
    } else {
        autoReason = `${approvedQuota}/${TOTAL_REQUIRED_PHOTOS} approved`;
    }

    return {
        status: 'Pending',
        autoReason,
        totalPhotos: kdmpPhotos.length,
        approvedTotal,
        approvedQuota,
        totalRequired: TOTAL_REQUIRED_PHOTOS,
        unreviewedCount,
        missingCodes,
    };
}

/**
 * Recompute and apply auto-status for one KDMP site.
 * Never overwrites a non-empty user-entered `reason`.
 * When `onlyIfEmptyReason` is true, rows with a non-empty `reason` are left completely untouched.
 */
function applyAutoStatusToSite(
    db,
    nikKdmp,
    { onlyIfEmptyReason = false, respectManualValidation = false } = {}
) {
    if (!db || !nikKdmp) return null;
    const site = db
        .prepare('SELECT status, reason, last_validated_at FROM kdmp_sites WHERE nik_kdmp = ?')
        .get(nikKdmp);
    if (!site) return null;

    const existingReason = String(site.reason || '').trim();
    if (respectManualValidation && site.last_validated_at) {
        return { nikKdmp, status: site.status, reason: existingReason, changed: false, skippedManual: true };
    }
    if (onlyIfEmptyReason && existingReason !== '') {
        return { nikKdmp, status: site.status, reason: existingReason, changed: false, skippedManual: true };
    }

    const computed = computeKdmpAutoStatus(db, nikKdmp);
    const nextReason = existingReason !== '' ? existingReason : computed.autoReason;
    const changed = computed.status !== site.status || nextReason !== existingReason;

    if (changed) {
        db.prepare('UPDATE kdmp_sites SET status = ?, reason = ?, updated_at = ? WHERE nik_kdmp = ?').run(
            computed.status,
            nextReason,
            new Date().toISOString(),
            nikKdmp
        );
    }

    return {
        nikKdmp,
        status: computed.status,
        reason: nextReason,
        approvedQuota: computed.approvedQuota,
        totalRequired: computed.totalRequired,
        changed,
        skippedManual: false,
    };
}

/**
 * Recalculate statuses across all `kdmp_sites` (used during startup backfill).
 */
function recalculateAllKdmpStatuses(
    db,
    { onlyIfEmptyReason = true, respectManualValidation = true } = {}
) {
    if (!db) return { updatedCount: 0, waitingCount: 0, pendingCount: 0, doneCount: 0, skippedCount: 0 };
    const rows = db.prepare('SELECT nik_kdmp FROM kdmp_sites').all();
    let updatedCount = 0;
    let waitingCount = 0;
    let pendingCount = 0;
    let doneCount = 0;
    let skippedCount = 0;

    for (const r of rows) {
        const res = applyAutoStatusToSite(db, r.nik_kdmp, {
            onlyIfEmptyReason,
            respectManualValidation,
        });
        if (!res) continue;
        if (res.skippedManual) {
            skippedCount += 1;
            continue;
        }
        if (res.changed) updatedCount += 1;
        if (res.status === 'Waiting') waitingCount += 1;
        else if (res.status === 'Done') doneCount += 1;
        else pendingCount += 1;
    }

    return { updatedCount, waitingCount, pendingCount, doneCount, skippedCount };
}

module.exports = {
    REQUIRED_SOP_CATEGORIES,
    TOTAL_REQUIRED_PHOTOS,
    parseWhatsAppSourceKey,
    computeKdmpAutoStatus,
    applyAutoStatusToSite,
    recalculateAllKdmpStatuses,
};
