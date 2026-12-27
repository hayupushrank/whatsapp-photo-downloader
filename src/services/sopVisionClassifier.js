const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const { resolveModelsDir } = require('../utils/appPaths');
const { isAllowedImageFilename } = require('../utils/pathSafety');
const { computeSha256 } = require('./batcher');
const { hasTimestampWatermark } = require('./photoValidator');
const {
    NON_SOP_CATEGORY_ID,
    DEFAULT_SOP_CATEGORIES,
    NON_SOP_CLIP_PROMPTS,
    DEFAULT_SOP_INSTRUCTION,
    isValidSopCategoryId,
    matchOcrSopShortcut,
    buildGeminiSopPrompt,
    evaluateDocAuditCompliance,
} = require('./sopCriteria');
const { callGeminiVisionJson } = require('./geminiClient');

const DEFAULT_CLIP_MODEL_ID = 'Xenova/clip-vit-base-patch32';

function l2Normalize(vec) {
    if (!vec || vec.length === 0) return [];
    let normSq = 0;
    for (let i = 0; i < vec.length; i += 1) {
        const v = Number(vec[i]) || 0;
        normSq += v * v;
    }
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm) || norm <= 1e-12) {
        return Array.from(vec, () => 0);
    }
    const out = new Array(vec.length);
    for (let i = 0; i < vec.length; i += 1) {
        out[i] = (Number(vec[i]) || 0) / norm;
    }
    return out;
}

function cosineSimilarity(a, b) {
    if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
    let dot = 0;
    for (let i = 0; i < a.length; i += 1) {
        dot += a[i] * b[i];
    }
    return dot;
}

function softmax(scores, temperature = 18) {
    if (!Array.isArray(scores) || scores.length === 0) return [];
    let maxVal = -Infinity;
    for (const s of scores) {
        const scaled = s * temperature;
        if (scaled > maxVal) maxVal = scaled;
    }
    const exps = scores.map((s) => Math.exp(s * temperature - maxVal));
    const sum = exps.reduce((acc, v) => acc + v, 0) || 1;
    return exps.map((e) => e / sum);
}

/**
 * Pure-JS Trainable Few-Shot + Zero-Shot Prototype Head on normalized CLIP embeddings.
 *
 * - Works immediately Day 1 via zero-shot text prototypes for all 14 SOP categories + non_sop.
 * - Retrains in < 20 ms whenever user labels/rescues photos, imports a sample folder,
 *   or auto-distills high-confidence Gemini classifications.
 */
class TrainablePrototypeHead {
    constructor() {
        this.zeroShotCentroids = new Map(); // categoryId -> normalized vector
        this.trainedCentroids = new Map(); // categoryId -> { vector, sampleCount }
        this.trainedSampleCounts = {};
    }

    setZeroShotPrototypes(categoryEmbeddingsMap) {
        this.zeroShotCentroids.clear();
        for (const [catId, vectors] of categoryEmbeddingsMap.entries()) {
            const avg = this._averageVectors(vectors);
            if (avg) this.zeroShotCentroids.set(catId, avg);
        }
    }

    _averageVectors(vectors) {
        const valid = (Array.isArray(vectors) ? vectors : []).filter(
            (v) => Array.isArray(v) && v.length > 0
        );
        if (valid.length === 0) return null;
        const dim = valid[0].length;
        const sum = new Array(dim).fill(0);
        let used = 0;
        for (const vec of valid) {
            if (vec.length !== dim) continue;
            const norm = l2Normalize(vec);
            for (let i = 0; i < dim; i += 1) {
                sum[i] += norm[i];
            }
            used += 1;
        }
        return used > 0 ? l2Normalize(sum) : null;
    }

