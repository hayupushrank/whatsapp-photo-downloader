const { SELECTORS } = require('./selectors');
const { evaluateDateRange, interruptibleSleep } = require('./parsers');
const { filterPendingByCaption } = require('./captionMatcher');
const { scanVisiblePhotoMessages } = require('./chatScanner');

/**
 * Click the first visible selector from a list inside the current page.
 */
async function clickFirstVisible(page, selectorList) {
    for (const sel of selectorList) {
        try {
            const loc = page.locator(sel).first();
            if (await loc.isVisible({ timeout: 250 }).catch(() => false)) {
                await loc.click({ timeout: 2000 });
                return true;
            }
        } catch {
            // Try next selector
        }
    }
    return false;
}

/**
 * Locate the in-chat Search textbox (never the #side global chat-list search box).
 */
async function findInChatSearchInput(page) {
    const handle = await page.evaluateHandle(() => {
        const candidates = Array.from(
            document.querySelectorAll(
                'div[role="textbox"][contenteditable="true"], input[type="text"], input[type="search"]'
            )
        );
        for (const el of candidates) {
            // Exclude left sidebar (#side) and bottom message composer (#main footer)
            if (el.closest('#side')) continue;
            if (el.closest('#main footer')) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width < 60 || rect.height < 16) continue;
            // Must sit to the right of the sidebar (either top bar or right search drawer)
            const label = (
                el.getAttribute('aria-label') ||
                el.getAttribute('placeholder') ||
                el.getAttribute('title') ||
                ''
            ).toLowerCase();
            const inDrawer = Boolean(
                el.closest('[data-testid="search-drawer"], [data-testid="msg-search-drawer"]')
            );
            const inMainHeader = Boolean(el.closest('#main header'));
            const rightSide = rect.left >= window.innerWidth * 0.45;
            if (inDrawer || inMainHeader || /search|cari/.test(label) || (rightSide && rect.top < 220)) {
                return el;
            }
        }
        return null;
    });
    const el = handle.asElement();
    if (!el) {
        await handle.dispose().catch(() => {});
        return null;
    }
    return el;
}

/**
 * Inspect the right-hand in-chat Search results pane.
 * Returns `{ hasPanel, noResults, rowCount, rowTexts }` without touching #side or #main.
 */
async function inspectInChatSearchResults(page, inputRect) {
    return page.evaluate((rectInfo) => {
        const drawer =
            document.querySelector('div[data-testid="search-drawer"]') ||
            document.querySelector('div[data-testid="msg-search-drawer"]');

        // Fallback: identify the vertical panel containing the in-chat search input (right side of screen)
        let panel = drawer;
        if (!panel && rectInfo) {
            const centerX = rectInfo.left + rectInfo.width / 2;
            const topY = rectInfo.bottom + 8;
            const nodes = Array.from(document.querySelectorAll('div'));
            let best = null;
            let bestArea = Infinity;
            for (const node of nodes) {
                if (node.closest('#side') || node.id === 'main' || node.id === 'side') continue;
                const r = node.getBoundingClientRect();
                if (
                    r.left <= centerX &&
                    r.right >= centerX &&
                    r.top <= topY + 80 &&
                    r.height >= 220 &&
                    r.width >= 200 &&
                    r.width <= Math.max(600, window.innerWidth * 0.55)
                ) {
                    const hasScrollable = node.scrollHeight > node.clientHeight + 20;
                    const text = (node.innerText || '').trim();
                    if ((hasScrollable || text.length > 0) && r.width * r.height < bestArea) {
                        bestArea = r.width * r.height;
                        best = node;
                    }
                }
            }
            panel = best;
        }

        if (!panel) {
            return { hasPanel: false, noResults: false, rowCount: 0, signatures: [] };
        }

        const panelText = (panel.innerText || '').toLowerCase();
        const noResults =
            /no messages found|tidak ada pesan ditemukan|no results found|tidak ada hasil/.test(
                panelText
            );

        // Find clickable result rows inside panel (excluding the search input header itself)
        const rawRows = Array.from(
            panel.querySelectorAll('div[role="listitem"], div[role="row"], div[tabindex="-1"], div[tabindex="0"]')
        ).filter((el) => {
            if (el.closest('#side') || el.closest('#main')) return false;
            if (el.querySelector('[contenteditable="true"]')) return false;
            const r = el.getBoundingClientRect();
            if (rectInfo && r.top < rectInfo.bottom - 2) return false;
            if (r.height < 36 || r.height > 200 || r.width < 150) return false;
            const t = (el.innerText || '').trim();
            return t.length >= 2;
        });

        // Dedupe nested rows (keep deepest non-overlapping item representing each message hit)
        const deduped = rawRows.filter(
            (el) => !rawRows.some((other) => other !== el && el.contains(other))
        );

        return {
            hasPanel: true,
            noResults: noResults && deduped.length === 0,
            rowCount: deduped.length,
            signatures: deduped.map((el) => (el.innerText || '').trim().slice(0, 120)),
        };
    }, inputRect);
}

