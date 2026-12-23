const crypto = require('crypto');
const path = require('path');
const { getDefaultPaths } = require('../utils/appPaths');

const DEFAULT_FOLDER_TEMPLATE = '{date}_{sender}_{match}';
const DEFAULT_FALLBACK_FOLDER_TEMPLATE = '{sender}-{date}';

/**
 * Sanitize a WhatsApp group title into a safe cross-platform subfolder name,
 * keeping human-readable spaces and letters (e.g. "Delivery KSM cirebon").
 */
function sanitizeGroupFolderName(groupName) {
    const cleaned = String(groupName || '')
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/\s+/g, ' ')
        .replace(/^\.+|\.+$/g, '')
        .trim()
        .slice(0, 80);
    return cleaned || 'DefaultGroup';
}

/**
 * Resolve the effective local output root directory for a configured WhatsApp group.
 * - Uses group.outputFolder if explicitly set
 * - Otherwise defaults to <defaultRootDir>/<sanitizedGroupName>
 */
function resolveGroupOutputFolder(group, defaultRootDir) {
    const custom = group && typeof group === 'object' ? String(group.outputFolder || '').trim() : '';
    if (custom) {
        return path.resolve(custom);
    }
    const baseRoot = path.resolve(defaultRootDir || getDefaultPaths().outputDir);
    const groupName = group && typeof group === 'object' ? group.name : String(group || '');
    if (!groupName.trim()) {
        return baseRoot;
    }
    return path.join(baseRoot, sanitizeGroupFolderName(groupName));
}