    /**
     * Recompute L2-normalized per-category visual centroids from persisted training samples.
     */
    retrainFromSamples(samples = []) {
        this.trainedCentroids.clear();
        const grouped = new Map();
        const counts = {};

        for (const s of samples) {
            if (!s || !isValidSopCategoryId(s.categoryId)) continue;
            if (!Array.isArray(s.embedding) || s.embedding.length === 0) continue;
            if (!grouped.has(s.categoryId)) grouped.set(s.categoryId, []);
            grouped.get(s.categoryId).push(s.embedding);
            counts[s.categoryId] = (counts[s.categoryId] || 0) + 1;
        }

        for (const [catId, vectors] of grouped.entries()) {
            const centroid = this._averageVectors(vectors);
            if (centroid) {
                const normalizedSamples = vectors
                    .filter((v) => Array.isArray(v) && v.length === centroid.length)
                    .slice(-40)
                    .map((v) => l2Normalize(v));
                this.trainedCentroids.set(catId, {
                    vector: centroid,
                    samples: normalizedSamples,
                    sampleCount: vectors.length,
                });
            }
        }
        this.trainedSampleCounts = counts;
        return {
            totalSamples: samples.length,
            trainedCategories: this.trainedCentroids.size,
            countsByCategory: { ...counts },
        };
    }

    /**
     * Score an image embedding across all 15 SOP categories + non_sop.
     * Uses modality-calibrated Tip-Adapter fusion (`zeroSim + beta * exp(-16 * (1 - trainSim))`)
     * so image-to-image similarities (~0.60-0.85) never unfairly overpower untrained categories'
     * image-to-text similarities (~0.20-0.32) — preventing a single trained class from hijacking
     * unrelated photos while still giving genuine visual matches a crisp boost.
     */
    predict(imageEmbedding) {
        const imgVec = l2Normalize(imageEmbedding);
        if (imgVec.length === 0) return null;

        const categoryIds = [...DEFAULT_SOP_CATEGORIES.map((c) => c.id), NON_SOP_CATEGORY_ID];
        const rawScores = [];
        const evaluatedIds = [];
        let usedTrainedWeights = false;

        for (const catId of categoryIds) {
            const zeroVec = this.zeroShotCentroids.get(catId) || null;
            const trained = this.trainedCentroids.get(catId) || null;
            if (!zeroVec && !trained) continue;

            let score = 0;
            if (zeroVec && trained) {
                const zeroSim = cosineSimilarity(imgVec, zeroVec);
                const centroidSim = cosineSimilarity(imgVec, trained.vector);
                let maxSampleSim = centroidSim;
                if (Array.isArray(trained.samples) && trained.samples.length > 0) {
                    for (const sv of trained.samples) {
                        const s = cosineSimilarity(imgVec, sv);
                        if (s > maxSampleSim) maxSampleSim = s;
                    }
                }
                const effectiveTrainSim = 0.6 * centroidSim + 0.4 * maxSampleSim;
                // Sharp Tip-Adapter kernel: ~0.001 for unrelated photos (sim <= 0.70), strong boost for true matches (sim >= 0.82)
                const affinity = Math.exp(-16 * Math.max(0, 1 - effectiveTrainSim));
                const betaScale = Math.min(0.18, 0.08 + 0.015 * trained.sampleCount);
                score = zeroSim + betaScale * affinity;
                usedTrainedWeights = true;
            } else if (trained) {
                score = cosineSimilarity(imgVec, trained.vector);
                usedTrainedWeights = true;
            } else {
                score = cosineSimilarity(imgVec, zeroVec);
            }

            evaluatedIds.push(catId);
            rawScores.push(score);
        }

        if (evaluatedIds.length === 0) return null;

        const probs = softmax(rawScores, 22);
        const ranked = evaluatedIds
            .map((id, idx) => ({
                categoryId: id,
                similarity: Number(rawScores[idx].toFixed(4)),
                probability: Number(probs[idx].toFixed(4)),
            }))
            .sort((a, b) => b.similarity - a.similarity);

        const top = ranked[0];
        const nonSopEntry = ranked.find((r) => r.categoryId === NON_SOP_CATEGORY_ID) || {
            similarity: 0,
            probability: 0,
        };
        const topSopEntry = ranked.find((r) => r.categoryId !== NON_SOP_CATEGORY_ID) || top;
        const marginOverNonSop = topSopEntry.similarity - nonSopEntry.similarity;

        // Combine calibrated softmax confidence with margin over non_sop so SOP vs non_sop separation is crisp
        const isNonSopTop = top.categoryId === NON_SOP_CATEGORY_ID;
        const sopConfidence = isNonSopTop
            ? Math.max(0, Math.min(0.49, 1 - nonSopEntry.probability))
            : Math.max(
                topSopEntry.probability,
                Math.min(0.95, 0.5 + marginOverNonSop * 4.5)
            );
        const nonSopConfidence = isNonSopTop
            ? Math.max(nonSopEntry.probability, Math.min(0.96, 0.5 + (nonSopEntry.similarity - topSopEntry.similarity) * 4.5))
            : nonSopEntry.probability;

        return {
            topCategoryId: top.categoryId,
            topSopCategoryId: topSopEntry.categoryId,
            confidence: Number((isNonSopTop ? nonSopConfidence : sopConfidence).toFixed(3)),
            sopProbability: Number(sopConfidence.toFixed(3)),
            nonSopProbability: Number(nonSopConfidence.toFixed(3)),
            marginOverNonSop: Number(marginOverNonSop.toFixed(4)),
            usedTrainedWeights,
            top3: ranked.slice(0, 3),
        };
    }
}