/**
 * Click the Nth search result row inside the right-hand in-chat Search drawer.
 */
async function clickInChatSearchResult(page, inputRect, index) {
    return page.evaluate(
        ({ rectInfo, targetIdx }) => {
            const drawer =
                document.querySelector('div[data-testid="search-drawer"]') ||
                document.querySelector('div[data-testid="msg-search-drawer"]');
            let panel = drawer;
            if (!panel && rectInfo) {
                const centerX = rectInfo.left + rectInfo.width / 2;
                const topY = rectInfo.bottom + 8;
                let best = null;
                let bestArea = Infinity;
                for (const node of Array.from(document.querySelectorAll('div'))) {
                    if (node.closest('#side') || node.id === 'main' || node.id === 'side') continue;
                    const r = node.getBoundingClientRect();
                    if (
                        r.left <= centerX &&
                        r.right >= centerX &&
                        r.top <= topY + 80 &&
                        r.height >= 220 &&
                        r.width >= 200 &&
                        r.width <= Math.max(600, window.innerWidth * 0.55)
                    ) {
                        if (r.width * r.height < bestArea) {
                            bestArea = r.width * r.height;
                            best = node;
                        }
                    }
                }
                panel = best;
            }
            if (!panel) return false;

            const rawRows = Array.from(
                panel.querySelectorAll('div[role="listitem"], div[role="row"], div[tabindex="-1"], div[tabindex="0"]')
            ).filter((el) => {
                if (el.closest('#side') || el.closest('#main')) return false;
                if (el.querySelector('[contenteditable="true"]')) return false;
                const r = el.getBoundingClientRect();
                if (rectInfo && r.top < rectInfo.bottom - 2) return false;
                if (r.height < 36 || r.height > 200 || r.width < 150) return false;
                return (el.innerText || '').trim().length >= 2;
            });
            const deduped = rawRows.filter(
                (el) => !rawRows.some((other) => other !== el && el.contains(other))
            );
            const row = deduped[targetIdx];
            if (!row) return false;
            row.scrollIntoView({ block: 'center' });
            row.click();
            return true;
        },
        { rectInfo: inputRect, targetIdx: index }
    );
}

/**
 * Scroll the right-hand in-chat Search results pane down to reveal more hits.
 */
async function scrollInChatSearchDrawer(page, inputRect) {
    return page.evaluate((rectInfo) => {
        const drawer =
            document.querySelector('div[data-testid="search-drawer"]') ||
            document.querySelector('div[data-testid="msg-search-drawer"]');
        const root = drawer || document.body;
        const candidates = Array.from(root.querySelectorAll('div')).filter((el) => {
            if (el.closest('#side') || el.closest('#main')) return false;
            const r = el.getBoundingClientRect();
            if (rectInfo && (r.right < rectInfo.left || r.top < rectInfo.bottom - 40)) return false;
            return el.scrollHeight > el.clientHeight + 24 && r.height >= 120;
        });
        candidates.sort((a, b) => b.scrollHeight - a.scrollHeight);
        const scroller = candidates[0];
        if (!scroller) return false;
        const prev = scroller.scrollTop;
        scroller.scrollTop = Math.min(scroller.scrollHeight, prev + Math.max(240, scroller.clientHeight * 0.8));
        return scroller.scrollTop > prev + 4;
    }, inputRect);
}

async function closeInChatSearch(page) {
    try {
        const closed = await clickFirstVisible(page, SELECTORS.inChatSearchCloseButton);
        if (!closed) {
            await page.keyboard.press('Escape').catch(() => {});
        }
        await new Promise((r) => setTimeout(r, 250));
    } catch {
        // Non-fatal
    }
}

/**
 * Fast caption lookup using WhatsApp Web's built-in in-chat Search drawer.
 * Returns `{ usedInChatSearch: false, reason }` cleanly if regex mode or the drawer
 * cannot be opened/recognized, so the caller can seamlessly fall back to scroll scan.
 */