function computeSha256(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Extract digits-only phone number from a WhatsApp sender string or JID.
 */
function extractPhoneDigits(raw) {
    const str = String(raw || '').trim();
    if (!str) return null;

    const jidMatch = str.match(/(\d{7,15})@(?:c\.us|s\.whatsapp\.net)/i);
    if (jidMatch) return jidMatch[1];

    const phoneMatch = str.match(/(?:\+|00)?\d[\d\s().-]{5,}\d/);
    if (phoneMatch) {
        const digits = phoneMatch[0].replace(/\D/g, '');
        if (digits.length >= 7 && digits.length <= 15) {
            return digits;
        }
    }

    return null;
}

/**
 * Resolve the sender identifier used in folder names (prefers phone digits, falls back to display name).
 */
function resolveSenderIdentifier({ sender, senderNumber } = {}) {
    const fromNumber = extractPhoneDigits(senderNumber);
    if (fromNumber) return fromNumber;

    const fromSender = extractPhoneDigits(sender);
    if (fromSender) return fromSender;

    return sanitizeSender(sender);
}

function sanitizeSender(sender) {
    const raw = String(sender || '').trim();
    if (!raw) return 'UnknownSender';

    const cleaned = raw
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
        .replace(/[^a-zA-Z0-9\s_-]/g, '')
        .trim();

    if (!cleaned) return 'UnknownSender';

    const compact = cleaned
        .split(/\s+/)
        .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
        .join('')
        .replace(/^[_-]+|[_-]+$/g, '')
        .slice(0, 40);

    return compact || 'UnknownSender';
}

function sanitizeAnchorKey(code) {
    const cleaned = String(code || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '-')
        .replace(/[^A-Z0-9_-]/g, '')
        .replace(/^[_-]+|[_-]+$/g, '')
        .slice(0, 80);
    return cleaned || null;
}

function extractAnchorCode(caption, regexPattern) {
    if (!caption || !regexPattern) return null;
    try {
        const regex = new RegExp(regexPattern, 'i');
        const match = String(caption).match(regex);
        if (!match) return null;
        return sanitizeAnchorKey(match[0]);
    } catch {
        return null;
    }
}

function formatDateParts(timestamp) {
    const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
    const validDate = Number.isNaN(date.getTime()) ? new Date() : date;

    const year = validDate.getFullYear();
    const month = String(validDate.getMonth() + 1).padStart(2, '0');
    const day = String(validDate.getDate()).padStart(2, '0');
    const hours = String(validDate.getHours()).padStart(2, '0');
    const minutes = String(validDate.getMinutes()).padStart(2, '0');

    return {
        iso: validDate.toISOString(),
        ms: validDate.getTime(),
        dateStr: `${year}-${month}-${day}`,
        timeTag: `T${hours}${minutes}`,
    };
}

function resolveExtension(mimeType, originalFilename) {
    const mimeMap = {
        'image/jpeg': '.jpg',
        'image/jpg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp',
        'image/gif': '.gif',
        'image/heic': '.heic',
        'image/heif': '.heif',
        'image/avif': '.avif',
        'image/bmp': '.bmp',
    };

    if (mimeType) {
        const normalized = String(mimeType).toLowerCase().split(';')[0].trim();
        if (mimeMap[normalized]) return mimeMap[normalized];
    }

    if (originalFilename) {
        const match = String(originalFilename).toLowerCase().match(/(\.[a-z0-9]{2,5})$/);
        if (match && Object.values(mimeMap).includes(match[1])) {
            return match[1];
        }
    }

    return '.jpg';
}

/**
 * Pure-JS image header dimension parser (PNG, JPEG, GIF, WebP) with zero native deps.
 */
function parseImageDimensions(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null;

    if (
        buffer.length >= 24 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
    ) {
        return {
            width: buffer.readUInt32BE(16),
            height: buffer.readUInt32BE(20),
        };
    }

    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
        return {
            width: buffer.readUInt16LE(6),
            height: buffer.readUInt16LE(8),
        };
    }

    if (
        buffer.length >= 30 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP'
    ) {
        const chunk = buffer.toString('ascii', 12, 16);
        if (chunk === 'VP8X') {
            const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
            const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
            return { width, height };
        }
        if (chunk === 'VP8 ' && buffer.length >= 30) {
            return {
                width: buffer.readUInt16LE(26) & 0x3fff,
                height: buffer.readUInt16LE(28) & 0x3fff,
            };
        }
        if (chunk === 'VP8L' && buffer.length >= 25) {
            const bits = buffer.readUInt32LE(21);
            return {
                width: (bits & 0x3fff) + 1,
                height: ((bits >> 14) & 0x3fff) + 1,
            };
        }
    }

    if (buffer[0] === 0xff && buffer[1] === 0xd8) {
        let offset = 2;
        while (offset + 8 < buffer.length) {
            if (buffer[offset] !== 0xff) {
                offset += 1;
                continue;
            }
            while (offset < buffer.length && buffer[offset] === 0xff) offset += 1;
            if (offset >= buffer.length) break;
            const marker = buffer[offset];
            offset += 1;

            if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
                continue;
            }
            if (offset + 2 > buffer.length) break;
            const segLen = buffer.readUInt16BE(offset);
            if (segLen < 2 || offset + segLen > buffer.length) break;

            const isSof =
                (marker >= 0xc0 && marker <= 0xc3) ||
                (marker >= 0xc5 && marker <= 0xc7) ||
                (marker >= 0xc9 && marker <= 0xcb) ||
                (marker >= 0xcd && marker <= 0xcf);
            if (isSof && offset + 7 <= buffer.length) {
                return {
                    height: buffer.readUInt16BE(offset + 3),
                    width: buffer.readUInt16BE(offset + 5),
                };
            }
            offset += segLen;
        }
    }

    return null;
}

/**
 * Evaluate whether an extracted candidate image violates any enabled Media Exception Filters.
 */
function evaluatePhotoException(extracted, mediaFilters = {}) {
    if (!extracted) {
        return { skip: true, reason: 'Empty extraction result' };
    }

    if (extracted.skippedFiltered) {
        return { skip: true, reason: extracted.reason || 'Excluded by media filter' };
    }

    const filters = mediaFilters || {};
    const mime = String(extracted.mimeType || '').toLowerCase().split(';')[0].trim();

    if (filters.requireMediaViewer && extracted.isThumbnailFallback) {
        return {
            skip: true,
            reason: 'Did not open in Media Viewer (likely link, map, or document preview)',
        };
    }

    if (filters.excludeStickers && mime === 'image/webp') {
        return { skip: true, reason: 'Sticker (image/webp)' };
    }

    if (filters.excludeGifs && mime === 'image/gif') {
        return { skip: true, reason: 'Animated GIF (image/gif)' };
    }

    const minKb = Number(filters.minFileSizeKb) || 0;
    if (minKb > 0 && Buffer.isBuffer(extracted.buffer) && extracted.buffer.length < minKb * 1024) {
        const actualKb = Math.max(0.1, Math.round((extracted.buffer.length / 1024) * 10) / 10);
        return {
            skip: true,
            reason: `File too small (${actualKb} KB < min ${minKb} KB)`,
        };
    }

    const minPx = Number(filters.minImageDimensionPx) || 0;
    if (minPx > 0) {
        let width = Number(extracted.width) || 0;
        let height = Number(extracted.height) || 0;
        if ((!width || !height) && Buffer.isBuffer(extracted.buffer)) {
            const dims = parseImageDimensions(extracted.buffer);
            if (dims) {
                width = dims.width;
                height = dims.height;
            }
        }
        if (width > 0 && height > 0 && (width < minPx || height < minPx)) {
            return {
                skip: true,
                reason: `Image resolution too small (${width}x${height} < min ${minPx}px)`,
            };
        }
    }

    return { skip: false, reason: null };
}

