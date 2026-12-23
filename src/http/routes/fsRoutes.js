const fsp = require('fs/promises');
const path = require('path');
const express = require('express');

const { isRunningInDocker } = require('../../utils/appPaths');
const { resolveContainedPath } = require('../../utils/pathSafety');
const { browseNativeFolder, listLocalDirectories } = require('../../utils/osDialogs');

function createFsRouter() {
    const router = express.Router();

    // Native OS folder picker dialog (with automatic fallback for Docker / in-app MUI Folder Browser)
    router.post('/api/browse-folder', async (req, res) => {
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
    });

    // In-app MUI Folder Browser fallback: list drives or subdirectories
    router.get('/api/fs/list', async (req, res) => {
        try {
            const requested = req.query && req.query.path ? String(req.query.path) : '';
            const listing = await listLocalDirectories(requested);
            return res.json({ ok: true, ...listing });
        } catch (err) {
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    // In-app MUI Folder Browser fallback: create a new subfolder
    router.post('/api/fs/mkdir', async (req, res) => {
        try {
            const parentPath = req.body && req.body.parentPath ? String(req.body.parentPath).trim() : '';
            const folderName = req.body && req.body.name ? String(req.body.name).trim() : '';
            if (!parentPath) {
                return res.status(400).json({ ok: false, error: 'Select a parent folder first.' });
            }
            if (!folderName || /[<>:"/\\|?*]|\.\./.test(folderName)) {
                return res.status(400).json({ ok: false, error: 'Invalid folder name.' });
            }
            const resolvedParent = path.resolve(parentPath);
            const target = resolveContainedPath(resolvedParent, folderName);
            if (!target || target === resolvedParent) {
                return res.status(400).json({ ok: false, error: 'Invalid folder path.' });
            }
            await fsp.mkdir(target, { recursive: true });
            return res.json({ ok: true, path: target });
        } catch (err) {
            return res.status(400).json({ ok: false, error: err.message });
        }
    });

    return router;
}

module.exports = { createFsRouter };
