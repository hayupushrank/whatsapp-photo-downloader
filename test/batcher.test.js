const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { DEFAULT_MEDIA_FILTERS } = require('../src/storage/defaults');
const {
    BatchManager,
    computeSha256,
    extractPhoneDigits,
    resolveSenderIdentifier,
    sanitizeSender,
    resolveGroupOutputFolder,
    extractAnchorCode,
    parseImageDimensions,
    evaluatePhotoException,
    formatPhotoFilename,
    renderFolderTemplate,
    resolveExtension,
} = require('../src/services/batcher');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const { WatcherController } = require('../server');
const { makeTempDir, makeFakePng, makeFakeGif } = require('./helpers');

test('batcher: KDKMP caption pattern (UPPERCASE), sender phone digits, fallback template, merging & custom templates', async () => {
    const tmpDir = await makeTempDir('wa-batcher-unit-');
    const storage = new StateStorage(path.join(tmpDir, 'state.json'));
    await storage.init();
    const batcher = new BatchManager(storage);

    assert.equal(sanitizeSender('Driver Budi'), 'DriverBudi');
    assert.equal(extractPhoneDigits('+62 813-1003-719'), '628131003719');
    assert.equal(extractPhoneDigits('628131003719@c.us'), '628131003719');
    assert.equal(extractPhoneDigits('Driver Budi'), null);
    assert.equal(resolveSenderIdentifier({ sender: 'SS', senderNumber: '+62 813-1003-719' }), '628131003719');
    assert.equal(resolveSenderIdentifier({ sender: 'Driver Budi', senderNumber: null }), 'DriverBudi');

    assert.equal(
        extractAnchorCode(
            '22/12/2026\nNIK Koperasi : KDKMP_Gintungkidul_Ciwaringin\nStatus : Done',
            storage.getSettings().captionRegex
        ),
        'KDKMP_GINTUNGKIDUL_CIWARINGIN'
    );

    const ts1 = new Date(2026, 11, 22, 15, 54, 0).toISOString();
    const ts2 = new Date(2026, 11, 22, 16, 10, 0).toISOString();

    const r1 = batcher.resolveBatch({
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts1,
        caption: '22/12/2026\nNIK Koperasi : KDKMP_Gintungkidul_Ciwaringin',
    });
    assert.equal(r1.isNew, true);
    assert.equal(r1.batch.folderName, '2026-12-22_628131003719_KDKMP_GINTUNGKIDUL_CIWARINGIN');

    const r1Merge = batcher.resolveBatch({
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts2,
        caption: 'Additional photos KDKMP_Gintungkidul_Ciwaringin',
    });
    assert.equal(r1Merge.isNew, false);
    assert.equal(r1Merge.batch.batchId, r1.batch.batchId);

    const rNoCap = batcher.resolveBatch({
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts1,
        caption: '',
    });
    assert.equal(rNoCap.isNew, true);
    assert.equal(rNoCap.batch.folderName, '628131003719-2026-12-22');

    const rNoMatch = batcher.resolveBatch({
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts2,
        caption: 'Done delivery',
    });
    assert.equal(rNoMatch.isNew, false);
    assert.equal(rNoMatch.batch.batchId, rNoCap.batch.batchId);

    const rSavedContact = batcher.resolveBatch({
        sender: 'Driver Budi',
        senderNumber: null,
        timestamp: ts1,
        caption: '',
    });
    assert.equal(rSavedContact.isNew, true);
    assert.equal(rSavedContact.batch.folderName, 'DriverBudi-2026-12-22');

    await storage.updateSettings({
        folderTemplate: '{match}',
        fallbackFolderTemplate: '{date}_{sender}',
    });
    const rCustom = batcher.resolveBatch({
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts1,
        caption: 'NIK Koperasi : KDKMP_Kepongpongan_Talun',
    });
    assert.equal(rCustom.batch.folderName, 'KDKMP_KEPONGPONGAN_TALUN');

    const rCustomFallback = batcher.resolveBatch({
        sender: 'SS',
        senderNumber: '+62 813-1003-719',
        timestamp: ts1,
        caption: '',
    });
    assert.equal(rCustomFallback.batch.folderName, '2026-12-22_628131003719');

    assert.equal(
        renderFolderTemplate('{date}_{sender}_{match}', {
            date: '2026-12-22',
            sender: '628131003719',
            match: 'KDKMP_TEST',
        }),
        '2026-12-22_628131003719_KDKMP_TEST'
    );

    const hash = computeSha256(Buffer.from('hello-image'));
    assert.equal(formatPhotoFilename(1, hash, resolveExtension('image/png')), `001_${hash.slice(0, 8)}.png`);
    assert.equal(formatPhotoFilename(12, hash, resolveExtension('image/jpeg')), `012_${hash.slice(0, 8)}.jpg`);
    assert.equal(
        formatPhotoFilename(2, hash, resolveExtension('image/jpeg'), true),
        `dup_002_${hash.slice(0, 8)}.jpg`
    );

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('media exception filters: blocks link/map thumbnails, stickers, GIFs, tiny files & low-res images while keeping real photos', async () => {
    const largePhoto = makeFakePng(1200, 1600, 32 * 1024);
    const tinyMapThumb = makeFakePng(300, 300, 6 * 1024);
    const lowResIcon = makeFakePng(128, 128, 25 * 1024);
    const gifBuf = makeFakeGif(400, 400);

    assert.deepEqual(parseImageDimensions(largePhoto), { width: 1200, height: 1600 });
    assert.deepEqual(parseImageDimensions(lowResIcon), { width: 128, height: 128 });
    assert.deepEqual(parseImageDimensions(gifBuf), { width: 400, height: 400 });

    assert.equal(
        evaluatePhotoException(
            { buffer: largePhoto, mimeType: 'image/jpeg', isThumbnailFallback: true },
            DEFAULT_MEDIA_FILTERS
        ).skip,
        true
    );
    assert.equal(
        evaluatePhotoException(
            { buffer: largePhoto, mimeType: 'image/webp', width: 512, height: 512, isThumbnailFallback: false },
            DEFAULT_MEDIA_FILTERS
        ).skip,
        true
    );
    assert.equal(
        evaluatePhotoException(
            { buffer: gifBuf, mimeType: 'image/gif', width: 400, height: 400, isThumbnailFallback: false },
            DEFAULT_MEDIA_FILTERS
        ).skip,
        true
    );
    assert.equal(
        evaluatePhotoException(
            { buffer: tinyMapThumb, mimeType: 'image/png', isThumbnailFallback: false },
            DEFAULT_MEDIA_FILTERS
        ).skip,
        true
    );
    assert.equal(
        evaluatePhotoException(
            { buffer: lowResIcon, mimeType: 'image/png', isThumbnailFallback: false },
            DEFAULT_MEDIA_FILTERS
        ).skip,
        true
    );
    assert.equal(
        evaluatePhotoException(
            { buffer: largePhoto, mimeType: 'image/png', isThumbnailFallback: false },
            DEFAULT_MEDIA_FILTERS
        ).skip,
        false
    );

    const tmpDir = await makeTempDir('wa-filter-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const statePath = path.join(tmpDir, 'state.json');
    const storage = new StateStorage(statePath);

    const mockExtractor = {
        isOpen: () => true,
        extractPhotoByMessageId: async (id) => {
            if (id === 'msg-maps-link') {
                return { skippedFiltered: true, reason: 'Did not open in Media Viewer (link preview)' };
            }
            if (id === 'msg-sticker') {
                return { buffer: largePhoto, mimeType: 'image/webp', width: 512, height: 512, isThumbnailFallback: false };
            }
            if (id === 'msg-real-photo') {
                return { buffer: largePhoto, mimeType: 'image/png', width: 1200, height: 1600, isThumbnailFallback: false };
            }
            throw new Error('Unexpected id');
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
        sopFilter: { enabled: false },
    });

    const settings = storage.getSettings();
    const groupDir = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const uploader = new LocalDriveSyncUploader(groupDir);
    const ts = new Date(2026, 11, 22, 18, 0, 0).toISOString();

    const rMap = await controller._processSinglePhotoMessage(
        { messageId: 'msg-maps-link', sender: 'Pa Krisna', timestamp: ts, caption: 'https://maps.google.com/...' },
        uploader,
        settings,
        () => false
    );
    assert.equal(rMap.ok, true);
    assert.equal(rMap.saved, false);
    assert.equal(rMap.skippedFiltered, true);

    const rSticker = await controller._processSinglePhotoMessage(
        { messageId: 'msg-sticker', sender: 'Pa Krisna', timestamp: ts, caption: '' },
        uploader,
        settings,
        () => false
    );
    assert.equal(rSticker.ok, true);
    assert.equal(rSticker.saved, false);
    assert.equal(rSticker.skippedFiltered, true);

    const rReal = await controller._processSinglePhotoMessage(
        { messageId: 'msg-real-photo', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_DesaTest' },
        uploader,
        settings,
        () => false
    );
    assert.equal(rReal.ok, true);
    assert.equal(rReal.saved, true);

    assert.equal(storage.getRetryQueue().length, 0);
    assert.equal(storage.hasProcessedMessage('msg-maps-link'), true);
    assert.equal(storage.hasProcessedMessage('msg-sticker'), true);
    assert.equal(storage.getSnapshot().stats.filteredSkipped, 2);
    assert.equal(storage.getSnapshot().stats.totalSaved, 1);

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});
