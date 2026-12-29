const {
    stripInvisibleChars,
    isPhoneNumberLike,
    toTitleCase,
    slugPart,
    buildKdmpIdentity,
    normalizeCompareText,
} = require('./normalize');

function stripTrailingCaptionMeta(raw) {
    return String(raw || '')
        .split(/\b(?:nopol|no\.?\s*pol|no\.?\s*hp|hp|nama|nma|mover|muver|status|dt|ket)\b|[.:;]/i)[0]
        .trim();
}

function parseKdkmpTokenLine(line, { cleanVillage = '', cleanDistrict = '', isKelurahan = false } = {}) {
    const m = line.match(/\bkd?kmp[\s_-]+([^\r\n*]+)/i);
    if (!m || !m[1]) return null;
    const rawTail = stripTrailingCaptionMeta(m[1]);
    if (!rawTail) return null;

    const localKel = isKelurahan || /\b(?:kel|kelurahan)\b/i.test(rawTail);
    if (rawTail.includes('_')) {
        const pieces = rawTail
            .split('_')
            .map((p) => slugPart(p))
            .filter(Boolean);
        if (pieces.length === 0) return null;
        if (pieces.length >= 2) {
            if (
                cleanVillage &&
                cleanDistrict &&
                pieces[0] === slugPart(cleanDistrict) &&
                pieces[1] === slugPart(cleanVillage)
            ) {
                return buildKdmpIdentity({ desa: cleanVillage, kecamatan: cleanDistrict, isKelurahan: localKel });
            }
            return buildKdmpIdentity({
                desa: pieces[0],
                kecamatan: pieces.slice(1).join('_'),
                isKelurahan: localKel,
            });
        }
        const only = pieces[0];
        if (!cleanVillage && cleanDistrict && only === slugPart(cleanDistrict)) {
            return buildKdmpIdentity({ desa: '', kecamatan: cleanDistrict, isKelurahan: localKel });
        }
        return buildKdmpIdentity({ desa: only, kecamatan: cleanDistrict, isKelurahan: localKel });
    }

    const desaCandidate = slugPart(rawTail);
    if (!desaCandidate) return null;
    if (!cleanVillage && cleanDistrict && desaCandidate === slugPart(cleanDistrict)) {
        return buildKdmpIdentity({ desa: '', kecamatan: cleanDistrict, isKelurahan: localKel });
    }
    return buildKdmpIdentity({ desa: desaCandidate, kecamatan: cleanDistrict, isKelurahan: localKel });
}

/**
 * Derive a standardized KDMP identity (`kdkmp_<desa>_<kecamatan>` / `Koperasi Desa <Desa>`).
 * Returns `null` when no real KDMP/Kopdes/village/district/non-phone-NIK identity exists.
 */
function extractKdmpIdentity({ texts = [], validatedFolder = '', village = '', district = '' } = {}) {
    const cleanVillage = stripInvisibleChars(village).trim();
    const cleanDistrict = stripInvisibleChars(district).trim();
    const cleanFolder =
        validatedFolder && validatedFolder !== '_needs_review' && validatedFolder !== '_rejected'
            ? stripInvisibleChars(validatedFolder).trim()
            : '';

    const list = (Array.isArray(texts) ? texts : [texts])
        .map((t) => stripInvisibleChars(t).trim())
        .filter(Boolean);
    const fullBlob = [cleanFolder, cleanVillage, ...list].join('\n');
    const isKelurahan = /\b(?:kel\.?|kelurahan)\b/i.test(fullBlob);

    for (const raw of list) {
        for (const line of raw.split(/\r?\n/)) {
            const parsed = parseKdkmpTokenLine(line, { cleanVillage, cleanDistrict, isKelurahan });
            if (parsed) return parsed;
        }
    }

    for (const raw of list) {
        for (const line of raw.split(/\r?\n/)) {
            const kopdesMatch = line.match(/\bkopdes\s*[:.,-]?\s*([^\r\n]+)/i);
            if (!kopdesMatch || !kopdesMatch[1]) continue;
            const candidate = stripTrailingCaptionMeta(kopdesMatch[1]);
            const desaSlug = slugPart(candidate);
            if (!desaSlug || desaSlug.length < 3) continue;
            if (/\b(?:pihak|yak|ya|tolong|jangan|lembar)\b/i.test(candidate)) continue;
            const parsed = buildKdmpIdentity({
                desa: desaSlug,
                kecamatan: cleanDistrict,
                isKelurahan: isKelurahan || /\b(?:kel\.?|kelurahan)\b/i.test(candidate),
            });
            if (parsed) return parsed;
        }
    }

    for (const raw of list) {
        const matches = raw.match(/\b(\d{10,20})\b/g) || [];
        for (const digits of matches) {
            if (isPhoneNumberLike(digits)) continue;
            return {
                nikKdmp: digits,
                namaKdmp: cleanVillage
                    ? `Koperasi ${isKelurahan ? 'Kelurahan' : 'Desa'} ${toTitleCase(cleanVillage)}`
                    : cleanDistrict
                      ? `Koperasi Desa ${toTitleCase(cleanDistrict)}`
                      : digits,
                desa: cleanVillage ? toTitleCase(cleanVillage) : '',
                kecamatan: cleanDistrict ? toTitleCase(cleanDistrict) : '',
            };
        }
    }

    if (cleanFolder) {
        const trimmed = cleanFolder.replace(/_UNKNOWN$/i, '');
        const parsed = parseKdkmpTokenLine(trimmed, { cleanVillage, cleanDistrict, isKelurahan });
        if (parsed) return parsed;
    }

    if (cleanVillage || cleanDistrict) {
        return buildKdmpIdentity({ desa: cleanVillage, kecamatan: cleanDistrict, isKelurahan });
    }

    return null;
}

