const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs/promises');
const path = require('path');

const {
    loadDevConfig,
    getDevConfig,
    updateDevConfig,
    resetDevConfig,
    setDevPassphrase,
    verifyDevPassphrase,
} = require('../src/config/devConfig');
const { StateStorage } = require('../src/storage/StateStorage');
const { WatcherController, createApp } = require('../server');
const { makeTempDir, startTestServer, httpGetJson, httpPostJson, httpRequestJson } = require('./helpers');

test('devConfig: defaults, validation, SQLite persistence, reset & optional passphrase lock', async () => {
    const tmpDir = await makeTempDir('wa-dev-config-test-');
    const storage = new StateStorage(path.join(tmpDir, 'wa_foto.db'), { sopSeedFilePath: null });
    const controller = new WatcherController({ storage });
    await controller.init();
    const app = createApp(controller);
    const { port, close } = await startTestServer(app);

    try {
        // 1. Open on localhost by default
        const status1 = await httpGetJson(port, '/api/dev/status');
        assert.equal(status1.status, 200);
        assert.equal(status1.json.hasPassphrase, false);
        assert.equal(status1.json.unlocked, true);

        // 2. Update & persist overrides
        const updated = await httpRequestJson(port, 'PUT', '/api/dev/config', {
            patch: { collageMaxTiles: 36, kdmpDefaultPageSize: 50 },
        });
        assert.equal(updated.status, 200);
        assert.equal(updated.json.effective.collageMaxTiles, 36);
        assert.equal(updated.json.overrides.kdmpDefaultPageSize, 50);

        // Reload from SQLite confirms persistence
        const reloaded = loadDevConfig(storage.db);
        assert.equal(reloaded.collageMaxTiles, 36);
        assert.equal(reloaded.kdmpDefaultPageSize, 50);

        // Validation rejects out-of-range value
        const bad = await httpRequestJson(port, 'PUT', '/api/dev/config', {
            patch: { collageMaxTiles: 9999 },
        });
        assert.equal(bad.status, 400);

        // 3. Optional passphrase lock & unlock
        const setRes = await httpRequestJson(port, 'PUT', '/api/dev/passphrase', {
            passphrase: 'secret123',
        });
        assert.equal(setRes.status, 200);
        assert.equal(setRes.json.hasPassphrase, true);
        assert.ok(setRes.json.token);

        assert.equal(verifyDevPassphrase(storage.db, 'wrong'), false);
        assert.equal(verifyDevPassphrase(storage.db, 'secret123'), true);

        const lockedGet = await httpGetJson(port, '/api/dev/config');
        assert.equal(lockedGet.status, 401);

        const unlockRes = await httpPostJson(port, '/api/dev/unlock', { passphrase: 'secret123' });
        assert.equal(unlockRes.status, 200);
        assert.ok(unlockRes.json.token);

        // Reset defaults & clear passphrase cleanly
        setDevPassphrase(storage.db, '');
        const resetRes = resetDevConfig(storage.db);
        assert.deepEqual(resetRes.overrides, {});
        assert.equal(getDevConfig().collageMaxTiles, 60);
    } finally {
        resetDevConfig(storage.db);
        await close();
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});
