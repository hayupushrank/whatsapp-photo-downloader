/**
 * Zero-install Windows release packager (`npm run package:win`).
 *
 * Produces:
 *   1. dist-release/WA-Drive-Batcher-win-x64/         (self-contained portable folder)
 *   2. dist-release/WA-Drive-Batcher-win-x64-portable.zip
 *   3. dist-release/WA-Drive-Batcher-Setup.exe        (single-file GUI installer, no Admin UAC needed)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync, spawn } = require('child_process');

const { generateAppIcon } = require('./packaging/generate-icon');
const { exportSopTrainingSeed } = require('./packaging/export-sop-seed');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const RELEASE_DIR = path.join(ROOT, 'dist-release');
const STAGE_DIR = path.join(RELEASE_DIR, 'WA-Drive-Batcher-win-x64');
const PORTABLE_ZIP = path.join(RELEASE_DIR, 'WA-Drive-Batcher-win-x64-portable.zip');
const SETUP_EXE = path.join(RELEASE_DIR, 'WA-Drive-Batcher-Setup.exe');
const BUILD_ASSETS_DIR = path.join(ROOT, 'build-assets');
const ICON_PATH = path.join(BUILD_ASSETS_DIR, 'app.ico');

function logStep(msg) {
    console.log(`\n==> ${msg}`);
}

function formatMb(bytes) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getDirSizeBytes(dirPath) {
    let total = 0;
    const stack = [dirPath];
    while (stack.length > 0) {
        const cur = stack.pop();
        if (!fs.existsSync(cur)) continue;
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
            const full = path.join(cur, entry.name);
            if (entry.isDirectory()) {
                stack.push(full);
            } else if (entry.isFile()) {
                total += fs.statSync(full).size;
            }
        }
    }
    return total;
}

function findCscExe() {
    const candidates = [
        'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
        'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
    ];
    for (const c of candidates) {
        if (fs.existsSync(c)) return c;
    }
    throw new Error('Windows .NET C# compiler (csc.exe) not found in C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319.');
}

function runCommandSync(cmd, args, options = {}) {
    execFileSync(cmd, args, {
        cwd: ROOT,
        stdio: 'inherit',
        ...options,
    });
}

function copyFilteredRecursive(src, dst) {
    fs.cpSync(src, dst, {
        recursive: true,
        force: true,
        filter: (itemPath) => {
            const rel = path.relative(src, itemPath).replace(/\\/g, '/');
            if (!rel) return true;
            // Skip dev/test junk inside node_modules to keep installer lean
            if (/(^|\/)(test|tests|__tests__|docs|example|examples|\.github)(\/|$)/i.test(rel)) return false;
            if (/\.(map|d\.ts|ts|md|markdown)$/i.test(rel) && !/README\.md$/i.test(rel)) return false;
            return true;
        },
    });
}

function trimNonWindowsBinaries(nodeModulesDir) {
    const pruneTargets = [
        // Non-win32-x64 ONNX Runtime native prebuilds (~223 MB saved!)
        path.join(nodeModulesDir, 'onnxruntime-node', 'bin', 'napi-v6', 'darwin'),
        path.join(nodeModulesDir, 'onnxruntime-node', 'bin', 'napi-v6', 'linux'),
        path.join(nodeModulesDir, 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'arm64'),
        path.join(nodeModulesDir, 'onnxruntime-node', 'bin', 'napi-v3', 'darwin'),
        path.join(nodeModulesDir, 'onnxruntime-node', 'bin', 'napi-v3', 'linux'),
        path.join(nodeModulesDir, 'onnxruntime-node', 'bin', 'napi-v3', 'win32', 'arm64'),
        // Browser-only WASM/WebGPU builds of onnxruntime-web (~135 MB saved; Node uses onnxruntime-node!)
        path.join(nodeModulesDir, 'onnxruntime-web', 'dist'),
    ];

    let freed = 0;
    for (const target of pruneTargets) {
        if (fs.existsSync(target)) {
            freed += getDirSizeBytes(target);
            fs.rmSync(target, { recursive: true, force: true });
        }
    }

    // Keep an empty dist directory for onnxruntime-web if the package folder exists
    const ortWebDir = path.join(nodeModulesDir, 'onnxruntime-web');
    if (fs.existsSync(ortWebDir)) {
        fs.mkdirSync(path.join(ortWebDir, 'dist'), { recursive: true });
    }

    // Remove non-win32 @img sharp prebuilds if any
    const imgScope = path.join(nodeModulesDir, '@img');
    if (fs.existsSync(imgScope)) {
        for (const entry of fs.readdirSync(imgScope)) {
            if (/(linux|darwin|arm64|ia32|musl)/i.test(entry) && !/win32-x64/i.test(entry)) {
                const full = path.join(imgScope, entry);
                freed += getDirSizeBytes(full);
                fs.rmSync(full, { recursive: true, force: true });
            }
        }
    }

    return freed;
}

function createPortableShortcutScript(stageDir) {
    const vbs = [
        'Set WshShell = CreateObject("WScript.Shell")',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'appDir = fso.GetParentFolderName(WScript.ScriptFullName)',
        'exePath = appDir & "\\WA Drive Batcher.exe"',
        'desktopPath = WshShell.SpecialFolders("Desktop")',
        'Set lnk = WshShell.CreateShortcut(desktopPath & "\\WA Drive Batcher.lnk")',
        'lnk.TargetPath = exePath',
        'lnk.WorkingDirectory = appDir',
        'lnk.Description = "Launch WA Drive Batcher"',
        'lnk.IconLocation = exePath & ",0"',
        'lnk.Save',
        'MsgBox "Desktop shortcut created for WA Drive Batcher!", vbInformation, "WA Drive Batcher"',
    ].join('\r\n');
    fs.writeFileSync(path.join(stageDir, 'Create-Desktop-Shortcut.vbs'), vbs, 'utf8');
}

function parseNumericVersion(semver) {
    const m = String(semver || '0.1.0').match(/(\d+)\.(\d+)\.(\d+)/);
    return m ? `${m[1]}.${m[2]}.${m[3]}.0` : '0.1.0.0';
}

function compileCSharpExe({ cscExe, sourcePath, outExe, iconPath, references, resources = [], assemblyInfoPath = null }) {
    const args = [
        '/nologo',
        '/target:winexe',
        '/optimize+',
        `/win32icon:${iconPath}`,
        `/out:${outExe}`,
    ];
    for (const r of references) args.push(`/r:${r}`);
    for (const res of resources) args.push(`/resource:${res}`);
    args.push(sourcePath);
    if (assemblyInfoPath) args.push(assemblyInfoPath);

    runCommandSync(cscExe, args);
}

function createZipViaPowerShell(sourceDir, outZip) {
    if (fs.existsSync(outZip)) fs.rmSync(outZip, { force: true });
    // Use .NET ZipFile directly so compression is fast, reliable, and preserves relative paths cleanly
    const psCmd = `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${sourceDir.replace(/'/g, "''")}', '${outZip.replace(/'/g, "''")}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`;
    runCommandSync('powershell.exe', ['-NoProfile', '-Command', psCmd]);
}

function httpRequestJson(port, method, urlPath) {
    return new Promise((resolve, reject) => {
        const req = http.request(
            { host: '127.0.0.1', port, path: urlPath, method, timeout: 4000 },
            (res) => {
                let raw = '';
                res.on('data', (chunk) => { raw += chunk; });
                res.on('end', () => {
                    try {
                        resolve({ status: res.statusCode, json: JSON.parse(raw || '{}') });
                    } catch {
                        resolve({ status: res.statusCode, json: null, raw });
                    }
                });
            }
        );
        req.on('error', reject);
        req.on('timeout', () => {
            req.destroy(new Error('HTTP timeout'));
        });
        req.end();
    });
}

async function runPortableSmokeTest(stageDir) {
    logStep('Running automated portable bundle smoke test (runtime/node.exe)');

    // 1. Privacy check: ensure zero personal files leaked into staged bundle
    const forbidden = ['wa_profile', 'output_batches', '.env', path.join('data', 'wa_foto.db'), path.join('data', 'txt.log')];
    for (const rel of forbidden) {
        if (fs.existsSync(path.join(stageDir, rel))) {
            throw new Error(`Privacy guard failed: found personal file/folder "${rel}" inside staged release!`);
        }
    }

    const runtimeNode = path.join(stageDir, 'runtime', 'node.exe');

    // 2. Module load check (express, playwright, tesseract.js, @huggingface/transformers, node:sqlite)
    execFileSync(
        runtimeNode,
        [
            '-e',
            "require('node:sqlite'); require('express'); require('playwright'); require('tesseract.js'); import('@huggingface/transformers').then(() => console.log('All core modules loaded cleanly via bundled node.exe'));",
        ],
        { cwd: stageDir, stdio: 'inherit' }
    );

    // 3. Boot bundled server.js against a fresh isolated temp WA_DATA_ROOT on ephemeral port 39123
    const tempDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-portable-smoke-'));
    const smokePort = 39123;
    const child = spawn(runtimeNode, [path.join(stageDir, 'server.js')], {
        cwd: stageDir,
        env: {
            ...process.env,
            PORT: String(smokePort),
            WA_APP_ROOT: stageDir,
            WA_DATA_ROOT: tempDataRoot,
            WA_OPEN_APP_IN_PLAYWRIGHT: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrBuf = '';
    child.stderr.on('data', (d) => { stderrBuf += d.toString(); });

    try {
        let healthy = false;
        for (let i = 0; i < 30; i += 1) {
            if (child.exitCode !== null) break;
            try {
                const res = await httpRequestJson(smokePort, 'GET', '/api/health');
                if (res.status === 200 && res.json && res.json.ok) {
                    healthy = true;
                    break;
                }
            } catch {
                // Retry
            }
            await new Promise((r) => setTimeout(r, 250));
        }

        if (!healthy) {
            throw new Error(`Bundled server.js failed health check on port ${smokePort}. stderr:\n${stderrBuf}`);
        }

        // Verify frontend index.html is served cleanly
        const idxRes = await httpRequestJson(smokePort, 'GET', '/');
        if (idxRes.status !== 200) {
            throw new Error(`Bundled frontend returned HTTP ${idxRes.status}`);
        }

        // Shutdown cleanly via /api/system/shutdown
        const shutRes = await httpRequestJson(smokePort, 'POST', '/api/system/shutdown');
        if (shutRes.status !== 200) {
            throw new Error(`Shutdown endpoint returned HTTP ${shutRes.status}`);
        }

        await new Promise((resolve) => {
            if (child.exitCode !== null) return resolve();
            const timer = setTimeout(() => {
                try { child.kill(); } catch { }
                resolve();
            }, 4000);
            child.once('exit', () => {
                clearTimeout(timer);
                resolve();
            });
        });

        console.log('Portable smoke test PASSED: /api/health=200, frontend=200, /api/system/shutdown=200, zero personal data.');
    } finally {
        if (child.exitCode === null) {
            try { child.kill(); } catch { }
        }
        fs.rmSync(tempDataRoot, { recursive: true, force: true });
    }
}

async function main() {
    if (process.platform !== 'win32') {
        throw new Error('package-win.js must be run on Windows (uses built-in csc.exe).');
    }

    const cscExe = findCscExe();
    const numericVer = parseNumericVersion(PKG.version);
    const skipClientBuild = process.argv.includes('--skip-client-build');

    logStep(`Packaging WA Drive Batcher v${PKG.version} (win-x64)`);

    if (!skipClientBuild || !fs.existsSync(path.join(ROOT, 'client', 'dist', 'index.html'))) {
        logStep('Step 1/7: Building production frontend (client/dist)');
        runCommandSync(process.platform === 'win32' ? 'cmd.exe' : 'npm', ['/c', 'npm run build']);
    }

    logStep('Step 2/7: Generating multi-resolution app icon (build-assets/app.ico)');
    generateAppIcon(ICON_PATH);

    logStep('Step 3/7: Staging clean win-x64 portable bundle');
    fs.mkdirSync(RELEASE_DIR, { recursive: true });
    fs.rmSync(STAGE_DIR, { recursive: true, force: true });
    fs.mkdirSync(STAGE_DIR, { recursive: true });

    // Core app files (strictly excluding data/, wa_profile*, output_batches/, test/, client/src/)
    for (const file of ['server.js', 'package.json', 'LICENSE', 'README.md']) {
        const src = path.join(ROOT, file);
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(STAGE_DIR, file));
    }
    fs.cpSync(path.join(ROOT, 'src'), path.join(STAGE_DIR, 'src'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'client', 'dist'), path.join(STAGE_DIR, 'client', 'dist'), { recursive: true });
    if (fs.existsSync(path.join(ROOT, 'samples'))) {
        fs.cpSync(path.join(ROOT, 'samples'), path.join(STAGE_DIR, 'samples'), { recursive: true });
    }

    // Bundle portable Node.js runtime (zero Node install needed on target PC)
    const runtimeDir = path.join(STAGE_DIR, 'runtime');
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.copyFileSync(process.execPath, path.join(runtimeDir, 'node.exe'));

    // Copy production node_modules and strip non-win32-x64 binaries
    console.log('Copying node_modules and trimming non-Windows native binaries...');
    const stagedNodeModules = path.join(STAGE_DIR, 'node_modules');
    copyFilteredRecursive(path.join(ROOT, 'node_modules'), stagedNodeModules);
    const freedBytes = trimNonWindowsBinaries(stagedNodeModules);
    console.log(`Trimmed ${formatMb(freedBytes)} of non-win32-x64 / web-only binaries.`);

    // Export privacy-safe SOP training samples seed (if any trained samples exist)
    const seedResult = exportSopTrainingSeed(
        path.join(ROOT, 'data', 'wa_foto.db'),
        path.join(STAGE_DIR, 'seed', 'sop_training_samples.json')
    );
    if (seedResult.exported > 0) {
        console.log(`Bundled ${seedResult.exported} trained SOP prototype sample(s) into seed/sop_training_samples.json.`);
    } else {
        console.log('No local trained SOP samples in data/wa_foto.db yet (app will use built-in zero-shot + OCR SOP rules).');
    }

    createPortableShortcutScript(STAGE_DIR);

    // Generate shared AssemblyInfo.cs with app version metadata
    const asmInfoPath = path.join(BUILD_ASSETS_DIR, 'AssemblyInfo.cs');
    fs.writeFileSync(
        asmInfoPath,
        [
            'using System.Reflection;',
            `[assembly: AssemblyTitle("WA Drive Batcher")]`,
            `[assembly: AssemblyProduct("WA Drive Batcher")]`,
            `[assembly: AssemblyVersion("${numericVer}")]`,
            `[assembly: AssemblyFileVersion("${numericVer}")]`,
        ].join('\r\n'),
        'utf8'
    );

    logStep('Step 4/7: Compiling native Windows GUI launcher (WA Drive Batcher.exe)');
    const launcherExe = path.join(STAGE_DIR, 'WA Drive Batcher.exe');
    compileCSharpExe({
        cscExe,
        sourcePath: path.join(ROOT, 'scripts', 'packaging', 'Launcher.cs'),
        outExe: launcherExe,
        iconPath: ICON_PATH,
        references: ['System.Windows.Forms.dll', 'System.Drawing.dll'],
        assemblyInfoPath: asmInfoPath,
    });

    logStep('Step 5/7: Compressing portable folder (WA-Drive-Batcher-win-x64-portable.zip)');
    createZipViaPowerShell(STAGE_DIR, PORTABLE_ZIP);

    logStep('Step 6/7: Compiling single-file Windows Installer (WA-Drive-Batcher-Setup.exe)');
    compileCSharpExe({
        cscExe,
        sourcePath: path.join(ROOT, 'scripts', 'packaging', 'Installer.cs'),
        outExe: SETUP_EXE,
        iconPath: ICON_PATH,
        references: [
            'System.Windows.Forms.dll',
            'System.Drawing.dll',
            'System.IO.Compression.dll',
            'System.IO.Compression.FileSystem.dll',
            'Microsoft.CSharp.dll',
        ],
        resources: [`${PORTABLE_ZIP},WADriveBatcher.payload.zip`],
        assemblyInfoPath: asmInfoPath,
    });

    logStep('Step 7/7: Verification');
    await runPortableSmokeTest(STAGE_DIR);

    console.log('\n========================================================');
    console.log('  Windows Release Build Complete!');
    console.log('========================================================');
    console.log(`  Portable Folder : ${STAGE_DIR} (${formatMb(getDirSizeBytes(STAGE_DIR))})`);
    console.log(`  Portable ZIP    : ${PORTABLE_ZIP} (${formatMb(fs.statSync(PORTABLE_ZIP).size)})`);
    console.log(`  Windows Setup   : ${SETUP_EXE} (${formatMb(fs.statSync(SETUP_EXE).size)})`);
    console.log('========================================================\n');
}

main().catch((err) => {
    console.error('\n[ERROR] Packaging failed:', err && err.message ? err.message : err);
    process.exit(1);
});
