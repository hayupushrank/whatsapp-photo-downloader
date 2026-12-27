const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT_DIR, 'server.js');
const WATCH_DIR = path.join(ROOT_DIR, 'src');
const DEBOUNCE_MS = 250;
const SHUTDOWN_TIMEOUT_MS = 1500;

const fileFingerprints = new Map();
let child = null;
let restartTimer = null;
let restarting = false;
let pendingRestartReason = null;
let shuttingDownRunner = false;
const watchers = [];

function getFingerprint(filePath) {
    try {
        const st = fs.statSync(filePath);
        if (!st.isFile()) return null;
        return `${Math.floor(st.mtimeMs)}:${st.size}`;
    } catch {
        return null;
    }
}

function walkJsFiles(dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkJsFiles(full, out);
        } else if (entry.isFile() && /\.(js|cjs|mjs)$/i.test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

function seedFingerprints() {
    fileFingerprints.clear();
    const fpEntry = getFingerprint(SERVER_ENTRY);
    if (fpEntry) fileFingerprints.set(SERVER_ENTRY, fpEntry);
    for (const file of walkJsFiles(WATCH_DIR)) {
        const fp = getFingerprint(file);
        if (fp) fileFingerprints.set(file, fp);
    }
}

function hasFileActuallyChanged(filePath) {
    const resolved = path.resolve(filePath);
    if (!/\.(js|cjs|mjs)$/i.test(resolved)) return false;
    const nextFp = getFingerprint(resolved);
    const prevFp = fileFingerprints.get(resolved) || null;
    if (nextFp === prevFp) {
        // Ignore spurious Windows Defender / indexer / read-access fs.watch events
        return false;
    }
    if (nextFp === null) {
        fileFingerprints.delete(resolved);
    } else {
        fileFingerprints.set(resolved, nextFp);
    }
    return true;
}

function stopChildGracefully() {
    return new Promise((resolve) => {
        if (!child || child.exitCode !== null) {
            child = null;
            resolve();
            return;
        }

        const target = child;
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(killTimer);
            if (child === target) child = null;
            resolve();
        };

        target.once('exit', finish);

        const killTimer = setTimeout(() => {
            if (target.exitCode === null) {
                try {
                    target.kill('SIGKILL');
                } catch {
                    // Ignore
                }
            }
            finish();
        }, SHUTDOWN_TIMEOUT_MS);
        killTimer.unref();

        // Use IPC shutdown on Windows so SQLite & SSE close cleanly in < 50ms
        if (target.connected) {
            try {
                target.send({ type: 'shutdown' });
                return;
            } catch {
                // Fall through to signal
            }
        }
        try {
            target.kill('SIGTERM');
        } catch {
            finish();
        }
    });
}

function spawnServer(reason = null) {
    const startMs = Date.now();
    if (reason) {
        console.log(`[dev:server] Restarting (${reason})...`);
    }
    const nextChild = spawn(process.execPath, [SERVER_ENTRY], {
        cwd: ROOT_DIR,
        env: process.env,
        stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    });
    child = nextChild;

    nextChild.on('exit', (code, signal) => {
        if (child === nextChild) {
            child = null;
        }
        if (!shuttingDownRunner && !restarting && code !== 0 && code !== null) {
            console.log(`[dev:server] server.js exited (code=${code}${signal ? `, signal=${signal}` : ''}). Waiting for file change or "rs"...`);
        }
    });

    if (reason) {
        // Log spawn latency once process is launched
        setTimeout(() => {
            if (child === nextChild) {
                console.log(`[dev:server] Spawned fresh server.js in ${Date.now() - startMs} ms.`);
            }
        }, 50).unref();
    }
}

async function triggerRestart(reason) {
    if (shuttingDownRunner) return;
    if (restarting) {
        pendingRestartReason = reason;
        return;
    }
    restarting = true;
    const t0 = Date.now();
    try {
        await stopChildGracefully();
        if (!shuttingDownRunner) {
            spawnServer(`${reason}, stopped old server in ${Date.now() - t0} ms`);
        }
    } finally {
        restarting = false;
        if (pendingRestartReason && !shuttingDownRunner) {
            const nextReason = pendingRestartReason;
            pendingRestartReason = null;
            void triggerRestart(nextReason);
        }
    }
}

function scheduleRestart(changedPath) {
    const rel = path.relative(ROOT_DIR, changedPath);
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
        restartTimer = null;
        void triggerRestart(rel);
    }, DEBOUNCE_MS);
}

function setupWatchers() {
    // Watch server.js directly
    try {
        const wRoot = fs.watch(SERVER_ENTRY, () => {
            if (hasFileActuallyChanged(SERVER_ENTRY)) {
                scheduleRestart(SERVER_ENTRY);
            }
        });
        watchers.push(wRoot);
    } catch {
        // Ignore
    }

    // Watch src/ recursively (Node 22 native recursive watch on Windows/macOS/Linux)
    try {
        const wSrc = fs.watch(WATCH_DIR, { recursive: true }, (_eventType, filename) => {
            if (!filename) return;
            const fullPath = path.join(WATCH_DIR, String(filename));
            if (hasFileActuallyChanged(fullPath)) {
                scheduleRestart(fullPath);
            }
        });
        watchers.push(wSrc);
    } catch (err) {
        console.warn(`[dev:server] File watcher unavailable (${err.message}); type "rs" + Enter to restart manually.`);
    }
}

async function shutdownRunner(signal) {
    if (shuttingDownRunner) return;
    shuttingDownRunner = true;
    if (restartTimer) clearTimeout(restartTimer);
    for (const w of watchers) {
        try {
            w.close();
        } catch {
            // Ignore
        }
    }
    await stopChildGracefully();
    process.exit(signal === 'SIGINT' ? 0 : 0);
}

// Optional interactive "rs" + Enter manual restart when attached to a TTY
if (process.stdin && process.stdin.isTTY) {
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
        if (String(chunk || '').trim().toLowerCase() === 'rs') {
            void triggerRestart('manual rs');
        }
    });
}

process.on('SIGINT', () => void shutdownRunner('SIGINT'));
process.on('SIGTERM', () => void shutdownRunner('SIGTERM'));

seedFingerprints();
setupWatchers();
console.log('[dev:server] Watching server.js & src/**/*.js (mtime+size verified, 250ms debounce). Type "rs" to restart manually.');
spawnServer();