/**
 * Lazy-loaded local ONNX CLIP embedder powered by `@huggingface/transformers` (pure JS + ONNX Runtime).
 */
class LocalClipEmbedder {
    constructor({ modelId = DEFAULT_CLIP_MODEL_ID, modelsDir = resolveModelsDir() } = {}) {
        this.modelId = modelId;
        this.modelsDir = modelsDir;
        this._initPromise = null;
        this._ready = false;
        this._lastError = null;
        this._lib = null;
        this._processor = null;
        this._tokenizer = null;
        this._visionModel = null;
        this._textModel = null;
    }

    getStatus() {
        return {
            modelId: this.modelId,
            modelsDir: this.modelsDir,
            ready: this._ready,
            loading: Boolean(this._initPromise && !this._ready),
            lastError: this._lastError,
        };
    }

    async ensureReady() {
        if (this._ready) return true;
        if (!this._initPromise) {
            this._initPromise = (async () => {
                await fsp.mkdir(this.modelsDir, { recursive: true });
                const lib = await import('@huggingface/transformers');
                lib.env.cacheDir = this.modelsDir;
                lib.env.allowLocalModels = true;

                const [processor, tokenizer, visionModel, textModel] = await Promise.all([
                    lib.AutoProcessor.from_pretrained(this.modelId),
                    lib.AutoTokenizer.from_pretrained(this.modelId),
                    lib.CLIPVisionModelWithProjection.from_pretrained(this.modelId, { dtype: 'q8' }),
                    lib.CLIPTextModelWithProjection.from_pretrained(this.modelId, { dtype: 'q8' }),
                ]);

                this._lib = lib;
                this._processor = processor;
                this._tokenizer = tokenizer;
                this._visionModel = visionModel;
                this._textModel = textModel;
                this._ready = true;
                this._lastError = null;
                return true;
            })().catch((err) => {
                this._lastError = err && err.message ? err.message : String(err);
                this._initPromise = null;
                throw err;
            });
        }
        return this._initPromise;
    }

    async embedImageBuffer(imageBuffer) {
        await this.ensureReady();
        const blob = new Blob([imageBuffer]);
        const rawImage = await this._lib.RawImage.fromBlob(blob);
        const inputs = await this._processor(rawImage);
        const output = await this._visionModel(inputs);
        const tensor = output.image_embeds || output.pooler_output || Object.values(output)[0];
        return l2Normalize(Array.from(tensor.data));
    }

    async embedTexts(texts = []) {
        await this.ensureReady();
        if (!Array.isArray(texts) || texts.length === 0) return [];
        const inputs = this._tokenizer(texts, { padding: true, truncation: true });
        const output = await this._textModel(inputs);
        const tensor = output.text_embeds || output.pooler_output || Object.values(output)[0];
        const dims = tensor.dims || [texts.length, tensor.data.length / texts.length];
        const vecSize = dims[dims.length - 1];
        const results = [];
        for (let i = 0; i < texts.length; i += 1) {
            const slice = Array.from(tensor.data.slice(i * vecSize, (i + 1) * vecSize));
            results.push(l2Normalize(slice));
        }
        return results;
    }
}

/**
 * Gemini Vision SOP classifier + Document 1 compliance auditor (signatures, stamps, dates).
 */