async function searchGroupByCaption(
    extractor,
    {
        compiled,
        isAlreadyDownloaded,
        isAlbumCompleted,
        getAlbumDownloadedCount,
        mediaFilters = {},
        dateRange = null,
        includeCompanions = true,
        burstWindowMinutes = 10,
        maxClicksPerKeyword = 250,
        onProgress,
        shouldInterrupt,
        shouldFinishEarly,
    } = {}
) {
    if (!compiled || compiled.mode === 'regex' || !Array.isArray(compiled.keywords) || compiled.keywords.length === 0) {
        return { usedInChatSearch: false, reason: 'regex_mode' };
    }

    const page = extractor.page;
    if (!page) {
        return { usedInChatSearch: false, reason: 'no_page' };
    }

    const checkDownloaded = typeof isAlreadyDownloaded === 'function' ? isAlreadyDownloaded : () => false;
    const checkAlbumDone = typeof isAlbumCompleted === 'function' ? isAlbumCompleted : () => false;
    const countAlbumDone = typeof getAlbumDownloadedCount === 'function' ? getAlbumDownloadedCount : () => 0;
    const hasDateFilter = Boolean(dateRange && (dateRange.dateFrom || dateRange.dateTo));

    const isItemInDateRange = (item) =>
        evaluateDateRange(item?.timestamp, dateRange, {
            hasExplicitDate: item?.hasExplicitTimestamp !== false,
        });

    const opened = await clickFirstVisible(page, SELECTORS.mainHeaderSearchButton);
    if (!opened) {
        return { usedInChatSearch: false, reason: 'search_button_not_found' };
    }

    await interruptibleSleep(500, shouldInterrupt);
    const inputEl = await findInChatSearchInput(page);
    if (!inputEl) {
        await closeInChatSearch(page);
        return { usedInChatSearch: false, reason: 'search_input_not_found' };
    }

    // For 'any': search every keyword; for 'all': search the longest (most selective) keyword and verify all locally
    const searchKeywords =
        compiled.mode === 'all'
            ? [[...compiled.keywords].sort((a, b) => b.length - a.length)[0]]
            : [...compiled.keywords];

    const inspectedById = new Map();
    const matchedById = new Map();
    let alreadyDownloadedCount = 0;
    let skippedOutOfRangeCount = 0;
    const seenAlreadyIds = new Set();
    const seenSkippedIds = new Set();
    let interrupted = false;
    let finishedEarly = false;
    let totalClicks = 0;
    let unrecognizedDom = false;

    try {
        for (let kIdx = 0; kIdx < searchKeywords.length; kIdx += 1) {
            if (shouldInterrupt && shouldInterrupt()) {
                interrupted = true;
                break;
            }
            if (shouldFinishEarly && shouldFinishEarly()) {
                finishedEarly = true;
                break;
            }

            const keyword = searchKeywords[kIdx];
            await inputEl.click({ timeout: 2000 }).catch(() => {});
            await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A').catch(() => {});
            await page.keyboard.press('Backspace').catch(() => {});
            await page.keyboard.type(keyword, { delay: 35 }).catch(() => {});
            await page.keyboard.press('Enter').catch(() => {});

            // Wait for WhatsApp Web's local search index to populate results
            await interruptibleSleep(1200, () =>
                Boolean((shouldInterrupt && shouldInterrupt()) || (shouldFinishEarly && shouldFinishEarly()))
            );
            if (shouldInterrupt && shouldInterrupt()) {
                interrupted = true;
                break;
            }
            if (shouldFinishEarly && shouldFinishEarly()) {
                finishedEarly = true;
                break;
            }

            const inputRect = await inputEl.boundingBox().catch(() => null);
            const clickedSignatures = new Set();
            let keywordClicks = 0;
            let noNewPasses = 0;

            while (keywordClicks < maxClicksPerKeyword && noNewPasses < 2) {
                if (shouldInterrupt && shouldInterrupt()) {
                    interrupted = true;
                    break;
                }
                if (shouldFinishEarly && shouldFinishEarly()) {
                    finishedEarly = true;
                    break;
                }

                const state = await inspectInChatSearchResults(page, inputRect);
                if (!state.hasPanel && keywordClicks === 0) {
                    unrecognizedDom = true;
                    break;
                }
                if (state.noResults) {
                    break;
                }

                let clickedAnyNew = false;
                for (let idx = 0; idx < state.rowCount; idx += 1) {
                    if (keywordClicks >= maxClicksPerKeyword) break;
                    if (shouldInterrupt && shouldInterrupt()) {
                        interrupted = true;
                        break;
                    }
                    if (shouldFinishEarly && shouldFinishEarly()) {
                        finishedEarly = true;
                        break;
                    }

                    const sig = `${idx}:${state.signatures[idx] || ''}`;
                    if (clickedSignatures.has(sig)) continue;
                    clickedSignatures.add(sig);

                    const clicked = await clickInChatSearchResult(page, inputRect, idx);
                    if (!clicked) continue;
                    clickedAnyNew = true;
                    keywordClicks += 1;
                    totalClicks += 1;

                    // Give #main time to jump and render the message + adjacent burst/album items
                    await interruptibleSleep(650, () =>
                        Boolean((shouldInterrupt && shouldInterrupt()) || (shouldFinishEarly && shouldFinishEarly()))
                    );

                    const visiblePhotos = await scanVisiblePhotoMessages(page, mediaFilters);
                    for (const vp of visiblePhotos) {
                        inspectedById.set(vp.messageId, vp);
                    }

                    // Filter visible neighborhood with burst/album companion inheritance
                    const localMatch = filterPendingByCaption(visiblePhotos, compiled, {
                        includeCompanions: Boolean(includeCompanions),
                        burstWindowMinutes,
                    });

                    for (const item of localMatch.matched) {
                        if (hasDateFilter && !isItemInDateRange(item).match) {
                            if (!seenSkippedIds.has(item.messageId)) {
                                seenSkippedIds.add(item.messageId);
                                skippedOutOfRangeCount += item.kind === 'album' ? Math.max(1, Number(item.estimatedCount) || 1) : 1;
                            }
                            continue;
                        }

                        if (item.kind === 'album') {
                            const albumKey = item.albumId || item.messageId;
                            if (checkAlbumDone(albumKey)) {
                                if (!seenAlreadyIds.has(albumKey)) {
                                    seenAlreadyIds.add(albumKey);
                                    alreadyDownloadedCount += Math.max(1, Number(item.estimatedCount) || 1);
                                }
                                continue;
                            }
                            const est = Math.max(1, Number(item.estimatedCount) || 1);
                            const doneSoFar = Math.min(est, countAlbumDone(albumKey));
                            matchedById.set(item.messageId, {
                                ...item,
                                estimatedRemaining: Math.max(1, est - doneSoFar),
                            });
                        } else if (checkDownloaded(item.messageId)) {
                            if (!seenAlreadyIds.has(item.messageId)) {
                                seenAlreadyIds.add(item.messageId);
                                alreadyDownloadedCount += 1;
                            }
                        } else {
                            matchedById.set(item.messageId, {
                                ...item,
                                estimatedRemaining: 1,
                            });
                        }
                    }

                    if (typeof onProgress === 'function') {
                        onProgress({
                            keyword,
                            keywordIndex: kIdx + 1,
                            totalKeywords: searchKeywords.length,
                            scannedTotal: inspectedById.size,
                            matchedCount: matchedById.size,
                            alreadyDownloaded: alreadyDownloadedCount,
                            scrollSteps: totalClicks,
                        });
                    }
                }

                if (interrupted || finishedEarly) break;

                const scrolled = await scrollInChatSearchDrawer(page, inputRect);
                if (!scrolled && !clickedAnyNew) {
                    noNewPasses += 1;
                } else if (scrolled) {
                    noNewPasses = 0;
                    await interruptibleSleep(500, shouldInterrupt);
                } else {
                    break;
                }
            }

            if (unrecognizedDom || interrupted || finishedEarly) break;
        }
    } finally {
        await closeInChatSearch(page);
    }

    if (unrecognizedDom && totalClicks === 0) {
        return { usedInChatSearch: false, reason: 'search_drawer_unrecognized' };
    }

    const pendingPhotos = Array.from(matchedById.values()).sort((a, b) => {
        const ta = Date.parse(a.timestamp || '') || 0;
        const tb = Date.parse(b.timestamp || '') || 0;
        return ta - tb;
    });

    return {
        usedInChatSearch: true,
        allPhotos: Array.from(inspectedById.values()),
        pendingPhotos,
        alreadyDownloadedCount,
        scannedTotal: inspectedById.size,
        skippedOutOfRangeCount,
        matchedCount: pendingPhotos.length,
        scrollSteps: totalClicks,
        finishedEarly,
        interrupted,
    };
}

module.exports = {
    searchGroupByCaption,
};
