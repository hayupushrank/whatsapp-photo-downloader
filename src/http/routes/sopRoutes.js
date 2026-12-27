const express = require('express');
const {
    NON_SOP_CATEGORY_ID,
    DEFAULT_SOP_CATEGORIES,
    DEFAULT_DOCUMENT_1_RULES,
    DEFAULT_SOP_INSTRUCTION,
    isValidSopCategoryId,
    computeFolderSopChecklist,
} = require('../../services/sopCriteria');
const { asyncHandler } = require('../errorMiddleware');
const { AppError, ValidationError } = require('../../utils/errors');

function createSopRouter(controller) {
    const router = express.Router();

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

module.exports = { createSopRouter };
