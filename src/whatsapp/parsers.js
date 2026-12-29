/**
 * Pure, unit-testable parsing & timing helpers for WhatsApp Web extraction.
 */

const MONTH_NAME_MAP = {
    jan: 1, january: 1, januari: 1,
    feb: 2, february: 2, februari: 2,
    mar: 3, march: 3, maret: 3,
    apr: 4, april: 4,
    may: 5, mei: 5,
    jun: 6, june: 6, juni: 6,
    jul: 7, july: 7, juli: 7,
    aug: 8, august: 8, agustus: 8, agu: 8, agt: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, oktober: 10, okt: 10,
    nov: 11, november: 11,
    dec: 12, december: 12, desember: 12, des: 12,
};

/**
 * Validate and normalize a local calendar date string in strict `YYYY-MM-DD` format.
 * Returns '' for empty/nullish input. Throws when `strict` is true and input is invalid.
 */
function normalizeDateOnlyString(raw, { strict = false, label = 'Date' } = {}) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return '';
    const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) {
        if (strict) throw new Error(`${label} must use YYYY-MM-DD format.`);
        return '';
    }
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    const probe = new Date(year, month - 1, day, 12, 0, 0, 0);
    if (
        Number.isNaN(probe.getTime()) ||
        probe.getFullYear() !== year ||
        probe.getMonth() !== month - 1 ||
        probe.getDate() !== day
    ) {
        if (strict) throw new Error(`${label} is not a valid calendar date (${trimmed}).`);
        return '';
    }
    return trimmed;
}

function parseDateOnlyBounds(dateFrom, dateTo) {
    const normFrom = normalizeDateOnlyString(dateFrom);
    const normTo = normalizeDateOnlyString(dateTo);
    let startMs = null;
    let endMs = null;
    if (normFrom) {
        const [y, m, d] = normFrom.split('-').map(Number);
        startMs = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
    }
    if (normTo) {
        const [y, m, d] = normTo.split('-').map(Number);
        endMs = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
    }
    return { dateFrom: normFrom, dateTo: normTo, startMs, endMs };
}

/**
 * Evaluate whether a WhatsApp message timestamp falls within an inclusive local calendar date range.
 * Unknown/unreadable timestamps are safely included (`match: true, relation: 'unknown'`).
 */
function evaluateDateRange(timestampIso, dateRange = {}, { hasExplicitDate = true } = {}) {
    const { dateFrom, dateTo, startMs, endMs } = parseDateOnlyBounds(
        dateRange?.dateFrom,
        dateRange?.dateTo
    );
    if (!dateFrom && !dateTo) {
        return { match: true, relation: 'unbounded' };
    }
    if (!hasExplicitDate || !timestampIso) {
        return { match: true, relation: 'unknown' };
    }
    const ms = Date.parse(String(timestampIso));
    if (!Number.isFinite(ms)) {
        return { match: true, relation: 'unknown' };
    }
    if (startMs !== null && ms < startMs) {
        return { match: false, relation: 'before' };
    }
    if (endMs !== null && ms > endMs) {
        return { match: false, relation: 'after' };
    }
    return { match: true, relation: 'in_range' };
}

/**
 * Parse WhatsApp Web chat date separator pills ("TODAY", "HARI INI", "YESTERDAY", "KEMARIN",
 * "26/12/2026", "26 December 2026", "26 Desember 2026", "December 26, 2026").
 */
