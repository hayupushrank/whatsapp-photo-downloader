const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_FOLDER_NAME = 'WA Drive Batcher';
const APP_SLUG = 'wa-drive-batcher';

/**
 * Detect whether the app is running inside a Docker container.
 */
function isRunningInDocker(env = process.env) {
    if (String(env.IN_DOCKER || '').toLowerCase() === 'true' || env.IN_DOCKER === '1') {
        return true;
    }
    try {
        return fs.existsSync('/.dockerenv');
    } catch {
        return false;
    }
}

/**
 * Resolve whether Playwright should run headless.
 * Defaults to true inside Docker (or headless Linux without DISPLAY), false natively.
 */
function isHeadlessMode(env = process.env) {
    const raw = String(env.HEADLESS || '').trim().toLowerCase();
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
    if (isRunningInDocker(env)) return true;
    if (process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
        return true;
    }
    return false;
}

/**
 * Resolve the HTTP bind host:
 * - Honors HOST env var if explicitly provided
 * - Defaults to 0.0.0.0 inside Docker (so host/LAN port mapping works)
 * - Defaults to 127.0.0.1 natively (strictly local)
 */
function resolveBindHost(env = process.env) {
    const explicit = String(env.HOST || '').trim();
    if (explicit) return explicit;
    return isRunningInDocker(env) ? '0.0.0.0' : '127.0.0.1';
}

/**
 * Resolve the OS-standard per-user AppData directory for non-writable installs.
 */
function getOsAppDataDir(platform = process.platform, env = process.env, homeDir = os.homedir()) {
    if (platform === 'win32') {
        const base = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
        return path.join(base, APP_FOLDER_NAME);
    }
    if (platform === 'darwin') {
        return path.join(homeDir, 'Library', 'Application Support', APP_FOLDER_NAME);
    }
    const base = env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share');
    return path.join(base, APP_SLUG);
}

function isDirWritable(dirPath) {
    try {
        fs.accessSync(dirPath, fs.constants.W_OK);
        return true;
    } catch {
        return false;
    }
}

/**
 * Auto-detect portable vs AppData root:
 * 1. Explicit WA_DATA_ROOT env var if set
 * 2. Current working directory / portable root if writable
 * 3. OS per-user AppData fallback if installed in a read-only location (e.g. Program Files / /opt)
 */
function resolveAppDataRoot({
    cwd = process.cwd(),
    env = process.env,
    platform = process.platform,
    homeDir = os.homedir(),
    checkWritableFn = isDirWritable,
} = {}) {
    const explicit = String(env.WA_DATA_ROOT || '').trim();
    if (explicit) {
        return { rootDir: path.resolve(explicit), mode: 'env' };
    }

    const portableCandidate = path.resolve(cwd);
    if (checkWritableFn(portableCandidate)) {
        return { rootDir: portableCandidate, mode: 'portable' };
    }

    return {
        rootDir: path.resolve(getOsAppDataDir(platform, env, homeDir)),
        mode: 'appdata',
    };
}

/**
 * Resolve OCR tessdata cache directory:
 * 1. Explicit WA_TESSDATA_DIR env var (e.g. pre-baked /opt/tessdata in Docker)
 * 2. Pre-baked /opt/tessdata if eng.traineddata already exists there
 * 3. <dataDir>/tessdata (portable or AppData)
 */
function resolveTessdataDir({ dataDir = null, env = process.env, existsFn = fs.existsSync } = {}) {
    const explicit = String(env.WA_TESSDATA_DIR || '').trim();
    if (explicit) return path.resolve(explicit);

    const prebaked = '/opt/tessdata';
    try {
        if (existsFn(path.join(prebaked, 'eng.traineddata'))) {
            return prebaked;
        }
    } catch {
        // Ignore filesystem errors on Windows
    }

    const resolvedDataDir = dataDir ? path.resolve(dataDir) : path.join(resolveAppDataRoot({ env }).rootDir, 'data');
    return path.join(resolvedDataDir, 'tessdata');
}

/**
 * Resolve local ONNX / CLIP vision model cache directory:
 * 1. Explicit WA_MODELS_DIR env var
 * 2. Pre-baked /opt/models if it exists (Docker)
 * 3. <dataDir>/models (portable or AppData)
 */
function resolveModelsDir({ dataDir = null, env = process.env, existsFn = fs.existsSync } = {}) {
    const explicit = String(env.WA_MODELS_DIR || '').trim();
    if (explicit) return path.resolve(explicit);

    const prebaked = '/opt/models';
    try {
        if (existsFn(prebaked)) {
            return prebaked;
        }
    } catch {
        // Ignore filesystem errors on Windows
    }

    const resolvedDataDir = dataDir ? path.resolve(dataDir) : path.join(resolveAppDataRoot({ env }).rootDir, 'data');
    return path.join(resolvedDataDir, 'models');
}

/**
 * Resolve the application installation root (where server.js, client/dist, and seed/ live).
 * Honors WA_APP_ROOT when set (e.g. from the native Windows launcher), otherwise walks up from src/utils/.
 */
function resolveAppInstallDir(env = process.env) {
    const explicit = String(env.WA_APP_ROOT || '').trim();
    if (explicit) return path.resolve(explicit);
    return path.resolve(__dirname, '..', '..');
}

/**
 * Compute all runtime paths consistently across storage, watcher, OCR, and WhatsApp profile.
 */
function getDefaultPaths(options = {}) {
    const env = options.env || process.env;
    const { rootDir, mode } = resolveAppDataRoot(options);

    const dataDir = String(env.WA_DATA_DIR || '').trim()
        ? path.resolve(env.WA_DATA_DIR)
        : path.join(rootDir, 'data');

    const profileDir = String(env.WA_PROFILE_DIR || '').trim()
        ? path.resolve(env.WA_PROFILE_DIR)
        : path.join(rootDir, 'wa_profile');

    const outputDir = String(env.WA_OUTPUT_DIR || '').trim()
        ? path.resolve(env.WA_OUTPUT_DIR)
        : path.join(rootDir, 'output_batches');

    const tessdataDir = resolveTessdataDir({ dataDir, env, existsFn: options.existsFn });
    const modelsDir = resolveModelsDir({ dataDir, env, existsFn: options.existsFn });

    return {
        mode,
        rootDir,
        dataDir,
        dbPath: path.join(dataDir, 'wa_foto.db'),
        logFilePath: path.join(dataDir, 'txt.log'),
        profileDir,
        outputDir,
        tessdataDir,
        modelsDir,
    };
}

module.exports = {
    isRunningInDocker,
    isHeadlessMode,
    resolveBindHost,
    getOsAppDataDir,
    resolveAppDataRoot,
    resolveAppInstallDir,
    resolveTessdataDir,
    resolveModelsDir,
    getDefaultPaths,
};
