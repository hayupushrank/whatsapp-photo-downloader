const fsp = require('fs/promises');
const path = require('path');

/**
 * Local Google Drive for Desktop Sync Uploader.
 * Writes photos and manifest.json atomically (.part/.tmp -> fsync -> rename)
 * into a local folder synced by Google Drive for Desktop so Drive handles
 * OAuth, chunking, offline queueing, and upload retries automatically.
 */
class LocalDriveSyncUploader {
    constructor(syncRootDir) {
        const raw = typeof syncRootDir === 'string' ? syncRootDir.trim() : '';
        this.mode = 'local-sync';
        this.syncRootDir = raw ? path.resolve(raw) : '';
    }

    getOutputPath(folderName = '') {
        if (!this.syncRootDir) return '';
        return folderName ? path.join(this.syncRootDir, folderName) : this.syncRootDir;
    }

    async verifyDestination() {
        if (!this.syncRootDir) {
            throw new Error('Google Drive Sync Folder path is empty. Set it in Settings.');
        }

        await fsp.mkdir(this.syncRootDir, { recursive: true });
        const probeFile = path.join(this.syncRootDir, `.wa-batcher-write-test-${Date.now()}.tmp`);
        try {
            await fsp.writeFile(probeFile, 'ok', 'utf8');
            await fsp.unlink(probeFile);
        } catch (err) {
            throw new Error(
                `Cannot write to Google Drive Sync Folder "${this.syncRootDir}". ` +
                `Make sure Google Drive for Desktop is mounted and writable. (${err.message})`
            );
        }

        return {
            ok: true,
            path: this.syncRootDir,
            message: `Local Drive sync folder ready: ${this.syncRootDir}`,
        };
    }

    async ensureBatchFolder(folderName) {
        if (!this.syncRootDir) {
            throw new Error('Google Drive Sync Folder path is empty. Set it in Settings.');
        }
        const dirPath = this.getOutputPath(folderName);
        await fsp.mkdir(dirPath, { recursive: true });
        return dirPath;
    }

    /**
     * Atomic write (.part -> fsync -> rename) so Google Drive for Desktop never syncs
     * a half-written image file.
     */
    async savePhoto({ folderName, filename, buffer }) {
        const dirPath = await this.ensureBatchFolder(folderName);
        const finalPath = path.join(dirPath, filename);
        const partPath = path.join(dirPath, `.${filename}.part`);

        const handle = await fsp.open(partPath, 'w');
        try {
            await handle.writeFile(buffer);
            await handle.sync();
        } finally {
            await handle.close();
        }

        await fsp.rename(partPath, finalPath);
        return {
            destinationPath: finalPath,
            bytes: buffer.length,
        };
    }

    /**
     * Atomic write for manifest.json inside each batch folder.
     */
    async writeManifest(folderName, manifestObject) {
        const dirPath = await this.ensureBatchFolder(folderName);
        const finalPath = path.join(dirPath, 'manifest.json');
        const tempPath = path.join(dirPath, '.manifest.json.tmp');
        const payload = JSON.stringify(manifestObject, null, 2);

        const handle = await fsp.open(tempPath, 'w');
        try {
            await handle.writeFile(payload, 'utf8');
            await handle.sync();
        } finally {
            await handle.close();
        }

        await fsp.rename(tempPath, finalPath);
        return { destinationPath: finalPath };
    }
}

function createDriveUploader(settings) {
    return new LocalDriveSyncUploader(settings?.driveSyncFolder);
}

module.exports = {
    createDriveUploader,
    LocalDriveSyncUploader,
};
