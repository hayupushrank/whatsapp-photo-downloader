const { resolveGroupOutputFolder } = require('../services/batcher');
const { normalizeDateOnlyString } = require('../whatsapp/parsers');
const {
    parseCaptionQuery,
    filterPendingByCaption,
} = require('../whatsapp/captionMatcher');
const {
    createInitialProgress,
    downloadPhotoQueue,
} = require('./historyScanner');

/**
 * Execute a one-off on-demand WhatsApp history scan filtered by caption keywords / regex
 * (plus optional date range and companion album/burst inheritance), without mutating
 * saved settings or starting perpetual live monitoring.
 */
async function runDownloadByCaption(
    controller,
    {
        groupNames = [],
        query = '',
        matchMode = 'any',
        dateFrom = '',
        dateTo = '',
        includeCompanions = true,
    } = {},
    runToken = controller._activeRunToken
) {
    const isStale = () => runToken !== controller._activeRunToken;
    const shouldInterrupt = () => controller.stopRequested || controller.pauseRequested || isStale();

    const compiled = parseCaptionQuery({ query, matchMode });
    const normFrom = normalizeDateOnlyString(dateFrom, { strict: true, label: 'Start Date' });
    const normTo = normalizeDateOnlyString(dateTo, { strict: true, label: 'End Date' });
    if (normFrom && normTo && normFrom > normTo) {
        throw new Error('Start Date must be on or before End Date.');
    }

    const settings = controller.storage.getSettings();
    const allGroups = Array.isArray(settings.groups) ? settings.groups : [];
    const targetGroups = groupNames
        .map((n) => String(n || '').trim())
        .filter(Boolean)
        .map((name) => {
            const match = allGroups.find((g) => g.name.trim().toLowerCase() === name.toLowerCase());
            return match || { id: name, name, enabled: true, outputFolder: '' };
        });

    if (targetGroups.length === 0) {
        throw new Error('Select at least one WhatsApp group.');
    }

    let totalMatched = 0;
    let totalSkippedByUser = 0;
    let totalSaved = 0;
    let totalDuplicates = 0;
    let totalFailed = 0;

    try {
        await controller.extractor.launch({
            shouldInterrupt: () => controller.stopRequested || isStale(),
            browserChannel: settings.browserChannel,
        });
        if (controller.stopRequested || isStale()) return;

        const loggedIn = await controller.extractor.waitForLogin(() => controller.stopRequested || isStale());
        if (!loggedIn || controller.stopRequested || isStale()) return;

        controller.state = 'Running';
        controller.statusDetail = `Caption search "${compiled.raw}" across ${targetGroups.length} group(s)...`;
        controller.emitLog(
            'info',
            `Started on-demand Download by Caption: "${compiled.raw}" (${compiled.mode}${includeCompanions ? ' + companions' : ''}) across ${targetGroups.length} group(s).`,
            null,
            { module: 'whatsapp' }
        );
        controller.broadcastState();

        const maxSteps =
            settings.scanFullHistory !== false
                ? 5000
                : Math.max(1, Number(settings.maxScrollStepsPerPass) || 8);

        for (let gIdx = 0; gIdx < targetGroups.length; gIdx += 1) {
            if (controller.stopRequested || isStale()) break;
            if (await controller._waitIfPaused()) break;

            const group = targetGroups[gIdx];
            const groupOutputRoot = resolveGroupOutputFolder(group, settings.driveSyncFolder);
            const uploader = controller.uploaderFactory({
                ...settings,
                driveSyncFolder: groupOutputRoot,
            });
            await uploader.verifyDestination();

            controller.progress = {
                ...createInitialProgress(),
                phase: 'scanning',
                currentGroup: group.name,
                groupIndex: gIdx + 1,
                totalGroups: targetGroups.length,
                currentLabel: `Searching "${group.name}" for caption "${compiled.raw}"...`,
            };
            controller.statusDetail = controller.progress.currentLabel;
            controller.broadcastState();

            await controller.extractor.openGroup(group.name, shouldInterrupt);
            if (controller.stopRequested || controller.pauseRequested || isStale()) break;

            controller.finishScanRequested = false;
            let candidateItems = [];
            let scannedTotal = 0;
            let alreadyDownloadedCount = 0;
            let scrollSteps = 0;
            let scanInterrupted = false;
            const burstWindowMinutes = Math.max(5, Number(settings.timeWindowMinutes) || 10);

            // FAST PATH: Use WhatsApp Web's built-in in-chat Search first for plain keywords
            let usedFastSearch = false;
            if (
                compiled.mode !== 'regex' &&
                typeof controller.extractor.searchGroupByCaption === 'function'
            ) {
                controller.progress = {
                    ...controller.progress,
                    currentLabel: `Searching "${group.name}" (${gIdx + 1}/${targetGroups.length}) in WhatsApp Search for "${compiled.raw}"...`,
                };
                controller.statusDetail = controller.progress.currentLabel;
                controller.broadcastState();

                const fastRes = await controller.extractor.searchGroupByCaption({
                    compiled,
                    isAlreadyDownloaded: (id) => controller.storage.hasProcessedMessage(id),
                    isAlbumCompleted: (albumId) => controller.storage.isAlbumCompleted(albumId),
                    getAlbumDownloadedCount: (albumId) => controller.storage.countProcessedForAlbum(albumId),
                    mediaFilters: settings.mediaFilters,
                    dateRange: { dateFrom: normFrom, dateTo: normTo },
                    includeCompanions: Boolean(includeCompanions),
                    burstWindowMinutes,
                    onProgress: ({ keyword, keywordIndex, totalKeywords, scannedTotal: st, matchedCount, alreadyDownloaded, scrollSteps: ss }) => {
                        controller.progress = {
                            ...controller.progress,
                            phase: 'scanning',
                            groupIndex: gIdx + 1,
                            totalGroups: targetGroups.length,
                            scannedTotal: st,
                            matchedCount,
                            alreadyDownloaded,
                            scrollSteps: ss,
                            currentLabel: `Searching "${group.name}" (${gIdx + 1}/${targetGroups.length}) · "${keyword}" (${keywordIndex}/${totalKeywords}) — ${matchedCount} matched, ${st} inspected`,
                        };
                        controller.statusDetail = controller.progress.currentLabel;
                        controller.broadcastState();
                    },
                    shouldInterrupt,
                    shouldFinishEarly: () => Boolean(controller.finishScanRequested),
                });

                if (fastRes && fastRes.usedInChatSearch) {
                    usedFastSearch = true;
                    candidateItems = fastRes.pendingPhotos || [];
                    scannedTotal = fastRes.scannedTotal || 0;
                    alreadyDownloadedCount = fastRes.alreadyDownloadedCount || 0;
                    scrollSteps = fastRes.scrollSteps || 0;
                    scanInterrupted = Boolean(fastRes.interrupted);
                    controller.emitLog(
                        'info',
                        `[${group.name}] WhatsApp in-chat Search found ${candidateItems.length} item(s) for "${compiled.raw}" in ${scrollSteps} jump(s)${fastRes.finishedEarly ? ' (stopped early)' : ''}.`,
                        null,
                        { module: 'whatsapp' }
                    );
                } else if (fastRes && fastRes.reason && fastRes.reason !== 'regex_mode') {
                    controller.emitLog(
                        'info',
                        `[${group.name}] In-chat Search unavailable (${fastRes.reason}) — falling back to scroll scan.`,
                        null,
                        { module: 'whatsapp' }
                    );
                }
            }

            if (!usedFastSearch) {
                const scanResult = await controller.extractor.scanFullGroupHistory({
                    isAlreadyDownloaded: (id) => controller.storage.hasProcessedMessage(id),
                    isAlbumCompleted: (albumId) => controller.storage.isAlbumCompleted(albumId),
                    getAlbumDownloadedCount: (albumId) => controller.storage.countProcessedForAlbum(albumId),
                    mediaFilters: settings.mediaFilters,
                    dateRange: { dateFrom: normFrom, dateTo: normTo },
                    countMatched: (allItems) => {
                        const filtered = filterPendingByCaption(allItems, compiled, {
                            includeCompanions: Boolean(includeCompanions),
                            burstWindowMinutes,
                        });
                        return filtered.matched.filter((item) => {
                            if (item.kind === 'album') {
                                return !controller.storage.isAlbumCompleted(item.albumId || item.messageId);
                            }
                            return !controller.storage.hasProcessedMessage(item.messageId);
                        }).length;
                    },
                    onProgress: ({ scannedTotal: st, alreadyDownloaded, matchedCount, scrollSteps: ss }) => {
                        controller.progress = {
                            ...controller.progress,
                            phase: 'scanning',
                            groupIndex: gIdx + 1,
                            totalGroups: targetGroups.length,
                            scannedTotal: st,
                            matchedCount: matchedCount ?? 0,
                            alreadyDownloaded,
                            scrollSteps: ss,
                            currentLabel: `Scanning "${group.name}" (${gIdx + 1}/${targetGroups.length}, step ${ss}) for "${compiled.raw}" — ${matchedCount ?? 0} matched, ${st} inspected`,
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

                scanInterrupted = Boolean(scanResult.interrupted);
                scannedTotal = scanResult.scannedTotal || 0;
                alreadyDownloadedCount = scanResult.alreadyDownloadedCount || 0;
                scrollSteps = scanResult.scrollSteps || 0;

                if (!scanInterrupted && !controller.stopRequested && !isStale()) {
                    const filterRes = filterPendingByCaption(scanResult.pendingPhotos || [], compiled, {
                        includeCompanions: Boolean(includeCompanions),
                        burstWindowMinutes,
                    });
                    candidateItems = filterRes.matched;
                    controller.emitLog(
                        'info',
                        `[${group.name}] Caption "${compiled.raw}": ${filterRes.matched.length} item(s) matched (${filterRes.matchedDirectCount} direct, ${filterRes.companionCount} companion(s), ${filterRes.skippedCount} skipped)${scanResult.finishedEarly ? ' (stopped early)' : ''}.`,
                        null,
                        { module: 'whatsapp' }
                    );
                }
            }

            controller.finishScanRequested = false;
            if (scanInterrupted || controller.stopRequested || isStale()) break;

            if (candidateItems.length === 0) {
                continue;
            }

            let itemsToDownload = candidateItems;
            if (typeof controller.awaitScanConfirmation === 'function') {
                const decision = await controller.awaitScanConfirmation(candidateItems, {
                    mode: 'caption',
                    groupName: group.name,
                    query: compiled.raw,
                    scannedTotal,
                    alreadyDownloaded: alreadyDownloadedCount,
                });
                if (controller.stopRequested || isStale()) break;
                if (!decision || !decision.confirmed || !decision.selectedItems?.length) {
                    totalSkippedByUser += candidateItems.length;
                    controller.emitLog(
                        'info',
                        `[${group.name}] Skipped downloading ${candidateItems.length} caption-matched item(s).`,
                        null,
                        { module: 'whatsapp' }
                    );
                    continue;
                }
                itemsToDownload = decision.selectedItems;
            }

            totalMatched += itemsToDownload.length;
            await downloadPhotoQueue(controller, itemsToDownload, uploader, settings, {
                groupName: group.name,
                outputRoot: groupOutputRoot,
                groupIndex: gIdx + 1,
                totalGroups: targetGroups.length,
                scannedTotal,
                alreadyDownloaded: alreadyDownloadedCount,
                scrollSteps,
                preferredDirection: 'down',
            });

            totalSaved += controller.progress.savedCount || 0;
            totalDuplicates += controller.progress.duplicateCount || 0;
            totalFailed += controller.progress.failedCount || 0;
        }

        if (!isStale()) {
            const summary = controller.stopRequested
                ? `Caption download stopped (${totalSaved} saved so far).`
                : totalMatched === 0 && totalSkippedByUser > 0
                  ? `Caption download skipped for "${compiled.raw}" (${totalSkippedByUser} matched item(s) not downloaded).`
                  : `Caption download complete for "${compiled.raw}": ${totalSaved} saved, ${totalDuplicates} dup_, ${totalFailed} failed (${totalMatched} selected item(s)).`;
            controller.state = 'Idle';
            controller.progress = {
                ...controller.progress,
                phase: 'idle',
                percent: 100,
                currentLabel: summary,
            };
            controller.statusDetail = summary;
            controller.emitLog(controller.stopRequested ? 'warn' : 'success', summary, null, {
                module: 'whatsapp',
            });
            controller.broadcastState({ immediate: true });
        }
    } catch (err) {
        if (!isStale()) {
            controller.state = 'Error';
            controller.statusDetail = `Caption download failed: ${err.message}`;
            controller.emitLog('error', controller.statusDetail, null, { module: 'whatsapp' });
            controller.broadcastState({ immediate: true });
        }
    }
}

module.exports = {
    runDownloadByCaption,
};
