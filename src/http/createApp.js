const fs = require('fs');
const path = require('path');
const express = require('express');

const { isRunningInDocker } = require('../utils/appPaths');
const { createAuthHandler } = require('./authMiddleware');
const { createWatcherRouter } = require('./routes/watcherRoutes');
const { createBatchesRouter } = require('./routes/batchesRoutes');
const { createValidationRouter } = require('./routes/validationRoutes');
const { createSheetsRouter } = require('./routes/sheetsRoutes');
const { createLogsRouter } = require('./routes/logsRoutes');
const { createFsRouter } = require('./routes/fsRoutes');

function createApp(controller, options = {}) {
    const app = express();
    app.use(express.json({ limit: '1mb' }));

    const clientDistDir = path.resolve(__dirname, '..', '..', 'client', 'dist');

    // Unauthenticated Docker/load-balancer health probe
    app.get('/api/health', (_req, res) => {
        res.json({
            ok: true,
            state: controller.state,
            inDocker: isRunningInDocker(),
            uptimeSec: Math.round(process.uptime()),
        });
    });

    // Optional APP_PASSWORD authentication (disabled when APP_PASSWORD is unset)
    const auth = createAuthHandler(options.auth || {});
    app.use(auth.router);
    app.use(auth.requireAuthMiddleware);

    // Serve built React + MUI + TanStack Table dashboard
    app.use(express.static(clientDistDir));

    // Mount modular REST + SSE routers
    app.use(createWatcherRouter(controller));
    app.use(createBatchesRouter(controller));
    app.use(createValidationRouter(controller));
    app.use(createSheetsRouter(controller));
    app.use(createLogsRouter(controller));
    app.use(createFsRouter());

    // SPA fallback for non-API routes
    app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) return next();
        const indexPath = path.join(clientDistDir, 'index.html');
        if (fs.existsSync(indexPath)) {
            return res.sendFile(indexPath);
        }
        return res
            .status(503)
            .type('text/plain')
            .send('Frontend bundle not built yet. Run "npm run build" first.');
    });

    return app;
}

module.exports = { createApp };
