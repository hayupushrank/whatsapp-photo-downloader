const { getDevConfig } = require('../config/devConfig');
const { computeFolderSopChecklist } = require('../services/sopCriteria');

/**
 * Build a dashboard/SSE snapshot in a single O(batches + photos) pass without
 * allocating full `Object.keys()` arrays or running redundant `.filter()` loops.
 */
function buildWatcherSnapshot(storage) {
    const devCfg = getDevConfig();
    const maxLogs = Math.max(50, Number(devCfg.maxSnapshotLogs) || 250);
    const photosByValidatedFolder = new Map();

    const batches = storage.state.batches.map((b) => {
        const photos = Array.isArray(b.photos) ? b.photos : [];
        let exportedCount = 0;
        let driveUrlCount = 0;
        let validatedCount = 0;
        let needsReviewCount = 0;
        let rejectedCount = 0;

        for (let i = 0; i < photos.length; i += 1) {
            const p = photos[i];
            if (!p) continue;
            if (p.sheetExportedAt) exportedCount += 1;
            if (p.driveUrl) driveUrlCount += 1;
            const vs = p.validationStatus;
            if (vs === 'validated') validatedCount += 1;
            else if (vs === 'needs_review') needsReviewCount += 1;
            else if (vs === 'rejected') rejectedCount += 1;

            if (p.validatedFolder) {
                let list = photosByValidatedFolder.get(p.validatedFolder);
                if (!list) {
                    list = [];
                    photosByValidatedFolder.set(p.validatedFolder, list);
                }
                list.push(p);
            }
        }

        const checklist = computeFolderSopChecklist(photos);
        return {
            batchId: b.batchId,
            folderName: b.folderName,
            groupName: b.groupName || '',
            outputRoot: b.outputRoot || null,
            sender: b.sender,
            anchorKey: b.anchorKey,
            photoCount: b.photoCount,
            exportedCount,
            driveUrlCount,
            validatedCount,
            needsReviewCount,
            rejectedCount,
            sopCompletedRequired: checklist.completedRequired,
            sopTotalRequired: checklist.totalRequiredCategories,
            sopCompletedPhotos: checklist.completedRequiredPhotos,
            sopTotalRequiredPhotos: checklist.totalRequiredPhotos,
            sopDocWarningsCount: checklist.docAuditWarnings.length,
            firstTimestamp: b.firstTimestamp,
            lastTimestamp: b.lastTimestamp,
            status: b.status,
        };
    });

    const validatedFolders = storage.getValidatedFolderSummaries().map((vf) => {
        if (vf.status !== 'validated') return vf;
        const folderPhotos = photosByValidatedFolder.get(vf.folderName) || [];
        const checklist = computeFolderSopChecklist(folderPhotos);
        return {
            ...vf,
            sopCompletedRequired: checklist.completedRequired,
            sopTotalRequired: checklist.totalRequiredCategories,
            sopCompletedPhotos: checklist.completedRequiredPhotos,
            sopTotalRequiredPhotos: checklist.totalRequiredPhotos,
            sopDocWarningsCount: checklist.docAuditWarnings.length,
        };
    });

    return {
        settings: storage.getSettings(),
        batches,
        validatedFolders,
        retryQueue: storage.state.retryQueue,
        logs: storage.state.logs.slice(-maxLogs),
        stats: {
            ...storage.state.stats,
            knownHashes: storage.getAllHashesCount(),
            knownProcessedMessages: storage.getProcessedMessagesCount(),
        },
        updatedAt: storage.state.updatedAt,
    };
}

module.exports = {
    buildWatcherSnapshot,
};
