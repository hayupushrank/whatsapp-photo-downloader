const crypto = require('crypto');
const { AppError, cleanErrorMessage } = require('../utils/errors');

/**
 * Wrap an async Express route handler so thrown errors forward cleanly to centralErrorHandler.
 */
function asyncHandler(fn) {
    return function wrappedRoute(req, res, next) {
        Promise.resolve(fn(req, res, next)).catch(next);
    };
}

/**
 * Attach a short correlation ID (`req.requestId` + `X-Request-Id` header) to every request
 * and log failed (>=400) or slow (>2000ms) API requests without spamming high-frequency polls.
 */
function createRequestContextMiddleware(getLogger) {
    return function requestContextMiddleware(req, res, next) {
        const requestId = crypto.randomBytes(4).toString('hex');
        req.requestId = requestId;
        res.setHeader('X-Request-Id', requestId);

        if (!req.path.startsWith('/api/')) {
            return next();
        }

        const startedAt = Date.now();
        res.on('finish', () => {
            const durationMs = Date.now() - startedAt;
            const logger = typeof getLogger === 'function' ? getLogger() : getLogger;
            if (!logger) return;

            if (res.statusCode >= 500) {
                logger.log(
                    'error',
                    `${req.method} ${req.path} -> ${res.statusCode} (${durationMs}ms)`,
                    { method: req.method, path: req.path, statusCode: res.statusCode, durationMs },
                    { module: 'http', requestId }
                );
            } else if (res.statusCode >= 400 && req.path !== '/api/auth/status') {
                logger.log(
                    'warn',
                    `${req.method} ${req.path} -> ${res.statusCode} (${durationMs}ms)`,
                    { method: req.method, path: req.path, statusCode: res.statusCode, durationMs },
                    { module: 'http', requestId }
                );
            } else if (durationMs >= 2000 && req.path !== '/api/events') {
                logger.log(
                    'warn',
                    `Slow API request: ${req.method} ${req.path} took ${durationMs}ms`,
                    { method: req.method, path: req.path, statusCode: res.statusCode, durationMs },
                    { module: 'http', requestId }
                );
            } else {
                logger.log(
                    'debug',
                    `${req.method} ${req.path} -> ${res.statusCode} (${durationMs}ms)`,
                    { method: req.method, path: req.path, statusCode: res.statusCode, durationMs },
                    { module: 'http', requestId, silentConsole: true }
                );
            }
        });

        return next();
    };
}

/**
 * Central Express error handler returning consistent JSON error envelopes
 * (`{ ok: false, error, code, requestId }`) without leaking raw stack traces.
 */
function createCentralErrorHandler(getLogger) {
    // eslint-disable-next-line no-unused-vars
    return function centralErrorHandler(err, req, res, _next) {
        const isAppErr = err instanceof AppError;
        const statusCode = isAppErr
            ? err.statusCode
            : Number(err && err.statusCode) || Number(err && err.status) || 500;
        const code = isAppErr
            ? err.code
            : statusCode === 400
              ? 'BAD_REQUEST'
              : statusCode === 401
                ? 'AUTH_ERROR'
                : statusCode === 404
                  ? 'NOT_FOUND'
                  : 'INTERNAL_ERROR';
        const safeMessage = cleanErrorMessage(err);
        const requestId = req.requestId || 'unknown';

        const logger = typeof getLogger === 'function' ? getLogger() : getLogger;
        if (logger) {
            const level = statusCode >= 500 ? 'error' : 'warn';
            logger.log(
                level,
                `${req.method} ${req.path} failed: ${safeMessage}`,
                {
                    code,
                    statusCode,
                    details: isAppErr ? err.details : undefined,
                    stack: statusCode >= 500 && err && err.stack ? err.stack : undefined,
                },
                { module: 'http', code, requestId }
            );
        }

        if (res.headersSent) return;
        res.status(statusCode).json({
            ok: false,
            error: safeMessage,
            code,
            requestId,
        });
    };
}

module.exports = {
    asyncHandler,
    createRequestContextMiddleware,
    createCentralErrorHandler,
};
