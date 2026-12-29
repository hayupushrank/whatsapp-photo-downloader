const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fsp = require('fs/promises');

const {
    normalizeDateOnlyString,
    parseWhatsAppDateDivider,
    evaluateDateRange,
    parsePrePlainText,
} = require('../src/whatsapp/parsers');
const { resolveEffectiveDateRange } = require('../src/storage/defaults');
const { StateStorage } = require('../src/storage/StateStorage');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const { WatcherController } = require('../server');
const { runHistoryScanAndDownload } = require('../src/controller/historyScanner');
const { makeTempDir } = require('./helpers');

test('dateRange parsers: normalizeDateOnlyString, parseWhatsAppDateDivider, evaluateDateRange & divider fallback', () => {
    // normalizeDateOnlyString
    assert.equal(normalizeDateOnlyString(''), '');
    assert.equal(normalizeDateOnlyString('2026-12-28'), '2026-12-28');
    assert.equal(normalizeDateOnlyString('2026-02-31'), '');
    assert.throws(() => normalizeDateOnlyString('28-12-2026', { strict: true, label: 'Start' }), /YYYY-MM-DD/);
    assert.throws(() => normalizeDateOnlyString('2026-02-31', { strict: true, label: 'Start' }), /valid calendar/);

    // parseWhatsAppDateDivider
    const now = new Date(2026, 11, 28, 14, 0, 0, 0); // 2026-12-28
    const today = parseWhatsAppDateDivider('TODAY', now);
    assert.equal(today.getFullYear(), 2026);
    assert.equal(today.getMonth(), 11);
    assert.equal(today.getDate(), 28);

    const hariIni = parseWhatsAppDateDivider('Hari Ini', now);
    assert.equal(hariIni.getDate(), 28);

    const yesterday = parseWhatsAppDateDivider('Kemarin', now);
    assert.equal(yesterday.getDate(), 27);

    const numeric = parseWhatsAppDateDivider('26/12/2026', now);
    assert.equal(numeric.getFullYear(), 2026);
    assert.equal(numeric.getMonth(), 11);
    assert.equal(numeric.getDate(), 26);

    const indoLong = parseWhatsAppDateDivider('Sabtu, 26 Desember 2026', now);
    assert.equal(indoLong.getMonth(), 11);
    assert.equal(indoLong.getDate(), 26);

    const enLong = parseWhatsAppDateDivider('December 5, 2026', now);
    assert.equal(enLong.getMonth(), 11);
    assert.equal(enLong.getDate(), 5);

    assert.equal(parseWhatsAppDateDivider('random chat text', now), null);

    // parsePrePlainText falls back to divider date when missing
    const withDivider = parsePrePlainText(null, now, indoLong);
    assert.equal(withDivider.hasExplicitDate, true);
    assert.equal(new Date(withDivider.timestamp).getDate(), 26);

    const withoutAny = parsePrePlainText(null, now, null);
    assert.equal(withoutAny.hasExplicitDate, false);

    // evaluateDateRange inclusive local days
    const startOfDay = new Date(2026, 11, 20, 0, 0, 0, 0).toISOString();
    const endOfDay = new Date(2026, 11, 26, 23, 59, 59, 999).toISOString();
    const justBefore = new Date(2026, 11, 19, 23, 59, 59, 999).toISOString();
    const justAfter = new Date(2026, 11, 27, 0, 0, 0, 0).toISOString();
    const range = { dateFrom: '2026-12-20', dateTo: '2026-12-26' };

    assert.deepEqual(evaluateDateRange(startOfDay, {}), { match: true, relation: 'unbounded' });
    assert.deepEqual(evaluateDateRange(startOfDay, range), { match: true, relation: 'in_range' });
    assert.deepEqual(evaluateDateRange(endOfDay, range), { match: true, relation: 'in_range' });
    assert.deepEqual(evaluateDateRange(justBefore, range), { match: false, relation: 'before' });
    assert.deepEqual(evaluateDateRange(justAfter, range), { match: false, relation: 'after' });
    // Unknown date is safely included
    assert.deepEqual(evaluateDateRange(justAfter, range, { hasExplicitDate: false }), {
        match: true,
        relation: 'unknown',
    });

    // resolveEffectiveDateRange
    const globalSettings = { downloadDateFrom: '2026-12-01', downloadDateTo: '2026-12-31' };
    assert.deepEqual(resolveEffectiveDateRange({ name: 'A', dateFrom: '', dateTo: '' }, globalSettings), {
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
        isOverride: false,
    });
    assert.deepEqual(
        resolveEffectiveDateRange({ name: 'B', dateFrom: '2026-12-10', dateTo: '2026-12-15' }, globalSettings),
        {
            dateFrom: '2026-12-10',
            dateTo: '2026-12-15',
            isOverride: true,
        }
    );
});

