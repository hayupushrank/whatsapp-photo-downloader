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

/**
 * Guess standard image MIME type from filename extension (or honor explicit image/* MIME).
 */
function guessMimeTypeFromFilename(filename, explicitMime = '') {
    const clean = String(explicitMime || '').trim().toLowerCase();
    if (clean.startsWith('image/')) return clean;
    const ext = path.extname(String(filename || '')).toLowerCase();
    if (ext === '.png') return 'image/png';
    if (ext === '.webp') return 'image/webp';
    if (ext === '.gif') return 'image/gif';
    return 'image/jpeg';
}

function normalizePathForCompare(targetPath) {
    const resolved = path.resolve(String(targetPath || ''));
    const trimmed = resolved.replace(/[\\/]+$/, '') || resolved;
    return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

/**
 * Check whether `childPath` is identical to or strictly contained inside `parentPath`.
 */
function isSameOrSubpath(childPath, parentPath) {
    const child = normalizePathForCompare(childPath);
    const parent = normalizePathForCompare(parentPath);
    if (child === parent) return true;
    const sep = path.sep;
    const prefix = parent.endsWith(sep) ? parent : `${parent}${sep}`;
    return child.startsWith(prefix);
}

/**
 * Resolve an absolute `filePath` strictly inside `rootDir` by splitting its relative path
 * into validated segments. Returns null if `filePath` escapes `rootDir`.
 */
function resolveContainedRelativeFile(rootDir, filePath) {
    if (!rootDir || !filePath) return null;
    const resolvedRoot = path.resolve(rootDir);
    const rel = path.relative(resolvedRoot, path.resolve(filePath));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const parts = rel.split(path.sep).filter(Boolean);
    if (parts.length === 0) return null;
    return resolveContainedPath(resolvedRoot, ...parts);
}

module.exports = {
    ALLOWED_IMAGE_EXTS,
    isSafePathSegment,
    resolveContainedPath,
    isAllowedImageFilename,
    guessMimeTypeFromFilename,
    normalizePathForCompare,
    isSameOrSubpath,
    resolveContainedRelativeFile,
};
