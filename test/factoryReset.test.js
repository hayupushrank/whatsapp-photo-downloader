const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const http = require('http');

const { StateStorage } = require('../src/storage/StateStorage');
const { DEFAULT_SOP_INSTRUCTION } = require('../src/services/sopCriteria');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const { SopPhotoClassifier } = require('../src/services/sopVisionClassifier');
const { isSafeToWipeDirectory } = require('../src/controller/factoryResetRunner');
const { WatcherController, createApp } = require('../server');
const {
    makeTempDir,
    startTestServer,
    httpGetJson,
    httpPostJson,
} = require('./helpers');

function httpPostRaw(port, urlPath, payload = {}) {
    return new Promise((resolve, reject) => {
        const raw = JSON.stringify(payload);
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                path: urlPath,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(raw),
                },
            },
            (res) => {
                let body = '';
                res.on('data', (c) => (body += c));
                res.on('end', () =>
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        json: JSON.parse(body || '{}'),
                    })
                );
            }
        );
        req.on('error', reject);
        req.write(raw);
        req.end();
    });
}

test('factoryResetRunner: safety guardrail blocks roots, home dir, app root, data/models/tessdata', () => {
    const home = os.homedir();
    const root = path.parse(process.cwd()).root;
    const dataDir = path.join(os.tmpdir(), 'wa-guard-data');
    const modelsDir = path.join(dataDir, 'models');
    const tessdataDir = path.join(dataDir, 'tessdata');
    const opts = { homeDir: home, appRoot: process.cwd(), dataDir, modelsDir, tessdataDir };

    assert.equal(isSafeToWipeDirectory(root, opts).safe, false);
    assert.equal(isSafeToWipeDirectory(home, opts).safe, false);
    assert.equal(isSafeToWipeDirectory(path.join(home, 'Desktop'), opts).safe, false);
    assert.equal(isSafeToWipeDirectory(process.cwd(), opts).safe, false);
    assert.equal(isSafeToWipeDirectory(dataDir, opts).safe, false);
    assert.equal(isSafeToWipeDirectory(modelsDir, opts).safe, false);
    assert.equal(isSafeToWipeDirectory(path.join(modelsDir, 'onnx'), opts).safe, false);
    assert.equal(isSafeToWipeDirectory(tessdataDir, opts).safe, false);
    assert.equal(isSafeToWipeDirectory(path.dirname(dataDir), opts).safe, false); // ancestor containing dataDir

    // Valid isolated output directory should be safe
    const safeOut = path.join(os.tmpdir(), 'wa-guard-safe-output', 'batches');
    assert.equal(isSafeToWipeDirectory(safeOut, opts).safe, true);
});