test('dateRange storage, validation, controller auto-rescan, confirmSelectedGroups & historyScanner integration', async () => {
    const tmpDir = await makeTempDir('wa-daterange-test-');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const syncDir = path.join(tmpDir, 'Drive');
    const storage = new StateStorage(dbPath);
    await storage.init();

    try {
        // Validation rejects invalid format & inverted order
        await assert.rejects(
            () => storage.updateSettings({ downloadDateFrom: '2026-12-30', downloadDateTo: '2026-12-10' }),
            /cannot be after/
        );
        await assert.rejects(
            () => storage.updateSettings({ downloadDateFrom: '28/12/2026' }),
            /YYYY-MM-DD/
        );
        await assert.rejects(
            () =>
                storage.updateSettings({
                    groups: [
                        { id: 'g1', name: 'Bad Group', enabled: true, outputFolder: '', dateFrom: '2026-12-20', dateTo: '2026-12-01' },
                    ],
                }),
            /Bad Group/
        );

        // Save global + per-group override and confirm reload persistence from SQLite
        await storage.updateSettings({
            driveSyncFolder: syncDir,
            downloadDateFrom: '2026-12-01',
            downloadDateTo: '2026-12-20',
            groups: [
                { id: 'g1', name: 'Inherit Group', enabled: true, outputFolder: '', dateFrom: '', dateTo: '' },
                { id: 'g2', name: 'Override Group', enabled: true, outputFolder: '', dateFrom: '2026-12-10', dateTo: '2026-12-12' },
            ],
        });
        storage.close();

        const reloaded = new StateStorage(dbPath);
        await reloaded.init();
        const s = reloaded.getSettings();
        assert.equal(s.downloadDateFrom, '2026-12-01');
        assert.equal(s.downloadDateTo, '2026-12-20');
        assert.equal(s.groups[0].dateFrom, '');
        assert.equal(s.groups[1].dateFrom, '2026-12-10');
        assert.equal(s.groups[1].dateTo, '2026-12-12');

        // Controller: invalidation only clears groups whose effective range changed
        let capturedDateRange = null;
        const mockExtractor = {
            async launch() {},
            async waitForLogin() { return true; },
            async openGroup() {},
            async scrollToBottom() {},
            async close() {},
            async scanFullGroupHistory(opts) {
                capturedDateRange = opts.dateRange;
                return {
                    allPhotos: [],
                    pendingPhotos: [],
                    alreadyDownloadedCount: 0,
                    scannedTotal: 5,
                    skippedOutOfRangeCount: 3,
                    estimatedPendingPhotos: 0,
                    scrollSteps: 2,
                    reachedTop: false,
                    stoppedEarlyByDate: true,
                    interrupted: false,
                };
            },
        };

        const controller = new WatcherController({
            storage: reloaded,
            extractorFactory: () => mockExtractor,
            uploaderFactory: (cfg) => new LocalDriveSyncUploader(cfg.driveSyncFolder),
        });

        controller._historyDoneGroups.add('inherit group');
        controller._historyDoneGroups.add('override group');
        controller.state = 'Running';

        const prevSettings = reloaded.getSettings();
        const nextSettings = await reloaded.updateSettings({
            downloadDateFrom: '2026-12-05',
            downloadDateTo: '2026-12-20',
        });
        const inv = controller.invalidateHistoryForDateRangeChanges(prevSettings, nextSettings);
        assert.equal(inv.globalChanged, true);
        assert.equal(controller._historyDoneGroups.has('inherit group'), false);
        assert.equal(controller._historyDoneGroups.has('override group'), true); // Kept! Has its own override
        assert.equal(controller.rescanRequested, true);

        // runHistoryScanAndDownload forwards effective dateRange & reports skipped count
        const uploader = new LocalDriveSyncUploader(syncDir);
        const ok = await runHistoryScanAndDownload(controller, uploader, nextSettings, () => false, {
            group: nextSettings.groups[1],
            groupName: 'Override Group',
            outputRoot: syncDir,
        });
        assert.equal(ok, true);
        assert.deepEqual(capturedDateRange, { dateFrom: '2026-12-10', dateTo: '2026-12-12', isOverride: true });
        assert.ok(controller.progress.currentLabel.includes('3 outside range'));

        // confirmSelectedGroups persists optional dateFrom / dateTo from Group Picker
        controller.state = 'Selecting Groups';
        const confirmRes = await controller.confirmSelectedGroups({
            groupNames: ['Inherit Group'],
            startMonitoring: false,
            dateFrom: '2026-12-22',
            dateTo: '2026-12-28',
        });
        assert.equal(confirmRes.settings.downloadDateFrom, '2026-12-22');
        assert.equal(confirmRes.settings.downloadDateTo, '2026-12-28');

        reloaded.close();
    } finally {
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});
