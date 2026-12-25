const express = require('express');

function createWatcherRouter(controller) {
    const router = express.Router();

    // Full status snapshot (used for initial load & polling fallback)
    router.get('/api/status', (_req, res) => {
        res.json(controller.getPublicStatus());
    });

    // Real-time Server-Sent Events (SSE) stream
    router.get('/api/events', (req, res) => {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        controller.registerSseClient(res);

        const heartbeat = setInterval(() => {
            try {
                res.write(': keepalive\n\n');
            } catch {
                clearInterval(heartbeat);
            }
        }, 20000);

        req.on('close', () => {
            clearInterval(heartbeat);
            controller.unregisterSseClient(res);
        });
    });

    // Update persisted settings
    router.put('/api/settings', async (req, res) => {
        try {
            const updated = await controller.storage.updateSettings(req.body || {});
            controller.emitLog('info', 'Settings updated and saved.');
            controller.broadcastState();
            res.json({ ok: true, settings: updated });
        } catch (err) {
            res.status(400).json({ ok: false, error: err.message });
        }
    });

    // Watcher lifecycle controls
    router.post('/api/watcher/start', async (_req, res) => {
        try {
            const result = await controller.start();
            res.json({ ok: true, ...result });
        } catch (err) {
            controller.emitLog('error', `Start failed: ${err.message}`);
            res.status(400).json({ ok: false, error: err.message });
        }
    });

    router.post('/api/watcher/pause', async (_req, res) => {
        const result = await controller.pause();
        res.json({ ok: true, ...result });
    });

    router.post('/api/watcher/stop', async (req, res) => {
        const force = Boolean(req.body && req.body.force);
        const result = await controller.stop({ closeBrowser: true, force });
        res.json({ ok: true, ...result });
    });

    router.post('/api/watcher/rescan', async (_req, res) => {
        try {
            const result = await controller.requestRescan();
            res.json({ ok: true, ...result });
        } catch (err) {
            controller.emitLog('error', `Rescan failed: ${err.message}`);
            res.status(400).json({ ok: false, error: err.message });
        }
    });

    // Retry failed queue items
    router.post('/api/retry', async (req, res) => {
        try {
            const specificId = req.body && req.body.id ? String(req.body.id) : null;
            const result = await controller.retryFailed(specificId);
            res.json(result);
        } catch (err) {
            controller.emitLog('error', `Retry failed: ${err.message}`);
            res.status(400).json({ ok: false, error: err.message });
        }
    });

    // Bulk clear retry queue (?mode=all|permanent)
    router.delete('/api/retry', async (req, res) => {
        const mode = String(req.query?.mode || req.body?.mode || 'all').toLowerCase();
        const removedCount = await controller.storage.clearRetryQueue({ mode });
        if (removedCount > 0) {
            controller.emitLog(
                'info',
                mode === 'permanent'
                    ? `Cleared ${removedCount} permanently-failed item(s) from Retry Queue.`
                    : `Cleared all ${removedCount} item(s) from Retry Queue.`,
                null,
                { module: 'retry' }
            );
            controller.broadcastState();
        }
        res.json({
            ok: true,
            removedCount,
            remaining: controller.storage.getRetryQueue().length,
            message:
                removedCount > 0
                    ? `Cleared ${removedCount} retry queue item(s).`
                    : 'No matching retry items to clear.',
        });
    });

    // Dismiss an item from the Retry Queue
    router.delete('/api/retry/:id', async (req, res) => {
        const removed = await controller.storage.removeRetryItem(req.params.id);
        if (removed) {
            controller.emitLog('info', `Dismissed retry item ${req.params.id}.`, null, { module: 'retry' });
            controller.broadcastState();
        }
        res.json({ ok: removed });
    });

    // Fetch chats / groups from WhatsApp Web (defaults to Groups tab; supports custom WhatsApp Lists/Categories)
    router.get('/api/whatsapp/groups', async (req, res) => {
        try {
            const category = req.query && req.query.category ? String(req.query.category) : 'groups';
            const launchIfClosed =
                req.query && (req.query.launch === '1' || req.query.launch === 'true');
            const result = await controller.scanWhatsAppGroups({ category, launchIfClosed });
            return res.json(result);
        } catch (err) {
            const status = /not open yet/i.test(err.message) ? 400 : 500;
            return res.status(status).json({ ok: false, error: err.message });
        }
    });

    // Save selected WhatsApp group(s) from the Group Picker and optionally start monitoring immediately
    router.post('/api/whatsapp/groups/confirm', async (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const groupNames = Array.isArray(body.groupNames) ? body.groupNames : [];
            const startMonitoring = body.startMonitoring !== undefined ? Boolean(body.startMonitoring) : true;
            const result = await controller.confirmSelectedGroups({ groupNames, startMonitoring });
            return res.json(result);
        } catch (err) {
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    // Reset browser profile cleanly (without touching SQLite DB or downloaded photos)
    router.post('/api/whatsapp/profile/reset', async (_req, res) => {
        try {
            const result = await controller.resetWhatsAppProfile();
            return res.json(result);
        } catch (err) {
            controller.emitLog('error', `Profile reset failed: ${err.message}`);
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    return router;
}

module.exports = { createWatcherRouter };
