const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { getDevConfig } = require('../config/devConfig');

const DEFAULT_GITHUB_REPO = 'hayupushrank/whatsapp-photo-downloader';
const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const ALLOWED_DOWNLOAD_HOSTS = new Set([
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
]);

function parseSemver(raw) {
    const clean = String(raw || '').trim().replace(/^v/i, '');
    const m = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
    if (!m) return null;
    return {
        major: parseInt(m[1], 10),
        minor: parseInt(m[2], 10),
        patch: parseInt(m[3], 10),
        pre: m[4] ? m[4].split('.') : [],
    };
}

/**
 * Compare two semver strings (supports prerelease tags like `0.2.0-beta.4`).
 * Returns: -1 if a < b, 0 if equal, 1 if a > b.
 */
function compareSemver(a, b) {
    const pa = parseSemver(a);
    const pb = parseSemver(b);
    if (!pa || !pb) return 0;

    if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
    if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
    if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

    if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
    if (pa.pre.length === 0) return 1; // Stable > prerelease
    if (pb.pre.length === 0) return -1;

    const len = Math.max(pa.pre.length, pb.pre.length);
    for (let i = 0; i < len; i += 1) {
        if (i >= pa.pre.length) return -1;
        if (i >= pb.pre.length) return 1;
        const ia = pa.pre[i];
        const ib = pb.pre[i];
        const na = /^\d+$/.test(ia) ? Number(ia) : null;
        const nb = /^\d+$/.test(ib) ? Number(ib) : null;
        if (na !== null && nb !== null) {
            if (na !== nb) return na > nb ? 1 : -1;
        } else if (na !== null) {
            return -1;
        } else if (nb !== null) {
            return 1;
        } else if (ia !== ib) {
            return ia > ib ? 1 : -1;
        }
    }
    return 0;
}

function readCurrentVersion(appRootDir) {
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(appRootDir, 'package.json'), 'utf8'));
        return String(pkg.version || '0.0.0').trim();
    } catch {
        return '0.0.0';
    }
}

function isInstalledMode(appRootDir) {
    try {
        return fs.existsSync(path.join(appRootDir, 'installed.marker'));
    } catch {
        return false;
    }
}

function pickPlatformAsset(assets = [], platform = process.platform) {
    if (!Array.isArray(assets) || assets.length === 0) return null;
    if (platform === 'win32') {
        return (
            assets.find((a) => /Setup\.exe$/i.test(String(a?.name || ''))) ||
            assets.find((a) => /win-x64-portable\.zip$/i.test(String(a?.name || ''))) ||
            null
        );
    }
    return assets.find((a) => /unix\.tar\.gz$/i.test(String(a?.name || ''))) || null;
}

function isAllowedDownloadUrl(rawUrl) {
    try {
        const u = new URL(String(rawUrl || ''));
        if (u.protocol !== 'https:') return false;
        const host = u.hostname.toLowerCase();
        return ALLOWED_DOWNLOAD_HOSTS.has(host) || host.endsWith('.githubusercontent.com');
    } catch {
        return false;
    }
}

async function fetchReleasesFromAtomFeed(repo, currentVersion, fetchImpl) {
    const atomUrl = `https://github.com/${repo}/releases.atom`;
    const res = await fetchImpl(atomUrl, {
        headers: {
            Accept: 'application/atom+xml, application/xml, text/xml',
            'User-Agent': `WA-Drive-Batcher/${currentVersion}`,
        },
        ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(10000) } : {}),
    });
    if (!res.ok) return null;
    const xml = await res.text();
    const entries = [];
    const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
    let match = entryRegex.exec(xml);
    while (match) {
        const block = match[1];
        const linkMatch = block.match(/<link[^>]*href="([^"]*\/releases\/tag\/([^"]+))"/i);
        const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const updatedMatch = block.match(/<updated>([^<]+)<\/updated>/i);
        if (linkMatch) {
            const tagName = decodeURIComponent(linkMatch[2]).trim();
            if (parseSemver(tagName)) {
                entries.push({
                    tag_name: tagName,
                    name: titleMatch ? titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : tagName,
                    html_url: linkMatch[1].trim(),
                    published_at: updatedMatch ? updatedMatch[1].trim() : null,
                    prerelease: /-(?:alpha|beta|rc)/i.test(tagName),
                    draft: false,
                    body: '',
                    assets: [],
                });
            }
        }
        match = entryRegex.exec(xml);
    }
    return entries;
}