function formatPhotoFilename(sequenceNumber, sha256, extension = '.jpg', isDuplicate = false) {
    const padded = String(sequenceNumber).padStart(3, '0');
    const shortHash = String(sha256).slice(0, 8).toLowerCase();
    const ext = extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
    const prefix = isDuplicate ? 'dup_' : '';
    return `${prefix}${padded}_${shortHash}${ext}`;
}

function renderFolderTemplate(template, tokens = {}) {
    const rawTemplate = String(template || '').trim() || DEFAULT_FALLBACK_FOLDER_TEMPLATE;
    const replaced = rawTemplate.replace(/\{(date|sender|match|time)\}/gi, (_full, key) => {
        const val = tokens[key.toLowerCase()];
        return val == null ? '' : String(val);
    });

    const sanitized = replaced
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_')
        .replace(/-{2,}/g, '-')
        .replace(/^[_.\s-]+|[_.\s-]+$/g, '')
        .slice(0, 120);

    return sanitized || `${tokens.sender || 'UnknownSender'}-${tokens.date || 'unknown'}`;
}

function buildBatchFolderName(dateStr, sender, anchorOrWindow) {
    const safeSender = resolveSenderIdentifier({ sender });
    return `${dateStr}_${safeSender}_${anchorOrWindow}`;
}

/**
 * Batch clustering engine supporting caption-fallback, hybrid, anchor, and time-window modes.
 */
class BatchManager {
    constructor(storage) {
        this.storage = storage;
    }

    _resolveTemplateBatch({
        existingBatches,
        template,
        tokens,
        groupName,
        outputRoot,
        sender,
        senderKey,
        anchorKey,
        timestamp,
    }) {
        const folderName = renderFolderTemplate(template, tokens);
        const existing = existingBatches.find((b) => b.folderName === folderName);
        if (existing) {
            return { batch: existing, isNew: false };
        }
        const created = this._createBatchRecord({
            folderName,
            groupName,
            outputRoot,
            sender,
            senderKey,
            anchorKey,
            timestamp,
        });
        return { batch: created, isNew: true };
    }

