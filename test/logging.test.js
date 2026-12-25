const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

const express = require('express');

const { AppLogger, stripAnsi, redactSecrets } = require('../src/utils/logger');
const {
    ValidationError,
    NotFoundError,
    BrowserError,
    cleanErrorMessage,
    classifyRetryError,
} = require('../src/utils/errors');
const {
    asyncHandler,
    createRequestContextMiddleware,
    createCentralErrorHandler,
} = require('../src/http/errorMiddleware');
const { StateStorage } = require('../src/storage/StateStorage');
const { WatcherController, createApp } = require('../server');
const {
    makeTempDir,
    startTestServer,
    httpGetJson,
    httpGetText,
    httpDeleteJson,
} = require('./helpers');

test('logger: redacts secrets, strips ANSI, filters levels, rotates oversized files, and prunes old logs', async () => {
    const tmpDir = await makeTempDir('wa-logger-test-');
    const txtPath = path.join(tmpDir, 'txt.log');
    const logsDir = path.join(tmpDir, 'logs');

    // Secret redaction & ANSI stripping
    assert.equal(stripAnsi('\x1B[2m  - waiting for locator\x1B[22m'), '  - waiting for locator');
    const redactedStr = redactSecrets(
        'Authorization: Bearer secretTok123 https://maps.googleapis.com/api?key=AIzaFakeKey123&lat=1 Cookie: wa_session=abc999'
    );
    assert.ok(!redactedStr.includes('secretTok123'));
    assert.ok(!redactedStr.includes('AIzaFakeKey123'));
    assert.ok(!redactedStr.includes('abc999'));
    assert.ok(redactedStr.includes('[REDACTED]'));

    const redactedObj = redactSecrets({
        geminiApiKey: 'AIzaSecretGemini',
        nested: { password: 'my-password', safe: 'ok' },
    });
    assert.equal(redactedObj.geminiApiKey, '[REDACTED]');
    assert.equal(redactedObj.nested.password, '[REDACTED]');
    assert.equal(redactedObj.nested.safe, 'ok');

    // Level filtering + buffered dual writes + size rotation
    const logger = new AppLogger({
        logFilePath: txtPath,
        logsDir,
        level: 'info',
        maxFileBytes: 1200, // Small threshold to exercise rotation cleanly
        retentionDays: 7,
        echoToConsole: false,
    });

    assert.equal(logger.log('debug', 'Hidden debug message'), null);

    const ocrLog = logger.child('ocr');
    const entry1 = ocrLog.info('OCR processed photo', { geminiApiKey: 'secret-key-999', file: '001.jpg' });
    assert.equal(entry1.module, 'ocr');
    assert.equal(entry1.meta.geminiApiKey, '[REDACTED]');

    // Write enough entries to trigger size rotation
    for (let i = 0; i < 12; i += 1) {
        logger.log('warn', `Rotation test line #${i} ${'x'.repeat(120)}`, null, { module: 'watcher' });
        await logger.flush();
    }

    assert.equal(fs.existsSync(txtPath), true);
    assert.equal(fs.existsSync(logger.getTodayJsonlPath()), true);

    const files = await logger.listLogFiles();
    assert.ok(files.some((f) => f.name === 'txt.log' && f.active));
    assert.ok(files.some((f) => f.format === 'jsonl'));
    assert.ok(files.some((f) => f.name.startsWith('txt-') && f.name.endsWith('.log')));

    // Age retention pruning deletes files older than retentionDays while keeping fresh files
    const staleFile = path.join(logsDir, 'app-2020-01-01.jsonl');
    await fsp.writeFile(staleFile, '{"old":true}\n', 'utf8');
    const oldTime = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
    await fsp.utimes(staleFile, oldTime, oldTime);

    const pruned = await logger.pruneOldLogs();
    assert.equal(pruned, 1);
    assert.equal(fs.existsSync(staleFile), false);

    await logger.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('errors: AppError hierarchy, Playwright ANSI/Call log cleanup, and smart retry classification', () => {
    const valErr = new ValidationError('Bad input');
    assert.equal(valErr.statusCode, 400);
    assert.equal(valErr.code, 'VALIDATION_ERROR');
    assert.equal(valErr.retryable, false);

    const nfErr = new NotFoundError();
    assert.equal(nfErr.statusCode, 404);

    const brErr = new BrowserError('Chromium crashed');
    assert.equal(brErr.statusCode, 503);
    assert.equal(brErr.retryable, true);

    const noisyPlaywrightErr =
        'locator.click: Timeout 6000ms exceeded.\nCall log:\n\x1B[2m  - waiting for locator("img")\x1B[22m\n\x1B[2m  - element is detached\x1B[22m';
    const clean = cleanErrorMessage(noisyPlaywrightErr);
    assert.equal(clean, 'locator.click: Timeout 6000ms exceeded.');
    assert.ok(!clean.includes('\x1B'));

    const domCls = classifyRetryError('Message row ABC123 is not currently mounted', 1, 5);
    assert.equal(domCls.category, 'DOM_UNMOUNTED');
    assert.equal(domCls.retryable, true);
    assert.equal(domCls.status, 'Queued');
    assert.equal(domCls.backoffMs, 15000);

    const exhausted = classifyRetryError('locator.click: Timeout 6000ms exceeded.', 5, 5);
    assert.equal(exhausted.category, 'TIMEOUT');
    assert.equal(exhausted.retryable, false);
    assert.equal(exhausted.status, 'Permanent');

    const perm = classifyRetryError('Message was deleted and no longer available', 1, 5);
    assert.equal(perm.category, 'PERMANENT');
    assert.equal(perm.retryable, false);
    assert.equal(perm.status, 'Permanent');
});

test('HTTP logging & bulk retry API: X-Request-Id, central error handler, /api/logs/download & DELETE /api/retry', async () => {
    const tmpDir = await makeTempDir('wa-http-log-test-');
    const dbPath = path.join(tmpDir, 'wa_foto.db');
    const storage = new StateStorage(dbPath);
    const controller = new WatcherController({ storage });
    await controller.init();

    await storage.updateSettings({ maxRetryAttempts: 2, logLevel: 'info', logRetentionDays: 14 });

    // Enqueue 1 transient item (1 attempt) + 1 permanent item (2 attempts = exhausted)
    await storage.enqueueRetry({
        messageId: 'm-transient',
        sender: 'Driver A',
        error: 'locator.click: Timeout 6000ms exceeded.\nCall log:\n\x1B[2m  - waiting\x1B[22m',
    });
    await storage.enqueueRetry({
        messageId: 'm-perm',
        sender: 'Driver B',
        error: 'Media Viewer modal did not open',
    });
    await storage.enqueueRetry({
        messageId: 'm-perm',
        sender: 'Driver B',
        error: 'Media Viewer modal did not open',
    });

    const queue = storage.getRetryQueue();
    assert.equal(queue.length, 2);
    assert.equal(queue[0].lastError, 'locator.click: Timeout 6000ms exceeded.');
    assert.equal(queue[0].status, 'Queued');
    assert.equal(queue[1].status, 'Permanent');

    controller.emitLog('warn', 'Test warning log for download', { token: 'should-redact' }, { module: 'http' });
    await storage.flush();

    const app = createApp(controller);
    const srv = await startTestServer(app);
    try {
        // 1. Unknown /api/* route passes through central error handler as typed JSON 404 + requestId
        const notFoundRes = await httpGetJson(srv.port, '/api/does-not-exist');
        assert.equal(notFoundRes.status, 404);
        assert.equal(notFoundRes.json.ok, false);
        assert.equal(notFoundRes.json.code, 'NOT_FOUND');
        assert.ok(notFoundRes.json.requestId);

        // 1b. Direct middleware stack test for asyncHandler + ValidationError
        const miniApp = express();
        miniApp.use(createRequestContextMiddleware(() => storage.logger));
        miniApp.get(
            '/api/test-boom',
            asyncHandler(async () => {
                throw new ValidationError('Invalid test parameter');
            })
        );
        miniApp.use(createCentralErrorHandler(() => storage.logger));
        const miniSrv = await startTestServer(miniApp);
        try {
            const boomRes = await httpGetJson(miniSrv.port, '/api/test-boom');
            assert.equal(boomRes.status, 400);
            assert.equal(boomRes.json.ok, false);
            assert.equal(boomRes.json.code, 'VALIDATION_ERROR');
            assert.ok(boomRes.json.requestId);
        } finally {
            await miniSrv.close();
        }

        // 2. GET /api/logs/files & GET /api/logs/download (txt & jsonl) + path traversal rejection
        const badFileRes = await httpGetJson(srv.port, '/api/logs/download?file=../../secret.log');
        assert.equal(badFileRes.status, 400);
        assert.equal(badFileRes.json.ok, false);

        const filesRes = await httpGetJson(srv.port, '/api/logs/files');
        assert.equal(filesRes.status, 200);
        assert.ok(filesRes.json.files.some((f) => f.name === 'txt.log'));

        const txtDl = await httpGetText(srv.port, '/api/logs/download?format=txt');
        assert.equal(txtDl.status, 200);
        assert.ok(txtDl.body.includes('Test warning log for download'));
        assert.ok(!txtDl.body.includes('should-redact'));

        const jsonlDl = await httpGetText(srv.port, '/api/logs/download?format=jsonl');
        assert.equal(jsonlDl.status, 200);
        assert.ok(jsonlDl.body.includes('"module":"http"'));
        assert.ok(!jsonlDl.body.includes('should-redact'));

        // 3. DELETE /api/retry?mode=permanent removes only Permanent item
        const clearPerm = await httpDeleteJson(srv.port, '/api/retry?mode=permanent');
        assert.equal(clearPerm.status, 200);
        assert.equal(clearPerm.json.removedCount, 1);
        assert.equal(clearPerm.json.remaining, 1);

        // 4. DELETE /api/retry?mode=all removes remaining item
        const clearAll = await httpDeleteJson(srv.port, '/api/retry?mode=all');
        assert.equal(clearAll.status, 200);
        assert.equal(clearAll.json.removedCount, 1);
        assert.equal(clearAll.json.remaining, 0);
    } finally {
        await srv.close();
    }

    await storage.flush();
    storage.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
});
