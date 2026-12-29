const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const sharp = require('sharp');

const { StateStorage } = require('../src/storage/StateStorage');
const {
    listKdmpSites,
    upsertKdmpMasterRows,
    matchKdmpByText,
    extractKdmpIdentity,
    upgradeKdmpSiteNikInDb,
    syncWhatsAppBatchPhotosToKdmp,
    rebuildLegacyWhatsAppKdmpRows,
    getKdmpDetail,
} = require('../src/storage/kdmpQueries');
const { generateKdmpCollage } = require('../src/services/collageGenerator');
const { extractDriveFolderId } = require('../src/services/sheetsExporter');
const { WatcherController, createApp } = require('../server');
const { makeTempDir, startTestServer, httpGetBuffer, httpGetText, httpGetJson, httpRequestJson, httpPostJson, httpDeleteJson } = require('./helpers');
const ExcelJS = require('exceljs');

test('kdmp: 7,500-row bulk import, search/pagination speed, auto-match, collage generation, Drive sync & Sheets export', async () => {
    const tmpDir = await makeTempDir('wa-kdmp-test-');
    const syncDir = path.join(tmpDir, 'Drive');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath);
    const controller = new WatcherController({ storage });
    await controller.init();

    // Mock Apps Script endpoint
    const capturedCalls = [];
    const sampleJpg = await sharp({
        create: { width: 320, height: 240, channels: 3, background: { r: 30, g: 120, b: 200 } },
    })
        .jpeg()
        .toBuffer();

    controller._fetchImpl = async (_url, opts) => {
        const body = JSON.parse(opts.body);
        capturedCalls.push(body);
        if (body.action === 'scan_drive_folder') {
            return {
                ok: true,
                status: 200,
                text: async () =>
                    JSON.stringify({
                        ok: true,
                        folderId: body.folderId,
                        folderName: 'KDMP Master Drive',
                        subfolders: [
                            {
                                folderId: 'sub-1',
                                folderName: '3209000000000001 Desa Alpha',
                                folderUrl: 'https://drive.google.com/drive/folders/sub-1',
                                photos: [
                                    { fileId: 'drv-file-1', name: 'foto1.jpg', mimeType: 'image/jpeg', url: 'https://drive.google.com/file/d/drv-file-1/view' },
                                    { fileId: 'drv-file-2', name: 'foto2.jpg', mimeType: 'image/jpeg', url: 'https://drive.google.com/file/d/drv-file-2/view' },
                                ],
                            },
                        ],
                    }),
            };
        }
        if (body.action === 'fetch_drive_file') {
            return {
                ok: true,
                status: 200,
                text: async () =>
                    JSON.stringify({
                        ok: true,
                        fileId: body.fileId,
                        name: `${body.fileId}.jpg`,
                        mimeType: 'image/jpeg',
                        base64: sampleJpg.toString('base64'),
                    }),
            };
        }
        if (body.action === 'upload_collage') {
            return {
                ok: true,
                status: 200,
                text: async () =>
                    JSON.stringify({
                        ok: true,
                        fileId: 'collage-id-1',
                        viewUrl: 'https://drive.google.com/file/d/collage-id-1/view',
                        thumbnailUrl: 'https://drive.google.com/thumbnail?id=collage-id-1&sz=w1000',
                    }),
            };
        }
        if (body.action === 'export_kdmp') {
            return {
                ok: true,
                status: 200,
                text: async () =>
                    JSON.stringify({
                        ok: true,
                        inserted: body.sites.length,
                        updated: 0,
                        logsAppended: body.logs.length,
                    }),
            };
        }
        throw new Error(`Unexpected action: ${body.action}`);
    };

    await storage.updateSettings({
        driveSyncFolder: syncDir,
        googleSheets: {
            webAppUrl: 'https://script.google.com/macros/s/mock/exec',
            kdmpSheetName: 'KDMP Verification',
            kdmpLogSheetName: 'Validation Log',
            autoSyncKdmpOnValidate: false,
        },
    });

    const app = createApp(controller);
    const { port, close } = await startTestServer(app);

    try {
        // 1. Drive folder URL parsing
        assert.equal(
            extractDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr?usp=sharing'),
            '1AbCdEfGhIjKlMnOpQr'
        );
        assert.equal(extractDriveFolderId('https://drive.google.com/open?id=1XyZaBcDeFgHiJkLm'), '1XyZaBcDeFgHiJkLm');

        // 2. Bulk insert 7,500 KDMP master rows and benchmark query
        const bulkRows = [];
        for (let i = 1; i <= 7500; i += 1) {
            bulkRows.push({
                nikKdmp: `3209${String(i).padStart(12, '0')}`,
                namaKdmp: i === 1 ? 'KDMP Desa Alpha' : `KDMP Site ${i}`,
                desa: i === 1 ? 'Alpha' : `Desa${i}`,
                kecamatan: 'Ciwaringin',
            });
        }
        const upRes = upsertKdmpMasterRows(storage.db, bulkRows);
        assert.equal(upRes.inserted, 7500);

        const t0 = Date.now();
        const found = listKdmpSites(storage.db, { search: '3209000000000001', limit: 20 });
        const elapsedMs = Date.now() - t0;
        assert.equal(found.total, 1);
        assert.equal(found.sites[0].namaKdmp, 'KDMP Desa Alpha');
        assert.ok(elapsedMs < 500, `Expected fast search, got ${elapsedMs}ms`);

        // 3. Auto-matching priority (exact NIK wins over name)
        assert.equal(
            matchKdmpByText(storage.db, { texts: ['KDKMP 3209000000000002 Desa Alpha'] }),
            '3209000000000002'
        );
        assert.equal(
            matchKdmpByText(storage.db, { texts: ['Folder Desa Alpha'], village: 'Alpha' }),
            '3209000000000001'
        );

        // 4. Sync Drive folder link via API
        const syncRes = await httpPostJson(port, '/api/kdmp/sync-drive', {
            driveUrl: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr',
        });
        assert.equal(syncRes.status, 200);
        assert.equal(syncRes.json.indexedPhotos, 2);
        assert.equal(syncRes.json.matchedFolders, 1);

        // 5. Validate KDMP (Pending + reason) -> generates combined collage JPEG + logs validation history
        const valRes = await httpPostJson(port, '/api/kdmp/3209000000000001/validate', {
            status: 'Pending',
            reason: 'Kurang foto #05, foto buram',
        });
        assert.equal(valRes.status, 200);
        assert.equal(valRes.json.site.status, 'Pending');
        assert.equal(valRes.json.site.reason, 'Kurang foto #05, foto buram');
        assert.equal(valRes.json.validationLogs.length, 1);
        assert.ok(fs.existsSync(valRes.json.site.collageLocalPath), 'Collage JPEG should be created on disk');

        // Verify collage is a real valid JPEG via sharp
        const meta = await sharp(valRes.json.site.collageLocalPath).metadata();
        assert.equal(meta.format, 'jpeg');
        assert.ok(meta.width >= 600 && meta.height >= 400);

        // 6. Export to Google Sheets -> uploads collage + sends main upsert & Validation Log payload
        const expRes = await httpPostJson(port, '/api/kdmp/export-sheets', {
            nikKdmps: ['3209000000000001'],
        });
        assert.equal(expRes.status, 200);
        assert.equal(expRes.json.collagesUploaded, 1);
        assert.equal(expRes.json.logsAppended, 1);

        const exportCall = capturedCalls.find((c) => c.action === 'export_kdmp');
        assert.ok(exportCall);
        assert.equal(exportCall.sites[0].nikKdmp, '3209000000000001');
        assert.equal(exportCall.sites[0].photoCount, 2);
        assert.equal(exportCall.sites[0].status, 'Pending');
        assert.equal(exportCall.sites[0].collageDriveId, 'collage-id-1');
        assert.equal(exportCall.logs.length, 1);

        // 7. Standalone collage generator handles 12 tiles cleanly
        const twelve = await generateKdmpCollage({
            nikKdmp: '3209000000000009',
            namaKdmp: 'Twelve Test',
            status: 'Done',
            items: Array.from({ length: 12 }, (_, idx) => ({
                buffer: sampleJpg,
                filename: `p_${idx + 1}.jpg`,
                source: 'whatsapp',
            })),
        });
        assert.equal(twelve.renderedCount, 12);
        assert.ok(twelve.buffer.length > 5000);

        // 8. CSV import endpoint works cleanly
        const csvRes = await httpPostJson(port, '/api/kdmp/import-csv', {
            csvText: 'NIK KDKMP,Nama KDKMP,Desa,Kecamatan\n3209999999999999,KDMP Baru,Maju,Cirebon',
        });
        assert.equal(csvRes.status, 200);
        assert.equal(csvRes.json.inserted, 1);

        const listRes = await httpGetJson(port, '/api/kdmp?status=Pending');
        assert.equal(listRes.status, 200);
        assert.equal(listRes.json.counts.Pending, 1);
        assert.equal(listRes.json.counts.all, 7501);

        // 9. Header filters, sorting & filtered CSV / XLSX / PDF exports
        const filteredRes = await httpGetJson(
            port,
            '/api/kdmp?nik=3209000000000001&reason=buram&hasPhotos=yes&sortBy=nik&sortDir=desc'
        );
        assert.equal(filteredRes.status, 200);
        assert.equal(filteredRes.json.total, 1);
        assert.equal(filteredRes.json.sites[0].nikKdmp, '3209000000000001');

        const csvExportRes = await httpGetText(port, '/api/kdmp/export-csv?status=Pending');
        assert.equal(csvExportRes.status, 200);
        assert.ok(csvExportRes.body.includes('3209000000000001'));
        assert.ok(!csvExportRes.body.includes('3209999999999999'), 'CSV export should respect status=Pending filter');

        const xlsxRes = await httpGetBuffer(port, '/api/kdmp/export-xlsx?status=Pending');
        assert.equal(xlsxRes.status, 200);
        assert.equal(xlsxRes.buf.subarray(0, 2).toString('ascii'), 'PK');
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(xlsxRes.buf);
        const ws = wb.getWorksheet('KDMP Verification');
        assert.ok(ws);
        // Row 1 = filter banner, Row 2 = header, Row 3 = 1 matching site
        assert.equal(ws.rowCount, 3);
        assert.equal(ws.getRow(3).getCell(1).value, '3209000000000001');

        const pdfRes = await httpGetBuffer(port, '/api/kdmp/export-pdf?status=Pending');
        assert.equal(pdfRes.status, 200);
        assert.equal(pdfRes.buf.subarray(0, 5).toString('ascii'), '%PDF-');
        assert.ok(pdfRes.buf.length > 5000, `Expected PDF with embedded collage thumbnail, got ${pdfRes.buf.length} bytes`);

        // 10. Fast inline validation (`skipCollage: true`) + persistent manual row reorder
        const fastValRes = await httpPostJson(port, '/api/kdmp/3209999999999999/validate', {
            status: 'Done',
            reason: 'Fast inline OK',
            skipCollage: true,
        });
        assert.equal(fastValRes.status, 200);
        assert.equal(fastValRes.json.site.status, 'Done');
        assert.equal(fastValRes.json.site.reason, 'Fast inline OK');

        const reorderRes = await httpPostJson(port, '/api/kdmp/reorder', {
            orderedNiks: ['3209999999999999', '3209000000000001'],
            offset: 0,
        });
        assert.equal(reorderRes.status, 200);
        assert.equal(reorderRes.json.updated, 2);

        const manualRes = await httpGetJson(port, '/api/kdmp?sortBy=manual&limit=10');
        assert.equal(manualRes.status, 200);
        assert.equal(manualRes.json.sites[0].nikKdmp, '3209999999999999');
        assert.equal(manualRes.json.sites[1].nikKdmp, '3209000000000001');

        // 11. Edit KDMP (metadata + NIK rename re-linking photos/logs + collision guard) & Delete KDMP
        const collisionRes = await httpRequestJson(port, 'PUT', '/api/kdmp/3209999999999999', {
            nikKdmp: '3209000000000001',
        });
        assert.equal(collisionRes.status, 400);

        const editRes = await httpRequestJson(port, 'PUT', '/api/kdmp/3209000000000001', {
            nikKdmp: 'kdkmp_alpha_renamed',
            namaKdmp: 'Koperasi Desa Alpha Baru',
            desa: 'Alpha',
            kecamatan: 'Ciwaringin',
            driveFolderUrl: 'https://drive.google.com/drive/folders/1RenamedFolderAbc',
        });
        assert.equal(editRes.status, 200);
        assert.equal(editRes.json.renamed, true);
        assert.equal(editRes.json.site.nikKdmp, 'kdkmp_alpha_renamed');
        assert.equal(editRes.json.site.namaKdmp, 'Koperasi Desa Alpha Baru');
        assert.equal(editRes.json.site.driveFolderId, '1RenamedFolderAbc');
        assert.equal(editRes.json.photos.length, 2);
        assert.equal(editRes.json.validationLogs.length, 1);

        const delRes = await httpDeleteJson(port, '/api/kdmp/kdkmp_alpha_renamed');
        assert.equal(delRes.status, 200);
        assert.equal(delRes.json.deleted, true);
        assert.equal(getKdmpDetail(storage.db, 'kdkmp_alpha_renamed'), null);
    } finally {
        await close();
        storage.close();
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});

