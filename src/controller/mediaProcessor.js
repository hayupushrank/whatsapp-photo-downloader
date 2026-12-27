const fsp = require('fs/promises');
const path = require('path');

const {
    computeSha256,
    evaluatePhotoException,
    resolveExtension,
    formatPhotoFilename,
} = require('../services/batcher');
const {
    REJECTED_FOLDER_KEY,
    writeValidatedManifest,
} = require('../services/photoValidator');
const {
    NON_SOP_CATEGORY_ID,
    getSopCategoryById,
} = require('../services/sopCriteria');

function getMessageKey(msg) {
    if (msg && msg.messageId) return String(msg.messageId);
    return `fallback:${msg?.sender || 'UnknownSender'}|${msg?.timestamp || ''}|${String(
        msg?.caption || ''
    ).slice(0, 40)}`;
}

/**
 * Save already-extracted image bytes into the resolved batch folder, applying
 * media exception filters, per-group `dup_` tagging/skipping, pre-save SOP gate,
 * and persisting SQLite state + `manifest.json`.
 */
async function saveExtractedPhoto(
    controller,
    { msg, extracted, uploader, settings, groupName = null, outputRoot = null, albumId = null }
) {
    let resolvedBatch = null;
    const effectiveGroup = String(groupName || msg.groupName || settings.groupName || '').trim();
    const effectiveOutputRoot =
        outputRoot ||
        (uploader && typeof uploader.getOutputPath === 'function'
            ? uploader.getOutputPath()
            : settings.driveSyncFolder);

    try {
        const messageKey = getMessageKey(msg);
        if (controller.storage.hasProcessedMessage(messageKey)) {
            return { ok: true, saved: false, alreadyDownloaded: true };
        }

        const filterCheck = evaluatePhotoException(extracted, settings.mediaFilters);
        if (filterCheck.skip) {
            await controller.storage.recordFilteredSkipped({
                messageId: messageKey,
                reason: filterCheck.reason,
                groupName: effectiveGroup,
            });
            controller.emitLog(
                'info',
                `Skipped filtered item from ${msg.senderNumber || msg.sender}: ${filterCheck.reason}`
            );
            controller.broadcastState();
            return { ok: true, saved: false, skippedFiltered: true, reason: filterCheck.reason };
        }

        const sha256 = computeSha256(extracted.buffer);

        const existingHash = controller.storage.getHashRecord(sha256, effectiveGroup);
        const isDuplicate = Boolean(existingHash);
        const duplicateOf = isDuplicate ? `${existingHash.folderName}/${existingHash.filename}` : null;

        if (isDuplicate && settings.duplicateMode === 'skip') {
            await controller.storage.recordDuplicateSkipped({
                messageId: messageKey,
                sha256,
                groupName: effectiveGroup,
                albumId,
                duplicateOf,
            });
            controller.emitLog(
                'info',
                `Skipped duplicate photo from ${msg.senderNumber || msg.sender} (matches ${duplicateOf})`,
                null,
                { module: 'watcher' }
            );
            controller.broadcastState();
            return { ok: true, saved: false, skippedDuplicate: true, duplicate: true, duplicateOf };
        }

        // PRE-SAVE SOP PHOTO CRITERIA GATE (in-memory check before writing to output_batches/)
        let sopResult = null;
        if (settings.sopFilter && settings.sopFilter.enabled && controller.sopClassifier) {
            sopResult = await controller.sopClassifier.classify(extracted.buffer, {
                mimeType: extracted.mimeType || 'image/jpeg',
                settings,
            });
        }

        const { batch, isNew } = controller.batcher.resolveBatch({
            sender: msg.sender,
            senderNumber: msg.senderNumber,
            timestamp: msg.timestamp,
            caption: msg.caption,
            groupName: effectiveGroup,
            outputRoot: effectiveOutputRoot,
        });
        resolvedBatch = batch;

        const nextSequence = (batch.photoCount || 0) + 1;
        const ext = resolveExtension(extracted.mimeType, extracted.originalFilename);
        const filename = formatPhotoFilename(nextSequence, sha256, ext, isDuplicate);

        // If pre-save SOP gate rejected this photo, quarantine directly to rejected/<batchFolder>/
        if (sopResult && sopResult.decision === 'reject') {
            const rejectedRootDir = controller.storage.resolveRejectedRootDir();
            const safeBatchSubdir = String(batch.folderName || '')
                .trim()
                .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
                .replace(/^\.+|\.+$/g, '')
                .slice(0, 120);
            const destDir = safeBatchSubdir
                ? path.resolve(rejectedRootDir, safeBatchSubdir)
                : path.resolve(rejectedRootDir);
            await fsp.mkdir(destDir, { recursive: true });
            const destPath = path.join(destDir, filename);
            const partPath = path.join(destDir, `.${filename}.part`);
            await fsp.writeFile(partPath, extracted.buffer);
            await fsp.rename(partPath, destPath);

            await controller.storage.recordSavedPhoto({
                batch,
                sha256,
                filename,
                filePath: destPath,
                sender: msg.senderNumber || msg.sender,
                senderName: msg.sender || '',
                senderNumber: msg.senderNumber || '',
                timestamp: msg.timestamp,
                caption: msg.caption,
                groupName: effectiveGroup,
                messageId: messageKey,
                albumId,
                isDuplicate,
                duplicateOf,
                validationStatus: 'rejected',
                validatedFolder: REJECTED_FOLDER_KEY,
                validatedFilePath: destPath,
                validationError: sopResult.reason || 'Rejected by SOP criteria filter.',
                sopCategory: NON_SOP_CATEGORY_ID,
                sopConfidence: sopResult.confidence,
                sopSource: sopResult.source,
                sopReason: sopResult.reason,
                photoLat: sopResult.ocrMeta ? sopResult.ocrMeta.lat : null,
                photoLng: sopResult.ocrMeta ? sopResult.ocrMeta.lng : null,
                photoAccuracyM: sopResult.ocrMeta ? sopResult.ocrMeta.accuracyMeters : null,
                ocrText:
                    sopResult.ocrMeta && sopResult.ocrMeta.rawText
                        ? sopResult.ocrMeta.rawText.slice(0, 600)
                        : null,
            });

            const rejPhotos = controller.storage.getValidatedFolderPhotos(REJECTED_FOLDER_KEY);
            await writeValidatedManifest(rejectedRootDir, REJECTED_FOLDER_KEY, rejPhotos);
            await controller.storage.setBatchStatus(batch.batchId, 'Done');

            controller.emitLog(
                'warn',
                `Quarantined non-SOP photo to ${path.basename(rejectedRootDir)}/${safeBatchSubdir}/${filename}: ${sopResult.reason}`,
                { sopCategory: NON_SOP_CATEGORY_ID, confidence: sopResult.confidence, source: sopResult.source },
                { module: 'ocr' }
            );
            controller.broadcastState();
            return {
                ok: true,
                saved: false,
                quarantinedSop: true,
                sopCategory: NON_SOP_CATEGORY_ID,
                reason: sopResult.reason,
                filename,
                batchId: batch.batchId,
            };
        }

        if (isNew) {
            controller.emitLog('info', `Started new batch folder: ${batch.folderName}`);
        }

        controller.currentBatch = batch.folderName;
        await controller.storage.setBatchStatus(batch.batchId, 'Saving');
        controller.broadcastState();

        const saveResult = await uploader.savePhoto({
            folderName: batch.folderName,
            filename,
            buffer: extracted.buffer,
        });

        await controller.storage.recordSavedPhoto({
            batch,
            sha256,
            filename,
            filePath: saveResult && saveResult.destinationPath ? saveResult.destinationPath : null,
            sender: msg.senderNumber || msg.sender,
            senderName: msg.sender || '',
            senderNumber: msg.senderNumber || '',
            timestamp: msg.timestamp,
            caption: msg.caption,
            groupName: effectiveGroup,
            messageId: messageKey,
            albumId,
            isDuplicate,
            duplicateOf,
            validationStatus: sopResult && sopResult.decision === 'needs_review' ? 'needs_review' : 'pending',
            sopCategory: sopResult ? sopResult.categoryId : null,
            sopConfidence: sopResult ? sopResult.confidence : null,
            sopSource: sopResult ? sopResult.source : null,
            sopReason: sopResult ? sopResult.reason : null,
            docAudit: sopResult ? sopResult.docAudit : null,
            photoCapturedAt: sopResult && sopResult.ocrMeta ? sopResult.ocrMeta.captureTimestamp : null,
            photoLat: sopResult && sopResult.ocrMeta ? sopResult.ocrMeta.lat : null,
            photoLng: sopResult && sopResult.ocrMeta ? sopResult.ocrMeta.lng : null,
            photoAccuracyM: sopResult && sopResult.ocrMeta ? sopResult.ocrMeta.accuracyMeters : null,
            ocrText:
                sopResult && sopResult.ocrMeta && sopResult.ocrMeta.rawText
                    ? sopResult.ocrMeta.rawText.slice(0, 600)
                    : null,
        });

        const updatedBatch = controller.storage.getBatchById(batch.batchId);
        const manifest = controller.batcher.buildManifest(updatedBatch);
        await uploader.writeManifest(updatedBatch.folderName, manifest);

        const sizeKb = Math.round(extracted.buffer.length / 1024);
        const fallbackNote = extracted.isThumbnailFallback ? ', thumbnail fallback' : '';
        const sopCatSpec = sopResult && sopResult.categoryId ? getSopCategoryById(sopResult.categoryId) : null;
        const sopNote = sopCatSpec ? ` [${sopCatSpec.shortLabel}]` : '';
        if (isDuplicate) {
            controller.emitLog(
                'warn',
                `Saved duplicate as ${updatedBatch.folderName}/${filename}${sopNote} (matches ${duplicateOf}, ${sizeKb} KB${fallbackNote})`
            );
        } else {
            controller.emitLog(
                'success',
                `Saved ${updatedBatch.folderName}/${filename}${sopNote} (${sizeKb} KB${fallbackNote})`
            );
        }
        if (
            sopResult &&
            sopResult.docAudit &&
            Array.isArray(sopResult.docAudit.issues) &&
            sopResult.docAudit.issues.length > 0
        ) {
            controller.emitLog(
                'warn',
                `Document 1 compliance warning on ${updatedBatch.folderName}/${filename}: ${sopResult.docAudit.issues.join('; ')}`,
                { docAudit: sopResult.docAudit },
                { module: 'ocr' }
            );
        }
        controller.broadcastState();

        return {
            ok: true,
            saved: true,
            duplicate: isDuplicate,
            sopCategory: sopResult ? sopResult.categoryId : null,
            docAudit: sopResult ? sopResult.docAudit : null,
            filename,
            batchId: batch.batchId,
        };
    } catch (err) {
        if (resolvedBatch) {
            await controller.storage.setBatchStatus(resolvedBatch.batchId, 'Partial/Error');
        }
        await controller.storage.enqueueRetry({
            messageId: msg.messageId,
            groupName: effectiveGroup,
            sender: msg.sender,
            senderNumber: msg.senderNumber,
            timestamp: msg.timestamp,
            caption: msg.caption,
            error: err.message,
        });
        controller.emitLog(
            'error',
            `Failed to save photo from ${msg.senderNumber || msg.sender} (${msg.messageId || 'no-id'}): ${err.message} — added to Retry Queue.`
        );
        controller.broadcastState();
        return { ok: false, saved: false, batchId: resolvedBatch ? resolvedBatch.batchId : null };
    }
}

