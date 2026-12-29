const { SELECTORS } = require('./selectors');
const {
    parsePrePlainText,
    parseWhatsAppDateDivider,
    evaluateDateRange,
    mergeChronologicalPhotoPass,
    extractCleanChatTitlesFromRows,
    randomBetween,
    interruptibleSleep,
} = require('./parsers');
const { performMainScrollAction, scrollUpHistoryStep } = require('./scroller');

/**
 * Detect or activate WhatsApp Web sidebar filter tabs & custom Lists/Categories.
 * Single DOM traversal handles both `listChatCategories` and `selectChatCategory`.
 */
async function inspectOrClickFilterTabs(page, target = null) {
    return page.evaluate(
        ({ tabSelectors, paneSelector, clickTarget }) => {
            const side = document.querySelector('#side') || document.body;
            const pane = document.querySelector(paneSelector);
            const paneTop = pane ? pane.getBoundingClientRect().top : 9999;

            const seenEl = new Set();
            const rawButtons = [];
            for (const sel of tabSelectors) {
                for (const el of Array.from(document.querySelectorAll(sel))) {
                    if (!seenEl.has(el)) {
                        seenEl.add(el);
                        rawButtons.push(el);
                    }
                }
            }
            if (rawButtons.length === 0 && side) {
                for (const el of Array.from(side.querySelectorAll('button, [role="tab"]'))) {
                    const rect = el.getBoundingClientRect();
                    if (
                        rect.width >= 28 &&
                        rect.height >= 20 &&
                        rect.height <= 48 &&
                        rect.bottom <= paneTop + 8 &&
                        rect.top >= 40 &&
                        !seenEl.has(el)
                    ) {
                        seenEl.add(el);
                        rawButtons.push(el);
                    }
                }
            }

            if (clickTarget) {
                const match =
                    rawButtons.find((el) => clickTarget.id && (el.getAttribute('id') || '').trim() === clickTarget.id) ||
                    rawButtons.find(
                        (el) =>
                            (el.textContent || el.getAttribute('aria-label') || '')
                                .replace(/\s+/g, ' ')
                                .trim()
                                .toLowerCase() === String(clickTarget.label || '').toLowerCase()
                    );
                if (!match) return false;
                const alreadyActive =
                    match.getAttribute('aria-selected') === 'true' ||
                    match.getAttribute('aria-pressed') === 'true';
                if (!alreadyActive) match.click();
                return true;
            }

            const results = [];
            const seenLabels = new Set();
            const GROUPS_RE = /^(?:groups?|grup|grupos|groupes|gruppen|gruppi)$/i;
            const ALL_RE = /^(?:all|semua|todos|tous|alle)$/i;
            const UNREAD_RE = /^(?:unread|belum dibaca|no le[ií]dos|non lus|ungelesen)$/i;
            const FAV_RE = /^(?:favou?rites?|favorit|favoritos|favoris|favoriten)$/i;

            for (let idx = 0; idx < rawButtons.length; idx += 1) {
                const el = rawButtons[idx];
                const rect = el.getBoundingClientRect();
                if (rect.width < 16 || rect.height < 16) continue;

                const label = (el.textContent || el.getAttribute('aria-label') || '')
                    .replace(/\s+/g, ' ')
                    .trim();
                if (!label || label.length > 48 || label === '+' || /^\d+$/.test(label)) continue;

                const id = (el.getAttribute('id') || '').trim();
                const testId = (el.getAttribute('data-testid') || '').trim();
                const key = label.toLowerCase();
                if (seenLabels.has(key)) continue;
                seenLabels.add(key);

                let kind = 'list';
                if (/group/i.test(id) || /group/i.test(testId) || GROUPS_RE.test(label)) kind = 'groups';
                else if (/^all[-_]?filter/i.test(id) || ALL_RE.test(label)) kind = 'all';
                else if (/unread/i.test(id) || UNREAD_RE.test(label)) kind = 'unread';
                else if (/fav/i.test(id) || FAV_RE.test(label)) kind = 'favorites';

                const active =
                    el.getAttribute('aria-selected') === 'true' ||
                    el.getAttribute('aria-pressed') === 'true' ||
                    el.getAttribute('data-active') === 'true';

                results.push({
                    id: id || `${kind}-${idx}`,
                    label,
                    kind,
                    isDefaultGroups: kind === 'groups',
                    active,
                });
            }

            return results;
        },
        { tabSelectors: SELECTORS.chatFilterTabs, paneSelector: SELECTORS.chatListPane, clickTarget: target }
    );
}

