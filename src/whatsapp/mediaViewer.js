const crypto = require('crypto');
const fsp = require('fs/promises');
const { SELECTORS } = require('./selectors');
const { parseAlbumCounterCaption, interruptibleSleep } = require('./parsers');
const { scrollToMessageRow } = require('./scroller');

async function scrollDrawer(page, scopeSel, op) {
    return page.evaluate(
        ({ scope, action }) => {
            const root = document.querySelector(scope) || document.body;
            const scroller = Array.from(root.querySelectorAll('div')).find((el) => {
                const st = window.getComputedStyle(el);
                return (
                    (st.overflowY === 'auto' || st.overflowY === 'scroll') &&
                    el.scrollHeight > el.clientHeight + 20
                );
            });
            if (!scroller) return false;
            if (action === 'top') {
                scroller.scrollTop = 0;
                return true;
            }
            const maxScroll = scroller.scrollHeight - scroller.clientHeight;
            const before = scroller.scrollTop;
            if (before >= maxScroll - 5) return false;
            const step = action === 'stepSmall' ? 400 : Math.max(320, Math.floor(scroller.clientHeight * 0.8));
            scroller.scrollTop = Math.min(maxScroll, before + step);
            return scroller.scrollTop > before;
        },
        { scope: scopeSel, action: op }
    );
}

async function clickFirstAlbumTile(rowLoc) {
    const firstCell = rowLoc.locator(SELECTORS.albumGridCell).first();
    if ((await firstCell.count().catch(() => 0)) > 0) {
        await firstCell.click({ timeout: 6000 });
    } else {
        await rowLoc.locator(SELECTORS.messageImage).first().click({ timeout: 6000 });
    }
}

async function waitForMediaViewer(page, timeoutMs = 5000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        for (const sel of SELECTORS.mediaViewerRoot) {
            if (await page.locator(sel).first().isVisible().catch(() => false)) return true;
        }
        for (const dlSel of SELECTORS.mediaViewerDownloadButton) {
            if (await page.locator(dlSel).first().isVisible().catch(() => false)) return true;
        }
        await new Promise((r) => setTimeout(r, 200));
    }
    return false;
}

async function waitForViewerMediaReady(page, timeoutMs = 4000, shouldInterrupt) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (shouldInterrupt && shouldInterrupt()) return;
        const ready = await page
            .evaluate((viewerRoots) => {
                const modal = viewerRoots.map((s) => document.querySelector(s)).find(Boolean);
                if (!modal) return false;
                const blobImg = modal.querySelector('div[data-testid="media-image"] img[src^="blob:"]');
                if (blobImg && blobImg.complete && blobImg.naturalWidth > 100) return true;
                const vid = modal.querySelector('video');
                return Boolean(vid && vid.getBoundingClientRect().width >= 100);
            }, SELECTORS.mediaViewerRoot)
            .catch(() => false);
        if (ready) return;
        await interruptibleSleep(120, shouldInterrupt);
    }
}

async function getCurrentViewerMediaSignature(page) {
    return page
        .evaluate((viewerRoots) => {
            const modal = viewerRoots.map((s) => document.querySelector(s)).find(Boolean);
            if (modal) {
                const blobImg = modal.querySelector('div[data-testid="media-image"] img[src^="blob:"]');
                if (blobImg) return blobImg.getAttribute('src') || '';
                const anyImg = modal.querySelector('div[data-testid="media-image"] img');
                if (anyImg) return anyImg.getAttribute('src') || '';
                const vid = modal.querySelector('video');
                if (vid) return `video:${vid.getAttribute('src') || vid.currentSrc || ''}`;
            }
            const imgs = Array.from(document.querySelectorAll('img[src^="blob:"], img[src^="data:image/"]'));
            let bestSrc = '';
            let bestArea = 0;
            for (const img of imgs) {
                const rect = img.getBoundingClientRect();
                if (rect.width < 160 || rect.height < 160) continue;
                const area = (img.naturalWidth || rect.width) * (img.naturalHeight || rect.height);
                if (area > bestArea) {
                    bestArea = area;
                    bestSrc = img.getAttribute('src') || '';
                }
            }
            return bestSrc;
        }, SELECTORS.mediaViewerRoot)
        .catch(() => '');
}

