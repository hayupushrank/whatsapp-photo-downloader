const fsp = require('fs/promises');
const path = require('path');
const express = require('express');

const { isRunningInDocker } = require('../../utils/appPaths');
const { resolveContainedPath } = require('../../utils/pathSafety');
const { browseNativeFolder, listLocalDirectories } = require('../../utils/osDialogs');
const { asyncHandler } = require('../errorMiddleware');
const { AppError, ValidationError } = require('../../utils/errors');

function createFsRouter() {
    const router = express.Router();

    // Native OS folder picker dialog (with automatic fallback for Docker / in-app MUI Folder Browser)
    router.post(
        '/api/browse-folder',
        asyncHandler(async (req, res) => {
            if (isRunningInDocker()) {
                return res.json({
                    ok: false,
                    fallbackRecommended: true,
                    inDocker: true,
                    error: 'Native OS folder picker is unavailable in Docker — using in-app folder browser.',
                });
            }
            try {
                const initialPath = req.body && req.body.initialPath ? String(req.body.initialPath) : '';
                const selected = await browseNativeFolder(initialPath);
                if (!selected) {
                    return res.json({ ok: true, cancelled: true, path: null });
                }
                return res.json({ ok: true, cancelled: false, path: selected });
            } catch (err) {
                return res.json({
                    ok: false,
                    fallbackRecommended: true,
                    error: err.message,
                });
            }
        })
    );

    // In-app MUI Folder Browser fallback: list drives or subdirectories
    router.get(
        '/api/fs/list',
        asyncHandler(async (req, res) => {
            const requested = req.query && req.query.path ? String(req.query.path) : '';
            try {
                const listing = await listLocalDirectories(requested);
                return res.json({ ok: true, ...listing });
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // In-app MUI Folder Browser fallback: create a new subfolder
    router.post(
        '/api/fs/mkdir',
        asyncHandler(async (req, res) => {
            const parentPath = req.body && req.body.parentPath ? String(req.body.parentPath).trim() : '';
            const folderName = req.body && req.body.name ? String(req.body.name).trim() : '';
            if (!parentPath) {
                throw new ValidationError('Select a parent folder first.');
            }
            if (!folderName || /[<>:"/\\|?*]|\.\./.test(folderName)) {
                throw new ValidationError('Invalid folder name.');
            }
            const resolvedParent = path.resolve(parentPath);
            const target = resolveContainedPath(resolvedParent, folderName);
            if (!target || target === resolvedParent) {
                throw new ValidationError('Invalid folder path.');
            }
            try {
                await fsp.mkdir(target, { recursive: true });
                return res.json({ ok: true, path: target });
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    return router;
}

module.exports = { createFsRouter };
