const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { resolveGroupOutputFolder } = require('../src/services/batcher');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const {
    NEEDS_REVIEW_FOLDER,
    REJECTED_FOLDER_KEY,
    LocalOcrEngine,
    parseWatermarkMetadata,
    isWaterBodyName,
    extractLocationHintFromCaption,
    extractKopdesSignLocation,
    renderValidatedFolderName,
    resolveVillageScopeFolder,
    reverseGeocode,
    forwardGeocodeIndonesianPlace,
    buildSopValidatedFilename,
    hasTimestampWatermark,
    haversineMeters,
    coordinateCacheKey,
} = require('../src/services/photoValidator');
const { WatcherController, createApp } = require('../server');
const { findBatchKopdesReference } = require('../src/controller/photoAnalysisPipeline');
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

    // Water-body & no-UNKNOWN folder guards
    assert.equal(isWaterBodyName('Laut Sulawesi'), true);
    assert.equal(isWaterBodyName('Selat Makassar'), true);
    assert.equal(isWaterBodyName('Java Sea'), true);
    assert.equal(isWaterBodyName('Baito'), false);
    assert.equal(
        renderValidatedFolderName('KDKMP_{district}_{village}', { district: 'Laut Sulawesi', village: '' }),
        NEEDS_REVIEW_FOLDER
    );
    assert.equal(
        renderValidatedFolderName('KDKMP_{district}_{village}', { district: 'Baito', village: '' }),
        NEEDS_REVIEW_FOLDER
    );
    assert.equal(
        renderValidatedFolderName('KDKMP_{district}_{village}', { district: 'Baito', village: '' }, { allowIncomplete: true }),
        'KDKMP_BAITO_UNKNOWN'
    );

    // Real-world regression: OCR split minus sign across line break ("E-\n4.290032,+122.194793") + #Konawe Selatan
    const tirtaOcr = parseWatermarkMetadata(
        '[26 December 2026 at 1.48.24 PME _- E-\n4.290032,+122.194793 Selo " ~\nirta Wartani en NEE\n#Konawe Selatan ry\n#Speed:4.4km/h'
    );
    assert.equal(tirtaOcr.lat, -4.290032);
    assert.equal(tirtaOcr.lng, 122.194793);
    assert.equal(hasTimestampWatermark(tirtaOcr), true);
    assert.equal(tirtaOcr.regency, 'Konawe Selatan');

    // Caption location extraction
    assert.deepEqual(
        extractLocationHintFromCaption('KDMP DESA TIRTA MARTANI NAMA : MUH IMAN DT 8227 KE HP: 081288846014 STATUS : DONE'),
        { village: 'TIRTA MARTANI', district: '' }
    );
    assert.deepEqual(
        extractLocationHintFromCaption('NIK Koperasi : KDKMP_Gintungkidul_Ciwaringin'),
        { village: 'Gintungkidul', district: 'Ciwaringin' }
    );
});

