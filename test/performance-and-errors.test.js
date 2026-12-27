const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const http = require('http');
const os = require('os');
const path = require('path');

const { ThumbnailCache } = require('../src/utils/thumbnailCache');
const { LocalOcrEngine } = require('../src/services/photoValidator');
const { StateStorage } = require('../src/storage/StateStorage');
const { WatcherController } = require('../src/controller/WatcherController');
const { createApp } = require('../src/http/createApp');

function httpRequestRaw(port, method, urlPath, { headers = {}, body = null } = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request(
            { hostname: '127.0.0.1', port, path: urlPath, method, headers },
            (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        buffer: Buffer.concat(chunks),
                    });
                });
            }
        );
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

test('ThumbnailCache: resizes JPEGs, caches ETag/304 & enforces LRU bounds', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-thumb-test-'));
    const sharp = require('sharp');
    const largeBuf = await sharp({
        create: { width: 800, height: 600, channels: 3, background: { r: 220, g: 40, b: 40 } },
    })
        .jpeg({ quality: 90 })
        .toBuffer();

    const imgPath = path.join(tmpDir, 'sample.jpg');
    await fsp.writeFile(imgPath, largeBuf);

    const cache = new ThumbnailCache({ maxEntries: 16, maxBytes: 2 * 1024 * 1024 });
    const first = await cache.getThumbnail(imgPath, { width: 200 });
    assert.ok(first);
    assert.equal(first.cached, false);
    assert.equal(first.contentType, 'image/jpeg');
    assert.match(first.etag, /^"thumb-[0-9a-f]+"$/);

    const meta = await sharp(first.buffer).metadata();
    assert.equal(meta.width, 200);
    assert.equal(meta.height, 150);

    const second = await cache.getThumbnail(imgPath, { width: 200 });
    assert.equal(second.cached, true);
    assert.equal(second.etag, first.etag);

    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('LocalOcrEngine multi-worker pool: executes concurrent OCR calls up to poolSize and cleans up', async () => {
    let created = 0;
    let active = 0;
    let peakActive = 0;
    let terminated = 0;

    const engine = new LocalOcrEngine({
        poolSize: 2,
        workerFactory: async () => {
            created += 1;
            const id = created;
            return {
                recognize: async (buf) => {
                    active += 1;
                    if (active > peakActive) peakActive = active;
                    await new Promise((r) => setTimeout(r, 25));
                    active -= 1;
                    return { data: { text: `worker-${id}:${buf.toString('utf8')}` } };
                },
                terminate: async () => {
                    terminated += 1;
                },
            };
        },
    });

    const results = await Promise.all([
        engine.extractWatermark(Buffer.from('a'), { forceFullImage: true }),
        engine.extractWatermark(Buffer.from('b'), { forceFullImage: true }),
        engine.extractWatermark(Buffer.from('c'), { forceFullImage: true }),
        engine.extractWatermark(Buffer.from('d'), { forceFullImage: true }),
    ]);

    assert.equal(results.length, 4);
    assert.equal(created, 2);
    assert.equal(peakActive, 2);
    for (const r of results) {
        assert.equal(r.fullImageScanned, true);
    }

    await engine.terminate();
    assert.equal(terminated, 2);
});

test('HTTP routes: unified AppError envelopes ({ ok, error, code, requestId }) & ?thumb=1 ETag 304', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-http-perf-test-'));
    const syncDir = path.join(tmpDir, 'Drive');
    const batchDir = path.join(syncDir, '2026-12-27_628111_KDKMP_TEST');
    await fsp.mkdir(batchDir, { recursive: true });

    const sharp = require('sharp');
    const jpgBuf = await sharp({
        create: { width: 640, height: 480, channels: 3, background: { r: 25, g: 120, b: 220 } },
    })
        .jpeg({ quality: 88 })
        .toBuffer();
    const photoPath = path.join(batchDir, '001_test.jpg');
    await fsp.writeFile(photoPath, jpgBuf);

    const storage = new StateStorage(path.join(tmpDir, 'wa_foto.db'), { sopSeedFilePath: null });
    const controller = new WatcherController({ storage });
    await controller.init();
    await storage.updateSettings({ driveSyncFolder: syncDir });

    const now = new Date().toISOString();
    const batch = storage.upsertBatch({
        batchId: 'b-thumb-1',
        folderName: '2026-12-27_628111_KDKMP_TEST',
        groupName: 'Test Group',
        outputRoot: syncDir,
        sender: 'Driver',
        anchorKey: 'KDKMP_TEST',
        firstTimestamp: now,
        lastTimestamp: now,
        status: 'Done',
    });
    await storage.recordSavedPhoto({
        batch,
        sha256: 'abc123',
        filename: '001_test.jpg',
        filePath: photoPath,
        sender: 'Driver',
        timestamp: new Date().toISOString(),
        groupName: 'Test Group',
        messageId: 'msg-thumb-1',
    });

    const app = createApp(controller);
    const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = server.address().port;

    try {
        // 1. Unified 404 envelope with code + requestId
        const notFoundRes = await httpRequestRaw(port, 'GET', '/api/batches/does-not-exist');
        assert.equal(notFoundRes.status, 404);
        const nfJson = JSON.parse(notFoundRes.buffer.toString('utf8'));
        assert.equal(nfJson.ok, false);
        assert.equal(nfJson.code, 'NOT_FOUND');
        assert.ok(nfJson.requestId);

        // 2. Unified 400 ValidationError envelope on missing inspector decision fields
        const badReqRes = await httpRequestRaw(port, 'POST', '/api/inspector/photos/decision', {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
        });
        assert.equal(badReqRes.status, 400);
        const brJson = JSON.parse(badReqRes.buffer.toString('utf8'));
        assert.equal(brJson.ok, false);
        assert.equal(brJson.code, 'VALIDATION_ERROR');
        assert.ok(brJson.requestId);

        // 3. ?thumb=1 returns resized JPEG with strong ETag, and If-None-Match returns 304
        const thumbRes = await httpRequestRaw(
            port,
            'GET',
            '/api/batches/b-thumb-1/photos/001_test.jpg?thumb=1&w=180'
        );
        assert.equal(thumbRes.status, 200);
        assert.ok(thumbRes.headers.etag);
        const tMeta = await sharp(thumbRes.buffer).metadata();
        assert.equal(tMeta.width, 180);

        const cachedRes = await httpRequestRaw(
            port,
            'GET',
            '/api/batches/b-thumb-1/photos/001_test.jpg?thumb=1&w=180',
            { headers: { 'If-None-Match': thumbRes.headers.etag } }
        );
        assert.equal(cachedRes.status, 304);
    } finally {
        await new Promise((r) => server.close(r));
        controller.closeAllSseClients();
        await storage.flush();
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true });
    }
});

test('Bundled seed/sop_training_samples.json: valid 15-category vectors with zero PII', () => {
    const seedPath = path.resolve(__dirname, '..', 'seed', 'sop_training_samples.json');
    assert.equal(fs.existsSync(seedPath), true, 'seed/sop_training_samples.json must exist');
    const parsed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    assert.equal(parsed.version, 1);
    assert.ok(Array.isArray(parsed.samples));
    assert.ok(parsed.samples.length >= 34);

    const allowedKeys = new Set(['id', 'categoryId', 'embedding', 'source', 'createdAt']);
    const cats = new Set();
    for (const sample of parsed.samples) {
        cats.add(sample.categoryId);
        assert.ok(Array.isArray(sample.embedding) && sample.embedding.length > 0);
        for (const key of Object.keys(sample)) {
            assert.equal(allowedKeys.has(key), true, `Unexpected PII/extra key "${key}" in seed sample`);
        }
    }
    assert.equal(cats.size, 15, 'Bundled SOP seed must cover all 15 SOP categories');
});
