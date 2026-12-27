const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { resolveGroupOutputFolder } = require('../src/services/batcher');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const { parseWatermarkMetadata } = require('../src/services/photoValidator');
const {
    NON_SOP_CATEGORY_ID,
    DEFAULT_SOP_CATEGORIES,
    matchOcrSopShortcut,
    computeFolderSopChecklist,
    buildGeminiSopPrompt,
} = require('../src/services/sopCriteria');
const {
    TrainablePrototypeHead,
    SopPhotoClassifier,
} = require('../src/services/sopVisionClassifier');
const { WatcherController, createApp } = require('../server');
const {
    makeTempDir,
    startTestServer,
    httpGetJson,
    httpPostJson,
    httpDeleteJson,
} = require('./helpers');

test('sopCriteria: 15 SOP categories (34 required photos), OCR shortcuts (SD-616AIC, SC-469AI, BAPB/DN, 3-ply), and checklist', () => {
    assert.equal(DEFAULT_SOP_CATEGORIES.length, 15);
    const totalExpectedSum = DEFAULT_SOP_CATEGORIES.reduce(
        (acc, c) => acc + (c.conditional ? 0 : (c.minExpectedCount || 0)),
        0
    );
    assert.equal(totalExpectedSum, 34);

    assert.equal(
        matchOcrSopShortcut('78184-10\nSD-616AIC\n1257 6010 0001 009P 0299')?.categoryId,
        '05_label_freezer_sd616aic'
    );
    assert.equal(
        matchOcrSopShortcut('78185-10\nSC-469AI\nSC-469AI-00903-CartonBox')?.categoryId,
        '06_label_showcase_sc469ai'
    );
    assert.equal(
        matchOcrSopShortcut('PT Agrinas Pangan Nusantara\nBERITA ACARA PENERIMAAN BARANG')?.categoryId,
        '08_dokumen_bapb_surat_jalan'
    );
    assert.equal(
        matchOcrSopShortcut('PT. WIBOWO LINTAS LOGISTIK\nDELIVERY NOTE\nWILOG')?.categoryId,
        '08_dokumen_bapb_surat_jalan'
    );
    assert.equal(
        matchOcrSopShortcut('SURAT JALAN AUCMA\nDO-261103-0063')?.categoryId,
        '08_dokumen_bapb_surat_jalan'
    );
    assert.equal(
        matchOcrSopShortcut('LEMBAR INI UNTUK KDMP\nRANGKAP 1 DARI 3')?.categoryId,
        '15_rangkap_dokumen_3_ply'
    );
    assert.equal(
        matchOcrSopShortcut('KOP\nDES\nKEL\nMERAH PUTIH\nKOPERASI\nMERAH PUTIH\nKEL ANAWAI')?.categoryId,
        '01_lokasi_kopdes'
    );
    assert.equal(
        matchOcrSopShortcut('Dibuat Oleh / Sheet Made By : Fredo\nEkspedisi / Logistics : WILOG')?.categoryId,
        '08_dokumen_bapb_surat_jalan'
    );
    // Official document mentioning Koperasi Merah Putih must stay #08, never #01!
    assert.equal(
        matchOcrSopShortcut('BERITA ACARA PENERIMAAN BARANG\nKOPERASI MERAH PUTIH KEL ANAWAI')?.categoryId,
        '08_dokumen_bapb_surat_jalan'
    );
    assert.equal(matchOcrSopShortcut('Random lunch selfie text'), null);

    const prompt = buildGeminiSopPrompt(undefined, { auditDocument: true });
    assert.ok(prompt.includes('08_dokumen_bapb_surat_jalan'));
    assert.ok(prompt.includes('15_rangkap_dokumen_3_ply'));
    assert.ok(prompt.includes('stampOverlapsSignature'));

    const checklist = computeFolderSopChecklist([
        { filename: '001.jpg', sopCategory: '01_lokasi_kopdes' },
        { filename: '002.jpg', sopCategory: '02_kendaraan_tiba' },
        { filename: '003.jpg', sopCategory: '05_label_freezer_sd616aic' }, // partial (1/4)
        {
            filename: '004.jpg',
            sopCategory: '08_dokumen_bapb_surat_jalan',
            docAudit: { docType: 'BAPB_P2', compliant: false, issues: ['Only 1 stamp detected (minimum 2 required).'] },
        },
        { filename: '005.jpg', validationStatus: 'rejected', sopCategory: NON_SOP_CATEGORY_ID },
    ]);
    assert.equal(checklist.totalRequiredCategories, 14); // 15 minus conditional #15 3-ply copy strip
    assert.equal(checklist.totalRequiredPhotos, 34);
    assert.equal(checklist.completedRequiredPhotos, 4); // 1 (#01) + 1 (#02) + 1 (#05) + 1 (#08)
    assert.equal(checklist.photoCompletenessPct, Math.round((4 / 34) * 100));
    assert.equal(checklist.completedRequired, 2); // #01 & #02 met
    assert.equal(checklist.classifiedCount, 4);
    assert.equal(checklist.rejectedCount, 1);
    assert.equal(checklist.docAuditWarnings.length, 1);
    assert.ok(checklist.missingCategories.some((m) => m.id === '05_label_freezer_sd616aic'));
});

