const path = require('path');
const fsp = require('fs/promises');
const { chromium } = require('playwright');

const { SELECTORS } = require('./selectors');
const { getDefaultPaths, isHeadlessMode, isRunningInDocker } = require('../utils/appPaths');
const {
    parsePrePlainText,
    parseWhatsAppTimestamp,
    parseAlbumCounterCaption,
    mergeChronologicalPhotoPass,
    extractCleanChatTitlesFromRows,
    randomBetween,
    interruptibleSleep,
} = require('./parsers');
const { performMainScrollAction, scrollUpHistoryStep } = require('./scroller');
const {
    listChatCategories,
    listAvailableChats,
    scanVisiblePhotoMessages,
    scanFullGroupHistory,
} = require('./chatScanner');
const { extractAlbumPhotos, extractPhotoByMessageId } = require('./mediaViewer');

const DESKTOP_CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

/**
 * Playwright-based WhatsApp Web coordinator using a persistent Chromium profile (`wa_profile`).
 * Delegates DOM scanning, scrolling, and Media Viewer / Album extraction to focused modules.
 */
class WhatsAppExtractor {
    constructor({
        profileDir,
        logFn,
        onStatusHint,
        onQrUpdate,
        headless,
        browserChannel,
    } = {}) {
        this.profileDir = path.resolve(profileDir || getDefaultPaths().profileDir);
        this.log = logFn || (() => { });
        this.onStatusHint = onStatusHint || (() => { });
        this.onQrUpdate = onQrUpdate || (() => { });
        this.headless = typeof headless === 'boolean' ? headless : isHeadlessMode();
        this.browserChannel =
            browserChannel !== undefined
                ? String(browserChannel || '').trim().toLowerCase()
                : String(process.env.BROWSER_CHANNEL || 'auto').trim().toLowerCase();
        this.context = null;
        this.page = null;
        this.currentGroupName = null;
    }

    isOpen() {
        return Boolean(this.context && this.page && !this.page.isClosed());
    }

    _resolveCandidateChannels() {
        if (isRunningInDocker()) return [null];
        if (!this.browserChannel || this.browserChannel === 'chromium' || this.browserChannel === 'bundled') {
            return [null];
        }
        if (this.browserChannel !== 'auto') {
            return [this.browserChannel, null];
        }
        if (process.platform === 'win32') return ['msedge', 'chrome', null];
        if (process.platform === 'darwin') return ['chrome', null];
        return ['chrome', null];
    }

    async launch() {
        if (this.isOpen()) return;

        await fsp.mkdir(this.profileDir, { recursive: true });
        const inDocker = isRunningInDocker();
        const modeLabel = this.headless ? 'headless' : 'visible';
        this.log('info', `Launching Chromium (${modeLabel}) with persistent profile at ${this.profileDir}`);

        const launchArgs = [
            '--disable-blink-features=AutomationControlled',
            '--no-default-browser-check',
        ];
        if (this.headless || inDocker) {
            launchArgs.push(
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu'
            );
        }

        const baseOptions = {
            headless: this.headless,
            acceptDownloads: true,
            viewport: { width: 1280, height: 860 },
            userAgent: this.headless ? DESKTOP_CHROME_UA : undefined,
            args: launchArgs,
        };

        const channels = this._resolveCandidateChannels();
        let lastErr = null;
        for (const ch of channels) {
            try {
                const opts = ch ? { ...baseOptions, channel: ch } : baseOptions;
                this.context = await chromium.launchPersistentContext(this.profileDir, opts);
                this.log(
                    'info',
                    ch
                        ? `Launched system browser channel "${ch}" (${modeLabel}).`
                        : `Launched bundled Playwright Chromium (${modeLabel}).`
                );
                lastErr = null;
                break;
            } catch (err) {
                lastErr = err;
                if (ch) {
                    this.log('info', `System browser channel "${ch}" unavailable (${err.message.split('\n')[0]}); trying next fallback...`);
                }
            }
        }

        if (!this.context) {
            throw lastErr || new Error('Failed to launch any Chromium browser.');
        }

        const pages = this.context.pages();
        this.page = pages.length > 0 ? pages[0] : await this.context.newPage();

        if (!this.page.url().startsWith('https://web.whatsapp.com')) {
            this.log('info', 'Navigating to https://web.whatsapp.com ...');
            await this.page.goto('https://web.whatsapp.com', {
                waitUntil: 'domcontentloaded',
                timeout: 60000,
            });
        }
    }

    async close() {
        this.onQrUpdate(null);
        if (this.context) {
            try {
                await this.context.close();
            } catch (err) {
                this.log('warn', `Error while closing Chromium context: ${err.message}`);
            }
        }
        this.context = null;
        this.page = null;
        this.currentGroupName = null;
    }