/**
 * Process a single photo message with full error isolation.
 */
async function processSinglePhotoMessage(controller, msg, uploader, settings, shouldInterrupt, options = {}) {
    const effectiveGroup = options.groupName || msg.groupName || settings.groupName || '';
    const effectiveOutputRoot =
        options.outputRoot ||
        (uploader && typeof uploader.getOutputPath === 'function'
            ? uploader.getOutputPath()
            : settings.driveSyncFolder);

    try {
        const messageKey = getMessageKey(msg);

        if (controller.storage.hasProcessedMessage(messageKey)) {
            return { ok: true, saved: false, alreadyDownloaded: true };
        }

        const extracted = await controller.extractor.extractPhotoByMessageId(
            msg.messageId,
            shouldInterrupt,
            {
                preferredDirection: options.preferredDirection || 'down',
                requireMediaViewer: Boolean(settings.mediaFilters?.requireMediaViewer),
            }
        );

        if (extracted && extracted.skippedFiltered) {
            await controller.storage.recordFilteredSkipped({
                messageId: messageKey,
                reason: extracted.reason,
                groupName: effectiveGroup,
            });
            controller.emitLog(
                'info',
                `Skipped filtered item from ${msg.senderNumber || msg.sender}: ${extracted.reason}`
            );
            controller.broadcastState();
            return { ok: true, saved: false, skippedFiltered: true, reason: extracted.reason };
        }

        return await saveExtractedPhoto(controller, {
            msg,
            extracted,
            uploader,
            settings,
            groupName: effectiveGroup,
            outputRoot: effectiveOutputRoot,
        });
    } catch (err) {
        await controller.storage.enqueueRetry({
            messageId: msg.messageId,
            groupName: effectiveGroup,
            sender: msg.sender,
            senderNumber: msg.senderNumber,
            timestamp: msg.timestamp,
            caption: msg.caption,
            error: err.message,
        });
        controller.emitLog(
            'error',
            `Failed to process photo from ${msg.senderNumber || msg.sender} (${msg.messageId || 'no-id'}): ${err.message} — added to Retry Queue.`
        );
        controller.broadcastState();
        return { ok: false, saved: false, batchId: null };
    }
}

module.exports = {
    getMessageKey,
    saveExtractedPhoto,
    processSinglePhotoMessage,
};
