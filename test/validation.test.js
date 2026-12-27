const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { resolveGroupOutputFolder } = require('../src/services/batcher');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const {
    LocalOcrEngine,
    parseWatermarkMetadata,
    renderValidatedFolderName,
    resolveVillageScopeFolder,
    buildSopValidatedFilename,
    hasTimestampWatermark,
    haversineMeters,
    coordinateCacheKey,
} = require('../src/services/photoValidator');
const { WatcherController, createApp } = require('../server');
const { makeTempDir, startTestServer, httpGetBuffer, httpPostJson, makeFakePng } = require('./helpers');

test('photoValidator: parses AUCMA GPS & Timemark printed address watermarks and renders KDKMP_{district}_{village}', () => {
    const aucma = parseWatermarkMetadata(
        'AUCMA\n19 Nov 2026 • 13:46:27 WIB\nGPS -6.763201, 108.442256\nAkurasi ±452 m • lokasi saat pengambilan\nAlamat belum tersedia'
    );
    assert.equal(aucma.lat, -6.763201);
    assert.equal(aucma.lng, 108.442256);
    assert.equal(aucma.accuracyMeters, 452);
    assert.equal(aucma.captureTimestamp, '19 Nov 2026 13:46:27 WIB');
    assert.equal(coordinateCacheKey(aucma.lat, aucma.lng), '-6.7632,108.4423');

    const timemark = parseWatermarkMetadata(
        '18:50 | 10 Desember 2026\nKamis\nJl. Kenari, Cicau, Kec. Cikarang Pusat,\nKabupaten Bekasi, Jawa Barat 17530'
    );
    assert.equal(timemark.lat, null);
    assert.equal(timemark.district, 'Cikarang Pusat');
    assert.equal(timemark.village, 'Cicau');
    assert.equal(timemark.captureTimestamp, '10 Desember 2026 18:50');
    assert.equal(
        renderValidatedFolderName('KDKMP_{district}_{village}', {
            district: timemark.district,
            village: timemark.village,
        }),
        'KDKMP_CIKARANGPUSAT_CICAU'
    );

    assert.equal(
        renderValidatedFolderName('KDKMP_{district}_{village}', {
            district: 'Kec. Ciwaringin',
            village: 'Desa Gintung Kidul',
        }),
        'KDKMP_CIWARINGIN_GINTUNGKIDUL'
    );

    const unmarked = parseWatermarkMetadata('Random photo without any GPS or address');
    assert.equal(unmarked.lat, null);
    assert.equal(unmarked.district, '');
    assert.equal(unmarked.village, '');
    assert.equal(hasTimestampWatermark(unmarked), false);
    assert.equal(hasTimestampWatermark(aucma), true);
    assert.equal(hasTimestampWatermark(timemark), true);

    // Village-scope coordinate grouping tests
    assert.ok(haversineMeters(-6.668103, 108.379199, -6.6695, 108.3799) < 200);
    const existingFolders = [
        {
            folderName: 'KDKMP_CIWARINGIN_GINTUNGKIDUL',
            status: 'validated',
            district: 'Ciwaringin',
            village: 'Gintung Kidul',
            regency: 'Cirebon',
            lat: -6.668103,
            lng: 108.379199,
        },
    ];
    // 1. Slightly different coordinate ~170m away returning sub-village hamlet snaps to same village folder
    const snapped = resolveVillageScopeFolder({
        lat: -6.6695,
        lng: 108.3799,
        district: 'Ciwaringin',
        village: 'Blok Tengah',
        regency: 'Cirebon',
        existingFolders,
        snapRadiusMeters: 500,
        isSubVillageFallback: true,
    });
    assert.equal(snapped.folderName, 'KDKMP_CIWARINGIN_GINTUNGKIDUL');
    assert.equal(snapped.matchedBy, 'village-proximity');

    // 2. Same village name missing district inherits district from existing village folder
    const mergedName = resolveVillageScopeFolder({
        lat: -6.669,
        lng: 108.3795,
        district: '',
        village: 'Desa Gintungkidul',
        regency: '',
        existingFolders,
        snapRadiusMeters: 500,
    });
    assert.equal(mergedName.folderName, 'KDKMP_CIWARINGIN_GINTUNGKIDUL');
    assert.equal(mergedName.matchedBy, 'village-name');

    // 3. Different official district does NOT snap across district boundaries
    const diffDistrict = resolveVillageScopeFolder({
        lat: -6.6696,
        lng: 108.38,
        district: 'Palimanan',
        village: 'Tegalkarang',
        regency: 'Cirebon',
        existingFolders,
        snapRadiusMeters: 500,
    });
    assert.equal(diffDistrict.folderName, 'KDKMP_PALIMANAN_TEGALKARANG');
    assert.equal(diffDistrict.matchedBy, 'geocoded');

    // SOP content-based auto-renaming inside validated/ folders
    assert.equal(
        buildSopValidatedFilename({
            sopCategory: '05_label_freezer_sd616aic',
            originalFilename: '001_photo.jpg',
            existingFilenames: new Set(),
        }),
        '05_Label_Freezer_SD616AIC_01.jpg'
    );
    assert.equal(
        buildSopValidatedFilename({
            sopCategory: '05_label_freezer_sd616aic',
            originalFilename: '002_photo.jpg',
            existingFilenames: new Set(['05_Label_Freezer_SD616AIC_01.jpg']),
        }),
        '05_Label_Freezer_SD616AIC_02.jpg'
    );
    assert.equal(
        buildSopValidatedFilename({
            sopCategory: '02_kendaraan_tiba',
            originalFilename: 'dup_003_photo.png',
            isDuplicate: true,
            existingFilenames: new Set(),
        }),
        'dup_02_Kendaraan_Tiba_01.png'
    );
    assert.equal(
        buildSopValidatedFilename({
            sopCategory: '15_rangkap_dokumen_3_ply',
            originalFilename: '015.jpg',
            existingFilenames: new Set(),
        }),
        '15_Rangkap_3Ply_Dokumen_01.jpg'
    );
    // Unclassified or non_sop falls back cleanly to original filename
    assert.equal(
        buildSopValidatedFilename({
            sopCategory: null,
            originalFilename: '009_raw.jpg',
            existingFilenames: new Set(),
        }),
        '009_raw.jpg'
    );
});