async function waitForViewerMediaChange(page, prevSrc, timeoutMs = 3500, shouldInterrupt) {
    if (!prevSrc) {
        await interruptibleSleep(450, shouldInterrupt);
        return !(shouldInterrupt && shouldInterrupt());
    }
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (shouldInterrupt && shouldInterrupt()) return false;
        const curSrc = await getCurrentViewerMediaSignature(page);
        if (curSrc && curSrc !== prevSrc) {
            await interruptibleSleep(120, shouldInterrupt);
            return true;
        }
        await interruptibleSleep(120, shouldInterrupt);
    }
    return false;
}

async function readMediaViewerHeaderMeta(page) {
    return page
        .evaluate((viewerRoots) => {
            const viewer = viewerRoots.map((s) => document.querySelector(s)).find(Boolean);
            if (!viewer) return null;
            const texts = Array.from(viewer.querySelectorAll('span, div'))
                .filter((el) => el.children.length === 0 && (el.textContent || '').trim())
                .filter((el) => {
                    const r = el.getBoundingClientRect();
                    return r.top >= 0 && r.top < 72 && r.height > 0;
                })
                .map((el) => (el.textContent || '').trim());
            if (texts.length === 0) return null;
            return {
                senderText: texts[0] || '',
                timeText: texts[1] || '',
                signature: texts.slice(0, 2).join(' | '),
            };
        }, SELECTORS.mediaViewerRoot)
        .catch(() => null);
}

async function readMediaViewerCaption(page) {
    for (const sel of SELECTORS.mediaViewerCaption) {
        const loc = page.locator(sel).first();
        if (await loc.isVisible().catch(() => false)) {
            const text = (await loc.innerText().catch(() => '')).trim();
            if (text) return text;
        }
    }
    return '';
}

async function isCurrentViewerSlideVideo(page) {
    return page
        .evaluate((viewerRoots) => {
            const viewer = viewerRoots.map((s) => document.querySelector(s)).find(Boolean) || document.body;
            const vid = viewer.querySelector('video');
            if (vid) {
                const r = vid.getBoundingClientRect();
                if (r.width >= 100 && r.height >= 100) return true;
            }
            const playIcon = viewer.querySelector(
                'span[data-icon="media-play"], span[data-icon="video-play"], [data-testid="media-play"]'
            );
            if (playIcon) {
                const r = playIcon.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) return true;
            }
            return false;
        }, SELECTORS.mediaViewerRoot)
        .catch(() => false);
}

async function fetchImageUrlInPage(page, srcUrl) {
    const fetched = await page.evaluate(async (url) => {
        try {
            const res = await fetch(url);
            if (!res.ok) return null;
            const blob = await res.blob();
            const arrayBuf = await blob.arrayBuffer();
            const bytes = new Uint8Array(arrayBuf);
            let binary = '';
            const chunkSize = 0x8000;
            for (let i = 0; i < bytes.length; i += chunkSize) {
                binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
            }
            return { base64: btoa(binary), mimeType: blob.type || 'image/jpeg' };
        } catch {
            return null;
        }
    }, srcUrl);

    if (!fetched || !fetched.base64) return null;
    return {
        buffer: Buffer.from(fetched.base64, 'base64'),
        mimeType: fetched.mimeType,
        originalFilename: null,
    };
}

