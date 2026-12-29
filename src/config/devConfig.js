const crypto = require('crypto');

const META_CONFIG_KEY = 'dev_config_json';
const META_PASSPHRASE_KEY = 'dev_passphrase_hash';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const DEV_CONFIG_SCHEMA = [
    // Updater
    { key: 'githubRepo', group: 'updater', label: 'GitHub Repository (owner/repo)', type: 'string', default: 'hayupushrank/whatsapp-photo-downloader' },
    { key: 'updaterCacheTtlMs', group: 'updater', label: 'Update Cache TTL (ms)', type: 'number', min: 10000, max: 86400000, default: 6 * 60 * 60 * 1000 },
    { key: 'updaterOfflineRetryMs', group: 'updater', label: 'Offline Retry Backoff (ms)', type: 'number', min: 10000, max: 3600000, default: 10 * 60 * 1000 },
    { key: 'updaterFetchTimeoutMs', group: 'updater', label: 'Release Check Timeout (ms)', type: 'number', min: 2000, max: 60000, default: 10000 },
    { key: 'updaterDownloadTimeoutMs', group: 'updater', label: 'Installer Download Timeout (ms)', type: 'number', min: 30000, max: 600000, default: 180000 },
    { key: 'updaterIncludePrerelease', group: 'updater', label: 'Include Prerelease / Beta Tags', type: 'boolean', default: true },

    // KDMP & Collage
    { key: 'kdmpExportRowCap', group: 'kdmp', label: 'KDMP Export Row Cap', type: 'number', min: 100, max: 100000, default: 10000 },
    { key: 'kdmpDefaultPageSize', group: 'kdmp', label: 'KDMP Default Page Size', type: 'number', min: 10, max: 200, default: 25 },
    { key: 'kdmpAutoCreateOnSync', group: 'kdmp', label: 'Auto-Create KDMP Rows on Sync', type: 'boolean', default: true },
    { key: 'lazyCollageOnInlineEdit', group: 'kdmp', label: 'Skip Collage Rebuild on Inline Edit (Fast)', type: 'boolean', default: true },
    { key: 'collageMaxTiles', group: 'kdmp', label: 'Collage Max Photos (Tiles)', type: 'number', min: 1, max: 120, default: 60 },
    { key: 'collageTileQuality', group: 'kdmp', label: 'Collage Tile JPEG Quality', type: 'number', min: 40, max: 100, default: 80 },
    { key: 'collageOutputQuality', group: 'kdmp', label: 'Collage Final JPEG Quality', type: 'number', min: 40, max: 100, default: 82 },
    { key: 'collageGapPx', group: 'kdmp', label: 'Collage Grid Gap (px)', type: 'number', min: 0, max: 40, default: 10 },
    { key: 'collageHeaderHeightPx', group: 'kdmp', label: 'Collage Header Height (px)', type: 'number', min: 48, max: 160, default: 78 },

    // Thumbnails
    { key: 'thumbDefaultWidth', group: 'thumbnails', label: 'Default Thumbnail Width (px)', type: 'number', min: 64, max: 1280, default: 320 },
    { key: 'thumbMaxEntries', group: 'thumbnails', label: 'Thumbnail Memory Cache Entries', type: 'number', min: 16, max: 1000, default: 160 },
    { key: 'thumbMaxBytes', group: 'thumbnails', label: 'Thumbnail Memory Cache Max Bytes', type: 'number', min: 1048576, max: 134217728, default: 10 * 1024 * 1024 },
    { key: 'thumbJpegQuality', group: 'thumbnails', label: 'Thumbnail JPEG Quality', type: 'number', min: 40, max: 100, default: 74 },

    // Validation / OCR / AI
    { key: 'villageSnapRadiusM', group: 'validation', label: 'Village GPS Snap Radius (m)', type: 'number', min: 50, max: 5000, default: 500 },
    { key: 'crossFolderDistanceM', group: 'validation', label: 'Cross-Folder Match Threshold (m)', type: 'number', min: 200, max: 50000, default: 5000 },
    { key: 'ocrPoolSize', group: 'validation', label: 'OCR Worker Pool Size (0 = Auto)', type: 'number', min: 0, max: 8, default: 0 },
    { key: 'geocodeDelayMs', group: 'validation', label: 'Nominatim Rate-Limit Delay (ms)', type: 'number', min: 0, max: 10000, default: 1100 },
    { key: 'geocodeTimeoutMs', group: 'validation', label: 'Geocode Fetch Timeout (ms)', type: 'number', min: 2000, max: 60000, default: 12000 },
    { key: 'geminiModel', group: 'validation', label: 'Gemini Vision Model ID', type: 'string', default: 'gemini-2.5-flash' },
    { key: 'geminiTimeoutMs', group: 'validation', label: 'Gemini Request Timeout (ms)', type: 'number', min: 5000, max: 120000, default: 30000 },
    { key: 'clipModelId', group: 'validation', label: 'Local CLIP Model ID', type: 'string', default: 'Xenova/clip-vit-base-patch32' },
    { key: 'inspectorQueryCap', group: 'validation', label: 'Inspector Queue Query Cap', type: 'number', min: 100, max: 20000, default: 5000 },
    { key: 'bulkReclassifyConcurrency', group: 'validation', label: 'Bulk Re-Classify Concurrency', type: 'number', min: 1, max: 10, default: 3 },
    { key: 'bulkRevalidateConcurrency', group: 'validation', label: 'Bulk Re-Validate Concurrency', type: 'number', min: 1, max: 10, default: 2 },

    // Sheets & Watcher
    { key: 'sheetsChunkSize', group: 'runtime', label: 'Google Sheets Batch Chunk Size', type: 'number', min: 5, max: 200, default: 40 },
    { key: 'sheetsTimeoutMs', group: 'runtime', label: 'Google Sheets Request Timeout (ms)', type: 'number', min: 5000, max: 120000, default: 25000 },
    { key: 'sseThrottleMs', group: 'runtime', label: 'SSE Snapshot Throttle (ms)', type: 'number', min: 50, max: 2000, default: 150 },
    { key: 'stopGraceTimeoutMs', group: 'runtime', label: 'Watcher Stop Grace Timeout (ms)', type: 'number', min: 2000, max: 60000, default: 10000 },
    { key: 'maxSnapshotLogs', group: 'runtime', label: 'Max Logs in Snapshot / Stream', type: 'number', min: 50, max: 1000, default: 250 },
];