async function listChatCategories(extractor) {
    if (!extractor.isOpen()) return [];
    const loggedIn = await extractor.page
        .locator(SELECTORS.chatListPane)
        .first()
        .isVisible()
        .catch(() => false);
    if (!loggedIn) return [];
    return inspectOrClickFilterTabs(extractor.page, null);
}

async function selectChatCategory(extractor, requestedCategory = 'groups', categories = []) {
    const wanted = String(requestedCategory || 'groups').trim().toLowerCase();
    if (!categories || categories.length === 0) return null;

    let target = null;
    if (!wanted || wanted === 'groups' || wanted === 'default') {
        target = categories.find((c) => c.kind === 'groups') || categories[0];
    } else {
        target =
            categories.find((c) => c.label.toLowerCase() === wanted) ||
            categories.find((c) => c.id.toLowerCase() === wanted) ||
            categories.find((c) => c.kind === wanted) ||
            categories.find((c) => c.kind === 'groups') ||
            categories[0];
    }
    if (!target) return null;

    const clicked = await inspectOrClickFilterTabs(extractor.page, target);
    if (clicked) {
        await new Promise((r) => setTimeout(r, 650));
    }
    return target.label;
}

async function listAvailableChats(extractor, options = {}) {
    const category = typeof options === 'string' ? options : options?.category || 'groups';
    const maxScrollSteps = Math.max(1, Math.min(40, Number(options?.maxScrollSteps) || 15));
    const shouldInterrupt = typeof options?.shouldInterrupt === 'function' ? options.shouldInterrupt : () => false;

    if (!extractor.isOpen()) {
        return { categories: [], selectedCategory: null, groups: [], scannedSteps: 0 };
    }
    const loggedIn = await extractor.page
        .locator(SELECTORS.chatListPane)
        .first()
        .isVisible()
        .catch(() => false);
    if (!loggedIn) {
        return { categories: [], selectedCategory: null, groups: [], scannedSteps: 0 };
    }

    await extractor._dismissBlockingOverlays();
    await extractor._clearSidebarSearchIfActive();

    const categories = await listChatCategories(extractor);
    const selectedCategory = await selectChatCategory(extractor, category, categories);

    await extractor.page
        .evaluate((paneSelector) => {
            const pane = document.querySelector(paneSelector);
            if (pane) pane.scrollTop = 0;
        }, SELECTORS.chatListPane)
        .catch(() => { });
    await interruptibleSleep(300, shouldInterrupt);

    const seen = new Set();
    const orderedGroups = [];
    let scannedSteps = 0;

    for (let step = 0; step <= maxScrollSteps; step += 1) {
        if (shouldInterrupt()) break;
        scannedSteps += 1;

        const rowSnapshots = await extractor.page.evaluate(
            ({ paneSelector, rowSelector }) => {
                const pane = document.querySelector(paneSelector);
                if (!pane) return [];
                let rows = Array.from(document.querySelectorAll(rowSelector));
                if (rows.length === 0) {
                    rows = Array.from(pane.querySelectorAll('div[tabindex="-1"], div[aria-selected]'));
                }

                return rows.map((row) => {
                    const rowRect = row.getBoundingClientRect();
                    const spans = Array.from(row.querySelectorAll('span[title]')).map((s) => {
                        const rect = s.getBoundingClientRect();
                        const isPreview = Boolean(
                            s.closest(
                                '[data-testid*="last-msg"], [data-testid*="msg-meta"], [data-testid*="icon-unread"], [data-testid*="cell-frame-secondary"]'
                            )
                        );
                        const isHeaderHint = Boolean(
                            s.closest('[data-testid*="cell-frame-title"], [role="gridcell"] > div:first-child')
                        );
                        return {
                            title: (s.getAttribute('title') || '').trim(),
                            top: rect.top,
                            left: rect.left,
                            isPreview,
                            isHeaderHint,
                        };
                    });
                    return { rowTop: rowRect.top, rowHeight: rowRect.height, spans };
                });
            },
            { paneSelector: SELECTORS.chatListPane, rowSelector: SELECTORS.chatListRow }
        );

        for (const title of extractCleanChatTitlesFromRows(rowSnapshots)) {
            const key = title.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                orderedGroups.push(title);
            }
        }

        if (step >= maxScrollSteps) break;

        const moved = await extractor.page.evaluate((paneSelector) => {
            const pane = document.querySelector(paneSelector);
            if (!pane) return false;
            const before = pane.scrollTop;
            const stepPx = Math.max(280, Math.floor(pane.clientHeight * 0.78));
            pane.scrollTop = Math.min(pane.scrollHeight, before + stepPx);
            return pane.scrollTop > before + 4;
        }, SELECTORS.chatListPane);

        if (!moved) break;
        await interruptibleSleep(360, shouldInterrupt);
    }

    await extractor.page
        .evaluate((paneSelector) => {
            const pane = document.querySelector(paneSelector);
            if (pane) pane.scrollTop = 0;
        }, SELECTORS.chatListPane)
        .catch(() => { });

    const updatedCategories = categories.map((c) => ({
        ...c,
        active: selectedCategory ? c.label.toLowerCase() === selectedCategory.toLowerCase() : c.active,
    }));

    return {
        categories: updatedCategories,
        selectedCategory: selectedCategory || 'Groups',
        groups: orderedGroups,
        scannedSteps,
    };
}

