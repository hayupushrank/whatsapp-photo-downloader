const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const LEVEL_WEIGHT = {
    debug: 10,
    info: 20,
    success: 25,
    warn: 30,
    error: 40,
};

const VALID_LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error']);

// Matches ANSI terminal color/cursor escape sequences (e.g. Playwright call logs)
const ANSI_REGEX = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const SENSITIVE_KEY_REGEX = /(password|secret|token|apikey|api_key|authorization|cookie|credential)/i;

function stripAnsi(str) {
    return String(str ?? '').replace(ANSI_REGEX, '');
}

/**
 * Redact secrets (passwords, API keys, Bearer tokens, cookies, query keys) from strings and objects.
 */
function redactSecrets(input, depth = 0) {
    if (depth > 6) return '[MaxDepth]';
    if (input === null || input === undefined) return input;

    if (typeof input === 'string') {
        let out = stripAnsi(input);
        out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]');
        out = out.replace(/(wa_session=)[^;\s]+/gi, '$1[REDACTED]');
        out = out.replace(/([?&](?:key|api_?key|token|password|secret)=)[^&\s]+/gi, '$1[REDACTED]');
        out = out.replace(/((?:geminiApiKey|googleMapsApiKey|APP_PASSWORD|password|api_?key)\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[REDACTED]');
        const envPw = String(process.env.APP_PASSWORD || '').trim();
        if (envPw && envPw.length >= 4 && out.includes(envPw)) {
            out = out.split(envPw).join('[REDACTED]');
        }
        return out;
    }

    if (Array.isArray(input)) {
        return input.slice(0, 50).map((item) => redactSecrets(item, depth + 1));
    }

    if (input instanceof Error) {
        return {
            name: input.name,
            code: input.code || undefined,
            message: redactSecrets(input.message, depth + 1),
            stack: input.stack ? redactSecrets(input.stack, depth + 1) : undefined,
        };
    }

    if (typeof input === 'object') {
        const clean = {};
        for (const [k, v] of Object.entries(input)) {
            if (SENSITIVE_KEY_REGEX.test(k)) {
                clean[k] = v ? '[REDACTED]' : '';
            } else {
                clean[k] = redactSecrets(v, depth + 1);
            }
        }
        return clean;
    }

    return input;
}

function normalizeLogLevel(raw, fallback = 'info') {
    const lvl = String(raw || '').trim().toLowerCase();
    return VALID_LOG_LEVELS.has(lvl) ? lvl : fallback;
}

/**
 * Zero-dependency structured rotating logger:
 * - Buffered async disk writes (flushes every 250ms or immediately on error/flush())
 * - Dual output: human-readable `txt.log` + structured `logs/app-YYYY-MM-DD.jsonl`
 * - Automatic size rotation (default 5 MB) + age retention pruning (default 14 days)
 * - Automatic secret redaction + ANSI escape stripping
 */
class AppLogger {
    constructor({
        logFilePath,
        logsDir = null,
        level = process.env.LOG_LEVEL || 'info',
        maxFileBytes = 5 * 1024 * 1024,
        retentionDays = 14,
        flushIntervalMs = 250,
        echoToConsole = true,
    } = {}) {
        this.logFilePath = path.resolve(logFilePath || path.join(process.cwd(), 'data', 'txt.log'));
        this.logsDir = path.resolve(logsDir || path.join(path.dirname(this.logFilePath), 'logs'));
        this.level = normalizeLogLevel(level, 'info');
        this.maxFileBytes = Math.max(1024, Number(maxFileBytes) || 5 * 1024 * 1024);
        this.retentionDays = Math.max(1, Number(retentionDays) || 14);
        this.flushIntervalMs = Math.max(20, Number(flushIntervalMs) || 250);
        this.echoToConsole = Boolean(echoToConsole);

        this._txtQueue = [];
        this._jsonlQueue = [];
        this._flushTimer = null;
        this._writeChain = Promise.resolve();
        this._closed = false;
        this._lastPruneAt = 0;
    }

    configure({ level, retentionDays, maxFileBytes } = {}) {
        if (level !== undefined) this.level = normalizeLogLevel(level, this.level);
        if (retentionDays !== undefined && Number.isFinite(Number(retentionDays))) {
            this.retentionDays = Math.max(1, Math.min(90, Number(retentionDays)));
        }
        if (maxFileBytes !== undefined && Number.isFinite(Number(maxFileBytes))) {
            this.maxFileBytes = Math.max(1024, Number(maxFileBytes));
        }
    }

    shouldLog(level) {
        const incoming = LEVEL_WEIGHT[String(level || 'info').toLowerCase()] ?? LEVEL_WEIGHT.info;
        const threshold = LEVEL_WEIGHT[this.level] ?? LEVEL_WEIGHT.info;
        return incoming >= threshold;
    }

    getTodayJsonlPath(now = new Date()) {
        const day = now.toISOString().slice(0, 10);
        return path.join(this.logsDir, `app-${day}.jsonl`);
    }

    /**
     * Record a log entry and schedule buffered disk persistence.
     * Always returns the normalized entry object (even if below disk threshold? No: respects shouldLog).
     */
    log(level, message, meta = null, options = {}) {
        const normalizedLevel = LEVEL_WEIGHT[String(level || '').toLowerCase()]
            ? String(level).toLowerCase()
            : 'info';

        if (!this.shouldLog(normalizedLevel)) {
            return null;
        }

        const mod = String(options.module || (meta && typeof meta === 'object' && meta.module) || 'app')
            .trim()
            .toLowerCase();
        const code = options.code || (meta && typeof meta === 'object' && meta.code) || undefined;
        const requestId =
            options.requestId || (meta && typeof meta === 'object' && meta.requestId) || undefined;

        const cleanMsg = redactSecrets(String(message ?? ''));
        const cleanMeta = meta !== null && meta !== undefined ? redactSecrets(meta) : null;

        const entry = {
            id: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            level: normalizedLevel,
            module: mod,
            message: cleanMsg,
            ...(code ? { code: String(code) } : {}),
            ...(requestId ? { requestId: String(requestId) } : {}),
            ...(cleanMeta !== null ? { meta: cleanMeta } : {}),
        };

        if (this.echoToConsole && !options.silentConsole) {
            const tag = `[${normalizedLevel.toUpperCase()}] [${mod}]`;
            const line = `${entry.timestamp} ${tag} ${entry.message}`;
            if (normalizedLevel === 'error') console.error(line);
            else if (normalizedLevel === 'warn') console.warn(line);
            else console.log(line);
        }

        if (!this._closed) {
            const codePart = entry.code ? ` (${entry.code})` : '';
            const reqPart = entry.requestId ? ` [req:${entry.requestId}]` : '';
            const txtLine = `[${entry.timestamp}] [${normalizedLevel.toUpperCase()}] [${mod}]${reqPart} ${entry.message}${codePart}\n`;
            this._txtQueue.push(txtLine);
            this._jsonlQueue.push(`${JSON.stringify(entry)}\n`);

            if (normalizedLevel === 'error' || this._txtQueue.length >= 25) {
                void this.flush();
            } else {
                this._scheduleFlush();
            }
        }

        return entry;
    }

    child(moduleName) {
        const mod = String(moduleName || 'app').trim().toLowerCase();
        return {
            debug: (msg, meta = null, opts = {}) => this.log('debug', msg, meta, { ...opts, module: mod }),
            info: (msg, meta = null, opts = {}) => this.log('info', msg, meta, { ...opts, module: mod }),
            success: (msg, meta = null, opts = {}) => this.log('success', msg, meta, { ...opts, module: mod }),
            warn: (msg, meta = null, opts = {}) => this.log('warn', msg, meta, { ...opts, module: mod }),
            error: (msg, meta = null, opts = {}) => this.log('error', msg, meta, { ...opts, module: mod }),
        };
    }

    _scheduleFlush() {
        if (this._flushTimer || this._closed) return;
        this._flushTimer = setTimeout(() => {
            this._flushTimer = null;
            void this.flush();
        }, this.flushIntervalMs);
        if (typeof this._flushTimer.unref === 'function') {
            this._flushTimer.unref();
        }
    }

    async _rotateIfOversized(filePath, rotatedPrefix, ext) {
        try {
            const st = await fsp.stat(filePath);
            if (st.size < this.maxFileBytes) return false;
            await fsp.mkdir(this.logsDir, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            const rotatedName = `${rotatedPrefix}-${stamp}${ext}`;
            await fsp.rename(filePath, path.join(this.logsDir, rotatedName));
            return true;
        } catch {
            return false;
        }
    }

    async pruneOldLogs(nowMs = Date.now()) {
        try {
            if (!fs.existsSync(this.logsDir)) return 0;
            const cutoffMs = nowMs - this.retentionDays * 24 * 60 * 60 * 1000;
            const entries = await fsp.readdir(this.logsDir, { withFileTypes: true });
            let pruned = 0;
            for (const d of entries) {
                if (!d.isFile()) continue;
                if (!/\.(jsonl|log)$/i.test(d.name)) continue;
                const fullPath = path.join(this.logsDir, d.name);
                const st = await fsp.stat(fullPath).catch(() => null);
                if (st && st.mtimeMs < cutoffMs) {
                    await fsp.rm(fullPath, { force: true }).catch(() => {});
                    pruned += 1;
                }
            }
            return pruned;
        } catch {
            return 0;
        }
    }

    async listLogFiles() {
        const files = [];
        try {
            if (fs.existsSync(this.logFilePath)) {
                const st = await fsp.stat(this.logFilePath);
                files.push({
                    name: path.basename(this.logFilePath),
                    format: 'txt',
                    sizeBytes: st.size,
                    updatedAt: st.mtime.toISOString(),
                    active: true,
                });
            }
        } catch {
            // Ignore
        }

        try {
            if (fs.existsSync(this.logsDir)) {
                const dirents = await fsp.readdir(this.logsDir, { withFileTypes: true });
                for (const d of dirents) {
                    if (!d.isFile() || !/\.(jsonl|log)$/i.test(d.name)) continue;
                    const st = await fsp.stat(path.join(this.logsDir, d.name)).catch(() => null);
                    if (!st) continue;
                    files.push({
                        name: d.name,
                        format: d.name.endsWith('.jsonl') ? 'jsonl' : 'txt',
                        sizeBytes: st.size,
                        updatedAt: st.mtime.toISOString(),
                        active: false,
                    });
                }
            }
        } catch {
            // Ignore
        }

        return files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }

    flush() {
        if (this._flushTimer) {
            clearTimeout(this._flushTimer);
            this._flushTimer = null;
        }

        const txtBatch = this._txtQueue.splice(0, this._txtQueue.length).join('');
        const jsonlBatch = this._jsonlQueue.splice(0, this._jsonlQueue.length).join('');

        if (!txtBatch && !jsonlBatch) {
            return this._writeChain;
        }

        this._writeChain = this._writeChain
            .then(async () => {
                if (this._closed) return;
                await fsp.mkdir(path.dirname(this.logFilePath), { recursive: true });
                await fsp.mkdir(this.logsDir, { recursive: true });

                if (txtBatch) {
                    await this._rotateIfOversized(this.logFilePath, 'txt', '.log');
                    await fsp.appendFile(this.logFilePath, txtBatch, 'utf8');
                }

                if (jsonlBatch) {
                    const jsonlPath = this.getTodayJsonlPath();
                    await this._rotateIfOversized(jsonlPath, `app-${new Date().toISOString().slice(0, 10)}`, '.jsonl');
                    await fsp.appendFile(jsonlPath, jsonlBatch, 'utf8');
                }

                const nowMs = Date.now();
                if (nowMs - this._lastPruneAt > 6 * 60 * 60 * 1000) {
                    this._lastPruneAt = nowMs;
                    await this.pruneOldLogs(nowMs);
                }
            })
            .catch((err) => {
                if (!this._diskWriteWarned) {
                    this._diskWriteWarned = true;
                    console.error(`[logger] Disk log write failed (${this.logFilePath}): ${err?.message || err}`);
                }
            });

        return this._writeChain;
    }

    async clearAllLogFiles() {
        if (this._flushTimer) {
            clearTimeout(this._flushTimer);
            this._flushTimer = null;
        }
        this._txtQueue.length = 0;
        this._jsonlQueue.length = 0;
        try {
            await this._writeChain;
        } catch {
            // Ignore prior write errors
        }

        let removedFilesCount = 0;
        const baseDir = path.dirname(this.logFilePath);
        const baseName = path.basename(this.logFilePath);

        if (fs.existsSync(baseDir)) {
            const entries = await fsp.readdir(baseDir, { withFileTypes: true }).catch(() => []);
            for (const entry of entries) {
                if (!entry.isFile()) continue;
                if (entry.name === baseName || /^txt(?:-|\.)[\w.-]*\.log$/i.test(entry.name)) {
                    try {
                        await fsp.rm(path.join(baseDir, entry.name), { force: true });
                        removedFilesCount += 1;
                    } catch {
                        // Best-effort cleanup
                    }
                }
            }
        }

        if (fs.existsSync(this.logsDir)) {
            const entries = await fsp.readdir(this.logsDir, { withFileTypes: true }).catch(() => []);
            for (const entry of entries) {
                if (!entry.isFile()) continue;
                if (/\.(jsonl|log)$/i.test(entry.name)) {
                    try {
                        await fsp.rm(path.join(this.logsDir, entry.name), { force: true });
                        removedFilesCount += 1;
                    } catch {
                        // Best-effort cleanup
                    }
                }
            }
        }

        return { removedFilesCount };
    }

    async close() {
        await this.flush();
        this._closed = true;
        if (this._flushTimer) {
            clearTimeout(this._flushTimer);
            this._flushTimer = null;
        }
    }
}

module.exports = {
    LEVEL_WEIGHT,
    VALID_LOG_LEVELS,
    stripAnsi,
    redactSecrets,
    normalizeLogLevel,
    AppLogger,
};
