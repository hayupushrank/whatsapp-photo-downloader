const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { resolveGroupOutputFolder } = require('../src/services/batcher');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const { WatcherController, createApp } = require('../server');
const { makeTempDir, startTestServer, httpGetJson, httpGetText } = require('./helpers');

test('dashboard API: aggregates KPIs, daily series, donuts, districts/villages, map clusters, group/range filters & CSV export', async () => {
    const tmpDir = await makeTempDir('wa-dashboard-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');

    const storage = new StateStorage(dbPath);
    const mockExtractor = {
        isOpen: () => true,
        extractPhotoByMessageId: async (id) => ({
            buffer: Buffer.from(`dash-photo-${id}`),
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
        driveSyncFolder: syncDir,
        groups: [
            { id: 'g1', name: 'Delivery KSM cirebon', enabled: true, outputFolder: '' },
            { id: 'g2', name: 'Delivery KSM kuningan', enabled: true, outputFolder: '' },
        ],
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const settings = storage.getSettings();
    const dir1 = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const dir2 = resolveGroupOutputFolder(settings.groups[1], syncDir);
    const up1 = new LocalDriveSyncUploader(dir1);
    const up2 = new LocalDriveSyncUploader(dir2);

    const now = Date.now();
    const recentIso = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
    const oldIso = new Date(now - 45 * 24 * 60 * 60 * 1000).toISOString();

    const p1 = await controller._processSinglePhotoMessage(
        { messageId: 'd-1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: recentIso, caption: 'KDKMP_Gintung' },
        up1, settings, () => false, { groupName: 'Delivery KSM cirebon', outputRoot: dir1 }
    );
    const p2 = await controller._processSinglePhotoMessage(
        { messageId: 'd-2', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: recentIso, caption: 'KDKMP_Gintung' },
        up1, settings, () => false, { groupName: 'Delivery KSM cirebon', outputRoot: dir1 }
    );
    const p3 = await controller._processSinglePhotoMessage(
        { messageId: 'd-3', sender: 'Krisna', senderNumber: '+62 851-5620-4595', timestamp: oldIso, caption: 'KDKMP_Kuningan' },
        up2, settings, () => false, { groupName: 'Delivery KSM kuningan', outputRoot: dir2 }
    );

    // Seed validation results & Sheets export state in SQLite
    await storage.savePhotoValidationResult({
        batchId: p1.batchId,
        filename: p1.filename,
        validationStatus: 'validated',
        validatedAt: recentIso,
        validatedFolder: 'KDKMP_CIWARINGIN_GINTUNGKIDUL',
        validatedFilePath: path.join(syncDir, 'validated', 'KDKMP_CIWARINGIN_GINTUNGKIDUL', p1.filename),
        photoLat: -6.668103,
        photoLng: 108.379199,
        district: 'Ciwaringin',
        village: 'Gintung Kidul',
        regency: 'Cirebon',
        province: 'Jawa Barat',
        validationSource: 'ocr+nominatim',
    });
    await storage.savePhotoValidationResult({
        batchId: p2.batchId,
        filename: p2.filename,
        validationStatus: 'needs_review',
        validatedAt: recentIso,
        validatedFolder: '_needs_review',
        validatedFilePath: path.join(syncDir, 'validated', '_needs_review', p2.filename),
        validationError: 'No watermark',
    });
    await storage.savePhotoValidationResult({
        batchId: p3.batchId,
        filename: p3.filename,
        validationStatus: 'validated',
        validatedAt: recentIso,
        validatedFolder: 'KDKMP_CILIMUS_BOJONG',
        validatedFilePath: path.join(syncDir, 'validated', 'KDKMP_CILIMUS_BOJONG', p3.filename),
        photoLat: -6.8712,
        photoLng: 108.4981,
        district: 'Cilimus',
        village: 'Bojong, Wetan', // comma tests RFC-4180 CSV escaping!
        regency: 'Kuningan',
        province: 'Jawa Barat',
        validationSource: 'ocr+nominatim',
    });

    await storage.markPhotosSheetExported([
        {
            batchId: p1.batchId,
            filename: p1.filename,
            driveUrl: 'https://drive.google.com/file/d/abc123/view',
            driveFileId: 'abc123',
        },
        {
            batchId: p2.batchId,
            filename: p2.filename,
            driveUrl: '',
            driveFileId: '',
        },
    ]);

    const srv = await startTestServer(createApp(controller));
    try {
        // 1. All-time stats across all groups
        const allRes = await httpGetJson(srv.port, '/api/dashboard/stats?range=all');
        assert.equal(allRes.status, 200);
        const all = allRes.json;
        assert.equal(all.ok, true);
        assert.equal(all.summary.totalPhotos, 3);
        assert.equal(all.summary.validatedCount, 2);
        assert.equal(all.summary.needsReviewCount, 1);
        assert.equal(all.summary.validatedRatePct, 67);
        assert.equal(all.summary.districtsCount, 2);
        assert.equal(all.summary.villagesCount, 2);
        assert.equal(all.summary.uniqueSenders, 2);
        assert.equal(all.summary.exportedCount, 2);
        assert.equal(all.summary.driveUrlCount, 1);
        assert.deepEqual(all.sheetsBreakdown, {
            withDriveUrl: 1,
            exportedLocalOnly: 1,
            notExported: 1,
        });
        assert.equal(all.byGroup.length, 2);
        assert.equal(all.topSenders.length, 2);
        assert.equal(all.mapClusters.length, 2);
        assert.equal(all.mapClusters[0].samplePhotos.length, 1);
        assert.ok(all.dailyActivity.length >= 2);

        // 2. 7-day range filter excludes the 45-day-old Kuningan photo
        const weekRes = await httpGetJson(srv.port, '/api/dashboard/stats?range=7d');
        assert.equal(weekRes.status, 200);
        assert.equal(weekRes.json.summary.totalPhotos, 2);
        assert.equal(weekRes.json.summary.districtsCount, 1);
        assert.equal(weekRes.json.mapClusters.length, 1);
        assert.equal(weekRes.json.mapClusters[0].district, 'Ciwaringin');

        // 3. Group filter narrows to Kuningan only
        const groupRes = await httpGetJson(
            srv.port,
            `/api/dashboard/stats?range=all&group=${encodeURIComponent('Delivery KSM kuningan')}`
        );
        assert.equal(groupRes.status, 200);
        assert.equal(groupRes.json.summary.totalPhotos, 1);
        assert.equal(groupRes.json.byDistrict[0].district, 'Cilimus');

        // 4. Coverage CSV export includes header, rows, and properly quotes commas
        const csvRes = await httpGetText(srv.port, '/api/dashboard/coverage.csv?range=all');
        assert.equal(csvRes.status, 200);
        assert.ok(csvRes.body.startsWith('Validated Folder,District (Kecamatan),Village (Desa)'));
        assert.ok(csvRes.body.includes('KDKMP_CIWARINGIN_GINTUNGKIDUL,Ciwaringin,Gintung Kidul'));
        assert.ok(csvRes.body.includes('"Bojong, Wetan"'));
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});