/**
 * Preload & normalize all `kdmp_sites` once per batch sync pass to eliminate O(photos * sites) SQL scans.
 */
function buildSiteIndex(db) {
    if (!db) return { byNik: new Map(), rows: [] };
    const rawRows = db.prepare('SELECT nik_kdmp, nama_kdmp, desa, kecamatan FROM kdmp_sites').all();
    const byNik = new Map();
    const rows = rawRows.map((c) => {
        const entry = {
            nikKdmp: c.nik_kdmp,
            upperNik: String(c.nik_kdmp || '').toUpperCase(),
            cName: normalizeCompareText(c.nama_kdmp),
            cDesa: normalizeCompareText(c.desa),
            cKec: normalizeCompareText(c.kecamatan),
        };
        byNik.set(entry.nikKdmp, entry);
        return entry;
    });
    return { byNik, rows };
}

function addSiteToIndex(siteIndex, site) {
    if (!siteIndex || !site?.nikKdmp) return;
    const entry = {
        nikKdmp: site.nikKdmp,
        upperNik: String(site.nikKdmp).toUpperCase(),
        cName: normalizeCompareText(site.namaKdmp),
        cDesa: normalizeCompareText(site.desa),
        cKec: normalizeCompareText(site.kecamatan),
    };
    if (siteIndex.byNik.has(entry.nikKdmp)) {
        const existingIdx = siteIndex.rows.findIndex((r) => r.nikKdmp === entry.nikKdmp);
        if (existingIdx >= 0) siteIndex.rows[existingIdx] = entry;
    } else {
        siteIndex.rows.push(entry);
    }
    siteIndex.byNik.set(entry.nikKdmp, entry);
}

/**
 * Deterministic auto-matcher linking a Drive folder or WhatsApp photo to a KDMP site.
 * Accepts an optional preloaded `siteIndex` from `buildSiteIndex(db)` for fast bulk syncs.
 */
function matchKdmpByText(db, { texts = [], village = '', district = '' } = {}, siteIndex = null) {
    if (!db) return null;
    const joined = (Array.isArray(texts) ? texts : [texts]).filter(Boolean).join(' ');
    const upperJoined = joined.toUpperCase();

    const index = siteIndex || buildSiteIndex(db);

    const digitMatches = upperJoined.match(/\b\d{10,20}\b/g) || [];
    for (const candidate of digitMatches) {
        if (isPhoneNumberLike(candidate)) continue;
        if (index.byNik.has(candidate)) return candidate;
    }

    const targetName = normalizeCompareText(joined);
    const targetVillage = normalizeCompareText(village);
    const targetDistrict = normalizeCompareText(district);
    if (!targetName && !targetVillage) return null;

    let bestMatch = null;
    let bestScore = 0;

    for (const c of index.rows) {
        if (c.upperNik && c.upperNik.length >= 6 && upperJoined.includes(c.upperNik)) {
            return c.nikKdmp;
        }
        let score = 0;
        if (c.cDesa && targetVillage && c.cDesa === targetVillage) score += 60;
        else if (c.cDesa && c.cDesa.length >= 4 && targetName.includes(c.cDesa)) score += 45;
        if (c.cName && c.cName.length >= 4 && targetName.includes(c.cName)) score += 50;
        if (c.cName && c.cName.length >= 4 && targetName === c.cName) score += 30;
        if (c.cKec && targetDistrict && c.cKec === targetDistrict) score += 25;
        else if (c.cKec && c.cKec.length >= 4 && targetName.includes(c.cKec)) score += 15;

        if (score >= 45 && score > bestScore) {
            bestScore = score;
            bestMatch = c.nikKdmp;
        }
    }

    return bestMatch;
}

module.exports = {
    extractKdmpIdentity,
    buildSiteIndex,
    addSiteToIndex,
    matchKdmpByText,
};