function parseWhatsAppDateDivider(text, fallbackNow = new Date()) {
    const raw = String(text || '').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length > 48) return null;

    if (/^(?:today|hari ini)$/i.test(raw)) {
        return new Date(fallbackNow.getFullYear(), fallbackNow.getMonth(), fallbackNow.getDate(), 12, 0, 0, 0);
    }
    if (/^(?:yesterday|kemarin)$/i.test(raw)) {
        const d = new Date(fallbackNow.getFullYear(), fallbackNow.getMonth(), fallbackNow.getDate(), 12, 0, 0, 0);
        d.setDate(d.getDate() - 1);
        return d;
    }

    // Numeric date: DD/MM/YYYY or MM/DD/YYYY (also supports '-')
    const numMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
    if (numMatch) {
        const partA = parseInt(numMatch[1], 10);
        const partB = parseInt(numMatch[2], 10);
        let year = parseInt(numMatch[3], 10);
        if (year < 100) year += 2000;
        let day = partA;
        let month = partB;
        if (partA <= 12 && partB > 12) {
            month = partA;
            day = partB;
        }
        const d = new Date(year, month - 1, day, 12, 0, 0, 0);
        if (
            !Number.isNaN(d.getTime()) &&
            d.getFullYear() === year &&
            d.getMonth() === month - 1 &&
            d.getDate() === day
        ) {
            return d;
        }
        return null;
    }

    // ISO date: YYYY-MM-DD
    const isoMatch = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
    if (isoMatch) {
        const year = parseInt(isoMatch[1], 10);
        const month = parseInt(isoMatch[2], 10);
        const day = parseInt(isoMatch[3], 10);
        const d = new Date(year, month - 1, day, 12, 0, 0, 0);
        if (!Number.isNaN(d.getTime()) && d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day) {
            return d;
        }
        return null;
    }

    // "26 December 2026" or "26 Desember 2026" or "Sabtu, 26 Desember 2026"
    const dmyMatch = raw.match(/(?:^|,\s*)(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})$/);
    if (dmyMatch) {
        const day = parseInt(dmyMatch[1], 10);
        const month = MONTH_NAME_MAP[dmyMatch[2].toLowerCase()];
        const year = parseInt(dmyMatch[3], 10);
        if (month) {
            const d = new Date(year, month - 1, day, 12, 0, 0, 0);
            if (!Number.isNaN(d.getTime()) && d.getDate() === day) return d;
        }
    }

    // "December 26, 2026" or "Saturday, December 26, 2026"
    const mdyMatch = raw.match(/(?:^|,\s*)([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
    if (mdyMatch) {
        const month = MONTH_NAME_MAP[mdyMatch[1].toLowerCase()];
        const day = parseInt(mdyMatch[2], 10);
        const year = parseInt(mdyMatch[3], 10);
        if (month) {
            const d = new Date(year, month - 1, day, 12, 0, 0, 0);
            if (!Number.isNaN(d.getTime()) && d.getDate() === day) return d;
        }
    }

    return null;
}

function parsePrePlainText(attrValue, fallbackNow = new Date(), fallbackDate = null) {
    if (!attrValue || typeof attrValue !== 'string') {
        if (fallbackDate instanceof Date && !Number.isNaN(fallbackDate.getTime())) {
            return {
                sender: null,
                timestamp: fallbackDate.toISOString(),
                hasExplicitDate: true,
            };
        }
        return {
            sender: null,
            timestamp: fallbackNow.toISOString(),
            hasExplicitDate: false,
        };
    }

    const trimmed = attrValue.trim();
    const match = trimmed.match(/^\[([^\]]+)\]\s*(.+?):?\s*$/);
    if (!match) {
        if (fallbackDate instanceof Date && !Number.isNaN(fallbackDate.getTime())) {
            return {
                sender: trimmed.replace(/:\s*$/, '') || null,
                timestamp: fallbackDate.toISOString(),
                hasExplicitDate: true,
            };
        }
        return {
            sender: trimmed.replace(/:\s*$/, '') || null,
            timestamp: fallbackNow.toISOString(),
            hasExplicitDate: false,
        };
    }

    const rawDatePart = match[1].trim();
    const sender = match[2].trim() || null;
    const parsedResult = parseWhatsAppTimestamp(rawDatePart, fallbackNow, { returnMeta: true });
    if (parsedResult.parsed) {
        return {
            sender,
            timestamp: parsedResult.date.toISOString(),
            hasExplicitDate: true,
        };
    }
    if (fallbackDate instanceof Date && !Number.isNaN(fallbackDate.getTime())) {
        return {
            sender,
            timestamp: fallbackDate.toISOString(),
            hasExplicitDate: true,
        };
    }

    return {
        sender,
        timestamp: fallbackNow.toISOString(),
        hasExplicitDate: false,
    };
}

function parseWhatsAppTimestamp(raw, fallbackNow = new Date(), { returnMeta = false } = {}) {
    const finish = (date, parsed) => (returnMeta ? { date, parsed } : date);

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
        if (!Number.isNaN(d.getTime())) return finish(d, true);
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
        if (!Number.isNaN(d.getTime())) return finish(d, true);
    }

    const nativeParsed = new Date(raw);
    if (!Number.isNaN(nativeParsed.getTime())) return finish(nativeParsed, true);

    return finish(fallbackNow, false);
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
 * Parse WhatsApp Web's synthetic album data-id format: `album-<firstMsgId>-<lastMsgId>-<count>`.
 */
function parseSyntheticAlbumId(rawId) {
    const str = String(rawId || '').trim();
    const m = str.match(/^album-([^-]+)-([^-]+)-(\d+)$/i);
    if (!m) return null;
    return {
        rawId: str,
        firstId: m[1],
        lastId: m[2],
        count: parseInt(m[3], 10) || 0,
    };
}

/**
 * Merge a top-to-bottom viewport snapshot of photo messages into a chronological (oldest -> latest) list.
 * Coalesces overlapping WhatsApp synthetic `album-<first>-<last>-<count>` slices that share
 * the same `<first>` or `<last>` message anchor, always keeping the larger superset album.
 */
function mergeChronologicalPhotoPass(orderedIds, itemsById, viewportItems) {
    if (!Array.isArray(viewportItems) || viewportItems.length === 0) {
        return 0;
    }

    // Helper: detect if an incoming synthetic album overlaps an already-tracked synthetic album
    const findOverlappingSyntheticKey = (incomingId) => {
        const parsedIn = parseSyntheticAlbumId(incomingId);
        if (!parsedIn) return null;
        for (const existingKey of orderedIds) {
            if (existingKey === incomingId) continue;
            const parsedEx = parseSyntheticAlbumId(existingKey);
            if (!parsedEx) continue;
            if (parsedEx.firstId === parsedIn.firstId || parsedEx.lastId === parsedIn.lastId) {
                return { existingKey, parsedEx, parsedIn };
            }
        }
        return null;
    };

    // Normalize viewportItems against overlapping synthetic albums before positioning
    const normalizedViewport = [];
    for (const rawItem of viewportItems) {
        if (!rawItem || !rawItem.messageId) continue;
        const overlap = findOverlappingSyntheticKey(rawItem.messageId);
        if (overlap) {
            const { existingKey, parsedEx, parsedIn } = overlap;
            const existingItem = itemsById.get(existingKey);
            const inCount = Math.max(parsedIn.count, Number(rawItem.estimatedCount) || 0);
            const exCount = Math.max(parsedEx.count, Number(existingItem?.estimatedCount) || 0);

            if (inCount > exCount) {
                // Upgrade the tracked entry in-place to the larger superset album
                const pos = orderedIds.indexOf(existingKey);
                itemsById.delete(existingKey);
                const mergedItem = {
                    ...existingItem,
                    ...rawItem,
                    sender:
                        rawItem.sender && rawItem.sender !== 'UnknownSender'
                            ? rawItem.sender
                            : existingItem?.sender || rawItem.sender,
                    senderNumber: rawItem.senderNumber || existingItem?.senderNumber || null,
                    caption: rawItem.caption || existingItem?.caption || '',
                };
                itemsById.set(rawItem.messageId, mergedItem);
                if (pos >= 0) orderedIds[pos] = rawItem.messageId;
                normalizedViewport.push(mergedItem);
            } else {
                // Incoming is a smaller subset slice of an already-tracked superset album -> merge metadata & skip duplicate
                if (existingItem) {
                    if (
                        (!existingItem.sender || existingItem.sender === 'UnknownSender') &&
                        rawItem.sender &&
                        rawItem.sender !== 'UnknownSender'
                    ) {
                        existingItem.sender = rawItem.sender;
                    }
                    if (!existingItem.senderNumber && rawItem.senderNumber) {
                        existingItem.senderNumber = rawItem.senderNumber;
                    }
                    if (!existingItem.caption && rawItem.caption) {
                        existingItem.caption = rawItem.caption;
                    }
                    normalizedViewport.push(existingItem);
                }
            }
            continue;
        }
        normalizedViewport.push(rawItem);
    }

    let addedCount = 0;
    let firstSeenViewportIdx = -1;

    for (let i = 0; i < normalizedViewport.length; i += 1) {
        const item = normalizedViewport[i];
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
    const upperBound = firstSeenViewportIdx === -1 ? normalizedViewport.length : firstSeenViewportIdx;
    for (let i = 0; i < upperBound; i += 1) {
        const item = normalizedViewport[i];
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
            const anchorKey = normalizedViewport[firstSeenViewportIdx].messageId;
            const anchorPos = orderedIds.indexOf(anchorKey);
            if (anchorPos >= 0) {
                orderedIds.splice(anchorPos, 0, ...leadingNew);
            } else {
                orderedIds.unshift(...leadingNew);
            }
        }
    }

    if (firstSeenViewportIdx !== -1) {
        let lastAnchorKey = normalizedViewport[firstSeenViewportIdx].messageId;
        for (let i = firstSeenViewportIdx + 1; i < normalizedViewport.length; i += 1) {
            const item = normalizedViewport[i];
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
    normalizeDateOnlyString,
    parseDateOnlyBounds,
    evaluateDateRange,
    parseWhatsAppDateDivider,
    parsePrePlainText,
    parseWhatsAppTimestamp,
    parseAlbumCounterCaption,
    parseSyntheticAlbumId,
    mergeChronologicalPhotoPass,
    extractCleanChatTitlesFromRows,
    randomBetween,
    interruptibleSleep,
};
