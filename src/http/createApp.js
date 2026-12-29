const fs = require('fs');
const path = require('path');
const express = require('express');

const { isRunningInDocker, resolveAppInstallDir } = require('../utils/appPaths');
const { NotFoundError } = require('../utils/errors');
const { createAuthHandler } = require('./authMiddleware');
const {
    createRequestContextMiddleware,
    createCentralErrorHandler,
} = require('./errorMiddleware');
const { createWatcherRouter } = require('./routes/watcherRoutes');
const { createBatchesRouter } = require('./routes/batchesRoutes');
const { createValidationRouter } = require('./routes/validationRoutes');
const { createSheetsRouter } = require('./routes/sheetsRoutes');
const { createLogsRouter } = require('./routes/logsRoutes');
const { createFsRouter } = require('./routes/fsRoutes');
const { createDashboardRouter } = require('./routes/dashboardRoutes');
const { createSopRouter } = require('./routes/sopRoutes');
const { createInspectorRouter } = require('./routes/inspectorRoutes');
const { createKdmpRouter } = require('./routes/kdmpRoutes');
const { createUpdateRouter } = require('./routes/updateRoutes');
const { createDevConfigRouter } = require('./routes/devConfigRoutes');

function createApp(controller, options = {}) {
    const app = express();
    // Allow up to 15 MB base64 JSON payloads specifically for the in-memory local photo tester and bulk KDMP CSV import
    app.use('/api/inspector/test-local', express.json({ limit: '15mb' }));
    app.use('/api/kdmp/import-csv', express.json({ limit: '10mb' }));
    app.use(express.json({ limit: '1mb' }));

    const getLogger = () => controller && controller.storage && controller.storage.logger;
    app.use(createRequestContextMiddleware(getLogger));

    const clientDistDir = path.join(resolveAppInstallDir(), 'client', 'dist');

    // Unauthenticated Docker/load-balancer health probe
    app.get('/api/health', (_req, res) => {
        res.json({
            ok: true,
            state: controller.state,
            inDocker: isRunningInDocker(),
            uptimeSec: Math.round(process.uptime()),
            startedAt: controller.startedAt || null,
            apiCapabilities: ['inspector', 'factoryReset', 'sop', 'kdmp', 'updater', 'devConfig'],
        });
    });

    // Optional APP_PASSWORD authentication (disabled when APP_PASSWORD is unset)
    const auth = createAuthHandler(options.auth || {});
    app.use(auth.router);
    app.use(auth.requireAuthMiddleware);

    // Serve built React + MUI + TanStack Table dashboard
    // - index.html is never cached so reloads always load the newest Vite chunk manifest
    // - Hashed /assets/* bundles are cached immutably
    app.use(
        express.static(clientDistDir, {
            setHeaders: (res, filePath) => {
                if (filePath.endsWith(`${path.sep}index.html`) || filePath.endsWith('/index.html')) {
                    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
                } else if (filePath.includes(`${path.sep}assets${path.sep}`) || filePath.includes('/assets/')) {
                    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
                }
            },
        })
    );

    // Mount modular REST + SSE routers
    app.use(createWatcherRouter(controller));
    app.use(createBatchesRouter(controller));
    app.use(createValidationRouter(controller));
    app.use(createSheetsRouter(controller));
    app.use(createLogsRouter(controller));
    app.use(createFsRouter());
    app.use(createDashboardRouter(controller));
    app.use(createSopRouter(controller));
    app.use(createInspectorRouter(controller));
    app.use(createKdmpRouter(controller));
    app.use(createUpdateRouter(controller));
    app.use(createDevConfigRouter(controller));

    // SPA fallback for non-API routes (never return index.html for missing static assets!)
    app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) return next();
        if (
            req.path.startsWith('/assets/') ||
            /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|json)$/i.test(req.path)
        ) {
            return res.status(404).type('text/plain').send('Asset not found');
        }
        const indexPath = path.join(clientDistDir, 'index.html');
        if (fs.existsSync(indexPath)) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            return res.sendFile(indexPath);
        }
        return res
            .status(503)
            .type('text/plain')
            .send('Frontend bundle not built yet. Run "npm run build" first.');
    });

    // Structured JSON 404 for unknown /api/* routes
    app.use('/api', (req, _res, next) => {
        next(new NotFoundError(`API endpoint not found: ${req.method} ${req.originalUrl}`));
    });

    // Central structured error handler for all /api/* routes
    app.use(createCentralErrorHandler(getLogger));

    return app;
}

module.exports = { createApp };
