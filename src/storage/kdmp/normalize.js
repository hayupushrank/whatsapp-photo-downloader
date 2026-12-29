const VALID_KDMP_STATUSES = new Set(['Waiting', 'Pending', 'Done']);

function stripInvisibleChars(raw) {
    return String(raw || '').replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '');
}

function isPhoneNumberLike(raw) {
    const digits = String(raw || '').replace(/\D+/g, '');
    if (!digits) return false;
    if (/^(?:08|628)\d{7,13}$/.test(digits)) return true;
    if (/^(?:19|20)\d{6}$/.test(digits)) return true; // YYYYMMDD
    return false;
}

function normalizeNikKdmp(raw) {
    const cleaned = stripInvisibleChars(raw)
        .trim()
        .replace(/\s+/g, '')
        .toLowerCase();
    return cleaned.slice(0, 64);
}

function toTitleCase(raw) {
    return String(raw || '')
        .trim()
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

function slugPart(raw) {
    return stripInvisibleChars(raw)
        .toLowerCase()
        .replace(/\b(?:kdkmp|kdmp|kopdes|koperasi|desa|kelurahan|kel|kecamatan|kec|merah|putih|unknown)\b/g, ' ')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');
}

function buildKdmpIdentity({ desa = '', kecamatan = '', isKelurahan = false } = {}) {
    const desaSlug = slugPart(desa);
    let kecSlug = slugPart(kecamatan);
    if (kecSlug === desaSlug) kecSlug = '';
    if (!desaSlug && !kecSlug) return null;

    const primarySlug = desaSlug || kecSlug;
    const nikKdmp =
        desaSlug && kecSlug ? `kdkmp_${desaSlug}_${kecSlug}` : `kdkmp_${primarySlug}`;
    const displayBase = desaSlug ? toTitleCase(desaSlug) : toTitleCase(kecSlug);
    const prefix = isKelurahan ? 'Koperasi Kelurahan' : 'Koperasi Desa';

    return {
        nikKdmp: nikKdmp.slice(0, 64),
        namaKdmp: `${prefix} ${displayBase}`,
        desa: desaSlug ? toTitleCase(desaSlug) : '',
        kecamatan: kecSlug ? toTitleCase(kecSlug) : '',
    };
}

function normalizeKdmpStatus(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'done' || s === 'ok' || s === 'approved' || s === 'validated' || s === 'selesai') return 'Done';
    if (s === 'pending' || s === 'needs_review' || s === 'rejected' || s === 'kurang') return 'Pending';
    return 'Waiting';
}

function normalizeCompareText(raw) {
    return String(raw || '')
        .toLowerCase()
        .replace(/\b(?:kdkmp|kdmp|kopdes|koperasi|desa|kelurahan|kel|kecamatan|kec|merah|putih)\b/g, ' ')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function slugifyFolderToNik(name) {
    const cleaned = stripInvisibleChars(name);
    const digitMatches = cleaned.match(/\b(\d{10,20})\b/g) || [];
    for (const digits of digitMatches) {
        if (!isPhoneNumberLike(digits)) return digits;
    }
    const slug = cleaned
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
    return slug || 'kdkmp_unknown';
}

module.exports = {
    VALID_KDMP_STATUSES,
    stripInvisibleChars,
    isPhoneNumberLike,
    normalizeNikKdmp,
    toTitleCase,
    slugPart,
    buildKdmpIdentity,
    normalizeKdmpStatus,
    normalizeCompareText,
    slugifyFolderToNik,
};
