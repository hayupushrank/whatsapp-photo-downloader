const path = require('path');

const ALLOWED_IMAGE_EXTS = new Set([
    '.jpg',
    '.jpeg',
    '.png',
    '.webp',
    '.gif',
    '.bmp',
    '.avif',
    '.heic',
    '.heif',
]);

/**
 * Validate a single path segment (folder name or filename) against traversal or separators.
 */
function isSafePathSegment(segment) {
    const s = String(segment || '').trim();
    if (!s || s === '.' || s === '..') return false;
    return !(/[\\/]|(\.\.)/.test(s));
}

/**
 * Resolve one or more child segments inside rootDir and verify strict containment
 * (prevents path traversal outside rootDir). Returns null if invalid/escaped.
 */
function resolveContainedPath(rootDir, ...segments) {
    if (!rootDir) return null;
    const resolvedRoot = path.resolve(rootDir);
    const cleaned = [];
    for (const seg of segments) {
        const s = String(seg || '').trim();
        if (!s) continue;
        if (!isSafePathSegment(s)) return null;
        cleaned.push(s);
    }
    const candidate = cleaned.length > 0 ? path.resolve(resolvedRoot, ...cleaned) : resolvedRoot;
    if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) {
        return null;
    }
    return candidate;
}

/**
 * Check whether a filename has a supported image extension for browser streaming.
 */
function isAllowedImageFilename(filename) {
    const ext = path.extname(String(filename || '')).toLowerCase();
    return ALLOWED_IMAGE_EXTS.has(ext);
}

module.exports = {
    ALLOWED_IMAGE_EXTS,
    isSafePathSegment,
    resolveContainedPath,
    isAllowedImageFilename,
};
