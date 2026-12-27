const fs = require('fs');
const path = require('path');
const express = require('express');

const { isRunningInDocker } = require('../../utils/appPaths');
const { openLocalFile } = require('../../utils/osDialogs');
const { isSafePathSegment, resolveContainedPath } = require('../../utils/pathSafety');
const { asyncHandler } = require('../errorMiddleware');
const { ValidationError } = require('../../utils/errors');

function createLogsRouter(controller) {
    const router = express.Router();

    // Clear in-memory UI activity logs while keeping rotating disk logs intact
    router.delete(
        '/api/logs',
        asyncHandler(async (_req, res) => {
            const result = await controller.clearActivityLogs();
            return res.json(result);
        })
    );

    // List active and rotated log files with sizes
    router.get(
        '/api/logs/files',
        asyncHandler(async (_req, res) => {
            await controller.storage.flush();
            const files = controller.storage.logger
                ? await controller.storage.logger.listLogFiles()
                : [];
            return res.json({ ok: true, files });
        })
    );

    // Download active txt.log, today's structured .jsonl, or a specific rotated file
    router.get(
        '/api/logs/download',
        asyncHandler(async (req, res) => {
            await controller.storage.flush();
            const format = String(req.query?.format || 'txt').toLowerCase();
            const specificFile = req.query?.file ? String(req.query.file).trim() : '';
            const logger = controller.storage.logger;

            let targetPath = controller.storage.getLogFilePath();
            let downloadName = path.basename(targetPath);

            if (specificFile) {
                if (!isSafePathSegment(specificFile) || !/\.(log|jsonl)$/i.test(specificFile)) {
                    throw new ValidationError('Invalid log filename.');
                }
                if (specificFile === path.basename(targetPath)) {
                    // Use active txt.log
                } else if (logger) {
                    const candidate = resolveContainedPath(logger.logsDir, specificFile);
                    if (!candidate) {
                        throw new ValidationError('Invalid log path.');
                    }
                    targetPath = candidate;
                    downloadName = specificFile;
                }
            } else if (format === 'jsonl' && logger) {
                targetPath = logger.getTodayJsonlPath();
                downloadName = path.basename(targetPath);
            }

            res.setHeader(
                'Content-Type',
                downloadName.endsWith('.jsonl')
                    ? 'application/x-ndjson; charset=utf-8'
                    : 'text/plain; charset=utf-8'
            );
            res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);

            if (!fs.existsSync(targetPath)) {
                return res.send('');
            }
            return res.sendFile(targetPath);
        })
    );

    // Open persistent data/txt.log in the OS text editor
    router.post(
        '/api/logs/open',
        asyncHandler(async (_req, res) => {
            const logPath = controller.storage.getLogFilePath();
            if (isRunningInDocker()) {
                return res.json({
                    ok: true,
                    inDocker: true,
                    path: logPath,
                    message: `Running in Docker — use "Download Logs" or view this mapped file on your host: ${logPath}`,
                });
            }
            await openLocalFile(logPath);
            return res.json({ ok: true, path: logPath, message: `Opened ${logPath}` });
        })
    );

    return router;
}

module.exports = { createLogsRouter };