test('photoValidator ocean guard & hemisphere sign-flip: rejects Laut Sulawesi (even if cached), flips +4.29 to -4.29, preserves Aceh +5.55, and supports caption forward geocode', async () => {
    const tmpDir = await makeTempDir('wa-ocean-guard-test-');
    const storage = new StateStorage(path.join(tmpDir, 'wa_foto.db'));
    await storage.init();

    // Pre-seed a poisoned Laut Sulawesi entry into geocode_cache to ensure it is bypassed!
    storage.saveCachedGeocode({
        coordKey: '4.2900,122.1948',
        lat: 4.290032,
        lng: 122.194793,
        district: 'Laut Sulawesi',
        village: '',
        regency: '',
        province: '',
        displayName: 'Laut Sulawesi',
        provider: 'bigdatacloud',
    });

    const mockFetch = async (url) => {
        const u = String(url);
        if (u.includes('nominatim.openstreetmap.org/reverse')) {
            if (u.includes('lat=4.290032')) {
                return { ok: true, json: async () => ({ error: 'Unable to geocode' }) };
            }
            if (u.includes('lat=-4.290032')) {
                return {
                    ok: true,
                    json: async () => ({
                        display_name: 'Tirta Martani, Baito, Konawe Selatan, Sulawesi Tenggara',
                        address: {
                            village: 'Desa Tirta Martani',
                            municipality: 'Kecamatan Baito',
                            county: 'Kabupaten Konawe Selatan',
                            state: 'Sulawesi Tenggara',
                        },
                    }),
                };
            }
            if (u.includes('lat=5.55')) {
                return {
                    ok: true,
                    json: async () => ({
                        display_name: 'Peunayong, Kuta Alam, Banda Aceh, Aceh',
                        address: {
                            village: 'Peunayong',
                            municipality: 'Kuta Alam',
                            county: 'Kota Banda Aceh',
                            state: 'Aceh',
                        },
                    }),
                };
            }
        }
        if (u.includes('bigdatacloud.net') && u.includes('latitude=4.290032')) {
            return {
                ok: true,
                json: async () => ({
                    locality: 'Laut Sulawesi',
                    localityInfo: { administrative: [] },
                }),
            };
        }
        if (u.includes('nominatim.openstreetmap.org/search')) {
            return {
                ok: true,
                json: async () => [
                    {
                        lat: '-4.290032',
                        lon: '122.194793',
                        address: {
                            village: 'Tirta Martani',
                            municipality: 'Baito',
                            county: 'Konawe Selatan',
                            state: 'Sulawesi Tenggara',
                        },
                    },
                ],
            };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };

    try {
        // 1. Positive +4.290032 (Laut Sulawesi, even with poisoned cache!) auto-flips to -4.290032 -> Baito / Tirta Martani
        const flipped = await reverseGeocode({
            lat: 4.290032,
            lng: 122.194793,
            storage,
            fetchImpl: mockFetch,
            skipRateLimit: true,
        });
        assert.equal(flipped.signFlipped, true);
        assert.equal(flipped.lat, -4.290032);
        assert.equal(flipped.district, 'Baito');
        assert.equal(flipped.village, 'Tirta Martani');
        assert.equal(
            renderValidatedFolderName('KDKMP_{district}_{village}', flipped),
            'KDKMP_BAITO_TIRTAMARTANI'
        );

        // 2. Real northern Indonesia (+5.55, 95.32 Banda Aceh) resolves on land and is NEVER flipped!
        const aceh = await reverseGeocode({
            lat: 5.55,
            lng: 95.32,
            storage,
            fetchImpl: mockFetch,
            skipRateLimit: true,
        });
        assert.equal(Boolean(aceh.signFlipped), false);
        assert.equal(aceh.lat, 5.55);
        assert.equal(aceh.district, 'Kuta Alam');
        assert.equal(aceh.village, 'Peunayong');

        // 3. Caption forward-geocode fallback resolves Tirta Martani + Konawe Selatan -> Baito / Tirta Martani
        const fwd = await forwardGeocodeIndonesianPlace({
            village: 'TIRTA MARTANI',
            regency: 'Konawe Selatan',
            fetchImpl: mockFetch,
            skipRateLimit: true,
        });
        assert.equal(fwd.district, 'Baito');
        assert.equal(fwd.village, 'Tirta Martani');
        assert.equal(fwd.lat, -4.290032);
    } finally {
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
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

test('5-tier location priority: Caption -> Watermark Address -> GPS -> Kopdes Front Sign + Same-Batch Ref -> _needs_review, with +no-watermark marking', async () => {
    // 1. Unit check on user's Kopdes Front sign photo OCR ("KOP DES KEL MERAH PUTIH / KOPERASI MERAH PUTIH / DESA IWOI MENDORO")
    const signParsed = extractKopdesSignLocation(
        'KOP\nDES\nKEL\nMERAH PUTIH\nKOPERASI\nMERAH PUTIH\nDESA IWOI MENDORO'
    );
    assert.equal(signParsed.matchedSign, true);
    assert.equal(signParsed.village, 'IWOI MENDORO');

    const tmpDir = await makeTempDir('wa-5tier-priority-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath);

    // 5 photos testing every tier:
    // - b1-caption: Has caption "KDMP DESA TIRTA MARTANI" + conflicting GPS -> Tier 1 (Caption) MUST WIN!
    // - b2-box-no-loc: In batch 2 (BEFORE Kopdes front photo!), NO caption, NO address, NO GPS, NO watermark -> inherits Tier 4b from b2-kopdes-front & marked +no-watermark!
    // - b2-kopdes-front: In batch 2 (#01_lokasi_kopdes), NO caption, NO GPS, NO timestamp, wall sign "DESA IWOI MENDORO" -> runs FIRST via Tier 4a & marked +no-watermark!
    // - b3-needs-review: Has timestamp watermark, NO caption/address/GPS/Kopdes sign -> Tier 5 (_needs_review)
    // - b4-random-unmarked: NO timestamp, NO caption, NO Kopdes sign -> rejected/
    const mockOcrEngine = {
        extractWatermark: async (buf) => {
            const tag = buf.toString('utf8');
            if (tag === 'b1-caption') {
                return parseWatermarkMetadata('27 Dec 2026 10:00:00 WITA\nGPS: -6.999999, 108.999999');
            }
            if (tag === 'b2-kopdes-front') {
                return parseWatermarkMetadata('KOP DES KEL\nMERAH PUTIH\nKOPERASI\nMERAH PUTIH\nDESA IWOI MENDORO');
            }
            if (tag === 'b2-box-no-loc') {
                return parseWatermarkMetadata('AUCMA SD-616AIC CARTON BOX');
            }
            if (tag === 'b3-needs-review') {
                return parseWatermarkMetadata('27 Dec 2026 11:00:00 WITA\nblurry background');
            }
            return parseWatermarkMetadata('random lunch photo');
        },
        terminate: async () => {},
    };

    const mockGeocodeFn = async ({ lat, lng }) => {
        if (Math.abs(lat - -6.999999) < 0.01) {
            return {
                coordKey: coordinateCacheKey(lat, lng),
                lat,
                lng,
                district: 'WrongGpsDistrict',
                village: 'WrongGpsVillage',
                regency: 'WrongRegency',
                province: 'Jawa Barat',
                provider: 'mock-gps',
                fromCache: false,
            };
        }
        return { coordKey: coordinateCacheKey(lat, lng), lat, lng, district: '', village: '', provider: 'mock-gps' };
    };

    const mockFetch = async (url) => {
        const u = decodeURIComponent(String(url));
        if (u.includes('nominatim.openstreetmap.org/search')) {
            if (/TIRTA MARTANI/i.test(u)) {
                return {
                    ok: true,
                    json: async () => [
                        {
                            lat: '-4.290032',
                            lon: '122.194793',
                            address: {
                                village: 'Tirta Martani',
                                municipality: 'Baito',
                                county: 'Konawe Selatan',
                                state: 'Sulawesi Tenggara',
                            },
                        },
                    ],
                };
            }
            if (/IWOI MENDORO/i.test(u)) {
                return {
                    ok: true,
                    json: async () => [
                        {
                            lat: '-4.351234',
                            lon: '122.210000',
                            address: {
                                village: 'Iwoi Mendoro',
                                municipality: 'Tinanggea',
                                county: 'Konawe Selatan',
                                state: 'Sulawesi Tenggara',
                            },
                        },
                    ],
                };
            }
        }
        return { ok: true, json: async () => [] };
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => ({ isOpen: () => true }),
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
        ocrEngine: mockOcrEngine,
        geocodeFn: mockGeocodeFn,
    });
    await controller.init();
    await storage.updateSettings({
        groupName: 'Grup kopdes Kendari',
        driveSyncFolder: syncDir,
        validation: { requireTimestampWatermark: true },
        sopFilter: { enabled: false },
    });

    const mkFile = async (relDir, fname, content) => {
        const dir = path.join(syncDir, relDir);
        await fsp.mkdir(dir, { recursive: true });
        const fp = path.join(dir, fname);
        await fsp.writeFile(fp, Buffer.from(content));
        return fp;
    };

    const ts = '2026-12-27T08:00:00.000Z';
    const f1 = await mkFile('batch1', '001_caption.jpg', 'b1-caption');
    const f2a = await mkFile('batch2', '001_box.jpg', 'b2-box-no-loc');
    const f2b = await mkFile('batch2', '002_kopdes.jpg', 'b2-kopdes-front');
    const f3 = await mkFile('batch3', '001_review.jpg', 'b3-needs-review');
    const f4 = await mkFile('batch4', '001_unmarked.jpg', 'b4-random-unmarked');

    storage.state.batches = [
        {
            batchId: 'b1',
            folderName: 'batch1',
            groupName: 'Grup kopdes Kendari',
            outputRoot: syncDir,
            sender: 'Mnns',
            photoCount: 1,
            firstTimestamp: ts,
            lastTimestamp: ts,
            status: 'Done',
            photos: [
                {
                    filename: '001_caption.jpg',
                    filePath: f1,
                    sender: 'Mnns',
                    caption: 'KDMP DESA TIRTA MARTANI NAMA : MUH IMAN STATUS : DONE',
                    sha256: 'h1',
                    timestamp: ts,
                    downloadedAt: ts,
                    validationStatus: 'pending',
                },
            ],
        },
        {
            batchId: 'b2',
            folderName: 'batch2',
            groupName: 'Grup kopdes Kendari',
            outputRoot: syncDir,
            sender: 'Driver',
            photoCount: 2,
            firstTimestamp: ts,
            lastTimestamp: ts,
            status: 'Done',
            photos: [
                // Deliberately placed BEFORE the #01 Kopdes front photo to verify #01-first ordering!
                {
                    filename: '001_box.jpg',
                    filePath: f2a,
                    sender: 'Driver',
                    caption: '',
                    sha256: 'h2a',
                    timestamp: ts,
                    downloadedAt: ts,
                    sopCategory: '04_barang_diturunkan',
                    validationStatus: 'pending',
                },
                {
                    filename: '002_kopdes.jpg',
                    filePath: f2b,
                    sender: 'Driver',
                    caption: '',
                    sha256: 'h2b',
                    timestamp: ts,
                    downloadedAt: ts,
                    sopCategory: '01_lokasi_kopdes',
                    validationStatus: 'pending',
                },
            ],
        },
        {
            batchId: 'b3',
            folderName: 'batch3',
            groupName: 'Grup kopdes Kendari',
            outputRoot: syncDir,
            sender: 'Driver',
            photoCount: 1,
            firstTimestamp: ts,
            lastTimestamp: ts,
            status: 'Done',
            photos: [
                {
                    filename: '001_review.jpg',
                    filePath: f3,
                    sender: 'Driver',
                    caption: '',
                    sha256: 'h3',
                    timestamp: ts,
                    downloadedAt: ts,
                    validationStatus: 'pending',
                },
            ],
        },
        {
            batchId: 'b4',
            folderName: 'batch4',
            groupName: 'Grup kopdes Kendari',
            outputRoot: syncDir,
            sender: 'Driver',
            photoCount: 1,
            firstTimestamp: ts,
            lastTimestamp: ts,
            status: 'Done',
            photos: [
                {
                    filename: '001_unmarked.jpg',
                    filePath: f4,
                    sender: 'Driver',
                    caption: '',
                    sha256: 'h4',
                    timestamp: ts,
                    downloadedAt: ts,
                    validationStatus: 'pending',
                },
            ],
        },
    ];
    storage._syncAllToDb();

    const res = await controller.validatePhotos({ fetchImpl: mockFetch });
    assert.equal(res.ok, true);
    assert.equal(res.validatedCount, 3); // b1-caption + b2-kopdes-front + b2-box-no-loc
    assert.equal(res.needsReviewCount, 1); // b3-needs-review
    assert.equal(res.rejectedCount, 1); // b4-random-unmarked

    // Verify Tier 1 (Caption) beat conflicting GPS
    const b1Photo = storage.getBatchById('b1').photos[0];
    assert.equal(b1Photo.validatedFolder, 'KDKMP_BAITO_TIRTAMARTANI');
    assert.equal(b1Photo.village, 'TIRTA MARTANI');
    assert.equal(b1Photo.district, 'Baito');
    assert.match(b1Photo.validationSource, /^caption/);

    // Verify Tier 4a (Kopdes Front Sign) + Tier 4b (Same-Batch Reference) both landed in KDKMP_TINANGGEA_IWOIMENDORO & marked +no-watermark
    const b2Photos = storage.getBatchById('b2').photos;
    const kopdesFront = b2Photos.find((p) => p.filename === '002_kopdes.jpg');
    const siblingBox = b2Photos.find((p) => p.filename === '001_box.jpg');
    assert.equal(kopdesFront.validationStatus, 'validated');
    assert.equal(kopdesFront.validatedFolder, 'KDKMP_TINANGGEA_IWOIMENDORO');
    assert.match(kopdesFront.validationSource, /kopdes-sign.*\+no-watermark/);
    assert.match(String(kopdesFront.validationError || ''), /No timestamp watermark/i);

    assert.equal(siblingBox.validationStatus, 'validated');
    assert.equal(siblingBox.validatedFolder, 'KDKMP_TINANGGEA_IWOIMENDORO');
    assert.match(siblingBox.validationSource, /batch-kopdes-ref\(002_kopdes\.jpg\)\+no-watermark/);
    assert.match(String(siblingBox.validationError || ''), /No timestamp watermark/i);

    // Verify Tier 5 (_needs_review) and unrelated unmarked photo rejection
    const b3Photo = storage.getBatchById('b3').photos[0];
    assert.equal(b3Photo.validationStatus, 'needs_review');
    assert.equal(b3Photo.validatedFolder, '_needs_review');

    const b4Photo = storage.getBatchById('b4').photos[0];
    assert.equal(b4Photo.validationStatus, 'rejected');

    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
});

test('findBatchKopdesReference skips _needs_review and _rejected folders and returns valid #01 reference', () => {
    const fakeStorage = {
        getBatchById: (id) =>
            id === 'b-ref'
                ? {
                      photos: [
                          {
                              filename: '001_rej.jpg',
                              sopCategory: '01_lokasi_kopdes',
                              validationStatus: 'validated',
                              validatedFolder: REJECTED_FOLDER_KEY,
                          },
                          {
                              filename: '002_rev.jpg',
                              sopCategory: '01_lokasi_kopdes',
                              validationStatus: 'validated',
                              validatedFolder: NEEDS_REVIEW_FOLDER,
                          },
                          {
                              filename: '003_ok.jpg',
                              sopCategory: '01_lokasi_kopdes',
                              validationStatus: 'validated',
                              validatedFolder: 'KDKMP_TINANGGEA_IWOIMENDORO',
                              district: 'Tinanggea',
                              village: 'Iwoi Mendoro',
                              regency: 'Konawe Selatan',
                              province: 'Sulawesi Tenggara',
                              photoLat: -4.35,
                              photoLng: 122.21,
                          },
                      ],
                  }
                : null,
    };

    const ref = findBatchKopdesReference(fakeStorage, 'b-ref');
    assert.ok(ref);
    assert.equal(ref.folderName, 'KDKMP_TINANGGEA_IWOIMENDORO');
    assert.equal(ref.sourceFilename, '003_ok.jpg');
    assert.equal(findBatchKopdesReference(fakeStorage, 'b-ref', { excludeFilename: '003_ok.jpg' }), null);
});
