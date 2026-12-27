/**
 * Clean macOS & Linux release bundler (`npm run package:unix`).
 *
 * Produces:
 *   dist-release/WA-Drive-Batcher-unix/        (clean app folder + double-clickable macOS Start-App.command & Linux start-app.sh)
 *   dist-release/WA-Drive-Batcher-unix.tar.gz  (if `tar` is available)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { exportSopTrainingSeed } = require('./packaging/export-sop-seed');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const RELEASE_DIR = path.join(ROOT, 'dist-release');
const STAGE_DIR = path.join(RELEASE_DIR, 'WA-Drive-Batcher-unix');
const OUT_TAR = path.join(RELEASE_DIR, 'WA-Drive-Batcher-unix.tar.gz');

function main() {
    console.log(`\n==> Packaging WA Drive Batcher v${PKG.version} (macOS / Linux)`);

    if (!fs.existsSync(path.join(ROOT, 'client', 'dist', 'index.html'))) {
        console.log('Building production frontend (client/dist)...');
        execFileSync(process.platform === 'win32' ? 'cmd.exe' : 'npm', process.platform === 'win32' ? ['/c', 'npm run build'] : ['run', 'build'], {
            cwd: ROOT,
            stdio: 'inherit',
        });
    }

    fs.mkdirSync(RELEASE_DIR, { recursive: true });
    fs.rmSync(STAGE_DIR, { recursive: true, force: true });
    fs.mkdirSync(STAGE_DIR, { recursive: true });

    const rootFiles = ['server.js', 'package.json', 'package-lock.json', 'LICENSE', 'README.md', 'Start-App.command', 'start-app.sh', 'stop-app.sh'];
    for (const file of rootFiles) {
        const src = path.join(ROOT, file);
        if (fs.existsSync(src)) {
            const dst = path.join(STAGE_DIR, file);
            fs.copyFileSync(src, dst);
            if (/\.(sh|command)$/i.test(file)) {
                try { fs.chmodSync(dst, 0o755); } catch { }
            }
        }
    }

    fs.cpSync(path.join(ROOT, 'src'), path.join(STAGE_DIR, 'src'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'client', 'dist'), path.join(STAGE_DIR, 'client', 'dist'), { recursive: true });
    if (fs.existsSync(path.join(ROOT, 'samples'))) {
        fs.cpSync(path.join(ROOT, 'samples'), path.join(STAGE_DIR, 'samples'), { recursive: true });
    }

    const seedResult = exportSopTrainingSeed(
        path.join(ROOT, 'data', 'wa_foto.db'),
        path.join(STAGE_DIR, 'seed', 'sop_training_samples.json')
    );
    if (seedResult.exported > 0) {
        console.log(`Bundled ${seedResult.exported} trained SOP sample(s) into seed/sop_training_samples.json.`);
    }

    try {
        if (fs.existsSync(OUT_TAR)) fs.rmSync(OUT_TAR, { force: true });
        execFileSync('tar', ['-czf', OUT_TAR, '-C', RELEASE_DIR, path.basename(STAGE_DIR)], { stdio: 'inherit' });
        const mb = (fs.statSync(OUT_TAR).size / (1024 * 1024)).toFixed(2);
        console.log(`\nUnix release bundle created: ${OUT_TAR} (${mb} MB)`);
    } catch {
        console.log(`\nUnix release folder created: ${STAGE_DIR}`);
    }
}

main();