async function extractImageFromViewer(page) {
    const bestInfo = await page.evaluate((viewerRoots) => {
        const modal = viewerRoots.map((s) => document.querySelector(s)).find(Boolean);
        if (modal) {
            const blobImg = modal.querySelector('div[data-testid="media-image"] img[src^="blob:"]');
            if (blobImg && blobImg.getAttribute('src')) {
                return {
                    src: blobImg.getAttribute('src'),
                    width: blobImg.naturalWidth || Math.round(blobImg.getBoundingClientRect().width),
                    height: blobImg.naturalHeight || Math.round(blobImg.getBoundingClientRect().height),
                };
            }
        }

        const scope = modal || document;
        const imgs = Array.from(scope.querySelectorAll('img[src^="blob:"], img[src^="data:image/"]'));
        let best = null;
        let bestArea = 0;
        for (const img of imgs) {
            const rect = img.getBoundingClientRect();
            if (rect.width < 160 || rect.height < 160) continue;
            const w = img.naturalWidth || Math.round(rect.width);
            const h = img.naturalHeight || Math.round(rect.height);
            const area = w * h;
            if (area > bestArea) {
                bestArea = area;
                best = { src: img.getAttribute('src'), width: w, height: h };
            }
        }
        return best;
    }, SELECTORS.mediaViewerRoot);

    if (!bestInfo || !bestInfo.src) return null;
    const fetched = await fetchImageUrlInPage(page, bestInfo.src);
    if (!fetched) return null;
    return { ...fetched, width: bestInfo.width || 0, height: bestInfo.height || 0 };
}

async function downloadFromViewer(extractor) {
    const btn = await extractor._findFirstVisible(SELECTORS.mediaViewerDownloadButton);
    if (!btn) return null;

    const downloadPromise = extractor.page.waitForEvent('download', { timeout: 10000 });
    await btn.click();
    const download = await downloadPromise;
    const suggestedFilename = download.suggestedFilename() || 'photo.jpg';
    const tempPath = await download.path();
    if (!tempPath) return null;

    const buffer = await fsp.readFile(tempPath);
    return { buffer, mimeType: null, originalFilename: suggestedFilename };
}

async function closeMediaViewer(extractor) {
    try {
        await extractor.page.keyboard.press('Escape');
        await new Promise((r) => setTimeout(r, 350));
        const closeBtn = await extractor._findFirstVisible(SELECTORS.mediaViewerCloseButton);
        if (closeBtn) {
            await closeBtn.click().catch(() => { });
            await new Promise((r) => setTimeout(r, 300));
        }
    } catch {
        // Non-fatal
    }
}

async function closeAlbumOrViewer(extractor) {
    await closeMediaViewer(extractor);
    try {
        const backBtn = await extractor._findFirstVisible(SELECTORS.albumDrawerBackButton);
        if (backBtn) {
            await backBtn.click().catch(() => { });
            await new Promise((r) => setTimeout(r, 350));
        }
    } catch {
        // Non-fatal
    }
    await extractor._dismissBlockingOverlays();
}

async function advanceMediaViewerNext(extractor) {
    const nextBtn = await extractor._findFirstVisible(SELECTORS.mediaViewerNextButton);
    if (!nextBtn) return false;
    const isDisabled = await nextBtn.isDisabled().catch(() => false);
    const ariaDisabled = await nextBtn.getAttribute('aria-disabled').catch(() => null);
    if (isDisabled || ariaDisabled === 'true') return false;
    await nextBtn.click({ timeout: 4000 }).catch(() => { });
    return true;
}

async function detectOpenedAlbumUi(extractor, beforeMainFirstIds) {
    if (await waitForMediaViewer(extractor.page, 2500)) return 'viewer';

    for (const sel of SELECTORS.albumDrawerRoot) {
        const box = await extractor.page.locator(sel).first().boundingBox().catch(() => null);
        if (box && box.width > 100 && box.height > 100) return 'drawer';
    }
    if (await extractor._findFirstVisible(SELECTORS.albumDrawerBackButton)) return 'drawer';

    const afterIds = await extractor.page
        .evaluate(() =>
            Array.from(document.querySelectorAll('#main div[data-id]'))
                .slice(0, 6)
                .map((el) => el.getAttribute('data-id'))
        )
        .catch(() => []);
    if (afterIds.length > 0 && JSON.stringify(afterIds) !== JSON.stringify(beforeMainFirstIds)) {
        return 'drawer';
    }
    return 'viewer';
}

