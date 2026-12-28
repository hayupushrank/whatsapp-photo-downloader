const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const fsp = require('fs/promises');

const {
    isRunningInDocker,
    isHeadlessMode,
    resolveBindHost,
    getOsAppDataDir,
    resolveAppDataRoot,
    resolveAppInstallDir,
    resolveTessdataDir,
    getDefaultPaths,
} = require('../src/utils/appPaths');
const { exportSopTrainingSeed } = require('../scripts/packaging/export-sop-seed');
const { buildMultiResIco } = require('../scripts/packaging/generate-icon');
const { StateStorage } = require('../src/storage/StateStorage');
const { WatcherController, createApp } = require('../server');
const { makeTempDir, startTestServer, httpGetJson, httpPostJson } = require('./helpers');

function rawHttpRequest(port, method, urlPath, { headers = {}, body = null } = {}) {
    return new Promise((resolve, reject) => {
        const payload = body !== null ? JSON.stringify(body) : null;
        const reqHeaders = { ...headers };
        if (payload !== null) {
            reqHeaders['Content-Type'] = 'application/json';
            reqHeaders['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = http.request(
            { hostname: '127.0.0.1', port, path: urlPath, method, headers: reqHeaders },
            (res) => {
                let text = '';
                res.on('data', (c) => (text += c));
                res.on('end', () =>
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        json: JSON.parse(text || '{}'),
                    })
                );
            }
        );
        req.on('error', reject);
        if (payload !== null) req.write(payload);
        req.end();
    });
}

test('appPaths: auto-detects portable vs AppData, honors Docker env overrides, and resolves bind host/headless', () => {
    // Portable when writable
    const portable = resolveAppDataRoot({
        cwd: '/srv/wa-foto',
        env: {},
        checkWritableFn: () => true,
    });
    assert.equal(portable.mode, 'portable');
    assert.equal(portable.rootDir, path.resolve('/srv/wa-foto'));

    // AppData fallback when install dir is read-only
    const winAppData = resolveAppDataRoot({
        cwd: 'C:\\Program Files\\WA Drive Batcher',
        env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
        platform: 'win32',
        checkWritableFn: () => false,
    });
    assert.equal(winAppData.mode, 'appdata');
    assert.ok(winAppData.rootDir.includes('WA Drive Batcher'));

    assert.ok(getOsAppDataDir('darwin', {}, '/Users/bob').includes('Application Support'));
    assert.ok(getOsAppDataDir('linux', { XDG_DATA_HOME: '/home/bob/.data' }, '/home/bob').includes('wa-drive-batcher'));

    // Docker environment overrides
    const dockerEnv = {
        IN_DOCKER: 'true',
        WA_DATA_DIR: '/app/data',
        WA_PROFILE_DIR: '/app/wa_profile',
        WA_OUTPUT_DIR: '/app/output_batches',
        WA_TESSDATA_DIR: '/opt/tessdata',
    };
    assert.equal(isRunningInDocker(dockerEnv), true);
    assert.equal(isHeadlessMode(dockerEnv), true);
    assert.equal(resolveBindHost(dockerEnv), '0.0.0.0');
    assert.equal(resolveBindHost({}), '127.0.0.1');

    const paths = getDefaultPaths({ env: dockerEnv, checkWritableFn: () => true });
    assert.equal(paths.dataDir, path.resolve('/app/data'));
    assert.equal(paths.profileDir, path.resolve('/app/wa_profile'));
    assert.equal(paths.outputDir, path.resolve('/app/output_batches'));
    assert.equal(paths.tessdataDir, path.resolve('/opt/tessdata'));

    // Pre-baked /opt/tessdata detection when WA_TESSDATA_DIR is unset
    const prebaked = resolveTessdataDir({
        dataDir: '/tmp/data',
        env: {},
        existsFn: (p) => String(p).includes('opt'),
    });
    assert.equal(prebaked, '/opt/tessdata');

    // App install dir honors WA_APP_ROOT when set
    assert.equal(resolveAppInstallDir({ WA_APP_ROOT: '/opt/wa-drive-batcher' }), path.resolve('/opt/wa-drive-batcher'));
});

