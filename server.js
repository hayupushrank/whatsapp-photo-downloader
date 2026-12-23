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