const SCHEMA_MAP = new Map(DEV_CONFIG_SCHEMA.map((f) => [f.key, f]));
const DEFAULTS = Object.freeze(
    DEV_CONFIG_SCHEMA.reduce((acc, f) => {
        acc[f.key] = f.default;
        return acc;
    }, {})
);

let runtimeOverrides = {};
let activeTokens = new Map(); // token -> expiresAtMs

function coerceValue(spec, rawValue) {
    if (spec.type === 'boolean') {
        if (typeof rawValue === 'boolean') return rawValue;
        if (rawValue === 'true' || rawValue === 1) return true;
        if (rawValue === 'false' || rawValue === 0) return false;
        throw new Error(`Invalid boolean for "${spec.key}".`);
    }
    if (spec.type === 'number') {
        const n = Number(rawValue);
        if (!Number.isFinite(n)) throw new Error(`"${spec.key}" must be a valid number.`);
        if (spec.min !== undefined && n < spec.min) {
            throw new Error(`"${spec.key}" must be >= ${spec.min}.`);
        }
        if (spec.max !== undefined && n > spec.max) {
            throw new Error(`"${spec.key}" must be <= ${spec.max}.`);
        }
        return n;
    }
    return String(rawValue ?? '').trim();
}

function readMeta(db, key) {
    if (!db) return null;
    try {
        const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
        return row ? row.value : null;
    } catch {
        return null;
    }
}