async function classifySopWithGemini(
    imageBuffer,
    mimeType,
    apiKey,
    customInstruction = DEFAULT_SOP_INSTRUCTION,
    { auditDocument = true, fetchImpl = globalThis.fetch } = {}
) {
    const prompt = buildGeminiSopPrompt(customInstruction, { auditDocument });
    const parsed = await callGeminiVisionJson({
        imageBuffer,
        mimeType,
        apiKey,
        prompt,
        fetchImpl,
        errorLabel: 'Gemini SOP Vision API',
    });
    if (!parsed) return null;

    const rawCat = String(parsed.categoryId || NON_SOP_CATEGORY_ID).trim();
    const categoryId = isValidSopCategoryId(rawCat) ? rawCat : NON_SOP_CATEGORY_ID;
    const matchesSop = categoryId !== NON_SOP_CATEGORY_ID && Boolean(parsed.matchesSop !== false);
    const confidence = Number.isFinite(Number(parsed.confidence))
        ? Math.max(0, Math.min(1, Number(parsed.confidence)))
        : 0.85;

    const docAudit =
        categoryId === '08_dokumen_bapb_surat_jalan'
            ? evaluateDocAuditCompliance(parsed.docAudit, { preserveRawIssues: true })
            : null;

    return {
        matchesSop,
        categoryId,
        confidence: Number(confidence.toFixed(3)),
        reason: String(parsed.reason || '').trim(),
        hasTimestampWatermark: Boolean(parsed.hasTimestampWatermark || parsed.captureTimestamp),
        captureTimestamp: parsed.captureTimestamp ? String(parsed.captureTimestamp).trim() : null,
        docAudit,
    };
}

/**
 * Hybrid 3-Stage SOP Photo Classifier:
 * - Stage 1: Local OCR watermark + exact document/serial keyword shortcuts
 * - Stage 2: Local trainable ONNX CLIP model (zero-shot + user-trained visual prototypes)
 * - Stage 3: Smart Gemini Vision escalation (borderline visuals, missing-watermark fallback, & Document 1 audit)
 */
class SopPhotoClassifier {
    constructor({
        storage = null,
        ocrEngine = null,
        embedder = null,
        geminiClassifyFn = classifySopWithGemini,
        logFn = () => {},
    } = {}) {
        this.storage = storage;
        this.ocrEngine = ocrEngine;
        this.embedder = embedder || new LocalClipEmbedder();
        this.geminiClassifyFn = geminiClassifyFn;
        this.logFn = logFn;
        this.head = new TrainablePrototypeHead();
        this._zeroShotInitialized = false;
        this._zeroShotPromise = null;
    }

    syncTrainedSamplesFromStorage() {
        if (!this.storage || typeof this.storage.getSopTrainingSamples !== 'function') {
            return { totalSamples: 0, trainedCategories: 0, countsByCategory: {} };
        }
        const samples = this.storage.getSopTrainingSamples();
        return this.head.retrainFromSamples(samples);
    }

    async ensureZeroShotReady() {
        if (this._zeroShotInitialized) return true;
        if (!this._zeroShotPromise) {
            this._zeroShotPromise = (async () => {
                await this.embedder.ensureReady();
                const allPrompts = [];
                const promptRanges = [];

                for (const cat of DEFAULT_SOP_CATEGORIES) {
                    const start = allPrompts.length;
                    allPrompts.push(...cat.clipPrompts);
                    promptRanges.push({ id: cat.id, start, end: allPrompts.length });
                }
                const nonSopStart = allPrompts.length;
                allPrompts.push(...NON_SOP_CLIP_PROMPTS);
                promptRanges.push({ id: NON_SOP_CATEGORY_ID, start: nonSopStart, end: allPrompts.length });

                const vectors = await this.embedder.embedTexts(allPrompts);
                const map = new Map();
                for (const r of promptRanges) {
                    map.set(r.id, vectors.slice(r.start, r.end));
                }
                this.head.setZeroShotPrototypes(map);
                this.syncTrainedSamplesFromStorage();
                this._zeroShotInitialized = true;
                return true;
            })().catch((err) => {
                this._zeroShotPromise = null;
                throw err;
            });
        }
        return this._zeroShotPromise;
    }

