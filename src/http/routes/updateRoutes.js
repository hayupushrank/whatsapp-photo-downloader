const express = require('express');
const { AppUpdater, isInstalledMode, readCurrentVersion } = require('../../services/appUpdater');
const { isRunningInDocker, resolveAppInstallDir } = require('../../utils/appPaths');
const { asyncHandler } = require('../errorMiddleware');
const { AppError, AuthError, ValidationError } = require('../../utils/errors');

function createUpdateRouter(controller, updaterOverride = null) {
    const router = express.Router();
    const installDir = resolveAppInstallDir();
    const updater = updaterOverride || new AppUpdater({ appRootDir: installDir });

    router.get('/api/system/version', (_req, res) => {
        res.json({
            ok: true,
            version: readCurrentVersion(installDir),
            platform: process.platform,
            inDocker: isRunningInDocker(),
            isInstalled: isInstalledMode(installDir),
        });
    });

    router.get(
        '/api/system/update-check',
        asyncHandler(async (req, res) => {
            const force = req.query.force === '1' || req.query.force === 'true';
            const includePrerelease = req.query.prerelease !== '0' && req.query.prerelease !== 'false';
            try {
                const info = await updater.checkForUpdates({ force, includePrerelease });
                return res.json(info);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    router.post(
        '/api/system/update-install',
        asyncHandler(async (req, res) => {
            const remote = String(req.socket?.remoteAddress || '').trim();
            const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
            if (!isLoopback) {
                throw new AuthError('Update install endpoint is restricted to localhost.', { statusCode: 403 });
            }
            const info = await updater.checkForUpdates({ force: false, includePrerelease: true });
            if (!info.updateAvailable || !info.assetUrl) {
                throw new ValidationError('No newer installer release is available to install.');
            }
            try {
                const result = await updater.downloadAndLaunchUpdate({
                    assetUrl: info.assetUrl,
                    assetName: info.assetName,
                    assetDigest: info.assetDigest,
                    onShutdown: () => controller.requestAppShutdown(),
                });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    return router;
}

module.exports = { createUpdateRouter };