async function extractFromAlbumDrawer(
    extractor,
    albumItem,
    { albumId, checkItemDone, onAlbumOpened, onItemExtracted, onItemError, shouldInterrupt }
) {
    let totalPhotos = 0;
    let processedPhotos = 0;
    let skippedVideos = 0;
    let hadErrors = false;
    let interrupted = false;

    try {
        let scopeSel = '#main';
        for (const sel of SELECTORS.albumDrawerRoot) {
            if (await extractor.page.locator(sel).first().isVisible().catch(() => false)) {
                scopeSel = sel;
                break;
            }
        }

        const discoveredMap = new Map();
        const discoveredOrder = [];
        const seenVideoIds = new Set();

        await scrollDrawer(extractor.page, scopeSel, 'top');
        await interruptibleSleep(400, shouldInterrupt);

        for (let step = 0; step < 120; step += 1) {
            if (shouldInterrupt && shouldInterrupt()) {
                interrupted = true;
                break;
            }

            const batch = await extractor.page.evaluate(
                ({ scope, imgSel, capSels }) => {
                    const root = document.querySelector(scope) || document.body;
                    const items = [];
                    Array.from(root.querySelectorAll('div[data-id]')).forEach((row, idx) => {
                        const id = row.getAttribute('data-id') || `drawer-row-${idx}`;
                        const isVideo = Boolean(
                            row.querySelector(
                                'video, span[data-icon="media-play"], span[data-icon="video-play"], [data-testid="media-play"]'
                            )
                        );
                        const imgs = Array.from(row.querySelectorAll(imgSel)).filter((img) => {
                            const r = img.getBoundingClientRect();
                            return r.width >= 80 && r.height >= 80;
                        });
                        if (!isVideo && imgs.length === 0) return;

                        let caption = '';
                        for (const cs of capSels) {
                            const el = row.querySelector(cs);
                            const txt = el ? (el.innerText || el.textContent || '').trim() : '';
                            if (txt && !/^\d{1,2}[:.]\d{2}(?:\s*[AP]M)?$/i.test(txt)) {
                                caption = txt;
                                break;
                            }
                        }
                        items.push({ id, isVideo, caption });
                    });
                    return items;
                },
                { scope: scopeSel, imgSel: SELECTORS.messageImage, capSels: SELECTORS.captionText }
            );

            for (const entry of batch) {
                if (entry.isVideo) {
                    seenVideoIds.add(entry.id);
                    continue;
                }
                if (!discoveredMap.has(entry.id)) {
                    discoveredMap.set(entry.id, entry);
                    discoveredOrder.push(entry.id);
                }
            }

            if (!(await scrollDrawer(extractor.page, scopeSel, 'step'))) break;
            await interruptibleSleep(450, shouldInterrupt);
        }

        skippedVideos = seenVideoIds.size;
        totalPhotos = discoveredOrder.length;
        if (interrupted) {
            return { totalPhotos, processedPhotos, skippedVideos, interrupted: true, hadErrors };
        }

        const remainingItems = discoveredOrder
            .map((id, index) => ({ ...discoveredMap.get(id), index, itemKey: `${albumId}#${id}` }))
            .filter((entry) => !checkItemDone(entry.itemKey));

        if (typeof onAlbumOpened === 'function') {
            onAlbumOpened({ totalPhotos, remainingPhotos: remainingItems.length, skippedVideos });
        }

        await scrollDrawer(extractor.page, scopeSel, 'top');
        await interruptibleSleep(350, shouldInterrupt);

        for (const entry of remainingItems) {
            if (shouldInterrupt && shouldInterrupt()) {
                interrupted = true;
                break;
            }
            try {
                const escapedId = entry.id.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                const rowLoc = extractor.page.locator(`${scopeSel} div[data-id="${escapedId}"]`).first();
                for (let attempt = 0; attempt < 40; attempt += 1) {
                    if ((await rowLoc.count().catch(() => 0)) > 0) break;
                    if (!(await scrollDrawer(extractor.page, scopeSel, 'stepSmall'))) break;
                    await interruptibleSleep(300, shouldInterrupt);
                }
                if ((await rowLoc.count().catch(() => 0)) === 0) {
                    throw new Error(`Album photo row ${entry.id} could not be mounted in album drawer.`);
                }
                await rowLoc.scrollIntoViewIfNeeded().catch(() => { });
                await interruptibleSleep(300, shouldInterrupt);

                const imgLoc = rowLoc.locator(SELECTORS.messageImage).first();
                const thumbSrc = await imgLoc.getAttribute('src').catch(() => null);
                let fullResResult = null;
                let viewerOpened = false;

                try {
                    await imgLoc.click({ timeout: 6000 });
                    viewerOpened = await waitForMediaViewer(extractor.page, 5000);
                    if (viewerOpened) {
                        await interruptibleSleep(650, shouldInterrupt);
                        fullResResult = (await extractImageFromViewer(extractor.page)) || (await downloadFromViewer(extractor));
                    }
                } catch (err) {
                    extractor.log('warn', `Full-res viewer attempt failed inside album for ${entry.id}: ${err.message}`);
                } finally {
                    if (viewerOpened) await closeMediaViewer(extractor);
                }

                let extracted = null;
                if (fullResResult?.buffer?.length > 0) {
                    extracted = { ...fullResResult, isThumbnailFallback: false };
                } else if (thumbSrc) {
                    const fallback = await fetchImageUrlInPage(extractor.page, thumbSrc);
                    if (fallback?.buffer?.length > 0) extracted = { ...fallback, isThumbnailFallback: true };
                }
                if (!extracted) {
                    throw new Error(`Failed to extract image bytes for album item ${entry.id}.`);
                }

                processedPhotos += 1;
                if (typeof onItemExtracted === 'function') {
                    await onItemExtracted({
                        itemKey: entry.itemKey,
                        albumId,
                        buffer: extracted.buffer,
                        mimeType: extracted.mimeType,
                        originalFilename: extracted.originalFilename,
                        isThumbnailFallback: extracted.isThumbnailFallback,
                        caption: entry.caption || '',
                        sender: albumItem.sender,
                        senderNumber: albumItem.senderNumber,
                        timestamp: albumItem.timestamp,
                        index: entry.index,
                        total: totalPhotos,
                    });
                }
            } catch (err) {
                hadErrors = true;
                if (typeof onItemError === 'function') {
                    await onItemError({
                        itemKey: entry.itemKey,
                        albumId,
                        caption: entry.caption || albumItem.caption || '',
                        sender: albumItem.sender,
                        senderNumber: albumItem.senderNumber,
                        timestamp: albumItem.timestamp,
                        error: err,
                    });
                }
            }
        }
    } finally {
        await closeAlbumOrViewer(extractor);
    }

    return { totalPhotos, processedPhotos, skippedVideos, interrupted, hadErrors };
}

