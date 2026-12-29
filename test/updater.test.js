const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
    compareSemver,
    isAllowedDownloadUrl,
    pickPlatformAsset,
    AppUpdater,
} = require('../src/services/appUpdater');
const { StateStorage } = require('../src/storage/StateStorage');
const { WatcherController, createApp } = require('../server');
const { makeTempDir, startTestServer, httpGetJson, httpPostJson } = require('./helpers');
const fsp = require('fs/promises');
const path = require('path');

test('appUpdater: semver comparison, URL allowlist, platform asset selection, and safe download/launch', async () => {
    assert.equal(compareSemver('0.2.0-beta.4', '0.2.0-beta.5'), -1);
    assert.equal(compareSemver('0.2.0-beta.5', '0.2.0'), -1);
    assert.equal(compareSemver('0.2.0', '0.2.0-beta.9'), 1);
    assert.equal(compareSemver('v0.2.0-beta.4', '0.2.0-beta.4'), 0);
    assert.equal(compareSemver('0.2.1', '0.2.0'), 1);

    assert.equal(isAllowedDownloadUrl('https://github.com/hayupushrank/whatsapp-photo-downloader/releases/download/v0.2.0/app.exe'), true);
    assert.equal(isAllowedDownloadUrl('https://objects.githubusercontent.com/abc/app.exe'), true);
    assert.equal(isAllowedDownloadUrl('http://github.com/evil/app.exe'), false);
    assert.equal(isAllowedDownloadUrl('https://evil.example.com/app.exe'), false);

    const assets = [
        { name: 'WA-Drive-Batcher-Setup.exe', size: 1000, browser_download_url: 'https://github.com/x/WA-Drive-Batcher-Setup.exe' },
        { name: 'WA-Drive-Batcher-unix.tar.gz', size: 500, browser_download_url: 'https://github.com/x/WA-Drive-Batcher-unix.tar.gz' },
    ];
    assert.equal(pickPlatformAsset(assets, 'win32').name, 'WA-Drive-Batcher-Setup.exe');
    assert.equal(pickPlatformAsset(assets, 'linux').name, 'WA-Drive-Batcher-unix.tar.gz');

    const fakeExe = Buffer.alloc(150 * 1024, 7);
    const sha256 = crypto.createHash('sha256').update(fakeExe).digest('hex');

    let launchedArgs = null;
    const mockUpdater = new AppUpdater({
        currentVersion: '0.2.0-beta.4',
        fetchImpl: async (url) => {
            if (url.includes('api.github.com')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => [
                        {
                            tag_name: 'v0.2.0-beta.5',
                            name: 'v0.2.0-beta.5',
                            prerelease: true,
                            draft: false,
                            html_url: 'https://github.com/hayupushrank/whatsapp-photo-downloader/releases/tag/v0.2.0-beta.5',
                            body: 'Test release notes',
                            assets: [
                                {
                                    name: 'WA-Drive-Batcher-Setup.exe',
                                    size: fakeExe.length,
                                    browser_download_url: 'https://github.com/hayupushrank/whatsapp-photo-downloader/releases/download/v0.2.0-beta.5/WA-Drive-Batcher-Setup.exe',
                                    digest: `sha256:${sha256}`,
                                },
                            ],
                        },
                    ],
                };
            }
            return {
                ok: true,
                status: 200,
                arrayBuffer: async () => fakeExe,
            };
        },
        spawnImpl: (exe, args) => {
            launchedArgs = { exe, args };
            return { unref() {} };
        },
    });

    const info = await mockUpdater.checkForUpdates({ force: true, platform: 'win32' });
    assert.equal(info.updateAvailable, true);
    assert.equal(info.latestVersion, '0.2.0-beta.5');
    assert.equal(info.assetName, 'WA-Drive-Batcher-Setup.exe');

    // Cached repeat call
    const cached = await mockUpdater.checkForUpdates({ force: false, platform: 'win32' });
    assert.equal(cached.fromCache, true);

    // Download verifies SHA-256 and launches with /SILENT
    const dl = await mockUpdater.downloadAndLaunchUpdate({
        assetUrl: info.assetUrl,
        assetName: info.assetName,
        assetDigest: info.assetDigest,
    });
    assert.equal(dl.ok, true);
    assert.deepEqual(launchedArgs.args, ['/SILENT']);
    await fsp.rm(dl.installerPath, { force: true }).catch(() => {});

    // API version endpoint smoke test
    const tmpDir = await makeTempDir('wa-updater-http-');
    const storage = new StateStorage(path.join(tmpDir, 'wa_foto.db'));
    const controller = new WatcherController({ storage });
    await controller.init();
    const app = createApp(controller);
    const { port, close } = await startTestServer(app);
    try {
        const verRes = await httpGetJson(port, '/api/system/version');
        assert.equal(verRes.status, 200);
        assert.equal(verRes.json.ok, true);
        assert.ok(verRes.json.version);
        // Ensure reject on bad download URL via service
        await assert.rejects(
            () => mockUpdater.downloadAndLaunchUpdate({ assetUrl: 'https://evil.example.com/bad.exe', assetName: 'bad.exe' }),
            /Blocked update download URL/
        );
    } finally {
        await close();
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});

test('appUpdater: HTTP 403 rate limit falls back cleanly to releases.atom and offline returns calm payload', async () => {
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>WA Drive Batcher v0.2.0-beta.6</title>
    <link rel="alternate" type="text/html" href="https://github.com/hayupushrank/whatsapp-photo-downloader/releases/tag/v0.2.0-beta.6"/>
    <updated>2026-12-29T05:00:00Z</updated>
  </entry>
</feed>`;

    const fallbackUpdater = new AppUpdater({
        currentVersion: '0.2.0-beta.4',
        fetchImpl: async (url) => {
            if (url.includes('api.github.com')) {
                return { ok: false, status: 403, text: async () => 'API rate limit exceeded' };
            }
            if (url.endsWith('/releases.atom')) {
                return { ok: true, status: 200, text: async () => atomXml };
            }
            throw new Error(`Unexpected URL: ${url}`);
        },
    });

    const fallbackRes = await fallbackUpdater.checkForUpdates({ force: true, platform: 'win32' });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.usedAtomFallback, true);
    assert.equal(fallbackRes.updateAvailable, true);
    assert.equal(fallbackRes.latestVersion, '0.2.0-beta.6');

    const offlineUpdater = new AppUpdater({
        currentVersion: '0.2.0-beta.4',
        fetchImpl: async () => {
            throw new Error('ENOTFOUND github.com');
        },
    });

    const offlineRes = await offlineUpdater.checkForUpdates({ force: true, platform: 'win32' });
    assert.equal(offlineRes.ok, true);
    assert.equal(offlineRes.offline, true);
    assert.equal(offlineRes.updateAvailable, false);
    assert.equal(offlineRes.latestVersion, '0.2.0-beta.4');
});
