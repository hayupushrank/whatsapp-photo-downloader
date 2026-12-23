const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { resolveGroupOutputFolder } = require('../src/services/batcher');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const { WatcherController, createApp } = require('../server');
const { makeTempDir, startTestServer, httpPostJson, httpDeleteJson } = require('./helpers');

test('storage: validates settings, recovers from .bak on corrupt state.json, and sanitizes poisoned 0-photo albums', async () => {
    const tmpDir = await makeTempDir('wa-storage-test-');
    const statePath = path.join(tmpDir, 'state.json');

    const storage = new StateStorage(statePath);
    await storage.init();

    await assert.rejects(
        () => storage.updateSettings({ captionRegex: '[unclosed' }),
        /Invalid Caption Regex/
    );

    await assert.rejects(
        () => storage.updateSettings({ scrollDelayMinMs: 5000, scrollDelayMaxMs: 2000 }),
        /Scroll Delay/
    );

    await storage.updateSettings({ groupName: 'Ops Group' });
    await storage.flush();
    storage.close();

    // Test genuine .bak recovery when primary state.json is corrupt BEFORE DB init
    const corruptDir = path.join(tmpDir, 'bak-recovery');
    await fsp.mkdir(corruptDir, { recursive: true });
    const corruptStatePath = path.join(corruptDir, 'state.json');
    await fsp.writeFile(corruptStatePath, '{corrupted json', 'utf8');
    await fsp.writeFile(
        `${corruptStatePath}.bak`,
        JSON.stringify({ version: 2, settings: { groupName: 'Recovered From Backup' } }),
        'utf8'
    );

    const recovered = new StateStorage(corruptStatePath);
    await recovered.init();
    assert.equal(recovered.getSettings().groupName, 'Recovered From Backup');

    // Verify poisoned album records (completed: true with totalPhotos: 0) are auto-invalidated on load
    const poisonedPath = path.join(tmpDir, 'poisoned-albums.json');
    await fsp.writeFile(
        poisonedPath,
        JSON.stringify({
            version: 2,
            settings: { groupName: 'Delivery KSM cirebon' },
            albums: {
                'broken-album': { totalPhotos: 0, downloadedCount: 0, completed: true },
                'good-album': { totalPhotos: 40, downloadedCount: 40, completed: true },
            },
        }),
        'utf8'
    );
    const sanitizedStorage = new StateStorage(poisonedPath);
    await sanitizedStorage.init();
    assert.equal(sanitizedStorage.isAlbumCompleted('broken-album'), false);
    assert.equal(sanitizedStorage.isAlbumCompleted('good-album'), true);

    await recovered.flush();
    recovered.close();
    await sanitizedStorage.flush();
    sanitizedStorage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('storage regression: upsertBatch uses ON CONFLICT DO UPDATE so child photos are NEVER cascade-deleted', async () => {
    const tmpDir = await makeTempDir('wa-cascade-safety-');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath);
    await storage.init();

    const ts = new Date(2026, 11, 22, 14, 0, 0).toISOString();
    const batch = {
        batchId: 'cascade-batch-1',
        folderName: '2026-12-22_628131003719_KDKMP_TEST',
        groupName: 'Delivery KSM cirebon',
        outputRoot: tmpDir,
        sender: '+62 813-1003-719',
        anchorKey: 'KDKMP_TEST',
        photoCount: 0,
        firstTimestamp: ts,
        lastTimestamp: ts,
        status: 'Saving',
        photos: [],
    };
    storage.upsertBatch(batch);

    await storage.recordSavedPhoto({
        batch,
        sha256: 'deadbeef0001',
        filename: '001_deadbeef.jpg',
        filePath: path.join(tmpDir, batch.folderName, '001_deadbeef.jpg'),
        sender: '+62 813-1003-719',
        senderName: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts,
        caption: 'KDKMP_TEST',
        groupName: 'Delivery KSM cirebon',
        messageId: 'cascade-msg-1',
        isDuplicate: false,
    });

    // Update the batch via upsertBatch (which previously ran INSERT OR REPLACE -> ON DELETE CASCADE!)
    batch.status = 'Done';
    batch.lastTimestamp = new Date(2026, 11, 22, 14, 10, 0).toISOString();
    storage.upsertBatch(batch);

    await storage.flush();
    storage.close();

    // Reopen SQLite from disk and verify the child photo row survived intact!
    const reopened = new StateStorage(dbPath);
    await reopened.init();
    const loadedBatch = reopened.getBatchById('cascade-batch-1');
    assert.ok(loadedBatch);
    assert.equal(loadedBatch.status, 'Done');
    assert.equal(loadedBatch.photos.length, 1);
    assert.equal(loadedBatch.photos[0].filename, '001_deadbeef.jpg');

    await reopened.flush();
    reopened.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('sqlite & txt.log: migrates state.json to wa_foto.db, stores photo file_path, and preserves txt.log on Clear History', async () => {
    const tmpDir = await makeTempDir('wa-sqlite-log-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const legacyJsonPath = path.join(tmpDir, 'state.json');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const logPath = path.join(tmpDir, 'txt.log');

    const legacyTs = new Date(2026, 11, 22, 12, 0, 0).toISOString();
    await fsp.writeFile(
        legacyJsonPath,
        JSON.stringify({
            version: 2,
            settings: {
                groupName: 'Delivery KSM cirebon',
                driveSyncFolder: syncDir,
                googleSheets: {
                    webAppUrl: 'https://script.google.com/macros/s/test-id/exec',
                    sheetName: 'KSM Sheet',
                    driveParentFolderId: 'folder-123',
                    linkMode: 'drive',
                },
            },
            batches: [
                {
                    batchId: 'legacy-b1',
                    folderName: '2026-12-22_628131003719_KDKMP_TEST',
                    groupName: 'Delivery KSM cirebon',
                    outputRoot: syncDir,
                    sender: '+62 813-1003-719',
                    anchorKey: 'KDKMP_TEST',
                    photoCount: 1,
                    firstTimestamp: legacyTs,
                    lastTimestamp: legacyTs,
                    status: 'Done',
                    photos: [
                        {
                            batch: '2026-12-22_628131003719_KDKMP_TEST',
                            sender: '+62 813-1003-719',
                            timestamp: legacyTs,
                            caption: 'KDKMP_TEST',
                            sha256: 'abc123',
                            filename: '001_abc12345.jpg',
                            isDuplicate: false,
                        },
                    ],
                },
            ],
            hashes: {},
            processedMessageIds: { 'legacy-msg-1': { batchId: 'legacy-b1', filename: '001_abc12345.jpg' } },
            albums: {},
            retryQueue: [],
            logs: [],
            stats: { totalSaved: 1, duplicatesTagged: 0, duplicatesSkipped: 0, filteredSkipped: 0, failedCount: 0 },
        }),
        'utf8'
    );

    const storage1 = new StateStorage(dbPath, { legacyJsonPath, logFilePath: logPath });
    await storage1.init();
    assert.equal(fs.existsSync(dbPath), true);
    assert.equal(fs.existsSync(`${legacyJsonPath}.migrated.bak`), true);
    assert.equal(storage1.getSettings().googleSheets.sheetName, 'KSM Sheet');
    assert.equal(storage1.getSettings().googleSheets.linkMode, 'drive');

    const batch1 = storage1.getBatchById('legacy-b1');
    assert.ok(batch1);
    assert.equal(
        batch1.photos[0].filePath,
        path.resolve(syncDir, '2026-12-22_628131003719_KDKMP_TEST', '001_abc12345.jpg')
    );

    await storage1.flush();
    storage1.close();
    await fsp.rm(legacyJsonPath, { force: true });

    const storage2 = new StateStorage(dbPath, { legacyJsonPath, logFilePath: logPath });
    await storage2.init();
    assert.equal(storage2.getSettings().googleSheets.driveParentFolderId, 'folder-123');
    assert.equal(storage2.getBatchById('legacy-b1').photos.length, 1);

    const controller = new WatcherController({ storage: storage2 });
    controller.emitLog('info', 'First persistent info log');
    controller.emitLog('warn', 'Second persistent warn log');
    await storage2.flush();

    assert.ok(storage2.getSnapshot().logs.length >= 2);
    const logBeforeClear = await fsp.readFile(logPath, 'utf8');
    assert.ok(logBeforeClear.includes('First persistent info log'));
    assert.ok(logBeforeClear.includes('Second persistent warn log'));

    const srv = await startTestServer(createApp(controller));
    try {
        const clearRes = await httpDeleteJson(srv.port, '/api/logs');
        assert.equal(clearRes.status, 200);
        assert.equal(clearRes.json.ok, true);
        assert.equal(storage2.getSnapshot().logs.length, 0);

        const logAfterClear = await fsp.readFile(logPath, 'utf8');
        assert.ok(logAfterClear.includes('First persistent info log'));
        assert.ok(logAfterClear.includes('Second persistent warn log'));
    } finally {
        await srv.close();
    }

    await storage2.flush();
    storage2.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('disk sync & delete: reconciles deleted folders/photos, guards unmounted roots, and supports DELETE batch API', async () => {
    const tmpDir = await makeTempDir('wa-disk-sync-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const statePath = path.join(tmpDir, 'state.json');

    const storage = new StateStorage(statePath);
    const bytesByMsg = {
        'sync-a1': Buffer.from('photo-alpha-one-bytes'),
        'sync-b1': Buffer.from('photo-beta-one-bytes'),
        'sync-b2': Buffer.from('photo-beta-two-bytes'),
        'sync-c1': Buffer.from('photo-gamma-one-bytes'),
        'sync-d1': Buffer.from('photo-delta-one-bytes'),
    };

    const mockExtractor = {
        isOpen: () => true,
        extractPhotoByMessageId: async (id) => ({
            buffer: bytesByMsg[id],
            mimeType: 'image/jpeg',
            originalFilename: null,
            isThumbnailFallback: false,
        }),
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
    });

    await controller.init();
    await storage.updateSettings({
        groupName: 'Delivery KSM cirebon',
        driveSyncFolder: syncDir,
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const settings = storage.getSettings();
    const groupDir = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const uploader = new LocalDriveSyncUploader(groupDir);
    const ts = new Date(2026, 11, 22, 19, 0, 0).toISOString();
    const groupCtx = { groupName: settings.groups[0].name, outputRoot: groupDir };

    const rA1 = await controller._processSinglePhotoMessage(
        { messageId: 'sync-a1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_Alpha' },
        uploader, settings, () => false, groupCtx
    );
    const rB1 = await controller._processSinglePhotoMessage(
        { messageId: 'sync-b1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_Beta' },
        uploader, settings, () => false, groupCtx
    );
    const rB2 = await controller._processSinglePhotoMessage(
        { messageId: 'sync-b2', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_Beta' },
        uploader, settings, () => false, groupCtx
    );
    const rC1 = await controller._processSinglePhotoMessage(
        { messageId: 'sync-c1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_Gamma' },
        uploader, settings, () => false, groupCtx
    );
    const rD1 = await controller._processSinglePhotoMessage(
        { messageId: 'sync-d1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_Delta' },
        uploader, settings, () => false, groupCtx
    );

    assert.equal(storage.getSnapshot().batches.length, 4);
    assert.equal(storage.getSnapshot().stats.totalSaved, 5);

    const folderA = storage.getBatchById(rA1.batchId).folderName;
    const folderB = storage.getBatchById(rB1.batchId).folderName;
    const folderC = storage.getBatchById(rC1.batchId).folderName;
    const folderD = storage.getBatchById(rD1.batchId).folderName;

    await fsp.rm(path.join(groupDir, folderA), { recursive: true, force: true });
    await fsp.rm(path.join(groupDir, folderB, rB1.filename), { force: true });

    const savingGuardRes = await controller.reconcileWithDisk({ silent: true });
    assert.equal(savingGuardRes.changed, false);
    assert.equal(storage.getSnapshot().batches.length, 4);

    for (const b of storage.getBatches()) {
        await storage.setBatchStatus(b.batchId, 'Done');
    }

    const srv = await startTestServer(createApp(controller));
    try {
        const syncRes = await httpPostJson(srv.port, '/api/batches/sync', {});
        assert.equal(syncRes.status, 200);
        assert.equal(syncRes.json.ok, true);
        assert.equal(syncRes.json.changed, true);
        assert.equal(syncRes.json.removedBatches, 1);
        assert.equal(syncRes.json.removedPhotos, 2);

        assert.equal(storage.getBatchById(rA1.batchId), null);
        assert.equal(storage.hasProcessedMessage('sync-a1'), false);

        const batchB = storage.getBatchById(rB1.batchId);
        assert.ok(batchB);
        assert.equal(batchB.photoCount, 1);
        assert.equal(batchB.photos.length, 1);
        assert.equal(batchB.photos[0].filename, rB2.filename);
        assert.equal(storage.hasProcessedMessage('sync-b1'), false);
        assert.equal(storage.hasProcessedMessage('sync-b2'), true);
        const manifestB = JSON.parse(
            await fsp.readFile(path.join(groupDir, folderB, 'manifest.json'), 'utf8')
        );
        assert.equal(manifestB.photoCount, 1);
        assert.equal(manifestB.photos.length, 1);
        assert.equal(storage.getSnapshot().stats.totalSaved, 3);

        const rARedownload = await controller._processSinglePhotoMessage(
            { messageId: 'sync-a1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_Alpha' },
            uploader, settings, () => false, groupCtx
        );
        assert.equal(rARedownload.ok, true);
        assert.equal(rARedownload.duplicate, false);
        assert.ok(rARedownload.filename.startsWith('001_'));
        await storage.setBatchStatus(rARedownload.batchId, 'Done');

        const delDiskRes = await httpDeleteJson(
            srv.port,
            `/api/batches/${encodeURIComponent(rC1.batchId)}?deleteFiles=true`
        );
        assert.equal(delDiskRes.status, 200);
        assert.equal(delDiskRes.json.ok, true);
        assert.equal(delDiskRes.json.deletedFromDisk, true);
        assert.equal(storage.getBatchById(rC1.batchId), null);
        assert.equal(storage.hasProcessedMessage('sync-c1'), false);
        assert.equal(fs.existsSync(path.join(groupDir, folderC)), false);

        const delListRes = await httpDeleteJson(
            srv.port,
            `/api/batches/${encodeURIComponent(rD1.batchId)}?deleteFiles=false`
        );
        assert.equal(delListRes.status, 200);
        assert.equal(delListRes.json.ok, true);
        assert.equal(delListRes.json.deletedFromDisk, false);
        assert.equal(storage.getBatchById(rD1.batchId), null);
        assert.equal(storage.hasProcessedMessage('sync-d1'), false);
        assert.equal(fs.existsSync(path.join(groupDir, folderD)), true);

        const batchCountBefore = storage.getSnapshot().batches.length;
        assert.equal(batchCountBefore, 2);
        await fsp.rm(groupDir, { recursive: true, force: true });
        const guardRes = await controller.reconcileWithDisk({ silent: true });
        assert.equal(guardRes.changed, false);
        assert.equal(storage.getSnapshot().batches.length, batchCountBefore);
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});
