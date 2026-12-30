const {
    extractAnchorCode,
    resolveGroupOutputFolder,
} = require('../services/batcher');
const { syncWhatsAppBatchPhotosToKdmp } = require('../storage/kdmpQueries');
const { resolveEffectiveDateRange } = require('../storage/defaults');
const {
    evaluateDateRange,
    randomBetween,
    interruptibleSleep,
} = require('../whatsapp/parsers');

function formatDateRangeLabel(range) {
    if (!range || (!range.dateFrom && !range.dateTo)) return '';
    if (range.dateFrom && range.dateTo) return `${range.dateFrom} → ${range.dateTo}`;
    if (range.dateFrom) return `from ${range.dateFrom}`;
    return `until ${range.dateTo}`;
}
const {
    getMessageKey,
    saveExtractedPhoto,
    processSinglePhotoMessage,
} = require('./mediaProcessor');

function createInitialProgress() {
    return {
        phase: 'idle', // 'idle' | 'scanning' | 'confirming' | 'downloading' | 'monitoring'
        currentGroup: null,
        groupIndex: 0,
        totalGroups: 0,
        scannedTotal: 0,
        alreadyDownloaded: 0,
        matchedCount: 0,
        totalToDownload: 0,
        completed: 0,
        savedCount: 0,
        duplicateCount: 0,
        failedCount: 0,
        percent: 0,
        scrollSteps: 0,
        currentLabel: '',
    };
}

/**
 * Download a counted queue of photo & album items in chronological order (oldest -> latest),
 * reconciling hidden +N album totals as albums open, updating `controller.progress` after every photo,
 * and supporting in-place Pause/Resume.
 */
