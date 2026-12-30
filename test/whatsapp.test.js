const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { computeSha256, resolveGroupOutputFolder } = require('../src/services/batcher');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const {
    parsePrePlainText,
    parseAlbumCounterCaption,
    mergeChronologicalPhotoPass,
    extractCleanChatTitlesFromRows,
} = require('../src/whatsapp/parsers');
const { WhatsAppExtractor } = require('../src/whatsapp/WhatsAppExtractor');
const { WatcherController, createApp } = require('../server');
const {
    makeTempDir,
    startTestServer,
    httpGetBuffer,
    httpGetText,
    httpGetJson,
    httpPostJson,
} = require('./helpers');

test('whatsapp parsers: mergeChronologicalPhotoPass, data-pre-plain-text, album counters & clean chat titles', () => {
    const orderedIds = [];
    const itemsById = new Map();

    mergeChronologicalPhotoPass(orderedIds, itemsById, [
        { messageId: 'm8', sender: 'A' },
        { messageId: 'm9', sender: 'A' },
        { messageId: 'm10', sender: 'A' },
    ]);
    assert.deepEqual(orderedIds, ['m8', 'm9', 'm10']);

    mergeChronologicalPhotoPass(orderedIds, itemsById, [
        { messageId: 'm5', sender: 'B' },
        { messageId: 'm6', sender: 'B' },
        { messageId: 'm8', sender: 'A' },
        { messageId: 'm8b', sender: 'A' },
        { messageId: 'm9', sender: 'A' },
    ]);
    assert.deepEqual(orderedIds, ['m5', 'm6', 'm8', 'm8b', 'm9', 'm10']);

    mergeChronologicalPhotoPass(orderedIds, itemsById, [
        { messageId: 'm1', sender: 'C' },
        { messageId: 'm2', sender: 'C' },
    ]);
    assert.deepEqual(orderedIds, ['m1', 'm2', 'm5', 'm6', 'm8', 'm8b', 'm9', 'm10']);

    // Coalesce overlapping WhatsApp synthetic album-<first>-<last>-<count> slices sharing <last> or <first>
    const synthOrder = [];
    const synthMap = new Map();
    mergeChronologicalPhotoPass(synthOrder, synthMap, [
        {
            kind: 'album',
            messageId: 'album-3EB0E968-3EB08710-18',
            albumId: 'album-3EB0E968-3EB08710-18',
            estimatedCount: 18,
            sender: 'Pa Krisna',
        },
    ]);
    mergeChronologicalPhotoPass(synthOrder, synthMap, [
        {
            kind: 'album',
            messageId: 'album-3EB07AB8-3EB08710-39',
            albumId: 'album-3EB07AB8-3EB08710-39',
            estimatedCount: 39,
            sender: '+62 851-5620-4595',
        },
    ]);
    assert.deepEqual(synthOrder, ['album-3EB07AB8-3EB08710-39']);
    assert.equal(synthMap.size, 1);
    assert.equal(synthMap.get('album-3EB07AB8-3EB08710-39').estimatedCount, 39);

    mergeChronologicalPhotoPass(synthOrder, synthMap, [
        {
            kind: 'album',
            messageId: 'album-3EB07AB8-3EB09999-12',
            albumId: 'album-3EB07AB8-3EB09999-12',
            estimatedCount: 12,
            sender: '+62 851-5620-4595',
        },
    ]);
    assert.deepEqual(synthOrder, ['album-3EB07AB8-3EB08710-39']);

    const idLocale = parsePrePlainText('[14.32, 22/12/2026] Driver Budi: ');
    assert.equal(idLocale.sender, 'Driver Budi');
    const d1 = new Date(idLocale.timestamp);
    assert.equal(d1.getFullYear(), 2026);
    assert.equal(d1.getMonth(), 11);
    assert.equal(d1.getDate(), 22);
    assert.equal(d1.getHours(), 14);
    assert.equal(d1.getMinutes(), 32);

    const usLocale = parsePrePlainText('[2:05 PM, 12/22/2026] Warehouse Admin: ');
    assert.equal(usLocale.sender, 'Warehouse Admin');
    const d2 = new Date(usLocale.timestamp);
    assert.equal(d2.getHours(), 14);
    assert.equal(d2.getMinutes(), 5);

    assert.deepEqual(parseAlbumCounterCaption('2 of 40'), { current: 2, total: 40 });
    assert.deepEqual(parseAlbumCounterCaption('40 of 40'), { current: 40, total: 40 });
    assert.deepEqual(parseAlbumCounterCaption('15 dari 41'), { current: 15, total: 41 });
    assert.equal(parseAlbumCounterCaption('NIK Koperasi : KDKMP_Gintungkidul_Ciwaringin'), null);
    assert.equal(parseAlbumCounterCaption('1 of 1'), null);

    const simulatedRows = [
        {
            rowTop: 100,
            rowHeight: 72,
            spans: [
                { title: 'Delivery KSM cirebon', top: 112, left: 80, isPreview: false, isHeaderHint: true },
                { title: '10:10', top: 112, left: 320, isPreview: false, isHeaderHint: false },
                { title: '40 photos', top: 146, left: 80, isPreview: false, isHeaderHint: false },
            ],
        },
        {
            rowTop: 172,
            rowHeight: 72,
            spans: [
                { title: 'Kopdes', top: 184, left: 80, isPreview: false, isHeaderHint: false },
                { title: '975310', top: 218, left: 80, isPreview: false, isHeaderHint: false },
            ],
        },
        {
            rowTop: 244,
            rowHeight: 72,
            spans: [
                { title: 'Tacan mulai kin ngantosan pa boss', top: 290, left: 80, isPreview: true, isHeaderHint: false },
                { title: 'CJ Logistics', top: 256, left: 80, isPreview: false, isHeaderHint: false },
                { title: '12', top: 290, left: 330, isPreview: false, isHeaderHint: false },
            ],
        },
        {
            rowTop: 316,
            rowHeight: 30,
            spans: [{ title: 'CHATS', top: 320, left: 16, isPreview: false, isHeaderHint: false }],
        },
    ];
    assert.deepEqual(extractCleanChatTitlesFromRows(simulatedRows), [
        'Delivery KSM cirebon',
        'Kopdes',
        'CJ Logistics',
    ]);
});

