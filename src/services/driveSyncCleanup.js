const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

function isStrictlyInside(targetPath, parentDir) {
    if (!targetPath || !parentDir) return false;
    const rel = path.relative(path.resolve(parentDir), path.resolve(targetPath));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Remove a directory if it is empty and strictly nested inside `stopAtRoot`.
 */
async function pruneEmptyDir(dirPath, stopAtRoot) {
    let cur = dirPath ? path.resolve(dirPath) : '';
    const root = stopAtRoot ? path.resolve(stopAtRoot) : '';
    while (cur && root && isStrictlyInside(cur, root)) {
        try {
            const entries = await fsp.readdir(cur);
            if (entries.length > 0) break;
            await fsp.rmdir(cur);
            cur = path.dirname(cur);
        } catch {
            break;
        }
    }
}

/**
 * Delete local raw & validated copies of a single photo ONLY when Drive sync succeeded
 * (i.e. a real Google Drive URL is confirmed). Never touches unconfirmed/failed files.
 */
async function deleteSyncedPhotoLocalFiles({
    row,
    driveSyncFolder = '',
    validatedRootDir = '',
} = {}) {
    if (!row || !String(row.driveUrl || '').trim()) {
        return { deletedRaw: false, deletedValidated: false, deletedCount: 0 };
    }

    let deletedRaw = false;
    let deletedValidated = false;
    const dirsToPrune = [];

    const rawPath = String(row.filePath || '').trim();
    const valPath = String(row.validatedFilePath || '').trim();
    const seen = new Set();

    const tryDelete = async (targetPath, rootDir) => {
        if (!targetPath) return false;
        const resolved = path.resolve(targetPath);
        if (seen.has(resolved.toLowerCase())) return false;
        seen.add(resolved.toLowerCase());
        if (!fs.existsSync(resolved)) return false;
        if (rootDir && !isStrictlyInside(resolved, rootDir)) return false;
        await fsp.rm(resolved, { force: true });
        dirsToPrune.push({ dir: path.dirname(resolved), root: rootDir });
        return true;
    };

    if (rawPath) {
        try {
            deletedRaw = await tryDelete(rawPath, driveSyncFolder || undefined);
        } catch {
            // Leave untouched if file removal fails (e.g. locked by Drive client)
        }
    }
    if (valPath && (!rawPath || path.resolve(valPath).toLowerCase() !== path.resolve(rawPath).toLowerCase())) {
        try {
            deletedValidated = await tryDelete(valPath, validatedRootDir || driveSyncFolder || undefined);
        } catch {
            // Leave untouched if file removal fails
        }
    }

    for (const item of dirsToPrune) {
        await pruneEmptyDir(item.dir, item.root);
    }

    return {
        deletedRaw,
        deletedValidated,
        deletedCount: (deletedRaw ? 1 : 0) + (deletedValidated ? 1 : 0),
    };
}

/**
 * Delete local KDMP collage files (master `collages/` + `validated/<FOLDER>/_combined_<nik>.jpg`)
 * after confirmed Google Drive upload.
 */
async function deleteSyncedCollageLocalFiles({
    localPath = '',
    folderCollagePath = '',
    driveSyncFolder = '',
    validatedRootDir = '',
} = {}) {
    let deletedCount = 0;
    const dirsToPrune = [];
    const seen = new Set();

    const tryDelete = async (targetPath, rootDir) => {
        if (!targetPath) return false;
        const resolved = path.resolve(targetPath);
        if (seen.has(resolved.toLowerCase())) return false;
        seen.add(resolved.toLowerCase());
        if (!fs.existsSync(resolved)) return false;
        if (rootDir && !isStrictlyInside(resolved, rootDir)) return false;
        await fsp.rm(resolved, { force: true });
        dirsToPrune.push({ dir: path.dirname(resolved), root: rootDir });
        return true;
    };

    if (localPath) {
        try {
            if (await tryDelete(localPath, driveSyncFolder || undefined)) deletedCount += 1;
        } catch {
            // Non-fatal
        }
    }
    if (folderCollagePath) {
        try {
            if (await tryDelete(folderCollagePath, validatedRootDir || driveSyncFolder || undefined)) {
                deletedCount += 1;
            }
        } catch {
            // Non-fatal
        }
    }

    for (const item of dirsToPrune) {
        await pruneEmptyDir(item.dir, item.root);
    }

    return { deletedCount };
}

module.exports = {
    pruneEmptyDir,
    deleteSyncedPhotoLocalFiles,
    deleteSyncedCollageLocalFiles,
};
