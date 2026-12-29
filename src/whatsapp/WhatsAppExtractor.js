const fs = require('fs');
const path = require('path');
const fsp = require('fs/promises');

let cachedPlaywrightChromium = null;
function getPlaywrightChromium() {
    if (!cachedPlaywrightChromium) {
        ({ chromium: cachedPlaywrightChromium } = require('playwright'));
    }
    return cachedPlaywrightChromium;
}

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
const { searchGroupByCaption } = require('./inChatSearch');
const { extractAlbumPhotos, extractPhotoByMessageId } = require('./mediaViewer');

const DESKTOP_CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const DEFAULT_LAUNCH_TIMEOUT_MS = 20000;
const STALE_LOCK_FILES = ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'lockfile'];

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
        launchTimeoutMs,
        hasBundledChromiumFn,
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
        this.launchTimeoutMs = Math.max(3000, Number(launchTimeoutMs) || DEFAULT_LAUNCH_TIMEOUT_MS);
        this._hasBundledChromiumFn =
            typeof hasBundledChromiumFn === 'function'
                ? hasBundledChromiumFn
                : () => {
                      try {
                          const exe = getPlaywrightChromium().executablePath();
                          return Boolean(exe && fs.existsSync(exe));
                      } catch {
                          return false;
                      }
                  };
        this.context = null;
        this.appPage = null;
        this.page = null;
        this.currentGroupName = null;
        this._activeProfileDir = this.profileDir;
        this._launchAborted = false;
        this._closingContextProgrammatically = false;
        this._onBrowserClosed = null;
    }

    isOpen() {
        return Boolean(this.context && this.page && !this.page.isClosed());
    }

    isAppTabOpen() {
        return Boolean(this.context && this.appPage && !this.appPage.isClosed());
    }

    abortActiveLaunch() {
        this._launchAborted = true;
    }

    _resolveCandidateChannels(overrideChannel) {
        if (isRunningInDocker()) return [null];
        const raw = overrideChannel !== undefined ? overrideChannel : this.browserChannel;
        const choice = String(raw || 'auto').trim().toLowerCase();

        if (!choice || choice === 'chromium' || choice === 'bundled') {
            return [null];
        }
        if (choice === 'chrome') {
            return ['chrome', null];
        }
        if (choice === 'msedge' || choice === 'edge') {
            return ['msedge', null];
        }

        // 'auto': prefer Playwright's own bundled Chromium first (isolated from Edge Startup Boost
        // and Chrome background processes), falling back to Chrome -> Edge only if missing.
        if (this._hasBundledChromiumFn()) {
            return [null, 'chrome', 'msedge'];
        }
        if (process.platform === 'win32') return ['chrome', 'msedge', null];
        return ['chrome', null];
    }

    async _cleanStaleLockFiles(dirPath) {
        for (const name of STALE_LOCK_FILES) {
            const target = path.join(dirPath, name);
            try {
                if (fs.existsSync(target)) {
                    await fsp.rm(target, { force: true });
                    this.log('info', `Removed stale Chromium lock file: ${name}`);
                }
            } catch {
                // Non-fatal if locked by another process
            }
        }
    }

    async _detectProfileBrowserMismatch(dirPath, targetChannel) {
        try {
            const lastBrowserPath = path.join(dirPath, 'Last Browser');
            if (!fs.existsSync(lastBrowserPath)) return false;
            const raw = (await fsp.readFile(lastBrowserPath, 'utf8')).replace(/\0/g, '').toLowerCase();
            if (!raw) return false;
            const isSystemChrome = raw.includes('google\\chrome') || raw.includes('google/chrome');
            const isSystemEdge = raw.includes('microsoft\\edge') || raw.includes('microsoft/edge');
            if (targetChannel === null && (isSystemChrome || isSystemEdge)) return true;
            if (targetChannel === 'chrome' && isSystemEdge) return true;
            if (targetChannel === 'msedge' && isSystemChrome) return true;
            return false;
        } catch {
            return false;
        }
    }

    _getIsolatedProfileDir(channel) {
        const suffix = channel ? `_${channel}` : '_chromium';
        return `${this.profileDir}${suffix}`;
    }

    async resetProfile() {
        await this.close({ closeContext: true });
        const dirs = [
            this.profileDir,
            this._getIsolatedProfileDir(null),
            this._getIsolatedProfileDir('chrome'),
            this._getIsolatedProfileDir('msedge'),
        ];
        const removed = [];
        for (const d of dirs) {
            if (fs.existsSync(d)) {
                await fsp.rm(d, { recursive: true, force: true });
                removed.push(d);
            }
        }
        this._activeProfileDir = this.profileDir;
        this.log('warn', `Reset WhatsApp browser profile (${removed.length} folder(s) cleared). Next start will ask to scan QR.`);
        return { ok: true, removed };
    }

    async ensureBrowserContext(options = {}) {
        if (this.context) {
            return { launched: true, reused: true };
        }

        const shouldInterrupt =
            typeof options === 'function'
                ? options
                : typeof options?.shouldInterrupt === 'function'
                    ? options.shouldInterrupt
                    : null;
        const isInterrupted = () => Boolean(this._launchAborted || (shouldInterrupt && shouldInterrupt()));

        this._launchAborted = false;
        if (isInterrupted()) return { launched: false, aborted: true };

        const inDocker = isRunningInDocker();
        const modeLabel = this.headless ? 'headless' : 'visible';
        const channels = this._resolveCandidateChannels(options?.browserChannel);

        await fsp.mkdir(this.profileDir, { recursive: true });
        this.log('info', `Launching browser (${modeLabel}, channels: ${channels.map((c) => c || 'bundled-chromium').join(' → ')})...`);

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
            viewport: null,
            timeout: this.launchTimeoutMs,
            userAgent: this.headless ? DESKTOP_CHROME_UA : undefined,
            args: launchArgs,
        };

        let lastErr = null;
        for (const ch of channels) {
            if (isInterrupted()) {
                this.log('info', 'Browser launch aborted before trying next channel.');
                return { launched: false, aborted: true };
            }

            const label = ch ? `system "${ch}"` : 'bundled Playwright Chromium';
            const hasMismatch = await this._detectProfileBrowserMismatch(this.profileDir, ch);
            const targetProfileDir = hasMismatch ? this._getIsolatedProfileDir(ch) : this.profileDir;
            await fsp.mkdir(targetProfileDir, { recursive: true });
            await this._cleanStaleLockFiles(targetProfileDir);

            if (hasMismatch) {
                this.log(
                    'warn',
                    `Detected previous system-browser profile in ${path.basename(this.profileDir)}; using clean ${path.basename(targetProfileDir)} for ${label} to avoid profile crashes.`
                );
            }

            try {
                const opts = ch ? { ...baseOptions, channel: ch } : baseOptions;
                const ctx = await getPlaywrightChromium().launchPersistentContext(targetProfileDir, opts);

                if (isInterrupted()) {
                    await ctx.close().catch(() => {});
                    this.log('info', `Aborted ${label} immediately after launch because Stop was requested.`);
                    return { launched: false, aborted: true };
                }

                this.context = ctx;
                this._activeProfileDir = targetProfileDir;
                if (typeof ctx.on === 'function') {
                    ctx.on('close', () => {
                        const wasProgrammatic = this._closingContextProgrammatically;
                        this.context = null;
                        this.appPage = null;
                        this.page = null;
                        this.currentGroupName = null;
                        if (!wasProgrammatic && typeof this._onBrowserClosed === 'function') {
                            const cb = this._onBrowserClosed;
                            this._onBrowserClosed = null;
                            cb();
                        }
                    });
                }
                this.log('info', `Launched ${label} (${modeLabel}) using ${targetProfileDir}.`);
                lastErr = null;
                break;
            } catch (err) {
                lastErr = err;
                const summary = String(err.message || err).split('\n')[0];
                this.log('warn', `Failed to launch ${label} (${summary}); trying next fallback...`);
            }
        }

        if (isInterrupted()) {
            await this.close({ closeContext: !this.appPage });
            return { launched: false, aborted: true };
        }

        if (!this.context) {
            throw lastErr || new Error('Failed to launch any Chromium browser.');
        }

        return { launched: true, reused: false };
    }

    /**
     * Open the WA Drive Batcher web app in Tab 1 of Playwright Chromium (`Start-App.bat` flow).
     * Tab 2 will be opened inside the same browser window when the user clicks "Start Watcher".
     */
    async openAppTab(appUrl, { browserChannel, onBrowserClosed = null } = {}) {
        this._onBrowserClosed = typeof onBrowserClosed === 'function' ? onBrowserClosed : null;
        const ctxRes = await this.ensureBrowserContext({ browserChannel });
        if (!ctxRes.launched || !this.context) {
            return { opened: false };
        }

        const existingPages = this.context.pages();
        const reusable =
            this.appPage && !this.appPage.isClosed()
                ? this.appPage
                : existingPages.find((p) => p !== this.page && !p.isClosed()) || null;

        this.appPage = reusable || (await this.context.newPage());
        if (!this.appPage.url().startsWith(appUrl)) {
            await this.appPage.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        }
        if (typeof this.appPage.bringToFront === 'function') {
            await this.appPage.bringToFront().catch(() => {});
        }
        this.log('info', `Opened WA Drive Batcher App in Playwright Tab 1 (${appUrl}).`);
        return { opened: true, url: appUrl };
    }

    async launch(options = {}) {
        if (this.isOpen()) return { launched: true, reused: true };

        const shouldInterrupt =
            typeof options === 'function'
                ? options
                : typeof options?.shouldInterrupt === 'function'
                    ? options.shouldInterrupt
                    : null;
        const isInterrupted = () => Boolean(this._launchAborted || (shouldInterrupt && shouldInterrupt()));

        const ctxRes = await this.ensureBrowserContext(options);
        if (!ctxRes.launched || !this.context || isInterrupted()) {
            return { launched: false, aborted: true };
        }

        // Keep Tab 1 (App UI) untouched when running in 2-tab mode; open WhatsApp Web in Tab 2!
        const hasAppTab = Boolean(this.appPage && !this.appPage.isClosed());
        const pages = this.context.pages();
        const existingWaPage = pages.find(
            (p) => p !== this.appPage && !p.isClosed() && p.url().startsWith('https://web.whatsapp.com')
        );
        if (existingWaPage) {
            this.page = existingWaPage;
        } else if (hasAppTab) {
            const extraNonApp = pages.find((p) => p !== this.appPage && !p.isClosed());
            this.page = extraNonApp || (await this.context.newPage());
        } else {
            this.page = pages.length > 0 ? pages[0] : await this.context.newPage();
        }

        if (!this.page.url().startsWith('https://web.whatsapp.com')) {
            if (isInterrupted()) {
                await this.close();
                return { launched: false, aborted: true };
            }
            this.log('info', 'Opening WhatsApp Web in Tab 2 (https://web.whatsapp.com)...');
            try {
                await this.page.goto('https://web.whatsapp.com', {
                    waitUntil: 'domcontentloaded',
                    timeout: 45000,
                });
            } catch (navErr) {
                if (isInterrupted()) {
                    await this.close();
                    return { launched: false, aborted: true };
                }
                throw navErr;
            }
        }

        if (typeof this.page.bringToFront === 'function') {
            await this.page.bringToFront().catch(() => {});
        }

        return { launched: true, aborted: false };
    }

    async close({ closeContext = false } = {}) {
        this._launchAborted = true;
        this.onQrUpdate(null);
        this.currentGroupName = null;

        const hasOpenAppTab = Boolean(this.appPage && !this.appPage.isClosed());

        // When Stop Watcher is clicked in 2-tab mode, close ONLY Tab 2 (WhatsApp Web) and keep Tab 1 (App) alive!
        if (hasOpenAppTab && !closeContext) {
            const waTab = this.page;
            this.page = null;
            if (waTab && waTab !== this.appPage && !waTab.isClosed()) {
                try {
                    await waTab.close();
                } catch {
                    // Ignore already-closed tab
                }
            }
            if (typeof this.appPage.bringToFront === 'function') {
                await this.appPage.bringToFront().catch(() => {});
            }
            return;
        }

        const ctx = this.context;
        this._closingContextProgrammatically = true;
        this.context = null;
        this.appPage = null;
        this.page = null;
        if (ctx) {
            try {
                await Promise.race([
                    ctx.close(),
                    new Promise((resolve) => setTimeout(resolve, 4000)),
                ]);
            } catch (err) {
                this.log('warn', `Error while closing Chromium context: ${err.message}`);
            } finally {
                this._closingContextProgrammatically = false;
            }
        } else {
            this._closingContextProgrammatically = false;
        }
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
            const searchBox = await this._locateSidebarSearchBox(shouldInterrupt);
            if (shouldInterrupt && shouldInterrupt()) return null;

            if (searchBox) {
                await this._clearAndTypeSidebarSearch(searchBox, target);
                await interruptibleSleep(1500, shouldInterrupt);
                if (shouldInterrupt && shouldInterrupt()) return null;

                clicked = await this._clickGroupInChatList(target);
                if (!clicked) {
                    await this.page.keyboard.press('Escape').catch(() => { });
                    throw new Error(`WhatsApp group "${target}" not found in chat list. Verify exact group name spelling.`);
                }
            } else {
                // Fallback: scroll through #pane-side directly when search input DOM changed or is unavailable
                this.log('warn', 'Sidebar search box not found — scrolling chat list directly to locate group...');
                clicked = await this._scrollChatListToFindGroup(target, shouldInterrupt);
                if (shouldInterrupt && shouldInterrupt()) return null;

                if (!clicked) {
                    const diag = await this._collectSidebarSearchDiagnostics();
                    this.log('warn', `Sidebar DOM diagnostics: ${diag}`);
                    throw new Error(
                        'Could not locate WhatsApp Web sidebar search box or target group in chat list. See SELECTORS.sidebarSearchBox in src/whatsapp/selectors.js.'
                    );
                }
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

    async _locateSidebarSearchBox(shouldInterrupt, timeoutMs = 6000) {
        const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
        let triedTrigger = false;

        while (true) {
            const found = await this._findFirstVisible(SELECTORS.sidebarSearchBox);
            if (found) return found;

            if (!triedTrigger) {
                triedTrigger = true;
                const trigger = await this._findFirstVisible(SELECTORS.sidebarSearchTrigger || []);
                if (trigger) {
                    await trigger.click().catch(() => { });
                    await interruptibleSleep(450, shouldInterrupt);
                    if (shouldInterrupt && shouldInterrupt()) return null;
                    const afterClick = await this._findFirstVisible(SELECTORS.sidebarSearchBox);
                    if (afterClick) return afterClick;
                }
            }

            if (Date.now() >= deadline) return null;
            await interruptibleSleep(400, shouldInterrupt);
            if (shouldInterrupt && shouldInterrupt()) return null;
        }
    }

    async _readSearchBoxValue(searchBox) {
        try {
            const tag = await searchBox.evaluate((el) => (el.tagName || '').toLowerCase()).catch(() => '');
            if (tag === 'input' || tag === 'textarea') {
                return (await searchBox.inputValue().catch(() => '')).trim();
            }
            return (await searchBox.innerText().catch(() => '')).trim();
        } catch {
            return '';
        }
    }

    async _clearAndTypeSidebarSearch(searchBox, target) {
        await searchBox.click();
        await this.page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
        await this.page.keyboard.press('Backspace');
        await this.page.keyboard.type(target, { delay: 65 });
    }

    async _scrollChatListToFindGroup(targetName, shouldInterrupt, maxSteps = 25) {
        for (let step = 0; step < maxSteps; step += 1) {
            if (shouldInterrupt && shouldInterrupt()) return false;
            const clicked = await this._clickGroupInChatList(targetName);
            if (clicked) return true;

            const moved = await this.page
                .evaluate((paneSelector) => {
                    const pane = document.querySelector(paneSelector);
                    if (!pane) return false;
                    const prev = pane.scrollTop;
                    pane.scrollTop = Math.min(pane.scrollHeight, prev + Math.max(300, pane.clientHeight * 0.8));
                    return pane.scrollTop > prev + 2;
                }, SELECTORS.chatListPane)
                .catch(() => false);
            if (!moved) break;
            await interruptibleSleep(350, shouldInterrupt);
        }
        return false;
    }

    async _collectSidebarSearchDiagnostics() {
        try {
            return await this.page.evaluate(() => {
                const side = document.querySelector('#side');
                if (!side) return '#side not found';
                const inputs = Array.from(side.querySelectorAll('input, [contenteditable="true"]')).map((el) => ({
                    tag: el.tagName.toLowerCase(),
                    type: el.getAttribute('type') || '',
                    role: el.getAttribute('role') || '',
                    tab: el.getAttribute('data-tab') || '',
                    aria: (el.getAttribute('aria-label') || '').slice(0, 40),
                    ph: (el.getAttribute('placeholder') || '').slice(0, 40),
                }));
                return `inputs=${JSON.stringify(inputs.slice(0, 6))}`;
            });
        } catch {
            return 'unavailable';
        }
    }

    async _clearSidebarSearchIfActive() {
        try {
            const searchBox = await this._findFirstVisible(SELECTORS.sidebarSearchBox);
            if (!searchBox) return;
            const currentText = await this._readSearchBoxValue(searchBox);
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

    searchGroupByCaption(options = {}) {
        return searchGroupByCaption(this, options);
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
