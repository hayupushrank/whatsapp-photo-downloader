const fs = require('fs');
const path = require('path');
const { getDefaultPaths } = require('./src/utils/appPaths');
const { openLocalUrl } = require('./src/utils/osDialogs');
const { WatcherController, HOST, PORT } = require('./src/controller/WatcherController');
const { createApp } = require('./src/http/createApp');

function getPidFilePath() {
    return path.join(getDefaultPaths().dataDir, 'app.pid');
}

function writePidFile() {
    try {
        const pidFile = getPidFilePath();
        fs.mkdirSync(path.dirname(pidFile), { recursive: true });
        fs.writeFileSync(pidFile, `${process.pid}\n`, 'utf8');
    } catch {
        // Non-fatal
    }
}

function removePidFile() {
    try {
        const pidFile = getPidFilePath();
        if (fs.existsSync(pidFile)) {
            const raw = fs.readFileSync(pidFile, 'utf8').trim();
            if (!raw || Number(raw) === process.pid) {
                fs.unlinkSync(pidFile);
            }
        }
    } catch {
        // Non-fatal
    }
}

async function startServer() {
    const controller = new WatcherController();
    await controller.init();

    const app = createApp(controller);
    const server = app.listen(PORT, HOST, () => {
        writePidFile();
        const openHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
        const appUrl = `http://${openHost}:${PORT}`;
        const scope = HOST === '127.0.0.1' || HOST === 'localhost' ? 'strictly locally' : 'on network interface';
        console.log(`\nWA Drive Batcher running ${scope} at ${appUrl}`);
        if (process.env.APP_PASSWORD) {
            console.log('Password authentication enabled via APP_PASSWORD.');
        }
        console.log('Press Ctrl+C to stop gracefully.\n');

        const handleBrowserClosed = () => {
            console.log('\nPlaywright browser window closed — shutting down WA Drive Batcher...');
            void gracefulShutdown('BROWSER_CLOSED');
        };
        controller.setAppBrowserConfig({ appUrl, onBrowserClosed: handleBrowserClosed });

        const openInPlaywright = ['1', 'true', 'yes'].includes(
            String(process.env.WA_OPEN_APP_IN_PLAYWRIGHT || '').trim().toLowerCase()
        );
        if (openInPlaywright) {
            controller.emitLog('info', `Opening WA Drive Batcher in Playwright Tab 1 (${appUrl})...`, null, {
                module: 'whatsapp',
            });
            controller
                .openAppBrowserTab(appUrl, { onBrowserClosed: handleBrowserClosed })
                .then((res) => {
                    if (!res || !res.opened) {
                        controller.emitLog(
                            'warn',
                            `Playwright Tab 1 did not open automatically — opening ${appUrl} in your default browser instead.`,
                            null,
                            { module: 'whatsapp' }
                        );
                        return openLocalUrl(appUrl).catch(() => {});
                    }
                    return undefined;
                })
                .catch((err) => {
                    controller.emitLog(
                        'warn',
                        `Could not auto-open App in Playwright (${err.message}) — opening ${appUrl} in your default browser instead.`,
                        null,
                        { module: 'whatsapp' }
                    );
                    void openLocalUrl(appUrl).catch(() => {});
                });
        }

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

    server.on('error', (err) => {
        if (err && err.code === 'EADDRINUSE') {
            console.error(
                `\nPort ${PORT} on ${HOST} is already in use (another WA Drive Batcher instance may already be running at http://${HOST}:${PORT}).\n` +
                    `Stop the existing server or start on another port (e.g. PORT=${PORT + 1} npm start).\n`
            );
            controller.storage.close();
            process.exit(1);
        }
        if (err && err.code === 'EACCES') {
            console.error(
                `\nPermission denied binding to ${HOST}:${PORT}. Choose a higher port (e.g. PORT=3001 npm start).\n`
            );
            controller.storage.close();
            process.exit(1);
        }
        console.error('\nServer error:', err);
        controller.storage.close();
        process.exit(1);
    });

    let shuttingDown = false;
    async function gracefulShutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`\nReceived ${signal}. Closing connections and saving state...`);

        // Hard safety cap so Ctrl+C / dev restarts never hang waiting on idle sockets or browser
        const forceExitTimer = setTimeout(() => process.exit(0), 1500);
        forceExitTimer.unref();

        // Immediately terminate open SSE keep-alive streams and idle HTTP sockets
        if (typeof controller.closeAllSseClients === 'function') {
            controller.closeAllSseClients();
        }
        if (typeof server.closeIdleConnections === 'function') {
            server.closeIdleConnections();
        }
        if (typeof server.closeAllConnections === 'function') {
            server.closeAllConnections();
        }

        try {
            controller.cancelValidation();
            if (controller._validationPromise) {
                await Promise.race([
                    controller._validationPromise.catch(() => {}),
                    new Promise((r) => setTimeout(r, 400)),
                ]);
            }
            if (controller.ocrEngine && typeof controller.ocrEngine.terminate === 'function') {
                await Promise.race([
                    controller.ocrEngine.terminate().catch(() => {}),
                    new Promise((r) => setTimeout(r, 400)),
                ]);
            }
            await controller.stop({ closeBrowser: true, force: signal === 'DEV_RESTART' || signal === 'HTTP_SHUTDOWN' || signal === 'BROWSER_CLOSED' });
            await controller.closeBrowserCompletely();
            controller.storage.close();
        } catch (err) {
            console.error('Error during shutdown:', err);
        } finally {
            removePidFile();
        }

        server.close(() => {
            clearTimeout(forceExitTimer);
            process.exit(0);
        });
    }

    controller._onShutdownRequest = () => {
        void gracefulShutdown('HTTP_SHUTDOWN');
    };

    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('message', (msg) => {
        if (msg && msg.type === 'shutdown') {
            void gracefulShutdown('DEV_RESTART');
        }
    });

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
