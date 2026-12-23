/**
 * Pure, unit-testable parsing & timing helpers for WhatsApp Web extraction.
 */

function parsePrePlainText(attrValue, fallbackNow = new Date()) {
    if (!attrValue || typeof attrValue !== 'string') {
        return {
            sender: null,
            timestamp: fallbackNow.toISOString(),
        };
    }

    const trimmed = attrValue.trim();
    const match = trimmed.match(/^\[([^\]]+)\]\s*(.+?):?\s*$/);
    if (!match) {
        return {
            sender: trimmed.replace(/:\s*$/, '') || null,
            timestamp: fallbackNow.toISOString(),
        };
    }

    const rawDatePart = match[1].trim();
    const sender = match[2].trim() || null;
    const parsedDate = parseWhatsAppTimestamp(rawDatePart, fallbackNow);

    return {
        sender,
        timestamp: parsedDate.toISOString(),
    };
}

function parseWhatsAppTimestamp(raw, fallbackNow = new Date()) {
    // Format 1: "HH:MM[ AM/PM], DD/MM/YYYY" or "HH.MM, DD/MM/YYYY"
    const m1 = raw.match(
        /^(\d{1,2})[:.](\d{2})(?:\s*(AM|PM))?,\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/i
    );
    if (m1) {
        let hours = parseInt(m1[1], 10);
        const minutes = parseInt(m1[2], 10);
        const ampm = m1[3] ? m1[3].toUpperCase() : null;
        const partA = parseInt(m1[4], 10);
        const partB = parseInt(m1[5], 10);
        let year = parseInt(m1[6], 10);
        if (year < 100) year += 2000;

        if (ampm === 'PM' && hours < 12) hours += 12;
        if (ampm === 'AM' && hours === 12) hours = 0;

        let day = partA;
        let month = partB;
        if (partA <= 12 && partB > 12) {
            month = partA;
            day = partB;
        } else if (ampm && partA <= 12 && partB <= 12) {
            month = partA;
            day = partB;
        }

        const d = new Date(year, month - 1, day, hours, minutes, 0, 0);
        if (!Number.isNaN(d.getTime())) return d;
    }

    // Format 2: "YYYY-MM-DD HH:MM" or "YYYY/MM/DD, HH:MM"
    const m2 = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})[,\s]+(\d{1,2})[:.](\d{2})$/);
    if (m2) {
        const d = new Date(
            parseInt(m2[1], 10),
            parseInt(m2[2], 10) - 1,
            parseInt(m2[3], 10),
            parseInt(m2[4], 10),
            parseInt(m2[5], 10),
            0,
            0
        );
        if (!Number.isNaN(d.getTime())) return d;
    }

    const nativeParsed = new Date(raw);
    if (!Number.isNaN(nativeParsed.getTime())) return nativeParsed;

    return fallbackNow;
}

function randomBetween(minMs, maxMs) {
    const min = Math.max(0, Number(minMs) || 0);
    const max = Math.max(min, Number(maxMs) || min);
    return Math.floor(min + Math.random() * (max - min + 1));
}

async function interruptibleSleep(ms, shouldInterrupt) {
    const step = 200;
    let elapsed = 0;
    while (elapsed < ms) {
        if (typeof shouldInterrupt === 'function' && shouldInterrupt()) return false;
        const slice = Math.min(step, ms - elapsed);
        await new Promise((resolve) => setTimeout(resolve, slice));
        elapsed += slice;
    }
    return true;
}

/**
 * Parse WhatsApp Web's album slide counter caption inside media-viewer-modal ("2 of 40", "15 dari 41").
 */
function parseAlbumCounterCaption(text) {
    const trimmed = String(text || '').trim();
    const m = trimmed.match(/^(\d{1,4})\s+(?:of|dari|de|von|sur|\/)\s+(\d{1,4})$/i);
    if (!m) return null;
    const current = parseInt(m[1], 10);
    const total = parseInt(m[2], 10);
    if (!Number.isFinite(current) || !Number.isFinite(total) || total < 2 || current < 1 || current > total) {
        return null;
    }
    return { current, total };
}

/**
 * Merge a top-to-bottom viewport snapshot of photo messages into a chronological (oldest -> latest) list.
 */