async function extractFromMediaViewerCarousel(
    extractor,
    albumItem,
    { albumId, checkItemDone, onAlbumOpened, onItemExtracted, onItemError, shouldInterrupt }
) {
    let processedPhotos = 0;
    let skippedVideos = 0;
    let alreadyDownloadedSlides = 0;
    let hadErrors = false;
    let interrupted = false;

    let exactTotal = null;
    let expectedItems = Math.max(1, Number(albumItem.estimatedCount) || 1);
    let maxSlides = expectedItems;
    let visitedSlides = 0;
    let albumOpenedReported = false;
    let lastExtractedSha = null;
    let lastAdvanceStalled = false;

    try {
        if (!(await waitForMediaViewer(extractor.page, 4000))) {
            throw new Error(`Media Viewer modal did not open for album ${albumId}.`);
        }

        const initialHeader = await readMediaViewerHeaderMeta(extractor.page);
        const headerPhone =
            initialHeader && /^\+?\d[\d\s().-]{6,}\d/.test(initialHeader.senderText || '')
                ? initialHeader.senderText
                : null;
        const resolvedSenderNumber = albumItem.senderNumber || headerPhone || null;

        for (let slideIdx = 0; slideIdx < maxSlides; slideIdx += 1) {
            if (shouldInterrupt && shouldInterrupt()) {
                interrupted = true;
                break;
            }

            await waitForViewerMediaReady(extractor.page, 4000, shouldInterrupt);

            const rawSlideCaption = await readMediaViewerCaption(extractor.page);
            const counter = parseAlbumCounterCaption(rawSlideCaption);
            if (counter) {
                if (exactTotal === null || counter.total !== exactTotal) {
                    exactTotal = counter.total;
                    expectedItems = exactTotal;
                    maxSlides = exactTotal;
                    if (!albumOpenedReported && typeof onAlbumOpened === 'function') {
                        albumOpenedReported = true;
                        let alreadyInAlbum = 0;
                        for (let k = 0; k < exactTotal; k += 1) {
                            if (checkItemDone(`${albumId}#slide${k}`)) alreadyInAlbum += 1;
                        }
                        onAlbumOpened({
                            totalPhotos: exactTotal,
                            remainingPhotos: Math.max(0, exactTotal - alreadyInAlbum),
                            skippedVideos,
                        });
                    }
                }
            } else if (slideIdx > 0 && initialHeader) {
                const curHeader = await readMediaViewerHeaderMeta(extractor.page);
                if (
                    initialHeader.senderText &&
                    curHeader?.senderText &&
                    curHeader.senderText.trim().toLowerCase() !== initialHeader.senderText.trim().toLowerCase()
                ) {
                    // Carousel walked into a different sender's message — stop before extracting!
                    break;
                }
                if (
                    slideIdx >= expectedItems &&
                    initialHeader.signature &&
                    curHeader?.signature &&
                    curHeader.signature !== initialHeader.signature
                ) {
                    break;
                }
            }

            visitedSlides += 1;
            if (await isCurrentViewerSlideVideo(extractor.page)) {
                skippedVideos += 1;
            } else {
                const itemKey = `${albumId}#slide${slideIdx}`;
                if (checkItemDone(itemKey)) {
                    alreadyDownloadedSlides += 1;
                } else {
                    try {
                        const extracted =
                            (await extractImageFromViewer(extractor.page)) ||
                            (await downloadFromViewer(extractor));
                        if (!extracted?.buffer?.length) {
                            throw new Error(`Could not extract slide ${slideIdx + 1} from Media Viewer.`);
                        }
                        const slideSha = crypto.createHash('sha256').update(extracted.buffer).digest('hex');
                        if (lastAdvanceStalled && lastExtractedSha && slideSha === lastExtractedSha) {
                            // Viewer failed to advance to a new slide; stop to avoid duplicate #slideK copies
                            break;
                        }
                        lastExtractedSha = slideSha;
                        processedPhotos += 1;
                        if (typeof onItemExtracted === 'function') {
                            await onItemExtracted({
                                itemKey,
                                albumId,
                                buffer: extracted.buffer,
                                mimeType: extracted.mimeType,
                                originalFilename: extracted.originalFilename,
                                width: extracted.width || 0,
                                height: extracted.height || 0,
                                isThumbnailFallback: false,
                                caption: counter ? '' : rawSlideCaption || '',
                                sender: albumItem.sender,
                                senderNumber: resolvedSenderNumber,
                                timestamp: albumItem.timestamp,
                                index: slideIdx,
                                total: exactTotal || expectedItems,
                            });
                        }
                    } catch (err) {
                        hadErrors = true;
                        if (typeof onItemError === 'function') {
                            await onItemError({
                                itemKey,
                                albumId,
                                caption: albumItem.caption || '',
                                sender: albumItem.sender,
                                senderNumber: resolvedSenderNumber,
                                timestamp: albumItem.timestamp,
                                error: err,
                            });
                        }
                    }
                }
            }

            if (counter && counter.current >= counter.total) break;
            if (exactTotal !== null && slideIdx + 1 >= exactTotal) break;
            if (slideIdx >= maxSlides - 1) break;

            const beforeSrc = await getCurrentViewerMediaSignature(extractor.page);
            if (!(await advanceMediaViewerNext(extractor))) break;

            const changed = await waitForViewerMediaChange(extractor.page, beforeSrc, 3500, shouldInterrupt);
            const afterSrc = await getCurrentViewerMediaSignature(extractor.page);
            lastAdvanceStalled = !changed || Boolean(beforeSrc && afterSrc && beforeSrc === afterSrc);
            if (beforeSrc && afterSrc && beforeSrc === afterSrc) break;
        }

        const finalPhotoCount = Math.max(processedPhotos, (exactTotal || visitedSlides) - skippedVideos);
        if (!albumOpenedReported && typeof onAlbumOpened === 'function') {
            onAlbumOpened({
                totalPhotos: finalPhotoCount,
                remainingPhotos: Math.max(0, finalPhotoCount - alreadyDownloadedSlides),
                skippedVideos,
            });
        }
    } finally {
        await closeMediaViewer(extractor);
        await extractor._dismissBlockingOverlays();
    }

    const totalPhotos = Math.max(processedPhotos, (exactTotal || visitedSlides) - skippedVideos);
    return { totalPhotos, processedPhotos, skippedVideos, interrupted, hadErrors };
}