test('WhatsAppExtractor regression: waitForLogin interrupts cleanly with both a function and { shouldInterrupt }', async () => {
    const extractor = new WhatsAppExtractor({
        logFn: () => {},
        onStatusHint: () => {},
    });
    // Minimal stub page so waitForLogin checks the interrupt condition immediately
    extractor.page = {
        isClosed: () => false,
        locator: () => ({ count: async () => 0 }),
    };

    const resFn = await extractor.waitForLogin(() => true);
    assert.equal(resFn, false);

    const resObj = await extractor.waitForLogin({ shouldInterrupt: () => true });
    assert.equal(resObj, false);
});

test('end-to-end controller: saves photos, tags duplicates with dup_, tracks messageIds, isolates errors & serves HTTP API', async () => {
    const tmpDir = await makeTempDir('wa-e2e-test-');
    const syncDir = path.join(tmpDir, 'MyDrive_Batches');
    const statePath = path.join(tmpDir, 'state.json');

    const storage = new StateStorage(statePath);
    let failOnce = true;

    const img1 = Buffer.from('fake-jpeg-bytes-photo-1');
    const img2 = Buffer.from('fake-png-bytes-photo-2');

    const mockExtractor = {
        isOpen: () => true,
        launch: async () => {},
        close: async () => {},
        waitForLogin: async () => true,
        openGroup: async (g) => g,
        scrollToBottom: async () => {},
        scanVisiblePhotoMessages: async () => [],
        extractPhotoByMessageId: async (id) => {
            if (id === 'msg-1' || id === 'msg-dup') {
                return { buffer: img1, mimeType: 'image/jpeg', originalFilename: null, isThumbnailFallback: false };
            }
            if (id === 'msg-flaky') {
                if (failOnce) {
                    failOnce = false;
                    throw new Error('Simulated blob timeout');
                }
                return { buffer: img2, mimeType: 'image/png', originalFilename: null, isThumbnailFallback: false };
            }
            throw new Error('Unknown id');
        },
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
    });

    await controller.init();
    await storage.updateSettings({
        groupName: 'Driver Dispatch',
        driveSyncFolder: syncDir,
        captionRegex: '\\bORD-[0-9]+\\b',
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const settings = storage.getSettings();
    const groupDir = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const uploader = new LocalDriveSyncUploader(groupDir);
    const ts = new Date(2026, 11, 22, 11, 15, 0).toISOString();

    const res1 = await controller._processSinglePhotoMessage(
        { messageId: 'msg-1', sender: 'Driver Budi', timestamp: ts, caption: 'Drop ORD-1042' },
        uploader, settings, () => false
    );
    assert.equal(res1.ok, true);
    assert.equal(res1.saved, true);
    assert.equal(res1.duplicate, false);
    assert.ok(res1.filename.startsWith('001_'));

    const resDup = await controller._processSinglePhotoMessage(
        { messageId: 'msg-dup', sender: 'Driver Budi', timestamp: ts, caption: 'Repost ORD-1042' },
        uploader, settings, () => false
    );
    assert.equal(resDup.ok, true);
    assert.equal(resDup.saved, true);
    assert.equal(resDup.duplicate, true);
    assert.ok(resDup.filename.startsWith('dup_002_'));
    assert.equal(storage.getSnapshot().stats.duplicatesTagged, 1);

    const resAlready = await controller._processSinglePhotoMessage(
        { messageId: 'msg-dup', sender: 'Driver Budi', timestamp: ts, caption: 'Repost ORD-1042' },
        uploader, settings, () => false
    );
    assert.equal(resAlready.ok, true);
    assert.equal(resAlready.saved, false);
    assert.equal(resAlready.alreadyDownloaded, true);

    const resFail = await controller._processSinglePhotoMessage(
        { messageId: 'msg-flaky', sender: 'Driver Budi', timestamp: ts, caption: 'ORD-1042 box' },
        uploader, settings, () => false
    );
    assert.equal(resFail.ok, false);
    assert.equal(storage.getRetryQueue().length, 1);

    const retryRes = await controller.retryFailed();
    assert.equal(retryRes.succeeded, 1);
    assert.equal(storage.getRetryQueue().length, 0);

    const batchFolder = path.join(groupDir, '2026-12-22_DriverBudi_ORD-1042');
    const manifest = JSON.parse(await fsp.readFile(path.join(batchFolder, 'manifest.json'), 'utf8'));
    assert.equal(manifest.photoCount, 3);
    assert.equal(manifest.photos[0].sha256, computeSha256(img1));
    assert.equal(manifest.photos[1].isDuplicate, true);
    assert.ok(manifest.photos[2].filename.endsWith('.png'));

    const dupDiskBytes = await fsp.readFile(path.join(batchFolder, manifest.photos[1].filename));
    assert.deepEqual(dupDiskBytes, img1);

    const srv = await startTestServer(createApp(controller));
    try {
        const { json: statusJson } = await httpGetJson(srv.port, '/api/status');
        assert.equal(statusJson.stats.totalSaved, 3);
        assert.equal(statusJson.stats.duplicatesTagged, 1);
        assert.equal(statusJson.batches.length, 1);
        assert.equal(statusJson.batches[0].status, 'Done');

        const batchId = statusJson.batches[0].batchId;
        const batchDetail = await httpGetJson(srv.port, `/api/batches/${batchId}`);
        assert.equal(batchDetail.status, 200);
        assert.equal(batchDetail.json.batch.photos.length, 3);

        const firstFilename = batchDetail.json.batch.photos[0].filename;
        const photoRes = await httpGetBuffer(
            srv.port,
            `/api/batches/${batchId}/photos/${encodeURIComponent(firstFilename)}`
        );
        assert.equal(photoRes.status, 200);
        assert.deepEqual(photoRes.buf, img1);

        const blockedManifest = await httpGetBuffer(srv.port, `/api/batches/${batchId}/photos/manifest.json`);
        assert.equal(blockedManifest.status, 400);

        const blockedTraversal = await httpGetBuffer(srv.port, `/api/batches/${batchId}/photos/..%2Fstate.jpg`);
        assert.equal(blockedTraversal.status, 400);

        const indexRes = await httpGetText(srv.port, '/');
        assert.equal(indexRes.status, 200);
        assert.ok(indexRes.body.includes('<div id="root"></div>'));
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('controller: two-phase history scan counts undownloaded photos then downloads oldest->latest with progress bar', async () => {
    const tmpDir = await makeTempDir('wa-history-progress-');
    const syncDir = path.join(tmpDir, 'Drive');
    const statePath = path.join(tmpDir, 'state.json');

    const storage = new StateStorage(statePath);
    const bytesByMsg = {
        'hist-1': Buffer.from('oldest-photo-bytes'),
        'hist-2': Buffer.from('middle-photo-bytes'),
        'hist-3': Buffer.from('oldest-photo-bytes'),
        'hist-4': Buffer.from('latest-photo-bytes'),
    };

    const historyPhotos = [
        { messageId: 'hist-1', sender: 'Driver Andi', timestamp: new Date(2026, 11, 20, 9, 0, 0).toISOString(), caption: 'ORD-100' },
        { messageId: 'hist-2', sender: 'Driver Andi', timestamp: new Date(2026, 11, 21, 10, 0, 0).toISOString(), caption: 'ORD-200' },
        { messageId: 'hist-3', sender: 'Driver Andi', timestamp: new Date(2026, 11, 22, 11, 0, 0).toISOString(), caption: 'ORD-300' },
        { messageId: 'hist-4', sender: 'Driver Andi', timestamp: new Date(2026, 11, 22, 11, 2, 0).toISOString(), caption: 'ORD-300' },
    ];

    const downloadOrder = [];
    const observedProgress = [];

    const mockExtractor = {
        isOpen: () => true,
        launch: async () => {},
        close: async () => {},
        waitForLogin: async () => true,
        openGroup: async (g) => g,
        scrollToBottom: async () => {},
        scanFullGroupHistory: async ({ isAlreadyDownloaded, onProgress }) => {
            onProgress({ scannedTotal: 2, alreadyDownloaded: 0, pendingCount: 2, scrollSteps: 1 });
            const pending = historyPhotos.filter((m) => !isAlreadyDownloaded(m.messageId));
            onProgress({
                scannedTotal: historyPhotos.length,
                alreadyDownloaded: historyPhotos.length - pending.length,
                pendingCount: pending.length,
                scrollSteps: 2,
            });
            return {
                allPhotos: historyPhotos,
                pendingPhotos: pending,
                alreadyDownloadedCount: historyPhotos.length - pending.length,
                scannedTotal: historyPhotos.length,
                scrollSteps: 2,
                reachedTop: true,
                interrupted: false,
            };
        },
        extractPhotoByMessageId: async (id) => {
            downloadOrder.push(id);
            return {
                buffer: bytesByMsg[id],
                mimeType: 'image/jpeg',
                originalFilename: null,
                isThumbnailFallback: false,
            };
        },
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
        captionRegex: '\\bORD-[0-9]+\\b',
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const origBroadcast = controller.broadcastState.bind(controller);
    controller.broadcastState = () => {
        observedProgress.push({ ...controller.progress });
        origBroadcast();
    };

    const uploader = new LocalDriveSyncUploader(syncDir);
    const settings = storage.getSettings();

    await controller._processSinglePhotoMessage(historyPhotos[1], uploader, settings, () => false);
    downloadOrder.length = 0;
    observedProgress.length = 0;

    const done = await controller._runHistoryScanAndDownload(uploader, settings, () => false, { skipConfirm: true });
    assert.equal(done, true);
    assert.deepEqual(downloadOrder, ['hist-1', 'hist-3', 'hist-4']);

    assert.ok(observedProgress.some((p) => p.phase === 'scanning' && p.scannedTotal === 4 && p.totalToDownload === 3));
    const downloadUpdates = observedProgress.filter((p) => p.phase === 'downloading');
    assert.ok(downloadUpdates.some((p) => p.completed === 1 && p.totalToDownload === 3 && p.percent === 33));
    assert.ok(downloadUpdates.some((p) => p.completed === 2 && p.totalToDownload === 3 && p.percent === 67));
    assert.ok(downloadUpdates.some((p) => p.completed === 3 && p.totalToDownload === 3 && p.percent === 100));

    assert.equal(controller.progress.phase, 'monitoring');
    assert.equal(controller.progress.savedCount, 2);
    assert.equal(controller.progress.duplicateCount, 1);

    const ord300Files = await fsp.readdir(path.join(syncDir, '2026-12-22_DriverAndi_ORD-300'));
    assert.ok(ord300Files.some((f) => f.startsWith('dup_001_')));
    assert.ok(ord300Files.some((f) => f.startsWith('002_')));

    downloadOrder.length = 0;
    const done2 = await controller._runHistoryScanAndDownload(uploader, settings, () => false);
    assert.equal(done2, true);
    assert.deepEqual(downloadOrder, []);
    assert.equal(controller.progress.totalToDownload, 0);
    assert.equal(controller.progress.alreadyDownloaded, 4);

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('controller: hidden +N album extraction reconciles progress bar, skips videos, inherits/overrides captions, and tags dup_', async () => {
    const tmpDir = await makeTempDir('wa-album-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const statePath = path.join(tmpDir, 'state.json');

    const storage = new StateStorage(statePath);
    const ts = new Date(2026, 11, 22, 15, 54, 0).toISOString();

    const albumItem = {
        kind: 'album',
        messageId: 'album-msg-1',
        albumId: 'album-msg-1',
        visibleTileCount: 4,
        plusOverlayCount: 37,
        estimatedCount: 40,
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts,
        caption: '22/12/2026\nNIK Koperasi : KDKMP_Gintungkidul_Ciwaringin',
    };

    const uncaptionedPhoto = {
        kind: 'photo',
        messageId: 'single-msg-2',
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts,
        caption: '',
    };

    const albumSlides = [
        { itemKey: 'album-msg-1#p1', buffer: Buffer.from('album-photo-1'), caption: '' },
        { itemKey: 'album-msg-1#p2', buffer: Buffer.from('album-photo-2'), caption: 'NIK Koperasi : KDKMP_DesaLain_Palimanan' },
        { itemKey: 'album-msg-1#p3', buffer: Buffer.from('album-photo-1'), caption: '' },
        { itemKey: 'album-msg-1#p4', buffer: Buffer.from('album-photo-4'), caption: 'random note without pattern' },
    ];

    const observedProgress = [];
    const mockExtractor = {
        isOpen: () => true,
        launch: async () => {},
        close: async () => {},
        waitForLogin: async () => true,
        openGroup: async (g) => g,
        scrollToBottom: async () => {},
        scanFullGroupHistory: async ({ isAlreadyDownloaded, isAlbumCompleted, getAlbumDownloadedCount, onProgress }) => {
            const pending = [];
            let already = 0;
            const scanned = albumItem.estimatedCount + 1;

            if (isAlbumCompleted(albumItem.albumId)) {
                already += albumItem.estimatedCount;
            } else {
                const done = getAlbumDownloadedCount(albumItem.albumId);
                already += done;
                pending.push({ ...albumItem, estimatedRemaining: Math.max(1, albumItem.estimatedCount - done) });
            }

            if (isAlreadyDownloaded(uncaptionedPhoto.messageId)) {
                already += 1;
            } else {
                pending.push({ ...uncaptionedPhoto, estimatedRemaining: 1 });
            }

            const pendingCount = pending.reduce((s, x) => s + x.estimatedRemaining, 0);
            onProgress({ scannedTotal: scanned, alreadyDownloaded: already, pendingCount, scrollSteps: 1 });
            return {
                allPhotos: [albumItem, uncaptionedPhoto],
                pendingPhotos: pending,
                alreadyDownloadedCount: already,
                scannedTotal: scanned,
                estimatedPendingPhotos: pendingCount,
                scrollSteps: 1,
                reachedTop: true,
                interrupted: false,
            };
        },
        extractAlbumPhotos: async (item, { isItemDownloaded, onAlbumOpened, onItemExtracted }) => {
            const remaining = albumSlides.filter((s) => !isItemDownloaded(s.itemKey));
            onAlbumOpened({ totalPhotos: albumSlides.length, remainingPhotos: remaining.length, skippedVideos: 1 });
            for (let i = 0; i < remaining.length; i += 1) {
                const s = remaining[i];
                await onItemExtracted({
                    itemKey: s.itemKey,
                    albumId: item.albumId,
                    buffer: s.buffer,
                    mimeType: 'image/jpeg',
                    originalFilename: null,
                    isThumbnailFallback: false,
                    caption: s.caption,
                    sender: item.sender,
                    senderNumber: item.senderNumber,
                    timestamp: item.timestamp,
                    index: i,
                    total: albumSlides.length,
                });
            }
            return { totalPhotos: albumSlides.length, processedPhotos: remaining.length, skippedVideos: 1, interrupted: false, hadErrors: false };
        },
        extractPhotoByMessageId: async (id) => {
            assert.equal(id, 'single-msg-2');
            return {
                buffer: Buffer.from('standalone-uncaptioned-bytes'),
                mimeType: 'image/jpeg',
                originalFilename: null,
                isThumbnailFallback: false,
            };
        },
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
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const origBroadcast = controller.broadcastState.bind(controller);
    controller.broadcastState = () => {
        observedProgress.push({ ...controller.progress });
        origBroadcast();
    };

    const uploader = new LocalDriveSyncUploader(syncDir);
    const settings = storage.getSettings();

    const ok = await controller._runHistoryScanAndDownload(uploader, settings, () => false, { skipConfirm: true });
    assert.equal(ok, true);

    assert.ok(observedProgress.some((p) => p.phase === 'scanning' && p.totalToDownload === 41));
    assert.ok(observedProgress.some((p) => p.phase === 'downloading' && p.totalToDownload === 5 && p.completed === 5 && p.percent === 100));
    assert.equal(controller.progress.savedCount, 4);
    assert.equal(controller.progress.duplicateCount, 1);

    const mainAlbumFiles = await fsp.readdir(
        path.join(syncDir, '2026-12-22_628131003719_KDKMP_GINTUNGKIDUL_CIWARINGIN')
    );
    assert.ok(mainAlbumFiles.some((f) => f.startsWith('001_')));
    assert.ok(mainAlbumFiles.some((f) => f.startsWith('dup_002_')));
    assert.ok(mainAlbumFiles.some((f) => f.startsWith('003_')));

    const overrideFiles = await fsp.readdir(
        path.join(syncDir, '2026-12-22_628131003719_KDKMP_DESALAIN_PALIMANAN')
    );
    assert.ok(overrideFiles.some((f) => f.startsWith('001_')));

    const fallbackFiles = await fsp.readdir(path.join(syncDir, '628131003719-2026-12-22'));
    assert.ok(fallbackFiles.some((f) => f.startsWith('001_')));

    assert.equal(storage.isAlbumCompleted('album-msg-1'), true);
    const ok2 = await controller._runHistoryScanAndDownload(uploader, settings, () => false);
    assert.equal(ok2, true);
    assert.equal(controller.progress.totalToDownload, 0);

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('controller: 0-photo album is never marked completed and Retry Failed extracts full album', async () => {
    const tmpDir = await makeTempDir('wa-album-retry-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const statePath = path.join(tmpDir, 'state.json');

    const storage = new StateStorage(statePath);
    const ts = new Date(2026, 11, 22, 18, 24, 0).toISOString();
    let returnZeroFirst = true;

    const albumItem = {
        kind: 'album',
        messageId: 'album-retry-1',
        albumId: 'album-retry-1',
        visibleTileCount: 4,
        plusOverlayCount: 37,
        estimatedCount: 40,
        estimatedRemaining: 40,
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts,
        caption: '22/12/2026\nNIK Koperasi : KDKMP_Gintungkidul_Ciwaringin',
    };

    const mockExtractor = {
        isOpen: () => true,
        launch: async () => {},
        close: async () => {},
        waitForLogin: async () => true,
        openGroup: async (g) => g,
        scrollToBottom: async () => {},
        extractAlbumPhotos: async (item, { onAlbumOpened, onItemExtracted }) => {
            if (returnZeroFirst) {
                returnZeroFirst = false;
                onAlbumOpened({ totalPhotos: 0, remainingPhotos: 0, skippedVideos: 0 });
                return { totalPhotos: 0, processedPhotos: 0, skippedVideos: 0, interrupted: false, hadErrors: false };
            }
            onAlbumOpened({ totalPhotos: 3, remainingPhotos: 3, skippedVideos: 0 });
            for (let i = 0; i < 3; i += 1) {
                await onItemExtracted({
                    itemKey: `${item.albumId}#slide${i}`,
                    albumId: item.albumId,
                    buffer: Buffer.from(`retry-album-photo-${i}`),
                    mimeType: 'image/jpeg',
                    originalFilename: null,
                    isThumbnailFallback: false,
                    caption: '',
                    sender: item.sender,
                    senderNumber: item.senderNumber,
                    timestamp: item.timestamp,
                    index: i,
                    total: 3,
                });
            }
            return { totalPhotos: 3, processedPhotos: 3, skippedVideos: 0, interrupted: false, hadErrors: false };
        },
        extractPhotoByMessageId: async () => {
            throw new Error('Should NOT call single-photo extraction when retrying an album!');
        },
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
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const uploader = new LocalDriveSyncUploader(syncDir);
    const settings = storage.getSettings();

    await controller._downloadPhotoQueue([albumItem], uploader, settings);
    assert.equal(storage.isAlbumCompleted('album-retry-1'), false);
    assert.equal(storage.getRetryQueue().length, 1);
    assert.equal(storage.getRetryQueue()[0].kind, 'album');
    assert.equal(storage.getRetryQueue()[0].senderNumber, '+62 813-1003-719');

    const retryRes = await controller.retryFailed();
    assert.equal(retryRes.succeeded, 1);
    assert.equal(storage.getRetryQueue().length, 0);
    assert.equal(storage.isAlbumCompleted('album-retry-1'), true);

    const retryGroupDir = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const files = await fsp.readdir(
        path.join(retryGroupDir, '2026-12-22_628131003719_KDKMP_GINTUNGKIDUL_CIWARINGIN')
    );
    assert.equal(files.filter((f) => f.endsWith('.jpg')).length, 3);

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('multi-group: per-group output folders, per-group dup_ scoping, custom folder photo streaming & FS browse API', async () => {
    const tmpDir = await makeTempDir('wa-multigroup-test-');
    const rootSyncDir = path.join(tmpDir, 'RootDrive');
    const customGroupBDir = path.join(tmpDir, 'CustomKuninganDrive');
    const statePath = path.join(tmpDir, 'state.json');

    await fsp.writeFile(
        statePath,
        JSON.stringify({
            version: 2,
            settings: {
                groupName: 'Delivery KSM cirebon',
                driveSyncFolder: rootSyncDir,
            },
        }),
        'utf8'
    );

    const storage = new StateStorage(statePath);
    await storage.init();
    assert.equal(storage.getEnabledGroups().length, 1);

    await storage.updateSettings({
        groups: [
            { id: 'g-a', name: 'Delivery KSM cirebon', enabled: true, outputFolder: '' },
            { id: 'g-b', name: 'Delivery KSM kuningan', enabled: true, outputFolder: customGroupBDir },
            { id: 'g-c', name: 'Paused Group', enabled: false, outputFolder: '' },
        ],
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const enabled = storage.getEnabledGroups();
    assert.equal(enabled.length, 2);
    assert.equal(resolveGroupOutputFolder(enabled[0], rootSyncDir), path.join(rootSyncDir, 'Delivery KSM cirebon'));
    assert.equal(resolveGroupOutputFolder(enabled[1], rootSyncDir), path.resolve(customGroupBDir));

    const sharedBytes = Buffer.from('same-photo-bytes-across-groups');
    const mockExtractor = {
        isOpen: () => true,
        launch: async () => {},
        close: async () => {},
        waitForLogin: async () => true,
        openGroup: async (g) => g,
        listAvailableChats: async () => ['Delivery KSM cirebon', 'Delivery KSM kuningan'],
        extractPhotoByMessageId: async () => ({
            buffer: sharedBytes,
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

    const settings = storage.getSettings();
    const ts = new Date(2026, 11, 22, 16, 0, 0).toISOString();

    const dirA = resolveGroupOutputFolder(enabled[0], rootSyncDir);
    const dirB = resolveGroupOutputFolder(enabled[1], rootSyncDir);
    const uploaderA = new LocalDriveSyncUploader(dirA);
    const uploaderB = new LocalDriveSyncUploader(dirB);

    const rA1 = await controller._processSinglePhotoMessage(
        { messageId: 'ga-1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_DesaA' },
        uploaderA, settings, () => false, { groupName: enabled[0].name, outputRoot: dirA }
    );
    assert.equal(rA1.duplicate, false);

    const rB1 = await controller._processSinglePhotoMessage(
        { messageId: 'gb-1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_DesaB' },
        uploaderB, settings, () => false, { groupName: enabled[1].name, outputRoot: dirB }
    );
    assert.equal(rB1.duplicate, false);

    const rB2 = await controller._processSinglePhotoMessage(
        { messageId: 'gb-2', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_DesaB' },
        uploaderB, settings, () => false, { groupName: enabled[1].name, outputRoot: dirB }
    );
    assert.equal(rB2.duplicate, true);
    assert.ok(rB2.filename.startsWith('dup_002_'));

    const srv = await startTestServer(createApp(controller));
    try {
        const photoBRes = await httpGetBuffer(
            srv.port,
            `/api/batches/${rB1.batchId}/photos/${encodeURIComponent(rB1.filename)}`
        );
        assert.equal(photoBRes.status, 200);
        assert.deepEqual(photoBRes.buf, sharedBytes);

        const mkdirRes = await httpPostJson(srv.port, '/api/fs/mkdir', { parentPath: tmpDir, name: 'SubCreated' });
        assert.equal(mkdirRes.status, 200);
        assert.equal(mkdirRes.json.ok, true);

        const listRes = await httpGetJson(srv.port, `/api/fs/list?path=${encodeURIComponent(tmpDir)}`);
        assert.equal(listRes.status, 200);
        assert.ok(listRes.json.entries.some((e) => e.name === 'SubCreated'));

        const waGroupsRes = await httpGetJson(srv.port, '/api/whatsapp/groups');
        assert.equal(waGroupsRes.status, 200);
        assert.deepEqual(waGroupsRes.json.groups, ['Delivery KSM cirebon', 'Delivery KSM kuningan']);
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('first-time flow: Start with 0 groups launches WA, scans Groups/Lists, and confirms selection into active monitoring', async () => {
    const tmpDir = await makeTempDir('wa-first-time-pick-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');

    let opened = false;
    const scannedCategories = [];
    const storage = new StateStorage(dbPath);

    const mockCategories = [
        { id: 'all-filter', label: 'All', kind: 'all', isDefaultGroups: false, active: false },
        { id: 'group-filter', label: 'Groups', kind: 'groups', isDefaultGroups: true, active: true },
        { id: 'custom-ksm', label: 'KSM Delivery', kind: 'list', isDefaultGroups: false, active: false },
    ];

    const mockExtractor = {
        isOpen: () => opened,
        launch: async () => { opened = true; },
        close: async () => { opened = false; },
        waitForLogin: async () => true,
        openGroup: async (g) => g,
        scrollToBottom: async () => {},
        scanFullGroupHistory: async () => ({
            allPhotos: [],
            pendingPhotos: [],
            alreadyDownloadedCount: 0,
            scannedTotal: 0,
            estimatedPendingPhotos: 0,
            scrollSteps: 1,
            reachedTop: true,
            interrupted: false,
        }),
        scanVisiblePhotoMessages: async () => [],
        listAvailableChats: async ({ category = 'groups' } = {}) => {
            scannedCategories.push(category);
            if (String(category).toLowerCase() === 'ksm delivery') {
                return {
                    categories: mockCategories.map((c) => ({ ...c, active: c.label === 'KSM Delivery' })),
                    selectedCategory: 'KSM Delivery',
                    groups: ['Delivery KSM cirebon', 'Delivery KSM kuningan'],
                    scannedSteps: 2,
                };
            }
            return {
                categories: mockCategories,
                selectedCategory: 'Groups',
                groups: ['Delivery KSM cirebon', 'Kopdes', 'CJ Logistics'],
                scannedSteps: 3,
            };
        },
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
    });

    await controller.init();
    await storage.updateSettings({
        driveSyncFolder: syncDir,
        groups: [],
        groupName: '',
        pollIntervalMs: 5000,
    });
    assert.equal(storage.getEnabledGroups().length, 0);

    const srv = await startTestServer(createApp(controller));
    try {
        const startRes = await httpPostJson(srv.port, '/api/watcher/start', {});
        assert.equal(startRes.status, 200);
        assert.equal(startRes.json.started, true);
        assert.equal(startRes.json.selectingGroups, true);

        if (controller._discoveryPromise) {
            await controller._discoveryPromise;
        }
        assert.equal(controller.state, 'Selecting Groups');
        assert.deepEqual(scannedCategories, ['groups']);
        assert.deepEqual(controller.getPublicStatus().runtime.discoveredChats.groups, [
            'Delivery KSM cirebon',
            'Kopdes',
            'CJ Logistics',
        ]);

        const listRes = await httpGetJson(
            srv.port,
            `/api/whatsapp/groups?category=${encodeURIComponent('KSM Delivery')}`
        );
        assert.equal(listRes.status, 200);
        assert.equal(listRes.json.selectedCategory, 'KSM Delivery');
        assert.deepEqual(listRes.json.groups, ['Delivery KSM cirebon', 'Delivery KSM kuningan']);

        const confirmRes = await httpPostJson(srv.port, '/api/whatsapp/groups/confirm', {
            groupNames: ['Delivery KSM cirebon', 'Kopdes'],
            startMonitoring: true,
        });
        assert.equal(confirmRes.status, 200);
        assert.equal(confirmRes.json.ok, true);
        assert.equal(confirmRes.json.addedCount, 2);
        assert.equal(confirmRes.json.started, true);
        assert.equal(storage.getEnabledGroups().length, 2);

        await controller.stop({ closeBrowser: true });
        assert.equal(controller.state, 'Idle');
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});


test('WhatsAppExtractor regression: bundled Chromium first, stale lock cleanup, profile mismatch detection & interruptible launch', async () => {
    const tmpDir = await makeTempDir('wa-extractor-launch-test-');
    const profileDir = path.join(tmpDir, 'wa_profile');
    await fsp.mkdir(profileDir, { recursive: true });

    const exBundled = new WhatsAppExtractor({
        profileDir,
        hasBundledChromiumFn: () => true,
        logFn: () => {},
    });
    assert.deepEqual(exBundled._resolveCandidateChannels('auto'), [null, 'chrome', 'msedge']);
    assert.deepEqual(exBundled._resolveCandidateChannels('chromium'), [null]);
    assert.deepEqual(exBundled._resolveCandidateChannels('chrome'), ['chrome', null]);
    assert.deepEqual(exBundled._resolveCandidateChannels('msedge'), ['msedge', null]);

    const exNoBundled = new WhatsAppExtractor({
        profileDir,
        hasBundledChromiumFn: () => false,
        logFn: () => {},
    });
    const fallbackOrder = exNoBundled._resolveCandidateChannels('auto');
    assert.equal(fallbackOrder[0], 'chrome');

    // Stale lock cleanup removes SingletonLock & lockfile
    await fsp.writeFile(path.join(profileDir, 'SingletonLock'), 'stale', 'utf8');
    await fsp.writeFile(path.join(profileDir, 'lockfile'), 'stale', 'utf8');
    await exBundled._cleanStaleLockFiles(profileDir);
    await assert.rejects(() => fsp.access(path.join(profileDir, 'SingletonLock')));
    await assert.rejects(() => fsp.access(path.join(profileDir, 'lockfile')));

    // Profile mismatch detection flags Chrome/Edge metadata when targeting bundled Chromium
    await fsp.writeFile(
        path.join(profileDir, 'Last Browser'),
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'utf8'
    );
    assert.equal(await exBundled._detectProfileBrowserMismatch(profileDir, null), true);
    assert.equal(await exBundled._detectProfileBrowserMismatch(profileDir, 'chrome'), false);
    assert.equal(await exBundled._detectProfileBrowserMismatch(profileDir, 'msedge'), true);

    // Pre-aborted launch exits immediately without touching Playwright
    const abortedRes = await exBundled.launch({ shouldInterrupt: () => true });
    assert.equal(abortedRes.aborted, true);
    assert.equal(abortedRes.launched, false);

    // resetProfile clears profile directories safely
    const resetRes = await exBundled.resetProfile();
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.removed.length, 1);

    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('WatcherController regression: hung launch recovers via Stop timeout / Force Stop, resumes cleanly on next Start, and supports profile reset API', async () => {
    const tmpDir = await makeTempDir('wa-stop-resume-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath);

    let launchCount = 0;
    let releaseHungLaunch = null;
    let abortedCalled = 0;
    let resetCalled = 0;

    const mockExtractor = {
        isOpen: () => false,
        abortActiveLaunch: () => {
            abortedCalled += 1;
        },
        launch: async () => {
            launchCount += 1;
            if (launchCount === 1) {
                // Simulate a browser hanging inside launchPersistentContext
                await new Promise((resolve) => {
                    releaseHungLaunch = resolve;
                });
                return { launched: false, aborted: true };
            }
            return { launched: true, aborted: false };
        },
        close: async () => {},
        resetProfile: async () => {
            resetCalled += 1;
            return { ok: true, removed: [path.join(tmpDir, 'wa_profile')] };
        },
        waitForLogin: async () => true,
        openGroup: async (g) => g,
        scrollToBottom: async () => {},
        scanFullGroupHistory: async () => ({
            allPhotos: [],
            pendingPhotos: [],
            alreadyDownloadedCount: 0,
            scannedTotal: 0,
            estimatedPendingPhotos: 0,
            scrollSteps: 1,
            reachedTop: true,
            interrupted: false,
        }),
        scanVisiblePhotoMessages: async () => [],
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
    });
    controller._stopGraceTimeoutMs = 250; // Fast grace timeout for test

    await controller.init();
    await storage.updateSettings({
        groupName: 'Delivery KSM cirebon',
        driveSyncFolder: syncDir,
        browserChannel: 'chromium',
        autoStartOnBoot: true,
        pollIntervalMs: 5000,
    });
    assert.equal(storage.getSettings().browserChannel, 'chromium');
    assert.equal(storage.getSettings().autoStartOnBoot, true);

    const srv = await startTestServer(createApp(controller));
    try {
        // 1. Start watcher -> hangs inside launch #1
        const start1 = await httpPostJson(srv.port, '/api/watcher/start', {});
        assert.equal(start1.status, 200);
        assert.equal(controller.state, 'Starting');

        // 2. Stop while launch is hung -> MUST recover cleanly to Idle via bounded timeout (never stuck in Stopping!)
        const stopRes = await httpPostJson(srv.port, '/api/watcher/stop', {});
        assert.equal(stopRes.status, 200);
        assert.equal(stopRes.json.stopped, true);
        assert.equal(stopRes.json.timedOut, true);
        assert.ok(abortedCalled >= 1);
        assert.equal(controller.state, 'Idle');

        // 3. Immediately Start again -> resumes cleanly on launch #2!
        const start2 = await httpPostJson(srv.port, '/api/watcher/start', {});
        assert.equal(start2.status, 200);
        assert.equal(start2.json.started, true);

        // Even if hung launch #1 resolves late, runToken prevents it from clobbering run #2!
        if (releaseHungLaunch) releaseHungLaunch();
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(controller.state, 'Running');
        assert.equal(launchCount, 2);

        // 4. Force Stop via API immediately resets back to Idle
        const forceStopRes = await httpPostJson(srv.port, '/api/watcher/stop', { force: true });
        assert.equal(forceStopRes.status, 200);
        assert.equal(forceStopRes.json.forced, true);
        assert.equal(controller.state, 'Idle');

        // 5. Profile reset endpoint clears profile cleanly
        const resetRes = await httpPostJson(srv.port, '/api/whatsapp/profile/reset', {});
        assert.equal(resetRes.status, 200);
        assert.equal(resetRes.json.ok, true);
        assert.equal(resetCalled, 1);
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('duplicateMode: skip mode suppresses dup_ file writes while recording messageId and incrementing duplicatesSkipped', async () => {
    const tmpDir = await makeTempDir('wa-dup-skip-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath);
    const sameBytes = Buffer.from('identical-delivery-photo-payload');

    const mockExtractor = {
        isOpen: () => true,
        extractPhotoByMessageId: async () => ({
            buffer: sameBytes,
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
        duplicateMode: 'skip',
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const settings = storage.getSettings();
    assert.equal(settings.duplicateMode, 'skip');
    const groupDir = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const uploader = new LocalDriveSyncUploader(groupDir);
    const ts = new Date(2026, 11, 25, 10, 0, 0).toISOString();
    const groupCtx = { groupName: settings.groups[0].name, outputRoot: groupDir };

    const first = await controller._processSinglePhotoMessage(
        { messageId: 'dup-skip-1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_TEST' },
        uploader, settings, () => false, groupCtx
    );
    assert.equal(first.ok, true);
    assert.equal(first.saved, true);
    assert.equal(first.duplicate, false);

    const second = await controller._processSinglePhotoMessage(
        { messageId: 'dup-skip-2', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_TEST' },
        uploader, settings, () => false, groupCtx
    );
    assert.equal(second.ok, true);
    assert.equal(second.saved, false);
    assert.equal(second.skippedDuplicate, true);
    assert.equal(storage.hasProcessedMessage('dup-skip-2'), true);
    assert.equal(storage.getSnapshot().stats.duplicatesSkipped, 1);
    assert.equal(storage.getSnapshot().stats.totalSaved, 1);

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('WhatsAppExtractor 2-tab mode: close() keeps Tab 1 (appPage) open and closes only Tab 2 (WhatsApp Web); close({ closeContext: true }) closes browser', async () => {
    const extractor = new WhatsAppExtractor({
        logFn: () => {},
        onStatusHint: () => {},
    });

    let appClosed = false;
    let waClosed = false;
    let ctxClosed = false;

    extractor.appPage = {
        isClosed: () => appClosed,
        close: async () => { appClosed = true; },
        bringToFront: async () => {},
    };
    extractor.page = {
        isClosed: () => waClosed,
        close: async () => { waClosed = true; },
    };
    extractor.context = {
        close: async () => { ctxClosed = true; },
    };

    // Stop Watcher -> close ONLY Tab 2 (WhatsApp Web), leaving Tab 1 (App UI) and context alive!
    await extractor.close({ closeContext: false });
    assert.equal(waClosed, true);
    assert.equal(appClosed, false);
    assert.equal(ctxClosed, false);
    assert.equal(extractor.isOpen(), false); // WhatsApp tab is closed
    assert.equal(extractor.isAppTabOpen(), true); // App tab is still open

    // Stop-App.bat / full shutdown -> close entire Playwright browser context!
    await extractor.close({ closeContext: true });
    assert.equal(ctxClosed, true);
    assert.equal(extractor.context, null);
    assert.equal(extractor.appPage, null);
});

test('controller: scan pauses in Confirming Download, supports subset confirm, cancel, and stop unblock', async () => {
    const tmpDir = await makeTempDir('wa-scan-confirm-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const statePath = path.join(tmpDir, 'state.json');
    const storage = new StateStorage(statePath);
    const ts = new Date(2026, 11, 22, 10, 0, 0).toISOString();

    const scanned = [
        {
            kind: 'photo',
            messageId: 'confirm-1',
            sender: 'Driver A',
            senderNumber: '+62 811-0001',
            timestamp: ts,
            caption: 'KDMP Desa A',
            estimatedRemaining: 1,
        },
        {
            kind: 'photo',
            messageId: 'confirm-2',
            sender: 'Driver B',
            senderNumber: '+62 811-0002',
            timestamp: ts,
            caption: 'KDMP Desa B',
            estimatedRemaining: 1,
        },
    ];
    const downloadedIds = [];

    const mockExtractor = {
        isOpen: () => true,
        launch: async () => {},
        close: async () => {},
        waitForLogin: async () => true,
        openGroup: async (g) => g,
        scrollToBottom: async () => {},
        scanFullGroupHistory: async () => ({
            allPhotos: scanned,
            pendingPhotos: scanned,
            alreadyDownloadedCount: 0,
            scannedTotal: 2,
            estimatedPendingPhotos: 2,
            scrollSteps: 1,
            reachedTop: true,
            interrupted: false,
        }),
        extractPhotoByMessageId: async (id) => {
            downloadedIds.push(id);
            return {
                buffer: Buffer.from(`bytes-${id}`),
                mimeType: 'image/jpeg',
                originalFilename: null,
                isThumbnailFallback: false,
            };
        },
    };

    const controller = new WatcherController({
        storage,
        extractorFactory: () => mockExtractor,
        uploaderFactory: (s) => new LocalDriveSyncUploader(s.driveSyncFolder),
    });
    await controller.init();
    await storage.updateSettings({
        groupName: 'Test Confirm Group',
        driveSyncFolder: syncDir,
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        sopFilter: { enabled: false },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const uploader = new LocalDriveSyncUploader(syncDir);
    const settings = storage.getSettings();

    // 1) First scan after Start pauses in Confirming Download; confirming a subset downloads ONLY selected photo
    const runPromise = controller._runHistoryScanAndDownload(uploader, settings, () => false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(controller.state, 'Confirming Download');
    assert.equal(controller.pendingScanReview.items.length, 2);
    assert.equal(downloadedIds.length, 0);

    const confirmRes = controller.confirmScanDownload(['confirm-2']);
    assert.equal(confirmRes.ok, true);
    assert.equal(confirmRes.selectedCount, 1);

    const ok1 = await runPromise;
    assert.equal(ok1, true);
    assert.deepEqual(downloadedIds, ['confirm-2']);
    assert.equal(controller.pendingScanReview, null);
    assert.equal(controller._initialHistoryConfirmDone, true);

    // 1b) Subsequent scan while already started auto-downloads remaining undownloaded items WITHOUT showing dialog again
    downloadedIds.length = 0;
    const okAuto = await controller._runHistoryScanAndDownload(uploader, settings, () => false);
    assert.equal(okAuto, true);
    assert.deepEqual(downloadedIds, ['confirm-1']);
    assert.equal(controller.pendingScanReview, null);

    // 2) After reset (as if stopped & restarted), cancelling also marks confirmed for the active run (0 downloaded)
    controller._initialHistoryConfirmDone = false;
    downloadedIds.length = 0;
    const cancelRun = controller._runHistoryScanAndDownload(uploader, settings, () => false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(controller.state, 'Confirming Download');
    const cancelRes = controller.cancelScanDownload();
    assert.equal(cancelRes.ok, true);
    const ok2 = await cancelRun;
    assert.equal(ok2, true);
    assert.deepEqual(downloadedIds, []);
    assert.equal(controller.pendingScanReview, null);
    assert.equal(controller._initialHistoryConfirmDone, true);

    // 3) Stopping while confirming unblocks immediately and resets confirmation flag for next Start
    controller._initialHistoryConfirmDone = false;
    const stopRun = controller._runHistoryScanAndDownload(uploader, settings, () => false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(controller.state, 'Confirming Download');
    const stopRes = await controller.stop({ closeBrowser: true });
    assert.equal(stopRes.stopped, true);
    const ok3 = await stopRun;
    assert.equal(ok3, false);
    assert.equal(controller.pendingScanReview, null);
    assert.equal(controller._initialHistoryConfirmDone, false);
    assert.equal(controller.state, 'Idle');

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});


test('WhatsAppExtractor sidebar search: supports <input> selectors, trigger click, and #pane-side scroll fallback', async () => {
    const { SELECTORS } = require('../src/whatsapp/selectors');
    assert.ok(SELECTORS.sidebarSearchBox.some((s) => s.includes('input[type="text"]')));
    assert.ok(SELECTORS.sidebarSearchBox.some((s) => s.includes('input[type="search"]')));
    assert.ok(Array.isArray(SELECTORS.sidebarSearchTrigger) && SELECTORS.sidebarSearchTrigger.length > 0);

    // 1) _locateSidebarSearchBox clicks sidebarSearchTrigger when search input is initially collapsed
    let triggerClicked = false;
    const fakeInput = {
        isVisible: async () => triggerClicked,
        click: async () => {},
        evaluate: async () => 'input',
        inputValue: async () => 'old query',
    };
    const fakeTrigger = {
        isVisible: async () => !triggerClicked,
        click: async () => { triggerClicked = true; },
    };

    const extractor = new WhatsAppExtractor({ logFn: () => {}, onStatusHint: () => {} });
    extractor.page = {
        locator: (sel) => ({
            first: () => (SELECTORS.sidebarSearchTrigger.includes(sel) ? fakeTrigger : fakeInput),
        }),
    };

    const found = await extractor._locateSidebarSearchBox(() => false, 500);
    assert.equal(triggerClicked, true);
    assert.equal(found, fakeInput);
    assert.equal(await extractor._readSearchBoxValue(found), 'old query');

    // 2) _scrollChatListToFindGroup finds group after scrolling #pane-side
    let scrollCalls = 0;
    extractor.page = {
        evaluate: async () => {
            scrollCalls += 1;
            return true;
        },
    };
    extractor._clickGroupInChatList = async () => scrollCalls >= 2;
    const scrolledFound = await extractor._scrollChatListToFindGroup('Target Group', () => false, 5);
    assert.equal(scrolledFound, true);
    assert.equal(scrollCalls, 2);
});