function writeMeta(db, key, value) {
    if (!db) return;
    db.prepare(
        `INSERT INTO meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(key, String(value));
}

function deleteMeta(db, key) {
    if (!db) return;
    db.prepare('DELETE FROM meta WHERE key = ?').run(key);
}

function loadDevConfig(db) {
    runtimeOverrides = {};
    const raw = readMeta(db, META_CONFIG_KEY);
    if (raw) {
        try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                for (const [k, v] of Object.entries(parsed)) {
                    const spec = SCHEMA_MAP.get(k);
                    if (!spec) continue;
                    try {
                        runtimeOverrides[k] = coerceValue(spec, v);
                    } catch {
                        // Ignore invalid persisted override
                    }
                }
            }
        } catch {
            runtimeOverrides = {};
        }
    }
    return getDevConfig();
}

function getDevConfig() {
    return { ...DEFAULTS, ...runtimeOverrides };
}

function getDevConfigPayload() {
    return {
        defaults: { ...DEFAULTS },
        overrides: { ...runtimeOverrides },
        effective: getDevConfig(),
        schema: DEV_CONFIG_SCHEMA,
    };
}

function updateDevConfig(db, patch = {}) {
    if (!patch || typeof patch !== 'object') {
        throw new Error('Config patch must be an object.');
    }
    const nextOverrides = { ...runtimeOverrides };
    for (const [k, v] of Object.entries(patch)) {
        const spec = SCHEMA_MAP.get(k);
        if (!spec) continue;
        if (v === null || v === undefined || v === '') {
            delete nextOverrides[k];
            continue;
        }
        const coerced = coerceValue(spec, v);
        if (coerced === spec.default) {
            delete nextOverrides[k];
        } else {
            nextOverrides[k] = coerced;
        }
    }
    runtimeOverrides = nextOverrides;
    writeMeta(db, META_CONFIG_KEY, JSON.stringify(runtimeOverrides));
    return getDevConfigPayload();
}

function resetDevConfig(db) {
    runtimeOverrides = {};
    deleteMeta(db, META_CONFIG_KEY);
    return getDevConfigPayload();
}

function hashPassphrase(passphrase, salt = crypto.randomBytes(16).toString('hex')) {
    const derived = crypto.scryptSync(String(passphrase), salt, 32).toString('hex');
    return `${salt}:${derived}`;
}

function hasDevPassphrase(db) {
    return Boolean(readMeta(db, META_PASSPHRASE_KEY));
}

function verifyDevPassphrase(db, passphrase) {
    const stored = readMeta(db, META_PASSPHRASE_KEY);
    if (!stored) return true;
    const [salt, expectedHex] = String(stored).split(':');
    if (!salt || !expectedHex) return false;
    const actualBuf = crypto.scryptSync(String(passphrase || ''), salt, 32);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function setDevPassphrase(db, newPassphrase) {
    const clean = String(newPassphrase || '').trim();
    activeTokens.clear();
    if (!clean) {
        deleteMeta(db, META_PASSPHRASE_KEY);
        return { hasPassphrase: false };
    }
    if (clean.length < 4) {
        throw new Error('Passphrase must be at least 4 characters.');
    }
    writeMeta(db, META_PASSPHRASE_KEY, hashPassphrase(clean));
    return { hasPassphrase: true };
}

function createDevToken() {
    const token = crypto.randomBytes(24).toString('hex');
    activeTokens.set(token, Date.now() + TOKEN_TTL_MS);
    return token;
}

function verifyDevToken(db, token) {
    if (!hasDevPassphrase(db)) return true;
    if (!token) return false;
    const exp = activeTokens.get(String(token));
    if (!exp || exp < Date.now()) {
        activeTokens.delete(String(token));
        return false;
    }
    return true;
}

module.exports = {
    DEV_CONFIG_SCHEMA,
    DEV_CONFIG_DEFAULTS: DEFAULTS,
    loadDevConfig,
    getDevConfig,
    getDevConfigPayload,
    updateDevConfig,
    resetDevConfig,
    hasDevPassphrase,
    verifyDevPassphrase,
    setDevPassphrase,
    createDevToken,
    verifyDevToken,
};
