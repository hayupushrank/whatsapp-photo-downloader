const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const { StateStorage } = require('../src/storage/StateStorage');
const { WatcherController } = require('../src/controller/WatcherController');
const {
    deleteSyncedPhotoLocalFiles,
    deleteSyncedCollageLocalFiles,
} = require('../src/services/driveSyncCleanup');
const { makeTempDir } = require('./helpers');

test('driveSyncCleanup: deletes only files with confirmed Drive URL and prunes empty folders', async () => {
    const tmpDir = await makeTempDir('wa-drive-cleanup-');
    const syncDir = path.join(tmpDir, 'Drive');
    const validatedRoot = path.join(syncDir, 'validated');
    const rawDir = path.join(syncDir, 'batch_ok');
    const valDir = path.join(validatedRoot, 'KDKMP_TEST_OK');
    await fsp.mkdir(rawDir, { recursive: true });
    await fsp.mkdir(valDir, { recursive: true });

    const okRaw = path.join(rawDir, '001_ok.jpg');
    const okVal = path.join(valDir, '001_ok.jpg');
    const failRaw = path.join(rawDir, '002_fail.jpg');
    await fsp.writeFile(okRaw, 'ok');
    await fsp.writeFile(okVal, 'ok-val');
    await fsp.writeFile(failRaw, 'fail');

    try {
        // Failed/unconfirmed file (no driveUrl) -> untouched
        const failRes = await deleteSyncedPhotoLocalFiles({
            row: { filePath: failRaw, driveUrl: '' },
            driveSyncFolder: syncDir,
            validatedRootDir: validatedRoot,
        });
        assert.equal(failRes.deletedCount, 0);
        assert.equal(fs.existsSync(failRaw), true);

        // Confirmed file -> deletes both raw + validated copies, leaves non-empty rawDir, prunes empty valDir
        const okRes = await deleteSyncedPhotoLocalFiles({
            row: {
                filePath: okRaw,
                validatedFilePath: okVal,
                driveUrl: 'https://drive.google.com/file/d/abc123/view',
            },
            driveSyncFolder: syncDir,
            validatedRootDir: validatedRoot,
        });
        assert.equal(okRes.deletedCount, 2);
        assert.equal(fs.existsSync(okRaw), false);
        assert.equal(fs.existsSync(okVal), false);
        assert.equal(fs.existsSync(valDir), false); // pruned empty validated folder
        assert.equal(fs.existsSync(rawDir), true); // still holds 002_fail.jpg
        assert.equal(fs.existsSync(failRaw), true);

        // Collage cleanup deletes both master & folder copies and prunes empty collages dir
        const collagesDir = path.join(syncDir, 'collages');
        const cValDir = path.join(validatedRoot, 'KDKMP_COLL');
        await fsp.mkdir(collagesDir, { recursive: true });
        await fsp.mkdir(cValDir, { recursive: true });
        const masterCollage = path.join(collagesDir, 'kdkmp_coll.jpg');
        const folderCollage = path.join(cValDir, '_combined_kdkmp_coll.jpg');
        await fsp.writeFile(masterCollage, 'm');
        await fsp.writeFile(folderCollage, 'f');

        const cRes = await deleteSyncedCollageLocalFiles({
            localPath: masterCollage,
            folderCollagePath: folderCollage,
            driveSyncFolder: syncDir,
            validatedRootDir: validatedRoot,
        });
        assert.equal(cRes.deletedCount, 2);
        assert.equal(fs.existsSync(collagesDir), false);
        assert.equal(fs.existsSync(cValDir), false);
    } finally {
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});

test('exportToSheets with autoDeleteAfterDriveSync deletes synced photos, keeps failed ones & protects SQLite across disk sync', async () => {
    const tmpDir = await makeTempDir('wa-sheets-autodel-');
    const syncDir = path.join(tmpDir, 'Drive');
    const validatedRoot = path.join(syncDir, 'validated');
    const batchDir = path.join(syncDir, 'b-autodel');
    const valDir = path.join(validatedRoot, 'KDKMP_AUTODEL');
    await fsp.mkdir(batchDir, { recursive: true });
    await fsp.mkdir(valDir, { recursive: true });

    const okRaw = path.join(batchDir, '001_synced.jpg');
    const okVal = path.join(valDir, '001_synced.jpg');
    const failRaw = path.join(batchDir, '002_pending.jpg');
    await fsp.writeFile(okRaw, 'img1');
    await fsp.writeFile(okVal, 'img1v');
    await fsp.writeFile(failRaw, 'img2');

    const storage = new StateStorage(path.join(tmpDir, 'wa_foto.db'));
    await storage.init();
    await storage.updateSettings({
        driveSyncFolder: syncDir,
        validation: { validatedFolder: validatedRoot },
        googleSheets: {
            webAppUrl: 'https://script.google.com/macros/s/test/exec',
            driveParentFolderId: 'parent123',
            autoDeleteAfterDriveSync: true,
        },
    });

    const now = new Date().toISOString();
    const batch = {
        batchId: 'b-autodel',
        folderName: 'b-autodel',
        groupName: 'Grup Test',
        outputRoot: syncDir,
        sender: '+62811',
        anchorKey: '2026-12-30',
        firstTimestamp: now,
        lastTimestamp: now,
        status: 'Done',
    };
    storage.upsertBatch(batch);
    await storage.recordSavedPhoto({
        batch,
        sha256: 'sha-ad-1',
        filename: '001_synced.jpg',
        filePath: okRaw,
        validatedFilePath: okVal,
        validatedFolder: 'KDKMP_AUTODEL',
        validationStatus: 'validated',
        sender: '+62811',
        timestamp: now,
        groupName: 'Grup Test',
        messageId: 'msg-ad-1',
    });
    await storage.recordSavedPhoto({
        batch,
        sha256: 'sha-ad-2',
        filename: '002_pending.jpg',
        filePath: failRaw,
        sender: '+62811',
        timestamp: now,
        groupName: 'Grup Test',
        messageId: 'msg-ad-2',
    });

    const controller = new WatcherController({ storage });
    try {
        const mockFetch = async () => ({
            ok: true,
            status: 200,
            text: async () =>
                JSON.stringify({
                    ok: true,
                    inserted: 2,
                    updated: 0,
                    resolvedDriveUrls: 1,
                    pendingDriveSync: 1,
                    results: [
                        {
                            photoKey: 'b-autodel::001_synced.jpg',
                            driveUrl: 'https://drive.google.com/file/d/ok123/view',
                            driveFileId: 'ok123',
                        },
                        {
                            photoKey: 'b-autodel::002_pending.jpg',
                            driveUrl: '',
                            driveFileId: '',
                        },
                    ],
                }),
        });

        const res = await controller.exportToGoogleSheets({ fetchImpl: mockFetch });
        assert.equal(res.deletedLocalFiles, 2);
        assert.equal(fs.existsSync(okRaw), false);
        assert.equal(fs.existsSync(okVal), false);
        assert.equal(fs.existsSync(valDir), false);
        assert.equal(fs.existsSync(failRaw), true); // unconfirmed file preserved!

        // Disk reconciliation must preserve the synced SQLite photo & dedup messageId
        const rec = await controller.reconcileWithDisk({ silent: true });
        assert.equal(rec.removedPhotos, 0);
        assert.equal(storage.hasProcessedMessage('msg-ad-1'), true);
    } finally {
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});