async function extractAlbumPhotos(
    extractor,
    albumItem,
    { isItemDownloaded, onAlbumOpened, onItemExtracted, onItemError, shouldInterrupt, preferredDirection = 'down' } = {}
) {
    const albumId = albumItem.albumId || albumItem.messageId;
    if (!albumId) throw new Error('Cannot extract album without an albumId/messageId.');

    const checkItemDone = typeof isItemDownloaded === 'function' ? isItemDownloaded : () => false;
    const rowLoc = await scrollToMessageRow(extractor.page, albumId, shouldInterrupt, preferredDirection);
    if (!rowLoc) throw new Error(`Album row ${albumId} is not currently mounted in the chat viewport.`);

    const beforeRowIds = await extractor.page
        .evaluate(() =>
            Array.from(document.querySelectorAll('#main div[data-id]'))
                .slice(0, 6)
                .map((el) => el.getAttribute('data-id'))
        )
        .catch(() => []);

    await clickFirstAlbumTile(rowLoc);
    await interruptibleSleep(800, shouldInterrupt);
    if (shouldInterrupt && shouldInterrupt()) {
        await closeAlbumOrViewer(extractor);
        return { totalPhotos: 0, processedPhotos: 0, skippedVideos: 0, interrupted: true, hadErrors: false };
    }

    const uiMode = await detectOpenedAlbumUi(extractor, beforeRowIds);
    extractor.log(
        'info',
        `Opened album (${albumItem.plusOverlayCount > 0 ? `+${albumItem.plusOverlayCount}` : `${albumItem.visibleTileCount} tiles`}) via ${uiMode === 'drawer' ? 'Album List Drawer' : 'Media Viewer Carousel'}.`
    );

    if (uiMode === 'drawer') {
        const drawerRes = await extractFromAlbumDrawer(extractor, albumItem, {
            albumId,
            checkItemDone,
            onAlbumOpened,
            onItemExtracted,
            onItemError,
            shouldInterrupt,
        });
        if (drawerRes.totalPhotos > 0 || drawerRes.interrupted) return drawerRes;

        extractor.log('warn', `Album List Drawer yielded 0 photos for ${albumId}; falling back to Media Viewer Carousel...`);
        const reopenedRow = await scrollToMessageRow(extractor.page, albumId, shouldInterrupt, preferredDirection);
        if (!reopenedRow) throw new Error(`Album row ${albumId} unavailable for carousel fallback.`);
        await clickFirstAlbumTile(reopenedRow);
        await waitForMediaViewer(extractor.page, 5000);
        await interruptibleSleep(600, shouldInterrupt);
    }

    return extractFromMediaViewerCarousel(extractor, albumItem, {
        albumId,
        checkItemDone,
        onAlbumOpened,
        onItemExtracted,
        onItemError,
        shouldInterrupt,
    });
}

