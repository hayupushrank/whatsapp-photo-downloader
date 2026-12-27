const fs = require('fs');
const path = require('path');
const express = require('express');
const {
    NON_SOP_CATEGORY_ID,
    DEFAULT_SOP_CATEGORIES,
    DEFAULT_DOCUMENT_1_RULES,
    DEFAULT_SOP_INSTRUCTION,
    isValidSopCategoryId,
    computeFolderSopChecklist,
} = require('../../services/sopCriteria');
const { resolveAppInstallDir } = require('../../utils/appPaths');
const {
    isSafePathSegment,
    resolveContainedPath,
    isAllowedImageFilename,
} = require('../../utils/pathSafety');
const { defaultThumbnailCache } = require('../../utils/thumbnailCache');
const { asyncHandler } = require('../errorMiddleware');
const { AppError, ValidationError, NotFoundError } = require('../../utils/errors');

/**
 * Derive a clean human-readable sub-slot label from a canonical sample filename.
 * e.g. "05_Label_Freezer_SD616AIC_03_QR.jpg" -> "#3 QR"
 *      "08_Dokumen_BAPB_Surat_Jalan_03_SuratJalan_AUCMA.jpg" -> "#3 Surat Jalan AUCMA"
 *      "11_Unit_Menyala_Suhu_02_DisplayFreezer1.jpg" -> "#2 Display Freezer 1"
 *      "15_Rangkap_3Ply_Dokumen_01_Merah_KDMP.jpg" -> "#1 Merah KDMP"
 */
function formatSampleSlotLabel(filename, categoryId) {
    const base = path.basename(String(filename || ''), path.extname(String(filename || '')));
    const cat = DEFAULT_SOP_CATEGORIES.find((c) => c.id === categoryId);
    let tail = base;
    if (cat && cat.filenamePrefix && base.toLowerCase().startsWith(`${cat.filenamePrefix.toLowerCase()}_`)) {
        tail = base.slice(cat.filenamePrefix.length + 1);
    }
    const seqMatch = /^(\d{1,2})(?:_(.+))?$/.exec(tail);
    if (!seqMatch) return base.replace(/_/g, ' ');
    const num = Number(seqMatch[1]);
    const rawDetail = seqMatch[2] || '';
    if (!rawDetail) return `#${num}`;
    const prettyDetail = rawDetail
        .replace(/_/g, ' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/([A-Za-z])(\d)/g, '$1 $2')
        .replace(/\s+/g, ' ')
        .trim();
    return `#${num} ${prettyDetail}`;
}

/**
 * Read official SOP reference samples from `<installDir>/samples/` (preferring `manifest.json`,
 * falling back to scanning prefixed image files when manifest is absent).
 */
function loadOfficialSopSamples(samplesDir) {
    if (!samplesDir || !fs.existsSync(samplesDir)) {
        return { available: false, totalFiles: 0, samples: [], byCategory: {} };
    }

    const items = [];
    const manifestPath = path.join(samplesDir, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            const list = Array.isArray(parsed?.samples) ? parsed.samples : [];
            for (const entry of list) {
                if (!entry || !entry.filename || !isSafePathSegment(entry.filename)) continue;
                const fullPath = resolveContainedPath(samplesDir, entry.filename);
                if (!fullPath || !fs.existsSync(fullPath)) continue;
                const categoryId = String(entry.categoryId || '').trim();
                const encoded = encodeURIComponent(entry.filename);
                items.push({
                    filename: entry.filename,
                    categoryId,
                    required: entry.required !== false,
                    page: Number(entry.page) || null,
                    width: Number(entry.width) || null,
                    height: Number(entry.height) || null,
                    slotLabel: formatSampleSlotLabel(entry.filename, categoryId),
                    url: `/api/sop/samples/${encoded}`,
                    thumbUrl: `/api/sop/samples/${encoded}?thumb=1&w=160`,
                });
            }
        } catch {
            // Fall through to directory scan
        }
    }

    if (items.length === 0) {
        const dirEntries = fs.readdirSync(samplesDir, { withFileTypes: true });
        dirEntries.sort((a, b) => a.name.localeCompare(b.name));
        for (const d of dirEntries) {
            if (!d.isFile() || !isAllowedImageFilename(d.name)) continue;
            const byPrefix = DEFAULT_SOP_CATEGORIES.find((c) => d.name.startsWith(`${c.code}_`));
            if (!byPrefix) continue;
            const encoded = encodeURIComponent(d.name);
            items.push({
                filename: d.name,
                categoryId: byPrefix.id,
                required: !byPrefix.conditional,
                page: null,
                width: null,
                height: null,
                slotLabel: formatSampleSlotLabel(d.name, byPrefix.id),
                url: `/api/sop/samples/${encoded}`,
                thumbUrl: `/api/sop/samples/${encoded}?thumb=1&w=160`,
            });
        }
    }

    const byCategory = {};
    for (const item of items) {
        if (!byCategory[item.categoryId]) byCategory[item.categoryId] = [];
        byCategory[item.categoryId].push(item);
    }

    return {
        available: items.length > 0,
        totalFiles: items.length,
        samples: items,
        byCategory,
    };
}

