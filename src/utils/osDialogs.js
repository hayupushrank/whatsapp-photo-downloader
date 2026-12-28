const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { execFile, spawn } = require('child_process');

/**
 * Safely open a local directory in the OS file explorer (Windows / macOS / Linux).
 */
async function openLocalFolder(targetDir) {
    await fsp.mkdir(targetDir, { recursive: true });
    return new Promise((resolve, reject) => {
        let cmd;
        let args;
        if (process.platform === 'win32') {
            cmd = 'explorer.exe';
            args = [targetDir];
        } else if (process.platform === 'darwin') {
            cmd = 'open';
            args = [targetDir];
        } else {
            cmd = 'xdg-open';
            args = [targetDir];
        }

        execFile(cmd, args, (err) => {
            // On Windows, explorer.exe often returns exit code 1 even when opening succeeds
            if (err && process.platform !== 'win32') {
                reject(new Error(`Could not open folder "${targetDir}": ${err.message}`));
                return;
            }
            resolve(targetDir);
        });
    });
}

/**
 * Open a local file (e.g. data/txt.log) detached in the OS text editor / default viewer.
 */
async function openLocalFile(targetFile) {
    await fsp.mkdir(path.dirname(targetFile), { recursive: true });
    if (!fs.existsSync(targetFile)) {
        await fsp.writeFile(targetFile, '', 'utf8');
    }

    let cmd;
    let args;
    if (process.platform === 'win32') {
        cmd = 'notepad.exe';
        args = [targetFile];
    } else if (process.platform === 'darwin') {
        cmd = 'open';
        args = [targetFile];
    } else {
        cmd = 'xdg-open';
        args = [targetFile];
    }

    return new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
        let settled = false;
        child.once('error', (err) => {
            if (!settled) {
                settled = true;
                reject(new Error(`Could not open file "${targetFile}": ${err.message}`));
            }
        });
        child.once('spawn', () => {
            if (!settled) {
                settled = true;
                child.unref();
                resolve(targetFile);
            }
        });
    });
}

/**
 * Open a native OS folder selection dialog and return the chosen absolute folder path.
 */
function browseNativeFolder(initialPath = '') {
    return new Promise((resolve, reject) => {
        const safeInitial = initialPath && fs.existsSync(initialPath) ? path.resolve(initialPath) : '';

        if (process.platform === 'win32') {
            const escapedInit = safeInitial.replace(/'/g, "''");
            const psScript = [
                'Add-Type -AssemblyName System.Windows.Forms',
                '$owner = New-Object System.Windows.Forms.Form',
                '$owner.TopMost = $true',
                '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
                '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
                '$dialog.Description = "Select Google Drive / Output Folder"',
                '$dialog.UseDescriptionForTitle = $true',
                '$dialog.ShowNewFolderButton = $true',
                escapedInit ? `$dialog.SelectedPath = '${escapedInit}'` : '',
                '$result = $dialog.ShowDialog($owner)',
                '$owner.Dispose()',
                'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }',
            ]
                .filter(Boolean)
                .join('; ');

            execFile(
                'powershell.exe',
                ['-NoProfile', '-STA', '-Command', psScript],
                { timeout: 120000, windowsHide: true },
                (err, stdout) => {
                    if (err) {
                        reject(new Error(`Windows folder dialog unavailable: ${err.message}`));
                        return;
                    }
                    const selected = String(stdout || '').trim();
                    resolve(selected || null);
                }
            );
            return;
        }

        if (process.platform === 'darwin') {
            const script = safeInitial
                ? `POSIX path of (choose folder with prompt "Select Output Folder" default location POSIX file "${safeInitial.replace(/"/g, '\\"')}")`
                : 'POSIX path of (choose folder with prompt "Select Output Folder")';
            execFile('osascript', ['-e', script], { timeout: 120000 }, (err, stdout) => {
                if (err) {
                    if (/User canceled|-128/i.test(err.message)) {
                        resolve(null);
                        return;
                    }
                    reject(new Error(`macOS folder dialog unavailable: ${err.message}`));
                    return;
                }
                resolve(String(stdout || '').trim() || null);
            });
            return;
        }

        execFile(
            'zenity',
            ['--file-selection', '--directory', '--title=Select Output Folder'],
            { timeout: 120000 },
            (err, stdout) => {
                if (err) {
                    if (err.code === 1) {
                        resolve(null);
                        return;
                    }
                    reject(new Error(`Linux folder dialog unavailable: ${err.message}`));
                    return;
                }
                resolve(String(stdout || '').trim() || null);
            }
        );
    });
}

/**
 * List available drives (on Windows when dirPath is empty) or subdirectories of dirPath
 * for the in-app MUI Folder Browser fallback dialog.
 */
async function listLocalDirectories(dirPath = '') {
    const raw = String(dirPath || '').trim();

    if (!raw && process.platform === 'win32') {
        const drives = [];
        for (let code = 65; code <= 90; code += 1) {
            const drive = `${String.fromCharCode(code)}:\\`;
            if (fs.existsSync(drive)) {
                drives.push({ name: drive, path: drive, isDrive: true });
            }
        }
        return {
            currentPath: '',
            parentPath: null,
            entries: drives,
        };
    }

    const resolved = path.resolve(raw || path.sep);
    const dirents = await fsp.readdir(resolved, { withFileTypes: true });
    const entries = dirents
        .filter((d) => d.isDirectory())
        .map((d) => ({
            name: d.name,
            path: path.join(resolved, d.name),
            isDrive: false,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const parsed = path.parse(resolved);
    let parentPath = path.dirname(resolved);
    if (parentPath === resolved) {
        parentPath = process.platform === 'win32' ? '' : null;
    } else if (process.platform === 'win32' && resolved.toLowerCase() === parsed.root.toLowerCase()) {
        parentPath = '';
    }

    return {
        currentPath: resolved,
        parentPath,
        entries,
    };
}

/**
 * Open a local http://127.0.0.1 or http://localhost URL in the user's default system browser
 * (used as a fallback if Playwright Chromium cannot be auto-opened on startup).
 */
function openLocalUrl(url) {
    const clean = String(url || '').trim();
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(clean)) {
        return Promise.reject(new Error('Only localhost URLs can be opened automatically.'));
    }
    let cmd;
    let args;
    if (process.platform === 'win32') {
        cmd = 'cmd.exe';
        args = ['/c', 'start', '', clean];
    } else if (process.platform === 'darwin') {
        cmd = 'open';
        args = [clean];
    } else {
        cmd = 'xdg-open';
        args = [clean];
    }
    return new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
        let settled = false;
        child.once('error', (err) => {
            if (!settled) {
                settled = true;
                reject(err);
            }
        });
        child.once('spawn', () => {
            if (!settled) {
                settled = true;
                child.unref();
                resolve(clean);
            }
        });
    });
}

module.exports = {
    openLocalFolder,
    openLocalFile,
    openLocalUrl,
    browseNativeFolder,
    listLocalDirectories,
};
