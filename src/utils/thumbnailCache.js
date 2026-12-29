const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');

const { getSharp } = require('./sharpLoader');
const { getDevConfig } = require('../config/devConfig');

const DEFAULT_THUMB_WIDTH = 320;
const MIN_THUMB_WIDTH = 64;
const MAX_THUMB_WIDTH = 1280;
const DEFAULT_MAX_ENTRIES = 160;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB RAM cap

/**
 * In-memory LRU thumbnail cache powered by `sharp` (auto-oriented resized JPEGs with strong ETag).
 * Falls back transparently to raw `res.sendFile()` if `sharp` is unavailable or fails on an image.
 */
class ThumbnailCache {
    constructor({ maxEntries = DEFAULT_MAX_ENTRIES, maxBytes = DEFAULT_MAX_BYTES } = {}) {
        this.maxEntries = Math.max(16, Number(maxEntries) || DEFAULT_MAX_ENTRIES);
        this.maxBytes = Math.max(1024 * 1024, Number(maxBytes) || DEFAULT_MAX_BYTES);
        this.entries = new Map(); // cacheKey -> { buffer, etag, contentType, bytes }
        this.totalBytes = 0;
    }

    _touch(key, entry) {
        this.entries.delete(key);
        this.entries.set(key, entry);
    }

    _evictIfNeeded() {
        while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
            const oldestKey = this.entries.keys().next().value;
            if (!oldestKey) break;
            const oldest = this.entries.get(oldestKey);
            this.entries.delete(oldestKey);
            if (oldest) this.totalBytes -= oldest.bytes;
        }
    }

    clear() {
        this.entries.clear();
        this.totalBytes = 0;
    }

    getStats() {
        return {
            entries: this.entries.size,
            totalBytes: this.totalBytes,
            maxEntries: this.maxEntries,
            maxBytes: this.maxBytes,
        };
    }

    /**
     * Build or retrieve a cached resized JPEG thumbnail for `filePath`.
     * Returns `{ buffer, etag, contentType, cached }` or `null` if sharp is unavailable / image unsupported.
     */
    async getThumbnail(filePath, { width, quality } = {}) {
        const sharp = getSharp();
        if (!sharp || !filePath) return null;
        const devCfg = getDevConfig();
        width = width ?? (Number(devCfg.thumbDefaultWidth) || DEFAULT_THUMB_WIDTH);
        quality = quality ?? (Number(devCfg.thumbJpegQuality) || 74);

        let stat;
        try {
            stat = await fsp.stat(filePath);
        } catch {
            return null;
        }
        if (!stat.isFile()) return null;

        const targetWidth = Math.max(
            MIN_THUMB_WIDTH,
            Math.min(MAX_THUMB_WIDTH, Math.round(Number(width) || DEFAULT_THUMB_WIDTH))
        );
        const key = `${filePath}|${stat.mtimeMs}|${stat.size}|${targetWidth}`;

        const hit = this.entries.get(key);
        if (hit) {
            this._touch(key, hit);
            return { ...hit, cached: true };
        }

        try {
            const rawBuffer = await fsp.readFile(filePath);
            const resized = await sharp(rawBuffer, { failOn: 'none' })
                .rotate() // honor EXIF orientation
                .resize({ width: targetWidth, withoutEnlargement: true })
                .jpeg({ quality, mozjpeg: true })
                .toBuffer();

            const etag = `"thumb-${crypto.createHash('sha1').update(resized).digest('hex').slice(0, 16)}"`;
            const entry = {
                buffer: resized,
                etag,
                contentType: 'image/jpeg',
                bytes: resized.length,
            };

            if (entry.bytes <= this.maxBytes) {
                this.entries.set(key, entry);
                this.totalBytes += entry.bytes;
                this._evictIfNeeded();
            }
            return { ...entry, cached: false };
        } catch {
            return null;
        }
    }

    /**
     * Express helper: if `req.query.thumb` is truthy (`1`/`true`), serve cached resized thumbnail
     * with strong `ETag` + `304 Not Modified`; otherwise stream the original file via `res.sendFile`.
     */
    async sendPhotoResponse(req, res, filePath, { cacheControl = 'private, max-age=3600' } = {}) {
        if (!filePath || !fs.existsSync(filePath)) {
            return false;
        }

        const wantThumb =
            req &&
            req.query &&
            (req.query.thumb === '1' || req.query.thumb === 'true' || Number(req.query.w) > 0);

        res.setHeader('Cache-Control', cacheControl);

        if (wantThumb) {
            const requestedWidth = Number(req.query.w) || DEFAULT_THUMB_WIDTH;
            const thumb = await this.getThumbnail(filePath, { width: requestedWidth });
            if (thumb) {
                res.setHeader('ETag', thumb.etag);
                if (req.headers && req.headers['if-none-match'] === thumb.etag) {
                    res.status(304).end();
                    return true;
                }
                res.setHeader('Content-Type', thumb.contentType);
                res.setHeader('Content-Length', String(thumb.bytes));
                res.status(200).send(thumb.buffer);
                return true;
            }
        }

        res.sendFile(filePath);
        return true;
    }
}

const defaultThumbnailCache = new ThumbnailCache();

module.exports = {
    ThumbnailCache,
    defaultThumbnailCache,
    DEFAULT_THUMB_WIDTH,
};