function createSopRouter(controller) {
    const router = express.Router();
    const samplesDir = path.join(resolveAppInstallDir(), 'samples');

    // Return 15 SOP categories, Document 1 rules, default instruction & local model status
    router.get('/api/sop/spec', (_req, res) => {
        const modelStatus = controller.sopClassifier
            ? controller.sopClassifier.getModelStatus()
            : null;
        return res.json({
            ok: true,
            categories: DEFAULT_SOP_CATEGORIES,
            nonSopCategoryId: NON_SOP_CATEGORY_ID,
            document1Rules: DEFAULT_DOCUMENT_1_RULES,
            defaultInstruction: DEFAULT_SOP_INSTRUCTION,
            modelStatus,
        });
    });

    // Return catalog of official SOP reference sample photos (37 examples across 15 categories)
    router.get('/api/sop/samples', (_req, res) => {
        const catalog = loadOfficialSopSamples(samplesDir);
        return res.json({ ok: true, ...catalog });
    });

    // Stream an official SOP reference sample photo (?thumb=1&w=160 cached via ThumbnailCache or full-res)
    router.get(
        '/api/sop/samples/:filename',
        asyncHandler(async (req, res) => {
            const rawFilename = String(req.params.filename || '').trim();
            if (!isSafePathSegment(rawFilename)) {
                throw new ValidationError('Invalid sample filename.');
            }
            if (!isAllowedImageFilename(rawFilename)) {
                throw new ValidationError('Only image files can be served.');
            }
            const filePath = resolveContainedPath(samplesDir, rawFilename);
            if (!filePath || filePath === samplesDir) {
                throw new ValidationError('Invalid sample path.');
            }
            const sent = await defaultThumbnailCache.sendPhotoResponse(req, res, filePath, {
                cacheControl: 'public, max-age=86400',
            });
            if (!sent) {
                throw new NotFoundError('SOP sample photo not found.');
            }
        })
    );

    // Label/correct a photo's SOP category (and optionally rescue from rejected/ + retrain local model)
    router.post(
        '/api/sop/label',
        asyncHandler(async (req, res) => {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const batchId = String(body.batchId || '').trim();
            const filename = String(body.filename || '').trim();
            const categoryId = String(body.categoryId || '').trim();
            const trainModel = body.trainModel !== false;

            if (!batchId || !filename) {
                throw new ValidationError('batchId and filename are required.');
            }
            if (!isValidSopCategoryId(categoryId)) {
                throw new ValidationError(`Invalid SOP categoryId: ${categoryId}`);
            }

            try {
                const result = await controller.labelPhotoSop({
                    batchId,
                    filename,
                    categoryId,
                    trainModel,
                });
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Import labeled sample photos from a local folder (subfolder or flat prefixed layout) and retrain
    router.post(
        '/api/sop/train-folder',
        asyncHandler(async (req, res) => {
            const folderPath = String(req.body?.folderPath || '').trim();
            if (!folderPath) {
                throw new ValidationError('folderPath is required.');
            }
            try {
                const result = await controller.trainSopFromFolder(folderPath);
                return res.json(result);
            } catch (err) {
                throw err instanceof AppError ? err : new ValidationError(err.message);
            }
        })
    );

    // Pre-download / warm up the local ONNX CLIP model on demand
    router.post(
        '/api/sop/model/warmup',
        asyncHandler(async (_req, res) => {
            await controller.sopClassifier.ensureZeroShotReady();
            const modelStatus = controller.sopClassifier.getModelStatus();
            controller.emitLog('success', 'Local SOP CLIP vision model is loaded and ready.', null, {
                module: 'ocr',
            });
            return res.json({
                ok: true,
                modelStatus,
                message: 'Local SOP vision model warmed up and ready.',
            });
        })
    );

    // Clear all custom trained samples (reverts to built-in zero-shot SOP model)
    router.delete(
        '/api/sop/training-samples',
        asyncHandler(async (_req, res) => {
            const removedCount = await controller.storage.clearSopTrainingSamples();
            if (controller.sopClassifier) {
                controller.sopClassifier.syncTrainedSamplesFromStorage();
            }
            controller.emitLog(
                'info',
                `Cleared ${removedCount} custom SOP training sample(s) (reverted to zero-shot defaults).`,
                null,
                { module: 'ocr' }
            );
            return res.json({
                ok: true,
                removedCount,
                modelStatus: controller.sopClassifier ? controller.sopClassifier.getModelStatus() : null,
                message: `Cleared ${removedCount} trained sample(s).`,
            });
        })
    );

    // Return 15-item SOP completeness checklists across batches and validated folders
    router.get('/api/sop/checklist', (_req, res) => {
        const batches = controller.storage.getBatches().map((b) => ({
            batchId: b.batchId,
            folderName: b.folderName,
            groupName: b.groupName || '',
            checklist: computeFolderSopChecklist(b.photos || []),
        }));
        const validatedFolders = controller.storage
            .getValidatedFolderSummaries()
            .filter((f) => f.status === 'validated')
            .map((f) => ({
                folderName: f.folderName,
                district: f.district,
                village: f.village,
                checklist: computeFolderSopChecklist(controller.storage.getValidatedFolderPhotos(f.folderName)),
            }));
        return res.json({ ok: true, batches, validatedFolders });
    });

    return router;
}

module.exports = { createSopRouter, formatSampleSlotLabel, loadOfficialSopSamples };
