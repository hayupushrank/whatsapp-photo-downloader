const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const { parseWatermarkMetadata } = require('../src/services/photoValidator');
const { NON_SOP_CATEGORY_ID } = require('../src/services/sopCriteria');
const { SopPhotoClassifier } = require('../src/services/sopVisionClassifier');
const { WatcherController, createApp } = require('../server');
const {
    makeTempDir,
    startTestServer,
    httpGetJson,
    httpPostJson,
} = require('./helpers');

function createMockEmbedder(vecByTag) {
    return {
        getStatus() {
            return { modelId: 'mock-clip', ready: true, loading: false, lastError: null };
        },
        async ensureReady() {
            return true;
        },
        async embedTexts(texts) {
            return texts.map((t) => {
                const lower = String(t).toLowerCase();
                if (lower.includes('pickup truck') || lower.includes('delivery truck')) return [1, 0, 0, 0];
                if (lower.includes('berita acara') || lower.includes('paper shipping form')) return [0, 1, 0, 0];
                if (lower.includes('screenshot') || lower.includes('selfie')) return [0, 0, 1, 0];
                return [0, 0, 0, 1];
            });
        },
        async embedImageBuffer(buf) {
            const text = buf.toString('utf8');
            for (const [tag, vec] of Object.entries(vecByTag)) {
                if (text.includes(tag)) return vec;
            }
            return [0, 0, 0, 1];
        },
    };
}