    getModelStatus() {
        const embedStatus =
            this.embedder && typeof this.embedder.getStatus === 'function'
                ? this.embedder.getStatus()
                : { modelId: DEFAULT_CLIP_MODEL_ID, ready: this._zeroShotInitialized, loading: false, lastError: null };
        const counts =
            this.storage && typeof this.storage.getSopTrainingCounts === 'function'
                ? this.storage.getSopTrainingCounts()
                : { ...this.head.trainedSampleCounts };
        const totalSamples = Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
        return {
            ...embedStatus,
            zeroShotReady: this._zeroShotInitialized,
            totalTrainedSamples: totalSamples,
            trainedCountsByCategory: counts,
        };
    }

    /**
     * Extract local embedding and save a labeled training sample into SQLite, retraining centroids immediately.
     */
    async addTrainingSampleFromBuffer({ imageBuffer, categoryId, source = 'manual', sampleRef = '' }) {
        if (!isValidSopCategoryId(categoryId)) {
            throw new Error(`Invalid SOP category: ${categoryId}`);
        }
        await this.ensureZeroShotReady();
        const embedding = await this.embedder.embedImageBuffer(imageBuffer);
        if (!embedding || embedding.length === 0) {
            throw new Error('Failed to extract image embedding for training sample.');
        }
        if (this.storage && typeof this.storage.addSopTrainingSample === 'function') {
            await this.storage.addSopTrainingSample({
                categoryId,
                embedding,
                source,
                sampleRef,
            });
        }
        const summary = this.syncTrainedSamplesFromStorage();
        return { ok: true, categoryId, embeddingDims: embedding.length, ...summary };
    }

    /**
     * Import labeled images from a local directory structured either as:
     * - Subfolders: `<dir>/<categoryId>/<image>.jpg` (or `<dir>/01_.../<image>.jpg`)
     * - Flat prefixed files: `<dir>/01_Lokasi_Kopdes_01.jpg`..`15_Rangkap_3Ply_Dokumen_03.jpg`
     *   (honoring `manifest.json` `trainEligible: false` entries when present, and deduplicating
     *    identical SHA-256 buffers so shared images do not collide across categories).
     */
    async trainFromDirectory(rootDir) {
        const resolvedRoot = path.resolve(String(rootDir || '').trim());
        if (!resolvedRoot || !fs.existsSync(resolvedRoot)) {
            throw new Error(`Training folder not found: ${resolvedRoot}`);
        }
        await this.ensureZeroShotReady();

        const entries = await fsp.readdir(resolvedRoot, { withFileTypes: true });
        let importedCount = 0;
        const perCategory = {};
        const skippedDirs = [];
        const seenHashes = new Set();

        const matchCategoryFromName = (rawName) => {
            const name = String(rawName || '').trim();
            if (!name) return null;
            if (isValidSopCategoryId(name)) return name;
            const byPrefix = DEFAULT_SOP_CATEGORIES.find(
                (c) => c.code === name || name.startsWith(`${c.code}_`)
            );
            return byPrefix ? byPrefix.id : null;
        };

        // Load optional manifest.json for flat-folder exclusions (e.g. PDF-shared #11/#12 duplicates)
        const manifestSkipFiles = new Set();
        const manifestCategoryMap = new Map();
        const manifestPath = path.join(resolvedRoot, 'manifest.json');
        if (fs.existsSync(manifestPath)) {
            try {
                const parsed = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
                const list = Array.isArray(parsed?.samples) ? parsed.samples : [];
                for (const item of list) {
                    if (!item || !item.filename) continue;
                    if (item.trainEligible === false) {
                        manifestSkipFiles.add(String(item.filename).toLowerCase());
                    } else if (item.categoryId && isValidSopCategoryId(item.categoryId)) {
                        manifestCategoryMap.set(String(item.filename).toLowerCase(), item.categoryId);
                    }
                }
            } catch {
                // Ignore malformed optional manifest
            }
        }

        const importImageFile = async (filePath, matchedCatId, sampleRef) => {
            const buf = await fsp.readFile(filePath);
            const hash = computeSha256(buf);
            if (seenHashes.has(hash)) return;
            seenHashes.add(hash);
            const emb = await this.embedder.embedImageBuffer(buf);
            if (emb && emb.length > 0 && this.storage) {
                await this.storage.addSopTrainingSample({
                    categoryId: matchedCatId,
                    embedding: emb,
                    source: 'folder_import',
                    sampleRef,
                });
                importedCount += 1;
                perCategory[matchedCatId] = (perCategory[matchedCatId] || 0) + 1;
            }
        };

        // 1. Subfolder layout (<root>/<categoryId>/*.jpg)
        for (const dirent of entries) {
            if (!dirent.isDirectory()) continue;
            const folderName = dirent.name.trim();
            const matchedCatId = matchCategoryFromName(folderName);
            if (!matchedCatId) {
                skippedDirs.push(folderName);
                continue;
            }

            const catDir = path.join(resolvedRoot, dirent.name);
            const files = await fsp.readdir(catDir, { withFileTypes: true });
            for (const f of files) {
                if (!f.isFile() || !isAllowedImageFilename(f.name)) continue;
                try {
                    await importImageFile(
                        path.join(catDir, f.name),
                        matchedCatId,
                        `${dirent.name}/${f.name}`
                    );
                } catch (err) {
                    this.logFn('warn', `Skipped training image ${dirent.name}/${f.name}: ${err.message}`);
                }
            }
        }

        // 2. Flat prefixed files (<root>/01_Lokasi_Kopdes_01.jpg .. 15_*.jpg)
        for (const dirent of entries) {
            if (!dirent.isFile() || !isAllowedImageFilename(dirent.name)) continue;
            const lowerName = dirent.name.toLowerCase();
            if (manifestSkipFiles.has(lowerName)) continue;
            const matchedCatId = manifestCategoryMap.get(lowerName) || matchCategoryFromName(dirent.name);
            if (!matchedCatId) continue;
            try {
                await importImageFile(path.join(resolvedRoot, dirent.name), matchedCatId, dirent.name);
            } catch (err) {
                this.logFn('warn', `Skipped training image ${dirent.name}: ${err.message}`);
            }
        }

        const retrainSummary = this.syncTrainedSamplesFromStorage();
        return {
            ok: true,
            importedCount,
            perCategory,
            skippedDirs,
            ...retrainSummary,
        };
    }