    async _captureQrCodeDataUrl() {
        if (!this.page || this.page.isClosed()) return null;
        const qrTargets = [
            '[data-ref] canvas',
            'canvas[aria-label*="Scan" i]',
            '[data-testid="qrcode"] canvas',
            '[data-ref]',
            'canvas[aria-label*="QR" i]',
        ];
        for (const sel of qrTargets) {
            try {
                const loc = this.page.locator(sel).first();
                const visible = await loc.isVisible().catch(() => false);
                if (!visible) continue;
                const box = await loc.boundingBox().catch(() => null);
                if (!box || box.width < 80 || box.height < 80) continue;
                const pngBuf = await loc.screenshot({ type: 'png', timeout: 4000 });
                if (pngBuf && pngBuf.length > 0) {
                    return `data:image/png;base64,${pngBuf.toString('base64')}`;
                }
            } catch {
                // Try next selector
            }
        }
        return null;
    }

    /**
     * Wait until WhatsApp Web is logged in (#pane-side visible).
     * Accepts either a `shouldInterrupt` callback function OR `{ shouldInterrupt }`.
     * Captures and streams live QR code PNG data URLs for headless / Docker scanning.
     */
    async waitForLogin(shouldInterruptOrOptions) {
        const shouldInterrupt =
            typeof shouldInterruptOrOptions === 'function'
                ? shouldInterruptOrOptions
                : typeof shouldInterruptOrOptions?.shouldInterrupt === 'function'
                    ? shouldInterruptOrOptions.shouldInterrupt
                    : null;

        let promptedQr = false;
        let lastQrCaptureAt = 0;

        while (!shouldInterrupt || !shouldInterrupt()) {
            const loggedIn = await this.page
                .locator(SELECTORS.chatListPane)
                .first()
                .isVisible()
                .catch(() => false);

            if (loggedIn) {
                this.onQrUpdate(null);
                this.onStatusHint('Logged in to WhatsApp Web');
                this.log('success', 'WhatsApp Web session is active (#pane-side loaded).');
                return true;
            }

            let qrVisible = false;
            for (const qrSel of SELECTORS.qrCodeIndicators) {
                if (await this.page.locator(qrSel).first().isVisible().catch(() => false)) {
                    qrVisible = true;
                    break;
                }
            }

            if (qrVisible) {
                if (!promptedQr) {
                    promptedQr = true;
                    this.onStatusHint(
                        this.headless
                            ? 'Waiting for QR scan in the dashboard'
                            : 'Waiting for QR scan in Chromium window or dashboard'
                    );
                    this.log(
                        'warn',
                        'WhatsApp Web QR code detected. Scan the QR code shown in the dashboard (or Chromium window) using WhatsApp → Linked Devices.'
                    );
                }

                const now = Date.now();
                if (now - lastQrCaptureAt >= 4500) {
                    const dataUrl = await this._captureQrCodeDataUrl();
                    if (dataUrl) {
                        lastQrCaptureAt = now;
                        this.onQrUpdate(dataUrl);
                    }
                }
            }

            await interruptibleSleep(1000, shouldInterrupt);
        }

        this.onQrUpdate(null);
        return false;
    }

    async openGroup(groupName, shouldInterrupt) {
        const target = String(groupName || '').trim();
        if (!target) throw new Error('Target WhatsApp group name is empty.');

        if (await this._isGroupCurrentlyOpen(target)) {
            this.currentGroupName = target;
            return target;
        }

        await this._dismissBlockingOverlays();
        this.log('info', `Searching for WhatsApp group "${target}"...`);

        let clicked = await this._clickGroupInChatList(target);

        if (!clicked) {
            const searchBox = await this._findFirstVisible(SELECTORS.sidebarSearchBox);
            if (!searchBox) {
                throw new Error(
                    'Could not locate WhatsApp Web sidebar search box. See SELECTORS.sidebarSearchBox in src/whatsapp/selectors.js.'
                );
            }

            await searchBox.click();
            await this.page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
            await this.page.keyboard.press('Backspace');
            await this.page.keyboard.type(target, { delay: 65 });

            await interruptibleSleep(1500, shouldInterrupt);
            if (shouldInterrupt && shouldInterrupt()) return null;

            clicked = await this._clickGroupInChatList(target);
            if (!clicked) {
                await this.page.keyboard.press('Escape').catch(() => { });
                throw new Error(`WhatsApp group "${target}" not found in chat list. Verify exact group name spelling.`);
            }
        }

        await this.page.locator(SELECTORS.mainPanel).waitFor({ state: 'visible', timeout: 15000 });
        await interruptibleSleep(1000, shouldInterrupt);

        const isMatched = await this._isGroupCurrentlyOpen(target);
        const openedTitle = isMatched ? target : (await this._getActiveChatTitle()) || target;
        this.currentGroupName = openedTitle;
        this.log('success', `Opened WhatsApp group: "${openedTitle}"`);
        return openedTitle;
    }

