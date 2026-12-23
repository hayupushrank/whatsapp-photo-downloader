const crypto = require('crypto');
const express = require('express');

const SESSION_COOKIE_NAME = 'wa_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 14; // 14 days

function parseCookies(headerValue) {
    const out = {};
    const raw = String(headerValue || '');
    if (!raw) return out;
    for (const part of raw.split(';')) {
        const idx = part.indexOf('=');
        if (idx <= 0) continue;
        const key = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (key) {
            try {
                out[key] = decodeURIComponent(val);
            } catch {
                out[key] = val;
            }
        }
    }
    return out;
}

function timingSafeStringEqual(a, b) {
    const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
    const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
    return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Optional password authentication enabled when APP_PASSWORD is set.
 * - Zero friction (completely bypassed) when APP_PASSWORD is empty/unset.
 * - Supports signed HttpOnly cookie (`wa_session`) and `Authorization: Bearer <password>`.
 * - Leaves `/api/health` and `/api/auth/*` accessible for Docker healthchecks & login UI.
 */
function createAuthHandler(options = {}) {
    const getPassword = () =>
        options.password !== undefined
            ? String(options.password || '').trim()
            : String(process.env.APP_PASSWORD || '').trim();

    const signingSecret = options.secret || crypto.randomBytes(32).toString('hex');

    const computeSessionToken = (password) =>
        crypto.createHmac('sha256', signingSecret).update(`wa-foto:${password}`).digest('hex');

    const isRequestAuthenticated = (req) => {
        const expected = getPassword();
        if (!expected) return true;

        // 1. Authorization: Bearer <password>
        const authHeader = String(req.headers.authorization || '').trim();
        if (/^Bearer\s+/i.test(authHeader)) {
            const supplied = authHeader.replace(/^Bearer\s+/i, '').trim();
            if (supplied && timingSafeStringEqual(supplied, expected)) {
                return true;
            }
        }

        // 2. Signed HttpOnly session cookie
        const cookies = parseCookies(req.headers.cookie);
        const token = cookies[SESSION_COOKIE_NAME];
        if (token && timingSafeStringEqual(token, computeSessionToken(expected))) {
            return true;
        }

        return false;
    };

    const router = express.Router();

    router.get('/api/auth/status', (req, res) => {
        const authRequired = Boolean(getPassword());
        const authenticated = authRequired ? isRequestAuthenticated(req) : true;
        return res.json({ ok: true, authRequired, authenticated });
    });

    router.post('/api/auth/login', (req, res) => {
        const expected = getPassword();
        if (!expected) {
            return res.json({ ok: true, authRequired: false, authenticated: true });
        }
        const supplied = String(req.body?.password || '').trim();
        if (!supplied || !timingSafeStringEqual(supplied, expected)) {
            return res.status(401).json({ ok: false, error: 'Invalid password.' });
        }
        const token = computeSessionToken(expected);
        res.setHeader(
            'Set-Cookie',
            `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_SEC}`
        );
        return res.json({ ok: true, authRequired: true, authenticated: true });
    });

    router.post('/api/auth/logout', (_req, res) => {
        res.setHeader(
            'Set-Cookie',
            `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
        );
        return res.json({ ok: true });
    });

    const requireAuthMiddleware = (req, res, next) => {
        if (!req.path.startsWith('/api/')) return next();
        if (req.path === '/api/health' || req.path.startsWith('/api/auth/')) return next();
        if (!getPassword()) return next();
        if (isRequestAuthenticated(req)) return next();
        return res.status(401).json({ ok: false, error: 'Authentication required.' });
    };

    return {
        router,
        requireAuthMiddleware,
        isAuthEnabled: () => Boolean(getPassword()),
    };
}

module.exports = {
    SESSION_COOKIE_NAME,
    parseCookies,
    createAuthHandler,
};