test('packaging: privacy-safe SOP seed export/auto-import and multi-res Windows .ico generation', async () => {
    const tmpDir = await makeTempDir('wa-pack-seed-test-');
    const srcDbPath = path.join(tmpDir, 'source.db');
    const dstDbPath = path.join(tmpDir, 'recipient.db');
    const seedPath = path.join(tmpDir, 'seed', 'sop_training_samples.json');

    const srcStorage = new StateStorage(srcDbPath, { sopSeedFilePath: null });
    await srcStorage.init();
    srcStorage.addSopTrainingSample({
        categoryId: '02_kendaraan_tiba',
        embedding: [0.9, 0.1, 0.0, 0.0],
        source: 'user',
        sampleRef: 'C:\\Users\\PrivateUser\\secret_photo_01.jpg',
    });
    srcStorage.addSopTrainingSample({
        categoryId: '08_dokumen_bapb_surat_jalan',
        embedding: [0.0, 0.95, 0.05, 0.0],
        source: 'gemini',
        sampleRef: 'personal_bapb.jpg',
    });
    srcStorage.close();

    // 1. Export seed and verify NO private sampleRef paths leaked
    const exported = exportSopTrainingSeed(srcDbPath, seedPath);
    assert.equal(exported.exported, 2);
    const seedJson = await fsp.readFile(seedPath, 'utf8');
    assert.equal(seedJson.includes('PrivateUser'), false);
    assert.equal(seedJson.includes('secret_photo_01.jpg'), false);

    // 2. Fresh recipient SQLite auto-seeds on init()
    const dstStorage = new StateStorage(dstDbPath, { sopSeedFilePath: seedPath });
    await dstStorage.init();
    const seededSamples = dstStorage.getSopTrainingSamples();
    assert.equal(seededSamples.length, 2);
    assert.equal(seededSamples[0].sampleRef, 'bundled-seed');

    // 3. Re-running seed when non-empty is a strict no-op (never duplicates rows)
    const secondRun = dstStorage.seedSopTrainingSamplesIfEmpty(seedPath);
    assert.equal(secondRun, 0);
    assert.equal(dstStorage.getSopTrainingSamples().length, 2);
    dstStorage.close();

    // 4. Multi-res .ico binary header check (4 PNG entries: 16, 32, 48, 256)
    const icoBuf = buildMultiResIco([16, 32, 48, 256]);
    assert.equal(icoBuf.readUInt16LE(0), 0); // reserved
    assert.equal(icoBuf.readUInt16LE(2), 1); // ICO type
    assert.equal(icoBuf.readUInt16LE(4), 4); // 4 resolutions
    assert.ok(icoBuf.length > 2000);

    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('deployment HTTP: /api/health, optional APP_PASSWORD auth (cookie & Bearer), live QR state, and Docker folder fallback', async () => {
    const tmpDir = await makeTempDir('wa-deploy-test-');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath);
    const mockExtractor = {
        isOpen: () => false,
        launch: async () => {},
        close: async () => {},
        waitForLogin: async () => true,
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
    });
    await controller.init();

    // 1. Live QR propagation & clearing on stop
    controller.state = 'Starting';
    controller.setQrCode('data:image/png;base64,iVBORw0KGgo=');
    assert.equal(controller.state, 'Waiting for QR');
    assert.equal(controller.getPublicStatus().runtime.qrDataUrl, 'data:image/png;base64,iVBORw0KGgo=');
    assert.ok(controller.getPublicStatus().runtime.qrUpdatedAt);
    await controller.stop({ closeBrowser: false });
    assert.equal(controller.getPublicStatus().runtime.qrDataUrl, null);

    // 2. Auth enabled via password option
    const srv = await startTestServer(createApp(controller, { auth: { password: 'super-secret-password' } }));
    const prevDockerEnv = process.env.IN_DOCKER;
    try {
        // /api/health & /api/auth/status work without auth
        const health = await httpGetJson(srv.port, '/api/health');
        assert.equal(health.status, 200);
        assert.equal(health.json.ok, true);

        // Missing hashed /assets/*.js must return 404 (never 200 HTML index.html)
        const missingAsset = await new Promise((resolve, reject) => {
            http.get({ hostname: '127.0.0.1', port: srv.port, path: '/assets/InspectorPage-STALE999.js' }, (res) => {
                let text = '';
                res.on('data', (c) => (text += c));
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
            }).on('error', reject);
        });
        assert.equal(missingAsset.status, 404);

        // Root index.html (when built) sends Cache-Control: no-store so reloads always get fresh chunk manifest
        const rootHtml = await new Promise((resolve, reject) => {
            http.get({ hostname: '127.0.0.1', port: srv.port, path: '/' }, (res) => {
                res.resume();
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
            }).on('error', reject);
        });
        if (rootHtml.status === 200) {
            assert.match(String(rootHtml.headers['cache-control'] || ''), /no-store/i);
        }

        const authBefore = await httpGetJson(srv.port, '/api/auth/status');
        assert.equal(authBefore.status, 200);
        assert.equal(authBefore.json.authRequired, true);
        assert.equal(authBefore.json.authenticated, false);

        // /api/status rejected with 401 before login
        const blocked = await rawHttpRequest(srv.port, 'GET', '/api/status');
        assert.equal(blocked.status, 401);

        // Wrong password rejected
        const badLogin = await httpPostJson(srv.port, '/api/auth/login', { password: 'wrong' });
        assert.equal(badLogin.status, 401);

        // Correct password returns HttpOnly cookie that unlocks /api/status
        const goodLogin = await rawHttpRequest(srv.port, 'POST', '/api/auth/login', {
            body: { password: 'super-secret-password' },
        });
        assert.equal(goodLogin.status, 200);
        assert.equal(goodLogin.json.authenticated, true);
        const setCookie = goodLogin.headers['set-cookie'];
        assert.ok(Array.isArray(setCookie) && setCookie.some((c) => c.includes('wa_session=')));
        const cookieHeader = setCookie[0].split(';')[0];

        const authedStatus = await rawHttpRequest(srv.port, 'GET', '/api/status', {
            headers: { Cookie: cookieHeader },
        });
        assert.equal(authedStatus.status, 200);
        assert.equal(authedStatus.json.runtime.state, 'Idle');

        // Bearer token also works
        const bearerStatus = await rawHttpRequest(srv.port, 'GET', '/api/status', {
            headers: { Authorization: 'Bearer super-secret-password' },
        });
        assert.equal(bearerStatus.status, 200);

        // Docker mode safely falls back to in-app MUI folder browser & host-path notice
        process.env.IN_DOCKER = 'true';
        const browseDocker = await rawHttpRequest(srv.port, 'POST', '/api/browse-folder', {
            headers: { Cookie: cookieHeader },
            body: {},
        });
        assert.equal(browseDocker.status, 200);
        assert.equal(browseDocker.json.fallbackRecommended, true);
        assert.equal(browseDocker.json.inDocker, true);

        const openDocker = await rawHttpRequest(srv.port, 'POST', '/api/open-folder', {
            headers: { Cookie: cookieHeader },
            body: {},
        });
        assert.equal(openDocker.status, 200);
        assert.equal(openDocker.json.inDocker, true);
        assert.match(openDocker.json.message, /Running in Docker/i);

        // Logout clears session cookie
        const logoutRes = await rawHttpRequest(srv.port, 'POST', '/api/auth/logout', {
            headers: { Cookie: cookieHeader },
        });
        assert.equal(logoutRes.status, 200);
        assert.ok(logoutRes.headers['set-cookie'][0].includes('Max-Age=0'));
    } finally {
        if (prevDockerEnv === undefined) {
            delete process.env.IN_DOCKER;
        } else {
            process.env.IN_DOCKER = prevDockerEnv;
        }
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('Start-App.bat & /api/system/open-app: no cmd trailing-space env bug and loopback opens Playwright Tab 1', async () => {
    const fs = require('fs');
    const batContent = fs.readFileSync(path.resolve(__dirname, '..', 'Start-App.bat'), 'utf8');
    assert.equal(
        /set\s+WA_OPEN_APP_IN_PLAYWRIGHT=1\s+&&/i.test(batContent),
        false,
        'Start-App.bat must not have unquoted trailing space before &&'
    );
    assert.match(batContent, /set\s+"WA_OPEN_APP_IN_PLAYWRIGHT=1"/i);
    assert.match(batContent, /\/api\/system\/open-app/i);

    const tmpDir = await makeTempDir('wa-open-app-test-');
    const storage = new StateStorage(path.join(tmpDir, 'wa_foto.db'), { sopSeedFilePath: null });
    let openedWithUrl = null;
    const mockExtractor = {
        async openAppTab(url) {
            openedWithUrl = url;
            return { opened: true, url };
        },
        async close() {},
    };
    const controller = new WatcherController({ storage, extractorFactory: () => mockExtractor });
    await controller.init();
    controller.setAppBrowserConfig({ appUrl: 'http://127.0.0.1:3000' });

    const srv = await startTestServer(createApp(controller));
    try {
        const res = await httpPostJson(srv.port, '/api/system/open-app', {});
        assert.equal(res.status, 200);
        assert.equal(res.json.ok, true);
        assert.equal(res.json.opened, true);
        assert.equal(openedWithUrl, 'http://127.0.0.1:3000');
    } finally {
        await srv.close();
        controller.closeAllSseClients();
        await storage.flush();
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true });
    }
});