test('TrainablePrototypeHead: zero-shot + few-shot retraining improves class prediction', () => {
    const head = new TrainablePrototypeHead();
    const zeroMap = new Map([
        ['02_kendaraan_tiba', [[1, 0, 0, 0]]],
        ['10_unit_terpasang', [[0, 1, 0, 0]]],
        [NON_SOP_CATEGORY_ID, [[0, 0, 1, 0]]],
    ]);
    head.setZeroShotPrototypes(zeroMap);

    // Zero-shot prediction for a truck-like vector
    const p1 = head.predict([0.95, 0.05, 0.05, 0]);
    assert.equal(p1.topCategoryId, '02_kendaraan_tiba');
    assert.equal(p1.usedTrainedWeights, false);

    // Retrain with user-labeled visual samples for #13 electrical setup (dimension 3)
    const trainRes = head.retrainFromSamples([
        { categoryId: '13_instalasi_listrik', embedding: [0, 0, 0, 1] },
        { categoryId: '13_instalasi_listrik', embedding: [0.05, 0, 0, 0.99] },
    ]);
    assert.equal(trainRes.totalSamples, 2);
    assert.equal(trainRes.trainedCategories, 1);

    const p2 = head.predict([0.05, 0.05, 0.05, 0.98]);
    assert.equal(p2.topCategoryId, '13_instalasi_listrik');
    assert.equal(p2.usedTrainedWeights, true);
    assert.ok(p2.confidence > 0.7);

    // Modality-gap regression: 10 trained image samples on ONLY #01_lokasi_kopdes must NEVER hijack
    // an unrelated #12 showcase interior photo whose image-to-image similarity is ~0.62 (vs text sim ~0.31)
    const gapHead = new TrainablePrototypeHead();
    gapHead.setZeroShotPrototypes(
        new Map([
            ['01_lokasi_kopdes', [[0.22, 0.975, 0, 0]]],
            ['12_interior_kelengkapan', [[0.32, 0, 0.947, 0]]],
            [NON_SOP_CATEGORY_ID, [[0.10, 0, 0, 0.995]]],
        ])
    );
    // 10 trained #01 image embeddings centered near [0.62, 0.784, 0, 0]
    const kopdesSamples = Array.from({ length: 10 }, () => ({
        categoryId: '01_lokasi_kopdes',
        embedding: [0.62, 0.784, 0, 0],
    }));
    gapHead.retrainFromSamples(kopdesSamples);

    // Unrelated #12 showcase photo: cos(img, text_#12) ≈ 0.32, cos(img, text_#01) ≈ 0.22, cos(img, trained_#01) ≈ 0.62
    const showcasePred = gapHead.predict([1, 0, 0, 0]);
    assert.equal(showcasePred.topCategoryId, '12_interior_kelengkapan');

    // Genuine #01 Kopdes front photo (close to trained_#01, trainSim ≈ 0.99): wins #01_lokasi_kopdes cleanly!
    const realKopdesPred = gapHead.predict([0.62, 0.784, 0, 0]);
    assert.equal(realKopdesPred.topCategoryId, '01_lokasi_kopdes');
});

