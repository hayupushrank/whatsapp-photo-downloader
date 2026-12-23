const express = require('express');

const { getAppsScriptTemplate } = require('../../services/sheetsExporter');

function createSheetsRouter(controller) {
    const router = express.Router();

    // Return copy-pasteable Google Apps Script template (Code.gs)
    router.get('/api/sheets/script-template', (_req, res) => {
        res.json({ ok: true, script: getAppsScriptTemplate() });
    });

    // Test Google Apps Script Web App connection & Drive Parent Folder access
    router.post('/api/sheets/test', async (req, res) => {
        try {
            const override = req.body && typeof req.body === 'object' ? req.body : null;
            const result = await controller.testGoogleSheets(override);
            return res.json(result);
        } catch (err) {
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    // Export photos (local path and/or Drive URL) to Google Sheets via Apps Script
    router.post('/api/sheets/export', async (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const result = await controller.exportToGoogleSheets({
                batchIds: Array.isArray(body.batchIds) ? body.batchIds : null,
                linkMode: body.linkMode || null,
                includeAlreadyExported: Boolean(body.includeAlreadyExported),
                onlyMissingDriveUrl: Boolean(body.onlyMissingDriveUrl),
            });
            return res.json(result);
        } catch (err) {
            controller.emitLog('error', `Google Sheets export failed: ${err.message}`);
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    return router;
}

module.exports = { createSheetsRouter };
