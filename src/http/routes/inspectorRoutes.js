const express = require('express');
const { asyncHandler } = require('../errorMiddleware');
const { AppError, ValidationError } = require('../../utils/errors');

const MAX_TEST_LOCAL_BYTES = 10 * 1024 * 1024; // 10 MB decoded image cap

function createInspectorRouter(controller) {
    const router = express.Router();

    // Query unified photo inspection queue with live filter counts
    router.get('/api/inspector/photos', (req, res) => {
        const filters = {
            status: req.query.status ? String(req.query.status) : 'all',
            group: req.query.group ? String(req.query.group) : '',
            batchId: req.query.batchId ? String(req.query.batchId) : '',
            validatedFolder: req.query.validatedFolder ? String(req.query.validatedFolder) : '',
            sopCategory: req.query.sopCategory ? String(req.query.sopCategory) : '',
            search: req.query.search ? String(req.query.search) : '',
            limit: req.query.limit !== undefined ? Number(req.query.limit) : 500,
            offset: req.query.offset !== undefined ? Number(req.query.offset) : 0,
        };
        const data = controller.getInspectorPhotos(filters);
        return res.json({ ok: true, ...data });
    });

    // Re-run OCR + Reverse Geocode + Hybrid SOP Vision + Document 1 audit on one photo
    router.post(
        '/api/inspector/photos/reanalyze',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const batchId = String(body.batchId || '').trim();
            const filename = String(body.filename || '').trim();
            if (!batchId || !filename) {
                throw new ValidationError('batchId and filename are required.');
            }
            try {
                const result = await controller.reanalyzeSinglePhoto({ batchId, filename });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Apply human decision ('approve' | 'reject' | 'needs_review') with optional location/SOP/Doc-1 edits
    router.post(
        '/api/inspector/photos/decision',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const batchId = String(body.batchId || '').trim();
            const filename = String(body.filename || '').trim();
            const action = String(body.action || '').trim();
            if (!batchId || !filename || !action) {
                throw new ValidationError('batchId, filename, and action are required.');
            }
            try {
                const result = await controller.applyPhotoInspectionDecision({
                    batchId,
                    filename,
                    action,
                    district: body.district,
                    village: body.village,
                    lat: body.lat,
                    lng: body.lng,
                    sopCategory: body.sopCategory,
                    reviewNote: body.reviewNote,
                    docAuditOverride: body.docAuditOverride,
                    trainModel: body.trainModel !== false,
                });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Bulk approve, reject, mark needs_review, re-analyze, or re-classify SOP on selected/pending photos
    router.post(
        '/api/inspector/photos/bulk',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const items = Array.isArray(body.items) ? body.items : [];
            const action = String(body.action || '').trim();
            const reclassifyPending = Boolean(body.reclassifyPending);
            if (!action || (items.length === 0 && !(action === 'reclassify' && reclassifyPending))) {
                throw new ValidationError('action and non-empty items array are required.');
            }
            try {
                const result = await controller.bulkInspectPhotos({
                    items,
                    action,
                    reclassifyPending,
                    reviewNote: body.reviewNote,
                    sopCategory: body.sopCategory,
                    district: body.district,
                    village: body.village,
                    trainModel: body.trainModel !== false,
                });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Pure in-memory dry-run test of a local photo (base64 JSON payload, <= 10 MB decoded)
    router.post(
        '/api/inspector/test-local',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const rawBase64 = String(body.imageBase64 || '').trim();
            const filename = String(body.filename || 'local-photo.jpg').trim() || 'local-photo.jpg';
            let mimeType = String(body.mimeType || '').trim();

            if (!rawBase64) {
                throw new ValidationError('imageBase64 is required.');
            }

            let base64Payload = rawBase64;
            const dataUrlMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(rawBase64);
            if (dataUrlMatch) {
                if (!mimeType) mimeType = dataUrlMatch[1];
                base64Payload = dataUrlMatch[2];
            }

            const buffer = Buffer.from(base64Payload, 'base64');
            if (!buffer || buffer.length === 0) {
                throw new ValidationError('Invalid base64 image payload.');
            }
            if (buffer.length > MAX_TEST_LOCAL_BYTES) {
                throw new AppError(
                    `Image exceeds 10 MB maximum (${(buffer.length / (1024 * 1024)).toFixed(1)} MB).`,
                    { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' }
                );
            }

            try {
                const result = await controller.testLocalPhotoBuffer({
                    buffer,
                    mimeType: mimeType || 'image/jpeg',
                    filename,
                });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    return router;
}

module.exports = { createInspectorRouter };