async function downloadPhotoQueue(controller, pendingItems, uploader, settings, meta = {}) {
    const groupName = meta.groupName || settings.groupName || '';
    const outputRoot =
        meta.outputRoot ||
        (uploader && typeof uploader.getOutputPath === 'function'
            ? uploader.getOutputPath()
            : settings.driveSyncFolder);
    const groupIndex = meta.groupIndex || 1;
    const totalGroups = meta.totalGroups || 1;
    const initialTotal = pendingItems.reduce(
        (sum, item) => sum + Math.max(1, Number(item.estimatedRemaining || item.estimatedCount || 1)),
        0
    );
    const preferredDirection = meta.preferredDirection || 'down';
    const touchedBatchIds = new Set();

    const recomputePercent = () => {
        const denom = Math.max(1, controller.progress.totalToDownload);
        controller.progress.percent = Math.min(100, Math.round((controller.progress.completed / denom) * 100));
    };

    controller.progress = {
        phase: 'downloading',
        currentGroup: groupName,
        groupIndex,
        totalGroups,
        scannedTotal: meta.scannedTotal ?? initialTotal,
        alreadyDownloaded: meta.alreadyDownloaded ?? 0,
        totalToDownload: initialTotal,
        completed: 0,
        savedCount: 0,
        duplicateCount: 0,
        failedCount: 0,
        percent: 0,
        scrollSteps: meta.scrollSteps ?? 0,
        currentLabel: `Preparing to download ${initialTotal} photo(s) from "${groupName}" (oldest → latest)...`,
    };
    controller.statusDetail = controller.progress.currentLabel;
    controller.broadcastState();

    for (let idx = 0; idx < pendingItems.length; idx += 1) {
        if (controller.stopRequested) break;
        if (await controller._waitIfPaused()) break;

        const item = pendingItems[idx];

        // Hidden +N Album Extraction
        if (item.kind === 'album' && typeof controller.extractor.extractAlbumPhotos === 'function') {
            const albumId = item.albumId || item.messageId;
            const estimatedForAlbum = Math.max(1, Number(item.estimatedRemaining || item.estimatedCount || 1));
            let albumReconciled = false;

            controller.progress.currentLabel = `Opening album from ${item.senderNumber || item.sender || 'UnknownSender'} (~${estimatedForAlbum} photo(s))...`;
            controller.statusDetail = controller.progress.currentLabel;
            controller.broadcastState();

            try {
                const albumRes = await controller.extractor.extractAlbumPhotos(item, {
                    isItemDownloaded: (itemKey) => controller.storage.hasProcessedMessage(itemKey),
                    preferredDirection,
                    shouldInterrupt: () => controller.stopRequested || controller.pauseRequested,
                    onAlbumOpened: ({ totalPhotos, remainingPhotos, skippedVideos }) => {
                        if (!albumReconciled) {
                            albumReconciled = true;
                            const delta = remainingPhotos - estimatedForAlbum;
                            controller.progress.totalToDownload = Math.max(
                                controller.progress.completed,
                                controller.progress.totalToDownload + delta
                            );
                            controller.progress.scannedTotal = Math.max(
                                controller.progress.totalToDownload + controller.progress.alreadyDownloaded,
                                controller.progress.scannedTotal + delta
                            );
                            recomputePercent();
                            const videoNote = skippedVideos > 0 ? `, skipped ${skippedVideos} video(s)` : '';
                            controller.emitLog(
                                'info',
                                `Album opened: ${totalPhotos} photo(s) total (${remainingPhotos} remaining${videoNote}).`
                            );
                            controller.broadcastState();
                        }
                    },
                    onItemExtracted: async (photoPayload) => {
                        if (controller.stopRequested) return;
                        if (await controller._waitIfPaused()) return;

                        const perPhotoCaption = photoPayload.caption || '';
                        const perPhotoHasMatch = Boolean(
                            perPhotoCaption && extractAnchorCode(perPhotoCaption, settings.captionRegex)
                        );
                        const effectiveCaption = perPhotoHasMatch
                            ? perPhotoCaption
                            : item.caption || perPhotoCaption;

                        const result = await saveExtractedPhoto(controller, {
                            msg: {
                                messageId: photoPayload.itemKey,
                                sender: photoPayload.sender || item.sender,
                                senderNumber: photoPayload.senderNumber || item.senderNumber,
                                timestamp: photoPayload.timestamp || item.timestamp,
                                caption: effectiveCaption,
                            },
                            extracted: photoPayload,
                            uploader,
                            settings,
                            groupName,
                            outputRoot,
                            albumId,
                        });

                        if (result.batchId) {
                            touchedBatchIds.add(result.batchId);
                        }

                        controller.progress.completed += 1;
                        if (result.ok && result.duplicate) {
                            controller.progress.duplicateCount += 1;
                        } else if (result.ok && result.saved) {
                            controller.progress.savedCount += 1;
                        } else if (!result.ok) {
                            controller.progress.failedCount += 1;
                        }
                        if (controller.progress.completed > controller.progress.totalToDownload) {
                            controller.progress.totalToDownload = controller.progress.completed;
                        }
                        recomputePercent();
                        controller.progress.currentLabel = `Downloading ${controller.progress.completed} of ${controller.progress.totalToDownload} · ${item.senderNumber || item.sender || 'UnknownSender'} (album)`;
                        controller.statusDetail = controller.progress.currentLabel;
                        controller.broadcastState();

                        await controller.storage.upsertAlbumProgress(albumId, {
                            totalPhotos: photoPayload.total || item.estimatedCount,
                            downloadedCount: controller.storage.countProcessedForAlbum(albumId),
                            completed: false,
                        });

                        if (result.saved && !controller.stopRequested && !controller.pauseRequested) {
                            const saveWait = randomBetween(settings.saveDelayMinMs, settings.saveDelayMaxMs);
                            await interruptibleSleep(saveWait, () => controller.stopRequested || controller.pauseRequested);
                        }
                    },
                    onItemError: async (errPayload) => {
                        await controller.storage.enqueueRetry({
                            messageId: errPayload.itemKey,
                            groupName,
                            sender: errPayload.sender || item.sender,
                            senderNumber: errPayload.senderNumber || item.senderNumber,
                            timestamp: errPayload.timestamp || item.timestamp,
                            caption: errPayload.caption || item.caption || '',
                            error: errPayload.error ? errPayload.error.message : 'Album item extraction failed',
                        });
                        controller.progress.completed += 1;
                        controller.progress.failedCount += 1;
                        recomputePercent();
                        controller.emitLog(
                            'error',
                            `Failed album item (${errPayload.itemKey}): ${errPayload.error?.message || 'Unknown error'} — added to Retry Queue.`
                        );
                        controller.broadcastState();
                    },
                });

                if (!albumRes.interrupted && albumRes.totalPhotos <= 0) {
                    await controller.storage.enqueueRetry({
                        kind: 'album',
                        messageId: albumId,
                        albumId,
                        groupName,
                        sender: item.sender,
                        senderNumber: item.senderNumber,
                        timestamp: item.timestamp,
                        caption: item.caption || '',
                        estimatedCount: item.estimatedCount || estimatedForAlbum,
                        plusOverlayCount: item.plusOverlayCount || 0,
                        error: 'Album opened with 0 photos detected (skipped marking completed).',
                    });
                    controller.progress.failedCount += 1;
                    if (!albumReconciled) {
                        controller.progress.totalToDownload = Math.max(
                            controller.progress.completed + 1,
                            controller.progress.totalToDownload - (estimatedForAlbum - 1)
                        );
                    }
                    controller.progress.completed = Math.min(
                        controller.progress.totalToDownload,
                        controller.progress.completed + 1
                    );
                    recomputePercent();
                    controller.emitLog(
                        'error',
                        `Album from ${item.senderNumber || item.sender} (${albumId}) yielded 0 photos — added to Retry Queue (not marked completed).`
                    );
                    controller.broadcastState();
                } else if (!albumRes.interrupted && !albumRes.hadErrors && albumRes.totalPhotos > 0) {
                    await controller.storage.upsertAlbumProgress(albumId, {
                        totalPhotos: albumRes.totalPhotos,
                        downloadedCount: controller.storage.countProcessedForAlbum(albumId),
                        completed: true,
                    });
                }
            } catch (err) {
                await controller.storage.enqueueRetry({
                    kind: 'album',
                    messageId: albumId,
                    albumId,
                    groupName,
                    sender: item.sender,
                    senderNumber: item.senderNumber,
                    timestamp: item.timestamp,
                    caption: item.caption || '',
                    estimatedCount: item.estimatedCount || estimatedForAlbum,
                    plusOverlayCount: item.plusOverlayCount || 0,
                    error: err.message,
                });
                controller.progress.failedCount += 1;
                controller.progress.completed = Math.min(
                    controller.progress.totalToDownload,
                    controller.progress.completed + 1
                );
                recomputePercent();
                controller.emitLog(
                    'error',
                    `Failed to open album from ${item.senderNumber || item.sender} (${albumId}): ${err.message} — added to Retry Queue.`
                );
                controller.broadcastState();
            }

            continue;
        }

        // Regular Single Photo Extraction
        controller.progress.currentLabel = `Downloading ${controller.progress.completed + 1} of ${controller.progress.totalToDownload} · ${item.senderNumber || item.sender || 'UnknownSender'}`;
        controller.statusDetail = controller.progress.currentLabel;
        controller.broadcastState();

        const result = await processSinglePhotoMessage(
            controller,
            item,
            uploader,
            settings,
            () => controller.stopRequested,
            { preferredDirection, groupName, outputRoot }
        );

        if (result.batchId) {
            touchedBatchIds.add(result.batchId);
        }

        controller.progress.completed += 1;
        if (result.ok && result.duplicate) {
            controller.progress.duplicateCount += 1;
        } else if (result.ok && result.saved) {
            controller.progress.savedCount += 1;
        } else if (!result.ok) {
            controller.progress.failedCount += 1;
        }
        recomputePercent();
        controller.broadcastState();

        if (result.saved && idx < pendingItems.length - 1 && !controller.stopRequested && !controller.pauseRequested) {
            const saveWait = randomBetween(settings.saveDelayMinMs, settings.saveDelayMaxMs);
            controller.statusDetail = `Saved ${result.filename} (${controller.progress.completed}/${controller.progress.totalToDownload}) — pacing ${saveWait} ms...`;
            controller.broadcastState();
            await interruptibleSleep(saveWait, () => controller.stopRequested || controller.pauseRequested);
        }
    }

    // Finalize batch status from 'Saving' -> 'Done' (unless already 'Partial/Error')
    for (const batchId of touchedBatchIds) {
        const batch = controller.storage.getBatchById(batchId);
        if (batch && batch.status === 'Saving') {
            await controller.storage.setBatchStatus(batchId, 'Done');
        }
    }

    // Run optional auto-validation BEFORE syncing to KDMP so kdmp_photos gets post-validation paths/statuses (no race)
    if (
        settings.validation?.autoValidateOnDownload &&
        touchedBatchIds.size > 0 &&
        !controller.stopRequested &&
        !controller.validationProgress.running
    ) {
        try {
            await controller.validatePhotos({ batchIds: Array.from(touchedBatchIds) });
        } catch (err) {
            controller.emitLog('error', `Auto-validation error: ${err.message}`);
        }
    }

    const touchedBatches = [];
    for (const batchId of touchedBatchIds) {
        const refreshed = controller.storage.getBatchById(batchId);
        if (refreshed) touchedBatches.push(refreshed);
    }

    // Automatically index newly downloaded WhatsApp batches into the KDMP datatable
    if (touchedBatches.length > 0 && controller.storage.db) {
        try {
            const syncRes = syncWhatsAppBatchPhotosToKdmp(
                controller.storage.db,
                touchedBatches,
                settings.driveSyncFolder
            );
            if (syncRes.indexedPhotos > 0 || syncRes.createdSites > 0) {
                controller.emitLog(
                    'info',
                    `Auto-synced ${syncRes.indexedPhotos} new WhatsApp photo(s) to KDMP List (${syncRes.createdSites} new site(s)).`,
                    null,
                    { module: 'storage' }
                );
                if (typeof controller.notifyKdmpUpdated === 'function') {
                    controller.notifyKdmpUpdated({
                        source: 'whatsapp',
                        indexedPhotos: syncRes.indexedPhotos,
                        createdSites: syncRes.createdSites,
                    });
                }
            }
            if (Array.isArray(syncRes.unmatchedBatches) && syncRes.unmatchedBatches.length > 0) {
                const unlinkedPhotos = syncRes.unmatchedBatches.reduce(
                    (sum, b) => sum + (Number(b.photoCount) || 0),
                    0
                );
                controller.emitLog(
                    'warn',
                    `${syncRes.unmatchedBatches.length} newly downloaded batch(es) (${unlinkedPhotos} photo(s)) had no caption/location and stayed unlinked in KDMP List.`,
                    null,
                    { module: 'storage' }
                );
            }
        } catch (err) {
            controller.emitLog('warn', `Auto-sync to KDMP List skipped: ${err.message}`, null, {
                module: 'storage',
            });
        }
    }

    await controller.storage.flush();
    controller.broadcastState();
}

