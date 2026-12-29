const express = require('express');
const { isLoopbackAddress } = require('../../utils/appPaths');
const {
    getDevConfigPayload,
    updateDevConfig,
    resetDevConfig,
    hasDevPassphrase,
    verifyDevPassphrase,
    setDevPassphrase,
    createDevToken,
    verifyDevToken,
} = require('../../config/devConfig');

function isLoopbackReq(req) {
    const addr = req.socket?.remoteAddress || req.ip || '';
    if (typeof isLoopbackAddress === 'function') return isLoopbackAddress(addr);
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function extractToken(req) {
    const header = String(req.headers['x-dev-token'] || '').trim();
    return header;
}

function createDevConfigRouter(controller) {
    const router = express.Router();

    // Always loopback-only (never exposed over LAN/Docker publicly)
    router.use('/api/dev', (req, res, next) => {
        if (!isLoopbackReq(req)) {
            return res.status(403).json({
                ok: false,
                error: 'Developer config is restricted to localhost (loopback) connections.',
            });
        }
        return next();
    });

    router.get('/api/dev/status', (req, res) => {
        const db = controller.storage.db;
        const locked = hasDevPassphrase(db);
        const unlocked = !locked || verifyDevToken(db, extractToken(req));
        return res.json({ ok: true, hasPassphrase: locked, unlocked });
    });

    router.post('/api/dev/unlock', (req, res) => {
        const db = controller.storage.db;
        const passphrase = String(req.body?.passphrase || '');
        if (!verifyDevPassphrase(db, passphrase)) {
            return res.status(401).json({ ok: false, error: 'Incorrect developer passphrase.' });
        }
        const token = createDevToken();
        return res.json({ ok: true, token, unlocked: true });
    });

    const requireUnlocked = (req, res, next) => {
        const db = controller.storage.db;
        if (!verifyDevToken(db, extractToken(req))) {
            return res.status(401).json({ ok: false, error: 'Developer console is locked. Enter passphrase first.' });
        }
        return next();
    };

    router.get('/api/dev/config', requireUnlocked, (_req, res) => {
        return res.json({ ok: true, ...getDevConfigPayload() });
    });

    router.put('/api/dev/config', requireUnlocked, (req, res) => {
        try {
            const payload = updateDevConfig(controller.storage.db, req.body?.patch || req.body || {});
            controller.emitLog('info', 'Developer runtime configuration updated via /#/__dev.', null, {
                module: 'system',
            });
            return res.json({ ok: true, ...payload });
        } catch (err) {
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    router.post('/api/dev/config/reset', requireUnlocked, (_req, res) => {
        const payload = resetDevConfig(controller.storage.db);
        controller.emitLog('info', 'Developer runtime configuration reset to defaults.', null, {
            module: 'system',
        });
        return res.json({ ok: true, ...payload });
    });

    router.put('/api/dev/passphrase', requireUnlocked, (req, res) => {
        try {
            const result = setDevPassphrase(controller.storage.db, req.body?.passphrase || '');
            const token = result.hasPassphrase ? createDevToken() : '';
            return res.json({ ok: true, ...result, token });
        } catch (err) {
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    return router;
}

module.exports = { createDevConfigRouter };
