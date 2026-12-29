const express = require('express');
const fs = require('fs');

const {
    listKdmpSites,
    getKdmpDetail,
    getKdmpPhotoById,
    listLocationSuggestions,
} = require('../../storage/kdmpQueries');
const {
    buildKdmpExportCsv,
    buildKdmpExportXlsx,
    buildKdmpExportPdf,
    resolvePhotoBuffer,
    buildAndSaveKdmpCollage,
    validateKdmpSite,
    decideKdmpPhotos,
    updateKdmpRecord,
    deleteKdmpRecord,
    reorderKdmpRows,
    exportKdmpRowsToSheets,
    syncDriveIntoKdmp,
    importKdmpMasterFromSheet,
    importKdmpMasterCsv,
    syncWhatsAppIntoKdmp,
    manualLinkBatchToKdmp,
} = require('../../controller/kdmpRunner');
const { asyncHandler } = require('../errorMiddleware');
const { AppError, NotFoundError, ValidationError } = require('../../utils/errors');

function parseKdmpFilterQuery(src = {}) {
    return {
        search: src.search ? String(src.search) : '',
        status: src.status ? String(src.status) : 'all',
        source: src.source ? String(src.source) : 'all',
        nik: src.nik ? String(src.nik) : '',
        nama: src.nama ? String(src.nama) : '',
        reason: src.reason ? String(src.reason) : '',
        hasPhotos: src.hasPhotos ? String(src.hasPhotos) : 'all',
        sortBy: src.sortBy ? String(src.sortBy) : 'default',
        sortDir: src.sortDir ? String(src.sortDir) : 'asc',
    };
}