test('Inspector API: queue filters, approve/rescue, Doc-1 override, reject, reanalyze, bulk & dry-run local tester', async () => {
    const tmpDir = await makeTempDir('wa-inspector-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath);

    const vecByTag = {
        'tag:truck': [0.98, 0.02, 0.01, 0.01],
        'tag:bapb': [0.02, 0.97, 0.01, 0.01],
        'tag:selfie': [0.01, 0.01, 0.98, 0.01],
    };

    const mockOcrEngine = {
        async extractWatermark(buf) {
            const txt = buf.toString('utf8');
            if (txt.includes('tag:truck')) {
                return parseWatermarkMetadata(
                    'AUCMA\n22 Des 2026 15:47:20 WIB\nGPS -6.660580, 108.376854\nAkurasi 25 m'
                );
            }
            if (txt.includes('tag:bapb')) {
                return parseWatermarkMetadata(
                    'AUCMA\n22 Des 2026 15:54:11 WIB\nGPS -6.660580, 108.376854\nBERITA ACARA PENERIMAAN BARANG'
                );
            }
            if (txt.includes('tag:selfie')) {
                return parseWatermarkMetadata('Random lunch selfie without date');
            }
            return parseWatermarkMetadata('');
        },
    };

    let geocodeCalls = 0;
    const mockGeocodeFn = async ({ lat, lng }) => {
        geocodeCalls += 1;
        return {
            lat,
            lng,
            district: 'Ciwaringin',
            village: 'Gintungkidul',
            regency: 'Cirebon',
            province: 'Jawa Barat',
            provider: 'mock-geo',
            fromCache: false,
        };
    };

    const mockGeminiClassify = async (buf, _mime, _key, _instr, { auditDocument }) => {
        const txt = buf.toString('utf8');
        if (txt.includes('tag:selfie')) {
            return {
                matchesSop: false,
                categoryId: NON_SOP_CATEGORY_ID,
                confidence: 0.96,
                reason: 'Casual selfie without camera timestamp watermark',
                hasTimestampWatermark: false,
                captureTimestamp: null,
                docAudit: null,
            };
        }
        if (auditDocument && txt.includes('tag:bapb')) {
            return {
                matchesSop: true,
                categoryId: '08_dokumen_bapb_surat_jalan',
                confidence: 0.95,
                reason: 'BAPB Page 2 missing second stamp',
                hasTimestampWatermark: true,
                captureTimestamp: '22 Des 2026 15:54:11 WIB',
                docAudit: {
                    docType: 'BAPB_P2',
                    hasSignatures: true,
                    stampCount: 1,
                    stampOverlapsSignature: false,
                    dateFilled: true,
                    hasScribbles: false,
                    compliant: false,
                    issues: ['Only 1 stamp detected on BAPB Page 2 (minimum 2 required).'],
                },
            };
        }
        return null;
    };

    const sopClassifier = new SopPhotoClassifier({
        storage,
        ocrEngine: mockOcrEngine,
        embedder: createMockEmbedder(vecByTag),
        geminiClassifyFn: mockGeminiClassify,
    });

    const controller = new WatcherController({
        storage,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
        ocrEngine: mockOcrEngine,
        geocodeFn: mockGeocodeFn,
        sopClassifier,
    });

    await controller.init();
    await storage.updateSettings({
        driveSyncFolder: syncDir,
        groups: [{ id: 'g1', name: 'Delivery Cirebon', enabled: true, outputFolder: '' }],
        validation: {
            folderTemplate: 'KDKMP_{district}_{village}',
            requireTimestampWatermark: true,
            geminiApiKey: 'mock-key',
        },
        sopFilter: {
            enabled: true,
            useLocalModel: true,
            useGeminiFallback: true,
            auditDocumentCompliance: true,
            autoDistillFromGemini: false,
        },
    });

    // Seed 3 photos in one batch:
    // 1) photo_pending.jpg (pending)
    // 2) photo_bapb.jpg (validated with Doc-1 warning)
    // 3) photo_rejected.jpg (rejected -> physically in rejected/)
    const batchFolder = '2026-12-22_628131003719_KDKMP_Gintungkidul_Ciwaringin';
    const batchDir = path.join(syncDir, batchFolder);
    const rejectedDir = path.join(syncDir, 'rejected', batchFolder);
    const validatedDir = path.join(syncDir, 'validated', 'KDKMP_Ciwaringin_Gintungkidul');
    await fsp.mkdir(batchDir, { recursive: true });
    await fsp.mkdir(rejectedDir, { recursive: true });
    await fsp.mkdir(validatedDir, { recursive: true });

    const p1Path = path.join(batchDir, '001_truck.jpg');
    const p2Path = path.join(batchDir, '002_bapb.jpg');
    const p2ValPath = path.join(validatedDir, '002_bapb.jpg');
    const p3RejPath = path.join(rejectedDir, '003_rejected.jpg');

    await fsp.writeFile(p1Path, Buffer.from('JPEGDATA tag:truck'));
    await fsp.writeFile(p2Path, Buffer.from('JPEGDATA tag:bapb'));
    await fsp.writeFile(p2ValPath, Buffer.from('JPEGDATA tag:bapb'));
    await fsp.writeFile(p3RejPath, Buffer.from('JPEGDATA tag:truck rescued'));

    const batch = {
        batchId: 'batch-insp-1',
        folderName: batchFolder,
        groupName: 'Delivery Cirebon',
        outputRoot: syncDir,
        sender: '+62 813-1003-719',
        anchorKey: 'KDKMP_Gintungkidul_Ciwaringin',
        photoCount: 3,
        firstTimestamp: '2026-12-22T08:47:20.000Z',
        lastTimestamp: '2026-12-22T08:54:11.000Z',
        status: 'Done',
        photos: [
            {
                batch: batchFolder,
                filename: '001_truck.jpg',
                filePath: p1Path,
                sender: '+62 813-1003-719',
                senderName: 'SS',
                senderNumber: '+62 813-1003-719',
                timestamp: '2026-12-22T08:47:20.000Z',
                downloadedAt: '2026-12-22T08:48:00.000Z',
                caption: 'KDKMP_Gintungkidul_Ciwaringin',
                sha256: 'hash-1',
                validationStatus: 'pending',
            },
            {
                batch: batchFolder,
                filename: '002_bapb.jpg',
                filePath: p2Path,
                sender: '+62 813-1003-719',
                senderName: 'SS',
                senderNumber: '+62 813-1003-719',
                timestamp: '2026-12-22T08:50:00.000Z',
                downloadedAt: '2026-12-22T08:51:00.000Z',
                caption: 'KDKMP_Gintungkidul_Ciwaringin',
                sha256: 'hash-2',
                validationStatus: 'validated',
                validatedAt: '2026-12-22T08:52:00.000Z',
                validatedFolder: 'KDKMP_Ciwaringin_Gintungkidul',
                validatedFilePath: p2ValPath,
                district: 'Ciwaringin',
                village: 'Gintungkidul',
                photoLat: -6.66058,
                photoLng: 108.376854,
                sopCategory: '08_dokumen_bapb_surat_jalan',
                sopConfidence: 0.95,
                sopSource: 'gemini-vision',
                docAudit: {
                    docType: 'BAPB_P2',
                    hasSignatures: true,
                    stampCount: 1,
                    stampOverlapsSignature: false,
                    dateFilled: true,
                    hasScribbles: false,
                    compliant: false,
                    issues: ['Only 1 stamp detected on BAPB Page 2 (minimum 2 required).'],
                },
            },
            {
                batch: batchFolder,
                filename: '003_rejected.jpg',
                filePath: p3RejPath,
                sender: '+62 813-1003-719',
                senderName: 'SS',
                senderNumber: '+62 813-1003-719',
                timestamp: '2026-12-22T08:54:11.000Z',
                downloadedAt: '2026-12-22T08:55:00.000Z',
                caption: 'KDKMP_Gintungkidul_Ciwaringin',
                sha256: 'hash-3',
                validationStatus: 'rejected',
                validatedAt: '2026-12-22T08:56:00.000Z',
                validatedFolder: '_rejected',
                validatedFilePath: p3RejPath,
                sopCategory: NON_SOP_CATEGORY_ID,
                validationError: 'False positive rejection',
            },
        ],
    };
    storage.state.batches = [batch];
    storage._syncAllToDb();

    const app = createApp(controller);
    const { port, close } = await startTestServer(app);

    try {
        // 1. GET /api/inspector/photos filters + live counts
        const allRes = await httpGetJson(port, '/api/inspector/photos');
        assert.equal(allRes.status, 200);
        assert.equal(allRes.json.total, 3);
        assert.equal(allRes.json.counts.all, 3);
        assert.equal(allRes.json.counts.pending, 1);
        assert.equal(allRes.json.counts.validated, 1);
        assert.equal(allRes.json.counts.rejected, 1);
        assert.equal(allRes.json.counts.doc_warnings, 1);
        assert.equal(allRes.json.counts.unreviewed, 3);
        assert.ok(allRes.json.photos.every((p) => p.imageUrl.startsWith('/api/')));

        const warnRes = await httpGetJson(port, '/api/inspector/photos?status=doc_warnings');
        assert.equal(warnRes.json.photos.length, 1);
        assert.equal(warnRes.json.photos[0].filename, '002_bapb.jpg');
        assert.equal(warnRes.json.counts.all, 3); // Counts stay scoped accurately

        // Multi-status checklist union query (comma-separated)
        const multiRes = await httpGetJson(port, '/api/inspector/photos?status=pending,rejected');
        assert.equal(multiRes.status, 200);
        assert.equal(multiRes.json.total, 2);
        assert.deepEqual(
            multiRes.json.photos.map((p) => p.filename).sort(),
            ['001_truck.jpg', '003_rejected.jpg']
        );
        assert.equal(multiRes.json.counts.all, 3);

        const multiDocRes = await httpGetJson(port, '/api/inspector/photos?status=pending,doc_warnings');
        assert.equal(multiDocRes.status, 200);
        assert.equal(multiDocRes.json.total, 2);
        assert.deepEqual(
            multiDocRes.json.photos.map((p) => p.filename).sort(),
            ['001_truck.jpg', '002_bapb.jpg']
        );

        const searchRes = await httpGetJson(port, '/api/inspector/photos?search=truck');
        assert.equal(searchRes.json.photos.length, 1);
        assert.equal(searchRes.json.photos[0].filename, '001_truck.jpg');

        // 2. POST /api/inspector/photos/reanalyze (single photo OCR + Geocode + SOP without moving file)
        const reRes = await httpPostJson(port, '/api/inspector/photos/reanalyze', {
            batchId: 'batch-insp-1',
            filename: '001_truck.jpg',
        });
        assert.equal(reRes.status, 200);
        assert.equal(reRes.json.ok, true);
        assert.equal(reRes.json.photo.district, 'Ciwaringin');
        assert.equal(reRes.json.photo.village, 'Gintungkidul');
        assert.equal(reRes.json.photo.sopCategory, '02_kendaraan_tiba');
        assert.equal(reRes.json.photo.validationStatus, 'pending'); // Not moved yet
        assert.ok(reRes.json.photo.ocrText.includes('22 Des 2026'));

        // 3. POST /api/inspector/photos/decision (APPROVE rescuing rejected photo + audit note + retrain CLIP)
        const approveRes = await httpPostJson(port, '/api/inspector/photos/decision', {
            batchId: 'batch-insp-1',
            filename: '003_rejected.jpg',
            action: 'approve',
            district: 'Ciwaringin',
            village: 'Gintungkidul',
            sopCategory: '02_kendaraan_tiba',
            reviewNote: 'Verified truck photo in inspector',
            trainModel: true,
        });
        assert.equal(approveRes.status, 200);
        assert.equal(approveRes.json.ok, true);
        assert.equal(approveRes.json.validatedFolder, 'KDKMP_Ciwaringin_Gintungkidul');
        assert.equal(approveRes.json.trained, true);
        assert.ok(approveRes.json.photo.reviewedAt);
        assert.equal(approveRes.json.photo.reviewNote, 'Verified truck photo in inspector');
        assert.equal(fs.existsSync(p3RejPath), false); // Rescued out of rejected/
        assert.equal(fs.existsSync(path.join(batchDir, '003_rejected.jpg')), true);
        // Auto-renamed in validated/ based on SOP category #02
        const expectedRenamedP3 = path.join(validatedDir, '02_Kendaraan_Tiba_01.jpg');
        assert.equal(fs.existsSync(expectedRenamedP3), true);
        assert.equal(path.basename(approveRes.json.photo.validatedFilePath), '02_Kendaraan_Tiba_01.jpg');

        // Verify manifest.json includes reviewedAt, reviewNote, and SOP-renamed filename alongside originalFilename
        const manifest = JSON.parse(await fsp.readFile(path.join(validatedDir, 'manifest.json'), 'utf8'));
        const manifestEntry = manifest.photos.find((p) => p.originalFilename === '003_rejected.jpg');
        assert.ok(manifestEntry);
        assert.equal(manifestEntry.filename, '02_Kendaraan_Tiba_01.jpg');
        assert.ok(manifestEntry.reviewedAt);
        assert.equal(manifestEntry.reviewNote, 'Verified truck photo in inspector');

        // 4. Approve BAPB with Document 1 compliance override (clearing the warning + renaming old 002_bapb.jpg -> 08_Dokumen_BAPB_Surat_Jalan_01.jpg!)
        const docFixRes = await httpPostJson(port, '/api/inspector/photos/decision', {
            batchId: 'batch-insp-1',
            filename: '002_bapb.jpg',
            action: 'approve',
            sopCategory: '08_dokumen_bapb_surat_jalan',
            reviewNote: 'Confirmed 2 wet stamps visible on zoom',
            docAuditOverride: {
                docType: 'BAPB_P2',
                hasSignatures: true,
                dateFilled: true,
                stampCount: 2,
                stampOverlapsSignature: false,
                hasScribbles: false,
            },
        });
        assert.equal(docFixRes.status, 200);
        assert.equal(docFixRes.json.photo.docAudit.compliant, true);
        assert.equal(docFixRes.json.photo.docAudit.issues.length, 0);
        assert.equal(path.basename(docFixRes.json.photo.validatedFilePath), '08_Dokumen_BAPB_Surat_Jalan_01.jpg');
        assert.equal(fs.existsSync(path.join(validatedDir, '08_Dokumen_BAPB_Surat_Jalan_01.jpg')), true);
        assert.equal(fs.existsSync(path.join(validatedDir, '002_bapb.jpg')), false); // Old un-renamed file cleaned up

        const afterFixWarn = await httpGetJson(port, '/api/inspector/photos?status=doc_warnings');
        assert.equal(afterFixWarn.json.total, 0);

        // 5. Reject a previously validated photo -> moves to rejected/ and removes stale auto-renamed validated copy
        const rejRes = await httpPostJson(port, '/api/inspector/photos/decision', {
            batchId: 'batch-insp-1',
            filename: '003_rejected.jpg',
            action: 'reject',
            reviewNote: 'Blurry license plate',
        });
        assert.equal(rejRes.status, 200);
        assert.equal(rejRes.json.photo.validationStatus, 'rejected');
        assert.equal(fs.existsSync(expectedRenamedP3), false);
        assert.equal(fs.existsSync(path.join(rejectedDir, '003_rejected.jpg')), true);

        // 6. Bulk reclassify SOP on pending photo (updates SOP without moving file)
        const bulkReclassRes = await httpPostJson(port, '/api/inspector/photos/bulk', {
            action: 'reclassify',
            reclassifyPending: true,
        });
        assert.equal(bulkReclassRes.status, 200);
        assert.equal(bulkReclassRes.json.succeeded, 1);
        assert.equal(bulkReclassRes.json.failed, 0);

        // 7. Bulk action: bulk approve pending truck photo (now has district/village & sopCategory from step 2)
        const bulkRes = await httpPostJson(port, '/api/inspector/photos/bulk', {
            action: 'approve',
            items: [{ batchId: 'batch-insp-1', filename: '001_truck.jpg' }],
            reviewNote: 'Bulk approved',
        });
        assert.equal(bulkRes.status, 200);
        assert.equal(bulkRes.json.succeeded, 1);
        assert.equal(bulkRes.json.failed, 0);
        assert.equal(fs.existsSync(path.join(validatedDir, '02_Kendaraan_Tiba_01.jpg')), true);

        // 7. POST /api/inspector/test-local pure in-memory dry-run (must NOT touch SQLite or disk!)
        const samplesBefore = storage.getSopTrainingSamples().length;
        const photosBefore = storage.getInspectorPhotos({}).total;
        const geocodeCallsBefore = geocodeCalls;

        const dryPayload = Buffer.from('JPEGDATA tag:bapb dryrun').toString('base64');
        const dryRes = await httpPostJson(port, '/api/inspector/test-local', {
            imageBase64: `data:image/jpeg;base64,${dryPayload}`,
            filename: 'field_bapb_test.jpg',
        });
        assert.equal(dryRes.status, 200);
        assert.equal(dryRes.json.dryRun, true);
        assert.equal(dryRes.json.overallVerdict, 'validated');
        assert.equal(dryRes.json.hasTimestampWatermark, true);
        assert.equal(dryRes.json.location.predictedFolder, 'KDKMP_Ciwaringin_Gintungkidul');
        assert.equal(dryRes.json.sop.categoryId, '08_dokumen_bapb_surat_jalan');
        assert.equal(dryRes.json.sop.docAudit.compliant, false);
        assert.ok(geocodeCalls > geocodeCallsBefore);

        // Dry-run selfie without timestamp -> predicted rejected
        const drySelfie = await httpPostJson(port, '/api/inspector/test-local', {
            imageBase64: Buffer.from('JPEGDATA tag:selfie').toString('base64'),
            filename: 'selfie.jpg',
        });
        assert.equal(drySelfie.status, 200);
        assert.equal(drySelfie.json.overallVerdict, 'rejected');
        assert.equal(drySelfie.json.hasTimestampWatermark, false);

        // Assert zero SQLite mutations from dry-run tests
        assert.equal(storage.getSopTrainingSamples().length, samplesBefore);
        assert.equal(storage.getInspectorPhotos({}).total, photosBefore);
    } finally {
        await close();
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});