async function scanVisiblePhotoMessages(page, mediaFilters = {}) {
    const filters = {
        excludeLinkPreviews: mediaFilters?.excludeLinkPreviews !== false,
        excludeStickers: mediaFilters?.excludeStickers !== false,
        excludeEmojis: mediaFilters?.excludeEmojis !== false,
        excludeGifs: mediaFilters?.excludeGifs !== false,
        excludeDocumentsAndAvatars: mediaFilters?.excludeDocumentsAndAvatars !== false,
    };

    const rawItems = await page.evaluate(
        ({
            messageRowSelector,
            prePlainTextSelector,
            messageImageSelector,
            captionSelectors,
            authorSelector,
            albumCellSelector,
            albumOverflowSelector,
            filters,
        }) => {
            const rows = Array.from(document.querySelectorAll(messageRowSelector));
            const results = [];
            let lastKnownSender = null;
            let lastKnownSenderNumber = null;

            // Map each message row to its nearest preceding chat date separator divider (e.g. "TODAY", "26/12/2026", "26 Desember 2026")
            const dividerByRow = new Map();
            const DATE_DIVIDER_RE =
                /^(?:today|hari ini|yesterday|kemarin|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2}|(?:[A-Za-z]+,\s*)?\d{1,2}\s+[A-Za-z]+\.?\s+\d{4}|(?:[A-Za-z]+,\s*)?[A-Za-z]+\.?\s+\d{1,2},?\s+\d{4})$/i;
            const mainRoot = document.querySelector('#main');
            if (mainRoot && rows.length > 0) {
                const rowSet = new Set(rows);
                let activeDividerText = null;
                const walker = document.createTreeWalker(mainRoot, NodeFilter.SHOW_ELEMENT);
                let node = walker.nextNode();
                while (node) {
                    if (rowSet.has(node)) {
                        if (activeDividerText) dividerByRow.set(node, activeDividerText);
                    } else if (
                        node.tagName === 'SPAN' &&
                        node.children.length === 0 &&
                        !node.closest('[data-id]') &&
                        !node.closest('header') &&
                        !node.closest('footer')
                    ) {
                        const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
                        if (txt.length >= 4 && txt.length <= 48 && DATE_DIVIDER_RE.test(txt)) {
                            activeDividerText = txt;
                        }
                    }
                    node = walker.nextNode();
                }
            }

            const PHONE_ONLY_RE = /^\+?\d[\d\s().-]{6,}\d$/;
            const PLUS_BADGE_RE = /^\+(\d{1,4})$/;
            const TIME_ONLY_RE = /^\d{1,2}[:.]\d{2}(?:\s*[AP]M)?$/i;

            function extractPhoneFromId(dataId) {
                const m = String(dataId || '').match(/_(\d{7,15})@(?:c\.us|s\.whatsapp\.net)/i);
                return m ? m[1] : null;
            }

            function isExcludedImage(img) {
                const rect = img.getBoundingClientRect();
                if (rect.width < 80 || rect.height < 80) return true;

                const src = String(img.getAttribute('src') || '');
                const alt = String(img.getAttribute('alt') || '');
                const cls = String(img.className || '');

                if (img.closest('[data-testid="quoted-message"]')) return true;

                if (filters.excludeEmojis) {
                    if (
                        img.hasAttribute('data-plain-text') ||
                        /\bemoji\b/i.test(cls) ||
                        /emoji/i.test(src) ||
                        img.closest('[data-testid*="reaction" i], [aria-label*="reaction" i]')
                    ) {
                        return true;
                    }
                }

                if (filters.excludeStickers) {
                    if (
                        /sticker/i.test(alt) ||
                        /^data:image\/webp/i.test(src) ||
                        img.closest('[data-testid*="sticker" i], [aria-label*="sticker" i]')
                    ) {
                        return true;
                    }
                }

                if (filters.excludeGifs) {
                    if (
                        /^data:image\/gif/i.test(src) ||
                        img.closest('[data-testid*="gif" i], [aria-label*="GIF"]')
                    ) {
                        return true;
                    }
                }

                if (filters.excludeLinkPreviews) {
                    if (
                        img.closest(
                            'a[href], [data-testid*="link-preview" i], [data-testid*="location" i], [data-testid*="map" i], [aria-label*="location" i], [aria-label*="map" i]'
                        )
                    ) {
                        return true;
                    }
                }

                if (filters.excludeDocumentsAndAvatars) {
                    if (
                        /pps\.whatsapp\.net/i.test(src) ||
                        img.closest(
                            '[data-testid*="document" i], [data-testid*="doc-" i], [data-testid*="vcard" i], [data-testid*="contact" i], [data-testid*="avatar" i]'
                        )
                    ) {
                        return true;
                    }
                    const style = window.getComputedStyle(img);
                    const br = style.borderRadius || '';
                    if (br === '50%' || (br.endsWith('px') && parseFloat(br) >= Math.min(rect.width, rect.height) / 2 - 2)) {
                        return true;
                    }
                }

                return false;
            }

            function collectUniquePhotoTiles(row) {
                const cells = Array.from(row.querySelectorAll(albumCellSelector));
                if (cells.length > 0) {
                    const cellImgs = [];
                    for (const cell of cells) {
                        const imgs = Array.from(cell.querySelectorAll(messageImageSelector)).filter(
                            (img) => !isExcludedImage(img)
                        );
                        if (imgs.length === 0) continue;
                        const blobImg = imgs.find((i) => (i.getAttribute('src') || '').startsWith('blob:'));
                        cellImgs.push(blobImg || imgs[0]);
                    }
                    if (cellImgs.length > 0) return { photoImgs: cellImgs, albumCellCount: cells.length };
                }

                const rawImgs = Array.from(row.querySelectorAll(messageImageSelector)).filter(
                    (img) => !isExcludedImage(img)
                );

                const grouped = [];
                const seenProviders = new Set();
                for (const img of rawImgs) {
                    const provider = img.closest('[data-testid="media-url-provider"]');
                    if (provider) {
                        if (seenProviders.has(provider)) {
                            if ((img.getAttribute('src') || '').startsWith('blob:')) {
                                const existingIdx = grouped.findIndex(
                                    (g) => g.closest('[data-testid="media-url-provider"]') === provider
                                );
                                if (existingIdx >= 0) grouped[existingIdx] = img;
                            }
                            continue;
                        }
                        seenProviders.add(provider);
                        grouped.push(img);
                        continue;
                    }

                    const rc = img.getBoundingClientRect();
                    const dupIdx = grouped.findIndex((prev) => {
                        const pr = prev.getBoundingClientRect();
                        return Math.abs(pr.top - rc.top) < 16 && Math.abs(pr.left - rc.left) < 16;
                    });
                    if (dupIdx >= 0) {
                        if ((img.getAttribute('src') || '').startsWith('blob:')) {
                            grouped[dupIdx] = img;
                        }
                        continue;
                    }
                    grouped.push(img);
                }

                return { photoImgs: grouped, albumCellCount: 0 };
            }

            for (const row of rows) {
                const rawMessageId = row.getAttribute('data-id') || '';
                const preEl = row.querySelector(prePlainTextSelector);
                const prePlainText = preEl ? preEl.getAttribute('data-pre-plain-text') : null;

                let rowSender = null;
                let rowSenderNumber = extractPhoneFromId(rawMessageId);

                if (prePlainText) {
                    const senderMatch = prePlainText.match(/^\[[^\]]+\]\s*(.+?):?\s*$/);
                    if (senderMatch && senderMatch[1]) {
                        const candidate = senderMatch[1].trim();
                        if (PHONE_ONLY_RE.test(candidate)) rowSenderNumber = candidate;
                        else rowSender = candidate;
                    }
                }

                const { photoImgs, albumCellCount } = collectUniquePhotoTiles(row);

                for (const el of Array.from(row.querySelectorAll(authorSelector))) {
                    const text = (el.textContent || '').trim();
                    if (!text || text.length > 60) continue;
                    if (PHONE_ONLY_RE.test(text)) rowSenderNumber = text;
                    else if (!rowSender) rowSender = text.replace(/^~\s*/, '').trim();
                }

                const firstImgTop =
                    photoImgs.length > 0
                        ? photoImgs[0].getBoundingClientRect().top
                        : row.getBoundingClientRect().top + 48;

                if (!rowSender || !rowSenderNumber) {
                    const headerNodes = Array.from(row.querySelectorAll('span')).filter(
                        (el) => el.children.length === 0
                    );
                    for (const el of headerNodes) {
                        if (
                            el.closest(
                                'span[data-testid*="caption"], span[data-testid="selectable-text"], span.selectable-text'
                            )
                        ) {
                            continue;
                        }
                        const rect = el.getBoundingClientRect();
                        if (rect.height === 0 || rect.top > firstImgTop + 8) continue;

                        const text = (el.textContent || '').trim();
                        if (!text || text.length > 60 || TIME_ONLY_RE.test(text) || PLUS_BADGE_RE.test(text)) {
                            continue;
                        }

                        if (!rowSenderNumber && PHONE_ONLY_RE.test(text)) rowSenderNumber = text;
                        else if (!rowSender && text.length <= 45) rowSender = text.replace(/^~\s*/, '').trim();
                    }
                }

                if (rowSender) lastKnownSender = rowSender;
                if (rowSenderNumber) lastKnownSenderNumber = rowSenderNumber;

                if (photoImgs.length === 0) continue;

                let plusOverlayCount = 0;
                const badgeEl = row.querySelector(albumOverflowSelector);
                if (badgeEl) {
                    const m = (badgeEl.textContent || '').trim().match(PLUS_BADGE_RE);
                    if (m) plusOverlayCount = parseInt(m[1], 10) || 0;
                }
                if (plusOverlayCount === 0) {
                    for (const el of Array.from(row.querySelectorAll('span, div'))) {
                        if (el.children.length > 0) continue;
                        const m = (el.textContent || '').trim().match(PLUS_BADGE_RE);
                        if (m) {
                            const parsed = parseInt(m[1], 10);
                            if (parsed > 0) {
                                plusOverlayCount = parsed;
                                break;
                            }
                        }
                    }
                }

                const isAlbumGrid =
                    plusOverlayCount > 0 ||
                    albumCellCount >= 2 ||
                    photoImgs.length >= 2 ||
                    Boolean(row.querySelector('[data-testid*="album" i]'));

                if (!isAlbumGrid) {
                    const isVideo = Boolean(
                        row.querySelector(
                            'video, span[data-icon="media-play"], span[data-icon="video-play"], [data-testid="media-play"]'
                        )
                    );
                    if (isVideo) continue;

                    if (
                        filters.excludeStickers &&
                        row.querySelector('[data-testid*="sticker" i], [aria-label*="sticker" i]')
                    ) {
                        continue;
                    }

                    if (
                        filters.excludeGifs &&
                        row.querySelector('span[data-icon="media-gif"], span[data-icon="gif"], [data-testid*="gif" i]')
                    ) {
                        continue;
                    }

                    if (
                        filters.excludeDocumentsAndAvatars &&
                        row.querySelector(
                            '[data-testid*="document" i], span[data-icon*="document" i], span[data-icon*="pdf" i], [data-testid*="vcard" i]'
                        )
                    ) {
                        continue;
                    }

                    if (filters.excludeLinkPreviews) {
                        const hasLinkOrMap = Boolean(
                            row.querySelector(
                                'a[href^="http"], [data-testid*="link-preview" i], [data-testid*="location" i]'
                            )
                        );
                        const hasRealPhotoBlob = Boolean(
                            row.querySelector('[data-testid="media-url-provider"] img[src^="blob:"], img[src^="blob:"]')
                        );
                        if (hasLinkOrMap && !hasRealPhotoBlob) continue;
                    }
                }

                let caption = '';
                for (const capSel of captionSelectors) {
                    for (const capEl of Array.from(row.querySelectorAll(capSel))) {
                        const rect = capEl.getBoundingClientRect();
                        if (photoImgs.length > 0 && rect.bottom <= firstImgTop + 8) continue;
                        const txt = (capEl.innerText || capEl.textContent || '').trim();
                        if (
                            !txt ||
                            TIME_ONLY_RE.test(txt) ||
                            PLUS_BADGE_RE.test(txt) ||
                            PHONE_ONLY_RE.test(txt) ||
                            txt === rowSender ||
                            txt === `~ ${rowSender}`
                        ) {
                            continue;
                        }
                        caption = txt;
                        break;
                    }
                    if (caption) break;
                }

                const resolvedSender = rowSender || lastKnownSender;
                const resolvedSenderNumber = rowSenderNumber || lastKnownSenderNumber;

                if (isAlbumGrid) {
                    const tileCount = albumCellCount || photoImgs.length;
                    const estimatedCount = plusOverlayCount > 0 ? 3 + plusOverlayCount : tileCount;
                    results.push({
                        kind: 'album',
                        messageId: rawMessageId,
                        albumId: rawMessageId,
                        rawMessageId,
                        visibleTileCount: tileCount,
                        plusOverlayCount,
                        estimatedCount,
                        imgIndex: 0,
                        prePlainText,
                        dividerText: dividerByRow.get(row) || null,
                        fallbackSender: resolvedSender,
                        senderNumber: resolvedSenderNumber,
                        caption,
                        thumbSrc: photoImgs[0].getAttribute('src') || '',
                    });
                } else {
                    results.push({
                        kind: 'photo',
                        messageId: rawMessageId,
                        rawMessageId,
                        imgIndex: 0,
                        prePlainText,
                        dividerText: dividerByRow.get(row) || null,
                        fallbackSender: resolvedSender,
                        senderNumber: resolvedSenderNumber,
                        caption,
                        thumbSrc: photoImgs[0].getAttribute('src') || '',
                    });
                }
            }

            return results;
        },
        {
            messageRowSelector: SELECTORS.messageRow,
            prePlainTextSelector: SELECTORS.prePlainText,
            messageImageSelector: SELECTORS.messageImage,
            captionSelectors: SELECTORS.captionText,
            authorSelector: SELECTORS.authorLabel,
            albumCellSelector: SELECTORS.albumGridCell,
            albumOverflowSelector: SELECTORS.albumOverflowBadge,
            filters,
        }
    );

    return rawItems.map((item) => {
        const dividerDate = item.dividerText ? parseWhatsAppDateDivider(item.dividerText) : null;
        const parsed = parsePrePlainText(item.prePlainText, new Date(), dividerDate);
        return {
            kind: item.kind || 'photo',
            messageId: item.messageId,
            albumId: item.albumId || null,
            rawMessageId: item.rawMessageId || item.messageId,
            visibleTileCount: item.visibleTileCount || 1,
            plusOverlayCount: item.plusOverlayCount || 0,
            estimatedCount: item.estimatedCount || 1,
            imgIndex: item.imgIndex || 0,
            sender: parsed.sender || item.fallbackSender || 'UnknownSender',
            senderNumber: item.senderNumber || null,
            timestamp: parsed.timestamp,
            hasExplicitTimestamp: Boolean(parsed.hasExplicitDate),
            caption: item.caption || '',
            thumbSrc: item.thumbSrc,
        };
    });
}