test('Hybrid SOP Pre-Save Gate + Document 1 Audit + Rescue/Retrain API + Folder Training', async () => {
    const tmpDir = await makeTempDir('wa-sop-pipeline-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath, { sopSeedFilePath: null });

    // Deterministic synthetic embeddings by payload name
    const vecByPayload = {
        'truck-valid': [0.98, 0.02, 0.01, 0.01],
        'non-sop-meme': [0.01, 0.01, 0.98, 0.01],
        'bapb-incomplete': [0.02, 0.96, 0.01, 0.01],
        'no-timestamp-photo': [0.95, 0.02, 0.02, 0.01],
        'borderline-offline': [0.34, 0.335, 0.338, 0.01],
    };

    const mockEmbedder = {
        getStatus: () => ({ modelId: 'mock-clip', ready: true, loading: false, lastError: null }),
        ensureReady: async () => true,
        embedTexts: async (texts) =>
            texts.map((t) => {
                if (/truck|van|pickup/i.test(t)) return [1, 0, 0, 0];
                if (/Berita Acara|Delivery Note|paper/i.test(t)) return [0, 1, 0, 0];
                if (/screenshot|selfie|meme|pocket/i.test(t)) return [0, 0, 1, 0];
                return [0, 0, 0, 1];
            }),
        embedImageBuffer: async (buf) => {
            const key = buf.toString('utf8');
            return vecByPayload[key] || [0, 0, 0, 1];
        },
    };

    const mockOcrEngine = {
        extractWatermark: async (buf) => {
            const key = buf.toString('utf8');
            if (key === 'no-timestamp-photo') {
                return parseWatermarkMetadata('random photo without any date or timestamp');
            }
            if (key === 'bapb-incomplete') {
                return parseWatermarkMetadata(
                    '03 Nov 2026 - 12:02:31 WIB\nGPS: -6.084998, 106.328027\nBERITA ACARA PENERIMAAN BARANG'
                );
            }
            return parseWatermarkMetadata('03 Nov 2026 - 08:40:08 WIB\nGPS: -6.189705, 106.166013');
        },
        terminate: async () => {},
    };

    let geminiCalls = 0;
    const mockGeminiClassify = async (buf) => {
        geminiCalls += 1;
        const key = buf.toString('utf8');
        if (key === 'bapb-incomplete') {
            return {
                matchesSop: true,
                categoryId: '08_dokumen_bapb_surat_jalan',
                confidence: 0.95,
                reason: 'BAPB Page 2 with missing Desa stamp',
                hasTimestampWatermark: true,
                captureTimestamp: '03 Nov 2026 12:02:31 WIB',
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
        return {
            matchesSop: false,
            categoryId: NON_SOP_CATEGORY_ID,
            confidence: 0.92,
            reason: 'No timestamp watermark visible',
            hasTimestampWatermark: false,
            captureTimestamp: null,
            docAudit: null,
        };
    };

    const sopClassifier = new SopPhotoClassifier({
        storage,
        ocrEngine: mockOcrEngine,
        embedder: mockEmbedder,
        geminiClassifyFn: mockGeminiClassify,
    });

    const mockExtractor = {
        isOpen: () => true,
        extractPhotoByMessageId: async (id) => ({
            buffer: Buffer.from(id),
            mimeType: 'image/jpeg',
            originalFilename: null,
            isThumbnailFallback: false,
        }),
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
        ocrEngine: mockOcrEngine,
        sopClassifier,
    });

    await controller.init();
    await storage.updateSettings({
        groupName: 'Delivery KSM cirebon',
        driveSyncFolder: syncDir,
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        validation: { geminiApiKey: 'test-gemini-key', requireTimestampWatermark: true },
        sopFilter: {
            enabled: true,
            useLocalModel: true,
            useGeminiFallback: true,
            auditDocumentCompliance: true,
            autoDistillFromGemini: true,
            confidenceThreshold: 0.58,
        },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const settings = storage.getSettings();
    const groupDir = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const uploader = new LocalDriveSyncUploader(groupDir);
    const ts = new Date(2026, 11, 27, 8, 30, 0).toISOString();
    const groupCtx = { groupName: settings.groups[0].name, outputRoot: groupDir };

    // 1. Confident local CLIP match (#02 truck) -> accepted WITHOUT calling Gemini!
    const rTruck = await controller._processSinglePhotoMessage(
        { messageId: 'truck-valid', sender: 'Driver', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_TEST' },
        uploader, settings, () => false, groupCtx
    );
    assert.equal(rTruck.ok, true);
    assert.equal(rTruck.saved, true);
    assert.equal(rTruck.sopCategory, '02_kendaraan_tiba');
    assert.equal(geminiCalls, 0);

    // 2. Confident non-SOP visual photo -> quarantined directly to rejected/ (NEVER written to output_batches/<group>/<batch>!)
    const rMeme = await controller._processSinglePhotoMessage(
        { messageId: 'non-sop-meme', sender: 'Driver', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_TEST' },
        uploader, settings, () => false, groupCtx
    );
    assert.equal(rMeme.ok, true);
    assert.equal(rMeme.saved, false);
    assert.equal(rMeme.quarantinedSop, true);
    assert.equal(rMeme.sopCategory, NON_SOP_CATEGORY_ID);
    const batchFolder = storage.getBatchById(rTruck.batchId).folderName;
    assert.equal(fs.existsSync(path.join(groupDir, batchFolder, rMeme.filename)), false);
    assert.equal(fs.existsSync(path.join(storage.resolveRejectedRootDir(), batchFolder, rMeme.filename)), true);

    // 3. Missing timestamp watermark -> rejected & quarantined to rejected/
    const rNoTs = await controller._processSinglePhotoMessage(
        { messageId: 'no-timestamp-photo', sender: 'Driver', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_TEST' },
        uploader, settings, () => false, groupCtx
    );
    assert.equal(rNoTs.quarantinedSop, true);
    assert.equal(storage.hasProcessedMessage('no-timestamp-photo'), true);

    // 4. Category #08 BAPB document -> accepted AND escalated to Gemini for Document 1 audit + auto-distilled!
    const rBapb = await controller._processSinglePhotoMessage(
        { messageId: 'bapb-incomplete', sender: 'Driver', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_TEST' },
        uploader, settings, () => false, groupCtx
    );
    assert.equal(rBapb.saved, true);
    assert.equal(rBapb.sopCategory, '08_dokumen_bapb_surat_jalan');
    assert.equal(rBapb.docAudit.compliant, false);
    assert.equal(rBapb.docAudit.stampCount, 1);
    assert.equal(storage.getSopTrainingCounts()['08_dokumen_bapb_surat_jalan'], 1); // auto-distilled!

    // 5. Borderline photo WITH timestamp watermark when offline (no Gemini key) -> kept as needs_review!
    await storage.updateSettings({ validation: { geminiApiKey: '' } });
    const offlineSettings = storage.getSettings();
    const rBorder = await controller._processSinglePhotoMessage(
        { messageId: 'borderline-offline', sender: 'Driver', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_TEST' },
        uploader, offlineSettings, () => false, groupCtx
    );
    assert.equal(rBorder.saved, true);
    const borderPhoto = storage.getBatchById(rBorder.batchId).photos.find((p) => p.filename === rBorder.filename);
    assert.equal(borderPhoto.validationStatus, 'needs_review');

    // 6. HTTP SOP API: /api/sop/spec, /api/sop/label (rescue rejected photo + retrain), /api/sop/train-folder, DELETE training-samples
    const srv = await startTestServer(createApp(controller));
    try {
        const specRes = await httpGetJson(srv.port, '/api/sop/spec');
        assert.equal(specRes.status, 200);
        assert.equal(specRes.json.categories.length, 15);
        assert.equal(specRes.json.modelStatus.totalTrainedSamples, 1);

        // Rescue rMeme from rejected/ -> #01 Kopdes Front & train local model
        const rescueRes = await httpPostJson(srv.port, '/api/sop/label', {
            batchId: rMeme.batchId,
            filename: rMeme.filename,
            categoryId: '01_lokasi_kopdes',
            trainModel: true,
        });
        assert.equal(rescueRes.status, 200);
        assert.equal(rescueRes.json.rescued, true);
        assert.equal(rescueRes.json.trained, true);
        assert.equal(fs.existsSync(path.join(groupDir, batchFolder, rMeme.filename)), true);
        assert.equal(fs.existsSync(path.join(storage.resolveRejectedRootDir(), batchFolder, rMeme.filename)), false);

        // Train from sample directory (<dir>/01/*.jpg)
        const trainDir = path.join(tmpDir, 'train_samples');
        await fsp.mkdir(path.join(trainDir, '01'), { recursive: true });
        await fsp.writeFile(path.join(trainDir, '01', 'kopdes_sample.jpg'), Buffer.from('truck-valid'));
        const folderTrainRes = await httpPostJson(srv.port, '/api/sop/train-folder', { folderPath: trainDir });
        assert.equal(folderTrainRes.status, 200);
        assert.equal(folderTrainRes.json.importedCount, 1);

        // Checklist endpoint returns 14-item SOP completeness & Doc-1 warnings
        const checkRes = await httpGetJson(srv.port, '/api/sop/checklist');
        assert.equal(checkRes.status, 200);
        assert.equal(checkRes.json.batches.length, 1);
        assert.equal(checkRes.json.batches[0].checklist.docAuditWarnings.length, 1);

        // Reset training samples
        const clearRes = await httpDeleteJson(srv.port, '/api/sop/training-samples');
        assert.equal(clearRes.status, 200);
        assert.equal(clearRes.json.removedCount, 3);
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('PDF sample extractor: visual y/x page sorting, 37-slot spec, and flat-folder manifest training', async () => {
    const { PDF_SOP_SLOT_SPECS, parsePdfPageImages } = require('../scripts/extract-pdf-samples');
    const os = require('os');
    const zlib = require('zlib');

    // 1. Canonical 37-slot spec invariants (34 required #01-#14 + 3 optional #15; 34 unique trainEligible covering all 15 categories)
    assert.equal(PDF_SOP_SLOT_SPECS.length, 37);
    assert.equal(PDF_SOP_SLOT_SPECS.filter((s) => s.required).length, 34);
    assert.equal(PDF_SOP_SLOT_SPECS.filter((s) => !s.required).length, 3);
    assert.equal(PDF_SOP_SLOT_SPECS.filter((s) => s.trainEligible).length, 34);
    const trainedCats = new Set(PDF_SOP_SLOT_SPECS.filter((s) => s.trainEligible).map((s) => s.categoryId));
    assert.equal(trainedCats.size, 15);

    // 2. Synthetic PDF where ImageBottom (y=40) is emitted BEFORE ImageTop (y=420) — parser must return Top first!
    const fakeJpegBottom = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xbb, 0xbb, 0xff, 0xd9]);
    const fakeJpegTop = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xaa, 0xaa, 0xff, 0xd9]);
    const contentStream = zlib.deflateSync(
        Buffer.from('q 200 0 0 300 100 40 cm /ImageBottom Do Q\nq 200 0 0 300 100 420 cm /ImageTop Do Q\n', 'latin1')
    );

    const parts = [
        Buffer.from('%PDF-1.4\n', 'latin1'),
        Buffer.from('1 0 obj\n<< /Type /Pages /Kids [2 0 R] /Count 1 >>\nendobj\n', 'latin1'),
        Buffer.from(
            '2 0 obj\n<< /Type /Page /Parent 1 0 R /Contents 3 0 R /Resources << /XObject << /ImageBottom 4 0 R /ImageTop 5 0 R >> >> >>\nendobj\n',
            'latin1'
        ),
        Buffer.from(`3 0 obj\n<< /Length ${contentStream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
        contentStream,
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
        Buffer.from(
            `4 0 obj\n<< /Type /XObject /Subtype /Image /Width 10 /Height 10 /Filter /DCTDecode /Length ${fakeJpegBottom.length} >>\nstream\n`,
            'latin1'
        ),
        fakeJpegBottom,
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
        Buffer.from(
            `5 0 obj\n<< /Type /XObject /Subtype /Image /Width 10 /Height 10 /Filter /DCTDecode /Length ${fakeJpegTop.length} >>\nstream\n`,
            'latin1'
        ),
        fakeJpegTop,
        Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
    ];
    const syntheticPdf = Buffer.concat(parts);
    const pages = parsePdfPageImages(syntheticPdf);
    assert.equal(pages.length, 1);
    assert.equal(pages[0].images.length, 2);
    assert.equal(pages[0].images[0].name, 'ImageTop');
    assert.equal(pages[0].images[0].objId, '5');
    assert.deepEqual(pages[0].images[0].buffer, fakeJpegTop);
    assert.equal(pages[0].images[1].name, 'ImageBottom');
    assert.equal(pages[0].images[1].objId, '4');
    assert.deepEqual(pages[0].images[1].buffer, fakeJpegBottom);

    // 3. Flat-folder trainFromDirectory() honors manifest.json trainEligible:false and leading code prefixes
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-flat-train-test-'));
    const storage = new StateStorage(path.join(tmpDir, 'data', 'wa_foto.db'), { sopSeedFilePath: null });
    await storage.init();

    const flatDir = path.join(tmpDir, 'samples');
    await fsp.mkdir(flatDir, { recursive: true });
    await fsp.writeFile(path.join(flatDir, '01_Lokasi_Kopdes_01.jpg'), fakeJpegTop);
    await fsp.writeFile(path.join(flatDir, '11_Unit_Menyala_Suhu_01_Freezer1.jpg'), fakeJpegBottom);
    await fsp.writeFile(path.join(flatDir, '12_Interior_Unit_02_Freezer2.jpg'), fakeJpegBottom);
    await fsp.writeFile(
        path.join(flatDir, 'manifest.json'),
        JSON.stringify({
            samples: [
                { filename: '01_Lokasi_Kopdes_01.jpg', categoryId: '01_lokasi_kopdes', trainEligible: true },
                { filename: '11_Unit_Menyala_Suhu_01_Freezer1.jpg', categoryId: '11_unit_menyala_indikator_suhu', trainEligible: false },
                { filename: '12_Interior_Unit_02_Freezer2.jpg', categoryId: '12_interior_kelengkapan', trainEligible: true },
            ],
        })
    );

    const mockEmbedder = {
        getStatus: () => ({ modelId: 'mock', ready: true, loading: false, lastError: null }),
        ensureReady: async () => true,
        embedTexts: async (texts) => texts.map(() => [1, 0, 0, 0]),
        embedImageBuffer: async (buf) => (buf[6] === 0xaa ? [1, 0, 0, 0] : [0, 1, 0, 0]),
    };
    const classifier = new SopPhotoClassifier({ storage, embedder: mockEmbedder });
    const res = await classifier.trainFromDirectory(flatDir);
    assert.equal(res.ok, true);
    assert.equal(res.importedCount, 2);
    assert.equal(res.perCategory['01_lokasi_kopdes'], 1);
    assert.equal(res.perCategory['11_unit_menyala_indikator_suhu'], undefined);
    assert.equal(res.perCategory['12_interior_kelengkapan'], 1);

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('SOP Reference Samples API: serves 37 official examples, cached ?thumb=1 ETag/304 & blocks traversal', async () => {
    const http = require('http');
    const os = require('os');
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-sop-samples-api-'));
    const storage = new StateStorage(path.join(tmpDir, 'wa_foto.db'), { sopSeedFilePath: null });
    const controller = new WatcherController({ storage });
    await controller.init();
    const srv = await startTestServer(createApp(controller));

    const getRaw = (urlPath, headers = {}) =>
        new Promise((resolve, reject) => {
            const req = http.request({ hostname: '127.0.0.1', port: srv.port, path: urlPath, method: 'GET', headers }, (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
            });
            req.on('error', reject);
            req.end();
        });

    try {
        const listRes = await httpGetJson(srv.port, '/api/sop/samples');
        assert.equal(listRes.status, 200);
        assert.equal(listRes.json.ok, true);
        assert.equal(listRes.json.available, true);
        assert.equal(listRes.json.totalFiles, 37);
        assert.equal(Object.keys(listRes.json.byCategory).length, 15);
        const first = listRes.json.samples[0];
        assert.equal(first.filename, '01_Lokasi_Kopdes_01.jpg');
        assert.equal(first.categoryId, '01_lokasi_kopdes');
        assert.ok(first.slotLabel);

        // Stream resized thumbnail + strong ETag -> 304 Not Modified
        const thumbRes = await getRaw(first.thumbUrl);
        assert.equal(thumbRes.status, 200);
        assert.ok(thumbRes.headers.etag);
        assert.equal(thumbRes.buf[0], 0xff);
        assert.equal(thumbRes.buf[1], 0xd8);

        const notModRes = await getRaw(first.thumbUrl, { 'If-None-Match': thumbRes.headers.etag });
        assert.equal(notModRes.status, 304);

        // Path traversal / non-image rejected cleanly with 400
        const badRes = await getRaw('/api/sop/samples/..%2Fpackage.json');
        assert.equal(badRes.status, 400);
    } finally {
        await srv.close();
        controller.closeAllSseClients();
        await storage.flush();
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true });
    }
});