function mergeChronologicalPhotoPass(orderedIds, itemsById, viewportItems) {
    if (!Array.isArray(viewportItems) || viewportItems.length === 0) {
        return 0;
    }

    let addedCount = 0;
    let firstSeenViewportIdx = -1;

    for (let i = 0; i < viewportItems.length; i += 1) {
        const item = viewportItems[i];
        const key = item.messageId;
        if (!key) continue;
        if (itemsById.has(key)) {
            if (firstSeenViewportIdx === -1) firstSeenViewportIdx = i;
            const prev = itemsById.get(key);
            if ((!prev.sender || prev.sender === 'UnknownSender') && item.sender && item.sender !== 'UnknownSender') {
                prev.sender = item.sender;
            }
            if (!prev.senderNumber && item.senderNumber) {
                prev.senderNumber = item.senderNumber;
            }
            if (!prev.caption && item.caption) {
                prev.caption = item.caption;
            }
        }
    }

    const leadingNew = [];
    const upperBound = firstSeenViewportIdx === -1 ? viewportItems.length : firstSeenViewportIdx;
    for (let i = 0; i < upperBound; i += 1) {
        const item = viewportItems[i];
        const key = item.messageId;
        if (!key || itemsById.has(key)) continue;
        itemsById.set(key, item);
        leadingNew.push(key);
        addedCount += 1;
    }

    if (leadingNew.length > 0) {
        if (firstSeenViewportIdx === -1) {
            orderedIds.unshift(...leadingNew);
        } else {
            const anchorKey = viewportItems[firstSeenViewportIdx].messageId;
            const anchorPos = orderedIds.indexOf(anchorKey);
            if (anchorPos >= 0) {
                orderedIds.splice(anchorPos, 0, ...leadingNew);
            } else {
                orderedIds.unshift(...leadingNew);
            }
        }
    }

    if (firstSeenViewportIdx !== -1) {
        let lastAnchorKey = viewportItems[firstSeenViewportIdx].messageId;
        for (let i = firstSeenViewportIdx + 1; i < viewportItems.length; i += 1) {
            const item = viewportItems[i];
            const key = item.messageId;
            if (!key) continue;
            if (itemsById.has(key)) {
                lastAnchorKey = key;
                continue;
            }
            itemsById.set(key, item);
            const anchorPos = orderedIds.indexOf(lastAnchorKey);
            if (anchorPos >= 0) {
                orderedIds.splice(anchorPos + 1, 0, key);
            } else {
                orderedIds.push(key);
            }
            lastAnchorKey = key;
            addedCount += 1;
        }
    }

    return addedCount;
}

const CHAT_TIME_ONLY_RE = /^\d{1,2}[:.]\d{2}(?:\s*[AP]M)?$/i;
const CHAT_DATE_ONLY_RE = /^\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?$/;
const CHAT_NUMERIC_ONLY_RE = /^\d{1,6}$/;
const CHAT_SECTION_HEADER_RE = /^(?:chats?|messages?|archived|pinned|groups?|grup|unread|favou?rites?|yesterday|kemarin|today|hari ini)$/i;

/**
 * Extract strictly ONE clean chat/group title per sidebar row, filtering out
 * message preview snippets (e.g. "40 photos"), timestamps, and unread counters.
 */
function extractCleanChatTitlesFromRows(rowSnapshots) {
    if (!Array.isArray(rowSnapshots) || rowSnapshots.length === 0) return [];
    const seen = new Set();
    const titles = [];

    for (const row of rowSnapshots) {
        const spans = Array.isArray(row?.spans) ? row.spans : [];
        if (spans.length === 0) continue;

        const rowTop = Number.isFinite(Number(row.rowTop)) ? Number(row.rowTop) : null;
        const rowHeight = Number.isFinite(Number(row.rowHeight)) ? Number(row.rowHeight) : 0;

        const valid = spans.filter((s) => {
            if (!s || s.isPreview) return false;
            const t = String(s.title || '').trim();
            if (!t || t.length > 120) return false;
            if (CHAT_TIME_ONLY_RE.test(t)) return false;
            if (CHAT_DATE_ONLY_RE.test(t)) return false;
            if (CHAT_NUMERIC_ONLY_RE.test(t)) return false;
            if (CHAT_SECTION_HEADER_RE.test(t)) return false;
            return true;
        });

        if (valid.length === 0) continue;

        let candidates = valid;
        if (rowTop !== null && rowHeight >= 36) {
            const topHalf = valid.filter(
                (s) => Number.isFinite(Number(s.top)) && Number(s.top) - rowTop <= rowHeight * 0.54
            );
            if (topHalf.length > 0) {
                candidates = topHalf;
            }
        }

        candidates.sort((a, b) => {
            if (Boolean(a.isHeaderHint) !== Boolean(b.isHeaderHint)) {
                return a.isHeaderHint ? -1 : 1;
            }
            const topA = Number.isFinite(Number(a.top)) ? Number(a.top) : 0;
            const topB = Number.isFinite(Number(b.top)) ? Number(b.top) : 0;
            if (Math.abs(topA - topB) > 4) return topA - topB;
            const leftA = Number.isFinite(Number(a.left)) ? Number(a.left) : 0;
            const leftB = Number.isFinite(Number(b.left)) ? Number(b.left) : 0;
            return leftA - leftB;
        });

        const picked = String(candidates[0].title || '').trim();
        if (!picked) continue;
        const key = picked.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        titles.push(picked);
    }

    return titles;
}

module.exports = {
    parsePrePlainText,
    parseWhatsAppTimestamp,
    parseAlbumCounterCaption,
    mergeChronologicalPhotoPass,
    extractCleanChatTitlesFromRows,
    randomBetween,
    interruptibleSleep,
};