test('photoValidator regression: LocalOcrEngine falls back to full-image scan when bottom crop has no GPS/address', async () => {
    const calls = [];
    const mockWorker = {
        recognize: async (_buf, opts) => {
            calls.push(opts || null);
            // Bottom crop fails to read watermark, full image finds GPS
            if (opts && opts.rectangle) {
                return { data: { text: 'blurry bottom text' } };
            }
            return { data: { text: 'GPS: -6.668103, 108.379199' } };
        },
        terminate: async () => {},
    };

    const engine = new LocalOcrEngine({ workerFactory: async () => mockWorker });
    const fakePng = makeFakePng(1000, 1000, 1024);
    const res = await engine.extractWatermark(fakePng);

    assert.equal(calls.length, 3);
    assert.ok(calls[0] && calls[0].rectangle); // Bottom-crop pass first
    assert.ok(calls[1] && calls[1].rectangle); // Top-crop pass second
    assert.equal(calls[2], null); // Full-image fallback pass third!
    assert.equal(res.lat, -6.668103);
    assert.equal(res.lng, 108.379199);

    await engine.terminate();
});

test('photo validation pipeline: OCR + cached reverse geocode -> validated/KDKMP_{district}_{village}, rich manifest.json, manual override & whitespace lat/lng guard', async () => {
    const tmpDir = await makeTempDir('wa-validation-pipeline-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');

    const storage = new StateStorage(dbPath);
    const bytesByMsg = {
        'val-1': Buffer.from('aucma-gintung-photo-1'),
        'val-2': Buffer.from('aucma-gintung-photo-2'),
        'val-3': Buffer.from('timemark-cicau-photo-3'),
        'val-4': Buffer.from('timestamp-no-location-photo-4'),
        'val-5': Buffer.from('no-timestamp-rejected-photo-5'),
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

    const mockOcrEngine = {
        extractWatermark: async (buf) => {
            const s = buf.toString('utf8');
            if (s === 'aucma-gintung-photo-1') {
                return parseWatermarkMetadata(
                    '22 Des 2026 - 15:47:20 WIB\nGPS: -6.668103, 108.379199\nAkurasi 2.1 m'
                );
            }
            if (s === 'aucma-gintung-photo-2') {
                return parseWatermarkMetadata(
                    '22 Des 2026 - 15:48:05 WIB\nGPS: -6.669500, 108.379900\nAkurasi 3.0 m'
                );
            }
            if (s === 'timemark-cicau-photo-3') {
                return parseWatermarkMetadata(
                    '18:50 | 10 Desember 2026\nJl. Kenari, Cicau, Kec. Cikarang Pusat, Kabupaten Bekasi, Jawa Barat 17530'
                );
            }
            if (s === 'timestamp-no-location-photo-4') {
                return parseWatermarkMetadata('22 Des 2026 - 16:05:00 WIB\nblurry location text');
            }
            return parseWatermarkMetadata('random chat photo without watermark');
        },
        terminate: async () => {},
    };

    let geocodeNetworkCalls = 0;
    const mockGeocodeFn = async ({ lat, lng, storage: st }) => {
        const key = coordinateCacheKey(lat, lng);
        const cached = st.getCachedGeocode(key);
        if (cached) return { ...cached, fromCache: true };
        geocodeNetworkCalls += 1;
        // Photo 1 gets official village; Photo 2 (~170m away) returns sub-village hamlet so village-scope snapping merges it!
        const rec =
            Math.abs(lat - -6.668103) < 0.0005
                ? {
                      coordKey: key,
                      lat,
                      lng,
                      district: 'Ciwaringin',
                      village: 'Gintung Kidul',
                      regency: 'Cirebon',
                      province: 'Jawa Barat',
                      displayName: 'Gintung Kidul, Ciwaringin, Cirebon',
                      provider: 'nominatim+bigdatacloud',
                      isSubVillageFallback: false,
                  }
                : Math.abs(lat - -6.6695) < 0.0005
                  ? {
                        coordKey: key,
                        lat,
                        lng,
                        district: 'Ciwaringin',
                        village: 'Blok Tengah',
                        regency: 'Cirebon',
                        province: 'Jawa Barat',
                        displayName: 'Blok Tengah, Ciwaringin, Cirebon',
                        provider: 'nominatim+bigdatacloud',
                        isSubVillageFallback: true,
                    }
                  : {
                        coordKey: key,
                        lat,
                        lng,
                        district: 'Dukupuntang',
                        village: 'Sindangjawa',
                        regency: 'Cirebon',
                        province: 'Jawa Barat',
                        displayName: 'Sindangjawa, Dukupuntang, Cirebon',
                        provider: 'nominatim+bigdatacloud',
                        isSubVillageFallback: false,
                    };
        st.saveCachedGeocode(rec);
        return { ...rec, fromCache: false };
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
        ocrEngine: mockOcrEngine,
        geocodeFn: mockGeocodeFn,
    });

    await controller.init();
    await storage.updateSettings({
        groupName: 'Delivery KSM cirebon',
        driveSyncFolder: syncDir,
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const settings = storage.getSettings();
    const groupDir = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const uploader = new LocalDriveSyncUploader(groupDir);
    const ts = new Date(2026, 11, 22, 15, 54, 0).toISOString();
    const groupCtx = { groupName: settings.groups[0].name, outputRoot: groupDir };

    const p1 = await controller._processSinglePhotoMessage(
        { messageId: 'val-1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_Gintungkidul' },
        uploader, settings, () => false, groupCtx
    );
    await controller._processSinglePhotoMessage(
        { messageId: 'val-2', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_Gintungkidul' },
        uploader, settings, () => false, groupCtx
    );
    await controller._processSinglePhotoMessage(
        { messageId: 'val-3', sender: 'Krisna', senderNumber: '+62 851-5620-4595', timestamp: ts, caption: '' },
        uploader, settings, () => false, groupCtx
    );
    const p4 = await controller._processSinglePhotoMessage(
        { messageId: 'val-4', sender: 'Krisna', senderNumber: '+62 851-5620-4595', timestamp: ts, caption: '' },
        uploader, settings, () => false, groupCtx
    );
    const p5 = await controller._processSinglePhotoMessage(
        { messageId: 'val-5', sender: 'Budi', senderNumber: '+62 812-9999-0000', timestamp: ts, caption: '' },
        uploader, settings, () => false, groupCtx
    );
    for (const b of storage.getBatches()) {
        await storage.setBatchStatus(b.batchId, 'Done');
    }

    const p5RawBatchFolder = storage.getBatchById(p5.batchId).folderName;
    const p5RawPath = path.join(groupDir, p5RawBatchFolder, p5.filename);
    assert.equal(fs.existsSync(p5RawPath), true);

    const srv = await startTestServer(createApp(controller));

    try {
        const runRes = await httpPostJson(srv.port, '/api/validation/run', {});
        assert.equal(runRes.status, 200);
        assert.equal(runRes.json.ok, true);
        assert.equal(runRes.json.validatedCount, 3);
        assert.equal(runRes.json.needsReviewCount, 1);
        assert.equal(runRes.json.rejectedCount, 1);
        assert.equal(runRes.json.failedCount, 0);
        assert.equal(geocodeNetworkCalls, 2);

        const validatedRoot = storage.resolveValidatedRootDir();
        const rejectedRoot = storage.resolveRejectedRootDir();

        // Photo 5 (no timestamp watermark) was MOVED out of its raw batch folder into rejected/<batchFolder>/
        assert.equal(fs.existsSync(p5RawPath), false);
        const p5RejectedPath = path.join(rejectedRoot, p5RawBatchFolder, p5.filename);
        assert.equal(fs.existsSync(p5RejectedPath), true);
        const rejManifest = JSON.parse(await fsp.readFile(path.join(rejectedRoot, 'manifest.json'), 'utf8'));
        assert.equal(rejManifest.status, 'rejected');
        assert.equal(rejManifest.totalPhotos, 1);

        // Rejected photo is excluded from Google Sheets export by default, but preserved across Disk Sync (never re-downloaded!)
        const sheetRows = storage.getPhotosForSheetExport();
        assert.equal(sheetRows.some((r) => r.filename === p5.filename), false);
        assert.equal(sheetRows.length, 4);

        const syncAfterReject = await controller.reconcileWithDisk({ silent: true });
        assert.equal(syncAfterReject.changed, false);
        assert.equal(storage.hasProcessedMessage('val-5'), true);

        // Rejected photo streams cleanly through /api/validation/folders/_rejected/photos/:filename
        const rejImgRes = await httpGetBuffer(
            srv.port,
            `/api/validation/folders/_rejected/photos/${encodeURIComponent(p5.filename)}`
        );
        assert.equal(rejImgRes.status, 200);
        assert.equal(rejImgRes.buf.toString('utf8'), 'no-timestamp-rejected-photo-5');

        const gintungDir = path.join(validatedRoot, 'KDKMP_CIWARINGIN_GINTUNGKIDUL');
        const gintungManifest = JSON.parse(await fsp.readFile(path.join(gintungDir, 'manifest.json'), 'utf8'));
        assert.equal(gintungManifest.totalPhotos, 2);
        assert.equal(gintungManifest.district, 'Ciwaringin');
        assert.equal(gintungManifest.village, 'Gintung Kidul');
        assert.deepEqual(gintungManifest.whatsappGroups, ['Delivery KSM cirebon']);
        assert.equal(gintungManifest.photos[0].senderName, 'SS');
        assert.equal(gintungManifest.photos[0].senderNumber, '+62 813-1003-719');
        assert.equal(gintungManifest.photos[0].whatsappGroupName, 'Delivery KSM cirebon');
        assert.equal(gintungManifest.photos[0].photoUploadedAt, ts);
        assert.equal(gintungManifest.photos[0].photoCapturedAt, '22 Des 2026 15:47:20 WIB');
        assert.ok(gintungManifest.photos[0].photoDownloadedAt);
        assert.ok(gintungManifest.photos[0].photoValidatedAt);
        assert.equal(gintungManifest.photos[0].coordinates.lat, -6.668103);
        assert.equal(gintungManifest.photos[0].coordinates.lng, 108.379199);

        const cicauManifest = JSON.parse(
            await fsp.readFile(path.join(validatedRoot, 'KDKMP_CIKARANGPUSAT_CICAU', 'manifest.json'), 'utf8')
        );
        assert.equal(cicauManifest.totalPhotos, 1);
        assert.equal(cicauManifest.district, 'Cikarang Pusat');
        assert.equal(cicauManifest.village, 'Cicau');

        // Regression check: whitespace lat/lng must NOT be parsed as 0,0!
        const badManual = await httpPostJson(srv.port, '/api/validation/manual', {
            batchId: p4.batchId,
            filename: p4.filename,
            district: '',
            village: '',
            lat: '   ',
            lng: '   ',
        });
        assert.equal(badManual.status, 400);

        // Valid manual override via Lat/Lng moves from _needs_review -> KDKMP_DUKUPUNTANG_SINDANGJAWA
        assert.equal(fs.existsSync(path.join(validatedRoot, '_needs_review', p4.filename)), true);
        const manualRes = await httpPostJson(srv.port, '/api/validation/manual', {
            batchId: p4.batchId,
            filename: p4.filename,
            lat: -6.763201,
            lng: 108.442256,
        });
        assert.equal(manualRes.status, 200);
        assert.equal(manualRes.json.validatedFolder, 'KDKMP_DUKUPUNTANG_SINDANGJAWA');
        assert.equal(fs.existsSync(path.join(validatedRoot, '_needs_review')), false);
        assert.equal(
            fs.existsSync(path.join(validatedRoot, 'KDKMP_DUKUPUNTANG_SINDANGJAWA', p4.filename)),
            true
        );

        assert.equal(
            fs.existsSync(path.join(groupDir, storage.getBatchById(p1.batchId).folderName, p1.filename)),
            true
        );
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});
