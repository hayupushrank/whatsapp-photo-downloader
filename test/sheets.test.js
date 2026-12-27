const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const fsp = require('fs/promises');

const { StateStorage } = require('../src/storage/StateStorage');
const { resolveGroupOutputFolder } = require('../src/services/batcher');
const { LocalDriveSyncUploader } = require('../src/services/driveUploader');
const { WatcherController, createApp } = require('../server');
const { makeTempDir, startTestServer, httpGetJson, httpPostJson } = require('./helpers');

test('google sheets export: exports local photo paths & Drive URLs, prevents duplicates, and re-syncs missing Drive URLs', async () => {
    const tmpDir = await makeTempDir('wa-sheets-export-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');

    const sheetRowsByKey = new Map();
    let simulateDriveSyncedForSecond = false;

    const mockGasServer = await new Promise((resolve) => {
        const s = http.createServer((req, res) => {
            let body = '';
            req.on('data', (c) => (body += c));
            req.on('end', () => {
                const payload = JSON.parse(body || '{}');

                if (payload.action === 'ping') {
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(
                        JSON.stringify({
                            ok: true,
                            spreadsheetName: 'Mock Delivery Log',
                            sheetName: payload.sheetName,
                            sheetExists: true,
                            driveParentFolderName: 'output_batches',
                        })
                    );
                    return;
                }

                if (payload.action === 'export') {
                    let inserted = 0;
                    let updated = 0;
                    let resolvedDriveUrls = 0;
                    let pendingDriveSync = 0;
                    const results = [];

                    for (const row of payload.rows || []) {
                        let driveUrl = row.driveUrl || '';
                        let driveFileId = row.driveFileId || '';

                        if (payload.linkMode !== 'local' && !driveUrl) {
                            const isSecond = row.filename.startsWith('002_');
                            if (!isSecond || simulateDriveSyncedForSecond) {
                                driveFileId = `file-${row.filename}`;
                                driveUrl = `https://drive.google.com/file/d/${driveFileId}/view`;
                                resolvedDriveUrls += 1;
                            } else {
                                pendingDriveSync += 1;
                            }
                        }

                        if (sheetRowsByKey.has(row.photoKey)) {
                            const existing = sheetRowsByKey.get(row.photoKey);
                            if (driveUrl) existing.driveUrl = driveUrl;
                            updated += 1;
                        } else {
                            sheetRowsByKey.set(row.photoKey, { ...row, driveUrl });
                            inserted += 1;
                        }

                        results.push({
                            photoKey: row.photoKey,
                            batchId: row.batchId,
                            filename: row.filename,
                            driveUrl,
                            driveFileId,
                        });
                    }

                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(
                        JSON.stringify({
                            ok: true,
                            inserted,
                            updated,
                            resolvedDriveUrls,
                            pendingDriveSync,
                            results,
                        })
                    );
                    return;
                }

                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: 'Unknown action' }));
            });
        });
        s.listen(0, '127.0.0.1', () => resolve(s));
    });

    const gasPort = mockGasServer.address().port;
    const mockWebAppUrl = `http://127.0.0.1:${gasPort}/exec`;

    const storage = new StateStorage(dbPath);
    const mockExtractor = {
        isOpen: () => true,
        extractPhotoByMessageId: async (id) => ({
            buffer: Buffer.from(`sheets-photo-${id}`),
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
        mediaFilters: { minFileSizeKb: 0, minImageDimensionPx: 0 },
        sopFilter: { enabled: false },
        googleSheets: {
            webAppUrl: mockWebAppUrl,
            sheetName: 'WA Photos',
            driveParentFolderId: 'drive-parent-999',
            linkMode: 'both',
        },
        saveDelayMinMs: 300,
        saveDelayMaxMs: 300,
    });

    const settings = storage.getSettings();
    const groupDir = resolveGroupOutputFolder(settings.groups[0], syncDir);
    const uploader = new LocalDriveSyncUploader(groupDir);
    const ts = new Date(2026, 11, 22, 20, 0, 0).toISOString();
    const groupCtx = { groupName: settings.groups[0].name, outputRoot: groupDir };

    const p1 = await controller._processSinglePhotoMessage(
        { messageId: 'sh-1', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_SheetsTest' },
        uploader, settings, () => false, groupCtx
    );
    await controller._processSinglePhotoMessage(
        { messageId: 'sh-2', sender: 'SS', senderNumber: '+62 813-1003-719', timestamp: ts, caption: 'KDKMP_SheetsTest' },
        uploader, settings, () => false, groupCtx
    );
    await storage.setBatchStatus(p1.batchId, 'Done');

    const apiSrv = await startTestServer(createApp(controller));

    try {
        const tplRes = await httpGetJson(apiSrv.port, '/api/sheets/script-template');
        assert.equal(tplRes.status, 200);
        assert.ok(tplRes.json.script.includes('function doPost(e)'));

        const pingRes = await httpPostJson(apiSrv.port, '/api/sheets/test', {});
        assert.equal(pingRes.status, 200);
        assert.equal(pingRes.json.spreadsheetName, 'Mock Delivery Log');
        assert.equal(pingRes.json.driveParentFolderName, 'output_batches');

        const exp1 = await httpPostJson(apiSrv.port, '/api/sheets/export', { linkMode: 'both' });
        assert.equal(exp1.status, 200);
        assert.equal(exp1.json.inserted, 2);
        assert.equal(exp1.json.resolvedDriveUrls, 1);
        assert.equal(exp1.json.pendingDriveSync, 1);
        assert.equal(sheetRowsByKey.size, 2);

        const batchAfter1 = storage.getBatchById(p1.batchId);
        assert.ok(batchAfter1.photos[0].filePath.endsWith(p1.filename));
        assert.ok(batchAfter1.photos[0].driveUrl.includes('drive.google.com/file/d/'));
        assert.ok(batchAfter1.photos[0].sheetExportedAt);
        assert.ok(!batchAfter1.photos[1].driveUrl);
        assert.ok(batchAfter1.photos[1].sheetExportedAt);

        const exp2 = await httpPostJson(apiSrv.port, '/api/sheets/export', { linkMode: 'both' });
        assert.equal(exp2.status, 200);
        assert.equal(exp2.json.totalProcessed, 0);
        assert.equal(sheetRowsByKey.size, 2);

        simulateDriveSyncedForSecond = true;
        const exp3 = await httpPostJson(apiSrv.port, '/api/sheets/export', {
            linkMode: 'drive',
            onlyMissingDriveUrl: true,
        });
        assert.equal(exp3.status, 200);
        assert.equal(exp3.json.totalProcessed, 1);
        assert.equal(exp3.json.inserted, 0);
        assert.equal(exp3.json.updated, 1);
        assert.equal(exp3.json.resolvedDriveUrls, 1);
        assert.equal(sheetRowsByKey.size, 2);

        const batchAfter3 = storage.getBatchById(p1.batchId);
        assert.ok(batchAfter3.photos[1].driveUrl.includes('drive.google.com/file/d/'));
        assert.equal(storage.getSnapshot().batches[0].exportedCount, 2);
        assert.equal(storage.getSnapshot().batches[0].driveUrlCount, 2);
    } finally {
        await apiSrv.close();
        await new Promise((resolve) => mockGasServer.close(resolve));
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});
