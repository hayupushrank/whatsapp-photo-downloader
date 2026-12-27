const express = require('express');

const { getAppsScriptTemplate } = require('../../services/sheetsExporter');
const { asyncHandler } = require('../errorMiddleware');
const { AppError, ValidationError } = require('../../utils/errors');

function createSheetsRouter(controller) {
    const router = express.Router();

    // Return copy-pasteable Google Apps Script template (Code.gs)
    router.get('/api/sheets/script-template', (_req, res) => {
        res.json({ ok: true, script: getAppsScriptTemplate() });
    });

    // Test Google Apps Script Web App connection & Drive Parent Folder access
    router.post(
        '/api/sheets/test',
        asyncHandler(async (req, res) => {
            const override = req.body && typeof req.body === 'object' ? req.body : null;
            try {
                const result = await controller.testGoogleSheets(override);
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Export photos (local path and/or Drive URL) to Google Sheets via Apps Script
    router.post(
        '/api/sheets/export',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            try {
                const result = await controller.exportToGoogleSheets({
                    batchIds: Array.isArray(body.batchIds) ? body.batchIds : null,
                    linkMode: body.linkMode || null,
                    includeAlreadyExported: Boolean(body.includeAlreadyExported),
                    onlyMissingDriveUrl: Boolean(body.onlyMissingDriveUrl),
                });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    return router;
}

module.exports = { createSheetsRouter };
