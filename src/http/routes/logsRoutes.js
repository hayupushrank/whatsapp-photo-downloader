const express = require('express');

const { isRunningInDocker } = require('../../utils/appPaths');
const { openLocalFile } = require('../../utils/osDialogs');

function createLogsRouter(controller) {
    const router = express.Router();

    // Clear in-memory UI activity logs while keeping data/txt.log intact
    router.delete('/api/logs', async (_req, res) => {
        try {
            const result = await controller.clearActivityLogs();
            return res.json(result);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    // Open persistent data/txt.log in the OS text editor
    router.post('/api/logs/open', async (_req, res) => {
        try {
            const logPath = controller.storage.getLogFilePath();
            if (isRunningInDocker()) {
                return res.json({
                    ok: true,
                    inDocker: true,
                    path: logPath,
                    message: `Running in Docker — view this mapped log file on your host machine: ${logPath}`,
                });
            }
            await openLocalFile(logPath);
            return res.json({ ok: true, path: logPath, message: `Opened ${logPath}` });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    });

    return router;
}

module.exports = { createLogsRouter };
