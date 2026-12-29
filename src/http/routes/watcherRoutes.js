const express = require('express');
const { SESSION_COOKIE_NAME } = require('../authMiddleware');
const { asyncHandler } = require('../errorMiddleware');
const { AppError, ValidationError, AuthError } = require('../../utils/errors');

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
    router.put(
        '/api/settings',
        asyncHandler(async (req, res) => {
            try {
                const prevSettings = controller.storage.getSettings();
                const updated = await controller.storage.updateSettings(req.body || {});
                controller.invalidateHistoryForDateRangeChanges(prevSettings, updated);
                controller.emitLog('info', 'Settings updated and saved.', null, { module: 'storage' });
                controller.broadcastState({ immediate: true });
                res.json({ ok: true, settings: updated });
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Watcher lifecycle controls
    router.post(
        '/api/watcher/start',
        asyncHandler(async (_req, res) => {
            try {
                const result = await controller.start();
                res.json({ ok: true, ...result });
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    router.post(
        '/api/watcher/pause',
        asyncHandler(async (_req, res) => {
            const result = await controller.pause();
            res.json({ ok: true, ...result });
        })
    );

    router.post(
        '/api/watcher/stop',
        asyncHandler(async (req, res) => {
            const force = Boolean(req.body && req.body.force);
            const result = await controller.stop({ closeBrowser: true, force });
            res.json({ ok: true, ...result });
        })
    );

    router.post(
        '/api/watcher/rescan',
        asyncHandler(async (_req, res) => {
            try {
                const result = await controller.requestRescan();
                res.json({ ok: true, ...result });
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // One-off on-demand Download by Caption (does not alter saved settings or live monitoring)
    router.post(
        '/api/watcher/download-by-caption',
        asyncHandler(async (req, res) => {
            try {
                const result = await controller.startDownloadByCaption(req.body || {});
                res.json({ ok: true, ...result });
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Confirm selected items after a group scan pauses in 'Confirming Download'
    router.post(
        '/api/watcher/confirm-download',
        asyncHandler(async (req, res) => {
            try {
                const selectedKeys = Array.isArray(req.body?.selectedKeys) ? req.body.selectedKeys : [];
                const result = controller.confirmScanDownload(selectedKeys);
                res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Skip / cancel downloading scanned items held in 'Confirming Download'
    router.post(
        '/api/watcher/cancel-download',
        asyncHandler(async (_req, res) => {
            const result = controller.cancelScanDownload();
            res.json(result);
        })
    );

    // Stop an active group scan early and open the preview dialog with photos found so far
    router.post(
        '/api/watcher/finish-scan',
        asyncHandler(async (_req, res) => {
            const result = controller.finishScanAndReview();
            res.json(result);
        })
    );

    // Retry failed queue items
    router.post(
        '/api/retry',
        asyncHandler(async (req, res) => {
            try {
                const specificId = req.body && req.body.id ? String(req.body.id) : null;
                const result = await controller.retryFailed(specificId);
                res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Bulk clear retry queue (?mode=all|permanent)
    router.delete(
        '/api/retry',
        asyncHandler(async (req, res) => {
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
                controller.broadcastState({ immediate: true });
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
        })
    );

    // Dismiss an item from the Retry Queue
    router.delete(
        '/api/retry/:id',
        asyncHandler(async (req, res) => {
            const removed = await controller.storage.removeRetryItem(req.params.id);
            if (removed) {
                controller.emitLog('info', `Dismissed retry item ${req.params.id}.`, null, { module: 'retry' });
                controller.broadcastState({ immediate: true });
            }
            res.json({ ok: removed });
        })
    );

    // Fetch chats / groups from WhatsApp Web (defaults to Groups tab; supports custom WhatsApp Lists/Categories)
    router.get(
        '/api/whatsapp/groups',
        asyncHandler(async (req, res) => {
            const category = req.query && req.query.category ? String(req.query.category) : 'groups';
            const launchIfClosed =
                req.query && (req.query.launch === '1' || req.query.launch === 'true');
            try {
                const result = await controller.scanWhatsAppGroups({ category, launchIfClosed });
                return res.json(result);
            } catch (err) {
                if (err instanceof AppError) throw err;
                if (/not open yet/i.test(err.message)) {
                    throw new ValidationError(err.message);
                }
                throw err;
            }
        })
    );

    // Save selected WhatsApp group(s) from the Group Picker and optionally start monitoring immediately
    router.post(
        '/api/whatsapp/groups/confirm',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const groupNames = Array.isArray(body.groupNames) ? body.groupNames : [];
            const startMonitoring = body.startMonitoring !== undefined ? Boolean(body.startMonitoring) : true;
            const dateFrom = body.dateFrom !== undefined ? body.dateFrom : undefined;
            const dateTo = body.dateTo !== undefined ? body.dateTo : undefined;
            try {
                const result = await controller.confirmSelectedGroups({
                    groupNames,
                    startMonitoring,
                    dateFrom,
                    dateTo,
                });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Reset browser profile cleanly (without touching SQLite DB or downloaded photos)
    router.post(
        '/api/whatsapp/profile/reset',
        asyncHandler(async (_req, res) => {
            const result = await controller.resetWhatsAppProfile();
            return res.json(result);
        })
    );

    // Preview exact folders, counts, and preserved trained model samples before Factory Reset
    router.get('/api/system/factory-reset/preview', (_req, res) => {
        const preview = controller.getFactoryResetPreview();
        return res.json({ ok: true, ...preview });
    });

    // Execute Factory Reset (wipes photos, SQLite, WA profile/cookies, logs — preserves trained model knowledge base)
    router.post(
        '/api/system/factory-reset',
        asyncHandler(async (req, res) => {
            const confirmText = String(req.body?.confirmText || '').trim().toUpperCase();
            if (confirmText !== 'RESET') {
                throw new ValidationError(
                    'Confirmation required: send { "confirmText": "RESET" } to perform factory reset.'
                );
            }
            const result = await controller.factoryReset();
            res.setHeader(
                'Set-Cookie',
                `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
            );
            return res.json(result);
        })
    );

    // Loopback-only endpoint to open or focus Playwright Tab 1 (used when re-clicking Start-App.bat)
    router.post(
        '/api/system/open-app',
        asyncHandler(async (req, res) => {
            const remote = String(req.socket?.remoteAddress || '').trim();
            const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
            if (!isLoopback) {
                throw new AuthError('Open-app endpoint is restricted to localhost.', { statusCode: 403 });
            }
            const result = await controller.openAppBrowserTab();
            return res.json({ ok: true, ...result });
        })
    );

    // Loopback-only graceful app shutdown endpoint (used by Stop-App.bat to close Playwright + Node cleanly)
    router.post('/api/system/shutdown', (req, res) => {
        const remote = String(req.socket?.remoteAddress || '').trim();
        const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
        if (!isLoopback) {
            throw new AuthError('Shutdown endpoint is restricted to localhost.', { statusCode: 403 });
        }
        res.json({ ok: true, message: 'Shutting down WA Drive Batcher and closing Playwright browser...' });
        setTimeout(() => {
            controller.requestAppShutdown();
        }, 60).unref();
        return undefined;
    });

    return router;
}

module.exports = { createWatcherRouter };