test('Factory Reset API: wipes photos, custom folders, SQLite, WA profile/cookies & logs while strictly preserving trained model knowledge base', async () => {
    const tmpDir = await makeTempDir('wa-factory-reset-test-');
    const dataDir = path.join(tmpDir, 'data');
    const modelsDir = path.join(dataDir, 'models');
    const tessdataDir = path.join(dataDir, 'tessdata');
    const profileDir = path.join(tmpDir, 'wa_profile');
    const syncDir = path.join(tmpDir, 'DriveOutput');
    const customGroupDir = path.join(tmpDir, 'CustomGroupOutput');
    const dbPath = path.join(dataDir, 'wa_foto.db');

    // Temporarily point WA_DATA_ROOT to tmpDir so default paths (modelsDir, tessdataDir, outputDir) stay isolated
    const prevEnvRoot = process.env.WA_DATA_ROOT;
    process.env.WA_DATA_ROOT = tmpDir;

    await fsp.mkdir(modelsDir, { recursive: true });
    await fsp.mkdir(tessdataDir, { recursive: true });
    await fsp.mkdir(profileDir, { recursive: true });
    await fsp.mkdir(path.join(syncDir, 'Batch1'), { recursive: true });
    await fsp.mkdir(path.join(syncDir, 'validated', 'KDKMP_Ciwaringin_Gintungkidul'), { recursive: true });
    await fsp.mkdir(path.join(syncDir, 'rejected', 'Batch1'), { recursive: true });
    await fsp.mkdir(customGroupDir, { recursive: true });

    // Seed model cache files (MUST BE PRESERVED!)
    const modelFile = path.join(modelsDir, 'clip_weights.onnx');
    const tessFile = path.join(tessdataDir, 'eng.traineddata');
    await fsp.writeFile(modelFile, Buffer.from('ONNX-MODEL-BYTES'));
    await fsp.writeFile(tessFile, Buffer.from('TESS-MODEL-BYTES'));

    // Seed WA profile cookie/session files (MUST BE WIPED!)
    const cookieFile = path.join(profileDir, 'Cookies');
    await fsp.writeFile(cookieFile, Buffer.from('WA-COOKIES-DATA'));

    // Seed photos & even an untracked stray file inside syncDir & customGroupDir (MUST BE WIPED!)
    await fsp.writeFile(path.join(syncDir, 'Batch1', '001.jpg'), Buffer.from('PHOTO1'));
    await fsp.writeFile(path.join(syncDir, 'untracked_note.txt'), Buffer.from('STRAY'));
    await fsp.writeFile(path.join(syncDir, 'validated', 'KDKMP_Ciwaringin_Gintungkidul', '001.jpg'), Buffer.from('VAL1'));
    await fsp.writeFile(path.join(syncDir, 'rejected', 'Batch1', '002.jpg'), Buffer.from('REJ1'));
    await fsp.writeFile(path.join(customGroupDir, 'extra.jpg'), Buffer.from('CUSTOM1'));

    const storage = new StateStorage(dbPath, { sopSeedFilePath: null });
    let profileResetCalled = false;
    const mockExtractor = {
        profileDir,
        isOpen() {
            return false;
        },
        async close() {},
        async resetProfile() {
            profileResetCalled = true;
            const entries = await fsp.readdir(profileDir).catch(() => []);
            for (const name of entries) {
                await fsp.rm(path.join(profileDir, name), { recursive: true, force: true });
            }
            return { ok: true, removed: entries };
        },
    };

    const sopClassifier = new SopPhotoClassifier({ storage });
    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
        sopClassifier,
    });

    await controller.init();
    await storage.updateSettings({
        driveSyncFolder: syncDir,
        groups: [
            { id: 'g1', name: 'Delivery Test', enabled: true, outputFolder: customGroupDir },
        ],
        validation: {
            geminiApiKey: 'secret-test-key',
            googleMapsApiKey: 'maps-test-key',
        },
        sopFilter: {
            customInstruction: 'Custom temporary test instruction',
        },
    });

    // Seed batches, photos, hashes, retries, geocode cache, logs
    storage.state.batches = [
        {
            batchId: 'b-reset-1',
            folderName: 'Batch1',
            groupName: 'Delivery Test',
            outputRoot: syncDir,
            sender: '+628131003719',
            anchorKey: 'KDKMP_TEST',
            photoCount: 1,
            firstTimestamp: '2026-12-22T08:00:00.000Z',
            lastTimestamp: '2026-12-22T08:00:00.000Z',
            status: 'Done',
            photos: [
                {
                    batch: 'Batch1',
                    filename: '001.jpg',
                    filePath: path.join(syncDir, 'Batch1', '001.jpg'),
                    sender: '+628131003719',
                    timestamp: '2026-12-22T08:00:00.000Z',
                    caption: 'KDKMP_TEST',
                    sha256: 'hash-reset-1',
                    validationStatus: 'validated',
                },
            ],
        },
    ];
    storage.state.hashes['hash-reset-1'] = { batchId: 'b-reset-1', folderName: 'Batch1', filename: '001.jpg' };
    storage._syncAllToDb();
    await storage.enqueueRetry({
        messageId: 'retry-msg-1',
        groupName: 'Delivery Test',
        sender: '+628131003719',
        error: 'Temporary timeout',
    });
    storage.saveCachedGeocode({
        coordKey: '-6.6606,108.3769',
        lat: -6.6606,
        lng: 108.3769,
        district: 'Ciwaringin',
        village: 'Gintungkidul',
        regency: 'Cirebon',
        province: 'Jawa Barat',
        provider: 'mock',
    });
    controller.emitLog('info', 'Pre-reset test log entry');
    await storage.flush();

    // Seed trained SOP model knowledge base (MUST SURVIVE FACTORY RESET!)
    await storage.addSopTrainingSample({
        categoryId: '02_kendaraan_tiba',
        embedding: [0.95, 0.05, 0.01, 0.01],
        source: 'manual',
        sampleRef: 'truck_sample_1.jpg',
    });
    await storage.addSopTrainingSample({
        categoryId: '10_unit_terpasang',
        embedding: [0.02, 0.96, 0.01, 0.01],
        source: 'folder_import',
        sampleRef: 'units_sample_1.jpg',
    });
    sopClassifier.syncTrainedSamplesFromStorage();

    const app = createApp(controller);
    const { port, close } = await startTestServer(app);

    try {
        // 1. Preview endpoint reports exact counts + folders + preserved samples
        const prevRes = await httpGetJson(port, '/api/system/factory-reset/preview');
        assert.equal(prevRes.status, 200);
        assert.equal(prevRes.json.willDelete.batchesCount, 1);
        assert.equal(prevRes.json.willDelete.photosCount, 1);
        assert.equal(prevRes.json.willDelete.retryCount, 1);
        assert.equal(prevRes.json.willDelete.geocodeCacheCount, 1);
        assert.equal(prevRes.json.willDelete.profileExists, true);
        assert.equal(prevRes.json.willPreserve.trainedSamplesCount, 2);
        assert.equal(prevRes.json.willPreserve.trainedCategoriesCount, 2);
        assert.ok(prevRes.json.willDelete.folders.some((f) => path.resolve(f.path) === path.resolve(syncDir) && f.safe));
        assert.ok(
            prevRes.json.willDelete.folders.some((f) => path.resolve(f.path) === path.resolve(customGroupDir) && f.safe)
        );

        // 2. Reject missing or wrong confirmation token
        const badRes = await httpPostJson(port, '/api/system/factory-reset', { confirmText: 'nope' });
        assert.equal(badRes.status, 400);
        assert.equal(storage.getBatches().length, 1); // Untouched

        // 3. Execute Factory Reset with confirmText: 'RESET'
        const resetRes = await httpPostRaw(port, '/api/system/factory-reset', { confirmText: 'RESET' });
        assert.equal(resetRes.status, 200);
        assert.equal(resetRes.json.ok, true);
        assert.equal(resetRes.json.wiped.profileCleared, true);
        assert.equal(resetRes.json.wiped.sqliteReset, true);
        assert.equal(resetRes.json.preserved.trainedSamplesCount, 2);
        assert.equal(resetRes.json.preserved.trainedCategoriesCount, 2);

        // Verify Set-Cookie clears wa_session
        const setCookie = String(resetRes.headers['set-cookie'] || '');
        assert.ok(setCookie.includes('wa_session=') && setCookie.includes('Max-Age=0'));

        // Verify disk folders were completely emptied
        assert.deepEqual(await fsp.readdir(syncDir), []);
        assert.deepEqual(await fsp.readdir(customGroupDir), []);

        // Verify WA profile/cookies were cleared
        assert.equal(profileResetCalled, true);
        assert.equal(fs.existsSync(cookieFile), false);

        // Verify SQLite state & settings reset to factory defaults
        assert.equal(storage.getBatches().length, 0);
        assert.equal(storage.getRetryQueue().length, 0);
        assert.equal(storage.getAllHashesCount(), 0);
        assert.equal(storage.getCachedGeocode('-6.6606,108.3769'), null);
        const freshSettings = storage.getSettings();
        assert.equal(freshSettings.groups.length, 0);
        assert.equal(freshSettings.validation.geminiApiKey, '');
        assert.equal(freshSettings.validation.googleMapsApiKey, '');
        assert.equal(freshSettings.sopFilter.customInstruction, DEFAULT_SOP_INSTRUCTION);

        // Verify trained model knowledge base is 100% preserved in SQLite, memory, and disk!
        const survivingSamples = storage.getSopTrainingSamples();
        assert.equal(survivingSamples.length, 2);
        assert.equal(sopClassifier.getModelStatus().totalTrainedSamples, 2);
        assert.equal(fs.existsSync(modelFile), true);
        assert.equal(fs.existsSync(tessFile), true);
    } finally {
        await close();
        storage.close();
        if (prevEnvRoot === undefined) {
            delete process.env.WA_DATA_ROOT;
        } else {
            process.env.WA_DATA_ROOT = prevEnvRoot;
        }
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});