async function extractPhotoByMessageId(extractor, messageId, shouldInterrupt, options = {}) {
    if (!messageId) throw new Error('Cannot extract photo without a messageId.');

    const preferredDirection = options.preferredDirection === 'up' ? 'up' : 'down';
    const requireMediaViewer = Boolean(options.requireMediaViewer);
    const hashIdx = messageId.lastIndexOf('#img');
    const baseMessageId = hashIdx >= 0 ? messageId.slice(0, hashIdx) : messageId;
    const imgIndex = hashIdx >= 0 ? parseInt(messageId.slice(hashIdx + 4), 10) || 0 : 0;

    const rowLoc = await scrollToMessageRow(extractor.page, baseMessageId, shouldInterrupt, preferredDirection);
    if (!rowLoc) throw new Error(`Message row ${messageId} is not currently mounted in the chat viewport.`);

    const resolvedDomImgIndex = await rowLoc
        .evaluate(
            (row, { selector, photoIdx }) => {
                const qualifyingIndices = [];
                Array.from(row.querySelectorAll(selector)).forEach((img, domIdx) => {
                    const rect = img.getBoundingClientRect();
                    if (rect.width < 80 || rect.height < 80) return;
                    if (
                        img.closest(
                            '[data-testid*="sticker" i], [aria-label*="sticker" i], [data-testid="quoted-message"], [data-testid="link-preview"]'
                        )
                    ) {
                        return;
                    }
                    qualifyingIndices.push(domIdx);
                });
                return qualifyingIndices.length === 0 ? 0 : qualifyingIndices[photoIdx] ?? qualifyingIndices[0];
            },
            { selector: SELECTORS.messageImage, photoIdx: imgIndex }
        )
        .catch(() => 0);

    const photoImgs = rowLoc.locator(SELECTORS.messageImage);
    const imgCount = await photoImgs.count().catch(() => 0);
    const imgLoc = photoImgs.nth(resolvedDomImgIndex < imgCount ? resolvedDomImgIndex : 0);
    const thumbSrc = await imgLoc.getAttribute('src').catch(() => null);

    let fullResResult = null;
    let viewerOpened = false;

    try {
        await imgLoc.click({ timeout: 6000 });
        viewerOpened = await waitForMediaViewer(extractor.page, 5000);
        if (viewerOpened) {
            await waitForViewerMediaReady(extractor.page, 3500, shouldInterrupt);
            fullResResult = (await extractImageFromViewer(extractor.page)) || (await downloadFromViewer(extractor));
        }
    } catch (err) {
        extractor.log('warn', `Full-res viewer attempt failed for ${messageId}: ${err.message}`);
    } finally {
        if (viewerOpened) await closeMediaViewer(extractor);
        await extractor._dismissBlockingOverlays();
    }

    if (fullResResult?.buffer?.length > 0) {
        return { ...fullResResult, isThumbnailFallback: false };
    }

    if (!viewerOpened && requireMediaViewer) {
        return {
            skippedFiltered: true,
            reason: 'Did not open in Media Viewer (likely link, map, or document preview)',
            isThumbnailFallback: true,
        };
    }

    if (thumbSrc) {
        const fallback = await fetchImageUrlInPage(extractor.page, thumbSrc);
        if (fallback?.buffer?.length > 0) {
            extractor.log('warn', `Used in-chat image fallback for message ${messageId} (full-res viewer unavailable).`);
            return { ...fallback, isThumbnailFallback: true };
        }
    }

    throw new Error(`Failed to extract image bytes for message ${messageId}.`);
}

module.exports = {
    extractAlbumPhotos,
    extractPhotoByMessageId,
};