/**
 * Phase 1: Scan all photos from previous history to the latest and count undownloaded items.
 * Phase 2: Download all undownloaded photos chronologically (oldest -> latest) with live progress.
 */
async function runHistoryScanAndDownload(controller, uploader, settings, shouldInterrupt, groupCtx = {}) {
    const groupName = groupCtx.groupName || settings.groupName || '';
    const outputRoot =
        groupCtx.outputRoot ||
        (uploader && typeof uploader.getOutputPath === 'function'
            ? uploader.getOutputPath()
            : settings.driveSyncFolder);
    const groupIndex = groupCtx.groupIndex || 1;
    const totalGroups = groupCtx.totalGroups || 1;
    const dateRange =
        groupCtx.dateRange || resolveEffectiveDateRange(groupCtx.group || null, settings);
    const rangeLabel = formatDateRangeLabel(dateRange);
    const rangeLogSuffix = rangeLabel ? ` (date range: ${rangeLabel})` : '';
    const maxSteps =
        settings.scanFullHistory !== false
            ? 5000
            : Math.max(1, Number(settings.maxScrollStepsPerPass) || 8);

    controller.progress = {
        ...createInitialProgress(),
        phase: 'scanning',
        currentGroup: groupName,
        groupIndex,
        totalGroups,
        currentLabel: `Scanning chat history of "${groupName}"${rangeLogSuffix} to count undownloaded photos...`,
    };
    controller.statusDetail = controller.progress.currentLabel;
    controller.emitLog(
        'info',
        `Scanning group "${groupName}" from previous history to latest${rangeLogSuffix}...`
    );
    controller.broadcastState();

    const scanResult = await controller.extractor.scanFullGroupHistory({
        isAlreadyDownloaded: (id) => controller.storage.hasProcessedMessage(id),
        isAlbumCompleted: (albumId) => controller.storage.isAlbumCompleted(albumId),
        getAlbumDownloadedCount: (albumId) => controller.storage.countProcessedForAlbum(albumId),
        mediaFilters: settings.mediaFilters,
        dateRange,
        onProgress: ({ scannedTotal, alreadyDownloaded, pendingCount, skippedOutOfRangeCount = 0, scrollSteps }) => {
            const skipNote = skippedOutOfRangeCount > 0 ? `, ${skippedOutOfRangeCount} outside range` : '';
            controller.progress = {
                ...controller.progress,
                phase: 'scanning',
                currentGroup: groupName,
                groupIndex,
                totalGroups,
                scannedTotal,
                alreadyDownloaded,
                matchedCount: pendingCount,
                totalToDownload: pendingCount,
                scrollSteps,
                percent: 0,
                currentLabel: `Scanning "${groupName}" (${groupIndex}/${totalGroups}, step ${scrollSteps}) — found ${scannedTotal} photo(s): ${pendingCount} not downloaded yet, ${alreadyDownloaded} already saved${skipNote}`,
            };
            controller.statusDetail = controller.progress.currentLabel;
            controller.broadcastState();
        },
        shouldInterrupt,
        shouldFinishEarly: () => Boolean(controller.finishScanRequested),
        scrollDelayMinMs: settings.scrollDelayMinMs,
        scrollDelayMaxMs: settings.scrollDelayMaxMs,
        maxSteps,
    });

    if (scanResult.interrupted || controller.stopRequested || controller.pauseRequested) {
        return false;
    }

    const pendingPhotos = scanResult.pendingPhotos || [];
    const skippedOutOfRange = Number(scanResult.skippedOutOfRangeCount) || 0;
    const estimatedPendingTotal =
        scanResult.estimatedPendingPhotos ??
        pendingPhotos.reduce(
            (sum, item) => sum + Math.max(1, Number(item.estimatedRemaining || item.estimatedCount || 1)),
            0
        );

    const outOfRangeNote =
        skippedOutOfRange > 0 ? `, ${skippedOutOfRange} skipped outside date range` : '';
    const earlyStopNote = scanResult.stoppedEarlyByDate
        ? ` (stopped early past ${dateRange.dateFrom})`
        : '';

    controller.emitLog(
        'info',
        `History scan complete (${scanResult.scrollSteps} scroll step(s))${earlyStopNote}: ${scanResult.scannedTotal} total photo(s) found — ${estimatedPendingTotal} to download, ${scanResult.alreadyDownloadedCount} already downloaded${outOfRangeNote}.`
    );

    if (pendingPhotos.length === 0) {
        controller.progress = {
            ...createInitialProgress(),
            phase: 'monitoring',
            currentGroup: groupName,
            groupIndex,
            totalGroups,
            scannedTotal: scanResult.scannedTotal,
            alreadyDownloaded: scanResult.alreadyDownloadedCount,
            totalToDownload: 0,
            completed: 0,
            percent: 100,
            scrollSteps: scanResult.scrollSteps,
            currentLabel: rangeLabel
                ? `No undownloaded photos in "${groupName}" for ${rangeLabel} (${skippedOutOfRange} outside range).`
                : `All ${scanResult.scannedTotal} photo(s) in "${groupName}" are already downloaded.`,
        };
        controller.statusDetail = controller.progress.currentLabel;
        controller.broadcastState();
        return true;
    }

    let itemsToDownload = pendingPhotos;
    const wasFinishedEarly = Boolean(scanResult.finishedEarly || controller.finishScanRequested);
    controller.finishScanRequested = false;
    if (
        !groupCtx.skipConfirm &&
        !controller._initialHistoryConfirmDone &&
        typeof controller.awaitScanConfirmation === 'function'
    ) {
        const decision = await controller.awaitScanConfirmation(pendingPhotos, {
            mode: 'history',
            groupName,
            scannedTotal: scanResult.scannedTotal,
            alreadyDownloaded: scanResult.alreadyDownloadedCount,
            skippedOutOfRange,
        });
        if (controller.stopRequested) return false;
        // Prompt only once per Start session (until Stopped & restarted)
        controller._initialHistoryConfirmDone = true;
        if (!decision || !decision.confirmed || !decision.selectedItems?.length) {
            controller.progress = {
                ...createInitialProgress(),
                phase: 'monitoring',
                currentGroup: groupName,
                groupIndex,
                totalGroups,
                scannedTotal: scanResult.scannedTotal,
                alreadyDownloaded: scanResult.alreadyDownloadedCount,
                totalToDownload: 0,
                completed: 0,
                percent: 100,
                scrollSteps: scanResult.scrollSteps,
                currentLabel: wasFinishedEarly
                    ? `Stopped scan early and skipped download for "${groupName}".`
                    : `Skipped download for "${groupName}" (${estimatedPendingTotal} matched photo(s) left undownloaded). Monitoring for new photos.`,
            };
            controller.statusDetail = controller.progress.currentLabel;
            controller.broadcastState();
            return true;
        }
        itemsToDownload = decision.selectedItems;
    }

    await downloadPhotoQueue(controller, itemsToDownload, uploader, settings, {
        groupName,
        outputRoot,
        groupIndex,
        totalGroups,
        scannedTotal: scanResult.scannedTotal,
        alreadyDownloaded: scanResult.alreadyDownloadedCount,
        scrollSteps: scanResult.scrollSteps,
        preferredDirection: 'down',
    });

    if (controller.stopRequested) return false;

    controller.progress = {
        ...controller.progress,
        phase: 'monitoring',
        currentGroup: groupName,
        groupIndex,
        totalGroups,
        percent: 100,
        currentLabel: `History sync complete: ${controller.progress.completed}/${controller.progress.totalToDownload} processed (${controller.progress.savedCount} saved, ${controller.progress.duplicateCount} dup_, ${controller.progress.failedCount} failed)`,
    };
    controller.emitLog(
        'success',
        `${controller.progress.currentLabel}. Now monitoring bottom of chat for new photos.`
    );
    controller.broadcastState();
    return true;
}

