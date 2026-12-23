const { SELECTORS } = require('./selectors');
const { interruptibleSleep } = require('./parsers');

/**
 * Consolidated `#main` message scroll-container operation.
 * Replaces 6 previously duplicated container-finder `page.evaluate` blocks.
 *
 * Supported actions:
 *   - 'state'      -> returns container geometry + boundary data-id rows
 *   - 'up'         -> scrolls up ~80% viewport height; returns boolean moved
 *   - 'down'       -> scrolls down ~80% viewport height; returns boolean moved
 *   - 'bottom'     -> jumps to scrollHeight
 *   - 'nudgeTop'   -> sets scrollTop = min(40, scrollHeight)
 *   - 'top'        -> sets scrollTop = 0
 */
async function performMainScrollAction(page, action) {
    return page.evaluate(
        ({ scrollSelectors, op }) => {
            function findContainer() {
                for (const sel of scrollSelectors) {
                    const match = Array.from(document.querySelectorAll(sel)).find((el) => {
                        const style = window.getComputedStyle(el);
                        const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll';
                        return scrollable && el.scrollHeight > el.clientHeight + 20;
                    });
                    if (match) return match;
                }
                const msg = document.querySelector('#main div[data-id]');
                let node = msg ? msg.parentElement : null;
                while (node && node.id !== 'main') {
                    const style = window.getComputedStyle(node);
                    if (
                        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
                        node.scrollHeight > node.clientHeight + 20
                    ) {
                        return node;
                    }
                    node = node.parentElement;
                }
                if (op === 'state') {
                    for (const sel of scrollSelectors) {
                        const match = Array.from(document.querySelectorAll(sel)).find(
                            (el) => el.scrollHeight > el.clientHeight + 40
                        );
                        if (match) return match;
                    }
                }
                return null;
            }

            const container = findContainer();

            if (op === 'state') {
                const rows = Array.from(document.querySelectorAll('#main div[data-id]'));
                const firstRowId = rows.length > 0 ? rows[0].getAttribute('data-id') : null;
                const lastRowId = rows.length > 0 ? rows[rows.length - 1].getAttribute('data-id') : null;
                if (!container) {
                    return {
                        found: false,
                        scrollTop: 0,
                        scrollHeight: 0,
                        clientHeight: 0,
                        firstRowId,
                        lastRowId,
                        rowCount: rows.length,
                    };
                }
                const rect = container.getBoundingClientRect();
                return {
                    found: true,
                    scrollTop: container.scrollTop,
                    scrollHeight: container.scrollHeight,
                    clientHeight: container.clientHeight,
                    centerX: Math.round(rect.left + rect.width / 2),
                    centerY: Math.round(rect.top + rect.height / 2),
                    firstRowId,
                    lastRowId,
                    rowCount: rows.length,
                };
            }

            if (!container) return false;

            if (op === 'bottom') {
                container.scrollTop = container.scrollHeight;
                return true;
            }
            if (op === 'top') {
                container.scrollTop = 0;
                return true;
            }
            if (op === 'nudgeTop') {
                container.scrollTop = Math.min(40, container.scrollHeight);
                return true;
            }
            if (op === 'up') {
                const before = container.scrollTop;
                if (before <= 5) return false;
                const delta = Math.max(360, Math.floor(container.clientHeight * 0.8));
                container.scrollTop = Math.max(0, before - delta);
                return container.scrollTop < before;
            }
            if (op === 'down') {
                const maxScroll = container.scrollHeight - container.clientHeight;
                const before = container.scrollTop;
                if (before >= maxScroll - 5) return false;
                const delta = Math.max(360, Math.floor(container.clientHeight * 0.8));
                container.scrollTop = Math.min(maxScroll, before + delta);
                return container.scrollTop > before;
            }

            return false;
        },
        { scrollSelectors: SELECTORS.messageScrollContainer, op: action }
    );
}

async function tryClickLoadOlderMessages(page) {
    try {
        return await page.evaluate(() => {
            const main = document.querySelector('#main');
            if (!main) return false;
            const candidates = Array.from(main.querySelectorAll('button, div[role="button"], span[role="button"]'));
            const target = candidates.find((el) =>
                /older messages|pesan lama|load more|muat lebih/i.test((el.textContent || '').trim())
            );
            if (target) {
                target.click();
                return true;
            }
            return false;
        });
    } catch {
        return false;
    }
}

async function scrollUpHistoryStep(page, shouldInterrupt) {
    const before = await performMainScrollAction(page, 'state');
    if (!before.found) {
        return { moved: false, reachedTop: true };
    }

    if (before.scrollTop > 5) {
        const moved = await performMainScrollAction(page, 'up');
        if (moved) {
            return { moved: true, reachedTop: false };
        }
    }

    await tryClickLoadOlderMessages(page);
    await performMainScrollAction(page, 'nudgeTop');
    await interruptibleSleep(150, shouldInterrupt);
    if (shouldInterrupt && shouldInterrupt()) return { moved: false, reachedTop: false };

    await performMainScrollAction(page, 'top');

    if (before.centerX && before.centerY) {
        await page.mouse.move(before.centerX, before.centerY).catch(() => { });
        await page.mouse.wheel(0, -600).catch(() => { });
    }

    let maxChecks = 5;
    for (let check = 0; check < maxChecks; check += 1) {
        const slept = await interruptibleSleep(900, shouldInterrupt);
        if (!slept) return { moved: false, reachedTop: false };

        const after = await performMainScrollAction(page, 'state');
        const prependedOlder =
            (after.firstRowId && after.firstRowId !== before.firstRowId) ||
            after.scrollHeight > before.scrollHeight + 20 ||
            after.scrollTop > 20;

        if (prependedOlder) {
            return { moved: true, reachedTop: false, loadedOlderChunk: true };
        }

        const spinnerVisible = await page
            .locator(SELECTORS.loadingSpinner)
            .first()
            .isVisible()
            .catch(() => false);
        if (spinnerVisible && maxChecks < 10) {
            maxChecks += 1;
        }
    }

    return { moved: false, reachedTop: true };
}

async function scrollToMessageRow(page, baseMessageId, shouldInterrupt, preferredDirection = 'down') {
    const escapedId = baseMessageId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const rowLoc = page.locator(`#main div[data-id="${escapedId}"]`).first();
    let rowMounted = (await rowLoc.count().catch(() => 0)) > 0;

    if (!rowMounted) {
        const directions = preferredDirection === 'down' ? ['down', 'up'] : ['up', 'down'];
        for (const dir of directions) {
            if (rowMounted || (shouldInterrupt && shouldInterrupt())) break;
            for (let attempt = 0; !rowMounted && attempt < 80; attempt += 1) {
                if (shouldInterrupt && shouldInterrupt()) break;
                const moved =
                    dir === 'down'
                        ? await performMainScrollAction(page, 'down')
                        : (await scrollUpHistoryStep(page, shouldInterrupt)).moved;
                if (!moved) break;
                await interruptibleSleep(380, shouldInterrupt);
                rowMounted = (await rowLoc.count().catch(() => 0)) > 0;
            }
        }
    }

    if (!rowMounted) {
        return null;
    }

    await rowLoc.scrollIntoViewIfNeeded().catch(() => { });
    await interruptibleSleep(450, shouldInterrupt);
    return rowLoc;
}

module.exports = {
    performMainScrollAction,
    scrollUpHistoryStep,
    scrollToMessageRow,
};
