/**
 * Pure, unit-testable caption search & album/burst companion filter for
 * on-demand "Download by Caption" WhatsApp extraction.
 */

function stripBidi(raw) {
    return String(raw || '').replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '');
}

/**
 * Compile a user caption search query into a normalized matcher descriptor.
 * - `matchMode`: 'any' | 'all' | 'regex'
 */
function parseCaptionQuery({ query = '', matchMode = 'any' } = {}) {
    const cleanMode = String(matchMode || 'any').trim().toLowerCase();
    const mode = cleanMode === 'all' || cleanMode === 'regex' ? cleanMode : 'any';
    const raw = stripBidi(query).trim();
    if (!raw) {
        throw new Error('Enter at least one caption keyword or regex pattern.');
    }

    if (mode === 'regex') {
        let regex;
        try {
            regex = new RegExp(raw, 'i');
        } catch (err) {
            throw new Error(`Invalid regex pattern: ${err.message}`);
        }
        return { mode, raw, keywords: [], regex };
    }

    const keywords = raw
        .split(/[,;\r\n]+/)
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
    if (keywords.length === 0) {
        throw new Error('Enter at least one caption keyword.');
    }
    return { mode, raw, keywords, regex: null };
}

/**
 * Check whether a single caption string matches a compiled caption query.
 */
function matchesCaption(caption, compiled) {
    if (!compiled) return false;
    const text = stripBidi(caption).trim();
    if (!text) return false;
    if (compiled.mode === 'regex') {
        return compiled.regex.test(text);
    }
    const lower = text.toLowerCase();
    if (compiled.mode === 'all') {
        return compiled.keywords.every((kw) => lower.includes(kw));
    }
    return compiled.keywords.some((kw) => lower.includes(kw));
}

function getSenderKey(item) {
    return String(item?.senderNumber || item?.sender || '')
        .trim()
        .toLowerCase();
}

function parseTimestampMs(iso) {
    if (!iso) return null;
    const ms = Date.parse(String(iso));
    return Number.isFinite(ms) ? ms : null;
}

/**
 * Filter chronologically ordered `pendingPhotos` by caption query.
 * When `includeCompanions` is true, uncaptioned photos immediately following (or in the
 * same album / same-sender burst window as) a matching captioned photo are kept too.
 */
function filterPendingByCaption(
    pendingPhotos,
    compiled,
    { includeCompanions = true, burstWindowMinutes = 10 } = {}
) {
    if (!Array.isArray(pendingPhotos) || pendingPhotos.length === 0) {
        return { matched: [], matchedDirectCount: 0, companionCount: 0, skippedCount: 0 };
    }

    const windowMs = Math.max(1, Number(burstWindowMinutes) || 10) * 60 * 1000;
    const matched = [];
    let matchedDirectCount = 0;
    let companionCount = 0;

    // Track last matching captioned item per sender for companion burst inheritance
    const lastMatchBySender = new Map();

    // Pass 1: forward propagation (cover/first photo carries caption, rest are empty)
    const keepFlags = new Array(pendingPhotos.length).fill(false);
    const directFlags = new Array(pendingPhotos.length).fill(false);

    for (let i = 0; i < pendingPhotos.length; i += 1) {
        const item = pendingPhotos[i];
        const caption = stripBidi(item?.caption || '').trim();
        const sender = getSenderKey(item);
        const tsMs = parseTimestampMs(item?.timestamp);

        if (caption) {
            if (matchesCaption(caption, compiled)) {
                keepFlags[i] = true;
                directFlags[i] = true;
                if (sender) lastMatchBySender.set(sender, { tsMs, index: i });
            } else if (sender) {
                // New non-matching caption from this sender closes previous burst
                lastMatchBySender.delete(sender);
            }
            continue;
        }

        // Empty caption: inherit from matching sender burst if allowed
        if (includeCompanions && sender && lastMatchBySender.has(sender)) {
            const prev = lastMatchBySender.get(sender);
            const withinTime =
                prev.tsMs === null || tsMs === null || Math.abs(tsMs - prev.tsMs) <= windowMs;
            if (withinTime) {
                keepFlags[i] = true;
                prev.tsMs = tsMs ?? prev.tsMs;
            }
        }
    }

    // Pass 2: backward propagation for drivers who send empty photos FIRST and put the caption on the LAST photo
    if (includeCompanions) {
        const nextMatchBySender = new Map();
        for (let i = pendingPhotos.length - 1; i >= 0; i -= 1) {
            const item = pendingPhotos[i];
            const caption = stripBidi(item?.caption || '').trim();
            const sender = getSenderKey(item);
            const tsMs = parseTimestampMs(item?.timestamp);

            if (caption) {
                if (directFlags[i] && sender) {
                    nextMatchBySender.set(sender, { tsMs, index: i });
                } else if (sender) {
                    nextMatchBySender.delete(sender);
                }
                continue;
            }

            if (!keepFlags[i] && sender && nextMatchBySender.has(sender)) {
                const next = nextMatchBySender.get(sender);
                const withinTime =
                    next.tsMs === null || tsMs === null || Math.abs(next.tsMs - tsMs) <= windowMs;
                if (withinTime) {
                    keepFlags[i] = true;
                    next.tsMs = tsMs ?? next.tsMs;
                }
            }
        }
    }

    for (let i = 0; i < pendingPhotos.length; i += 1) {
        if (!keepFlags[i]) continue;
        matched.push(pendingPhotos[i]);
        if (directFlags[i]) matchedDirectCount += 1;
        else companionCount += 1;
    }

    return {
        matched,
        matchedDirectCount,
        companionCount,
        skippedCount: pendingPhotos.length - matched.length,
    };
}

module.exports = {
    parseCaptionQuery,
    matchesCaption,
    filterPendingByCaption,
};