async function scanFullGroupHistory(extractor, {
    isAlreadyDownloaded,
    isAlbumCompleted,
    getAlbumDownloadedCount,
    mediaFilters,
    dateRange = null,
    earlyStopBufferSteps = 2,
    onProgress,
    countMatched,
    shouldInterrupt,
    shouldFinishEarly,
    scrollDelayMinMs = 2000,
    scrollDelayMaxMs = 4500,
    maxSteps = 5000,
} = {}) {
    const checkDownloaded = typeof isAlreadyDownloaded === 'function' ? isAlreadyDownloaded : () => false;
    const checkAlbumDone = typeof isAlbumCompleted === 'function' ? isAlbumCompleted : () => false;
    const countAlbumDone = typeof getAlbumDownloadedCount === 'function' ? getAlbumDownloadedCount : () => 0;
    const hasDateFilter = Boolean(dateRange && (dateRange.dateFrom || dateRange.dateTo));
    const hasStartDate = Boolean(dateRange && dateRange.dateFrom);
    const stopBuffer = Math.max(1, Number(earlyStopBufferSteps) || 2);

    const isItemInDateRange = (item) =>
        evaluateDateRange(item?.timestamp, dateRange, {
            hasExplicitDate: item?.hasExplicitTimestamp !== false,
        });

    await performMainScrollAction(extractor.page, 'bottom');
    await interruptibleSleep(600, shouldInterrupt);

    const orderedIds = [];
    const itemsById = new Map();
    let scrollSteps = 0;
    let reachedTop = false;
    let stoppedEarlyByDate = false;
    let finishedEarly = false;
    let beforeStartStreak = 0;
    let interrupted = false;

    const computeCounts = () => {
        let scannedTotal = 0;
        let alreadyDownloaded = 0;
        let pendingCount = 0;
        let skippedOutOfRangeCount = 0;

        for (const id of orderedIds) {
            const item = itemsById.get(id);
            if (!item) continue;
            const est = item.kind === 'album' ? Math.max(1, Number(item.estimatedCount) || 1) : 1;
            scannedTotal += est;

            if (hasDateFilter && !isItemInDateRange(item).match) {
                skippedOutOfRangeCount += est;
                continue;
            }

            if (item.kind === 'album') {
                if (checkAlbumDone(item.albumId || item.messageId)) {
                    alreadyDownloaded += est;
                } else {
                    const doneSoFar = Math.min(est, countAlbumDone(item.albumId || item.messageId));
                    alreadyDownloaded += doneSoFar;
                    pendingCount += Math.max(1, est - doneSoFar);
                }
            } else if (checkDownloaded(item.messageId)) {
                alreadyDownloaded += 1;
            } else {
                pendingCount += 1;
            }
        }

        const matchedCount =
            typeof countMatched === 'function'
                ? countMatched(orderedIds.map((id) => itemsById.get(id)).filter(Boolean))
                : pendingCount;
        return { scannedTotal, alreadyDownloaded, pendingCount, matchedCount, skippedOutOfRangeCount, scrollSteps };
    };

    const checkEarlyStop = (viewportItems) => {
        if (!hasStartDate || !Array.isArray(viewportItems) || viewportItems.length === 0) return false;
        const explicitItems = viewportItems.filter((item) => item && item.hasExplicitTimestamp !== false);
        if (explicitItems.length === 0) return false;
        const allBeforeStart = explicitItems.every((item) => isItemInDateRange(item).relation === 'before');
        if (allBeforeStart) {
            beforeStartStreak += 1;
        } else {
            beforeStartStreak = 0;
        }
        return beforeStartStreak >= stopBuffer;
    };

    while (scrollSteps < maxSteps) {
        if (shouldInterrupt && shouldInterrupt()) {
            interrupted = true;
            break;
        }

        const visiblePhotos = await scanVisiblePhotoMessages(extractor.page, mediaFilters);
        mergeChronologicalPhotoPass(orderedIds, itemsById, visiblePhotos);

        if (typeof onProgress === 'function') onProgress(computeCounts());
        if (shouldInterrupt && shouldInterrupt()) {
            interrupted = true;
            break;
        }
        if (shouldFinishEarly && shouldFinishEarly()) {
            finishedEarly = true;
            break;
        }

        if (checkEarlyStop(visiblePhotos)) {
            stoppedEarlyByDate = true;
            break;
        }

        const stepResult = await scrollUpHistoryStep(extractor.page, shouldInterrupt);
        if (shouldInterrupt && shouldInterrupt()) {
            interrupted = true;
            break;
        }
        if (!stepResult.moved) {
            reachedTop = Boolean(stepResult.reachedTop);
            break;
        }

        scrollSteps += 1;
        const completedSleep = await interruptibleSleep(
            randomBetween(scrollDelayMinMs, scrollDelayMaxMs),
            shouldInterrupt
        );
        if (!completedSleep) {
            interrupted = true;
            break;
        }
    }

    if (!interrupted && !stoppedEarlyByDate && !finishedEarly) {
        const topPhotos = await scanVisiblePhotoMessages(extractor.page, mediaFilters);
        mergeChronologicalPhotoPass(orderedIds, itemsById, topPhotos);
        if (typeof onProgress === 'function') onProgress(computeCounts());
    }

    const allPhotos = orderedIds.map((id) => itemsById.get(id)).filter(Boolean);
    const pendingPhotos = [];
    for (const item of allPhotos) {
        // Out-of-range photos are intentionally skipped WITHOUT marking them processed
        if (hasDateFilter && !isItemInDateRange(item).match) continue;

        if (item.kind === 'album') {
            const albumKey = item.albumId || item.messageId;
            if (checkAlbumDone(albumKey)) continue;
            const est = Math.max(1, Number(item.estimatedCount) || 1);
            const doneSoFar = Math.min(est, countAlbumDone(albumKey));
            pendingPhotos.push({ ...item, estimatedRemaining: Math.max(1, est - doneSoFar) });
        } else if (!checkDownloaded(item.messageId)) {
            pendingPhotos.push({ ...item, estimatedRemaining: 1 });
        }
    }

    const finalCounts = computeCounts();
    return {
        allPhotos,
        pendingPhotos,
        alreadyDownloadedCount: finalCounts.alreadyDownloaded,
        scannedTotal: finalCounts.scannedTotal,
        skippedOutOfRangeCount: finalCounts.skippedOutOfRangeCount,
        estimatedPendingPhotos: finalCounts.pendingCount,
        scrollSteps,
        reachedTop,
        stoppedEarlyByDate,
        finishedEarly,
        interrupted,
    };
}

module.exports = {
    listChatCategories,
    selectChatCategory,
    listAvailableChats,
    scanVisiblePhotoMessages,
    scanFullGroupHistory,
};
