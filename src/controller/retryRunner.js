const path = require('path');

const { resolveGroupOutputFolder } = require('../services/batcher');
const { randomBetween, interruptibleSleep } = require('../whatsapp/parsers');
const { downloadPhotoQueue } = require('./historyScanner');
const { processSinglePhotoMessage } = require('./mediaProcessor');

/**
 * Retry failed items from the Retry Queue (all retryable items or a specific retry id).
 */
async function retryFailed(controller, specificId = null) {
    if (controller.isRetrying) {
        return { ok: false, message: 'A retry pass is already running.' };
    }

    const queue = controller.storage.getRetryQueue();
    const targets = specificId
        ? queue.filter((i) => i.id === specificId)
        : queue.filter((i) => i.status !== 'Permanent' && i.retryable !== false);
    const skippedPermanent = specificId ? 0 : queue.length - targets.length;
    if (targets.length === 0) {
        return {
            ok: true,
            retried: 0,
            succeeded: 0,
            skippedPermanent,
            message:
                skippedPermanent > 0
                    ? `All ${skippedPermanent} item(s) reached max retries (marked Permanent). Retry individually or click Clear Permanent.`
                    : 'Retry queue is empty.',
        };
    }

    const settings = controller.storage.getSettings();
    const allGroups = settings.groups || [];
    const fallbackGroup = controller.storage.getEnabledGroups()[0] || allGroups[0] || null;
    if (!fallbackGroup && !settings.groupName) {
        throw new Error('Configure at least one WhatsApp Group in Settings before retrying.');
    }

    controller.isRetrying = true;
    controller.emitLog('info', `Retrying ${targets.length} failed item(s)...`);
    controller.broadcastState();

    let succeeded = 0;

    try {
        if (!controller.extractor.isOpen()) {
            await controller.extractor.launch({
                shouldInterrupt: () => controller.stopRequested,
                browserChannel: settings.browserChannel,
            });
            const loggedIn = await controller.extractor.waitForLogin(() => controller.stopRequested);
            if (!loggedIn) throw new Error('WhatsApp Web login was interrupted.');
        }

        for (const item of targets) {
            if (controller.stopRequested) break;

            const targetGroupName = item.groupName || (fallbackGroup ? fallbackGroup.name : settings.groupName);
            const matchingGroup = allGroups.find(
                (g) => g.name.toLowerCase() === String(targetGroupName || '').toLowerCase()
            );
            const itemOutputRoot = matchingGroup
                ? resolveGroupOutputFolder(matchingGroup, settings.driveSyncFolder)
                : path.resolve(settings.driveSyncFolder);
            const uploader = controller.uploaderFactory({
                ...settings,
                driveSyncFolder: itemOutputRoot,
            });
            await uploader.verifyDestination();
            await controller.extractor.openGroup(targetGroupName, () => controller.stopRequested);

            if (item.kind === 'album' && typeof controller.extractor.extractAlbumPhotos === 'function') {
                const albumId = item.albumId || item.messageId;
                const beforeFailed = controller.storage.getRetryQueue().length;
                await downloadPhotoQueue(
                    controller,
                    [
                        {
                            kind: 'album',
                            messageId: albumId,
                            albumId,
                            sender: item.sender,
                            senderNumber: item.senderNumber,
                            timestamp: item.timestamp,
                            caption: item.caption,
                            estimatedCount: item.estimatedCount || 1,
                            estimatedRemaining: Math.max(
                                1,
                                (item.estimatedCount || 1) - controller.storage.countProcessedForAlbum(albumId)
                            ),
                            plusOverlayCount: item.plusOverlayCount || 0,
                        },
                    ],
                    uploader,
                    settings,
                    {
                        preferredDirection: 'up',
                        groupName: targetGroupName,
                        outputRoot: itemOutputRoot,
                    }
                );

                if (controller.storage.isAlbumCompleted(albumId)) {
                    await controller.storage.removeRetryItem(item.id);
                    succeeded += 1;
                } else if (
                    controller.storage.getRetryQueue().length === beforeFailed &&
                    controller.progress.savedCount + controller.progress.duplicateCount > 0 &&
                    controller.progress.failedCount === 0
                ) {
                    await controller.storage.removeRetryItem(item.id);
                    succeeded += 1;
                }
            } else {
                const result = await processSinglePhotoMessage(
                    controller,
                    {
                        messageId: item.messageId,
                        groupName: targetGroupName,
                        sender: item.sender,
                        senderNumber: item.senderNumber,
                        timestamp: item.timestamp,
                        caption: item.caption,
                    },
                    uploader,
                    settings,
                    () => controller.stopRequested,
                    {
                        preferredDirection: 'up',
                        groupName: targetGroupName,
                        outputRoot: itemOutputRoot,
                    }
                );

                if (result.ok) {
                    await controller.storage.removeRetryItem(item.id);
                    if (result.batchId) {
                        await controller.storage.setBatchStatus(result.batchId, 'Done');
                    }
                    succeeded += 1;
                }
            }

            const waitMs = randomBetween(settings.saveDelayMinMs, settings.saveDelayMaxMs);
            await interruptibleSleep(waitMs, () => controller.stopRequested);
        }

        controller.emitLog(
            succeeded === targets.length ? 'success' : 'warn',
            `Retry finished: ${succeeded}/${targets.length} item(s) recovered.`
        );
        return { ok: true, retried: targets.length, succeeded };
    } finally {
        controller.isRetrying = false;
        await controller.storage.flush();
        controller.broadcastState();
    }
}

module.exports = { retryFailed };
