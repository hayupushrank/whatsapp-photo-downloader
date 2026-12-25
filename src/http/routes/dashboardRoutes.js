const express = require('express');
const { buildCoverageCsv } = require('../../storage/dashboardQueries');

function createDashboardRouter(controller) {
    const router = express.Router();

    // Aggregated SQLite analytics for the Dashboard view
    router.get('/api/dashboard/stats', (req, res) => {
        try {
            const range = req.query && req.query.range ? String(req.query.range) : 'all';
            const group = req.query && req.query.group ? String(req.query.group) : '';
            const stats = controller.storage.getDashboardStats({ range, group });
            return res.json({ ok: true, ...stats });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    // One-click District/Village coverage report CSV download
    router.get('/api/dashboard/coverage.csv', (req, res) => {
        try {
            const range = req.query && req.query.range ? String(req.query.range) : 'all';
            const group = req.query && req.query.group ? String(req.query.group) : '';
            const stats = controller.storage.getDashboardStats({ range, group });
            const csv = buildCoverageCsv(stats);
            const dateTag = new Date().toISOString().slice(0, 10);
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader(
                'Content-Disposition',
                `attachment; filename="wa-foto-coverage-${dateTag}.csv"`
            );
            return res.send(csv);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    return router;
}

module.exports = { createDashboardRouter };