class AppUpdater {
    constructor({
        repo = DEFAULT_GITHUB_REPO,
        currentVersion = null,
        appRootDir = process.cwd(),
        cacheTtlMs = DEFAULT_CACHE_TTL_MS,
        fetchImpl = globalThis.fetch,
        spawnImpl = spawn,
    } = {}) {
        this.repo = repo;
        this.appRootDir = appRootDir;
        this.currentVersion = currentVersion || readCurrentVersion(appRootDir);
        this.cacheTtlMs = cacheTtlMs;
        this.fetchImpl = fetchImpl;
        this.spawnImpl = spawnImpl;
        this._cached = null;
        this._cachedAt = 0;
    }

    async checkForUpdates({ force = false, includePrerelease, platform = process.platform } = {}) {
        const devCfg = getDevConfig();
        const effectiveRepo = this.repo || devCfg.githubRepo || DEFAULT_GITHUB_REPO;
        const effectiveCacheTtl = Number(devCfg.updaterCacheTtlMs) || this.cacheTtlMs;
        const effectiveOfflineRetry = Number(devCfg.updaterOfflineRetryMs) || 10 * 60 * 1000;
        const effectiveIncludePre =
            includePrerelease !== undefined ? Boolean(includePrerelease) : Boolean(devCfg.updaterIncludePrerelease);
        const now = Date.now();
        if (!force && this._cached && now - this._cachedAt < effectiveCacheTtl) {
            return { ...this._cached, fromCache: true };
        }

        let releases = null;
        let usedAtomFallback = false;
        let softFailureError = null;

        try {
            const apiUrl = `https://api.github.com/repos/${effectiveRepo}/releases?per_page=8`;
            const res = await this.fetchImpl(apiUrl, {
                headers: {
                    Accept: 'application/vnd.github+json',
                    'User-Agent': `WA-Drive-Batcher/${this.currentVersion}`,
                },
                ...(typeof AbortSignal?.timeout === 'function'
                    ? { signal: AbortSignal.timeout(Number(devCfg.updaterFetchTimeoutMs) || 10000) }
                    : {}),
            });

            if (res.ok) {
                releases = await res.json();
            } else if (res.status === 403 || res.status === 429) {
                // Unauthenticated GitHub API rate limit -> fall back to rate-limit-free Atom feed
                releases = await fetchReleasesFromAtomFeed(effectiveRepo, this.currentVersion, this.fetchImpl);
                usedAtomFallback = Boolean(releases);
                if (!releases) softFailureError = `GitHub API rate-limited (HTTP ${res.status}).`;
            } else {
                softFailureError = `GitHub update check returned HTTP ${res.status}.`;
            }
        } catch (err) {
            // Network/offline error: try Atom fallback once, otherwise return calm offline payload
            try {
                releases = await fetchReleasesFromAtomFeed(effectiveRepo, this.currentVersion, this.fetchImpl);
                usedAtomFallback = Boolean(releases);
            } catch {
                releases = null;
            }
            if (!releases) softFailureError = err.message;
        }

        const installed = isInstalledMode(this.appRootDir);
        if (!Array.isArray(releases)) {
            const offlinePayload = {
                ok: true,
                currentVersion: this.currentVersion,
                latestVersion: this.currentVersion,
                updateAvailable: false,
                isPrerelease: false,
                releaseName: '',
                releaseUrl: `https://github.com/${effectiveRepo}/releases`,
                releaseNotes: '',
                publishedAt: null,
                assetName: '',
                assetSize: 0,
                assetUrl: '',
                assetDigest: '',
                canAutoInstall: false,
                installedMode: installed,
                offline: true,
                note: softFailureError || 'Unable to reach GitHub right now.',
                checkedAt: new Date().toISOString(),
                fromCache: false,
            };
            this._cached = offlinePayload;
            this._cachedAt = now - effectiveCacheTtl + effectiveOfflineRetry;
            return offlinePayload;
        }

        const candidates = releases.filter((r) => {
            if (!r || r.draft) return false;
            if (!effectiveIncludePre && r.prerelease) return false;
            return Boolean(parseSemver(r.tag_name));
        });

        candidates.sort((a, b) => compareSemver(b.tag_name, a.tag_name));
        const newest = candidates[0] || null;
        const latestVersion = newest ? String(newest.tag_name).replace(/^v/i, '') : this.currentVersion;
        const updateAvailable = Boolean(newest && compareSemver(latestVersion, this.currentVersion) > 0);
        const asset = newest ? pickPlatformAsset(newest.assets, platform) : null;

        const payload = {
            ok: true,
            currentVersion: this.currentVersion,
            latestVersion,
            updateAvailable,
            isPrerelease: Boolean(newest?.prerelease),
            releaseName: newest ? String(newest.name || newest.tag_name) : '',
            releaseUrl: newest ? String(newest.html_url || '') : `https://github.com/${this.repo}/releases`,
            releaseNotes: newest ? String(newest.body || '').slice(0, 1200) : '',
            publishedAt: newest?.published_at || null,
            assetName: asset ? String(asset.name || '') : '',
            assetSize: asset ? Number(asset.size) || 0 : 0,
            assetUrl: asset ? String(asset.browser_download_url || '') : '',
            assetDigest: asset ? String(asset.digest || '') : '',
            canAutoInstall: Boolean(updateAvailable && platform === 'win32' && installed && asset && /Setup\.exe$/i.test(asset.name || '')),
            installedMode: installed,
            usedAtomFallback,
            checkedAt: new Date().toISOString(),
            fromCache: false,
        };

        this._cached = payload;
        this._cachedAt = now;
        return payload;
    }