function createKdmpRouter(controller) {
    const router = express.Router();

    // Paginated, searchable KDMP Verification datatable
    router.get('/api/kdmp', (req, res) => {
        const filters = parseKdmpFilterQuery(req.query);
        const data = listKdmpSites(controller.storage.db, {
            ...filters,
            limit: req.query.limit !== undefined ? Number(req.query.limit) : 50,
            offset: req.query.offset !== undefined ? Number(req.query.offset) : 0,
        });
        return res.json({ ok: true, ...data });
    });

    // Distinct Village & District autocomplete suggestions (from kdmp_sites + batch photos)
    router.get('/api/kdmp/locations', (_req, res) => {
        const suggestions = listLocationSuggestions(controller.storage.db);
        return res.json({ ok: true, ...suggestions });
    });

    // Offline CSV export (respects active header/search/status filters)
    router.get('/api/kdmp/export-csv', (req, res) => {
        const csv = buildKdmpExportCsv(controller.storage.db, parseKdmpFilterQuery(req.query));
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="kdmp-verification.csv"');
        return res.send(`\uFEFF${csv}`);
    });

    // Styled Excel (.xlsx) export (respects active header/search/status filters)
    router.get(
        '/api/kdmp/export-xlsx',
        asyncHandler(async (req, res) => {
            const buf = await buildKdmpExportXlsx(controller.storage.db, parseKdmpFilterQuery(req.query));
            res.setHeader(
                'Content-Type',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            );
            res.setHeader('Content-Disposition', 'attachment; filename="kdmp-verification.xlsx"');
            return res.send(buf);
        })
    );

    // Landscape A4 PDF report export with embedded collage thumbnails
    router.get(
        '/api/kdmp/export-pdf',
        asyncHandler(async (req, res) => {
            const buf = await buildKdmpExportPdf(controller.storage.db, parseKdmpFilterQuery(req.query));
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', 'attachment; filename="kdmp-verification.pdf"');
            return res.send(buf);
        })
    );

    // Single KDMP detail with merged Drive + WA photos and validation log
    router.get('/api/kdmp/:nik', (req, res) => {
        const detail = getKdmpDetail(controller.storage.db, req.params.nik);
        if (!detail) {
            return res.status(404).json({ ok: false, error: `KDMP "${req.params.nik}" not found.` });
        }
        return res.json({ ok: true, ...detail });
    });

    // Bulk import master KDMP rows from CSV/TSV text
    router.post(
        '/api/kdmp/import-csv',
        asyncHandler(async (req, res) => {
            const csvText = String(req.body?.csvText || '');
            if (!csvText.trim()) throw new ValidationError('csvText is required.');
            try {
                return res.json(importKdmpMasterCsv(controller, csvText));
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Import master KDMP rows from Google Sheet tab
    router.post(
        '/api/kdmp/import-sheet',
        asyncHandler(async (req, res) => {
            try {
                return res.json(await importKdmpMasterFromSheet(controller, req.body?.sheetName || ''));
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Scan existing Google Drive folder link via Apps Script & index photos per KDMP
    router.post(
        '/api/kdmp/sync-drive',
        asyncHandler(async (req, res) => {
            try {
                return res.json(await syncDriveIntoKdmp(controller, req.body?.driveUrl || ''));
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Auto-match existing WhatsApp batches into KDMP rows
    router.post('/api/kdmp/sync-whatsapp', (_req, res) => {
        return res.json(syncWhatsAppIntoKdmp(controller));
    });

    // Manually link one unmatched WhatsApp batch to a specific NIK KDMP
    router.post(
        '/api/kdmp/link-batch',
        asyncHandler(async (req, res) => {
            const batchId = String(req.body?.batchId || '').trim();
            const nikKdmp = String(req.body?.nikKdmp || '').trim();
            if (!batchId || !nikKdmp) {
                throw new ValidationError('batchId and nikKdmp are required.');
            }
            try {
                return res.json(manualLinkBatchToKdmp(controller, { batchId, nikKdmp }));
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Export KDMP rows + combined collage images + Validation Log history to Google Sheets
    router.post(
        '/api/kdmp/export-sheets',
        asyncHandler(async (req, res) => {
            try {
                return res.json(
                    await exportKdmpRowsToSheets(controller, {
                        nikKdmps: Array.isArray(req.body?.nikKdmps) ? req.body.nikKdmps : null,
                        onlyValidated: Boolean(req.body?.onlyValidated),
                        filters: req.body?.filters ? parseKdmpFilterQuery(req.body.filters) : null,
                    })
                );
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Stream a KDMP photo (local WA file or cached Drive file) with optional ?thumb=1
    router.get(
        '/api/kdmp/:nik/photos/:photoId',
        asyncHandler(async (req, res) => {
            const photo = getKdmpPhotoById(controller.storage.db, req.params.nik, req.params.photoId);
            if (!photo) throw new NotFoundError('Photo not found.');
            const resolved = await resolvePhotoBuffer(controller, photo);
            res.setHeader('Content-Type', resolved.mimeType || 'image/jpeg');
            res.setHeader('Cache-Control', 'private, max-age=3600');
            return res.send(resolved.buffer);
        })
    );

    // Stream combined collage JPEG for a KDMP
    router.get('/api/kdmp/:nik/collage', (req, res) => {
        const detail = getKdmpDetail(controller.storage.db, req.params.nik);
        if (!detail || !detail.site.collageLocalPath || !fs.existsSync(detail.site.collageLocalPath)) {
            return res.status(404).json({ ok: false, error: 'Collage has not been generated yet.' });
        }
        res.setHeader('Cache-Control', 'no-cache');
        return res.sendFile(detail.site.collageLocalPath);
    });

    // (Re)generate combined collage JPEG on demand
    router.post(
        '/api/kdmp/:nik/collage',
        asyncHandler(async (req, res) => {
            try {
                const built = await buildAndSaveKdmpCollage(controller, req.params.nik);
                const detail = getKdmpDetail(controller.storage.db, req.params.nik);
                return res.json({
                    ok: true,
                    renderedCount: built.renderedCount,
                    totalCount: built.totalCount,
                    width: built.width,
                    height: built.height,
                    ...detail,
                });
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Persist manual drag-to-reorder row positions
    router.post(
        '/api/kdmp/reorder',
        asyncHandler(async (req, res) => {
            const orderedNiks = Array.isArray(req.body?.orderedNiks) ? req.body.orderedNiks : [];
            if (orderedNiks.length === 0) {
                throw new ValidationError('orderedNiks array is required.');
            }
            const result = reorderKdmpRows(controller, {
                orderedNiks,
                offset: Number(req.body?.offset) || 0,
            });
            return res.json({ ok: true, ...result });
        })
    );

    // Edit KDMP metadata, NIK (safely re-linking photos & logs), Status & Reason
    router.put(
        '/api/kdmp/:nik',
        asyncHandler(async (req, res) => {
            try {
                return res.json(updateKdmpRecord(controller, req.params.nik, req.body || {}));
            } catch (err) {
                const msg = err.message || 'Update failed.';
                if (/not found/i.test(msg)) throw new NotFoundError(msg);
                throw err instanceof AppError ? err : new ValidationError(msg);
            }
        })
    );

    // Delete KDMP row, photo references, validation logs & local collage (never original WA/Drive photos)
    router.delete(
        '/api/kdmp/:nik',
        asyncHandler(async (req, res) => {
            try {
                return res.json(await deleteKdmpRecord(controller, req.params.nik));
            } catch (err) {
                const msg = err.message || 'Delete failed.';
                if (/not found/i.test(msg)) throw new NotFoundError(msg);
                throw err instanceof AppError ? err : new ValidationError(msg);
            }
        })
    );

    // Individual or batch Approve/Reject for photos inside the KDMP Detail Modal
    router.post(
        '/api/kdmp/:nik/photos/decision',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const photoIds = Array.isArray(body.photoIds) ? body.photoIds : [];
            const action = String(body.action || '').trim();
            if (photoIds.length === 0 || !action) {
                throw new ValidationError('photoIds and action ("approve" | "reject") are required.');
            }
            try {
                return res.json(
                    await decideKdmpPhotos(controller, {
                        nikKdmp: req.params.nik,
                        photoIds,
                        action,
                        reviewNote: String(body.reviewNote || ''),
                    })
                );
            } catch (err) {
                const msg = err.message || 'Photo decision failed.';
                if (/not found/i.test(msg)) throw new NotFoundError(msg);
                throw err instanceof AppError ? err : new ValidationError(msg);
            }
        })
    );

    // Save validation decision (Waiting / Pending / Done + reason) with optional fast `skipCollage`
    router.post(
        '/api/kdmp/:nik/validate',
        asyncHandler(async (req, res) => {
            const status = String(req.body?.status || '').trim();
            if (!status) throw new ValidationError('status is required (Waiting, Pending, or Done).');
            try {
                return res.json(
                    await validateKdmpSite(controller, {
                        nikKdmp: req.params.nik,
                        status,
                        reason: String(req.body?.reason || ''),
                        skipCollage: Boolean(req.body?.skipCollage),
                    })
                );
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    return router;
}

module.exports = { createKdmpRouter };