/**
 * Main long-running watcher loop: launches browser, awaits WhatsApp login, rotates across
 * enabled groups (full-history pass once per group, then lightweight monitoring at bottom).
 */
async function runWatcherLoop(controller, runToken = controller._activeRunToken) {
    const isStale = () => runToken !== controller._activeRunToken;
    const shouldInterrupt = () => controller.stopRequested || controller.pauseRequested || isStale();

    try {
        const initialSettings = controller.storage.getSettings();
        await controller.extractor.launch({
            shouldInterrupt: () => controller.stopRequested || isStale(),
            browserChannel: initialSettings.browserChannel,
        });
        if (controller.stopRequested || isStale()) return;

        const loggedIn = await controller.extractor.waitForLogin(() => controller.stopRequested || isStale());
        if (!loggedIn || controller.stopRequested || isStale()) return;

        controller.state = 'Running';
        controller.statusDetail = 'WhatsApp Web connected — starting group rotation...';
        controller.broadcastState();

        while (!controller.stopRequested) {
            if (await controller._waitIfPaused()) break;

            await controller.reconcileWithDisk({ silent: false });
            const currentSettings = controller.storage.getSettings();
            const enabledGroups = controller.storage.getEnabledGroups();
            if (enabledGroups.length === 0) {
                controller.statusDetail = 'No enabled WhatsApp groups configured in Settings.';
                controller.broadcastState();
                await interruptibleSleep(currentSettings.pollIntervalMs, shouldInterrupt);
                continue;
            }

            if (controller.rescanRequested) {
                controller._historyDoneGroups.clear();
                controller.rescanRequested = false;
            }

            for (let gIdx = 0; gIdx < enabledGroups.length; gIdx += 1) {
                if (controller.stopRequested) break;
                if (await controller._waitIfPaused()) break;

                const group = enabledGroups[gIdx];
                const groupKey = group.name.trim().toLowerCase();
                const groupOutputRoot = resolveGroupOutputFolder(group, currentSettings.driveSyncFolder);
                const uploader = controller.uploaderFactory({
                    ...currentSettings,
                    driveSyncFolder: groupOutputRoot,
                });

                controller.progress.currentGroup = group.name;
                controller.progress.groupIndex = gIdx + 1;
                controller.progress.totalGroups = enabledGroups.length;

                await controller.extractor.openGroup(group.name, shouldInterrupt);
                if (controller.stopRequested || controller.pauseRequested) break;

                // PASS 1 (per group): Full History Scan -> Count -> Download All
                const effectiveDateRange = resolveEffectiveDateRange(group, currentSettings);
                if (!controller._historyDoneGroups.has(groupKey)) {
                    const completed = await runHistoryScanAndDownload(
                        controller,
                        uploader,
                        currentSettings,
                        shouldInterrupt,
                        {
                            group,
                            groupName: group.name,
                            outputRoot: groupOutputRoot,
                            groupIndex: gIdx + 1,
                            totalGroups: enabledGroups.length,
                            dateRange: effectiveDateRange,
                        }
                    );
                    if (controller.stopRequested || controller.pauseRequested) break;

                    if (completed) {
                        controller._historyDoneGroups.add(groupKey);
                        await controller.extractor.scrollToBottom();
                    }
                } else {
                    // PASS 2+: Gentle monitoring at the bottom for newly arrived photos & albums (still honors End/Start Date)
                    const visible = await controller.extractor.scanVisiblePhotoMessages(currentSettings.mediaFilters);
                    const pendingNew = [];
                    for (const msg of visible) {
                        const dateCheck = evaluateDateRange(msg.timestamp, effectiveDateRange, {
                            hasExplicitDate: msg.hasExplicitTimestamp !== false,
                        });
                        if (!dateCheck.match) continue;

                        if (msg.kind === 'album') {
                            const albumKey = msg.albumId || msg.messageId;
                            if (!controller.storage.isAlbumCompleted(albumKey)) {
                                const est = Math.max(1, Number(msg.estimatedCount) || 1);
                                const doneSoFar = Math.min(est, controller.storage.countProcessedForAlbum(albumKey));
                                pendingNew.push({
                                    ...msg,
                                    estimatedRemaining: Math.max(1, est - doneSoFar),
                                });
                            }
                        } else if (!controller.storage.hasProcessedMessage(getMessageKey(msg))) {
                            pendingNew.push({ ...msg, estimatedRemaining: 1 });
                        }
                    }

                    if (pendingNew.length > 0) {
                        const estNewPhotos = pendingNew.reduce(
                            (sum, item) => sum + Math.max(1, Number(item.estimatedRemaining || 1)),
                            0
                        );
                        controller.emitLog(
                            'info',
                            `[${group.name}] Found ~${estNewPhotos} new undownloaded photo(s). Starting download...`
                        );
                        await downloadPhotoQueue(controller, pendingNew, uploader, currentSettings, {
                            groupName: group.name,
                            outputRoot: groupOutputRoot,
                            groupIndex: gIdx + 1,
                            totalGroups: enabledGroups.length,
                            scannedTotal: visible.reduce(
                                (sum, m) =>
                                    sum + (m.kind === 'album' ? Math.max(1, Number(m.estimatedCount) || 1) : 1),
                                0
                            ),
                            alreadyDownloaded: 0,
                            preferredDirection: 'down',
                        });
                        if (controller.stopRequested) break;

                        controller.progress = {
                            ...controller.progress,
                            phase: 'monitoring',
                            currentGroup: group.name,
                            groupIndex: gIdx + 1,
                            totalGroups: enabledGroups.length,
                            percent: 100,
                            currentLabel: `[${group.name}] Synced ${controller.progress.completed}/${controller.progress.totalToDownload} new photo(s) · Monitoring`,
                        };
                    }
                }

                // Brief human-like delay before switching to the next group
                if (gIdx < enabledGroups.length - 1 && !controller.stopRequested && !controller.pauseRequested) {
                    const switchWait = randomBetween(
                        currentSettings.scrollDelayMinMs,
                        currentSettings.scrollDelayMaxMs
                    );
                    controller.statusDetail = `Finished pass on "${group.name}" — switching to next group in ${switchWait} ms...`;
                    controller.broadcastState();
                    await interruptibleSleep(switchWait, shouldInterrupt);
                }
            }

            if (controller.stopRequested || controller.pauseRequested) continue;

            controller.currentBatch = null;
            const groupSummary =
                enabledGroups.length === 1
                    ? `"${enabledGroups[0].name}"`
                    : `${enabledGroups.length} groups`;
            controller.statusDetail = `Monitoring ${groupSummary} — next check in ${Math.round(
                currentSettings.pollIntervalMs / 1000
            )}s`;
            controller.broadcastState();
            await controller.storage.flush();

            await interruptibleSleep(
                currentSettings.pollIntervalMs,
                () => controller.stopRequested || controller.pauseRequested || controller.rescanRequested
            );
        }
    } catch (err) {
        if (isStale()) return;
        controller.state = 'Error';
        controller.statusDetail = err.message;
        controller.emitLog('error', `Watcher stopped due to error: ${err.message}`);
        await controller.storage.flush();
        controller.broadcastState();
    } finally {
        if (isStale()) return;
        controller.currentBatch = null;
        if (controller.stopRequested) {
            await controller.storage.flush();
            await controller.extractor.close();
            controller.qrDataUrl = null;
            controller.qrUpdatedAt = null;
            controller.progress = createInitialProgress();
            controller.state = 'Idle';
            controller.statusDetail = 'Stopped cleanly';
            controller.broadcastState();
        }
    }
}

module.exports = {
    createInitialProgress,
    downloadPhotoQueue,
    runHistoryScanAndDownload,
    runWatcherLoop,
};