    /**
     * Evaluate a single extracted photo buffer in memory BEFORE saving to disk.
     */
    async classify(
        imageBuffer,
        { mimeType = 'image/jpeg', settings = {}, fetchImpl = globalThis.fetch, precomputedOcrMeta = null } = {}
    ) {
        const sopSettings = settings.sopFilter || {};
        const valSettings = settings.validation || {};
        const requireTimestamp = valSettings.requireTimestampWatermark !== false;
        const useLocalModel = sopSettings.useLocalModel !== false;
        const useGeminiFallback = sopSettings.useGeminiFallback !== false;
        const auditDocumentCompliance = sopSettings.auditDocumentCompliance !== false;
        const autoDistillFromGemini = sopSettings.autoDistillFromGemini !== false;
        const acceptThreshold = Math.max(
            0.35,
            Math.min(0.92, Number(sopSettings.confidenceThreshold ?? 0.58))
        );
        const rejectThreshold = Math.max(0.55, acceptThreshold);
        const geminiApiKey = String(valSettings.geminiApiKey || '').trim();
        const customInstruction = sopSettings.customInstruction || DEFAULT_SOP_INSTRUCTION;

        // STAGE 1: Fast local OCR watermark + keyword shortcut (reuse precomputed OCR when provided)
        let ocrMeta = precomputedOcrMeta || null;
        if (!ocrMeta && this.ocrEngine && typeof this.ocrEngine.extractWatermark === 'function') {
            try {
                ocrMeta = await this.ocrEngine.extractWatermark(imageBuffer);
            } catch (err) {
                this.logFn('warn', `SOP Stage 1 OCR failed: ${err.message}`);
            }
        }

        let hasTimestamp = hasTimestampWatermark(ocrMeta);
        let ocrShortcut = ocrMeta && ocrMeta.rawText ? matchOcrSopShortcut(ocrMeta.rawText) : null;

        // STAGE 2: Local Trainable CLIP Vision Model (if enabled)
        let imageEmbedding = null;
        let localPred = null;
        if (useLocalModel) {
            try {
                await this.ensureZeroShotReady();
                imageEmbedding = await this.embedder.embedImageBuffer(imageBuffer);
                if (imageEmbedding && imageEmbedding.length > 0) {
                    localPred = this.head.predict(imageEmbedding);
                }
            } catch (err) {
                this.logFn('warn', `SOP local CLIP model unavailable (falling back to OCR/Gemini): ${err.message}`);
            }
        }

        // STAGE 2B: Full-image signage/document OCR check when bottom-watermark OCR had no shortcut
        // Skip if full-image OCR was already performed upstream (avoids redundant Tesseract pass!)
        const top3Ids = Array.isArray(localPred?.top3) ? localPred.top3.map((r) => r.categoryId) : [];
        const mightHaveUpperText =
            !ocrShortcut &&
            !ocrMeta?.fullImageScanned &&
            this.ocrEngine &&
            typeof this.ocrEngine.extractWatermark === 'function' &&
            (top3Ids.includes('01_lokasi_kopdes') ||
                top3Ids.includes('08_dokumen_bapb_surat_jalan') ||
                top3Ids.includes('05_label_freezer_sd616aic') ||
                top3Ids.includes('06_label_showcase_sc469ai') ||
                !localPred ||
                localPred.confidence < acceptThreshold);

        if (mightHaveUpperText) {
            try {
                const fullMeta = await this.ocrEngine.extractWatermark(imageBuffer, { forceFullImage: true });
                if (fullMeta && fullMeta.rawText) {
                    const combinedText = [ocrMeta?.rawText || '', fullMeta.rawText].filter(Boolean).join('\n');
                    const fullShortcut = matchOcrSopShortcut(combinedText);
                    if (fullShortcut) {
                        ocrShortcut = fullShortcut;
                    }
                    if (ocrMeta) {
                        ocrMeta = {
                            ...ocrMeta,
                            captureTimestamp: ocrMeta.captureTimestamp || fullMeta.captureTimestamp,
                            rawText: combinedText,
                            fullImageScanned: true,
                        };
                    } else {
                        ocrMeta = { ...fullMeta, fullImageScanned: true };
                    }
                    if (hasTimestampWatermark(ocrMeta)) hasTimestamp = true;
                }
            } catch (ocrErr) {
                this.logFn('warn', `Full-image signage OCR check skipped: ${ocrErr.message}`);
            }
        }

        // Determine preliminary local classification
        let categoryId = ocrShortcut
            ? ocrShortcut.categoryId
            : localPred
              ? localPred.topCategoryId
              : null;
        let confidence = ocrShortcut
            ? ocrShortcut.confidence
            : localPred
              ? localPred.confidence
              : 0;
        let source = ocrShortcut
            ? 'local-ocr'
            : localPred
              ? localPred.usedTrainedWeights
                  ? 'local-clip+trained'
                  : 'local-clip'
              : 'local-rules';
        let reason = ocrShortcut
            ? ocrShortcut.reason
            : localPred
              ? `Local vision classified as ${localPred.topCategoryId} (${Math.round(localPred.confidence * 100)}%)`
              : 'Local vision model unavailable';
        let docAudit = null;

        const missingTimestampNeedsGemini = requireTimestamp && !hasTimestamp;
        const isConfidentNonSop =
            !ocrShortcut &&
            localPred &&
            localPred.topCategoryId === NON_SOP_CATEGORY_ID &&
            localPred.nonSopProbability >= rejectThreshold;
        const isConfidentSop =
            Boolean(ocrShortcut) ||
            (localPred &&
                localPred.topCategoryId !== NON_SOP_CATEGORY_ID &&
                localPred.sopProbability >= acceptThreshold);
        const isDocCategory = categoryId === '08_dokumen_bapb_surat_jalan';
        const isBorderline = !isConfidentSop && !isConfidentNonSop;

        // STAGE 3: Smart Gemini Vision escalation (ONLY for borderline, missing-timestamp verification, or #08 Doc-1 audit)
        const shouldCallGemini =
            Boolean(geminiApiKey) &&
            useGeminiFallback &&
            (isBorderline ||
                missingTimestampNeedsGemini ||
                (isDocCategory && auditDocumentCompliance));

        if (shouldCallGemini) {
            try {
                const gemRes = await this.geminiClassifyFn(
                    imageBuffer,
                    mimeType,
                    geminiApiKey,
                    customInstruction,
                    { auditDocument: auditDocumentCompliance, fetchImpl }
                );
                if (gemRes) {
                    if (gemRes.hasTimestampWatermark || gemRes.captureTimestamp) {
                        hasTimestamp = true;
                        if (ocrMeta && !ocrMeta.captureTimestamp && gemRes.captureTimestamp) {
                            ocrMeta = { ...ocrMeta, captureTimestamp: gemRes.captureTimestamp };
                        }
                    }
                    categoryId = gemRes.categoryId;
                    confidence = gemRes.confidence;
                    source = 'gemini-vision';
                    reason = gemRes.reason || `Gemini classified as ${gemRes.categoryId}`;
                    docAudit = gemRes.docAudit || null;

                    // Auto-distill high-confidence Gemini classifications into local CLIP prototype memory
                    // (Skip distilling visual non_sop when rejected solely for missing timestamp watermark!)
                    const safeToDistillVisual =
                        gemRes.categoryId !== NON_SOP_CATEGORY_ID || gemRes.hasTimestampWatermark;
                    if (
                        autoDistillFromGemini &&
                        safeToDistillVisual &&
                        imageEmbedding &&
                        gemRes.confidence >= 0.85 &&
                        this.storage &&
                        typeof this.storage.addSopTrainingSample === 'function'
                    ) {
                        await this.storage.addSopTrainingSample({
                            categoryId: gemRes.categoryId,
                            embedding: imageEmbedding,
                            source: 'gemini_distill',
                            sampleRef: `auto:${gemRes.categoryId}`,
                        });
                        this.syncTrainedSamplesFromStorage();
                    }
                }
            } catch (gemErr) {
                this.logFn('warn', `SOP Gemini escalation failed (using local decision): ${gemErr.message}`);
            }
        }

        // Final Decision Matrix (aligned with Round 1 & Round 2 decisions)
        // 1. Missing camera timestamp watermark -> REJECT (quarantine to rejected/)
        if (requireTimestamp && !hasTimestamp) {
            return {
                decision: 'reject',
                categoryId: NON_SOP_CATEGORY_ID,
                confidence: Math.max(confidence, 0.9),
                source: `${source}+no-timestamp`,
                reason: 'Rejected: missing camera timestamp watermark (SOP requires AUCMA/camera timestamp).',
                ocrMeta,
                docAudit: null,
                hasTimestamp: false,
            };
        }

        // 2. Confident non-SOP visual rejection -> REJECT (quarantine to rejected/)
        if (categoryId === NON_SOP_CATEGORY_ID && confidence >= rejectThreshold) {
            return {
                decision: 'reject',
                categoryId: NON_SOP_CATEGORY_ID,
                confidence,
                source,
                reason: reason || 'Rejected: image does not match any of the 14 KDKMP SOP photo categories.',
                ocrMeta,
                docAudit: null,
                hasTimestamp,
            };
        }

        // 3. Confident SOP match (01..14) -> ACCEPT (including #08 with Document 1 audit warnings attached)
        if (categoryId && categoryId !== NON_SOP_CATEGORY_ID && confidence >= acceptThreshold) {
            return {
                decision: 'accept',
                categoryId,
                confidence,
                source,
                reason,
                ocrMeta,
                docAudit,
                hasTimestamp,
            };
        }

        // 4. Borderline offline fallback (photo HAS timestamp watermark, visual confidence uncertain) ->
        //    keep in batch as `needs_review` so genuine field delivery photos are never lost!
        const bestSopCat =
            (categoryId && categoryId !== NON_SOP_CATEGORY_ID ? categoryId : null) ||
            (localPred ? localPred.topSopCategoryId : null);
        return {
            decision: 'needs_review',
            categoryId: bestSopCat,
            confidence,
            source: `${source}+borderline`,
            reason:
                reason ||
                'Timestamp watermark detected, but visual SOP category confidence is borderline — kept for review.',
            ocrMeta,
            docAudit,
            hasTimestamp,
        };
    }
}

module.exports = {
    DEFAULT_CLIP_MODEL_ID,
    l2Normalize,
    cosineSimilarity,
    TrainablePrototypeHead,
    LocalClipEmbedder,
    classifySopWithGemini,
    SopPhotoClassifier,
};
