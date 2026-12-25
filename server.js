const { WatcherController, HOST, PORT } = require('./src/controller/WatcherController');
const { createApp } = require('./src/http/createApp');

async function startServer() {
    const controller = new WatcherController();
    await controller.init();

    const app = createApp(controller);
    const server = app.listen(PORT, HOST, () => {
        const scope = HOST === '127.0.0.1' || HOST === 'localhost' ? 'strictly locally' : 'on network interface';
        console.log(`\nWA Drive Batcher running ${scope} at http://${HOST}:${PORT}`);
        if (process.env.APP_PASSWORD) {
            console.log('Password authentication enabled via APP_PASSWORD.');
        }
        console.log('Press Ctrl+C to stop gracefully.\n');

        const settings = controller.storage.getSettings();
        if (settings.autoStartOnBoot && controller.storage.getEnabledGroups().length > 0) {
            setTimeout(() => {
                if (shuttingDown || controller.state !== 'Idle') return;
                controller.emitLog('info', 'Auto-start on launch is enabled — starting watcher automatically...');
                controller.start().catch((err) => {
                    controller.emitLog('error', `Auto-start failed: ${err.message}`);
                });
            }, 1500).unref();
        }
    });

    let shuttingDown = false;
    async function gracefulShutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`\nReceived ${signal}. Finishing active work and saving state...`);
        try {
            controller.cancelValidation();
            if (controller._validationPromise) {
                await controller._validationPromise.catch(() => {});
            }
            if (controller.ocrEngine && typeof controller.ocrEngine.terminate === 'function') {
                await controller.ocrEngine.terminate();
            }
            await controller.stop({ closeBrowser: true });
            controller.storage.close();
        } catch (err) {
            console.error('Error during shutdown:', err);
        }
        server.close(() => {
            process.exit(0);
        });
        // Safety net exit if an SSE connection holds the server open
        setTimeout(() => process.exit(0), 3000).unref();
    }

    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

    process.on('unhandledRejection', (reason) => {
        const msg = reason instanceof Error ? reason.message : String(reason);
        controller.emitLog(
            'error',
            `Unhandled promise rejection: ${msg}`,
            { stack: reason instanceof Error ? reason.stack : undefined },
            { module: 'process', code: 'UNHANDLED_REJECTION' }
        );
        void controller.storage.flush();
    });

    process.on('uncaughtException', (err) => {
        controller.emitLog(
            'error',
            `Fatal uncaught exception: ${err.message}`,
            { stack: err.stack },
            { module: 'process', code: 'UNCAUGHT_EXCEPTION' }
        );
        Promise.resolve(controller.storage.flush())
            .catch(() => {})
            .finally(() => {
                void gracefulShutdown('uncaughtException');
            });
    });

    return { server, app, controller };
}

if (require.main === module) {
    startServer().catch((err) => {
        console.error('Fatal startup error:', err);
        process.exit(1);
    });
}

module.exports = {
    WatcherController,
    createApp,
    startServer,
    HOST,
    PORT,
};