test('kdmp regression: standardized kdkmp_desa_kecamatan NIK, Koperasi Desa naming, mixed-batch split, upgrade & migration', async () => {
    // 1. Real WhatsApp caption & folder identity extraction rules
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['\u200eNIK Koperasi : \nkdkmp_AMASARA_BAITO\n*Nopol : DT 8060 ME'] }),
        { nikKdmp: 'kdkmp_amasara_baito', namaKdmp: 'Koperasi Desa Amasara', desa: 'Amasara', kecamatan: 'Baito' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['NIK KOPARASI\n\nKDKMP_ aopa_ angata\n\nnopol DT 8628 DE'] }),
        { nikKdmp: 'kdkmp_aopa_angata', namaKdmp: 'Koperasi Desa Aopa', desa: 'Aopa', kecamatan: 'Angata' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['NIK Koperasi : kdkmp_desa_buke\nDokumentasi POD'] }),
        { nikKdmp: 'kdkmp_buke', namaKdmp: 'Koperasi Desa Buke', desa: 'Buke', kecamatan: '' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['NIK kOPERASI\n\nKDKMP DESA BAITO\n\nNO HP : 082292203274'] }),
        { nikKdmp: 'kdkmp_baito', namaKdmp: 'Koperasi Desa Baito', desa: 'Baito', kecamatan: '' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['KDKMP KEL ANAWAI'] }),
        { nikKdmp: 'kdkmp_anawai', namaKdmp: 'Koperasi Kelurahan Anawai', desa: 'Anawai', kecamatan: '' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['KOPDES : SONAI\n\nDT : 8456 NE\nHP : 082137372516'] }),
        { nikKdmp: 'kdkmp_sonai', namaKdmp: 'Koperasi Desa Sonai', desa: 'Sonai', kecamatan: '' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['KOPDES: PUUNGGAWU KAWU\n\nDT : 8062 NE'] }),
        { nikKdmp: 'kdkmp_puunggawu_kawu', namaKdmp: 'Koperasi Desa Puunggawu Kawu', desa: 'Puunggawu Kawu', kecamatan: '' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['Kopdes tudameaso. Mover Sudirman no hp 082190108883.'] }),
        { nikKdmp: 'kdkmp_tudameaso', namaKdmp: 'Koperasi Desa Tudameaso', desa: 'Tudameaso', kecamatan: '' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['nma.RIDWAN\n\nNO.082293826081\n\nKOPDES. BUMI RAYA'] }),
        { nikKdmp: 'kdkmp_bumi_raya', namaKdmp: 'Koperasi Desa Bumi Raya', desa: 'Bumi Raya', kecamatan: '' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ texts: ['kdkmp_puubunga_baula'] }),
        { nikKdmp: 'kdkmp_puubunga_baula', namaKdmp: 'Koperasi Desa Puubunga', desa: 'Puubunga', kecamatan: 'Baula' }
    );
    assert.deepEqual(
        extractKdmpIdentity({ validatedFolder: 'KDKMP_PALANGGA_UNKNOWN', district: 'Palangga' }),
        { nikKdmp: 'kdkmp_palangga', namaKdmp: 'Koperasi Desa Palangga', desa: '', kecamatan: 'Palangga' }
    );
    // Never turn phone numbers, empty captions, or chatter into KDMP rows
    assert.equal(extractKdmpIdentity({ texts: [''] }), null);
    assert.equal(extractKdmpIdentity({ texts: ['HP : 082137372516'] }), null);
    assert.equal(extractKdmpIdentity({ texts: ['6282310252815-2026-12-27'] }), null);
    assert.equal(extractKdmpIdentity({ texts: ['Bapak bapak mover... Penerima pihak kopdes yak'] }), null);

    // 2. Live Inspector approve/reject creates standardized lowercase kdkmp_* row + upgrades with kecamatan
    const tmpDir = await makeTempDir('wa-kdmp-sync-');
    const syncDir = path.join(tmpDir, 'Drive');
    const batchDir = path.join(syncDir, '6281288846014-2026-12-27');
    await fsp.mkdir(batchDir, { recursive: true });
    const sampleJpg = await sharp({
        create: { width: 160, height: 120, channels: 3, background: { r: 80, g: 150, b: 90 } },
    })
        .jpeg()
        .toBuffer();
    const approvePath = path.join(batchDir, '001_approve.jpg');
    const rejectPath = path.join(batchDir, '002_reject.jpg');
    await fsp.writeFile(approvePath, sampleJpg);
    await fsp.writeFile(rejectPath, sampleJpg);

    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath, { sopSeedFilePath: null });
    const controller = new WatcherController({ storage });
    await controller.init();
    await storage.updateSettings({ driveSyncFolder: syncDir });

    const now = new Date().toISOString();
    const batch = storage.upsertBatch({
        batchId: 'b-kdmp-1',
        folderName: '6281288846014-2026-12-27',
        groupName: 'Grup Kopdes',
        outputRoot: syncDir,
        sender: 'Driver',
        anchorKey: '2026-12-27',
        firstTimestamp: now,
        lastTimestamp: now,
        status: 'Done',
    });
    await storage.recordSavedPhoto({
        batch,
        sha256: 'hash-approve-1',
        filename: '001_approve.jpg',
        filePath: approvePath,
        sender: 'Driver',
        timestamp: now,
        groupName: 'Grup Kopdes',
        messageId: 'm-1',
        caption: 'NIK Koperasi : kdkmp_puubunga',
    });
    await storage.recordSavedPhoto({
        batch,
        sha256: 'hash-reject-2',
        filename: '002_reject.jpg',
        filePath: rejectPath,
        sender: 'Driver',
        timestamp: now,
        groupName: 'Grup Kopdes',
        messageId: 'm-2',
        caption: 'NIK Koperasi : kdkmp_puubunga_baula',
    });

    const app = createApp(controller);
    const { port, close } = await startTestServer(app);

    try {
        // Approve photo -> auto-creates kdkmp_puubunga / Koperasi Desa Puubunga (Done, 1 photo)
        const approveRes = await httpPostJson(port, '/api/inspector/photos/decision', {
            batchId: 'b-kdmp-1',
            filename: '001_approve.jpg',
            action: 'approve',
            village: 'Puubunga',
            trainModel: false,
        });
        assert.equal(approveRes.status, 200);

        const afterApprove = await httpGetJson(port, '/api/kdmp');
        assert.equal(afterApprove.status, 200);
        assert.equal(afterApprove.json.total, 1);
        assert.equal(afterApprove.json.sites[0].nikKdmp, 'kdkmp_puubunga');
        assert.equal(afterApprove.json.sites[0].namaKdmp, 'Koperasi Desa Puubunga');
        assert.equal(afterApprove.json.sites[0].status, 'Done');
        assert.equal(afterApprove.json.sites[0].photoCount, 1);

        // Reject second photo that includes kecamatan -> upgrades PK cleanly to kdkmp_puubunga_baula
        const rejectRes = await httpPostJson(port, '/api/inspector/photos/decision', {
            batchId: 'b-kdmp-1',
            filename: '002_reject.jpg',
            action: 'reject',
            reviewNote: 'No timestamp watermark',
            trainModel: false,
        });
        assert.equal(rejectRes.status, 200);

        const detail = getKdmpDetail(storage.db, 'kdkmp_puubunga_baula');
        assert.ok(detail);
        assert.equal(detail.site.nikKdmp, 'kdkmp_puubunga_baula');
        assert.equal(detail.site.namaKdmp, 'Koperasi Desa Puubunga');
        assert.equal(detail.site.status, 'Pending');
        assert.equal(detail.site.reason, 'No timestamp watermark');
        assert.equal(detail.site.photoCount, 1);
        assert.equal(detail.validationLogs.length, 2);
        assert.equal(getKdmpDetail(storage.db, 'kdkmp_puubunga'), null);

        // 3. Direct upgrade helper preserves photo/log linkage when upgrading kdkmp_sonai -> kdkmp_sonai_unaaha
        storage.db
            .prepare(
                "INSERT INTO kdmp_sites (nik_kdmp, nama_kdmp, desa, status, reason, updated_at) VALUES ('kdkmp_sonai', 'Koperasi Desa Sonai', 'Sonai', 'Done', 'OK', ?)"
            )
            .run(now);
        const upgraded = upgradeKdmpSiteNikInDb(storage.db, 'kdkmp_sonai', {
            nikKdmp: 'kdkmp_sonai_unaaha',
            namaKdmp: 'Koperasi Desa Sonai',
            desa: 'Sonai',
            kecamatan: 'Unaaha',
        });
        assert.equal(upgraded, 'kdkmp_sonai_unaaha');
        assert.equal(getKdmpDetail(storage.db, 'kdkmp_sonai_unaaha').site.status, 'Done');
    } finally {
        await close();
        storage.close();
    }

    // 4. Mixed-village driver batch splits per photo & startup migration cleans phone-number rows while preserving CSV & status
    const storage2 = new StateStorage(dbPath, { sopSeedFilePath: null });
    const controller2 = new WatcherController({ storage: storage2 });
    await storage2.init();

    const mixedBatch = {
        batchId: 'b-mixed-1',
        folderName: '6282137372516-2026-12-27',
        anchorKey: '2026-12-27',
        outputRoot: syncDir,
        photos: [
            { filename: 'a1.jpg', caption: 'KOPDES: AHUAWALI\nHP : 082137372516', timestamp: now, validationStatus: 'pending' },
            { filename: 'a2.jpg', caption: '', timestamp: now, validationStatus: 'pending' }, // inherits AHUAWALI
            { filename: 's1.jpg', caption: 'KOPDES : SONAI\nHP : 082137372516', timestamp: now, validationStatus: 'pending' },
        ],
    };
    storage2.upsertBatch({
        batchId: mixedBatch.batchId,
        folderName: mixedBatch.folderName,
        groupName: 'Grup Kopdes',
        outputRoot: syncDir,
        sender: '+62 821-3737-2516',
        anchorKey: mixedBatch.anchorKey,
        firstTimestamp: now,
        lastTimestamp: now,
        status: 'Done',
    });
    const mixedBatchDir = path.join(syncDir, mixedBatch.folderName);
    await fsp.mkdir(mixedBatchDir, { recursive: true });
    for (const p of mixedBatch.photos) {
        const fp = path.join(mixedBatchDir, p.filename);
        await fsp.writeFile(fp, sampleJpg);
        await storage2.recordSavedPhoto({
            batch: { batchId: mixedBatch.batchId },
            sha256: `sha-${p.filename}`,
            filename: p.filename,
            filePath: fp,
            sender: '+62 821-3737-2516',
            timestamp: now,
            groupName: 'Grup Kopdes',
            messageId: `msg-${p.filename}`,
            caption: p.caption,
        });
    }

    // Seed a CSV master row (must remain untouched) + a legacy phone-number row (must be rebuilt & status preserved)
    storage2.db.exec('DELETE FROM kdmp_validation_logs; DELETE FROM kdmp_photos; DELETE FROM kdmp_sites;');
    upsertKdmpMasterRows(storage2.db, [{ nikKdmp: '3209000000000001', namaKdmp: 'KDMP Master CSV', desa: 'Master' }]);
    storage2.db
        .prepare(
            "INSERT INTO kdmp_sites (nik_kdmp, nama_kdmp, status, reason, wa_photo_count, updated_at) VALUES ('082137372516', '082137372516', 'Pending', 'Kurang foto', 1, ?)"
        )
        .run(now);
    storage2.db
        .prepare(
            "INSERT INTO kdmp_photos (nik_kdmp, source, source_key, filename, local_path, sort_order, created_at) VALUES ('082137372516', 'whatsapp', 'b-mixed-1::s1.jpg', 's1.jpg', '', 0, ?)"
        )
        .run(now);

    try {
        await controller2.init();
        const after = listKdmpSites(storage2.db, { limit: 50 });
        const niks = after.sites.map((s) => s.nikKdmp).sort();
        assert.deepEqual(niks, ['3209000000000001', 'kdkmp_ahuawali', 'kdkmp_puubunga_baula', 'kdkmp_sonai']);
        assert.equal(getKdmpDetail(storage2.db, '082137372516'), null);
        assert.equal(getKdmpDetail(storage2.db, 'kdkmp_ahuawali').site.photoCount, 2);
        assert.equal(getKdmpDetail(storage2.db, 'kdkmp_sonai').site.photoCount, 1);
        assert.equal(getKdmpDetail(storage2.db, 'kdkmp_sonai').site.status, 'Pending');
        assert.equal(getKdmpDetail(storage2.db, 'kdkmp_sonai').site.reason, 'Kurang foto');
        assert.equal(getKdmpDetail(storage2.db, '3209000000000001').site.namaKdmp, 'KDMP Master CSV');

        // Confirm second call is a fast no-op
        const secondMig = rebuildLegacyWhatsAppKdmpRows(storage2.db, storage2.getBatches(), syncDir);
        assert.equal(secondMig.migrated, false);
        assert.equal(
            syncWhatsAppBatchPhotosToKdmp(storage2.db, [mixedBatch], syncDir, { autoCreate: true }).touchedCount,
            2
        );
    } finally {
        storage2.close();
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
});
