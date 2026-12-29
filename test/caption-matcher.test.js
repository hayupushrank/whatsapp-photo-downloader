const test = require('node:test');
const assert = require('node:assert/strict');

const {
    parseCaptionQuery,
    matchesCaption,
    filterPendingByCaption,
} = require('../src/whatsapp/captionMatcher');
const { searchGroupByCaption } = require('../src/whatsapp/inChatSearch');
const { WatcherController } = require('../src/controller/WatcherController');
const { StateStorage } = require('../src/storage/StateStorage');
const os = require('os');
const path = require('path');
const fsp = require('fs/promises');

test('captionMatcher: any, all, regex, bidi char stripping & companion burst inheritance', () => {
    // Any mode (case-insensitive comma-separated keywords)
    const anyQ = parseCaptionQuery({ query: 'puubunga, sonai', matchMode: 'any' });
    assert.equal(matchesCaption('\u200eNIK Koperasi : kdkmp_puubunga_baula', anyQ), true);
    assert.equal(matchesCaption('KOPDES : SONAI', anyQ), true);
    assert.equal(matchesCaption('KOPDES : BOKORI', anyQ), false);

    // All mode
    const allQ = parseCaptionQuery({ query: 'kdkmp, baula', matchMode: 'all' });
    assert.equal(matchesCaption('kdkmp_puubunga_baula', allQ), true);
    assert.equal(matchesCaption('kdkmp_puubunga', allQ), false);

    // Regex mode & invalid regex guard
    const rxQ = parseCaptionQuery({ query: '^kdkmp_[a-z]+_baula$', matchMode: 'regex' });
    assert.equal(matchesCaption('kdkmp_puubunga_baula', rxQ), true);
    assert.equal(matchesCaption('kdkmp_sonai', rxQ), false);
    assert.throws(() => parseCaptionQuery({ query: '[invalid(', matchMode: 'regex' }), /Invalid regex/);
    assert.throws(() => parseCaptionQuery({ query: '   ', matchMode: 'any' }), /at least one/);

    // Forward & backward burst companion inheritance stops at a different village caption
    const items = [
        { messageId: '1', senderNumber: '628111', timestamp: '2026-12-29T08:00:00Z', caption: '' },
        { messageId: '2', senderNumber: '628111', timestamp: '2026-12-29T08:01:00Z', caption: 'KOPDES : PUUBUNGA' },
        { messageId: '3', senderNumber: '628111', timestamp: '2026-12-29T08:02:00Z', caption: '' },
        { messageId: '4', senderNumber: '628222', timestamp: '2026-12-29T08:02:30Z', caption: '' }, // different sender
        { messageId: '5', senderNumber: '628111', timestamp: '2026-12-29T08:03:00Z', caption: 'KOPDES : BOKORI' },
        { messageId: '6', senderNumber: '628111', timestamp: '2026-12-29T08:04:00Z', caption: '' },
        { messageId: '7', senderNumber: '628111', timestamp: '2026-12-29T09:00:00Z', caption: 'KOPDES : SONAI' },
    ];

    const withComp = filterPendingByCaption(items, anyQ, { includeCompanions: true, burstWindowMinutes: 10 });
    assert.deepEqual(
        withComp.matched.map((x) => x.messageId),
        ['1', '2', '3', '7']
    );
    assert.equal(withComp.matchedDirectCount, 2);
    assert.equal(withComp.companionCount, 2);
    assert.equal(withComp.skippedCount, 3);

    const strict = filterPendingByCaption(items, anyQ, { includeCompanions: false });
    assert.deepEqual(
        strict.matched.map((x) => x.messageId),
        ['2', '7']
    );
});


test('searchGroupByCaption skips in-chat search cleanly in regex mode and when no page is open', async () => {
    const rxQ = parseCaptionQuery({ query: 'kdkmp_.*', matchMode: 'regex' });
    const res1 = await searchGroupByCaption({ page: {} }, { compiled: rxQ });
    assert.deepEqual(res1, { usedInChatSearch: false, reason: 'regex_mode' });

    const anyQ = parseCaptionQuery({ query: 'gintungkidul', matchMode: 'any' });
    const res2 = await searchGroupByCaption({ page: null }, { compiled: anyQ });
    assert.deepEqual(res2, { usedInChatSearch: false, reason: 'no_page' });
});

test('WatcherController.finishScanAndReview sets flag only while scanning', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wa-finish-scan-'));
    const storage = new StateStorage(path.join(tmpDir, 'state.json'));
    const controller = new WatcherController({
        storage,
        extractorFactory: () => ({ isOpen: () => false, close: async () => {} }),
    });
    await controller.init();

    assert.equal(controller.finishScanAndReview().ok, false);
    assert.equal(controller.finishScanRequested, false);

    controller.progress.phase = 'scanning';
    const res = controller.finishScanAndReview();
    assert.equal(res.ok, true);
    assert.equal(controller.finishScanRequested, true);

    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});