    async _dismissBlockingOverlays() {
        try {
            const overlay = this.page.locator(SELECTORS.dialogOverlay).first();
            if (await overlay.isVisible().catch(() => false)) {
                await this.page.keyboard.press('Escape');
                await new Promise((r) => setTimeout(r, 350));
            }
        } catch {
            // Non-fatal
        }
    }

    async _clearSidebarSearchIfActive() {
        try {
            const searchBox = await this._findFirstVisible(SELECTORS.sidebarSearchBox);
            if (!searchBox) return;
            const currentText = (await searchBox.innerText().catch(() => '')).trim();
            if (!currentText) return;
            await searchBox.click();
            await this.page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
            await this.page.keyboard.press('Backspace');
            await this.page.keyboard.press('Escape').catch(() => { });
            await new Promise((r) => setTimeout(r, 350));
        } catch {
            // Non-fatal
        }
    }

    async _isGroupCurrentlyOpen(targetName) {
        const needle = String(targetName || '').trim().toLowerCase();
        if (!needle) return false;
        try {
            return await this.page.evaluate((expected) => {
                const header = document.querySelector('#main header');
                if (!header) return false;
                for (const el of Array.from(header.querySelectorAll('span, h1, h2, [dir="auto"], [title]'))) {
                    const titleAttr = (el.getAttribute('title') || '').trim().toLowerCase();
                    if (titleAttr && titleAttr === expected) return true;
                    const text = (el.textContent || '').trim().toLowerCase();
                    if (text && text === expected) return true;
                }
                return false;
            }, needle);
        } catch {
            return false;
        }
    }

    async _findFirstVisible(selectorList) {
        for (const sel of selectorList) {
            const loc = this.page.locator(sel).first();
            if (await loc.isVisible().catch(() => false)) return loc;
        }
        return null;
    }

    async _getActiveChatTitle() {
        for (const sel of SELECTORS.mainHeaderTitle) {
            const loc = this.page.locator(sel).first();
            if (await loc.isVisible().catch(() => false)) {
                const text = (await loc.innerText().catch(() => '')) || (await loc.getAttribute('title').catch(() => ''));
                if (text && text.trim()) return text.trim();
            }
        }
        return null;
    }

    async _clickGroupInChatList(targetName) {
        const exactEscaped = targetName.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const exactLoc = this.page.locator(`${SELECTORS.chatListPane} span[title="${exactEscaped}"]`).first();
        if (await exactLoc.isVisible().catch(() => false)) {
            await exactLoc.click();
            return true;
        }

        const foundIndex = await this.page.evaluate(
            ({ paneSelector, needle }) => {
                const pane = document.querySelector(paneSelector);
                if (!pane) return -1;
                const lowerNeedle = needle.toLowerCase();
                return Array.from(pane.querySelectorAll('span[title]')).findIndex(
                    (s) => (s.getAttribute('title') || '').trim().toLowerCase() === lowerNeedle
                );
            },
            { paneSelector: SELECTORS.chatListPane, needle: targetName }
        );

        if (foundIndex >= 0) {
            await this.page.locator(`${SELECTORS.chatListPane} span[title]`).nth(foundIndex).click();
            return true;
        }
        return false;
    }

    listChatCategories() {
        return listChatCategories(this);
    }

    listAvailableChats(options = {}) {
        return listAvailableChats(this, options);
    }

    scanVisiblePhotoMessages(mediaFilters = {}) {
        return scanVisiblePhotoMessages(this.page, mediaFilters);
    }

    scanFullGroupHistory(options = {}) {
        return scanFullGroupHistory(this, options);
    }

    extractAlbumPhotos(albumItem, options = {}) {
        return extractAlbumPhotos(this, albumItem, options);
    }

    extractPhotoByMessageId(messageId, shouldInterrupt, options = {}) {
        return extractPhotoByMessageId(this, messageId, shouldInterrupt, options);
    }

    scrollUpHistoryStep(shouldInterrupt) {
        return scrollUpHistoryStep(this.page, shouldInterrupt);
    }

    scrollUpStep() {
        return performMainScrollAction(this.page, 'up');
    }

    scrollDownStep() {
        return performMainScrollAction(this.page, 'down');
    }

    scrollToBottom() {
        return performMainScrollAction(this.page, 'bottom');
    }
}

module.exports = {
    WhatsAppExtractor,
    SELECTORS,
    parsePrePlainText,
    parseWhatsAppTimestamp,
    parseAlbumCounterCaption,
    mergeChronologicalPhotoPass,
    extractCleanChatTitlesFromRows,
    randomBetween,
    interruptibleSleep,
};