    async downloadAndLaunchUpdate({ assetUrl, assetName, assetDigest = '', onShutdown = null } = {}) {
        if (!isAllowedDownloadUrl(assetUrl)) {
            throw new Error('Blocked update download URL (only official HTTPS GitHub release URLs are allowed).');
        }
        const safeName = path.basename(String(assetName || 'WA-Drive-Batcher-Setup.exe')).replace(/[^A-Za-z0-9._-]/g, '_');
        if (!/\.exe$/i.test(safeName)) {
            throw new Error('Automatic in-app install is currently supported only for Windows Setup.exe installers.');
        }

        const res = await this.fetchImpl(assetUrl, {
            redirect: 'follow',
            headers: { 'User-Agent': `WA-Drive-Batcher/${this.currentVersion}` },
            ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(180000) } : {}),
        });
        if (!res.ok) {
            throw new Error(`Failed to download installer (HTTP ${res.status}).`);
        }

        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 1024 * 100) {
            throw new Error('Downloaded installer appears incomplete or corrupted.');
        }

        // Verify SHA-256 digest when provided by GitHub Releases API (`sha256:<hex>`)
        if (assetDigest && /^sha256:[0-9a-f]{64}$/i.test(assetDigest)) {
            const expected = assetDigest.slice(7).toLowerCase();
            const actual = crypto.createHash('sha256').update(buf).digest('hex');
            if (actual !== expected) {
                throw new Error('Installer SHA-256 verification failed — update aborted for safety.');
            }
        }

        const updatesDir = path.join(os.tmpdir(), 'wa-drive-batcher-updates');
        await fsp.mkdir(updatesDir, { recursive: true });
        const installerPath = path.join(updatesDir, safeName);
        await fsp.writeFile(installerPath, buf);

        // Launch installer detached with /SILENT so it closes the app, upgrades binaries safely, and relaunches
        const child = this.spawnImpl(installerPath, ['/SILENT'], {
            detached: true,
            stdio: 'ignore',
            windowsHide: false,
        });
        if (child && typeof child.unref === 'function') {
            child.unref();
        }

        if (typeof onShutdown === 'function') {
            setTimeout(() => {
                onShutdown();
            }, 350).unref();
        }

        return {
            ok: true,
            installerPath,
            bytes: buf.length,
            message: `Downloaded ${safeName}. Closing app to install update safely (your data is preserved)...`,
        };
    }
}

module.exports = {
    DEFAULT_GITHUB_REPO,
    parseSemver,
    compareSemver,
    isAllowedDownloadUrl,
    pickPlatformAsset,
    readCurrentVersion,
    isInstalledMode,
    AppUpdater,
};