    resolveBatch({ sender, senderNumber, timestamp, caption, groupName = null, outputRoot = null }) {
        const settings = this.storage.getSettings();
        const { iso, ms, dateStr, timeTag } = formatDateParts(timestamp);
        const senderKey = resolveSenderIdentifier({ sender, senderNumber });
        const displaySender = senderNumber || sender || 'UnknownSender';
        const effectiveGroupName = String(groupName || settings.groupName || '').trim();
        const groupKey = effectiveGroupName.toLowerCase();
        const windowMs = (settings.timeWindowMinutes || 10) * 60 * 1000;
        const mode = settings.batchMode || 'caption-fallback';
        const matchedTemplate = settings.folderTemplate || DEFAULT_FOLDER_TEMPLATE;
        const fallbackTemplate = settings.fallbackFolderTemplate || DEFAULT_FALLBACK_FOLDER_TEMPLATE;

        const detectedAnchor =
            mode === 'time-window' ? null : extractAnchorCode(caption, settings.captionRegex);

        const existingBatches = this.storage.getBatches().filter((b) => {
            if (!groupKey) return true;
            const bGroup = String(b.groupName || '').trim().toLowerCase();
            return !bGroup || bGroup === groupKey;
        });

        // 1. Caption matches configured regex -> render matched folder template & merge
        if (detectedAnchor) {
            return this._resolveTemplateBatch({
                existingBatches,
                template: matchedTemplate,
                tokens: { date: dateStr, sender: senderKey, match: detectedAnchor, time: timeTag },
                groupName: effectiveGroupName,
                outputRoot,
                sender: displaySender,
                senderKey,
                anchorKey: detectedAnchor,
                timestamp: iso,
            });
        }

        // 2. Caption missing/non-matching in caption-fallback (or anchor) mode -> fallback template
        if (mode === 'caption-fallback' || mode === 'anchor') {
            return this._resolveTemplateBatch({
                existingBatches,
                template: fallbackTemplate,
                tokens: { date: dateStr, sender: senderKey, match: '', time: timeTag },
                groupName: effectiveGroupName,
                outputRoot,
                sender: displaySender,
                senderKey,
                anchorKey: dateStr,
                timestamp: iso,
            });
        }

        // 3. 'hybrid' or 'time-window' mode -> check recent same-sender batch within time window
        const sameSenderBatches = existingBatches
            .filter((b) => (b.senderKey || resolveSenderIdentifier({ sender: b.sender })) === senderKey)
            .sort((a, b) => new Date(b.lastTimestamp).getTime() - new Date(a.lastTimestamp).getTime());

        for (const candidate of sameSenderBatches) {
            const firstMs = new Date(candidate.firstTimestamp).getTime();
            const lastMs = new Date(candidate.lastTimestamp).getTime();
            if (
                (ms >= firstMs && ms <= lastMs) ||
                (ms >= firstMs && ms - lastMs <= windowMs) ||
                (ms <= lastMs && firstMs - ms <= windowMs)
            ) {
                return { batch: candidate, isNew: false };
            }
        }

        // 4. Fallback for hybrid mode
        if (mode === 'hybrid') {
            return this._resolveTemplateBatch({
                existingBatches,
                template: fallbackTemplate,
                tokens: { date: dateStr, sender: senderKey, match: '', time: timeTag },
                groupName: effectiveGroupName,
                outputRoot,
                sender: displaySender,
                senderKey,
                anchorKey: dateStr,
                timestamp: iso,
            });
        }

        // Pure time-window mode
        let folderName = buildBatchFolderName(dateStr, senderKey, timeTag);
        if (existingBatches.some((b) => b.folderName === folderName)) {
            let suffix = 2;
            while (existingBatches.some((b) => b.folderName === `${folderName}-${suffix}`)) {
                suffix += 1;
            }
            folderName = `${folderName}-${suffix}`;
        }

        const created = this._createBatchRecord({
            folderName,
            groupName: effectiveGroupName,
            outputRoot,
            sender: displaySender,
            senderKey,
            anchorKey: timeTag,
            timestamp: iso,
        });
        return { batch: created, isNew: true };
    }

    _createBatchRecord({ folderName, groupName = '', outputRoot = null, sender, senderKey, anchorKey, timestamp }) {
        const batch = {
            batchId: crypto.randomUUID(),
            folderName,
            groupName,
            ...(outputRoot ? { outputRoot } : {}),
            sender,
            senderKey: senderKey || resolveSenderIdentifier({ sender }),
            anchorKey,
            photoCount: 0,
            firstTimestamp: timestamp,
            lastTimestamp: timestamp,
            status: 'Queued',
            photos: [],
        };
        return this.storage.upsertBatch(batch);
    }

    buildManifest(batch) {
        return {
            batch: batch.folderName,
            batchId: batch.batchId,
            sender: batch.sender,
            anchorKey: batch.anchorKey,
            firstTimestamp: batch.firstTimestamp,
            lastTimestamp: batch.lastTimestamp,
            photoCount: batch.photoCount,
            updatedAt: new Date().toISOString(),
            photos: (batch.photos || []).map((item) => ({
                batch: item.batch || batch.folderName,
                sender: item.sender || batch.sender,
                timestamp: item.timestamp,
                caption: item.caption || '',
                sha256: item.sha256,
                filename: item.filename,
                ...(item.messageId ? { messageId: item.messageId } : {}),
                isDuplicate: Boolean(item.isDuplicate),
                ...(item.duplicateOf ? { duplicateOf: item.duplicateOf } : {}),
            })),
        };
    }
}

module.exports = {
    BatchManager,
    DEFAULT_FOLDER_TEMPLATE,
    DEFAULT_FALLBACK_FOLDER_TEMPLATE,
    computeSha256,
    extractPhoneDigits,
    resolveSenderIdentifier,
    sanitizeSender,
    sanitizeGroupFolderName,
    resolveGroupOutputFolder,
    sanitizeAnchorKey,
    extractAnchorCode,
    formatDateParts,
    resolveExtension,
    parseImageDimensions,
    evaluatePhotoException,
    formatPhotoFilename,
    renderFolderTemplate,
    buildBatchFolderName,
};
